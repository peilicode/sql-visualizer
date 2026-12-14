package io.github.peilicode.sqlbuehne.step;

import io.github.peilicode.sqlbuehne.db.Catalog;
import io.github.peilicode.sqlbuehne.db.Values;
import io.github.peilicode.sqlbuehne.step.SqlScanner.Range;
import io.github.peilicode.sqlbuehne.step.SqlScanner.Token;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Savepoint;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * INSERT / UPDATE / DELETE as a dry run on Oracle: snapshot the target table (ROWID + columns), run the
 * statement inside the transaction, snapshot again and compare by ROWID, then ROLLBACK (or COMMIT after
 * the confirmation). When Oracle rejects the statement because of a constraint, the statement is replayed
 * row by row (WHERE ROWID = …) to find the first row that breaks the rule. Same facts as the demo files.
 */
public final class DmlStepper {

    private static final Pattern CONSTRAINT_NAME = Pattern.compile("\\(([^().]+)\\.([^()]+)\\) violated");
    private static final Pattern NULL_COLUMN = Pattern.compile("\\(\"([^\"]+)\"\\.\"([^\"]+)\"\\.\"([^\"]+)\"\\)");
    private static final Set<Integer> VIOLATIONS = Set.of(1, 2291, 2292, 2290, 1400, 1407);
    private static final int SAMPLE = 15;

    private final Connection c;
    private final String sql;
    private final String stmt;
    private final String currentSchema;
    private final int maxRows;
    private final int timeout;
    private final List<Token> toks;

    // statement structure
    private String kind;                 // INSERT | UPDATE | DELETE | MERGE
    private Range tableText;             // "UPDATE schueler", "INSERT INTO schueler", "DELETE FROM schueler"
    private Range tableRef;              // table reference incl. alias
    private String owner;
    private String table;
    private Range insertColumns;         // inside the parentheses of INSERT INTO t (…)
    private Range values;                // VALUES (…) incl. keyword
    private Range valuesList;            // inside VALUES (…)
    private Range insertSelect;          // INSERT … SELECT …
    private Range set;                   // SET … (without WHERE)
    private Range setList;
    private Range where;
    private Range whereCond;
    private String unsupported;          // notice key: run, but result only

    // table
    private Map<String, Object> meta;
    private List<Map<String, Object>> columnMeta;
    private List<String> columns;
    private List<String> pk;
    private long tableRows;
    private boolean sampled;

    private DmlStepper(Connection c, String currentSchema, String sql, int maxRows, int timeout) {
        this.c = c;
        this.sql = sql;
        this.stmt = sql.substring(0, SqlScanner.statementEnd(sql));
        this.currentSchema = currentSchema;
        this.maxRows = maxRows;
        this.timeout = timeout;
        this.toks = SqlScanner.tokens(sql);
    }

    /** Facts the confirmation dialog shows before a COMMIT. */
    public record Outcome(Map<String, Object> doc, String owner, String table, int rowsAffected, boolean ok) {
    }

    /**
     * Runs the statement and builds the step document. With {@code commit} the change is committed when
     * exactly {@code expectedRows} rows are affected; otherwise everything is rolled back.
     */
    public static Outcome run(Connection c, String currentSchema, String sql, int maxRows, int timeout,
                              boolean commit, int expectedRows) throws SQLException {
        DmlStepper s = new DmlStepper(c, currentSchema, sql, maxRows, timeout);
        c.rollback();
        try {
            return s.build(commit, expectedRows);
        } finally {
            c.rollback(); // no-op after a COMMIT
        }
    }

    // ------------------------------------------------------------------ structure

    private void analyse() throws SQLException {
        kind = toks.get(0).upper();
        int k = 1;
        switch (kind) {
            case "MERGE" -> {
                unsupported = "notice.unsupported.merge";
                return;
            }
            case "INSERT" -> {
                if (k >= toks.size() || !"INTO".equals(toks.get(k).upper())) {
                    unsupported = "notice.unsupported.multiInsert";
                    return;
                }
                k++;
            }
            case "DELETE" -> {
                if (k < toks.size() && "FROM".equals(toks.get(k).upper())) {
                    k++;
                }
            }
            default -> {
                // UPDATE
            }
        }
        if (k >= toks.size() || (toks.get(k).kind() != 'w' && toks.get(k).kind() != 'q')) {
            unsupported = "notice.unsupported.dmlTarget";
            return;
        }
        int nameStart = toks.get(k).start();
        String first = name(toks.get(k));
        String second = null;
        if (k + 2 < toks.size() && toks.get(k + 1).kind() == '.') {
            second = name(toks.get(k + 2));
            k += 2;
        }
        int nameEnd = toks.get(k).end();
        k++;
        if (k < toks.size() && toks.get(k).kind() == '@') {
            unsupported = "notice.unsupported.dmlTarget";
            return;
        }
        owner = second == null ? currentSchema : first;
        table = second == null ? first : second;
        int refEnd = nameEnd;
        Set<String> stop = Set.of("SET", "WHERE", "VALUES", "SELECT", "WITH", "RETURNING", "RETURN", "LOG", "PARTITION");
        if (k < toks.size() && (toks.get(k).kind() == 'w' || toks.get(k).kind() == 'q') && !stop.contains(toks.get(k).upper())) {
            refEnd = toks.get(k).end(); // alias
            k++;
        }
        tableRef = new Range(nameStart, refEnd);
        tableText = new Range(toks.get(0).start(), refEnd);
        for (Token t : toks) {
            if (t.depth() == 0 && t.kind() == 'w' && Set.of("RETURNING", "RETURN", "LOG", "PARTITION").contains(t.upper())) {
                unsupported = "notice.unsupported.dmlClause";
                return;
            }
        }
        int end = stmt.length();
        switch (kind) {
            case "INSERT" -> {
                if (k < toks.size() && toks.get(k).kind() == '(') {
                    int close = closing(k);
                    if (close > k + 1 && isWordAt(k + 1) && !"SELECT".equals(toks.get(k + 1).upper())
                            && !"WITH".equals(toks.get(k + 1).upper())) {
                        insertColumns = new Range(toks.get(k).end(), toks.get(close).start());
                        k = close + 1;
                    }
                }
                if (k < toks.size() && "VALUES".equals(toks.get(k).upper())) {
                    int open = k + 1;
                    if (open >= toks.size() || toks.get(open).kind() != '(') {
                        unsupported = "notice.unsupported.dmlClause";
                        return;
                    }
                    int close = closing(open);
                    values = new Range(toks.get(k).start(), toks.get(close).end());
                    valuesList = new Range(toks.get(open).end(), toks.get(close).start());
                    if (close + 1 < toks.size()) {
                        unsupported = "notice.unsupported.dmlClause";
                    }
                } else if (k < toks.size()) {
                    insertSelect = new Range(toks.get(k).start(), end);
                } else {
                    unsupported = "notice.unsupported.dmlClause";
                }
            }
            case "UPDATE" -> {
                Token setTok = top(k, "SET");
                if (setTok == null) {
                    unsupported = "notice.unsupported.dmlClause";
                    return;
                }
                Token whereTok = top(k, "WHERE");
                int setEnd = whereTok == null ? end : whereTok.start();
                set = SqlScanner.trim(stmt, setTok.start(), setEnd);
                setList = SqlScanner.trim(stmt, setTok.end(), setEnd);
                if (whereTok != null) {
                    where = SqlScanner.trim(stmt, whereTok.start(), end);
                    whereCond = SqlScanner.trim(stmt, whereTok.end(), end);
                }
            }
            default -> { // DELETE
                Token whereTok = top(k, "WHERE");
                if (whereTok != null) {
                    where = SqlScanner.trim(stmt, whereTok.start(), end);
                    whereCond = SqlScanner.trim(stmt, whereTok.end(), end);
                } else if (k < toks.size()) {
                    unsupported = "notice.unsupported.dmlClause";
                }
            }
        }
    }

    private boolean isWordAt(int k) {
        return toks.get(k).kind() == 'w' || toks.get(k).kind() == 'q';
    }

    private Token top(int from, String word) {
        for (int k = from; k < toks.size(); k++) {
            Token t = toks.get(k);
            if (t.depth() == 0 && t.kind() == 'w' && word.equals(t.upper())) {
                return t;
            }
        }
        return null;
    }

    private int closing(int open) {
        int d = toks.get(open).depth();
        for (int k = open + 1; k < toks.size(); k++) {
            if (toks.get(k).kind() == ')' && toks.get(k).depth() == d) {
                return k;
            }
        }
        return toks.size() - 1;
    }

    private static String name(Token t) {
        return t.kind() == 'q' ? t.upper() : t.upper().toUpperCase(Locale.ROOT);
    }

    // ------------------------------------------------------------------ build

    private Outcome build(boolean commit, int expectedRows) throws SQLException {
        analyse();
        List<Map<String, Object>> notices = new ArrayList<>();
        if (unsupported == null) {
            meta = Catalog.table(c, owner, table, timeout);
            if (meta == null) {
                unsupported = "notice.unsupported.dmlTarget";
            }
        }
        if (unsupported != null) {
            return plain(commit, expectedRows, Msg.of(unsupported));
        }
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> cm = (List<Map<String, Object>>) meta.get("columns");
        columnMeta = cm;
        columns = cm.stream().map(m -> (String) m.get("name")).toList();
        @SuppressWarnings("unchecked")
        Map<String, Object> pkMap = (Map<String, Object>) meta.get("primaryKey");
        @SuppressWarnings("unchecked")
        List<String> pkCols = pkMap == null ? List.of() : (List<String>) pkMap.get("columns");
        pk = pkCols;
        if (Catalog.hasTriggers(c, owner, table, timeout)) {
            notices.add(Msg.of("notice.dml.triggers", "table", table));
        }
        try {
            return animated(commit, expectedRows, notices);
        } catch (CommitChanged e) {
            throw e;
        } catch (Unsupported u) {
            c.rollback();
            return plain(commit, expectedRows, u.message());
        } catch (SQLException | RuntimeException e) {
            if (Boolean.getBoolean("sqlbuehne.debugSteps")) {
                throw new IllegalStateException("step building failed for: " + sql, e);
            }
            c.rollback();
            return plain(commit, expectedRows, Msg.of("notice.notAnimated"));
        }
    }

    /** Runs the statement without animation: rows affected or the ORA error, plus a notice. */
    private Outcome plain(boolean commit, int expectedRows, Map<String, Object> notice) throws SQLException {
        int n;
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            n = st.executeUpdate(stmt);
        } catch (SQLException e) {
            if (e.getErrorCode() == 0) {
                throw e;
            }
            c.rollback();
            Map<String, Object> err = OracleErrors.toJson(c, sql, e, null, timeout);
            return new Outcome(doc(List.of(), null, err, List.of(notice), 0, false), owner, table, 0, false);
        }
        boolean committed = finish(commit, expectedRows, n);
        return new Outcome(doc(List.of(), null, null, List.of(notice), n, committed), owner, table, n, true);
    }

    /** COMMIT only if confirmed and the statement still affects the confirmed number of rows. */
    private boolean finish(boolean commit, int expectedRows, int n) throws SQLException {
        if (commit && n == expectedRows) {
            c.commit();
            return true;
        }
        c.rollback();
        if (commit) {
            throw new CommitChanged();
        }
        return false;
    }

    /** The row count changed between the dry run and the confirmed run: nothing was saved. */
    public static class CommitChanged extends RuntimeException {
        CommitChanged() {
            super("row count changed", null, false, false);
        }
    }

    /** One row of the target table. */
    private record Row(String rowid, String id, Map<String, String> values) {
    }

    private Outcome animated(boolean commit, int expectedRows, List<Map<String, Object>> notices) throws SQLException {
        tableRows = count();
        sampled = tableRows > maxRows;
        if (sampled && insertSelect != null) {
            throw new Unsupported("notice.tooManyRows", "table", table, "max", maxRows);
        }
        // affected rows (UPDATE / DELETE): WHERE as a CASE flag, like the SELECT stepper
        Map<String, String> flags = new LinkedHashMap<>();
        if (!"INSERT".equals(kind)) {
            String cond = whereCond == null ? "1 = 1" : whereCond.text(stmt);
            String q = "SELECT ROWID, CASE WHEN " + cond + " THEN 1 WHEN NOT (" + cond + ") THEN 0 END FROM "
                    + tableRef.text(stmt) + (sampled ? " WHERE " + cond : "");
            List<String[]> r = query(q, sampled ? maxRows + 1 : Integer.MAX_VALUE);
            if (r.size() > maxRows) {
                throw new Unsupported("notice.tooManyRows", "table", table, "max", maxRows);
            }
            for (String[] row : r) {
                flags.put(row[0], row[1]);
            }
        }
        List<Row> before = sampled ? sample(flags.keySet()) : loadAll(null);
        if (sampled) {
            notices.add(Msg.of("notice.dml.sample", "table", table, "rows", tableRows));
        }
        Map<String, Row> beforeById = new LinkedHashMap<>();
        for (Row r : before) {
            beforeById.put(r.rowid, r);
        }
        List<String> affected = new ArrayList<>();
        if (!"INSERT".equals(kind)) {
            for (Row r : before) {
                if ("1".equals(flags.get(r.rowid))) {
                    affected.add(r.rowid);
                }
            }
        }

        List<Map<String, Object>> steps = new ArrayList<>();
        Map<String, Map<String, Object>> entities = new LinkedHashMap<>();
        for (Row r : before) {
            entities.put(r.id, entity(r, false));
        }
        steps.add(step("table", "FROM", tableText, Msg.of("step.dml.table", "table", table, "rows", tableRows, "action", kind),
                rows(before, "kept", null), null, null));
        if (where != null) {
            List<Map<String, Object>> out = new ArrayList<>();
            boolean unknown = false;
            for (Row r : before) {
                String f = flags.get(r.rowid);
                Map<String, Object> note = null;
                if (f == null) {
                    unknown = true;
                    note = Msg.of("note.where.nullIsUnknown", "column", nullColumn(r));
                }
                out.add(row(r, "1".equals(f) ? "kept" : "removed", note));
            }
            Map<String, Object> detail = new LinkedHashMap<>();
            detail.put("condition", whereCond.text(stmt));
            List<Map<String, Object>> hints = new ArrayList<>();
            if (unknown) {
                hints.add(Msg.of("hint.where.nullComparison"));
            }
            steps.add(step("where", "WHERE", where, Msg.of("step.dml.where", "condition", whereCond.text(stmt),
                    "affected", affected.size(), "action", kind), out, detail, hints));
        }

        // run it
        int n;
        String newRowid = null;
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            if (sampled && values != null) {
                n = st.executeUpdate(stmt, Statement.RETURN_GENERATED_KEYS);
                try (ResultSet keys = st.getGeneratedKeys()) {
                    if (keys.next()) {
                        newRowid = keys.getString(1);
                    }
                }
            } else {
                n = st.executeUpdate(stmt);
            }
        } catch (SQLException e) {
            if (!VIOLATIONS.contains(e.getErrorCode())) {
                if (e.getErrorCode() == 0) {
                    throw e;
                }
                c.rollback();
                Map<String, Object> err = OracleErrors.toJson(c, sql, e, null, timeout);
                return new Outcome(doc(List.of(), null, err, notices, 0, false), owner, table, 0, false);
            }
            return violation(e, before, affected, steps, entities, notices);
        }

        // after: compare by ROWID
        List<Row> after;
        if (sampled) {
            List<String> ids = new ArrayList<>(beforeById.keySet());
            if (newRowid != null) {
                ids.add(newRowid);
            }
            after = load(ids);
        } else {
            after = loadAll(null);
        }
        Map<String, Row> afterById = new LinkedHashMap<>();
        for (Row r : after) {
            afterById.put(r.rowid, r);
        }
        List<Row> inserted = new ArrayList<>();
        for (Row r : after) {
            if (!beforeById.containsKey(r.rowid)) {
                inserted.add(r);
            }
        }
        if (!consistent(n, before, afterById, affected, inserted)) {
            c.rollback();
            return plain(commit, expectedRows, Msg.of("notice.checkFailed"));
        }
        List<Map<String, Object>> action = new ArrayList<>();
        Set<String> aff = new HashSet<>(affected);
        int newNo = 0;
        Map<String, String> newIds = new LinkedHashMap<>();
        for (Row r : before) {
            if (!aff.contains(r.rowid)) {
                action.add(row(r, "kept", null));
            } else if ("DELETE".equals(kind)) {
                action.add(row(r, "deleted", null));
            } else {
                Row now = afterById.get(r.rowid);
                Row shown = new Row(r.rowid, r.id, now.values);
                Map<String, Object> m = row(shown, "updated", null);
                m.put("changes", changes(r.values, now.values));
                action.add(m);
            }
        }
        for (Row r : inserted) {
            String id = table + "#new" + (++newNo);
            newIds.put(r.rowid, id);
            Row shown = new Row(r.rowid, id, r.values);
            entities.put(id, entity(shown, true));
            action.add(row(shown, "inserted", null));
        }
        Range actionRange = switch (kind) {
            case "INSERT" -> values != null ? values : insertSelect;
            case "UPDATE" -> set;
            default -> tableText;
        };
        steps.add(step(kind.toLowerCase(Locale.ROOT), kind, actionRange,
                Msg.of("step.dml." + kind.toLowerCase(Locale.ROOT), "table", table, "rows", n), action, null, hintsFor()));

        // the table afterwards
        List<Row> result = new ArrayList<>();
        for (Row r : before) {
            if (afterById.containsKey(r.rowid)) {
                result.add(new Row(r.rowid, r.id, afterById.get(r.rowid).values));
            }
        }
        for (Row r : inserted) {
            result.add(new Row(r.rowid, newIds.get(r.rowid), r.values));
        }
        boolean committed = finish(commit, expectedRows, n);
        if (committed) {
            List<Map<String, Object>> rows = new ArrayList<>();
            for (Row r : before) {
                Row now = afterById.get(r.rowid);
                rows.add(now == null ? row(r, "deleted", null) : row(new Row(r.rowid, r.id, now.values), "kept", null));
            }
            for (Row r : inserted) {
                rows.add(row(new Row(r.rowid, newIds.get(r.rowid), r.values), "inserted", null));
            }
            steps.add(transaction("commit", "COMMIT", Msg.of("step.commit", "rows", n, "table", table),
                    Msg.of("hint.commit"), rows, "COMMIT"));
        } else {
            steps.add(transaction("rollback", "ROLLBACK", Msg.of("step.rollback.demo", "rows", n, "table", table),
                    Msg.of("hint.rollback.demo"), rows(before, "kept", null), "ROLLBACK"));
        }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("columns", columnsJson());
        List<Map<String, Object>> rr = new ArrayList<>();
        for (Row r : result) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("rowId", r.id);
            m.put("cells", cells(r.values));
            rr.add(m);
        }
        res.put("rows", rr);
        res.put("rowCount", rr.size());
        res.put("rowLimitHit", sampled);
        Map<String, Object> d = doc(steps, res, null, notices, n, committed);
        d.put("entities", entities);
        return new Outcome(d, owner, table, n, true);
    }

    private boolean consistent(int n, List<Row> before, Map<String, Row> after, List<String> affected, List<Row> inserted) {
        Set<String> aff = new HashSet<>(affected);
        for (Row r : before) {
            Row now = after.get(r.rowid);
            boolean touched = aff.contains(r.rowid);
            if ("DELETE".equals(kind)) {
                if (touched == (now != null)) {
                    return false;
                }
            } else if (now == null || (!touched && !now.values.equals(r.values))) {
                return false;
            }
        }
        return switch (kind) {
            case "INSERT" -> inserted.size() == n;
            default -> inserted.isEmpty() && n == affected.size();
        };
    }

    // ------------------------------------------------------------------ violation

    private Outcome violation(SQLException original, List<Row> before, List<String> affected,
                              List<Map<String, Object>> steps, Map<String, Map<String, Object>> entities,
                              List<Map<String, Object>> notices) throws SQLException {
        c.rollback();
        Map<String, Object> v = violationOf(original);
        List<Map<String, Object>> action = new ArrayList<>();
        int touched;
        if ("INSERT".equals(kind)) {
            if (values == null) {
                throw new Unsupported("notice.unsupported.insertSelectViolation");
            }
            Map<String, String> newValues = insertValues();
            for (Row r : before) {
                action.add(row(r, "kept", null));
            }
            String id = table + "#new1";
            Row shown = new Row(null, id, newValues);
            entities.put(id, entity(shown, true));
            Map<String, Object> m = row(shown, "violation", null);
            m.put("violation", v);
            action.add(m);
            touched = 1;
        } else {
            // replay row by row in table order; the first row that fails is the one Oracle stopped at
            String head = where != null ? stmt.substring(0, where.start()) : stmt;
            String single = head.stripTrailing() + " WHERE ROWID = CHARTOROWID(?)";
            String offender = null;
            Map<String, String> offenderNew = null;
            Set<String> aff = new HashSet<>(affected);
            Set<String> done = new HashSet<>();
            try (PreparedStatement ps = c.prepareStatement(single)) {
                ps.setQueryTimeout(timeout);
                for (String rid : affected) {
                    Savepoint sp = c.setSavepoint();
                    try {
                        ps.setString(1, rid);
                        ps.executeUpdate();
                        done.add(rid);
                    } catch (SQLException e) {
                        c.rollback(sp);
                        if (e.getErrorCode() != original.getErrorCode()) {
                            throw new Unsupported("notice.notAnimated");
                        }
                        offender = rid;
                        if ("UPDATE".equals(kind)) {
                            offenderNew = updatedValues(rid, before);
                        }
                        break;
                    }
                }
            }
            if (offender == null) {
                throw new Unsupported("notice.notAnimated"); // only the statement as a whole fails
            }
            Map<String, Row> now = new LinkedHashMap<>();
            for (Row r : load(new ArrayList<>(done))) {
                now.put(r.rowid, r);
            }
            c.rollback();
            boolean stopped = false;
            touched = 0;
            for (Row r : before) {
                if (!aff.contains(r.rowid)) {
                    action.add(row(r, "kept", null));
                } else if (stopped) {
                    action.add(row(r, "kept", Msg.of("note.dml.notReached")));
                } else if (r.rowid.equals(offender)) {
                    stopped = true;
                    touched++;
                    Map<String, Object> m;
                    if ("UPDATE".equals(kind)) {
                        m = row(new Row(r.rowid, r.id, offenderNew), "violation", null);
                        m.put("changes", changes(r.values, offenderNew));
                    } else {
                        m = row(r, "violation", null);
                    }
                    m.put("violation", v);
                    action.add(m);
                } else {
                    touched++;
                    if ("DELETE".equals(kind)) {
                        action.add(row(r, "deleted", null));
                    } else {
                        Row n = now.get(r.rowid);
                        Map<String, Object> m = row(new Row(r.rowid, r.id, n.values), "updated", null);
                        m.put("changes", changes(r.values, n.values));
                        action.add(m);
                    }
                }
            }
        }
        Range actionRange = switch (kind) {
            case "INSERT" -> values;
            case "UPDATE" -> set;
            default -> tableText;
        };
        List<Map<String, Object>> hints = hintsFor();
        hints.add(Msg.of("hint.violation." + kindKey((String) v.get("kind"))));
        steps.add(step(kind.toLowerCase(Locale.ROOT), kind, actionRange,
                Msg.of("step.dml." + kind.toLowerCase(Locale.ROOT) + "Violation", "table", table, "rows", touched,
                        "constraint", v.get("constraint")), action, null, hints));
        steps.add(transaction("rollback", "ROLLBACK", Msg.of("step.rollback.statement", "rows", Math.max(0, touched - 1), "table", table),
                Msg.of("hint.rollback.statement"), rows(before, "kept", null), "STATEMENT_ROLLBACK"));
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("code", String.format("ORA-%05d", original.getErrorCode()));
        err.put("message", OracleErrors.cleanMessage(original.getMessage()));
        err.put("friendly", Msg.of("error.violation." + kindKey((String) v.get("kind")), "constraint", v.get("constraint"),
                "table", table, "column", v.get("column") == null ? "" : v.get("column")));
        err.put("sqlRange", Msg.range(errorRange(v)));
        Map<String, Object> d = doc(steps, null, err, notices, 0, false);
        d.put("entities", entities);
        return new Outcome(d, owner, table, 0, false);
    }

    /** {constraint, kind, column} from the ORA error. */
    private Map<String, Object> violationOf(SQLException e) throws SQLException {
        String msg = e.getMessage() == null ? "" : e.getMessage();
        Map<String, Object> v = new LinkedHashMap<>();
        int code = e.getErrorCode();
        if (code == 1400 || code == 1407) {
            Matcher m = NULL_COLUMN.matcher(msg);
            String column = m.find() ? m.group(3) : "?";
            v.put("constraint", "NOT NULL " + column);
            v.put("kind", "NOT_NULL");
            v.put("column", column);
            return v;
        }
        Matcher m = CONSTRAINT_NAME.matcher(msg);
        boolean found = m.find();
        String cOwner = found ? m.group(1) : owner;
        String name = found ? m.group(2) : "?";
        v.put("constraint", name);
        v.put("kind", switch (code) {
            case 1 -> "P".equals(Catalog.constraintType(c, cOwner, name, timeout)) ? "PK" : "UK";
            case 2291 -> "FK";
            case 2292 -> "FK_CHILD";
            default -> "CHECK";
        });
        v.put("column", null);
        return v;
    }

    private static String kindKey(String kind) {
        return switch (kind) {
            case "PK" -> "pk";
            case "UK" -> "uk";
            case "FK" -> "fk";
            case "FK_CHILD" -> "fkChild";
            case "CHECK" -> "check";
            default -> "notNull";
        };
    }

    /** Where the error points: the value (INSERT) or SET expression (UPDATE) of the first column of the rule. */
    private Range errorRange(Map<String, Object> v) throws SQLException {
        List<String> ruleCols = ruleColumns(v);
        if ("DELETE".equals(kind)) {
            return tableText;
        }
        if ("INSERT".equals(kind)) {
            List<String> listed = insertColumnNames();
            List<Range> vals = SqlScanner.splitList(stmt, valuesList);
            if ("NOT_NULL".equals(v.get("kind")) && !listed.contains((String) v.get("column")) && insertColumns != null) {
                return new Range(insertColumns.start() - 1, insertColumns.end() + 1);
            }
            for (String col : ruleCols) {
                int i = listed.indexOf(col);
                if (i >= 0 && i < vals.size()) {
                    return vals.get(i);
                }
            }
            return values;
        }
        Map<String, Range> items = setItems();
        for (String col : ruleCols) {
            if (items.containsKey(col)) {
                return items.get(col);
            }
        }
        return set;
    }

    @SuppressWarnings("unchecked")
    private List<String> ruleColumns(Map<String, Object> v) throws SQLException {
        String kindV = (String) v.get("kind");
        String name = (String) v.get("constraint");
        if ("NOT_NULL".equals(kindV)) {
            return List.of((String) v.get("column"));
        }
        if ("PK".equals(kindV)) {
            return pk;
        }
        if ("UK".equals(kindV)) {
            for (Map<String, Object> u : (List<Map<String, Object>>) meta.get("uniqueKeys")) {
                if (name.equals(u.get("name"))) {
                    return (List<String>) u.get("columns");
                }
            }
        }
        if ("FK".equals(kindV)) {
            for (Map<String, Object> f : (List<Map<String, Object>>) meta.get("foreignKeys")) {
                if (name.equals(f.get("name"))) {
                    return (List<String>) f.get("columns");
                }
            }
        }
        if ("FK_CHILD".equals(kindV)) {
            return pk;
        }
        if ("CHECK".equals(kindV)) {
            for (Map<String, Object> ck : (List<Map<String, Object>>) meta.get("checks")) {
                if (name.equals(ck.get("name"))) {
                    List<String> out = new ArrayList<>();
                    for (Token t : SqlScanner.tokens((String) ck.get("condition"))) {
                        String w = t.kind() == 'q' ? t.upper() : t.kind() == 'w' ? t.upper() : null;
                        if (w != null && columns.contains(w) && !out.contains(w)) {
                            out.add(w);
                        }
                    }
                    return out;
                }
            }
        }
        return List.of();
    }

    private List<String> insertColumnNames() {
        if (insertColumns == null) {
            return columns;
        }
        List<String> out = new ArrayList<>();
        for (Range r : SqlScanner.splitList(stmt, insertColumns)) {
            List<Token> t = SqlScanner.tokens(r.text(stmt));
            out.add(t.isEmpty() ? "" : name(t.get(t.size() - 1)));
        }
        return out;
    }

    /** SET items: column → expression range (simple "col = expr" items only). */
    private Map<String, Range> setItems() {
        Map<String, Range> out = new LinkedHashMap<>();
        for (Range item : SqlScanner.splitList(stmt, setList)) {
            List<Token> t = SqlScanner.tokens(stmt).stream()
                    .filter(x -> x.start() >= item.start() && x.end() <= item.end()).toList();
            int eq = -1;
            for (int k = 0; k < t.size(); k++) {
                if (t.get(k).kind() == '=' && t.get(k).depth() == t.get(0).depth()) {
                    eq = k;
                    break;
                }
            }
            if (eq <= 0 || t.get(0).kind() == '(' || eq + 1 >= t.size()) {
                continue;
            }
            out.put(name(t.get(eq - 1)), SqlScanner.trim(stmt, t.get(eq + 1).start(), item.end()));
        }
        return out;
    }

    /** Columns a SET changes (also "(a, b) = (SELECT …)"). */
    private List<String> setColumns() {
        List<String> out = new ArrayList<>();
        for (Range item : SqlScanner.splitList(stmt, setList)) {
            List<Token> t = SqlScanner.tokens(stmt).stream()
                    .filter(x -> x.start() >= item.start() && x.end() <= item.end()).toList();
            if (t.isEmpty()) {
                continue;
            }
            if (t.get(0).kind() == '(') {
                for (int k = 1; k < t.size() && t.get(k).kind() != ')'; k++) {
                    if (t.get(k).kind() == 'w' || t.get(k).kind() == 'q') {
                        if (k + 1 < t.size() && t.get(k + 1).kind() == '.') {
                            continue;
                        }
                        out.add(name(t.get(k)));
                    }
                }
            } else {
                int k = 0;
                while (k + 2 < t.size() && t.get(k + 1).kind() == '.') {
                    k += 2;
                }
                out.add(name(t.get(k)));
            }
        }
        return out;
    }

    private List<Map<String, Object>> changes(Map<String, String> old, Map<String, String> now) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (String col : setColumns()) {
            if (!columns.contains(col)) {
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("column", col);
            m.put("old", old.get(col));
            m.put("new", now.get(col));
            out.add(m);
        }
        return out;
    }

    /** New values of one row as the UPDATE would store them (CAST to the column type). */
    private Map<String, String> updatedValues(String rid, List<Row> before) throws SQLException {
        Map<String, Range> items = setItems();
        if (items.size() != setColumns().size()) {
            throw new Unsupported("notice.notAnimated");
        }
        Map<String, String> out = new LinkedHashMap<>();
        for (Row r : before) {
            if (r.rowid.equals(rid)) {
                out.putAll(r.values);
            }
        }
        List<String> cols = new ArrayList<>(items.keySet());
        List<String> exprs = new ArrayList<>();
        for (String col : cols) {
            exprs.add(items.get(col).text(stmt));
        }
        String[] got = evaluate(cols, exprs, " FROM " + tableRef.text(stmt) + " WHERE ROWID = CHARTOROWID(?)", rid);
        for (int i = 0; i < cols.size(); i++) {
            out.put(cols.get(i), got[i]);
        }
        return out;
    }

    /** Values the INSERT … VALUES would store (CAST to the column types); unlisted columns get their default. */
    private Map<String, String> insertValues() throws SQLException {
        List<String> listed = insertColumnNames();
        List<Range> vals = SqlScanner.splitList(stmt, valuesList);
        List<String> cols = new ArrayList<>();
        List<String> exprs = new ArrayList<>();
        Map<String, String> defaults = defaults();
        for (String col : columns) {
            int i = listed.indexOf(col);
            String expr = i >= 0 && i < vals.size() ? vals.get(i).text(stmt) : defaults.get(col);
            if (expr != null && !"DEFAULT".equalsIgnoreCase(expr.strip()) && !expr.toUpperCase(Locale.ROOT).contains("NEXTVAL")) {
                cols.add(col);
                exprs.add(expr);
            }
        }
        String[] got = evaluate(cols, exprs, " FROM dual", null);
        Map<String, String> out = new LinkedHashMap<>();
        for (String col : columns) {
            int i = cols.indexOf(col);
            out.put(col, i >= 0 ? got[i] : null);
        }
        return out;
    }

    private Map<String, String> defaults() throws SQLException {
        Map<String, String> out = new LinkedHashMap<>();
        try (PreparedStatement ps = c.prepareStatement(
                "SELECT column_name, data_default FROM all_tab_columns WHERE owner = ? AND table_name = ? AND data_default IS NOT NULL")) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, table);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String colName = rs.getString(1);
                    String d = rs.getString(2);
                    if (d != null && !d.isBlank()) {
                        out.put(colName, d.strip());
                    }
                }
            }
        }
        return out;
    }

    /** SELECT CAST(expr AS type), … ; falls back to the plain expression if a CAST fails (e.g. too large). */
    private String[] evaluate(List<String> cols, List<String> exprs, String from, String bind) throws SQLException {
        String[] out = new String[cols.size()];
        if (cols.isEmpty()) {
            return out;
        }
        for (boolean cast : new boolean[]{true, false}) {
            List<String> sel = new ArrayList<>();
            for (int i = 0; i < cols.size(); i++) {
                String type = Catalog.castType(columnMeta.get(columns.indexOf(cols.get(i))));
                sel.add(cast && type != null ? "CAST((" + exprs.get(i) + ") AS " + type + ")" : "(" + exprs.get(i) + ")");
            }
            try (PreparedStatement ps = c.prepareStatement("SELECT " + String.join(", ", sel) + from)) {
                ps.setQueryTimeout(timeout);
                if (bind != null) {
                    ps.setString(1, bind);
                }
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        for (int i = 0; i < cols.size(); i++) {
                            out[i] = Values.read(rs, i + 1);
                        }
                    }
                }
                return out;
            } catch (SQLException e) {
                if (!cast) {
                    throw new Unsupported("notice.notAnimated");
                }
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ data

    private long count() throws SQLException {
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            try (ResultSet rs = st.executeQuery("SELECT COUNT(*) FROM " + qualified())) {
                rs.next();
                return rs.getLong(1);
            }
        }
    }

    private String qualified() {
        return quote(owner) + "." + quote(table);
    }

    private List<Row> loadAll(String filter) throws SQLException {
        return rowsOf(query("SELECT ROWID, t.* FROM " + qualified() + " t" + (filter == null ? "" : " WHERE " + filter),
                Integer.MAX_VALUE));
    }

    /** Rows by ROWID, in the given order. */
    private List<Row> load(List<String> rowids) throws SQLException {
        Map<String, Row> byId = new LinkedHashMap<>();
        for (int from = 0; from < rowids.size(); from += 500) {
            List<String> part = rowids.subList(from, Math.min(rowids.size(), from + 500));
            String in = String.join(", ", part.stream().map(r -> "CHARTOROWID('" + r.replace("'", "") + "')").toList());
            for (Row r : loadAll("ROWID IN (" + in + ")")) {
                byId.put(r.rowid, r);
            }
        }
        List<Row> out = new ArrayList<>();
        for (String r : rowids) {
            if (byId.containsKey(r)) {
                out.add(byId.get(r));
            }
        }
        return out;
    }

    /** Big tables: the affected rows plus the first other rows, up to the figure limit. */
    private List<Row> sample(Set<String> affected) throws SQLException {
        List<Row> out = new ArrayList<>(load(new ArrayList<>(affected)));
        int others = Math.max(0, SAMPLE - out.size());
        if (others > 0) {
            for (Row r : rowsOf(query("SELECT ROWID, t.* FROM " + qualified() + " t FETCH FIRST " + (others + affected.size())
                    + " ROWS ONLY", Integer.MAX_VALUE))) {
                if (!affected.contains(r.rowid) && others-- > 0) {
                    out.add(r);
                }
            }
        }
        return out;
    }

    private List<Row> rowsOf(List<String[]> raw) {
        List<Row> out = new ArrayList<>();
        for (String[] r : raw) {
            Map<String, String> v = new LinkedHashMap<>();
            for (int k = 0; k < columns.size(); k++) {
                v.put(columns.get(k), r[k + 1]);
            }
            String id = table + "#" + (pk.isEmpty() ? r[0]
                    : String.join("|", pk.stream().map(p -> v.get(p) == null ? "NULL" : v.get(p)).toList()));
            out.add(new Row(r[0], id, v));
        }
        return out;
    }

    private List<String[]> query(String q, int limit) throws SQLException {
        List<String[]> out = new ArrayList<>();
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            if (limit != Integer.MAX_VALUE) {
                st.setMaxRows(limit);
            }
            try (ResultSet rs = st.executeQuery(q)) {
                int cols = rs.getMetaData().getColumnCount();
                while (rs.next()) {
                    String[] row = new String[cols];
                    for (int i = 1; i <= cols; i++) {
                        row[i - 1] = Values.read(rs, i);
                    }
                    out.add(row);
                }
            }
        }
        return out;
    }

    private String nullColumn(Row r) {
        for (Token t : SqlScanner.tokens(stmt)) {
            if (t.start() < whereCond.start() || t.end() > whereCond.end() || (t.kind() != 'w' && t.kind() != 'q')) {
                continue;
            }
            String w = name(t);
            if (columns.contains(w) && r.values.get(w) == null) {
                return w;
            }
        }
        return whereCond.text(stmt);
    }

    // ------------------------------------------------------------------ JSON

    private Map<String, Object> entity(Row r, boolean isNew) {
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("table", table);
        Map<String, Object> key = new LinkedHashMap<>();
        for (String p : pk) {
            key.put(p, r.values.get(p));
        }
        e.put("key", key);
        if (pk.isEmpty() && r.rowid != null) {
            e.put("rowid", r.rowid);
        }
        e.put("values", new LinkedHashMap<>(r.values));
        if (isNew) {
            e.put("isNew", true);
        }
        return e;
    }

    private List<Object> cells(Map<String, String> v) {
        List<Object> out = new ArrayList<>();
        for (String col : columns) {
            out.add(v.get(col));
        }
        return out;
    }

    private Map<String, Object> row(Row r, String status, Map<String, Object> note) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("rowId", r.id);
        m.put("entities", List.of(r.id));
        m.put("status", status);
        m.put("cells", cells(r.values));
        if (note != null) {
            m.put("note", note);
        }
        return m;
    }

    private List<Map<String, Object>> rows(List<Row> rs, String status, Map<String, Object> note) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : rs) {
            out.add(row(r, status, note));
        }
        return out;
    }

    private List<Map<String, Object>> columnsJson() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (String col : columns) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("label", col);
            m.put("sourceTable", table);
            m.put("sourceColumn", col);
            out.add(m);
        }
        return out;
    }

    private List<Map<String, Object>> hintsFor() {
        List<Map<String, Object>> hints = new ArrayList<>();
        if ("UPDATE".equals(kind) || "DELETE".equals(kind)) {
            hints.add(Msg.of("UPDATE".equals(kind) ? "hint.update.whereMatters" : "hint.delete.whereMatters"));
        }
        return hints;
    }

    private Map<String, Object> step(String id, String clause, Range range, Map<String, Object> explanation,
                                     List<Map<String, Object>> rows, Map<String, Object> detail,
                                     List<Map<String, Object>> hints) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("id", id);
        s.put("clause", clause);
        s.put("sqlRange", Msg.range(range));
        s.put("explanation", explanation);
        if (hints != null && !hints.isEmpty()) {
            s.put("hints", hints);
        }
        s.put("columns", columnsJson());
        s.put("rows", rows);
        s.put("rowCount", rows.size());
        s.put("rowLimitHit", sampled);
        if (detail != null) {
            s.put("detail", detail);
        }
        return s;
    }

    private Map<String, Object> transaction(String id, String clause, Map<String, Object> explanation, Map<String, Object> hint,
                                            List<Map<String, Object>> rows, String txKind) {
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("transaction", Map.of("kind", txKind));
        Map<String, Object> s = step(id, clause, null, explanation, rows, detail, List.of(hint));
        return s;
    }

    private Map<String, Object> doc(List<Map<String, Object>> steps, Map<String, Object> result, Map<String, Object> error,
                                    List<Map<String, Object>> notices, int rowsAffected, boolean committed) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("formatVersion", SelectStepper.FORMAT_VERSION);
        d.put("source", "oracle");
        d.put("dataset", "oracle");
        Map<String, Object> statement = new LinkedHashMap<>();
        statement.put("sql", sql);
        statement.put("kind", kind);
        List<Map<String, Object>> src = new ArrayList<>();
        if (table != null) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("table", table);
            m.put("alias", null);
            src.add(m);
        }
        statement.put("sources", src);
        d.put("statement", statement);
        List<Object> tables = new ArrayList<>();
        if (meta != null) {
            meta.put("rowCount", tableRows);
            tables.add(meta);
        }
        d.put("schema", Map.of("tables", tables));
        d.put("entities", Map.of());
        d.put("steps", steps);
        d.put("result", result);
        d.put("error", error);
        if (!notices.isEmpty()) {
            d.put("notices", notices);
        }
        Map<String, Object> dml = new LinkedHashMap<>();
        dml.put("rowsAffected", rowsAffected);
        if (committed) {
            dml.put("committed", true);
        }
        d.put("dml", dml);
        return d;
    }

    private static String quote(String s) {
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }
}
