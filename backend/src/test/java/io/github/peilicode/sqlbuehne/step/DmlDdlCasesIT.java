package io.github.peilicode.sqlbuehne.step;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.github.peilicode.sqlbuehne.OracleDb;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** DML/DDL cases the demo files do not cover, on a throwaway Oracle user. */
@Tag("oracle")
class DmlDdlCasesIT {

    private static String[] user;
    private static Connection c;

    @BeforeAll
    static void setUp() throws Exception {
        user = OracleDb.createUser();
        c = OracleDb.connectAs(user[0], user[1]);
    }

    @AfterAll
    static void tearDown() throws Exception {
        if (c != null) {
            c.close();
        }
        OracleDb.dropUser(user[0]);
    }

    private static int dumped;

    private static JsonNode dml(String sql) throws Exception {
        Map<String, Object> doc = DmlStepper.run(c, user[0], sql, 500, 10, false, 0).doc();
        io.github.peilicode.sqlbuehne.Dump.write("case-" + (++dumped), doc);
        return JsonMapper.builder().build().valueToTree(doc);
    }

    private static JsonNode ddl(String sql) throws Exception {
        Map<String, Object> doc = DdlStepper.run(c, user[0], sql, 500, 10);
        io.github.peilicode.sqlbuehne.Dump.write("case-" + (++dumped), doc);
        return JsonMapper.builder().build().valueToTree(doc);
    }

    private static long count(String sql) throws Exception {
        try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
            rs.next();
            return rs.getLong(1);
        }
    }

    private static List<String> clauses(JsonNode doc) {
        return doc.path("steps").valueStream().map(s -> s.path("clause").asString()).toList();
    }

    @Test
    void dryRunLeavesTheTableUnchanged() throws Exception {
        JsonNode d = dml("DELETE FROM schueler");
        assertEquals(List.of("FROM", "DELETE", "ROLLBACK"), clauses(d));
        assertEquals(8, d.path("dml").path("rowsAffected").asInt());
        assertEquals(8, count("SELECT COUNT(*) FROM schueler"));
    }

    @Test
    void insertSelectCreatesNewFigures() throws Exception {
        JsonNode d = dml("INSERT INTO klasse (id, klasse)\nSELECT id + 10, klasse || 'X' FROM klasse WHERE id <= 2");
        assertEquals(List.of("FROM", "INSERT", "ROLLBACK"), clauses(d));
        JsonNode action = d.path("steps").get(1).path("rows");
        long inserted = action.valueStream().filter(r -> "inserted".equals(r.path("status").asString())).count();
        assertEquals(2, inserted);
        assertTrue(d.path("entities").path("KLASSE#new1").path("isNew").asBoolean());
        assertEquals(4, count("SELECT COUNT(*) FROM klasse"));
    }

    @Test
    void insertWithoutColumnListAndAlias() throws Exception {
        JsonNode d = dml("insert into SCHUELER s values (9, 'Jana', null, 3)");
        assertEquals(1, d.path("dml").path("rowsAffected").asInt());
        assertTrue(d.path("notices").isMissingNode(), d.path("notices").toString());
    }

    @Test
    void updateWithAliasAndSubquery() throws Exception {
        JsonNode d = dml("UPDATE schueler s SET s.note = 1 WHERE s.klasse_id = (SELECT k.id FROM klasse k WHERE k.klasse = '3AHIF')");
        assertEquals(List.of("FROM", "WHERE", "UPDATE", "ROLLBACK"), clauses(d));
        assertTrue(d.path("notices").isMissingNode(), d.path("notices").toString());
        assertEquals("NOTE", d.path("steps").get(2).path("rows").valueStream()
                .filter(r -> r.has("changes")).findFirst().orElseThrow().path("changes").get(0).path("column").asString());
    }

    @Test
    void mergeIsResultOnly() throws Exception {
        JsonNode d = dml("MERGE INTO klasse k USING (SELECT 9 AS id, '5AHIF' AS klasse FROM dual) n ON (k.id = n.id)\n"
                + "WHEN NOT MATCHED THEN INSERT (id, klasse) VALUES (n.id, n.klasse)");
        assertEquals(0, d.path("steps").size());
        assertEquals(1, d.path("dml").path("rowsAffected").asInt());
        assertEquals("notice.unsupported.merge", d.path("notices").get(0).path("key").asString());
        assertEquals(4, count("SELECT COUNT(*) FROM klasse"));
    }

    @Test
    void syntaxErrorHasAPosition() throws Exception {
        JsonNode d = dml("UPDATE schueler SET nnote = 1");
        assertEquals("ORA-00904", d.path("error").path("code").asString());
        assertFalse(d.path("error").path("sqlRange").isNull());
    }

    @Test
    void commitOnlyWithTheConfirmedRowCount() throws Exception {
        assertThrows(DmlStepper.CommitChanged.class,
                () -> DmlStepper.run(c, user[0], "UPDATE klasse SET klasse = klasse WHERE id = 1", 500, 10, true, 2));
        DmlStepper.Outcome o = DmlStepper.run(c, user[0], "INSERT INTO klasse (id, klasse) VALUES (20, '9ZZZ')", 500, 10, true, 1);
        io.github.peilicode.sqlbuehne.Dump.write("case-commit", o.doc());
        JsonNode d = JsonMapper.builder().build().valueToTree(o.doc());
        assertEquals(List.of("FROM", "INSERT", "COMMIT"), clauses(d));
        assertTrue(d.path("dml").path("committed").asBoolean());
        assertEquals(1, count("SELECT COUNT(*) FROM klasse WHERE id = 20"));
        try (Statement st = c.createStatement()) {
            st.execute("DELETE FROM klasse WHERE id = 20");
        }
        c.commit();
    }

    @Test
    void bigTableShowsAffectedRowsAndASample() throws Exception {
        try (Statement st = c.createStatement()) {
            st.execute("CREATE TABLE gross (id NUMBER PRIMARY KEY, wert NUMBER)");
            st.execute("INSERT INTO gross SELECT level, MOD(level, 7) FROM dual CONNECT BY level <= 800");
            c.commit();
        }
        JsonNode d = dml("UPDATE gross SET wert = wert + 1 WHERE id IN (5, 700)");
        assertEquals(List.of("FROM", "WHERE", "UPDATE", "ROLLBACK"), clauses(d));
        assertEquals(15, d.path("steps").get(0).path("rows").size());
        assertEquals("notice.dml.sample", d.path("notices").get(0).path("key").asString());
        JsonNode ins = dml("INSERT INTO gross VALUES (801, 1)");
        assertEquals(1, ins.path("steps").get(1).path("rows").valueStream()
                .filter(r -> "inserted".equals(r.path("status").asString())).count());
        JsonNode all = dml("DELETE FROM gross");
        assertEquals(0, all.path("steps").size());
        assertEquals(800, all.path("dml").path("rowsAffected").asInt());
        ddl("DROP TABLE gross PURGE");
    }

    @Test
    void ddlAddColumnDropConstraintDropIndexDropTable() throws Exception {
        JsonNode a = ddl("CREATE TABLE raum (\n  id NUMBER(3) PRIMARY KEY,\n  name VARCHAR2(20) NOT NULL UNIQUE,\n"
                + "  klasse_id NUMBER(3) REFERENCES klasse (id),\n  CONSTRAINT ck_raum_id CHECK (id > 0)\n)");
        assertEquals(5, a.path("steps").size()); // table, PK, UK, FK, CHECK (system names)
        a.path("steps").forEach(s -> assertFalse(s.path("sqlRange").isNull(), s.toString()));
        assertEquals("step.ddl.foreignKey", a.path("steps").get(3).path("explanation").path("key").asString());
        assertTrue(a.path("schema").path("tables").valueStream().anyMatch(t -> "KLASSE".equals(t.path("name").asString())));

        JsonNode b = ddl("ALTER TABLE raum ADD (plaetze NUMBER(3) DEFAULT 30 NOT NULL, CONSTRAINT ck_plaetze CHECK (plaetze > 0))");
        assertEquals(List.of("step.ddl.addColumn", "step.ddl.check"),
                b.path("steps").valueStream().map(s -> s.path("explanation").path("key").asString()).toList());

        JsonNode x = ddl("CREATE INDEX ix_raum_plaetze ON raum (plaetze)");
        assertEquals(1, x.path("steps").size());
        JsonNode di = ddl("DROP INDEX ix_raum_plaetze");
        assertEquals("index", di.path("steps").get(0).path("detail").path("ddl").path("removes").get(0).path("kind").asString());

        JsonNode dc = ddl("ALTER TABLE raum DROP CONSTRAINT ck_plaetze");
        assertEquals("CK_PLAETZE", dc.path("steps").get(0).path("detail").path("ddl").path("removes").get(0).path("name").asString());

        JsonNode e = ddl("DROP TABLE klasse");
        assertEquals("ORA-02449", e.path("error").path("code").asString());
        assertEquals("error.dropParent", e.path("error").path("friendly").path("key").asString());

        JsonNode dt = ddl("DROP TABLE raum PURGE");
        assertNull(dt.path("error").isNull() ? null : dt.path("error"));
        assertEquals("table", dt.path("steps").get(0).path("detail").path("ddl").path("removes").get(0).path("kind").asString());
        assertEquals(0, count("SELECT COUNT(*) FROM user_tables WHERE table_name = 'RAUM'"));
    }

    @Test
    void confirmFactsForDropTable() throws Exception {
        DdlStepper.Plan p = DdlStepper.analyse("DROP TABLE klasse CASCADE CONSTRAINTS", user[0]);
        Map<String, Object> f = DdlStepper.confirmFacts(c, p, 10);
        assertEquals(4L, f.get("rows"));
        assertEquals(List.of("SCHUELER"), f.get("children"));
        assertEquals(true, f.get("cascade"));
        assertNotNull(f.get("schema"));
    }

    @Test
    void refusedDdl() {
        assertThrows(DdlStepper.Refused.class, () -> DdlStepper.analyse("CREATE VIEW v AS SELECT 1 x FROM dual", "X"));
        assertThrows(DdlStepper.Refused.class, () -> DdlStepper.analyse("ALTER TABLE t MODIFY (a NUMBER)", "X"));
        assertThrows(DdlStepper.Refused.class, () -> DdlStepper.analyse("DROP USER x", "X"));
    }

    @Test
    void selectRightAfterCreateTableWaitsForOracle() throws Exception {
        ddl("CREATE TABLE fresh_t (id NUMBER PRIMARY KEY)");
        Map<String, Object> doc = SelectStepper.run(c, user[0], "SELECT * FROM fresh_t", 500, 10);
        assertNull(doc.get("error"), String.valueOf(doc.get("error")));
        ddl("DROP TABLE fresh_t");
    }
}
