package io.github.peilicode.sqlbuehne.step;

import java.util.Map;

/** The statement runs, but the stage cannot animate it yet: only the result is shown, with this note. */
public class Unsupported extends RuntimeException {

    private final transient Map<String, Object> message;

    public Unsupported(String noteKey, Object... params) {
        super(noteKey, null, false, false);
        this.message = Msg.of(noteKey, params);
    }

    /** Locale message for the notice. */
    public Map<String, Object> message() {
        return message;
    }
}
