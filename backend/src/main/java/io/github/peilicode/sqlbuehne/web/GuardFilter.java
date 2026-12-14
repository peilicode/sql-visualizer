package io.github.peilicode.sqlbuehne.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Safety checks for every request:
 * <ul>
 *   <li>Host must be 127.0.0.1 or localhost on our port (blocks DNS rebinding).</li>
 *   <li>/api: the session token header must match; an Origin header, if sent, must be our own origin;
 *       POST requires the Origin header; Sec-Fetch-Site, if sent, must be same-origin.</li>
 * </ul>
 * No CORS headers are ever sent (Spring sends none unless configured).
 */
@Component
@Order(1)
public class GuardFilter extends OncePerRequestFilter {

    private final SessionToken token;

    public GuardFilter(SessionToken token) {
        this.token = token;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        int port = req.getLocalPort();
        Set<String> hosts = Set.of("127.0.0.1:" + port, "localhost:" + port);
        String host = req.getHeader("Host");
        if (host == null || !hosts.contains(host.toLowerCase())) {
            res.sendError(HttpServletResponse.SC_FORBIDDEN);
            return;
        }
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("X-Frame-Options", "DENY");
        if (req.getRequestURI().startsWith("/api/")) {
            res.setHeader("Cache-Control", "no-store");
            String origin = req.getHeader("Origin");
            boolean originOk = origin == null ? !"POST".equals(req.getMethod())
                    : Set.of("http://127.0.0.1:" + port, "http://localhost:" + port).contains(origin);
            String site = req.getHeader("Sec-Fetch-Site");
            boolean siteOk = site == null || "same-origin".equals(site);
            if (!originOk || !siteOk || !token.matches(req.getHeader(SessionToken.HEADER))) {
                res.sendError(HttpServletResponse.SC_FORBIDDEN);
                return;
            }
        }
        chain.doFilter(req, res);
    }
}
