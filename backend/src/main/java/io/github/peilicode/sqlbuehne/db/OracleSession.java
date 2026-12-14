package io.github.peilicode.sqlbuehne.db;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.Properties;
import org.springframework.stereotype.Component;

/**
 * The one open Oracle connection of this backend. Credentials are used once to connect and then
 * dropped: they are never stored, logged or written anywhere.
 */
@Component
public class OracleSession {

    /** What the UI may see about the connection (no password). */
    public record Info(String host, int port, String service, String user, String schema) {
    }

    private Connection connection;
    private Info info;

    public synchronized Info connect(String host, int port, String service, String user, char[] password) throws SQLException {
        disconnect();
        String url = "jdbc:oracle:thin:@//" + host + ":" + port + "/" + service;
        Properties p = new Properties();
        p.setProperty("user", user);
        p.setProperty("password", new String(password));
        p.setProperty("oracle.net.CONNECT_TIMEOUT", "5000");
        p.setProperty("oracle.jdbc.ReadTimeout", "60000");
        try {
            Connection c = DriverManager.getConnection(url, p);
            c.setAutoCommit(false);
            String schema;
            try (var st = c.createStatement(); var rs = st.executeQuery("SELECT SYS_CONTEXT('USERENV','CURRENT_SCHEMA') FROM dual")) {
                rs.next();
                schema = rs.getString(1);
            }
            connection = c;
            info = new Info(host, port, service, user, schema);
            return info;
        } finally {
            p.clear();
            Arrays.fill(password, '\0');
        }
    }

    public synchronized void disconnect() {
        if (connection != null) {
            try {
                connection.rollback();
                connection.close();
            } catch (SQLException ignored) {
                // closing anyway
            }
        }
        connection = null;
        info = null;
    }

    public synchronized Info info() {
        return info;
    }

    /** Runs work on the connection, one request at a time. */
    public synchronized <T> T with(Work<T> work) throws SQLException {
        if (connection == null) {
            throw new NotConnectedException();
        }
        return work.run(connection, info);
    }

    @FunctionalInterface
    public interface Work<T> {
        T run(Connection c, Info info) throws SQLException;
    }

    public static class NotConnectedException extends SQLException {
        public NotConnectedException() {
            super("not connected");
        }
    }
}
