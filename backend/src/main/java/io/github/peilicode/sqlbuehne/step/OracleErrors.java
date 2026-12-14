package io.github.peilicode.sqlbuehne.step;

import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Types;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Turns an Oracle error into the step format's error object: code, original text, friendly text, position. */
final class OracleErrors {

    private OracleErrors() {
    }

    static Map<String, Object> toJson(Connection c, String sql, SQLException e, SqlScanner.Clauses clauses, int timeout) {
        int code = e.getErrorCode();
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("code", String.format("ORA-%05d", code));
        err.put("message", cleanMessage(e.getMessage()));
        SqlScanner.Range at = code == 1013 ? null : position(c, sql, timeout);
        String token = at == null ? null : at.text(sql);
        Map<String, Object> friendly = switch (code) {
            case 923 -> Msg.of("error.fromNotFound", "token", token == null ? "?" : token);
            case 979 -> Msg.of("error.notGroupBy", "column", token == null ? "?" : token,
                    "groupBy", clauses != null && clauses.groupByList() != null ? clauses.groupByList().text(sql) : "–");
            case 937 -> Msg.of("error.notSingleGroup", "column", token == null ? "?" : token);
            case 904 -> Msg.of("error.invalidIdentifier", "name", token == null ? "?" : token);
            case 942 -> Msg.of("error.tableNotFound", "name", token == null ? "?" : token);
            case 936 -> Msg.of("error.missingExpression");
            case 933 -> Msg.of("error.notProperlyEnded");
            case 1013 -> Msg.of("error.timeout", "seconds", timeout);
            default -> Msg.of("error.generic");
        };
        err.put("friendly", friendly);
        err.put("sqlRange", Msg.range(at));
        return err;
    }

    /** First lines of the Oracle text, without the "Help: https://docs.oracle.com/…" line. */
    static String cleanMessage(String m) {
        if (m == null) {
            return "";
        }
        StringBuilder out = new StringBuilder();
        for (String line : m.split("\\R")) {
            String l = line.strip();
            if (l.isEmpty() || l.startsWith("Help:") || l.startsWith("https://docs.oracle.com") || l.startsWith("Error at Line")) {
                continue;
            }
            if (!out.isEmpty()) {
                out.append('\n');
            }
            out.append(l);
        }
        return out.toString();
    }

    /**
     * Error position via DBMS_SQL.PARSE + LAST_ERROR_POSITION. Only called for statements already checked
     * to be a single SELECT (PARSE would run DDL immediately). Returns the token at that position.
     */
    private static SqlScanner.Range position(Connection c, String sql, int timeout) {
        String stmt = sql.substring(0, SqlScanner.statementEnd(sql));
        String block = """
                DECLARE
                  cur INTEGER := DBMS_SQL.OPEN_CURSOR;
                BEGIN
                  BEGIN
                    DBMS_SQL.PARSE(cur, ?, DBMS_SQL.NATIVE);
                    ? := -1;
                  EXCEPTION WHEN OTHERS THEN
                    ? := DBMS_SQL.LAST_ERROR_POSITION;
                  END;
                  DBMS_SQL.CLOSE_CURSOR(cur);
                END;""";
        try (CallableStatement cs = c.prepareCall(block)) {
            cs.setQueryTimeout(timeout);
            cs.setString(1, stmt);
            cs.registerOutParameter(2, Types.INTEGER);
            cs.registerOutParameter(3, Types.INTEGER);
            cs.execute();
            int pos = cs.getInt(3);
            if (cs.wasNull()) {
                pos = cs.getInt(2);
            }
            if (pos < 0 || pos >= stmt.length()) {
                return null;
            }
            return tokenAt(stmt, pos);
        } catch (SQLException ignored) {
            return null;
        }
    }

    /** The identifier chain (a.b.c), literal or symbol starting at pos. */
    static SqlScanner.Range tokenAt(String sql, int pos) {
        List<SqlScanner.Token> toks = SqlScanner.tokens(sql);
        for (int k = 0; k < toks.size(); k++) {
            SqlScanner.Token t = toks.get(k);
            if (t.end() <= pos) {
                continue;
            }
            int start = t.start();
            int end = t.end();
            if (t.kind() == 'w' || t.kind() == 'q') {
                int j = k;
                while (j + 2 < toks.size() && toks.get(j + 1).kind() == '.' && toks.get(j + 1).start() == toks.get(j).end()
                        && (toks.get(j + 2).kind() == 'w' || toks.get(j + 2).kind() == 'q')) {
                    end = toks.get(j + 2).end();
                    j += 2;
                }
            }
            return new SqlScanner.Range(start, end);
        }
        return null;
    }
}
