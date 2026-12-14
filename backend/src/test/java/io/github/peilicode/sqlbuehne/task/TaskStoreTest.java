package io.github.peilicode.sqlbuehne.task;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class TaskStoreTest {

    @Test
    void loadsTheRepoSetsWithoutSolutionsInThePublicList() {
        TaskStore store = new TaskStore(List.of(Path.of("../tasks")));
        assertEquals(List.of("esl", "schule"), store.sets().stream().map(TaskStore.TaskSet::id).sorted().toList());
        assertNotNull(store.find("schule", "s12"));
        assertTrue(store.find("schule", "s12").isDml());
        assertFalse(store.publicList().toString().contains("solution"));
        assertFalse(store.publicList().toString().contains("SELECT name, note FROM"));
    }

    @Test
    void skipsSetsWithUnsafeOrBrokenSolutions(@TempDir Path dir) throws Exception {
        Files.writeString(dir.resolve("a.json"), set("a", "INSERT", "DROP TABLE schueler", "{\"table\":\"SCHUELER\"}"));
        Files.writeString(dir.resolve("b.json"), set("b", "SELECT", "SELECT 1 FROM dual; DELETE FROM x", "{}"));
        Files.writeString(dir.resolve("c.json"), set("c", "UPDATE", "UPDATE x SET y = 1", "{}"));
        Files.writeString(dir.resolve("d.json"), set("d", "SELECT", "SELECT 1 FROM dual", "{}"));
        Files.writeString(dir.resolve("e.json"), "{ broken");
        Files.writeString(dir.resolve("f.json"), set("f", "SELECT", "SELECT 1 FROM dual", "{}").replace("\"tasks\"", "\"tables\":[\"x; drop\"],\"tasks\""));
        TaskStore store = new TaskStore(List.of(Path.of("does-not-exist"), dir));
        assertEquals(List.of("d"), store.sets().stream().map(TaskStore.TaskSet::id).toList());
        assertTrue(store.sets().get(0).local());
        assertEquals(1, ((List<?>) ((Map<?, ?>) store.publicList().get(0)).get("tasks")).size());
    }

    @Test
    void theExampleInTheTeacherDocsLoads(@TempDir Path dir) throws Exception {
        String doc = Files.readString(Path.of("../docs/aufgaben.md"));
        int start = doc.indexOf("```json\n") + 8;
        Files.writeString(dir.resolve("x.json"), doc.substring(start, doc.indexOf("```", start)));
        TaskStore store = new TaskStore(List.of(Path.of("../tasks"), dir));
        assertNotNull(store.find("meine-3ahif", "w02"));
        assertEquals("KLASSE", store.find("meine-3ahif", "w02").table());
    }

    private static String set(String id, String kind, String solution, String check) {
        return """
                {"formatVersion":"1.0","id":"%s","title":"T","dataset":"schule","tasks":[
                 {"id":"t1","title":"T","kind":"%s","text":"x","solution":"%s","check":%s}]}
                """.formatted(id, kind, solution, check);
    }
}
