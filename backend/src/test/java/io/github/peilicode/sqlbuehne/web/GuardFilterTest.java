package io.github.peilicode.sqlbuehne.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class GuardFilterTest {

    private final SessionToken token = new SessionToken();
    private final GuardFilter filter = new GuardFilter(token);

    private MockHttpServletResponse call(String method, String uri, String host, String origin, String tok, String site)
            throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest(method, uri);
        req.setLocalPort(8421);
        if (host != null) {
            req.addHeader("Host", host);
        }
        if (origin != null) {
            req.addHeader("Origin", origin);
        }
        if (tok != null) {
            req.addHeader(SessionToken.HEADER, tok);
        }
        if (site != null) {
            req.addHeader("Sec-Fetch-Site", site);
        }
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain());
        return res;
    }

    @Test
    void apiNeedsTokenAndOwnOrigin() throws Exception {
        String ok = "http://127.0.0.1:8421";
        assertEquals(200, call("POST", "/api/run", "127.0.0.1:8421", ok, token.value(), "same-origin").getStatus());
        assertEquals(403, call("POST", "/api/run", "127.0.0.1:8421", ok, "wrong", null).getStatus());
        assertEquals(403, call("POST", "/api/run", "127.0.0.1:8421", ok, null, null).getStatus());
        assertEquals(403, call("POST", "/api/run", "127.0.0.1:8421", null, token.value(), null).getStatus());
        assertEquals(403, call("POST", "/api/run", "127.0.0.1:8421", "http://evil.example", token.value(), null).getStatus());
        assertEquals(403, call("POST", "/api/run", "127.0.0.1:8421", ok, token.value(), "cross-site").getStatus());
        assertEquals(200, call("GET", "/api/status", "localhost:8421", null, token.value(), null).getStatus());
    }

    @Test
    void foreignHostIsRejectedEvenForStaticFiles() throws Exception {
        assertEquals(HttpServletResponse.SC_FORBIDDEN, call("GET", "/index.html", "evil.example:8421", null, null, null).getStatus());
        assertEquals(200, call("GET", "/index.html", "127.0.0.1:8421", null, null, null).getStatus());
    }

    @Test
    void noCorsHeaders() throws Exception {
        MockHttpServletResponse res = call("GET", "/api/status", "127.0.0.1:8421", "http://127.0.0.1:8421", token.value(), null);
        assertNull(res.getHeader("Access-Control-Allow-Origin"));
        assertEquals("no-store", res.getHeader("Cache-Control"));
    }

    @Test
    void tokenIsRandomAndComparedSafely() {
        assertFalse(new SessionToken().value().equals(token.value()));
        assertTrue(token.value().length() >= 40);
        assertFalse(token.matches(null));
        assertFalse(token.matches(token.value() + "x"));
    }
}
