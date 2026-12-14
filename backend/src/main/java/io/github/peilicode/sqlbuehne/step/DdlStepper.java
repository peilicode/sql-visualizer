package io.github.peilicode.sqlbuehne.step;

import io.github.peilicode.sqlbuehne.db.Catalog;
import io.github.peilicode.sqlbuehne.db.Values;
import io.github.peilicode.sqlbuehne.step.SqlScanner.Range;
import io.github.peilicode.sqlbuehne.step.SqlScanner.Token;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * DDL that really runs (after the confirmation dialog): CREATE TABLE, ALTER TABLE ADD … / DROP CONSTRAINT,
 * CREATE INDEX, DROP TABLE, DROP INDEX. The Schema view shows the objects step by step: one step for the
 * table and its columns, then one per constraint, in the order they appear in the statement.
 */
public final class DdlStepper {

    /** What the statement will do, known before it runs (for the confirmation dialog). */
    public record Plan(String action, String owner, String name, String tableOwner, String table, boolean cascade,
                       Range nameRange, Range head, Range addRange, Range body) {
    }

    /** Statement that is not one of the supported DDL forms. */
    public static class Refused extends RuntimeException {
        private final String key;

        Refused(String key) {
            super(key, null, false, false);
            this.key = key;
        }

        public String key() {
            return key;
        }
    }

    private DdlStepper() {
    }

    // ------------------------------------------------------------------ analysis

    public static Plan analyse(String sql, String currentSchema) {
        List<Token> t = SqlScanner.tokens(sql);
        int end = SqlScanner.statementEnd(sql);
        String w0 = t.get(0).upper();
        int k = 1;
        switch (w0) {
            case "CREATE" -> {
                boolean unique = false;
                if (k < t.size() && ("UNIQUE".equals(t.get(k).upper()) || "BITMAP".equals(t.get(k).upper()))) {
                    unique = true;
                    k++;
                }
                if (k < t.size() && "TABLE".equals(t.get(k).upper()) && !unique) {
                    k++;
                    k = skipIf(t, k, "IF", "NOT", "EXISTS");
                    Name n = name(t, k, currentSchema);
                    Range body = null;
                    int after = n.next;
                    if (after < t.size() && t.get(after).kind() == '(') {
                        int close = closing(t, after);
                        body = new Range(t.get(after).end(), t.get(close).start());
                    }
                    return new Plan("CREATE_TABLE", n.owner, n.name, n.owner, n.name, false, n.range,
                            new Range(t.get(0).start(), n.range.end()), null, body);
                }
                if (k < t.size() && "INDEX".equals(t.get(k).upper())) {
                    k++;
                    k = skipIf(t, k, "IF", "NOT", "EXISTS");
                    Name n = name(t, k, currentSchema);
                    if (n.next >= t.size() || !"ON".equals(t.get(n.next).upper())) {
                        throw new Refused("api.ddlNotSupported");
                    }
                    Name on = name(t, n.next + 1, currentSchema);
                    return new Plan("CREATE_INDEX", n.owner, n.name, on.owner, on.name, false, n.range,
                            new Range(t.get(0).start(), n.range.end()), null, null);
                }
                throw new Refused("api.ddlNotSupported");
            }
            case "ALTER" -> {
                if (k >= t.size() || !"TABLE".equals(t.get(k).upper())) {
                    throw new Refused("api.ddlNotSupported");
                }
                Name n = name(t, k + 1, currentSchema);
                int a = n.next;
                if (a < t.size() && "ADD".equals(t.get(a).upper()) && a + 1 < t.size()) {
                    Range body;
                    if (t.get(a + 1).kind() == '(' && closing(t, a + 1) == t.size() - 1) {
                        body = new Range(t.get(a + 1).end(), t.get(t.size() - 1).start());
                    } else {
                        body = new Range(t.get(a + 1).start(), end);
                    }
                    return new Plan("ALTER_TABLE", n.owner, n.name, n.owner, n.name, false, n.range,
                            new Range(t.get(0).start(), n.range.end()), new Range(t.get(a).start(), end), body);
                }
                if (a + 2 < t.size() && "DROP".equals(t.get(a).upper()) && "CONSTRAINT".equals(t.get(a + 1).upper())
                        && (t.get(a + 2).kind() == 'w' || t.get(a + 2).kind() == 'q')) {
                    String cn = ident(t.get(a + 2));
                    boolean cascade = a + 3 < t.size() && "CASCADE".equals(t.get(a + 3).upper());
                    return new Plan("DROP_CONSTRAINT", n.owner, cn, n.owner, n.name, cascade,
                            new Range(t.get(a + 2).start(), t.get(a + 2).end()),
                            new Range(t.get(0).start(), n.range.end()), new Range(t.get(a).start(), end), null);
                }
                throw new Refused("api.ddlNotSupported");
            }
            case "DROP" -> {
                if (k < t.size() && "TABLE".equals(t.get(k).upper())) {
                    k = skipIf(t, k + 1, "IF", "EXISTS");
                    Name n = name(t, k, currentSchema);
                    boolean cascade = false;
                    for (int j = n.next; j < t.size(); j++) {
                        String u = t.get(j).upper();
                        if ("CASCADE".equals(u)) {
                            cascade = true;
                        } else if (!"CONSTRAINTS".equals(u) && !"PURGE".equals(u)) {
                            throw new Refused("api.ddlNotSupported");
                        }
                    }
                    return new Plan("DROP_TABLE", n.owner, n.name, n.owner, n.name, cascade, n.range,
                            new Range(t.get(0).start(), end), null, null);
                }
                if (k < t.size() && "INDEX".equals(t.get(k).upper())) {
                    k = skipIf(t, k + 1, "IF", "EXISTS");
                    Name n = name(t, k, currentSchema);
                    if (n.next < t.size()) {
                        throw new Refused("api.ddlNotSupported");
                    }
                    return new Plan("DROP_INDEX", n.owner, n.name, null, null, false, n.range,
                            new Range(t.get(0).start(), end), null, null);
                }
                throw new Refused("api.ddlNotSupported");
            }
            default -> throw new Refused("api.ddlNotSupported");
        }
    }

    private record Name(String owner, String name, Range range, int next) {
    }

    private static Name name(List<Token> t, int k, String currentSchema) {
        if (k >= t.size() || (t.get(k).kind() != 'w' && t.get(k).kind() != 'q')) {
            throw new Refused("api.ddlNotSupported");
        }
        String a = ident(t.get(k));
        int start = t.get(k).start();
        if (k + 2 < t.size() && t.get(k + 1).kind() == '.' && (t.get(k + 2).kind() == 'w' || t.get(k + 2).kind() == 'q')) {
            return new Name(a, ident(t.get(k + 2)), new Range(start, t.get(k + 2).end()), k + 3);
        }
        if (k + 1 < t.size() && t.get(k + 1).kind() == '@') {
            throw new Refused("api.ddlNotSupported");
        }
        return new Name(currentSchema, a, new Range(start, t.get(k).end()), k + 1);
    }

    private static int skipIf(List<Token> t, int k, String... words) {
        for (int i = 0; i < words.length; i++) {
            if (k + i >= t.size() || !words[i].equals(t.get(k + i).upper())) {
                return k;
            }
        }
        return k + words.length;
    }

    private static int closing(List<Token> t, int open) {
        int d = t.get(open).depth();
        for (int k = open + 1; k < t.size(); k++) {
            if (t.get(k).kind() == ')' && t.get(k).depth() == d) {
                return k;
            }
        }
        return t.size() - 1;
    }

    private static String ident(Token t) {
        return t.kind() == 'q' ? t.upper() : t.upper().toUpperCase(Locale.ROOT);
    }

    // ------------------------------------------------------------------ confirmation

    /** Facts for the dialog: schema, objects, and for DROP TABLE the row count and dependent tables. */
    public static Map<String, Object> confirmFacts(Connection c, Plan p, int timeout) throws SQLException {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("action", p.action());
        m.put("schema", p.owner());
        m.put("name", p.name());
        String tOwner = p.tableOwner();
        String table = p.table();
        if ("DROP_INDEX".equals(p.action())) {
            String[] it = Catalog.indexTable(c, p.owner(), p.name(), timeout);
            if (it != null) {
                tOwner = it[0];
                table = it[1];
            }
        }
        m.put("table", table);
        if ("DROP_TABLE".equals(p.action()) && Catalog.table(c, tOwner, table, timeout) != null) {
            m.put("rows", count(c, tOwner, table, timeout));
            m.put("children", Catalog.children(c, tOwner, table, timeout).stream().map(x -> x[1]).toList());
            m.put("cascade", p.cascade());
        }
        return m;
    }

    // ------------------------------------------------------------------ run

    public static Map<String, Object> run(Connection c, String currentSchema, String sql, int maxRows, int timeout)
            throws SQLException {
        Plan p = analyse(sql, currentSchema);
        String stmt = sql.substring(0, SqlScanner.statementEnd(sql));
        c.rollback();
        String tOwner = p.tableOwner();
        String table = p.table();
        if ("DROP_INDEX".equals(p.action())) {
            String[] it = Catalog.indexTable(c, p.owner(), p.name(), timeout);
            if (it != null) {
                tOwner = it[0];
                table = it[1];
            }
        }
        Map<String, Object> before = table == null ? null : withIndexes(c, tOwner, table, timeout);
        List<String[]> neighbours = table == null || before == null ? List.of() : neighbours(c, tOwner, table, timeout);
        List<Map<String, Object>> beforeNeighbours = new ArrayList<>();
        for (String[] nb : neighbours) {
            Map<String, Object> m = withIndexes(c, nb[0], nb[1], timeout);
            if (m != null) {
                beforeNeighbours.add(m);
            }
        }
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            st.execute(stmt);
        } catch (SQLException e) {
            if (e.getErrorCode() == 0) {
                throw e;
            }
            return doc(sql, table == null ? p.name() : table, before == null ? List.of() : List.of(before), Map.of(), List.of(),
                    error(sql, p, e, timeout));
        }
        List<Map<String, Object>> steps = new ArrayList<>();
        List<Map<String, Object>> tables = new ArrayList<>();
        Map<String, Map<String, Object>> entities = new LinkedHashMap<>();
        switch (p.action()) {
            case "CREATE_TABLE" -> {
                Map<String, Object> after = withIndexes(c, p.owner(), p.name(), timeout);
                tables.add(after);
                addNeighbours(c, tables, p.owner(), p.name(), timeout);
                createTableSteps(sql, p, after, steps);
            }
            case "ALTER_TABLE" -> {
                Map<String, Object> after = withIndexes(c, p.owner(), p.name(), timeout);
                tables.add(after);
                addNeighbours(c, tables, p.owner(), p.name(), timeout);
                alterSteps(sql, p, before, after, steps);
            }
            case "CREATE_INDEX" -> {
                Map<String, Object> after = withIndexes(c, p.tableOwner(), p.table(), timeout);
                tables.add(after);
                addNeighbours(c, tables, p.tableOwner(), p.table(), timeout);
                @SuppressWarnings("unchecked")
                List<Map<String, Object>> ixs = (List<Map<String, Object>>) after.getOrDefault("indexes", List.of());
                List<String> cols = ixs.stream().filter(x -> p.name().equals(x.get("name")))
                        .map(x -> String.join(", ", strings(x.get("columns")))).toList();
                steps.add(ddlStep(1, p.head(), Msg.of("step.ddl.index", "index", p.name(), "table", p.table(),
                                "columns", cols.isEmpty() ? "?" : cols.get(0)),
                        List.of(Msg.of("hint.ddl.indexMeans"), Msg.of("hint.ddl.indexAuto")), p.action(),
                        List.of(item("index", p.table(), p.name())), List.of()));
                entities.putAll(rows(c, after, maxRows, timeout));
            }
            case "DROP_TABLE" -> {
                tables.add(before);
                tables.addAll(beforeNeighbours);
                List<Map<String, Object>> removes = new ArrayList<>();
                removes.add(item("table", p.table(), null));
                if (p.cascade()) {
                    for (Map<String, Object> nb : beforeNeighbours) {
                        for (Map<String, Object> fk : maps(nb.get("foreignKeys"))) {
                            if (p.table().equals(fk.get("refTable"))) {
                                removes.add(item("constraint", (String) nb.get("name"), (String) fk.get("name")));
                            }
                        }
                    }
                }
                List<Map<String, Object>> hints = new ArrayList<>();
                hints.add(Msg.of("hint.ddl.dropTable"));
                if (removes.size() > 1) {
                    hints.add(Msg.of("hint.ddl.dropCascade"));
                }
                steps.add(ddlStep(1, p.head(), Msg.of("step.ddl.dropTable", "table", p.table(), "rows", before.get("rowCount")),
                        hints, p.action(), List.of(), removes));
            }
            case "DROP_INDEX" -> {
                if (before != null) {
                    tables.add(before);
                    tables.addAll(beforeNeighbours);
                }
                steps.add(ddlStep(1, p.head(), Msg.of("step.ddl.dropIndex", "index", p.name(), "table", table == null ? "?" : table),
                        List.of(Msg.of("hint.ddl.dropIndex")), p.action(), List.of(), List.of(item("index", table, p.name()))));
            }
            default -> { // DROP_CONSTRAINT
                tables.add(before);
                tables.addAll(beforeNeighbours);
                steps.add(ddlStep(1, p.addRange(), Msg.of("step.ddl.dropConstraint", "constraint", p.name(), "table", p.table()),
                        List.of(Msg.of("hint.ddl.dropConstraint")), "ALTER_TABLE", List.of(),
                        List.of(item("constraint", p.table(), p.name()))));
            }
        }
        return doc(sql, table == null ? p.name() : table, tables, entities, steps, null);
    }

    private static Map<String, Object> withIndexes(Connection c, String owner, String table, int timeout) throws SQLException {
        Map<String, Object> m = Catalog.table(c, owner, table, timeout);
        if (m == null) {
            return null;
        }
        List<Map<String, Object>> ix = Catalog.indexes(c, owner, table, timeout);
        if (!ix.isEmpty()) {
            m.put("indexes", ix);
        }
        m.put("rowCount", count(c, owner, table, timeout));
        return m;
    }

    private static List<String[]> neighbours(Connection c, String owner, String table, int timeout) throws SQLException {
        List<String[]> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        seen.add(owner + "." + table);
        for (String[] x : Catalog.parents(c, owner, table, timeout)) {
            if (seen.add(x[0] + "." + x[1])) {
                out.add(x);
            }
        }
        for (String[] x : Catalog.children(c, owner, table, timeout)) {
            if (seen.add(x[0] + "." + x[1])) {
                out.add(x);
            }
        }
        return out;
    }

    private static void addNeighbours(Connection c, List<Map<String, Object>> tables, String owner, String table, int timeout)
            throws SQLException {
        for (String[] nb : neighbours(c, owner, table, timeout)) {
            Map<String, Object> m = withIndexes(c, nb[0], nb[1], timeout);
            if (m != null) {
                tables.add(m);
            }
        }
    }

    private static long count(Connection c, String owner, String table, int timeout) throws SQLException {
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            try (ResultSet rs = st.executeQuery("SELECT COUNT(*) FROM " + quote(owner) + "." + quote(table))) {
                rs.next();
                return rs.getLong(1);
            }
        }
    }

    /** Rows of a table as entities (for the index card box), at most maxRows. */
    private static Map<String, Map<String, Object>> rows(Connection c, Map<String, Object> meta, int maxRows, int timeout)
            throws SQLException {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        String table = (String) meta.get("name");
        List<String> cols = maps(meta.get("columns")).stream().map(x -> (String) x.get("name")).toList();
        @SuppressWarnings("unchecked")
        Map<String, Object> pkMap = (Map<String, Object>) meta.get("primaryKey");
        List<String> pk = pkMap == null ? List.of() : strings(pkMap.get("columns"));
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            st.setMaxRows(maxRows);
            try (ResultSet rs = st.executeQuery("SELECT ROWID, t.* FROM " + quote((String) meta.get("owner")) + "."
                    + quote(table) + " t")) {
                while (rs.next()) {
                    Map<String, Object> values = new LinkedHashMap<>();
                    for (int k = 0; k < cols.size(); k++) {
                        values.put(cols.get(k), Values.read(rs, k + 2));
                    }
                    Map<String, Object> key = new LinkedHashMap<>();
                    for (String p : pk) {
                        key.put(p, values.get(p));
                    }
                    String rowid = rs.getString(1);
                    String id = table + "#" + (pk.isEmpty() ? rowid
                            : String.join("|", pk.stream().map(p -> values.get(p) == null ? "NULL" : (String) values.get(p)).toList()));
                    Map<String, Object> e = new LinkedHashMap<>();
                    e.put("table", table);
                    e.put("key", key);
                    if (pk.isEmpty()) {
                        e.put("rowid", rowid);
                    }
                    e.put("values", values);
                    out.put(id, e);
                }
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ CREATE TABLE / ALTER TABLE ADD

    /** A constraint clause in the statement text. type: P, U, R, C or N (named NOT NULL). */
    record Clause(char type, String name, List<String> columns, String refTable, String check, Range range) {
    }

    /** A column definition or out-of-line constraint of a CREATE TABLE list or ALTER TABLE ADD. */
    record Element(Range range, String column, List<Clause> clauses) {
    }

    private static final Set<String> CLAUSE_START = Set.of("CONSTRAINT", "PRIMARY", "UNIQUE", "REFERENCES", "CHECK", "NOT",
            "NULL", "DEFAULT", "COLLATE", "GENERATED", "ENABLE", "DISABLE", "INVISIBLE", "VISIBLE");

    static List<Element> elements(String sql, Range body) {
        List<Element> out = new ArrayList<>();
        if (body == null) {
            return out;
        }
        List<Token> all = SqlScanner.tokens(sql).stream().filter(x -> x.start() >= body.start() && x.end() <= body.end()).toList();
        if (all.isEmpty()) {
            return out;
        }
        int base = all.get(0).depth();
        List<Token> cur = new ArrayList<>();
        for (Token x : all) {
            if (x.kind() == ',' && x.depth() == base) {
                if (!cur.isEmpty()) {
                    out.add(element(sql, cur, base));
                }
                cur = new ArrayList<>();
            } else {
                cur.add(x);
            }
        }
        if (!cur.isEmpty()) {
            out.add(element(sql, cur, base));
        }
        return out;
    }

    private static Element element(String sql, List<Token> et, int base) {
        Range range = new Range(et.get(0).start(), et.get(et.size() - 1).end());
        String first = et.get(0).upper();
        List<Clause> clauses = new ArrayList<>();
        if (Set.of("CONSTRAINT", "PRIMARY", "UNIQUE", "FOREIGN", "CHECK").contains(first) && et.get(0).kind() == 'w') {
            String name = null;
            int k = 0;
            if ("CONSTRAINT".equals(first) && et.size() > 2) {
                name = ident(et.get(1));
                k = 2;
            }
            String w = et.get(k).upper();
            char type = switch (w) {
                case "PRIMARY" -> 'P';
                case "UNIQUE" -> 'U';
                case "FOREIGN" -> 'R';
                default -> 'C';
            };
            List<String> cols = type == 'C' ? List.of() : parenIdents(et, k);
            String ref = type == 'R' ? refTable(et) : null;
            String check = type == 'C' ? parenText(sql, et, k) : null;
            clauses.add(new Clause(type, name, cols, ref, check, range));
            return new Element(range, null, clauses);
        }
        String column = ident(et.get(0));
        List<Integer> starts = new ArrayList<>();
        for (int k = 1; k < et.size(); k++) {
            Token x = et.get(k);
            if (x.depth() != base || x.kind() != 'w' || !CLAUSE_START.contains(x.upper())) {
                continue;
            }
            if ("NULL".equals(x.upper()) && "NOT".equals(et.get(k - 1).upper())) {
                continue;
            }
            if (k >= 2 && "CONSTRAINT".equals(et.get(k - 2).upper())) {
                continue; // type keyword after CONSTRAINT name
            }
            if ("KEY".equals(x.upper())) {
                continue;
            }
            starts.add(k);
        }
        for (int i = 0; i < starts.size(); i++) {
            int s = starts.get(i);
            int e = i + 1 < starts.size() ? starts.get(i + 1) - 1 : et.size() - 1;
            String name = null;
            int k = s;
            if ("CONSTRAINT".equals(et.get(s).upper()) && s + 2 < et.size()) {
                name = ident(et.get(s + 1));
                k = s + 2;
            }
            String w = et.get(k).upper();
            char type = switch (w) {
                case "PRIMARY" -> 'P';
                case "UNIQUE" -> 'U';
                case "REFERENCES" -> 'R';
                case "CHECK" -> 'C';
                case "NOT" -> 'N';
                default -> ' ';
            };
            if (type == ' ' || (type == 'N' && name == null)) {
                continue;
            }
            List<Token> sub = et.subList(k, e + 1);
            String ref = type == 'R' ? refTable(sub) : null;
            String check = type == 'C' ? parenText(sql, sub, 0) : null;
            clauses.add(new Clause(type, name, List.of(column), ref, check,
                    new Range(et.get(s).start(), et.get(e).end())));
        }
        return new Element(range, column, clauses);
    }

    private static List<String> parenIdents(List<Token> et, int from) {
        List<String> out = new ArrayList<>();
        for (int k = from; k < et.size(); k++) {
            if (et.get(k).kind() == '(') {
                int d = et.get(k).depth();
                for (int j = k + 1; j < et.size() && !(et.get(j).kind() == ')' && et.get(j).depth() == d); j++) {
                    if (et.get(j).kind() == 'w' || et.get(j).kind() == 'q') {
                        out.add(ident(et.get(j)));
                    }
                }
                return out;
            }
        }
        return out;
    }

    private static String parenText(String sql, List<Token> et, int from) {
        for (int k = from; k < et.size(); k++) {
            if (et.get(k).kind() == '(') {
                int d = et.get(k).depth();
                for (int j = k + 1; j < et.size(); j++) {
                    if (et.get(j).kind() == ')' && et.get(j).depth() == d) {
                        return sql.substring(et.get(k).end(), et.get(j).start()).strip();
                    }
                }
            }
        }
        return null;
    }

    private static String refTable(List<Token> et) {
        for (int k = 0; k + 1 < et.size(); k++) {
            if ("REFERENCES".equals(et.get(k).upper())) {
                int j = k + 1;
                String n = ident(et.get(j));
                if (j + 2 < et.size() && et.get(j + 1).kind() == '.') {
                    n = ident(et.get(j + 2));
                }
                return n;
            }
        }
        return null;
    }

    /** One catalog constraint of a table: kind P/U/R/C plus its facts. */
    private record Cons(char type, String name, List<String> columns, String refTable, String check) {
    }

    private static List<Cons> constraints(Map<String, Object> meta) {
        List<Cons> out = new ArrayList<>();
        @SuppressWarnings("unchecked")
        Map<String, Object> pk = (Map<String, Object>) meta.get("primaryKey");
        if (pk != null) {
            out.add(new Cons('P', (String) pk.get("name"), strings(pk.get("columns")), null, null));
        }
        for (Map<String, Object> u : maps(meta.get("uniqueKeys"))) {
            out.add(new Cons('U', (String) u.get("name"), strings(u.get("columns")), null, null));
        }
        for (Map<String, Object> f : maps(meta.get("foreignKeys"))) {
            out.add(new Cons('R', (String) f.get("name"), strings(f.get("columns")), (String) f.get("refTable"), null));
        }
        for (Map<String, Object> ck : maps(meta.get("checks"))) {
            out.add(new Cons('C', (String) ck.get("name"), List.of(), null, (String) ck.get("condition")));
        }
        return out;
    }

    /** Text range of each constraint (null if not found), matched by name, else by kind + columns / condition. */
    private static Map<String, Range> ranges(List<Element> elements, List<Cons> cons) {
        Map<String, Range> out = new LinkedHashMap<>();
        Set<String> used = new HashSet<>();
        List<Clause> clauses = elements.stream().flatMap(e -> e.clauses().stream()).toList();
        for (Clause cl : clauses) {
            Cons match = null;
            for (Cons k : cons) {
                if (used.contains(k.name)) {
                    continue;
                }
                boolean ok = cl.name() != null ? cl.name().equals(k.name)
                        : (cl.type() == k.type && (k.type == 'C' ? norm(cl.check()).equals(norm(k.check)) : cl.columns().equals(k.columns)));
                if (ok) {
                    match = k;
                    break;
                }
            }
            if (match != null) {
                used.add(match.name);
                out.put(match.name, cl.range());
            }
        }
        return out;
    }

    private static String norm(String s) {
        return s == null ? "" : s.replaceAll("\\s+", "").toUpperCase(Locale.ROOT);
    }

    private static void createTableSteps(String sql, Plan p, Map<String, Object> after, List<Map<String, Object>> steps) {
        List<Map<String, Object>> cols = maps(after.get("columns"));
        List<Map<String, Object>> adds = new ArrayList<>();
        adds.add(item("table", p.name(), null));
        for (Map<String, Object> col : cols) {
            adds.add(item("column", p.name(), (String) col.get("name")));
        }
        steps.add(ddlStep(1, p.head(), Msg.of("step.ddl.createTable", "table", p.name(), "columns", cols.size()),
                List.of(Msg.of("hint.ddl.oneStatement")), p.action(), adds, List.of()));
        List<Cons> cons = constraints(after);
        constraintSteps(sql, p, after, cons, ranges(elements(sql, p.body()), cons), steps, null);
    }

    private static void alterSteps(String sql, Plan p, Map<String, Object> before, Map<String, Object> after,
                                   List<Map<String, Object>> steps) {
        Set<String> oldCols = new HashSet<>(maps(before.get("columns")).stream().map(x -> (String) x.get("name")).toList());
        List<String> newCols = maps(after.get("columns")).stream().map(x -> (String) x.get("name"))
                .filter(n -> !oldCols.contains(n)).toList();
        Set<String> oldCons = new HashSet<>(constraints(before).stream().map(Cons::name).toList());
        List<Cons> newCons = constraints(after).stream().filter(k -> !oldCons.contains(k.name)).toList();
        List<Element> elements = elements(sql, p.body());
        boolean single = elements.size() == 1;
        if (!newCols.isEmpty()) {
            List<Map<String, Object>> adds = new ArrayList<>();
            for (String n : newCols) {
                adds.add(item("column", p.name(), n));
            }
            Range r = single && elements.get(0).column() != null ? p.addRange() : null;
            steps.add(ddlStep(steps.size() + 1, r, Msg.of("step.ddl.addColumn", "table", p.name(), "columns",
                    String.join(", ", newCols)), List.of(Msg.of("hint.ddl.addColumn")), p.action(), adds, List.of()));
        }
        Map<String, Range> ranges = ranges(elements, newCons);
        if (single && newCols.isEmpty() && ranges.size() == 1) {
            ranges.replaceAll((k, v) -> p.addRange());
        }
        constraintSteps(sql, p, after, newCons, ranges, steps, Msg.of("hint.ddl.checkExisting"));
    }

    private static void constraintSteps(String sql, Plan p, Map<String, Object> after, List<Cons> cons, Map<String, Range> ranges,
                                        List<Map<String, Object>> steps, Map<String, Object> extraHint) {
        List<Cons> ordered = new ArrayList<>(cons);
        ordered.sort((a, b) -> {
            Range ra = ranges.get(a.name);
            Range rb = ranges.get(b.name);
            return Integer.compare(ra == null ? Integer.MAX_VALUE : ra.start(), rb == null ? Integer.MAX_VALUE : rb.start());
        });
        for (Cons k : ordered) {
            String cols = String.join(", ", k.columns);
            Map<String, Object> expl = switch (k.type) {
                case 'P' -> Msg.of("step.ddl.primaryKey", "constraint", k.name, "columns", cols);
                case 'U' -> Msg.of("step.ddl.unique", "constraint", k.name, "columns", cols);
                case 'R' -> Msg.of("step.ddl.foreignKey", "constraint", k.name, "columns", cols, "refTable", k.refTable);
                default -> Msg.of("step.ddl.check", "constraint", k.name, "condition", k.check);
            };
            List<Map<String, Object>> hints = new ArrayList<>();
            switch (k.type) {
                case 'P' -> hints.add(Msg.of("hint.ddl.pkMeans"));
                case 'U' -> hints.add(Msg.of("hint.ddl.uniqueNull"));
                case 'R' -> hints.add(Msg.of("hint.ddl.parentFirst"));
                default -> hints.add(Msg.of("hint.check.nullPasses"));
            }
            if (extraHint != null) {
                hints.add(0, extraHint);
            }
            steps.add(ddlStep(steps.size() + 1, ranges.get(k.name), expl, hints, p.action(),
                    List.of(item("constraint", (String) after.get("name"), k.name)), List.of()));
        }
    }

    // ------------------------------------------------------------------ errors

    private static Map<String, Object> error(String sql, Plan p, SQLException e, int timeout) {
        int code = e.getErrorCode();
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("code", String.format("ORA-%05d", code));
        err.put("message", OracleErrors.cleanMessage(e.getMessage()));
        Range at = null;
        Map<String, Object> friendly;
        switch (code) {
            case 955 -> {
                at = p.nameRange();
                friendly = Msg.of("error.nameUsed", "name", p.name());
            }
            case 942 -> {
                at = p.nameRange();
                friendly = Msg.of("error.tableNotFound", "name", p.table() == null ? p.name() : p.table());
            }
            case 1418 -> {
                at = p.nameRange();
                friendly = Msg.of("error.indexNotFound", "name", p.name());
            }
            case 2443 -> {
                at = p.nameRange();
                friendly = Msg.of("error.constraintNotFound", "name", p.name());
            }
            case 2264 -> friendly = Msg.of("error.constraintNameUsed");
            case 2260 -> friendly = Msg.of("error.onePrimaryKey", "table", p.table());
            case 2449 -> {
                at = p.nameRange();
                friendly = Msg.of("error.dropParent", "table", p.table());
            }
            case 2299 -> friendly = Msg.of("error.cannotValidateUnique");
            case 2293 -> friendly = Msg.of("error.cannotValidateCheck");
            case 2298 -> friendly = Msg.of("error.cannotValidateFk");
            case 1031 -> friendly = Msg.of("error.privileges");
            case 1013 -> friendly = Msg.of("error.timeout", "seconds", timeout);
            default -> friendly = Msg.of("error.generic");
        }
        err.put("friendly", friendly);
        err.put("sqlRange", Msg.range(at));
        return err;
    }

    // ------------------------------------------------------------------ JSON

    private static Map<String, Object> item(String kind, String table, String name) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("kind", kind);
        m.put("table", table);
        m.put("name", name);
        return m;
    }

    private static Map<String, Object> ddlStep(int no, Range range, Map<String, Object> explanation, List<Map<String, Object>> hints,
                                               String action, List<Map<String, Object>> adds, List<Map<String, Object>> removes) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("id", "ddl" + no);
        s.put("clause", "DDL");
        s.put("sqlRange", Msg.range(range));
        s.put("explanation", explanation);
        s.put("hints", hints);
        s.put("columns", List.of());
        s.put("rows", List.of());
        s.put("rowCount", 0);
        s.put("rowLimitHit", false);
        Map<String, Object> ddl = new LinkedHashMap<>();
        ddl.put("action", action);
        ddl.put("adds", adds);
        if (!removes.isEmpty()) {
            ddl.put("removes", removes);
        }
        s.put("detail", Map.of("ddl", ddl));
        return s;
    }

    private static Map<String, Object> doc(String sql, String target, List<Map<String, Object>> tables,
                                           Map<String, Map<String, Object>> entities, List<Map<String, Object>> steps,
                                           Map<String, Object> error) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("formatVersion", SelectStepper.FORMAT_VERSION);
        d.put("source", "oracle");
        d.put("dataset", "oracle");
        Map<String, Object> statement = new LinkedHashMap<>();
        statement.put("sql", sql);
        statement.put("kind", "DDL");
        Map<String, Object> src = new LinkedHashMap<>();
        src.put("table", target);
        src.put("alias", null);
        statement.put("sources", List.of(src));
        d.put("statement", statement);
        d.put("schema", Map.of("tables", tables));
        d.put("entities", entities);
        d.put("steps", steps);
        d.put("result", null);
        d.put("error", error);
        return d;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> maps(Object o) {
        return o == null ? List.of() : (List<Map<String, Object>>) o;
    }

    @SuppressWarnings("unchecked")
    private static List<String> strings(Object o) {
        return o == null ? List.of() : (List<String>) o;
    }

    private static String quote(String s) {
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }
}
