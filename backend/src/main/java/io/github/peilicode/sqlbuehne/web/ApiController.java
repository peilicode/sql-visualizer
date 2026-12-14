package io.github.peilicode.sqlbuehne.web;

import io.github.peilicode.sqlbuehne.AppProperties;
import io.github.peilicode.sqlbuehne.db.OracleSession;
import io.github.peilicode.sqlbuehne.step.SelectStepper;
import java.sql.SQLException;
import java.util.Arrays;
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

    private final OracleSession session;
    private final AppProperties props;

    public ApiController(OracleSession session, AppProperties props) {
        this.session = session;
        this.props = props;
    }

    public record ConnectRequest(String host, Integer port, String service, String user, char[] password) {
    }

    public record RunRequest(String sql) {
    }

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
        String gate = SelectStepper.gate(sql);
        if (gate != null) {
            return problem(gate, null);
        }
        try {
            return ResponseEntity.ok(session.with((c, info) ->
                    SelectStepper.run(c, info.schema(), sql, props.maxRows(), props.timeoutSeconds())));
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

    private static ResponseEntity<Map<String, Object>> problem(String key, String code) {
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("key", key);
        if (code != null) {
            err.put("code", code);
        }
        return ResponseEntity.badRequest().body(Map.of("error", err));
    }
}
