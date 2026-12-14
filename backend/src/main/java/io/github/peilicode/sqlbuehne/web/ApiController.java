package io.github.peilicode.sqlbuehne.web;

import io.github.peilicode.sqlbuehne.AppProperties;
import io.github.peilicode.sqlbuehne.db.OracleSession;
import io.github.peilicode.sqlbuehne.step.DdlStepper;
import io.github.peilicode.sqlbuehne.step.DmlStepper;
import io.github.peilicode.sqlbuehne.step.SelectStepper;
import io.github.peilicode.sqlbuehne.step.Statements;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * JSON API (same origin, token checked in {@link GuardFilter}). Errors are locale keys, never exception
 * texts, so nothing sensitive can leak into a response.
 */
@RestController
public class ApiController {

    private static final Logger LOG = LoggerFactory.getLogger(ApiController.class);
    private static final Pattern HOST = Pattern.compile("[A-Za-z0-9.-]{1,253}|\\[[0-9A-Fa-f:]{2,45}]");
    private static final Pattern SERVICE = Pattern.compile("[A-Za-z0-9_.$#-]{1,128}");
    private static final int MAX_SQL = 20_000;
    private static final long CONFIRM_MS = 120_000;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final OracleSession session;
    private final AppProperties props;

    public ApiController(OracleSession session, AppProperties props) {
        this.session = session;
        this.props = props;
    }

    public record ConnectRequest(String host, Integer port, String service, String user, char[] password) {
    }

    /** commit: the student ticked "wirklich speichern"; confirm: the id from the dialog (second call). */
    public record RunRequest(String sql, Boolean commit, String confirm) {
    }

    /** A statement waiting for the confirmation dialog: bound to the exact SQL text, used once, expires. */
    private record Pending(String id, String kind, String sqlHash, long expires, int rows) {
    }

    private Pending pending;

    @GetMapping("/api/status")
    public Map<String, Object> status() {
        Map<String, Object> m = new LinkedHashMap<>();
        OracleSession.Info info = session.info();
        m.put("connected", info != null);
        m.put("connection", info);
        m.put("limits", Map.of("maxRows", props.maxRows(), "timeoutSeconds", props.timeoutSeconds()));
        return m;
    }

    @PostMapping("/api/connect")
    public ResponseEntity<Map<String, Object>> connect(@RequestBody ConnectRequest req) {
        char[] pw = req.password() == null ? new char[0] : req.password();
        try {
            if (req.host() == null || !HOST.matcher(req.host()).matches() || req.port() == null || req.port() < 1
                    || req.port() > 65535 || req.service() == null || !SERVICE.matcher(req.service()).matches()
                    || req.user() == null || req.user().isBlank() || req.user().length() > 128 || pw.length == 0) {
                return problem("api.connect.invalid", null);
            }
            session.connect(req.host(), req.port(), req.service(), req.user().trim(), pw);
            return ResponseEntity.ok(status());
        } catch (SQLException e) {
            String code = e.getErrorCode() > 0 ? String.format("ORA-%05d", e.getErrorCode()) : null;
            String key = switch (e.getErrorCode()) {
                case 1017 -> "api.connect.credentials";
                case 12514, 12505 -> "api.connect.service";
                case 28000 -> "api.connect.locked";
                case 28001 -> "api.connect.expired";
                default -> code == null ? "api.connect.unreachable" : "api.connect.failed";
            };
            return problem(key, code);
        } finally {
            Arrays.fill(pw, '\0');
        }
    }

    @PostMapping("/api/disconnect")
    public Map<String, Object> disconnect() {
        session.disconnect();
        return status();
    }

    @PostMapping("/api/run")
    public ResponseEntity<Map<String, Object>> run(@RequestBody RunRequest req) {
        String sql = req.sql() == null ? "" : req.sql();
        if (sql.length() > MAX_SQL) {
            return problem("api.tooLong", null);
        }
        Statements.Gate gate = Statements.classify(sql);
        if (gate.refusal() != null) {
            return problem(gate.refusal(), null);
        }
        Pending confirmed = req.confirm() == null ? null : takePending(req.confirm(), sql);
        if (req.confirm() != null && confirmed == null) {
            return problem("api.confirmExpired", null);
        }
        try {
            return ResponseEntity.ok(session.with((c, info) -> switch (gate.kind()) {
                case SELECT -> SelectStepper.run(c, info.schema(), sql, props.maxRows(), props.timeoutSeconds());
                case DML -> dml(c, info, sql, Boolean.TRUE.equals(req.commit()), confirmed);
                case DDL -> ddl(c, info, sql, confirmed);
            }));
        } catch (DdlStepper.Refused e) {
            return problem(e.key(), null);
        } catch (DmlStepper.CommitChanged e) {
            return problem("api.commitChanged", null);
        } catch (OracleSession.NotConnectedException e) {
            return problem("api.notConnected", null);
        } catch (SQLException e) {
            LOG.warn("Oracle call failed: ORA-{}", e.getErrorCode());
            return problem(e.getErrorCode() == 17008 || e.getErrorCode() == 17002 ? "api.connectionLost" : "api.internal",
                    e.getErrorCode() > 0 ? String.format("ORA-%05d", e.getErrorCode()) : null);
        } catch (RuntimeException e) {
            LOG.warn("Step building failed: {}", e.getClass().getSimpleName());
            return problem("api.internal", null);
        }
    }

    private Map<String, Object> dml(java.sql.Connection c, OracleSession.Info info, String sql, boolean commit, Pending confirmed)
            throws SQLException {
        if (confirmed != null && "commit".equals(confirmed.kind())) {
            return DmlStepper.run(c, info.schema(), sql, props.maxRows(), props.timeoutSeconds(), true, confirmed.rows()).doc();
        }
        DmlStepper.Outcome out = DmlStepper.run(c, info.schema(), sql, props.maxRows(), props.timeoutSeconds(), false, 0);
        Map<String, Object> doc = out.doc();
        if (commit && out.ok() && out.rowsAffected() > 0) {
            Map<String, Object> confirm = new LinkedHashMap<>();
            confirm.put("id", newPending("commit", sql, out.rowsAffected()));
            confirm.put("kind", "commit");
            confirm.put("schema", out.owner());
            confirm.put("table", out.table());
            confirm.put("rows", out.rowsAffected());
            doc.put("confirm", confirm);
        }
        return doc;
    }

    private Map<String, Object> ddl(java.sql.Connection c, OracleSession.Info info, String sql, Pending confirmed)
            throws SQLException {
        DdlStepper.Plan plan = DdlStepper.analyse(sql, info.schema());
        if (confirmed != null && "ddl".equals(confirmed.kind())) {
            return DdlStepper.run(c, info.schema(), sql, props.maxRows(), props.timeoutSeconds());
        }
        Map<String, Object> confirm = new LinkedHashMap<>();
        confirm.put("id", newPending("ddl", sql, 0));
        confirm.put("kind", "ddl");
        confirm.putAll(DdlStepper.confirmFacts(c, plan, props.timeoutSeconds()));
        return Map.of("confirm", confirm);
    }

    private synchronized String newPending(String kind, String sql, int rows) {
        byte[] b = new byte[18];
        RANDOM.nextBytes(b);
        String id = Base64.getUrlEncoder().withoutPadding().encodeToString(b);
        pending = new Pending(id, kind, hash(sql), System.currentTimeMillis() + CONFIRM_MS, rows);
        return id;
    }

    /** The pending statement if id and SQL text match and it has not expired; it can be used only once. */
    private synchronized Pending takePending(String id, String sql) {
        Pending p = pending;
        pending = null;
        if (p == null || System.currentTimeMillis() > p.expires()
                || !MessageDigest.isEqual(p.id().getBytes(StandardCharsets.US_ASCII), id.getBytes(StandardCharsets.US_ASCII))
                || !p.sqlHash().equals(hash(sql))) {
            return null;
        }
        return p;
    }

    private static String hash(String sql) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(sql.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static ResponseEntity<Map<String, Object>> problem(String key, String code) {
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("key", key);
        if (code != null) {
            err.put("code", code);
        }
        return ResponseEntity.badRequest().body(Map.of("error", err));
    }
}
