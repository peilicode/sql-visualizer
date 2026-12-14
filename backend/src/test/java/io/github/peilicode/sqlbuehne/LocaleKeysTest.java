package io.github.peilicode.sqlbuehne;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/** Every locale key the backend can send must exist in frontend/js/i18n/de-AT.js. */
class LocaleKeysTest {

    @Test
    void backendKeysExistInLocale() throws Exception {
        Path root = Path.of(System.getProperty("sqlbuehne.repoRoot", "..")).toAbsolutePath().normalize();
        String locale = Files.readString(root.resolve("frontend/js/i18n/de-AT.js"));
        Set<String> defined = new TreeSet<>();
        Matcher m = Pattern.compile("^\\s*\"([a-z][A-Za-z0-9.]+)\":", Pattern.MULTILINE).matcher(locale);
        while (m.find()) {
            defined.add(m.group(1));
        }
        Pattern used = Pattern.compile("\"((?:api|notice|error|step|hint|note|task)\\.[A-Za-z0-9.]+)\"");
        Set<String> missing = new TreeSet<>();
        List<Path> sources;
        try (Stream<Path> s = Files.walk(Path.of("src/main/java"))) {
            sources = s.filter(p -> p.toString().endsWith(".java")).toList();
        }
        for (Path p : sources) {
            Matcher u = used.matcher(Files.readString(p));
            while (u.find()) {
                String key = u.group(1);
                if (key.endsWith(".")) {
                    continue; // prefix used to build a key, e.g. "step.join." + type
                }
                if (!defined.contains(key)) {
                    missing.add(key);
                }
            }
        }
        for (String type : List.of("inner", "left", "right", "full", "cross")) {
            if (!defined.contains("step.join." + type)) {
                missing.add("step.join." + type);
            }
        }
        assertEquals(Set.of(), missing);
    }
}
