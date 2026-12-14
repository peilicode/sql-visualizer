package io.github.peilicode.sqlbuehne.step;

import static org.junit.jupiter.api.Assertions.assertTrue;

import io.github.peilicode.sqlbuehne.OracleDb;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Runs every DML and DDL demo file through the backend on a real Oracle Free, in a throwaway user that
 * is dropped afterwards, and compares the facts with the demo JSON. DDL files run in file order, because
 * they build on each other (fach, then pruefung, then its CHECK, …).
 */
@Tag("oracle")
class DmlDdlCompareIT {

    private static final ObjectMapper JSON = JsonMapper.builder().build();
    private static final Set<String> DML = Set.of("INSERT", "UPDATE", "DELETE");

    @Test
    void demoFilesMatchOracle() throws Exception {
        Path demo = Path.of(System.getProperty("sqlbuehne.repoRoot", "..")).resolve("frontend/demo");
        List<String> problems = new ArrayList<>();
        int checked = 0;
        String[] user = OracleDb.createUser();
        try (Connection c = OracleDb.connectAs(user[0], user[1]); var files = Files.walk(demo)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".json") && p.getParent().getFileName().toString().matches("schule|esl"))
                    .sorted().toList()) {
                JsonNode expected = JSON.readTree(f.toFile());
                String kind = expected.path("statement").path("kind").asString();
                if (!DML.contains(kind) && !"DDL".equals(kind)) {
                    continue;
                }
                String sql = expected.path("statement").path("sql").asString();
                Map<String, Object> doc = "DDL".equals(kind)
                        ? DdlStepper.run(c, user[0], sql, 500, 10)
                        : DmlStepper.run(c, user[0], sql, 500, 10, false, 0).doc();
                io.github.peilicode.sqlbuehne.Dump.write("dmlddl-" + f.getFileName(), doc);
                JsonNode actual = JSON.valueToTree(doc);
                List<String> diffs = new ArrayList<>();
                compare(expected, actual, diffs);
                checked++;
                for (String d : diffs) {
                    problems.add(demo.relativize(f) + ": " + d);
                }
            }
        } finally {
            OracleDb.dropUser(user[0]);
        }
        problems.forEach(System.out::println);
        System.out.println(checked + " DML/DDL demo files checked, " + problems.size() + " differences");
        assertTrue(problems.isEmpty(), problems.size() + " differences, see output");
    }

    private static void compare(JsonNode exp, JsonNode act, List<String> diffs) {
        if (!exp.path("error").isNull()) {
            eq(diffs, "error.code", exp.path("error").path("code"), act.path("error").path("code"));
            eq(diffs, "error.sqlRange", exp.path("error").path("sqlRange"), act.path("error").path("sqlRange"));
            eq(diffs, "error.friendly.key", exp.path("error").path("friendly").path("key"), act.path("error").path("friendly").path("key"));
            eq(diffs, "error.friendly.params", exp.path("error").path("friendly").path("params"),
                    act.path("error").path("friendly").path("params"));
        }
        if (!act.path("notices").isMissingNode()) {
            diffs.add("notices: " + act.path("notices"));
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
            for (String field : new String[]{"rowId", "status", "cells", "entities", "note", "changes", "violation"}) {
                eq(diffs, at + field, pluck(e.path("rows"), field), pluck(a.path("rows"), field));
            }
            eq(diffs, at + "detail", e.path("detail"), a.path("detail"));
        }
        eq(diffs, "result.rows", exp.path("result").path("rows"), act.path("result").path("rows"));
        eq(diffs, "dml", exp.path("dml"), act.path("dml"));
        if ("DDL".equals(exp.path("statement").path("kind").asString())) {
            String target = exp.path("statement").path("sources").path(0).path("table").asString();
            JsonNode te = table(exp, target);
            JsonNode ta = table(act, target);
            if (te == null || !te.equals(ta)) {
                diffs.add("schema " + target + "\n      expected " + te + "\n      actual   " + ta);
            }
        } else {
            for (String id : List.of("isNew")) {
                exp.path("entities").properties().forEach(en -> {
                    if (en.getValue().has(id)) {
                        eq(diffs, "entity " + en.getKey(), en.getValue(), act.path("entities").path(en.getKey()));
                    }
                });
            }
        }
    }

    /** A table of the schema without owner and row count (those differ between demo and test user). */
    private static JsonNode table(JsonNode doc, String name) {
        for (JsonNode t : doc.path("schema").path("tables")) {
            if (name.equals(t.path("name").asString())) {
                ObjectNode copy = (ObjectNode) t.deepCopy();
                copy.remove("owner");
                copy.remove("rowCount");
                List<JsonNode> fks = new ArrayList<>();
                copy.path("foreignKeys").forEach(fks::add);
                fks.sort((x, y) -> x.path("name").asString().compareTo(y.path("name").asString()));
                copy.set("foreignKeys", JSON.valueToTree(fks));
                return copy;
            }
        }
        return null;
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
