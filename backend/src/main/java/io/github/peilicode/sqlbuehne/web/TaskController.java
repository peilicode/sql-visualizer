package io.github.peilicode.sqlbuehne.web;

import io.github.peilicode.sqlbuehne.AppProperties;
import io.github.peilicode.sqlbuehne.db.OracleSession;
import io.github.peilicode.sqlbuehne.step.DmlStepper;
import io.github.peilicode.sqlbuehne.step.SelectStepper;
import io.github.peilicode.sqlbuehne.task.TaskChecker;
import io.github.peilicode.sqlbuehne.task.TaskStore;
import java.sql.SQLException;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * Tasks: list (without solutions), check a student's statement, and show the solution once the student has
 * tried the task at least once. Attempts are kept in memory for the lifetime of the backend.
 */
@RestController
public class TaskController {

    private static final Logger LOG = LoggerFactory.getLogger(TaskController.class);
    private static final int MAX_SQL = 20_000;

    private final OracleSession session;
    private final AppProperties props;
    private final TaskStore store;
    private final Set<String> attempted = new HashSet<>();

    public TaskController(OracleSession session, AppProperties props, TaskStore store) {
        this.session = session;
        this.props = props;
        this.store = store;
    }

    public record CheckRequest(String set, String task, String sql) {
    }

    public record SolutionRequest(String set, String task) {
    }

    @GetMapping("/api/tasks")
    public Map<String, Object> list() {
        return Map.of("formatVersion", "1.0", "sets", store.publicList());
    }

    @PostMapping("/api/tasks/check")
    public ResponseEntity<Map<String, Object>> check(@RequestBody CheckRequest req) {
        TaskStore.Task task = store.find(req.set(), req.task());
        if (task == null) {
            return problem("task.unknown", null);
        }
        String sql = req.sql() == null ? "" : req.sql();
        if (sql.length() > MAX_SQL) {
            return problem("api.tooLong", null);
        }
        if (sql.isBlank()) {
            return problem("api.empty", null);
        }
        TaskStore.TaskSet set = store.set(req.set());
        try {
            Map<String, Object> out = session.with((c, info) -> TaskChecker.check(c, info.schema(), task, set.dataset(), sql,
                    props.maxRows(), props.timeoutSeconds()));
            synchronized (attempted) {
                attempted.add(key(task));
            }
            out.put("solutionAvailable", task.showSolution());
            return ResponseEntity.ok(out);
        } catch (OracleSession.NotConnectedException e) {
            return problem("api.notConnected", null);
        } catch (SQLException e) {
            LOG.warn("Task check failed: ORA-{}", e.getErrorCode());
            return problem(e.getErrorCode() == 17008 || e.getErrorCode() == 17002 ? "api.connectionLost" : "api.internal",
                    e.getErrorCode() > 0 ? String.format("ORA-%05d", e.getErrorCode()) : null);
        } catch (RuntimeException e) {
            LOG.warn("Task check failed: {}", e.getClass().getSimpleName());
            return problem("api.internal", null);
        }
    }

    @PostMapping("/api/tasks/solution")
    public ResponseEntity<Map<String, Object>> solution(@RequestBody SolutionRequest req) {
        TaskStore.Task task = store.find(req.set(), req.task());
        if (task == null) {
            return problem("task.unknown", null);
        }
        if (!task.showSolution()) {
            return problem("task.solutionHidden", null);
        }
        synchronized (attempted) {
            if (!attempted.contains(key(task))) {
                return problem("task.solutionLocked", null);
            }
        }
        TaskStore.TaskSet set = store.set(req.set());
        try {
            Map<String, Object> doc = session.with((c, info) -> task.isDml()
                    ? DmlStepper.run(c, info.schema(), task.solution(), props.maxRows(), props.timeoutSeconds(), false, 0).doc()
                    : SelectStepper.run(c, info.schema(), task.solution(), props.maxRows(), props.timeoutSeconds()));
            if (set.dataset() != null) {
                doc.put("dataset", set.dataset());
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("sql", task.solution());
            out.put("doc", doc);
            return ResponseEntity.ok(out);
        } catch (OracleSession.NotConnectedException e) {
            return problem("api.notConnected", null);
        } catch (SQLException e) {
            LOG.warn("Task solution failed: ORA-{}", e.getErrorCode());
            return problem("api.internal", e.getErrorCode() > 0 ? String.format("ORA-%05d", e.getErrorCode()) : null);
        } catch (RuntimeException e) {
            LOG.warn("Task solution failed: {}", e.getClass().getSimpleName());
            return problem("api.internal", null);
        }
    }

    private static String key(TaskStore.Task t) {
        return t.setId() + "/" + t.id();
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
