package io.github.peilicode.sqlbuehne.task;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.github.peilicode.sqlbuehne.OracleDb;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

/** The task checker on a throwaway Oracle user with both sample schemas. */
@Tag("oracle")
class TaskCheckerIT {

    private static String[] user;
    private static Connection c;
    private static TaskStore store;

    @BeforeAll
    static void setUp() throws Exception {
        user = OracleDb.createUser();
        c = OracleDb.connectAs(user[0], user[1]);
        store = new TaskStore(List.of(Path.of("../tasks")));
    }

    @AfterAll
    static void tearDown() throws Exception {
        if (c != null) {
            c.close();
        }
        OracleDb.dropUser(user[0]);
    }

    private static Map<String, Object> check(String set, String task, String sql) throws Exception {
        TaskStore.Task t = store.find(set, task);
        return TaskChecker.check(c, user[0], t, store.set(set).dataset(), sql, 500, 10);
    }

    @SuppressWarnings("unchecked")
    private static List<String> keys(Map<String, Object> r) {
        return ((List<Map<String, Object>>) r.get("messages")).stream().map(m -> (String) m.get("key")).toList();
    }

    @Test
    void everySolutionIsCorrectAndChangesNothing() throws Exception {
        long before = count("SELECT COUNT(*) FROM schueler") + count("SELECT COUNT(*) FROM fehlermeldung");
        List<String> wrong = new ArrayList<>();
        for (TaskStore.TaskSet s : store.sets()) {
            for (TaskStore.Task t : s.tasks()) {
                Map<String, Object> r = check(s.id(), t.id(), t.solution());
                if (!Boolean.TRUE.equals(r.get("correct"))) {
                    wrong.add(s.id() + "/" + t.id() + " " + keys(r));
                }
            }
        }
        assertEquals(List.of(), wrong);
        assertEquals(before, count("SELECT COUNT(*) FROM schueler") + count("SELECT COUNT(*) FROM fehlermeldung"));
    }

    @Test
    void selectDiagnoses() throws Exception {
        assertEquals(List.of("task.columnCount"), keys(check("schule", "s04", "SELECT name FROM schueler ORDER BY note, name")));
        Map<String, Object> r = check("schule", "s04", "SELECT name, note FROM schueler WHERE note < 5 ORDER BY note, name");
        assertFalse((Boolean) r.get("correct"));
        assertTrue(keys(r).contains("task.missing"), keys(r).toString());
        assertTrue(r.containsKey("examples"));
        assertEquals(List.of("task.order"), keys(check("schule", "s04", "SELECT name, note FROM schueler ORDER BY name")));
        assertEquals(List.of("task.needSelect"), keys(check("schule", "s04", "DELETE FROM schueler")));
        assertEquals(List.of("task.oraError"), keys(check("schule", "s04", "SELECT nme FROM schueler")));
    }

    @Test
    void dmlDiagnoses() throws Exception {
        assertEquals(List.of("task.needDml"), keys(check("schule", "s12", "SELECT * FROM schueler")));
        assertEquals(List.of("task.dml.unchanged"), keys(check("schule", "s12", "UPDATE schueler SET note = note WHERE name = 'Ivo'")));
        Map<String, Object> r = check("schule", "s12", "UPDATE schueler SET note = 2");
        assertFalse((Boolean) r.get("correct"));
        assertTrue(keys(r).contains("task.dml.extra"), keys(r).toString());
        assertEquals(8, count("SELECT COUNT(*) FROM schueler WHERE note <> 2 OR note IS NULL") + count("SELECT COUNT(*) FROM schueler WHERE note = 2"));
    }

    @Test
    void ddlIsNeverRun() throws Exception {
        assertEquals(List.of("task.needSelect"), keys(check("schule", "s04", "CREATE TABLE x_task (id NUMBER)")));
        assertEquals(0, count("SELECT COUNT(*) FROM user_tables WHERE table_name = 'X_TASK'"));
    }

    private static long count(String sql) throws Exception {
        try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
            rs.next();
            return rs.getLong(1);
        }
    }
}
