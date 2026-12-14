package io.github.peilicode.sqlbuehne;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import tools.jackson.databind.json.JsonMapper;

/** Writes step documents produced in tests to build/step-docs, so tools/validate_json.py can check them. */
public final class Dump {

    private Dump() {
    }

    public static void write(String name, Map<String, Object> doc) throws Exception {
        String dir = System.getProperty("sqlbuehne.dumpDir");
        if (dir == null || dir.isBlank() || !doc.containsKey("steps")) {
            return;
        }
        Path d = Path.of(dir);
        Files.createDirectories(d);
        Map<String, Object> copy = new java.util.LinkedHashMap<>(doc);
        copy.remove("confirm"); // API field, not part of the step format
        JsonMapper.builder().build().writeValue(d.resolve(name.replaceAll("[^A-Za-z0-9_.-]", "_") + ".json").toFile(), copy);
    }
}
