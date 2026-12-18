package org.foodbridge;

import jakarta.servlet.http.Cookie;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

import static org.junit.jupiter.api.Assertions.*;

class PersistentLoginIT extends ApiTestBase {
    private static final String ORIGIN = "http://localhost:5173";
    private record Auth(String token, String cookie, String setCookie) {}
    private record SessionResponse(int status, com.fasterxml.jackson.databind.JsonNode body,
                                   String cookie, String setCookie) {}

    private Auth loginWithCookie(String email) throws Exception {
        var response = mvc.perform(MockMvcRequestBuilders.post("/api/auth/login")
            .contentType(MediaType.APPLICATION_JSON)
            .content(Wire.JSON.writeValueAsBytes(body("email", email, "password", PASSWORD))))
            .andReturn().getResponse();
        var payload = Wire.check("post", "/api/auth/login", response);
        var cookie = Arrays.stream(response.getCookies())
            .filter(value -> value.getName().equals("foodbridge_refresh")).findFirst().orElseThrow();
        return new Auth(payload.path("accessToken").asText(), cookie.getValue(),
            response.getHeader("Set-Cookie"));
    }

    private SessionResponse sessionRequest(String path, String cookie, String origin) throws Exception {
        var request = MockMvcRequestBuilders.post("/api/auth/" + path).header("Origin", origin);
        if (cookie != null) request.cookie(new Cookie("foodbridge_refresh", cookie));
        var response = mvc.perform(request).andReturn().getResponse();
        if (response.getContentType() == null)
            return new SessionResponse(response.getStatus(), Wire.JSON.getNodeFactory().nullNode(), null,
                response.getHeader("Set-Cookie"));
        var refresh = Arrays.stream(response.getCookies())
            .filter(value -> value.getName().equals("foodbridge_refresh")).findFirst().orElse(null);
        return new SessionResponse(response.getStatus(), Wire.check("post", "/api/auth/" + path, response),
            refresh == null ? null : refresh.getValue(), response.getHeader("Set-Cookie"));
    }

    @Test
    void refreshCookieIsHashedRotatedAndReplayRevokesSession() throws Exception {
        Auth initial = loginWithCookie(REVIEWER);
        assertTrue(initial.setCookie().contains("HttpOnly"));
        assertTrue(initial.setCookie().contains("Path=/api/auth"));
        assertTrue(initial.setCookie().contains("SameSite=Lax"));
        assertTrue(initial.setCookie().contains("Max-Age=2592000"));
        assertFalse(initial.setCookie().contains("; Secure"));
        assertFalse(initial.setCookie().contains(initial.token()));

        String[] parts = initial.cookie().split("\\.", 2);
        byte[] secret = Base64.getUrlDecoder().decode(parts[1]);
        byte[] stored = db.queryForObject(
            "SELECT token_hash FROM persistent_login_session WHERE id=?", byte[].class, parts[0]);
        assertArrayEquals(MessageDigest.getInstance("SHA-256").digest(secret), stored);

        SessionResponse rotated = sessionRequest("refresh", initial.cookie(), ORIGIN);
        assertEquals(200, rotated.status());
        assertEquals("REVIEWER", rotated.body().at("/account/role").asText());
        assertNotEquals(initial.cookie(), rotated.cookie());
        clock.advance(6);
        assertEquals(401, sessionRequest("refresh", initial.cookie(), ORIGIN).status());
        get(401, "/api/me", initial.token());
        get(401, "/api/me", rotated.body().path("accessToken").asText());
    }

    @Test
    void logoutRequiresTrustedOriginAndImmediatelyInvalidatesAccessTokens() throws Exception {
        Auth session = loginWithCookie(REVIEWER);
        assertEquals(403, sessionRequest("logout", session.cookie(), "https://attacker.example").status());
        get(200, "/api/me", session.token());
        SessionResponse current = sessionRequest("refresh", session.cookie(), ORIGIN);
        assertEquals(200, current.status());

        var logout = mvc.perform(MockMvcRequestBuilders.post("/api/auth/logout")
            .header("Origin", ORIGIN).cookie(new Cookie("foodbridge_refresh", current.cookie())))
            .andReturn().getResponse();
        assertEquals(204, logout.getStatus());
        assertTrue(logout.getHeader("Set-Cookie").contains("Max-Age=0"));
        Wire.check("post", "/api/auth/logout", logout);
        get(401, "/api/me", session.token());
    }

    @Test
    void refreshPreservesDonorRecipientAndReviewerAuthorization() throws Exception {
        members();
        Auth donorSession = loginWithCookie(donorEmail);
        Auth recipientSession = loginWithCookie(recipientEmail);
        Auth reviewerSession = loginWithCookie(REVIEWER);

        SessionResponse donorRefresh = sessionRequest("refresh", donorSession.cookie(), ORIGIN);
        SessionResponse recipientRefresh = sessionRequest("refresh", recipientSession.cookie(), ORIGIN);
        SessionResponse reviewerRefresh = sessionRequest("refresh", reviewerSession.cookie(), ORIGIN);
        assertEquals("DONOR", donorRefresh.body().at("/account/role").asText());
        assertEquals("RECIPIENT", recipientRefresh.body().at("/account/role").asText());
        assertEquals("REVIEWER", reviewerRefresh.body().at("/account/role").asText());

        get(200, "/api/me/listings", donorRefresh.body().path("accessToken").asText());
        get(403, QUEUE, donorRefresh.body().path("accessToken").asText());
        get(200, LOT, recipientRefresh.body().path("accessToken").asText());
        get(403, QUEUE, recipientRefresh.body().path("accessToken").asText());
        get(200, QUEUE, reviewerRefresh.body().path("accessToken").asText());
    }

    @Test
    void expiredPersistentSessionCannotBeRestored() throws Exception {
        Auth session = loginWithCookie(REVIEWER);
        String id = session.cookie().split("\\.", 2)[0];
        db.update("UPDATE persistent_login_session SET expires_at=? WHERE id=?",
            java.sql.Timestamp.from(clock.instant().minusSeconds(1)), id);
        assertEquals(401, sessionRequest("refresh", session.cookie(), ORIGIN).status());
        get(401, "/api/me", session.token());
    }

}
