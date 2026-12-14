package io.github.peilicode.sqlbuehne.db;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.format.DateTimeFormatter;

/** Turns JDBC values into the step format's text form (lossless, like the demo files). */
public final class Values {

    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss");
    public static final int MAX_TEXT = 4000;

    private Values() {
    }

    /** NUMBER as plain text without exponent or trailing zeros ("2.5", "10", "0"). */
    public static String number(BigDecimal d) {
        if (d == null) {
            return null;
        }
        if (d.signum() == 0) {
            return "0";
        }
        return d.stripTrailingZeros().toPlainString();
    }

    public static String read(ResultSet rs, int i) throws SQLException {
        ResultSetMetaData md = rs.getMetaData();
        int type = md.getColumnType(i);
        String typeName = md.getColumnTypeName(i);
        switch (type) {
            case Types.NUMERIC, Types.DECIMAL, Types.INTEGER, Types.BIGINT, Types.SMALLINT, Types.TINYINT -> {
                return number(rs.getBigDecimal(i));
            }
            case Types.FLOAT, Types.DOUBLE, Types.REAL, 100, 101 -> { // 100/101: Oracle BINARY_FLOAT/DOUBLE
                double v = rs.getDouble(i);
                return rs.wasNull() ? null : number(BigDecimal.valueOf(v));
            }
            case Types.DATE, Types.TIMESTAMP -> {
                Timestamp ts = rs.getTimestamp(i);
                if (ts == null) {
                    return null;
                }
                var ldt = ts.toLocalDateTime();
                String text = ldt.format(DATE_TIME);
                if (!"DATE".equals(typeName) && ldt.getNano() != 0) {
                    text += "." + String.format("%09d", ldt.getNano()).replaceAll("0+$", "");
                }
                return text;
            }
            case Types.BLOB, Types.BINARY, Types.VARBINARY, Types.LONGVARBINARY -> {
                return rs.getObject(i) == null ? null : "(" + typeName + ")";
            }
            default -> {
                String s = rs.getString(i);
                if (s != null && s.length() > MAX_TEXT) {
                    s = s.substring(0, MAX_TEXT) + "…";
                }
                return s;
            }
        }
    }
}
