package io.github.peilicode.sqlbuehne;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.Properties;
import org.testcontainers.oracle.OracleContainer;
import org.testcontainers.utility.MountableFile;

/**
 * Test database: by default a fresh Oracle Free container (Testcontainers, works with Podman), loaded
 * with data/oracle/*_setup.sql. With SQLBUEHNE_DEV_DB=1 the running dev container (tools/dev_db.sh)
 * is used instead (faster while developing).
 */
public final class OracleDb {

    private static OracleContainer container;
    private static String url;
    private static String user;
    private static String password;
    private static String systemPassword;

    private OracleDb() {
    }

    public static synchronized Connection connect() throws Exception {
        if (url == null) {
            start();
        }
        Properties p = new Properties();
        p.setProperty("user", user);
        p.setProperty("password", password);
        Connection c = DriverManager.getConnection(url, p);
        c.setAutoCommit(false);
        return c;
    }

    public static String schema() {
        return user.toUpperCase();
    }

    /**
     * A new, empty Oracle user with the sample data loaded (for tests that run DML and DDL for real).
     * Returns {user, password}; drop it with {@link #dropUser}.
     */
    public static synchronized String[] createUser() throws Exception {
        if (url == null) {
            start();
        }
        byte[] b = new byte[6];
        new SecureRandom().nextBytes(b);
        String u = "SQLBT_" + java.util.HexFormat.of().formatHex(b).toUpperCase();
        byte[] pb = new byte[12];
        new SecureRandom().nextBytes(pb);
        String pw = "T" + java.util.HexFormat.of().formatHex(pb);
        try (Connection sys = connectAs("system", systemPassword); var st = sys.createStatement()) {
            st.execute("CREATE USER " + u + " IDENTIFIED BY \"" + pw + "\" QUOTA UNLIMITED ON USERS");
            st.execute("GRANT CREATE SESSION, CREATE TABLE TO " + u);
        }
        Path root = Path.of(System.getProperty("sqlbuehne.repoRoot", ".."));
        try (Connection c = connectAs(u, pw); var files = Files.list(root.resolve("data/oracle"))) {
            for (Path f : files.filter(p -> p.getFileName().toString().endsWith("_setup.sql")).sorted().toList()) {
                runScript(c, Files.readString(f));
            }
            c.commit();
        }
        return new String[]{u, pw};
    }

    public static synchronized void dropUser(String u) throws Exception {
        try (Connection sys = connectAs("system", systemPassword); var st = sys.createStatement()) {
            st.execute("DROP USER " + u + " CASCADE");
        }
    }

    public static Connection connectAs(String u, String pw) throws Exception {
        Properties p = new Properties();
        p.setProperty("user", u);
        p.setProperty("password", pw);
        Connection c = DriverManager.getConnection(url, p);
        c.setAutoCommit(false);
        return c;
    }

    /** Minimal SQL*Plus script runner: statements end with ";" at line end, PL/SQL blocks with a "/" line. */
    static void runScript(Connection c, String script) throws Exception {
        StringBuilder buf = new StringBuilder();
        boolean block = false;
        for (String line : script.split("\\R")) {
            String t = line.strip();
            if (buf.isEmpty() && (t.isEmpty() || t.startsWith("--"))) {
                continue;
            }
            if (buf.isEmpty()) {
                String u = t.toUpperCase();
                block = u.startsWith("BEGIN") || u.startsWith("DECLARE");
            }
            if (block) {
                if (t.equals("/")) {
                    exec(c, buf.toString());
                    buf.setLength(0);
                } else {
                    buf.append(line).append('\n');
                }
            } else {
                buf.append(line).append('\n');
                if (t.endsWith(";")) {
                    String sql = buf.toString().strip();
                    exec(c, sql.substring(0, sql.length() - 1));
                    buf.setLength(0);
                }
            }
        }
    }

    private static void exec(Connection c, String sql) throws Exception {
        try (var st = c.createStatement()) {
            st.execute(sql);
        }
    }

    private static void start() throws Exception {
        Path root = Path.of(System.getProperty("sqlbuehne.repoRoot", ".."));
        if ("1".equals(System.getenv("SQLBUEHNE_DEV_DB"))) {
            Properties env = new Properties();
            try (var in = Files.newBufferedReader(root.resolve(".local/dev-db.env"))) {
                env.load(in);
            }
            url = "jdbc:oracle:thin:@//" + env.getProperty("DB_HOST") + ":" + env.getProperty("DB_PORT") + "/" + env.getProperty("DB_SERVICE");
            user = env.getProperty("DB_USER");
            password = env.getProperty("DB_PASSWORD");
            systemPassword = password; // tools/dev_db.sh uses one password for SYSTEM and the app user
            return;
        }
        byte[] b = new byte[12];
        new SecureRandom().nextBytes(b);
        password = "T" + java.util.HexFormat.of().formatHex(b);
        user = "sqlbuehne";
        container = new OracleContainer("gvenzl/oracle-free:23-slim-faststart").withUsername(user).withPassword(password);
        container.start();
        url = container.getJdbcUrl();
        systemPassword = password; // the gvenzl image gets the same password for SYSTEM
        try (var files = Files.list(root.resolve("data/oracle"))) {
            for (Path f : files.filter(p -> p.getFileName().toString().endsWith("_setup.sql")).sorted().toList()) {
                container.copyFileToContainer(MountableFile.forHostPath(f), "/tmp/" + f.getFileName());
                var r = container.execInContainer("bash", "-c", "echo exit | sqlplus -s " + user + "/" + password
                        + "@//localhost:1521/FREEPDB1 @/tmp/" + f.getFileName());
                if (r.getExitCode() != 0 || r.getStdout().contains("ORA-")) {
                    throw new IllegalStateException("loading " + f.getFileName() + " failed: " + r.getStdout());
                }
            }
        }
    }
}
