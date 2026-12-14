package io.github.peilicode.sqlbuehne.step;

import io.github.peilicode.sqlbuehne.db.Catalog;
import io.github.peilicode.sqlbuehne.db.Values;
import io.github.peilicode.sqlbuehne.step.SqlScanner.FromItem;
import io.github.peilicode.sqlbuehne.step.SqlScanner.Range;
import io.github.peilicode.sqlbuehne.step.SqlScanner.Token;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import net.sf.jsqlparser.JSQLParserException;
import net.sf.jsqlparser.parser.CCJSqlParserUtil;
import net.sf.jsqlparser.schema.Table;
import net.sf.jsqlparser.statement.select.Join;
import net.sf.jsqlparser.statement.select.PlainSelect;

/**
 * Turns one SELECT into step JSON by running partial queries on Oracle (FROM, each JOIN, WHERE as a
 * CASE flag, GROUP BY keys and aggregates, HAVING flag, the select list, ORDER BY). Everything runs in a
 * READ ONLY transaction that is rolled back at the end. Same facts as the demo generator.
 */
public final class SelectStepper {

    public static final String FORMAT_VERSION = "1.3";
    private static final Set<String> AGGREGATES = Set.of(
            "COUNT", "SUM", "AVG", "MIN", "MAX", "STDDEV", "VARIANCE", "MEDIAN", "LISTAGG");
    private static final Pattern FETCH = Pattern.compile("(?i)FETCH\\s+(FIRST|NEXT)\\s+(\\d+)\\s+ROWS?\\s+ONLY");
    private static final Pattern EQ_NULL = Pattern.compile("(?i)(=|<>|!=|\\^=)\\s*NULL\\b");

    private final Connection c;
    private final String sql;
    private final String currentSchema;
    private final int maxRows;
    private final int timeout;
    private SqlScanner.Clauses cl;

    /** One table in FROM/JOIN. */
    private record Source(String table, String owner, String alias, String qualifier, Map<String, Object> meta,
                          List<String> columns, List<String> pk) {
        String key() {
            return alias != null ? alias.toUpperCase(Locale.ROOT) : table;
        }
    }

    private final List<Source> sources = new ArrayList<>();
    private final Map<String, Map<String, Object>> entities = new LinkedHashMap<>();
    /** per source index: ROWID → entity id, in table order */
    private final List<Map<String, String>> entityOf = new ArrayList<>();
    /** column refs (source index, column) in WHERE parts with "(+)", per join index */
    private final Map<Integer, List<Range>> plusConds = new HashMap<>();
    private final List<Range> plainConds = new ArrayList<>();

    private SelectStepper(Connection c, String sql, String currentSchema, int maxRows, int timeout) {
        this.c = c;
        this.sql = sql;
        this.currentSchema = currentSchema;
        this.maxRows = maxRows;
        this.timeout = timeout;
    }

    /** Runs the statement and builds the step document. The caller has checked it with {@link Statements#classify}. */
    public static Map<String, Object> run(Connection c, String currentSchema, String sql, int maxRows, int timeout)
            throws SQLException {
        for (int attempt = 1; ; attempt++) {
            SelectStepper s = new SelectStepper(c, sql, currentSchema, maxRows, timeout);
            c.rollback();
            try (Statement st = c.createStatement()) {
                st.execute("SET TRANSACTION READ ONLY");
            }
            Map<String, Object> doc;
            try {
                doc = s.build();
            } finally {
                c.rollback();
            }
            if (attempt >= TABLE_CHANGED_TRIES || !tableJustChanged(doc)) {
                return doc;
            }
            pause();
        }
    }

    /**
     * ORA-01466: for about a second after DDL on a table (measured on Oracle Free 23), a READ ONLY transaction
     * cannot read it. Waiting briefly and starting a new transaction helps.
     */
    static final int TABLE_CHANGED_TRIES = 12;

    private static boolean tableJustChanged(Map<String, Object> doc) {
        return doc.get("error") instanceof Map<?, ?> e && "ORA-01466".equals(e.get("code"));
    }

    static void pause() {
        try {
            Thread.sleep(250);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    // ------------------------------------------------------------------ document

    private Map<String, Object> build() throws SQLException {
        String stmt = sql.substring(0, SqlScanner.statementEnd(sql));
        try {
            cl = SqlScanner.clauses(sql);
        } catch (RuntimeException e) {
            cl = null;
        }
        Result original;
        try {
            original = query(stmt, true);
        } catch (SQLException e) {
            if (e.getErrorCode() == 0) {
                throw e;
            }
            c.rollback();
            try (Statement st = c.createStatement()) {
                st.execute("SET TRANSACTION READ ONLY");
            }
            return doc(List.of(), null, OracleErrors.toJson(c, sql, e, cl, timeout), List.of());
        }
        try {
            List<Map<String, Object>> steps = steps();
            Map<String, Object> last = steps.get(steps.size() - 1);
            Map<String, Object> result = resultFromSteps(last);
            if (!sameRows(result, original, cl.orderBy() != null)) {
                return resultOnly(original, Msg.of("notice.checkFailed"));
            }
            result.put("rowLimitHit", original.limitHit);
            return doc(steps, result, null, List.of());
        } catch (Unsupported u) {
            return resultOnly(original, u.message());
        } catch (SQLException | RuntimeException e) {
            if (Boolean.getBoolean("sqlbuehne.debugSteps")) {
                throw new IllegalStateException("step building failed for: " + sql, e);
            }
            return resultOnly(original, Msg.of("notice.notAnimated"));
        }
    }

    private Map<String, Object> doc(List<Map<String, Object>> steps, Map<String, Object> result, Map<String, Object> error,
                                    List<Map<String, Object>> notices) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("formatVersion", FORMAT_VERSION);
        d.put("source", "oracle");
        d.put("dataset", "oracle");
        Map<String, Object> statement = new LinkedHashMap<>();
        statement.put("sql", sql);
        statement.put("kind", "SELECT");
        List<Map<String, Object>> src = new ArrayList<>();
        for (Source s : sources) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("table", s.table);
            m.put("alias", s.alias);
            src.add(m);
        }
        statement.put("sources", src);
        d.put("statement", statement);
        List<Object> tables = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Source s : sources) {
            if (seen.add(s.owner + "." + s.table)) {
                tables.add(s.meta);
            }
        }
        d.put("schema", Map.of("tables", tables));
        d.put("entities", steps.isEmpty() ? Map.of() : entities);
        d.put("steps", steps);
        d.put("result", result);
        d.put("error", error);
        if (!notices.isEmpty()) {
            d.put("notices", notices);
        }
        return d;
    }

    private Map<String, Object> resultOnly(Result original, Map<String, Object> notice) {
        sources.clear();
        Map<String, Object> result = new LinkedHashMap<>();
        List<Map<String, Object>> cols = new ArrayList<>();
        for (int i = 0; i < original.labels.size(); i++) {
            Map<String, Object> col = new LinkedHashMap<>();
            col.put("label", original.labels.get(i));
            col.put("type", original.types.get(i));
            cols.add(col);
        }
        result.put("columns", cols);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (String[] r : original.rows) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("rowId", null);
            row.put("cells", Arrays.asList(r));
            rows.add(row);
        }
        result.put("rows", rows);
        result.put("rowCount", rows.size());
        result.put("rowLimitHit", original.limitHit);
        return doc(List.of(), result, null, List.of(notice));
    }

    private static Map<String, Object> resultFromSteps(Map<String, Object> last) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("columns", last.get("columns"));
        List<Map<String, Object>> rows = new ArrayList<>();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> stepRows = (List<Map<String, Object>>) last.get("rows");
        for (Map<String, Object> r : stepRows) {
            String status = (String) r.get("status");
            if ("removed".equals(status) || "merged".equals(status)) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("rowId", r.get("rowId"));
            row.put("cells", r.get("cells"));
            rows.add(row);
        }
        result.put("rows", rows);
        result.put("rowCount", rows.size());
        result.put("rowLimitHit", false);
        return result;
    }

    /** The steps must end with exactly the rows Oracle returns for the statement itself. */
    @SuppressWarnings("unchecked")
    private static boolean sameRows(Map<String, Object> result, Result original, boolean ordered) {
        List<String> a = new ArrayList<>();
        for (Map<String, Object> r : (List<Map<String, Object>>) result.get("rows")) {
            a.add(String.valueOf(r.get("cells")));
        }
        List<String> b = new ArrayList<>();
        for (String[] r : original.rows) {
            b.add(String.valueOf(Arrays.asList(r)));
        }
        if (original.limitHit) {
            return true; // cut result: cannot compare completely
        }
        if (!ordered) {
            a.sort(null);
            b.sort(null);
        }
        return a.equals(b);
    }

    // ------------------------------------------------------------------ analysis

    private PlainSelect parse() {
        net.sf.jsqlparser.statement.Statement st;
        try {
            st = CCJSqlParserUtil.parse(sql.substring(0, SqlScanner.statementEnd(sql)));
        } catch (JSQLParserException e) {
            throw new Unsupported("notice.parserUnknown");
        }
        if (!(st instanceof PlainSelect ps)) {
            throw new Unsupported("notice.unsupported.setOperation");
        }
        if (ps.getWithItemsList() != null && !ps.getWithItemsList().isEmpty()) {
            throw new Unsupported("notice.unsupported.with");
        }
        if (cl == null || cl.from() == null || !cl.otherClauses().isEmpty()) {
            throw new Unsupported("notice.unsupported.clause");
        }
        for (Token t : SqlScanner.tokens(sql)) {
            if (t.kind() == 'w' && ("ROWNUM".equals(t.upper()) || "LEVEL".equals(t.upper()) || "PRIOR".equals(t.upper()))) {
                throw new Unsupported("notice.unsupported.rownum");
            }
            if (t.kind() == 'w' && "OVER".equals(t.upper())) {
                throw new Unsupported("notice.unsupported.analytic");
            }
            if (t.kind() == 'w' && t.depth() == 0 && Set.of("ROLLUP", "CUBE", "GROUPING").contains(t.upper())) {
                throw new Unsupported("notice.unsupported.grouping");
            }
        }
        return ps;
    }

    private void loadSources(PlainSelect ps) throws SQLException {
        List<Object> items = new ArrayList<>();
        items.add(ps.getFromItem());
        List<Join> joins = ps.getJoins() == null ? List.of() : ps.getJoins();
        for (Join j : joins) {
            items.add(j.getFromItem());
        }
        if (items.size() != cl.fromItems().size()) {
            throw new Unsupported("notice.unsupported.clause");
        }
        if (items.size() > 3) {
            throw new Unsupported("notice.unsupported.manyTables");
        }
        for (int i = 0; i < items.size(); i++) {
            if (!(items.get(i) instanceof Table t)) {
                throw new Unsupported("notice.unsupported.subquery");
            }
            String name = ident(t.getName());
            String owner = t.getSchemaName() == null ? currentSchema : ident(t.getSchemaName());
            String alias = t.getAlias() == null ? null : t.getAlias().getName();
            FromItem fi = cl.fromItems().get(i);
            String refText = fi.tableRef().text(sql);
            String qualifier = alias != null ? alias : refText.trim().split("\\s+")[0];
            Map<String, Object> meta = Catalog.table(c, owner, name, timeout);
            if (meta == null) {
                throw new Unsupported("notice.unsupported.view");
            }
            @SuppressWarnings("unchecked")
            List<String> cols = ((List<Map<String, Object>>) meta.get("columns")).stream()
                    .map(m -> (String) m.get("name")).toList();
            @SuppressWarnings("unchecked")
            Map<String, Object> pkMap = (Map<String, Object>) meta.get("primaryKey");
            @SuppressWarnings("unchecked")
            List<String> pk = pkMap == null ? List.of() : (List<String>) pkMap.get("columns");
            sources.add(new Source(name, owner, alias, qualifier, meta, cols, pk));
        }
        // entities: every row of every source table, in table order
        Map<String, Map<String, String>> loaded = new HashMap<>();
        for (Source s : sources) {
            String key = s.owner + "." + s.table;
            if (!loaded.containsKey(key)) {
                Result r = query("SELECT ROWID, t.* FROM " + quote(s.owner) + "." + quote(s.table) + " t", false);
                if (r.limitHit) {
                    throw new Unsupported("notice.tooManyRows", "table", s.table, "max", maxRows);
                }
                Map<String, String> ids = new LinkedHashMap<>();
                long count = 0;
                for (String[] row : r.rows) {
                    Map<String, Object> values = new LinkedHashMap<>();
                    for (int k = 0; k < s.columns.size(); k++) {
                        values.put(s.columns.get(k), row[k + 1]);
                    }
                    Map<String, Object> keyMap = new LinkedHashMap<>();
                    for (String p : s.pk) {
                        keyMap.put(p, values.get(p));
                    }
                    String id = s.table + "#" + (s.pk.isEmpty() ? row[0]
                            : s.pk.stream().map(p -> values.get(p) == null ? "NULL" : (String) values.get(p)).collect(Collectors.joining("|")));
                    Map<String, Object> e = new LinkedHashMap<>();
                    e.put("table", s.table);
                    e.put("key", keyMap);
                    if (s.pk.isEmpty()) {
                        e.put("rowid", row[0]);
                    }
                    e.put("values", values);
                    entities.put(id, e);
                    ids.put(row[0], id);
                    count++;
                }
                s.meta.put("rowCount", count);
                loaded.put(key, ids);
            }
            entityOf.add(loaded.get(key));
        }
    }

    /** Splits the WHERE into "(+)" join conditions (per join step) and the rest. */
    private void splitWhere() {
        if (cl.whereCond() == null) {
            return;
        }
        for (Range part : SqlScanner.splitAnd(sql, cl.whereCond())) {
            List<Ref> refs = refs(part);
            boolean plus = refs.stream().anyMatch(r -> r.plus);
            if (plus) {
                int at = refs.stream().mapToInt(r -> r.source).max().orElse(0);
                plusConds.computeIfAbsent(Math.max(at, 1), k -> new ArrayList<>()).add(part);
            } else {
                plainConds.add(part);
            }
        }
    }

    /** A column reference in a condition: which source, which column, followed by "(+)"? */
    private record Ref(int source, String column, boolean plus) {
    }

    private List<Ref> refs(Range in) {
        List<Token> toks = SqlScanner.tokens(sql).stream()
                .filter(t -> t.start() >= in.start() && t.end() <= in.end()).toList();
        List<Ref> out = new ArrayList<>();
        for (int k = 0; k < toks.size(); k++) {
            Token t = toks.get(k);
            if (t.kind() != 'w' && t.kind() != 'q') {
                continue;
            }
            if (k > 0 && toks.get(k - 1).kind() == '.') {
                continue; // part of a chain already handled
            }
            List<String> chain = new ArrayList<>();
            chain.add(t.kind() == 'q' ? t.upper() : t.upper());
            int j = k;
            while (j + 2 < toks.size() && toks.get(j + 1).kind() == '.'
                    && (toks.get(j + 2).kind() == 'w' || toks.get(j + 2).kind() == 'q')) {
                chain.add(toks.get(j + 2).upper());
                j += 2;
            }
            if (j + 1 < toks.size() && toks.get(j + 1).kind() == '(') {
                boolean plus = j + 3 < toks.size() && toks.get(j + 2).kind() == '+' && toks.get(j + 3).kind() == ')';
                if (!plus) {
                    continue; // function call
                }
            }
            boolean plus = j + 3 < toks.size() && toks.get(j + 1).kind() == '(' && toks.get(j + 2).kind() == '+'
                    && toks.get(j + 3).kind() == ')';
            String column = chain.get(chain.size() - 1);
            int src = -1;
            if (chain.size() >= 2) {
                String q = chain.get(chain.size() - 2);
                for (int s = 0; s < sources.size(); s++) {
                    if (sources.get(s).key().equals(q) || (sources.get(s).alias == null && sources.get(s).table.equals(q))) {
                        src = s;
                    }
                }
            } else {
                for (int s = 0; s < sources.size(); s++) {
                    if (sources.get(s).columns.contains(column)) {
                        src = src == -1 ? s : -2; // -2: ambiguous
                    }
                }
            }
            if (src >= 0 && sources.get(src).columns.contains(column)) {
                out.add(new Ref(src, column, plus));
            }
            k = j;
        }
        return out;
    }

    // ------------------------------------------------------------------ steps

    private List<Map<String, Object>> steps() throws SQLException {
        PlainSelect ps = parse();
        loadSources(ps);
        splitWhere();
        int n = sources.size();
        List<Map<String, Object>> steps = new ArrayList<>();

        // FROM
        List<String[]> current = new ArrayList<>();
        for (String rid : entityOf.get(0).keySet()) {
            current.add(new String[]{rid});
        }
        steps.add(step("from", "FROM", cl.fromItems().get(0).range(),
                Msg.of("step.from", "table", sources.get(0).table, "rows", current.size()),
                rawColumns(1), rawRows(current, 1, "kept", null), null, null));

        // JOINs
        List<Join> joins = ps.getJoins() == null ? List.of() : ps.getJoins();
        for (int k = 1; k < n; k++) {
            current = joinStep(steps, joins.get(k - 1), k, current);
        }

        // WHERE (without the "(+)" join conditions)
        String fromWhere = cl.from().text(sql) + (cl.where() != null ? " " + cl.where().text(sql) : "");
        if (!plainConds.isEmpty()) {
            current = whereStep(steps, current);
        }

        // GROUP BY / aggregates
        List<Range> aggRanges = new ArrayList<>();
        Set<String> aggSeen = new HashSet<>();
        for (Range in : new Range[]{cl.selectList(), cl.havingCond(), cl.orderByList()}) {
            for (Range r : SqlScanner.functionCalls(sql, in, AGGREGATES)) {
                if (aggSeen.add(norm(r.text(sql)))) {
                    aggRanges.add(r);
                }
            }
        }
        boolean grouped = cl.groupBy() != null || !aggRanges.isEmpty();
        List<Range> gexprs = cl.groupBy() == null ? List.of() : SqlScanner.splitList(sql, cl.groupByList());
        String groupClause = cl.groupBy() == null ? "" : " " + cl.groupBy().text(sql);
        String havingClause = cl.having() == null ? "" : " " + cl.having().text(sql);
        List<Map<String, Object>> gcols = null;
        List<Group> groups = null;
        if (grouped) {
            groups = new ArrayList<>();
            gcols = groupStep(steps, current, gexprs, aggRanges, fromWhere, groups);
            if (cl.having() != null) {
                groups = havingStep(steps, groups, gexprs, gcols, fromWhere + groupClause);
            }
        }

        // SELECT
        String selExpanded = expandStars();
        List<Map<String, Object>> selCols;
        Map<String, List<String>> cellsByKey = new HashMap<>();
        String rowids = rowidList(n);
        if (!grouped) {
            Result r = query("SELECT " + selExpanded + ", " + rowids + " " + fromWhere, false);
            int m = r.labels.size() - n;
            selCols = selectColumns(r, m);
            for (String[] row : r.rows) {
                cellsByKey.put(tupleKey(Arrays.copyOfRange(row, m, m + n)), Arrays.asList(Arrays.copyOfRange(row, 0, m)));
            }
        } else {
            String gtext = keyColumns(gexprs);
            Result r = query("SELECT " + selExpanded + (gexprs.isEmpty() ? "" : ", " + gtext) + " " + fromWhere
                    + groupClause + havingClause, false);
            int m = r.labels.size() - gexprs.size();
            selCols = selectColumns(r, m);
            for (String[] row : r.rows) {
                cellsByKey.put(keyOf(Arrays.copyOfRange(row, m, row.length)), Arrays.asList(Arrays.copyOfRange(row, 0, m)));
            }
        }
        // the rows from here on: tuples (not grouped) or groups
        List<Line> lines = new ArrayList<>();
        if (!grouped) {
            for (String[] t : current) {
                List<String> cells = cellsByKey.get(tupleKey(t));
                if (cells == null) {
                    throw new IllegalStateException("select row missing");
                }
                lines.add(new Line(rowId(t), entityIds(t), null, cells, t, null));
            }
        } else {
            for (Group g : groups) {
                List<String> cells = cellsByKey.get(keyOf(g.key.toArray(String[]::new)));
                if (cells == null) {
                    throw new IllegalStateException("select group missing");
                }
                lines.add(new Line(g.id, List.of(), g.members, cells, null, g));
            }
        }
        String colNames = selCols.stream().map(m -> (String) m.get("label")).collect(Collectors.joining(", "));
        steps.add(step("select", "SELECT", cl.select(), Msg.of("step.select", "columns", colNames),
                selCols, lineRows(lines, "kept"), null, null));

        // DISTINCT
        if (cl.distinct() != null) {
            Map<List<String>, Line> first = new HashMap<>();
            List<Map<String, Object>> out = new ArrayList<>();
            List<Line> kept = new ArrayList<>();
            for (Line l : lines) {
                Line f = first.get(l.cells);
                if (f != null) {
                    Map<String, Object> row = lineRow(l, "merged");
                    row.put("note", Msg.of("note.distinct.duplicate", "row",
                            f.cells.stream().map(v -> v == null ? "NULL" : v).collect(Collectors.joining(", "))));
                    row.put("mergedInto", f.rowId);
                    out.add(row);
                } else {
                    first.put(l.cells, l);
                    out.add(lineRow(l, "kept"));
                    kept.add(l);
                }
            }
            steps.add(step("distinct", "DISTINCT", cl.distinct(),
                    Msg.of("step.distinct", "kept", kept.size(), "merged", lines.size() - kept.size()),
                    selCols, out, null, null));
            lines = kept;
        }

        // ORDER BY
        if (cl.orderBy() != null) {
            String order = " " + cl.orderBy().text(sql);
            List<Line> sorted = new ArrayList<>();
            if (cl.distinct() != null) {
                Result r = query("SELECT DISTINCT " + selExpanded + " " + fromWhere + groupClause + havingClause + order, false);
                Map<List<String>, Line> byCells = new HashMap<>();
                lines.forEach(l -> byCells.put(l.cells, l));
                for (String[] row : r.rows) {
                    sorted.add(byCells.get(Arrays.asList(row)));
                }
            } else if (!grouped) {
                Result r = query("SELECT " + selExpanded + ", " + rowids + " " + fromWhere + order, false);
                Map<String, Line> byKey = new HashMap<>();
                lines.forEach(l -> byKey.put(tupleKey(l.tuple), l));
                int m = r.labels.size() - n;
                for (String[] row : r.rows) {
                    sorted.add(byKey.get(tupleKey(Arrays.copyOfRange(row, m, m + n))));
                }
            } else if (!gexprs.isEmpty()) {
                Result r = query("SELECT " + selExpanded + ", " + keyColumns(gexprs) + " " + fromWhere + groupClause + havingClause + order, false);
                Map<String, Line> byKey = new HashMap<>();
                lines.forEach(l -> byKey.put(keyOf(l.group.key.toArray(String[]::new)), l));
                int m = r.labels.size() - gexprs.size();
                for (String[] row : r.rows) {
                    sorted.add(byKey.get(keyOf(Arrays.copyOfRange(row, m, row.length))));
                }
            } else {
                sorted.addAll(lines);
            }
            if (sorted.size() != lines.size() || sorted.contains(null)) {
                throw new IllegalStateException("order mismatch");
            }
            lines = sorted;
            List<Map<String, Object>> keys = new ArrayList<>();
            for (Range item : SqlScanner.splitList(sql, cl.orderByList())) {
                keys.add(sortKey(item.text(sql)));
            }
            Map<String, Object> detail = new LinkedHashMap<>();
            detail.put("sortKeys", keys);
            steps.add(step("orderBy", "ORDER_BY", cl.orderBy(), Msg.of("step.orderBy", "keys", cl.orderByList().text(sql)),
                    selCols, lineRows(lines, "kept"), detail, null));
        }

        // FETCH FIRST n ROWS ONLY
        if (cl.fetch() != null) {
            Matcher fm = FETCH.matcher(cl.fetch().text(sql).replaceAll("\\s+", " "));
            if (!fm.matches()) {
                throw new Unsupported("notice.unsupported.fetch");
            }
            int rows = Integer.parseInt(fm.group(2));
            List<Map<String, Object>> out = new ArrayList<>();
            for (int i = 0; i < lines.size(); i++) {
                out.add(lineRow(lines.get(i), i < rows ? "kept" : "removed"));
            }
            Map<String, Object> detail = new LinkedHashMap<>();
            detail.put("fetch", Map.of("rows", rows));
            steps.add(step("fetch", "FETCH", cl.fetch(),
                    Msg.of("step.fetch", "rows", rows, "removed", Math.max(0, lines.size() - rows)),
                    selCols, out, detail, List.of()));
        }
        return steps;
    }

    /** A row from the SELECT step on: a tuple of source rows, or a group. */
    private record Line(String rowId, List<String> entities, List<String> members, List<String> cells, String[] tuple,
                        Group group) {
    }

    private static final class Group {
        String id;
        List<String> key;
        List<String> aggs;
        List<String> members = new ArrayList<>();
    }

    private List<String[]> joinStep(List<Map<String, Object>> steps, Join join, int k, List<String[]> current)
            throws SQLException {
        FromItem item = cl.fromItems().get(k);
        Source src = sources.get(k);
        String type;
        String syntax;
        String condition;
        Range range = item.range();
        String extraWhere = "";
        List<Range> plusUpToK = new ArrayList<>();
        for (int j = 1; j <= k; j++) {
            plusUpToK.addAll(plusConds.getOrDefault(j, List.of()));
        }
        if (item.kind() == FromItem.COMMA) {
            List<Range> mine = plusConds.getOrDefault(k, List.of());
            if (mine.isEmpty()) {
                type = "CROSS";
                syntax = "COMMA";
                condition = null;
            } else {
                syntax = "ORACLE_PLUS";
                boolean newIsOptional = mine.stream().flatMap(r -> refs(r).stream()).anyMatch(r -> r.plus && r.source == k);
                type = newIsOptional ? "LEFT" : "RIGHT";
                condition = mine.stream().map(r -> r.text(sql)).collect(Collectors.joining(" AND "));
                range = cl.where();
            }
        } else {
            syntax = "ANSI";
            if (join.isCross()) {
                type = "CROSS";
            } else if (join.isFull()) {
                type = "FULL";
            } else if (join.isLeft()) {
                type = "LEFT";
            } else if (join.isRight()) {
                type = "RIGHT";
            } else {
                type = "INNER";
            }
            if (join.isNatural()) {
                throw new Unsupported("notice.unsupported.natural");
            }
            condition = item.condition() == null ? null : item.condition().text(sql);
        }
        if (!plusUpToK.isEmpty()) {
            extraWhere = " WHERE " + plusUpToK.stream().map(r -> "(" + r.text(sql) + ")").collect(Collectors.joining(" AND "));
        }
        String fromText = sql.substring(cl.from().start(), cl.fromItems().get(k).range().end());
        Result r = query("SELECT " + rowidList(k + 1) + " " + fromText + extraWhere, false);

        Map<String, List<String>> hits = new HashMap<>();
        Set<String> rightMatched = new HashSet<>();
        Set<String> rightAlone = new HashSet<>();
        Set<String> leftAlone = new HashSet<>();
        for (String[] row : r.rows) {
            String prefix = tupleKey(Arrays.copyOf(row, k));
            String right = row[k];
            boolean prefixEmpty = Arrays.stream(row, 0, k).allMatch(v -> v == null);
            if (right == null) {
                leftAlone.add(prefix);
            } else if (prefixEmpty) {
                rightAlone.add(right);
            } else {
                hits.computeIfAbsent(prefix, x -> new ArrayList<>()).add(right);
                rightMatched.add(right);
            }
        }
        List<String> rightOrder = new ArrayList<>(entityOf.get(k).keySet());
        Map<String, Integer> pos = new HashMap<>();
        for (int i = 0; i < rightOrder.size(); i++) {
            pos.put(rightOrder.get(i), i);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        List<String[]> next = new ArrayList<>();
        int matched = 0;
        int unmatched = 0;
        int removed = 0;
        for (String[] t : current) {
            List<String> h = new ArrayList<>(hits.getOrDefault(tupleKey(t), List.of()));
            h.sort((a, b) -> Integer.compare(pos.getOrDefault(a, 0), pos.getOrDefault(b, 0)));
            for (String right : h) {
                String[] nt = Arrays.copyOf(t, k + 1);
                nt[k] = right;
                next.add(nt);
                out.add(rawRow(nt, k + 1, "kept", null));
                matched++;
            }
            if (h.isEmpty()) {
                String[] nt = Arrays.copyOf(t, k + 1);
                Map<String, Object> note = Msg.of("note.join.noPartner", "table", src.table);
                if (leftAlone.contains(tupleKey(t))) {
                    next.add(nt);
                    out.add(rawRow(nt, k + 1, "unmatched", note));
                    unmatched++;
                } else {
                    out.add(rawRow(nt, k + 1, "removed", note));
                    removed++;
                }
            }
        }
        if (!"CROSS".equals(type)) {
            String leftName = k == 1 ? sources.get(0).table
                    : sources.subList(0, k).stream().map(s -> s.table).collect(Collectors.joining("+"));
            for (String right : rightOrder) {
                if (rightMatched.contains(right)) {
                    continue;
                }
                String[] nt = new String[k + 1];
                nt[k] = right;
                Map<String, Object> note = Msg.of("note.join.noPartner", "table", leftName);
                if (rightAlone.contains(right)) {
                    next.add(nt);
                    out.add(rawRow(nt, k + 1, "unmatched", note));
                    unmatched++;
                } else {
                    out.add(rawRow(nt, k + 1, "removed", note));
                    removed++;
                }
            }
        }
        Map<String, Object> joinDetail = new LinkedHashMap<>();
        joinDetail.put("type", type);
        joinDetail.put("syntax", syntax);
        joinDetail.put("condition", condition);
        Map<String, Object> source = new LinkedHashMap<>();
        source.put("table", src.table);
        source.put("alias", src.alias);
        joinDetail.put("source", source);
        joinDetail.put("foreignKey", condition == null ? null : foreignKey(condition, k));
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("join", joinDetail);
        String typeKey = type.toLowerCase(Locale.ROOT);
        steps.add(step("join" + k, "JOIN", range,
                Msg.of("step.join." + typeKey, "table", src.table, "condition", condition == null ? "" : condition,
                        "rows", next.size(), "matched", matched, "unmatched", unmatched, "removed", removed,
                        "left", current.size(), "right", rightOrder.size()),
                rawColumns(k + 1), out, detail, null));
        return next;
    }

    /** FK that the join condition follows exactly (child columns = parent key columns), else null. */
    private Map<String, Object> foreignKey(String condition, int k) {
        Map<Integer, List<String>> bySource = new HashMap<>();
        List<Ref[]> pairs = new ArrayList<>();
        for (String part : condition.split("(?i)\\s+AND\\s+")) {
            String[] sides = part.split("=");
            if (sides.length != 2) {
                return null;
            }
            List<Ref> left = refsOfText(sides[0]);
            List<Ref> right = refsOfText(sides[1]);
            if (left.size() != 1 || right.size() != 1) {
                return null;
            }
            pairs.add(new Ref[]{left.get(0), right.get(0)});
        }
        for (Ref[] p : pairs) {
            bySource.computeIfAbsent(p[0].source, x -> new ArrayList<>());
        }
        for (int child = 0; child <= k; child++) {
            for (int parent = 0; parent <= k; parent++) {
                if (child == parent || (child != k && parent != k)) {
                    continue;
                }
                List<String> cc = new ArrayList<>();
                List<String> pc = new ArrayList<>();
                for (Ref[] p : pairs) {
                    if (p[0].source == child && p[1].source == parent) {
                        cc.add(p[0].column);
                        pc.add(p[1].column);
                    } else if (p[1].source == child && p[0].source == parent) {
                        cc.add(p[1].column);
                        pc.add(p[0].column);
                    } else {
                        cc = null;
                        break;
                    }
                }
                if (cc == null) {
                    continue;
                }
                @SuppressWarnings("unchecked")
                List<Map<String, Object>> fks = (List<Map<String, Object>>) sources.get(child).meta.get("foreignKeys");
                for (Map<String, Object> fk : fks) {
                    if (fk.get("refTable").equals(sources.get(parent).table) && fk.get("columns").equals(cc)
                            && fk.get("refColumns").equals(pc)) {
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("name", fk.get("name"));
                        m.put("childAlias", sources.get(child).alias);
                        m.put("childColumns", cc);
                        m.put("parentAlias", sources.get(parent).alias);
                        m.put("parentColumns", pc);
                        return m;
                    }
                }
            }
        }
        return null;
    }

    private List<Ref> refsOfText(String text) {
        int at = sql.indexOf(text);
        if (at < 0) {
            return List.of();
        }
        return refs(new Range(at, at + text.length()));
    }

    private List<String[]> whereStep(List<Map<String, Object>> steps, List<String[]> current) throws SQLException {
        int n = sources.size();
        String cond = plainConds.stream().map(r -> "(" + r.text(sql) + ")").collect(Collectors.joining(" AND "));
        String condText = plainConds.size() == SqlScanner.splitAnd(sql, cl.whereCond()).size()
                ? cl.whereCond().text(sql)
                : plainConds.stream().map(r -> r.text(sql)).collect(Collectors.joining(" AND "));
        List<Range> plusAll = plusConds.values().stream().flatMap(List::stream).toList();
        String extra = plusAll.isEmpty() ? ""
                : " WHERE " + plusAll.stream().map(r -> "(" + r.text(sql) + ")").collect(Collectors.joining(" AND "));
        Result r = query("SELECT " + rowidList(n) + ", CASE WHEN " + cond + " THEN 1 WHEN NOT (" + cond + ") THEN 0 END "
                + cl.from().text(sql) + extra, false);
        Map<String, String> flag = new HashMap<>();
        for (String[] row : r.rows) {
            flag.put(tupleKey(Arrays.copyOf(row, n)), row[n]);
        }
        List<Ref> refs = plainConds.stream().flatMap(p -> refs(p).stream()).toList();
        List<Map<String, Object>> out = new ArrayList<>();
        List<String[]> kept = new ArrayList<>();
        boolean unknown = false;
        for (String[] t : current) {
            String f = flag.get(tupleKey(t));
            Map<String, Object> note = null;
            if (f == null) {
                unknown = true;
                String column = refs.stream().filter(ref -> valueOf(t, ref) == null)
                        .map(ref -> n == 1 ? ref.column : sources.get(ref.source).key() + "." + ref.column).findFirst().orElse(condText);
                note = Msg.of("note.where.nullIsUnknown", "column", column);
            }
            boolean keep = "1".equals(f);
            out.add(rawRow(t, n, keep ? "kept" : "removed", note));
            if (keep) {
                kept.add(t);
            }
        }
        List<Map<String, Object>> hints = new ArrayList<>();
        if (unknown) {
            hints.add(Msg.of("hint.where.nullComparison"));
        }
        if (EQ_NULL.matcher(condText).find()) {
            hints.add(Msg.of("hint.where.isNull"));
        }
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("condition", condText);
        steps.add(step("where", "WHERE", cl.where(),
                Msg.of("step.where", "condition", condText, "kept", kept.size(), "removed", current.size() - kept.size()),
                rawColumns(n), out, detail, hints));
        return kept;
    }

    private String valueOf(String[] tuple, Ref ref) {
        String rid = tuple[ref.source];
        if (rid == null) {
            return null;
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> values = (Map<String, Object>) entities.get(entityOf.get(ref.source).get(rid)).get("values");
        return (String) values.get(ref.column);
    }

    private List<Map<String, Object>> groupStep(List<Map<String, Object>> steps, List<String[]> current, List<Range> gexprs,
                                                List<Range> aggs, String fromWhere, List<Group> groups) throws SQLException {
        int n = sources.size();
        String gtext = gexprs.stream().map(g -> g.text(sql)).collect(Collectors.joining(", "));
        String atext = aggs.stream().map(a -> a.text(sql)).collect(Collectors.joining(", "));
        Map<String, String> groupOfTuple = new HashMap<>();
        if (!gexprs.isEmpty()) {
            Result rows = query("SELECT " + rowidList(n) + ", " + gtext + " " + fromWhere, false);
            for (String[] row : rows.rows) {
                groupOfTuple.put(tupleKey(Arrays.copyOf(row, n)), keyOf(Arrays.copyOfRange(row, n, row.length)));
            }
        }
        String order = gexprs.isEmpty() ? "" : " ORDER BY " + java.util.stream.IntStream.rangeClosed(1, gexprs.size())
                .mapToObj(i -> i + " ASC NULLS LAST").collect(Collectors.joining(", "));
        String select = gexprs.isEmpty() ? atext : gtext + (aggs.isEmpty() ? "" : ", " + atext);
        Result gr = query("SELECT " + select + " " + fromWhere
                + (cl.groupBy() == null ? "" : " " + cl.groupBy().text(sql)) + order, false);
        Map<String, Group> byKey = new LinkedHashMap<>();
        for (String[] row : gr.rows) {
            Group g = new Group();
            g.key = Arrays.asList(Arrays.copyOf(row, gexprs.size()));
            g.aggs = Arrays.asList(Arrays.copyOfRange(row, gexprs.size(), row.length));
            g.id = gexprs.isEmpty() ? "G:*"
                    : "G:" + g.key.stream().map(v -> v == null ? "NULL" : v).collect(Collectors.joining("|"));
            byKey.put(keyOf(g.key.toArray(String[]::new)), g);
            groups.add(g);
        }
        for (String[] t : current) {
            Group g = gexprs.isEmpty() ? groups.get(0) : byKey.get(groupOfTuple.get(tupleKey(t)));
            if (g == null) {
                throw new IllegalStateException("row without group");
            }
            g.members.add(rowId(t));
        }
        // columns: group expressions, then aggregates
        List<Map<String, Object>> cols = new ArrayList<>();
        for (int i = 0; i < gexprs.size(); i++) {
            cols.add(exprColumn(gr.labels.get(i), gexprs.get(i).text(sql), gr.types.get(i), false));
        }
        List<Map<String, Object>> aggDetail = new ArrayList<>();
        for (int i = 0; i < aggs.size(); i++) {
            String text = aggs.get(i).text(sql);
            cols.add(exprColumn(text, text, gr.types.get(gexprs.size() + i), true));
            aggDetail.add(aggregateDetail(text));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Group g : groups) {
            out.add(groupRow(g, "grouped"));
        }
        Map<String, Object> gb = new LinkedHashMap<>();
        gb.put("expressions", gexprs.stream().map(g -> g.text(sql)).toList());
        gb.put("aggregates", aggDetail);
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("groupBy", gb);
        Map<String, Object> expl = gexprs.isEmpty() ? Msg.of("step.groupAll", "rows", current.size())
                : Msg.of("step.groupBy", "expressions", gtext, "groups", groups.size(), "rows", current.size());
        List<Map<String, Object>> hints = new ArrayList<>();
        if (cl.orderBy() == null && !gexprs.isEmpty()) {
            hints.add(Msg.of("hint.group.noOrder"));
        }
        Range range = cl.groupBy() != null ? cl.groupBy() : aggs.get(0);
        steps.add(step("groupBy", "GROUP_BY", range, expl, cols, out, detail, hints));
        return cols;
    }

    private List<Group> havingStep(List<Map<String, Object>> steps, List<Group> groups, List<Range> gexprs,
                                   List<Map<String, Object>> gcols, String fromWhereGroup) throws SQLException {
        String h = cl.havingCond().text(sql);
        String gtext = gexprs.stream().map(g -> g.text(sql)).collect(Collectors.joining(", "));
        Result r = query("SELECT " + (gexprs.isEmpty() ? "" : gtext + ", ") + "CASE WHEN (" + h + ") THEN 1 WHEN NOT (" + h
                + ") THEN 0 END " + fromWhereGroup, false);
        Map<String, String> flag = new HashMap<>();
        for (String[] row : r.rows) {
            flag.put(keyOf(Arrays.copyOf(row, gexprs.size())), row[gexprs.size()]);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        List<Group> kept = new ArrayList<>();
        for (Group g : groups) {
            String f = flag.get(keyOf(g.key.toArray(String[]::new)));
            Map<String, Object> row = groupRow(g, "1".equals(f) ? "kept" : "removed");
            if (f == null) {
                row.put("note", Msg.of("note.where.nullIsUnknown", "column", h));
            }
            out.add(row);
            if ("1".equals(f)) {
                kept.add(g);
            }
        }
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("condition", h);
        steps.add(step("having", "HAVING", cl.having(),
                Msg.of("step.having", "condition", h, "kept", kept.size(), "removed", groups.size() - kept.size()),
                gcols, out, detail, null));
        return kept;
    }

    private Map<String, Object> groupRow(Group g, String status) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("rowId", g.id);
        row.put("entities", List.of());
        row.put("members", g.members);
        row.put("status", status);
        List<String> cells = new ArrayList<>(g.key);
        cells.addAll(g.aggs);
        row.put("cells", cells);
        return row;
    }

    private static Map<String, Object> aggregateDetail(String text) {
        int open = text.indexOf('(');
        int close = text.lastIndexOf(')');
        String fn = text.substring(0, open).trim().toUpperCase(Locale.ROOT);
        String arg = open >= 0 && close > open ? text.substring(open + 1, close).trim() : "";
        boolean distinct = arg.toUpperCase(Locale.ROOT).startsWith("DISTINCT ");
        if (distinct) {
            arg = arg.substring(9).trim();
        } else if (arg.toUpperCase(Locale.ROOT).startsWith("ALL ")) {
            arg = arg.substring(4).trim();
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("label", text);
        m.put("function", fn);
        m.put("argument", arg);
        m.put("distinct", distinct);
        return m;
    }

    // ------------------------------------------------------------------ select list

    /** "*" becomes "a.*, b.*" so that ROWIDs or group keys can be added after the select list. */
    private String expandStars() {
        List<String> items = new ArrayList<>();
        for (Range item : SqlScanner.splitList(sql, cl.selectList())) {
            String text = item.text(sql);
            if ("*".equals(text.trim())) {
                items.add(sources.stream().map(s -> s.qualifier + ".*").collect(Collectors.joining(", ")));
            } else {
                items.add(text);
            }
        }
        return String.join(", ", items);
    }

    private List<Map<String, Object>> selectColumns(Result r, int m) {
        List<Map<String, Object>> cols = new ArrayList<>();
        List<Range> items = SqlScanner.splitList(sql, cl.selectList());
        int pos = 0;
        for (Range item : items) {
            String text = item.text(sql).trim();
            List<Integer> starSources = new ArrayList<>();
            if ("*".equals(text)) {
                for (int s = 0; s < sources.size(); s++) {
                    starSources.add(s);
                }
            } else if (text.endsWith(".*")) {
                String q = text.substring(0, text.length() - 2).trim();
                String qu = q.startsWith("\"") ? q.substring(1, q.length() - 1) : q.toUpperCase(Locale.ROOT);
                for (int s = 0; s < sources.size(); s++) {
                    if (sources.get(s).key().equals(qu) || sources.get(s).qualifier.equalsIgnoreCase(q)) {
                        starSources.add(s);
                    }
                }
            }
            if (!starSources.isEmpty()) {
                for (int s : starSources) {
                    for (String col : sources.get(s).columns) {
                        cols.add(sourceColumn(r.labels.get(pos++), s, col));
                    }
                }
                continue;
            }
            String expr = withoutAlias(item);
            List<Ref> refs = refs(new Range(item.start(), item.start() + expr.length()));
            boolean plain = refs.size() == 1 && expr.replaceAll("\\s+", "").matches("(?i)([A-Za-z_][\\w$#]*\\.){0,2}[A-Za-z_][\\w$#]*|\"[^\"]+\"");
            if (plain) {
                cols.add(sourceColumn(r.labels.get(pos), refs.get(0).source, refs.get(0).column));
            } else {
                cols.add(exprColumn(r.labels.get(pos), expr, r.types.get(pos), true));
            }
            pos++;
        }
        if (pos != m) {
            throw new IllegalStateException("select list mismatch");
        }
        return cols;
    }

    /** The item text without "AS alias" / " alias". */
    private String withoutAlias(Range item) {
        List<Token> toks = SqlScanner.tokens(sql).stream()
                .filter(t -> t.start() >= item.start() && t.end() <= item.end()).toList();
        int depth = 0;
        for (Token t : toks) {
            depth += t.kind() == '(' ? 1 : t.kind() == ')' ? -1 : 0;
        }
        if (toks.size() >= 2) {
            Token last = toks.get(toks.size() - 1);
            Token prev = toks.get(toks.size() - 2);
            boolean lastIsName = (last.kind() == 'w' && !Set.of("END", "NULL").contains(last.upper())) || last.kind() == 'q';
            boolean prevAllows = prev.kind() == 'w' || prev.kind() == 'q' || prev.kind() == ')' || prev.kind() == 'n'
                    || prev.kind() == 's';
            if (lastIsName && prevAllows && !(prev.kind() == 'w' && Set.of("CASE", "ELSE", "THEN", "WHEN").contains(prev.upper()))) {
                int cut = prev.kind() == 'w' && "AS".equals(prev.upper()) ? prev.start() : last.start();
                return sql.substring(item.start(), cut).trim();
            }
        }
        return item.text(sql).trim();
    }

    private Map<String, Object> sourceColumn(String label, int s, String column) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("label", label);
        m.put("sourceTable", sources.get(s).table);
        m.put("sourceColumn", column);
        if (sources.size() > 1) {
            m.put("sourceAlias", sources.get(s).alias);
        }
        return m;
    }

    private Map<String, Object> exprColumn(String label, String expr, String type, boolean computed) {
        List<Ref> refs = refsOfText(expr);
        boolean plain = !computed && refs.size() == 1
                && expr.replaceAll("\\s+", "").matches("(?i)([A-Za-z_][\\w$#]*\\.){0,2}[A-Za-z_][\\w$#]*");
        if (plain) {
            return sourceColumn(label, refs.get(0).source, refs.get(0).column);
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("label", label);
        m.put("sourceTable", null);
        m.put("sourceColumn", null);
        m.put("expression", expr);
        if (type != null) {
            m.put("type", type);
        }
        return m;
    }

    private static Map<String, Object> sortKey(String item) {
        String t = item.trim();
        String nulls = null;
        Matcher nm = Pattern.compile("(?i)\\s+NULLS\\s+(FIRST|LAST)$").matcher(t);
        if (nm.find()) {
            nulls = nm.group(1).toUpperCase(Locale.ROOT);
            t = t.substring(0, nm.start()).trim();
        }
        String dir = "ASC";
        Matcher dm = Pattern.compile("(?i)\\s+(ASC|DESC)$").matcher(t);
        if (dm.find()) {
            dir = dm.group(1).toUpperCase(Locale.ROOT);
            t = t.substring(0, dm.start()).trim();
        }
        if (nulls == null) {
            nulls = "ASC".equals(dir) ? "LAST" : "FIRST"; // Oracle default
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("label", t);
        m.put("direction", dir);
        m.put("nulls", nulls);
        return m;
    }

    // ------------------------------------------------------------------ rows and columns

    private List<Map<String, Object>> rawColumns(int n) {
        List<Map<String, Object>> cols = new ArrayList<>();
        for (int s = 0; s < n; s++) {
            Source src = sources.get(s);
            for (String col : src.columns) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("label", sources.size() == 1 ? col : src.key() + "." + col);
                m.put("sourceTable", src.table);
                m.put("sourceColumn", col);
                if (sources.size() > 1) {
                    m.put("sourceAlias", src.alias);
                }
                cols.add(m);
            }
        }
        return cols;
    }

    private List<Map<String, Object>> rawRows(List<String[]> tuples, int n, String status, Map<String, Object> note) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (String[] t : tuples) {
            out.add(rawRow(t, n, status, note));
        }
        return out;
    }

    private Map<String, Object> rawRow(String[] t, int n, String status, Map<String, Object> note) {
        List<String> cells = new ArrayList<>();
        for (int s = 0; s < n; s++) {
            String rid = t[s];
            for (String col : sources.get(s).columns) {
                if (rid == null) {
                    cells.add(null);
                } else {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> values = (Map<String, Object>) entities.get(entityOf.get(s).get(rid)).get("values");
                    cells.add((String) values.get(col));
                }
            }
        }
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("rowId", rowId(Arrays.copyOf(t, n)));
        row.put("entities", entityIds(Arrays.copyOf(t, n)));
        row.put("status", status);
        row.put("cells", cells);
        if (note != null) {
            row.put("note", note);
        }
        return row;
    }

    private List<Map<String, Object>> lineRows(List<Line> lines, String status) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Line l : lines) {
            out.add(lineRow(l, status));
        }
        return out;
    }

    private static Map<String, Object> lineRow(Line l, String status) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("rowId", l.rowId);
        row.put("entities", l.entities);
        if (l.members != null) {
            row.put("members", l.members);
        }
        row.put("status", status);
        row.put("cells", l.cells);
        return row;
    }

    private List<String> entityIds(String[] t) {
        List<String> ids = new ArrayList<>();
        for (int s = 0; s < t.length; s++) {
            ids.add(t[s] == null ? null : entityOf.get(s).get(t[s]));
        }
        return ids;
    }

    private String rowId(String[] t) {
        return entityIds(t).stream().map(e -> e == null ? "-" : e).collect(Collectors.joining("+"));
    }

    private static Map<String, Object> step(String id, String clause, Range range, Map<String, Object> explanation,
                                            List<Map<String, Object>> columns, List<Map<String, Object>> rows,
                                            Map<String, Object> detail, List<Map<String, Object>> hints) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("id", id);
        s.put("clause", clause);
        s.put("sqlRange", Msg.range(range));
        s.put("explanation", explanation);
        if (hints != null && !hints.isEmpty()) {
            s.put("hints", hints);
        }
        s.put("columns", columns);
        s.put("rows", rows);
        s.put("rowCount", rows.size());
        s.put("rowLimitHit", false);
        if (detail != null) {
            s.put("detail", detail);
        }
        return s;
    }

    // ------------------------------------------------------------------ helpers

    private String rowidList(int n) {
        List<String> out = new ArrayList<>();
        for (int s = 0; s < n; s++) {
            out.add(sources.get(s).qualifier + ".ROWID AS \"__R" + s + "\"");
        }
        return String.join(", ", out);
    }

    /** Group expressions appended after the select list, with unique aliases (no clash in ORDER BY). */
    private String keyColumns(List<Range> gexprs) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < gexprs.size(); i++) {
            out.add(gexprs.get(i).text(sql) + " AS \"__G" + i + "\"");
        }
        return String.join(", ", out);
    }

    private static String tupleKey(String[] t) {
        return Arrays.stream(t).map(v -> v == null ? "\u0000" : v).collect(Collectors.joining("\u0001"));
    }

    private static String keyOf(String[] values) {
        return tupleKey(values);
    }

    private static String norm(String s) {
        return s.replaceAll("\\s+", "").toUpperCase(Locale.ROOT);
    }

    private static String ident(String s) {
        if (s.startsWith("\"") && s.endsWith("\"")) {
            return s.substring(1, s.length() - 1);
        }
        return s.toUpperCase(Locale.ROOT);
    }

    private static String quote(String s) {
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }

    /** Query result as text values. */
    private record Result(List<String> labels, List<String> types, List<String[]> rows, boolean limitHit) {
    }

    private Result query(String q, boolean isOriginal) throws SQLException {
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            st.setMaxRows(maxRows + 1);
            st.setFetchSize(Math.min(maxRows + 1, 200));
            try (ResultSet rs = st.executeQuery(q)) {
                ResultSetMetaData md = rs.getMetaData();
                int cols = md.getColumnCount();
                List<String> labels = new ArrayList<>();
                List<String> types = new ArrayList<>();
                for (int i = 1; i <= cols; i++) {
                    labels.add(md.getColumnLabel(i));
                    types.add(md.getColumnTypeName(i));
                }
                List<String[]> rows = new ArrayList<>();
                boolean hit = false;
                while (rs.next()) {
                    if (rows.size() == maxRows) {
                        hit = true;
                        break;
                    }
                    String[] row = new String[cols];
                    for (int i = 1; i <= cols; i++) {
                        row[i - 1] = Values.read(rs, i);
                    }
                    rows.add(row);
                }
                if (hit && !isOriginal) {
                    throw new Unsupported("notice.tooManyRowsStep", "max", maxRows);
                }
                return new Result(labels, types, rows, hit);
            }
        }
    }
}
