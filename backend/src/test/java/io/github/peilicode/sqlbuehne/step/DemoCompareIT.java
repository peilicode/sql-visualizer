package io.github.peilicode.sqlbuehne.step;

import static org.junit.jupiter.api.Assertions.assertTrue;

import io.github.peilicode.sqlbuehne.OracleDb;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Runs every SELECT demo file through the backend on a real Oracle Free and compares the facts
 * (clauses, ranges, explanations, row ids, statuses, cells, result, error code and position).
 */
@Tag("oracle")
class DemoCompareIT {

    private static final ObjectMapper JSON = JsonMapper.builder().build();

    @Test
    void demoFilesMatchOracle() throws Exception {
        Path demo = Path.of(System.getProperty("sqlbuehne.repoRoot", "..")).resolve("frontend/demo");
        List<String> problems = new ArrayList<>();
        int checked = 0;
        try (Connection c = OracleDb.connect(); var files = Files.walk(demo)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".json") && p.getParent().getFileName().toString().matches("schule|esl"))
                    .sorted().toList()) {
                JsonNode expected = JSON.readTree(f.toFile());
                if (!"SELECT".equals(expected.path("statement").path("kind").asString())) {
                    continue;
                }
                String sql = expected.path("statement").path("sql").asString();
                Map<String, Object> doc = SelectStepper.run(c, OracleDb.schema(), sql, 500, 10);
                io.github.peilicode.sqlbuehne.Dump.write("select-" + f.getFileName(), doc);
                JsonNode actual = JSON.valueToTree(doc);
                List<String> diffs = new ArrayList<>();
                compare(expected, actual, diffs);
                checked++;
                for (String d : diffs) {
                    problems.add(demo.relativize(f) + ": " + d);
                }
            }
        }
        problems.forEach(System.out::println);
        System.out.println(checked + " SELECT demo files checked, " + problems.size() + " differences");
        assertTrue(problems.isEmpty(), problems.size() + " differences, see output");
    }

    private static void compare(JsonNode exp, JsonNode act, List<String> diffs) {
        if (!exp.path("error").isNull()) {
            eq(diffs, "error.code", exp.path("error").path("code"), act.path("error").path("code"));
            eq(diffs, "error.sqlRange", exp.path("error").path("sqlRange"), act.path("error").path("sqlRange"));
            eq(diffs, "error.friendly.key", exp.path("error").path("friendly").path("key"), act.path("error").path("friendly").path("key"));
            return;
        }
        if (!act.path("notices").isMissingNode()) {
            diffs.add("not animated: " + act.path("notices"));
            return;
        }
        JsonNode es = exp.path("steps");
        JsonNode as = act.path("steps");
        List<String> ec = new ArrayList<>();
        List<String> ac = new ArrayList<>();
        es.forEach(s -> ec.add(s.path("clause").asString()));
        as.forEach(s -> ac.add(s.path("clause").asString()));
        if (!ec.equals(ac)) {
            diffs.add("clauses " + ec + " vs " + ac);
            return;
        }
        for (int i = 0; i < es.size(); i++) {
            JsonNode e = es.get(i);
            JsonNode a = as.get(i);
            String at = "step " + (i + 1) + " " + ec.get(i) + ": ";
            eq(diffs, at + "sqlRange", e.path("sqlRange"), a.path("sqlRange"));
            eq(diffs, at + "explanation", e.path("explanation"), a.path("explanation"));
            eq(diffs, at + "labels", labels(e.path("columns")), labels(a.path("columns")));
            eq(diffs, at + "rowCount", e.path("rowCount"), a.path("rowCount"));
            for (String field : new String[]{"rowId", "status", "cells", "members", "mergedInto", "entities", "note"}) {
                eq(diffs, at + field, pluck(e.path("rows"), field), pluck(a.path("rows"), field));
            }
            JsonNode ej = e.path("detail").path("join");
            if (!ej.isMissingNode()) {
                eq(diffs, at + "join", ej, a.path("detail").path("join"));
            }
            JsonNode eg = e.path("detail").path("groupBy");
            if (!eg.isMissingNode()) {
                eq(diffs, at + "groupBy", eg, a.path("detail").path("groupBy"));
            }
            JsonNode ek = e.path("detail").path("sortKeys");
            if (!ek.isMissingNode()) {
                eq(diffs, at + "sortKeys", ek, a.path("detail").path("sortKeys"));
            }
        }
        eq(diffs, "result.rows", exp.path("result").path("rows"), act.path("result").path("rows"));
        eq(diffs, "result.labels", labels(exp.path("result").path("columns")), labels(act.path("result").path("columns")));
    }

    private static List<String> labels(JsonNode cols) {
        List<String> out = new ArrayList<>();
        cols.forEach(c -> out.add(c.path("label").asString()));
        return out;
    }

    private static List<String> pluck(JsonNode rows, String field) {
        List<String> out = new ArrayList<>();
        rows.forEach(r -> out.add(r.path(field).isMissingNode() ? "-" : r.path(field).toString()));
        return out;
    }

    private static void eq(List<String> diffs, String what, Object e, Object a) {
        if (!String.valueOf(e).equals(String.valueOf(a))) {
            diffs.add(what + "\n      expected " + e + "\n      actual   " + a);
        }
    }
}
