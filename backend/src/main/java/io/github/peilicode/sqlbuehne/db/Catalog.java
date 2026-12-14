package io.github.peilicode.sqlbuehne.db;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Reads table metadata from Oracle's data dictionary (ALL_* views) in the step format's shape. */
public final class Catalog {

    private Catalog() {
    }

    /** null if the table does not exist or is not visible (e.g. a view: not animated in M5). */
    public static Map<String, Object> table(Connection c, String owner, String name, int timeout) throws SQLException {
        if (!exists(c, owner, name, timeout)) {
            return null;
        }
        Map<String, Object> t = new LinkedHashMap<>();
        t.put("name", name);
        t.put("owner", owner);
        t.put("columns", columns(c, owner, name, timeout));
        List<Map<String, Object>> uks = new ArrayList<>();
        List<Map<String, Object>> fks = new ArrayList<>();
        List<Map<String, Object>> checks = new ArrayList<>();
        Map<String, Object> pk = null;
        String sql = """
                SELECT c.constraint_name, c.constraint_type, c.search_condition_vc, c.generated,
                       r.table_name AS ref_table, r.constraint_name AS ref_name, r.owner AS ref_owner
                FROM all_constraints c
                LEFT JOIN all_constraints r ON r.owner = c.r_owner AND r.constraint_name = c.r_constraint_name
                WHERE c.owner = ? AND c.table_name = ? AND c.constraint_type IN ('P','U','R','C')
                ORDER BY CASE c.constraint_type WHEN 'P' THEN 1 WHEN 'U' THEN 2 WHEN 'R' THEN 3 ELSE 4 END, c.constraint_name""";
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, name);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String cname = rs.getString(1);
                    String type = rs.getString(2);
                    switch (type) {
                        case "P" -> pk = named(cname, consColumns(c, owner, cname, timeout));
                        case "U" -> uks.add(named(cname, consColumns(c, owner, cname, timeout)));
                        case "R" -> {
                            Map<String, Object> fk = new LinkedHashMap<>();
                            fk.put("name", cname);
                            fk.put("columns", consColumns(c, owner, cname, timeout));
                            fk.put("refTable", rs.getString(5));
                            fk.put("refColumns", consColumns(c, rs.getString(7), rs.getString(6), timeout));
                            fks.add(fk);
                        }
                        default -> {
                            String cond = rs.getString(3);
                            boolean generatedNotNull = "GENERATED NAME".equals(rs.getString(4))
                                    && cond != null && cond.matches("\"[^\"]+\" IS NOT NULL");
                            if (!generatedNotNull) {
                                Map<String, Object> ck = new LinkedHashMap<>();
                                ck.put("name", cname);
                                ck.put("condition", cond);
                                checks.add(ck);
                            }
                        }
                    }
                }
            }
        }
        t.put("primaryKey", pk);
        t.put("uniqueKeys", uks);
        t.put("foreignKeys", fks);
        t.put("checks", checks);
        return t;
    }

    private static boolean exists(Connection c, String owner, String name, int timeout) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement("SELECT 1 FROM all_tables WHERE owner = ? AND table_name = ?")) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, name);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        }
    }

    private static List<Map<String, Object>> columns(Connection c, String owner, String name, int timeout) throws SQLException {
        String sql = """
                SELECT column_name, data_type, char_length, data_precision, data_scale, nullable
                FROM all_tab_columns WHERE owner = ? AND table_name = ? AND column_id IS NOT NULL ORDER BY column_id""";
        List<Map<String, Object>> out = new ArrayList<>();
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, name);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> col = new LinkedHashMap<>();
                    String type = rs.getString(2);
                    col.put("name", rs.getString(1));
                    col.put("type", type);
                    if (type.contains("CHAR")) {
                        col.put("length", rs.getInt(3));
                    }
                    int precision = rs.getInt(4);
                    if (!rs.wasNull()) {
                        col.put("precision", precision);
                        col.put("scale", rs.getInt(5));
                    }
                    col.put("nullable", "Y".equals(rs.getString(6)));
                    out.add(col);
                }
            }
        }
        return out;
    }

    private static List<String> consColumns(Connection c, String owner, String constraint, int timeout) throws SQLException {
        List<String> out = new ArrayList<>();
        try (PreparedStatement ps = c.prepareStatement(
                "SELECT column_name FROM all_cons_columns WHERE owner = ? AND constraint_name = ? ORDER BY position")) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, constraint);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    out.add(rs.getString(1));
                }
            }
        }
        return out;
    }

    private static Map<String, Object> named(String name, List<String> cols) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", name);
        m.put("columns", cols);
        return m;
    }
}
