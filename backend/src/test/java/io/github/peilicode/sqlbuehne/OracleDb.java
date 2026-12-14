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
            return;
        }
        byte[] b = new byte[12];
        new SecureRandom().nextBytes(b);
        password = "T" + java.util.HexFormat.of().formatHex(b);
        user = "sqlbuehne";
        container = new OracleContainer("gvenzl/oracle-free:23-slim-faststart").withUsername(user).withPassword(password);
        container.start();
        url = container.getJdbcUrl();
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
