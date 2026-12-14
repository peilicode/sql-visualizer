package io.github.peilicode.sqlbuehne.task;

import static org.junit.jupiter.api.Assertions.assertEquals;

import io.github.peilicode.sqlbuehne.OracleDb;
import io.github.peilicode.sqlbuehne.step.DmlStepper;
import io.github.peilicode.sqlbuehne.step.SelectStepper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Records the solution animations of the practice tasks for demo mode ({@code tools/record_tasks.sh}):
 * runs every solution in tasks/*.json on a throwaway Oracle user and writes
 * frontend/demo/tasks/&lt;set&gt;/&lt;task&gt;.json plus frontend/demo/tasks/index.json (without solution SQL).
 * Not part of the normal test run (tag "record").
 */
@Tag("record")
class TaskRecorder {

    @Test
    void record() throws Exception {
        Path root = Path.of(System.getProperty("sqlbuehne.repoRoot", "..")).toAbsolutePath().normalize();
        Path out = root.resolve("frontend/demo/tasks");
        TaskStore store = new TaskStore(List.of(root.resolve("tasks")));
        JsonMapper json = JsonMapper.builder().enable(SerializationFeature.INDENT_OUTPUT).build();
        String[] user = OracleDb.createUser();
        List<String> problems = new ArrayList<>();
        List<Map<String, Object>> sets = new ArrayList<>();
        try (Connection c = OracleDb.connectAs(user[0], user[1])) {
            for (TaskStore.TaskSet s : store.sets()) {
                Path dir = out.resolve(s.id());
                Files.createDirectories(dir);
                try (var old = Files.list(dir)) {
                    for (Path p : old.filter(p -> p.toString().endsWith(".json")).toList()) {
                        Files.delete(p);
                    }
                }
                List<Map<String, Object>> tasks = new ArrayList<>();
                for (TaskStore.Task t : s.tasks()) {
                    Map<String, Object> doc = t.isDml()
                            ? DmlStepper.run(c, user[0], t.solution(), 500, 30, false, 0).doc()
                            : SelectStepper.run(c, user[0], t.solution(), 500, 30);
                    ObjectNode node = (ObjectNode) json.valueToTree(doc);
                    node.put("source", "demo");
                    node.put("dataset", s.dataset());
                    clearOwners(node);
                    String text = json.writeValueAsString(node);
                    if (text.contains(user[0])) {
                        problems.add(s.id() + "/" + t.id() + ": the test user name is in the document");
                    }
                    if (node.path("error").isObject() || node.has("notices") || node.path("steps").isEmpty()) {
                        problems.add(s.id() + "/" + t.id() + ": the solution does not animate cleanly");
                    }
                    Files.writeString(dir.resolve(t.id() + ".json"), text + "\n");
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", t.id());
                    m.put("title", t.title());
                    m.put("topic", t.topic());
                    m.put("kind", t.kind());
                    m.put("text", t.text());
                    if (t.hint() != null) {
                        m.put("hint", t.hint());
                    }
                    m.put("showSolution", t.showSolution());
                    Map<String, Object> check = new LinkedHashMap<>();
                    if (t.isDml()) {
                        check.put("table", t.table());
                    } else {
                        check.put("ordered", t.ordered());
                        check.put("columnNames", t.columnNames());
                    }
                    m.put("check", check);
                    m.put("file", "tasks/" + s.id() + "/" + t.id() + ".json");
                    tasks.add(m);
                }
                Map<String, Object> set = new LinkedHashMap<>();
                set.put("id", s.id());
                set.put("title", s.title());
                set.put("dataset", s.dataset());
                if (s.setup() != null) {
                    set.put("setup", s.setup());
                }
                if (!s.tables().isEmpty()) {
                    set.put("tables", s.tables());
                    List<Object> structure = new ArrayList<>();
                    for (String name : s.tables()) {
                        Map<String, Object> meta = io.github.peilicode.sqlbuehne.db.Catalog.table(c, user[0], name, 30);
                        if (meta == null) {
                            problems.add(s.id() + ": table " + name + " not found");
                            continue;
                        }
                        meta.put("owner", null);
                        structure.add(meta);
                    }
                    set.put("schema", Map.of("tables", structure));
                }
                set.put("tasks", tasks);
                sets.add(set);
            }
        } finally {
            OracleDb.dropUser(user[0]);
        }
        Map<String, Object> index = new LinkedHashMap<>();
        index.put("formatVersion", "1.0");
        index.put("sets", sets);
        Files.writeString(out.resolve("index.json"), json.writeValueAsString(index) + "\n");
        assertEquals(List.of(), problems);
    }

    /** The owner is the recording user; demo files have none. */
    private static void clearOwners(JsonNode n) {
        if (n instanceof ObjectNode o) {
            if (o.has("owner")) {
                o.putNull("owner");
            }
            o.properties().forEach(e -> clearOwners(e.getValue()));
        } else if (n.isArray()) {
            n.forEach(TaskRecorder::clearOwners);
        }
    }
}
