package io.github.peilicode.sqlbuehne.step;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class SqlScannerTest {

    private static String text(String sql, SqlScanner.Range r) {
        return r == null ? null : r.text(sql);
    }

    @Test
    void findsTopLevelClauses() {
        String sql = "SELECT s.name, s.note\nFROM schueler s\nWHERE s.note <= 3\nORDER BY s.name;";
        var c = SqlScanner.clauses(sql);
        assertEquals("SELECT s.name, s.note", text(sql, c.select()));
        assertEquals("s.name, s.note", text(sql, c.selectList()));
        assertEquals("FROM schueler s", text(sql, c.fromItems().get(0).range()));
        assertEquals("WHERE s.note <= 3", text(sql, c.where()));
        assertEquals("s.note <= 3", text(sql, c.whereCond()));
        assertEquals("ORDER BY s.name", text(sql, c.orderBy()));
        assertNull(c.distinct());
    }

    @Test
    void ignoresKeywordsInStringsCommentsAndParentheses() {
        String sql = "SELECT 'FROM x' AS a, (SELECT MAX(id) FROM klasse) m -- WHERE\nFROM schueler /* GROUP BY */ WHERE name = 'ORDER BY'";
        var c = SqlScanner.clauses(sql);
        assertEquals("FROM schueler /* GROUP BY */", text(sql, c.from()));
        assertEquals("WHERE name = 'ORDER BY'", text(sql, c.where()));
        assertNull(c.orderBy());
        assertNull(c.groupBy());
    }

    @Test
    void splitsJoinsLikeTheDemoRanges() {
        String sql = "SELECT * FROM schueler s LEFT OUTER JOIN klasse k ON s.klasse_id = k.id, fach f";
        var items = SqlScanner.clauses(sql).fromItems();
        assertEquals(3, items.size());
        assertEquals("FROM schueler s", text(sql, items.get(0).range()));
        assertEquals("LEFT OUTER JOIN klasse k ON s.klasse_id = k.id", text(sql, items.get(1).range()));
        assertEquals("klasse k", text(sql, items.get(1).tableRef()));
        assertEquals("s.klasse_id = k.id", text(sql, items.get(1).condition()));
        assertEquals(", fach f", text(sql, items.get(2).range()));
    }

    @Test
    void distinctGroupHavingFetch() {
        String sql = "SELECT DISTINCT klasse_id, COUNT(*) FROM schueler GROUP BY klasse_id HAVING COUNT(*) >= 2 "
                + "ORDER BY 1 FETCH FIRST 3 ROWS ONLY";
        var c = SqlScanner.clauses(sql);
        assertEquals("DISTINCT", text(sql, c.distinct()));
        assertEquals("klasse_id", text(sql, c.groupByList()));
        assertEquals("COUNT(*) >= 2", text(sql, c.havingCond()));
        assertEquals("FETCH FIRST 3 ROWS ONLY", text(sql, c.fetch()));
        assertEquals(List.of("COUNT(*)", "COUNT(*)"), SqlScanner.functionCalls(sql, new SqlScanner.Range(0, sql.length()),
                Set.of("COUNT")).stream().map(r -> r.text(sql)).toList());
    }

    @Test
    void splitAndKeepsBetween() {
        String sql = "x BETWEEN 1 AND 3 AND (a = 1 OR b = 2) AND k.id(+) = s.k";
        var parts = SqlScanner.splitAnd(sql, new SqlScanner.Range(0, sql.length())).stream().map(r -> r.text(sql)).toList();
        assertEquals(List.of("x BETWEEN 1 AND 3", "(a = 1 OR b = 2)", "k.id(+) = s.k"), parts);
    }

    @Test
    void gateAllowsOneSelectOnly() {
        assertNull(SelectStepper.gate("select * from dual;"));
        assertNull(SelectStepper.gate("WITH x AS (SELECT 1 FROM dual) SELECT * FROM x"));
        assertEquals("api.onlySelect", SelectStepper.gate("DELETE FROM schueler"));
        assertEquals("api.onlySelect", SelectStepper.gate("BEGIN NULL; END;"));
        assertEquals("api.oneStatement", SelectStepper.gate("SELECT 1 FROM dual; DROP TABLE x"));
        assertNull(SelectStepper.gate("SELECT ';' FROM dual"));
        assertEquals("api.empty", SelectStepper.gate("  -- nur Kommentar\n"));
    }

    @Test
    void errorTokenAt() {
        String sql = "SELECT s.name, COUNT(*)\nFROM schueler s\nGROUP BY s.klasse_id";
        assertEquals("s.name", OracleErrors.tokenAt(sql, 7).text(sql));
        assertEquals("ORA-00979: x", OracleErrors.cleanMessage("ORA-00979: x\nHelp: https://docs.oracle.com/error-help/db/ora-00979/"));
    }
}
