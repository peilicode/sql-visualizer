package io.github.peilicode.sqlbuehne.task;

import io.github.peilicode.sqlbuehne.db.Values;
import io.github.peilicode.sqlbuehne.step.DmlStepper;
import io.github.peilicode.sqlbuehne.step.SelectStepper;
import io.github.peilicode.sqlbuehne.step.SqlScanner;
import io.github.peilicode.sqlbuehne.step.Statements;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Compares a student's statement with the task's solution on the student's own data. SELECT: both run in
 * one READ ONLY transaction and the rows are compared as a multiset (in order if the task says so). DML:
 * both run as dry runs and the target table afterwards is compared. Nothing is ever committed.
 * The answer also contains the step document of the student's statement (for the stage).
 */
public final class TaskChecker {

    private static final int EXAMPLES = 3;

    private TaskChecker() {
    }

    /** Rows of a query or table as text cells. */
    private record Rows(List<String> labels, List<List<String>> rows, boolean limitHit) {
    }

    /** Thrown when the solution itself fails on the student's data (e.g. sample tables missing). */
    private static class SolutionFailed extends Exception {
        SolutionFailed(SQLException e) {
            super(e.getMessage(), null, false, false);
        }
    }

    public static Map<String, Object> check(Connection c, String schema, TaskStore.Task task, String dataset, String sql,
                                            int maxRows, int timeout) throws SQLException {
        Statements.Gate gate = Statements.classify(sql);
        Map<String, Object> out = new LinkedHashMap<>();
        List<Map<String, Object>> messages = new ArrayList<>();
        out.put("correct", false);
        out.put("messages", messages);
        if (gate.refusal() != null) {
            messages.add(msg(gate.refusal()));
            return out;
        }
        Statements.Kind expected = task.isDml() ? Statements.Kind.DML : Statements.Kind.SELECT;
        if (gate.kind() != expected) {
            messages.add(msg(task.isDml() ? "task.needDml" : "task.needSelect"));
            return out;
        }
        Map<String, Object> doc = task.isDml()
                ? DmlStepper.run(c, schema, sql, maxRows, timeout, false, 0).doc()
                : SelectStepper.run(c, schema, sql, maxRows, timeout);
        if (dataset != null) {
            doc.put("dataset", dataset);
        }
        out.put("doc", doc);
        if (doc.get("error") != null && (!task.isDml() || doc.get("steps") == null || ((List<?>) doc.get("steps")).isEmpty())) {
            messages.add(msg("task.oraError"));
            return out;
        }
        if (doc.get("error") != null) {
            messages.add(msg("task.dml.violation"));
            return out;
        }
        try {
            if (task.isDml()) {
                compareDml(c, schema, task, sql, maxRows, timeout, out, messages);
            } else {
                compareSelect(c, task, sql, maxRows, timeout, out, messages);
            }
        } catch (SolutionFailed e) {
            messages.clear();
            messages.add(msg("task.solutionFailed"));
        } finally {
            c.rollback();
        }
        return out;
    }

    // ------------------------------------------------------------------ SELECT

    private static void compareSelect(Connection c, TaskStore.Task task, String sql, int maxRows, int timeout,
                                      Map<String, Object> out, List<Map<String, Object>> messages)
            throws SQLException, SolutionFailed {
        Rows mine = null;
        Rows want = null;
        for (int attempt = 1; want == null; attempt++) {
            c.rollback();
            try (Statement st = c.createStatement()) {
                st.execute("SET TRANSACTION READ ONLY");
            }
            try {
                mine = query(c, stmt(sql), maxRows, timeout);
                try {
                    want = query(c, task.solution(), maxRows, timeout);
                } catch (SQLException e) {
                    if (e.getErrorCode() != 1466) {
                        throw new SolutionFailed(e);
                    }
                    throw e;
                }
            } catch (SQLException e) {
                // ORA-01466 right after DDL on the table: wait and retry (see SelectStepper)
                if (e.getErrorCode() != 1466 || attempt >= 12) {
                    throw e;
                }
                c.rollback();
                pause();
            }
        }
        if (mine.limitHit || want.limitHit) {
            messages.add(msg("task.tooManyRows", "max", maxRows));
            return;
        }
        if (mine.labels.size() != want.labels.size()) {
            messages.add(msg("task.columnCount", "expected", want.labels.size(), "actual", mine.labels.size()));
            return;
        }
        if (task.columnNames()) {
            List<String> a = mine.labels.stream().map(l -> l.toUpperCase(Locale.ROOT)).toList();
            List<String> b = want.labels.stream().map(l -> l.toUpperCase(Locale.ROOT)).toList();
            if (!a.equals(b)) {
                messages.add(msg("task.columnNames", "expected", String.join(", ", want.labels)));
                return;
            }
        }
        if (!diff(want, mine, messages, out, false)) {
            return;
        }
        if (task.ordered() && !mine.rows.equals(want.rows)) {
            messages.add(msg("task.order"));
            return;
        }
        out.put("correct", true);
        messages.add(msg("task.correct"));
    }

    /** Multiset comparison; adds messages and example rows. Returns true if equal. */
    private static boolean diff(Rows want, Rows mine, List<Map<String, Object>> messages, Map<String, Object> out, boolean dml) {
        Map<List<String>, Integer> left = new HashMap<>();
        for (List<String> r : want.rows) {
            left.merge(r, 1, Integer::sum);
        }
        List<List<String>> extra = new ArrayList<>();
        for (List<String> r : mine.rows) {
            Integer n = left.get(r);
            if (n == null || n == 0) {
                extra.add(r);
            } else {
                left.put(r, n - 1);
            }
        }
        List<List<String>> missing = new ArrayList<>();
        for (List<String> r : want.rows) {
            Integer n = left.get(r);
            if (n != null && n > 0) {
                missing.add(r);
                left.put(r, n - 1);
            }
        }
        if (missing.isEmpty() && extra.isEmpty()) {
            return true;
        }
        if (want.rows.size() != mine.rows.size()) {
            messages.add(msg(dml ? "task.dml.rowCount" : "task.rowCount", "expected", want.rows.size(), "actual", mine.rows.size()));
        }
        Map<String, Object> examples = new LinkedHashMap<>();
        examples.put("columns", want.labels);
        if (!missing.isEmpty()) {
            messages.add(msg(dml ? "task.dml.missing" : "task.missing", "count", missing.size()));
            examples.put("missing", missing.subList(0, Math.min(EXAMPLES, missing.size())));
        }
        if (!extra.isEmpty()) {
            messages.add(msg(dml ? "task.dml.extra" : "task.extra", "count", extra.size()));
            examples.put("extra", extra.subList(0, Math.min(EXAMPLES, extra.size())));
        }
        out.put("examples", examples);
        return false;
    }

    // ------------------------------------------------------------------ DML

    private static void compareDml(Connection c, String schema, TaskStore.Task task, String sql, int maxRows, int timeout,
                                   Map<String, Object> out, List<Map<String, Object>> messages)
            throws SQLException, SolutionFailed {
        String table = "\"" + schema.replace("\"", "\"\"") + "\".\"" + task.table().replace("\"", "\"\"") + "\"";
        c.rollback();
        Rows before = query(c, "SELECT * FROM " + table, maxRows, timeout);
        execute(c, stmt(sql), timeout);
        Rows mine = query(c, "SELECT * FROM " + table, maxRows, timeout);
        c.rollback();
        try {
            execute(c, task.solution(), timeout);
        } catch (SQLException e) {
            c.rollback();
            throw new SolutionFailed(e);
        }
        Rows want = query(c, "SELECT * FROM " + table, maxRows, timeout);
        c.rollback();
        if (before.limitHit || mine.limitHit || want.limitHit) {
            messages.add(msg("task.tooManyRows", "max", maxRows));
            return;
        }
        if (sameMultiset(before, mine) && !sameMultiset(before, want)) {
            messages.add(msg("task.dml.unchanged", "table", task.table()));
            return;
        }
        if (!diff(want, mine, messages, out, true)) {
            return;
        }
        out.put("correct", true);
        messages.add(msg("task.correct"));
    }

    private static boolean sameMultiset(Rows a, Rows b) {
        List<String> x = new ArrayList<>(a.rows.stream().map(String::valueOf).toList());
        List<String> y = new ArrayList<>(b.rows.stream().map(String::valueOf).toList());
        x.sort(null);
        y.sort(null);
        return x.equals(y);
    }

    private static void execute(Connection c, String sql, int timeout) throws SQLException {
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            st.executeUpdate(sql);
        }
    }

    // ------------------------------------------------------------------ helpers

    private static String stmt(String sql) {
        return sql.substring(0, SqlScanner.statementEnd(sql));
    }

    private static Rows query(Connection c, String sql, int maxRows, int timeout) throws SQLException {
        try (Statement st = c.createStatement()) {
            st.setQueryTimeout(timeout);
            st.setMaxRows(maxRows + 1);
            try (ResultSet rs = st.executeQuery(sql)) {
                ResultSetMetaData md = rs.getMetaData();
                int n = md.getColumnCount();
                List<String> labels = new ArrayList<>();
                for (int i = 1; i <= n; i++) {
                    labels.add(md.getColumnLabel(i));
                }
                List<List<String>> rows = new ArrayList<>();
                boolean hit = false;
                while (rs.next()) {
                    if (rows.size() == maxRows) {
                        hit = true;
                        break;
                    }
                    String[] r = new String[n];
                    for (int i = 1; i <= n; i++) {
                        r[i - 1] = Values.read(rs, i);
                    }
                    rows.add(Arrays.asList(r));
                }
                return new Rows(labels, rows, hit);
            }
        }
    }

    private static void pause() {
        try {
            Thread.sleep(250);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static Map<String, Object> msg(String key, Object... params) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("key", key);
        if (params.length > 0) {
            Map<String, Object> p = new LinkedHashMap<>();
            for (int i = 0; i < params.length; i += 2) {
                p.put((String) params[i], params[i + 1]);
            }
            m.put("params", p);
        }
        return m;
    }
}
