package io.github.peilicode.sqlbuehne;

import io.github.peilicode.sqlbuehne.web.SessionToken;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.server.context.WebServerInitializedEvent;
import org.springframework.context.event.EventListener;

/** SQL-Bühne backend: serves the frontend on 127.0.0.1 and turns SELECT statements into step JSON. */
@SpringBootApplication
@EnableConfigurationProperties(AppProperties.class)
public class SqlBuehneApplication {

    private final SessionToken token;

    public SqlBuehneApplication(SessionToken token) {
        this.token = token;
    }

    public static void main(String[] args) {
        SpringApplication.run(SqlBuehneApplication.class, args);
    }

    /** Prints the one link that works for this start (the token is in the fragment, never sent to the server). */
    @EventListener
    public void onStarted(WebServerInitializedEvent event) {
        String url = "http://127.0.0.1:" + event.getWebServer().getPort() + "/#token=" + token.value();
        System.out.println();
        System.out.println("  SQL-Bühne läuft. Im Browser öffnen:");
        System.out.println("  " + url);
        System.out.println("  (Beenden mit Strg+C)");
        System.out.println();
        token.announce(url);
    }
}
