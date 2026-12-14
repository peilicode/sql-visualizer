package io.github.peilicode.sqlbuehne.web;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import org.springframework.stereotype.Component;

/** Random token for this start of the backend. Every /api call must send it in {@link #HEADER}. */
@Component
public class SessionToken {

    public static final String HEADER = "X-SQL-Buehne-Token";
    private final String value;

    public SessionToken() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        value = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public String value() {
        return value;
    }

    /** Constant-time comparison (no timing hints about the token). */
    public boolean matches(String candidate) {
        if (candidate == null) {
            return false;
        }
        return MessageDigest.isEqual(value.getBytes(StandardCharsets.US_ASCII), candidate.getBytes(StandardCharsets.US_ASCII));
    }

    /** The start scripts read the link from this file to open the browser; it is deleted on exit. */
    public void announce(String url) {
        String file = System.getProperty("sqlbuehne.urlFile");
        if (file == null || file.isBlank()) {
            return;
        }
        try {
            Path p = Path.of(file);
            Files.writeString(p, url);
            p.toFile().deleteOnExit();
        } catch (Exception e) {
            System.err.println("Could not write the start link file.");
        }
    }
}
