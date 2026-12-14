package io.github.peilicode.sqlbuehne.step;

import java.util.LinkedHashMap;
import java.util.Map;

/** Small builders for the step JSON (locale messages and ranges). */
final class Msg {

    private Msg() {
    }

    /** Message with key and alternating parameter names/values. */
    static Map<String, Object> of(String key, Object... params) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("key", key);
        if (params.length > 0) {
            Map<String, Object> p = new LinkedHashMap<>();
            for (int i = 0; i < params.length; i += 2) {
                p.put((String) params[i], params[i + 1]);
            }
            m.put("params", p);
        }
        return m;
    }

    static Map<String, Object> range(SqlScanner.Range r) {
        if (r == null) {
            return null;
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("start", r.start());
        m.put("end", r.end());
        return m;
    }
}
