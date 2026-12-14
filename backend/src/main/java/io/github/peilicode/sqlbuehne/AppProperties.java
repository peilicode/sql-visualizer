package io.github.peilicode.sqlbuehne;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param frontendDir    folder with index.html (served as static files, same origin as the API)
 * @param maxRows        rows fetched per partial query; more rows set rowLimitHit
 * @param timeoutSeconds query timeout per partial query
 * @param taskDirs       folders with task sets (*.json); missing folders are skipped
 */
@ConfigurationProperties(prefix = "sqlbuehne")
public record AppProperties(String frontendDir, int maxRows, int timeoutSeconds, java.util.List<String> taskDirs) {
}
