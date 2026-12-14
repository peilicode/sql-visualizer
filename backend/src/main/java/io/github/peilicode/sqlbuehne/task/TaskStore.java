package io.github.peilicode.sqlbuehne.task;

import io.github.peilicode.sqlbuehne.AppProperties;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Task sets from the configured folders (practice set in the repo, teachers' own in tasks-local/). Read
 * once at start. A broken file is skipped with a log line (file name only).
 */
@Component
public class TaskStore {

    private static final Logger LOG = LoggerFactory.getLogger(TaskStore.class);
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,40}");
    private static final Pattern TABLE = Pattern.compile("[A-Z][A-Z0-9_$#]{0,127}");
    private static final Set<String> KINDS = Set.of("SELECT", "INSERT", "UPDATE", "DELETE");

    public record Task(String setId, String id, String title, String topic, String kind, String text, String solution,
                       String hint, boolean showSolution, boolean ordered, boolean columnNames, String table) {
        public boolean isDml() {
            return !"SELECT".equals(kind);
        }
    }

    public record TaskSet(String id, String title, String dataset, String setup, List<String> tables, boolean local,
                          List<Task> tasks) {
    }

    private final List<TaskSet> sets;

    @org.springframework.beans.factory.annotation.Autowired
    public TaskStore(AppProperties props) {
        this(props.taskDirs() == null ? List.of() : props.taskDirs().stream().map(Path::of).toList());
    }

    public TaskStore(List<Path> dirs) {
        List<TaskSet> out = new ArrayList<>();
        Set<String> ids = new HashSet<>();
        for (int d = 0; d < dirs.size(); d++) {
            Path dir = dirs.get(d);
            if (!Files.isDirectory(dir)) {
                continue;
            }
            boolean local = d > 0;
            try (Stream<Path> files = Files.list(dir)) {
                for (Path f : files.filter(p -> p.toString().endsWith(".json")).sorted().toList()) {
                    try {
                        TaskSet s = read(f, local);
                        if (!ids.add(s.id)) {
                            LOG.warn("Task set {} skipped: id {} is used twice", f.getFileName(), s.id);
                            continue;
                        }
                        out.add(s);
                    } catch (RuntimeException e) {
                        LOG.warn("Task set {} skipped: {}", f.getFileName(), e.getMessage());
                    }
                }
            } catch (IOException e) {
                LOG.warn("Task folder {} not readable", dir.getFileName());
            }
        }
        this.sets = Collections.unmodifiableList(out);
    }

    private static TaskSet read(Path f, boolean local) {
        JsonNode root = JsonMapper.builder().build().readTree(f.toFile());
        String setId = text(root, "id");
        if (!ID.matcher(setId).matches()) {
            throw new IllegalArgumentException("invalid set id");
        }
        List<Task> tasks = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (JsonNode t : root.path("tasks")) {
            String id = text(t, "id");
            String kind = text(t, "kind");
            if (!ID.matcher(id).matches() || !seen.add(id) || !KINDS.contains(kind)) {
                throw new IllegalArgumentException("invalid task " + id);
            }
            JsonNode check = t.path("check");
            String table = check.path("table").isString() ? check.path("table").asString() : null;
            if (!"SELECT".equals(kind) && table == null) {
                throw new IllegalArgumentException("task " + id + ": check.table missing");
            }
            String solution = text(t, "solution");
            io.github.peilicode.sqlbuehne.step.Statements.Gate gate = io.github.peilicode.sqlbuehne.step.Statements.classify(solution);
            io.github.peilicode.sqlbuehne.step.Statements.Kind want = "SELECT".equals(kind)
                    ? io.github.peilicode.sqlbuehne.step.Statements.Kind.SELECT : io.github.peilicode.sqlbuehne.step.Statements.Kind.DML;
            if (gate.refusal() != null || gate.kind() != want) {
                throw new IllegalArgumentException("task " + id + ": solution is not a single " + kind + " statement");
            }
            tasks.add(new Task(setId, id, text(t, "title"), t.path("topic").asString(""), kind, text(t, "text"), solution,
                    t.path("hint").isString() ? t.path("hint").asString() : null, t.path("showSolution").asBoolean(true),
                    check.path("ordered").asBoolean(false), check.path("columnNames").asBoolean(false), table));
        }
        if (tasks.isEmpty()) {
            throw new IllegalArgumentException("no tasks");
        }
        List<String> tables = new ArrayList<>();
        for (JsonNode t : root.path("tables")) {
            String name = t.isString() ? t.asString() : "";
            if (!TABLE.matcher(name).matches() || tables.contains(name)) {
                throw new IllegalArgumentException("invalid table name in tables");
            }
            tables.add(name);
        }
        return new TaskSet(setId, text(root, "title"), root.path("dataset").asString(null), root.path("setup").asString(null),
                List.copyOf(tables), local, List.copyOf(tasks));
    }

    private static String text(JsonNode n, String field) {
        JsonNode v = n.path(field);
        if (!v.isString() || v.asString().isBlank()) {
            throw new IllegalArgumentException("missing " + field);
        }
        return v.asString();
    }

    public List<TaskSet> sets() {
        return sets;
    }

    public Task find(String setId, String taskId) {
        for (TaskSet s : sets) {
            if (s.id.equals(setId)) {
                for (Task t : s.tasks) {
                    if (t.id.equals(taskId)) {
                        return t;
                    }
                }
            }
        }
        return null;
    }

    public TaskSet set(String setId) {
        return sets.stream().filter(s -> s.id.equals(setId)).findFirst().orElse(null);
    }

    /** The list for the UI: everything except the solution SQL. */
    public List<Map<String, Object>> publicList() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (TaskSet s : sets) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", s.id);
            m.put("title", s.title);
            m.put("dataset", s.dataset);
            m.put("setup", s.setup);
            m.put("tables", s.tables);
            m.put("local", s.local);
            List<Map<String, Object>> ts = new ArrayList<>();
            for (Task t : s.tasks) {
                Map<String, Object> x = new LinkedHashMap<>();
                x.put("id", t.id);
                x.put("title", t.title);
                x.put("topic", t.topic);
                x.put("kind", t.kind);
                x.put("text", t.text);
                if (t.hint != null) {
                    x.put("hint", t.hint);
                }
                x.put("showSolution", t.showSolution);
                Map<String, Object> check = new LinkedHashMap<>();
                if (t.isDml()) {
                    check.put("table", t.table);
                } else {
                    check.put("ordered", t.ordered);
                    check.put("columnNames", t.columnNames);
                }
                x.put("check", check);
                ts.add(x);
            }
            m.put("tasks", ts);
            out.add(m);
        }
        return out;
    }
}
