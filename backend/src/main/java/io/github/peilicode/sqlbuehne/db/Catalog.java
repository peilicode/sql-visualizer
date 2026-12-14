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

    /** Indexes of a table that do not belong to a PK/UK constraint, as {name, columns, unique}. */
    public static List<Map<String, Object>> indexes(Connection c, String owner, String table, int timeout) throws SQLException {
        String sql = """
                SELECT i.index_name, i.uniqueness FROM all_indexes i
                WHERE i.table_owner = ? AND i.table_name = ?
                  AND NOT EXISTS (SELECT 1 FROM all_constraints k WHERE k.owner = i.table_owner AND k.table_name = i.table_name
                                  AND k.index_name = i.index_name AND k.constraint_type IN ('P','U'))
                ORDER BY i.index_name""";
        List<Map<String, Object>> out = new ArrayList<>();
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, table);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> ix = new LinkedHashMap<>();
                    ix.put("name", rs.getString(1));
                    ix.put("columns", indexColumns(c, owner, rs.getString(1), timeout));
                    ix.put("unique", "UNIQUE".equals(rs.getString(2)));
                    out.add(ix);
                }
            }
        }
        return out;
    }

    private static List<String> indexColumns(Connection c, String owner, String index, int timeout) throws SQLException {
        List<String> out = new ArrayList<>();
        try (PreparedStatement ps = c.prepareStatement(
                "SELECT column_name FROM all_ind_columns WHERE index_owner = ? AND index_name = ? ORDER BY column_position")) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, index);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    out.add(rs.getString(1));
                }
            }
        }
        return out;
    }

    /** Owner and name of the table an index belongs to, or null. */
    public static String[] indexTable(Connection c, String owner, String index, int timeout) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement("SELECT table_owner, table_name FROM all_indexes WHERE owner = ? AND index_name = ?")) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, index);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? new String[]{rs.getString(1), rs.getString(2)} : null;
            }
        }
    }

    /** Tables (owner, name) with a foreign key that references the given table, in name order. */
    public static List<String[]> children(Connection c, String owner, String table, int timeout) throws SQLException {
        String sql = """
                SELECT DISTINCT f.owner, f.table_name FROM all_constraints f
                JOIN all_constraints p ON p.owner = f.r_owner AND p.constraint_name = f.r_constraint_name
                WHERE f.constraint_type = 'R' AND p.owner = ? AND p.table_name = ? AND NOT (f.owner = ? AND f.table_name = ?)
                ORDER BY 1, 2""";
        List<String[]> out = new ArrayList<>();
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, table);
            ps.setString(3, owner);
            ps.setString(4, table);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    out.add(new String[]{rs.getString(1), rs.getString(2)});
                }
            }
        }
        return out;
    }

    /** Tables (owner, name) the given table references with a foreign key, in name order. */
    public static List<String[]> parents(Connection c, String owner, String table, int timeout) throws SQLException {
        String sql = """
                SELECT DISTINCT p.owner, p.table_name FROM all_constraints f
                JOIN all_constraints p ON p.owner = f.r_owner AND p.constraint_name = f.r_constraint_name
                WHERE f.constraint_type = 'R' AND f.owner = ? AND f.table_name = ? AND NOT (p.owner = ? AND p.table_name = ?)
                ORDER BY 1, 2""";
        List<String[]> out = new ArrayList<>();
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, table);
            ps.setString(3, owner);
            ps.setString(4, table);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    out.add(new String[]{rs.getString(1), rs.getString(2)});
                }
            }
        }
        return out;
    }

    /** Owner of the table a foreign key points to (null if unknown). */
    public static String refOwner(Connection c, String owner, String constraint, int timeout) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement("SELECT r_owner FROM all_constraints WHERE owner = ? AND constraint_name = ?")) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, constraint);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? rs.getString(1) : null;
            }
        }
    }

    /** True if enabled triggers fire on the table. */
    public static boolean hasTriggers(Connection c, String owner, String table, int timeout) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(
                "SELECT 1 FROM all_triggers WHERE table_owner = ? AND table_name = ? AND status = 'ENABLED' FETCH FIRST 1 ROWS ONLY")) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, table);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        }
    }

    /** Kind of a constraint: P, U, R, C (null if not found). */
    public static String constraintType(Connection c, String owner, String constraint, int timeout) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement("SELECT constraint_type FROM all_constraints WHERE owner = ? AND constraint_name = ?")) {
            ps.setQueryTimeout(timeout);
            ps.setString(1, owner);
            ps.setString(2, constraint);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? rs.getString(1) : null;
            }
        }
    }

    /** Column types as Oracle type text for CAST, e.g. NUMBER(5,2), VARCHAR2(40 CHAR), DATE; null = no cast. */
    @SuppressWarnings("unchecked")
    public static String castType(Map<String, Object> column) {
        String type = (String) column.get("type");
        return switch (type) {
            case "NUMBER" -> column.containsKey("precision")
                    ? "NUMBER(" + column.get("precision") + "," + column.get("scale") + ")" : "NUMBER";
            case "VARCHAR2", "NVARCHAR2" -> type + "(" + column.get("length") + (type.startsWith("N") ? ")" : " CHAR)");
            case "CHAR", "NCHAR" -> type + "(" + column.get("length") + (type.startsWith("N") ? ")" : " CHAR)");
            case "DATE", "BINARY_FLOAT", "BINARY_DOUBLE", "FLOAT" -> type;
            default -> type.startsWith("TIMESTAMP") ? type : null;
        };
    }

    private static Map<String, Object> named(String name, List<String> cols) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", name);
        m.put("columns", cols);
        return m;
    }
}
