package org.foodbridge;

import jakarta.servlet.http.Cookie;
import java.util.*;
import org.foodbridge.access.SessionStore;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockHttpServletResponse;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class SessionManagementIT extends ApiTestBase {
    private static org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder post(String path) {
        return org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path);
    }
    @Autowired SessionStore sessions;
    private static final String ORIGIN="http://localhost:5173";
    private MockHttpServletResponse signIn(String email) throws Exception {
        var r=mvc.perform(post("/api/auth/login").header("Origin",ORIGIN).header("X-FoodBridge-Session","1")
            .contentType("application/json").content(Wire.JSON.writeValueAsBytes(body("email",email,"password",PASSWORD))))
            .andReturn().getResponse();
        assertEquals(200,r.getStatus());
        return r;
    }
    private Cookie cookie(MockHttpServletResponse response) {
        String raw=Objects.requireNonNull(response.getHeader("Set-Cookie")).split(";",2)[0];
        return new Cookie(raw.split("=",2)[0],raw.split("=",2)[1]);
    }
    private MockHttpServletResponse renew(Cookie cookie) throws Exception {
        return mvc.perform(post("/api/auth/refresh").cookie(cookie).header("Origin",ORIGIN)
            .header("X-FoodBridge-Session","1")).andReturn().getResponse();
    }
    private String bearer(MockHttpServletResponse r) throws Exception { return Wire.JSON.readTree(r.getContentAsString()).get("accessToken").asText(); }

    @Test void rolesExpiryAndRevocation() throws Exception {
        members();
        for(String email:List.of(donorEmail,recipientEmail,REVIEWER)) {
            var initial=signIn(email);
            String header=initial.getHeader("Set-Cookie");
            assertTrue(header.contains("HttpOnly")); assertTrue(header.contains("SameSite=Lax"));
            assertTrue(header.contains("Path=/api/auth")); assertTrue(header.contains("Max-Age=604800"));
            assertFalse(header.contains("Domain=")); assertTrue(initial.getHeader("Cache-Control").contains("no-store"));
            var c=cookie(initial);
            clock.advance(901);
            get(401,"/api/me",bearer(initial));
            var refreshed=renew(c); assertEquals(200,refreshed.getStatus());
            get(200,"/api/me",bearer(refreshed));
            var out=mvc.perform(post("/api/auth/logout").cookie(cookie(refreshed)).header("Origin",ORIGIN)
                .header("X-FoodBridge-Session","1")).andReturn().getResponse();
            assertEquals(204,out.getStatus()); assertTrue(out.getHeader("Set-Cookie").contains("Max-Age=0"));
            get(401,"/api/me",bearer(refreshed)); assertEquals(401,renew(cookie(refreshed)).getStatus());
        }
    }

    @Test void concurrentRotationConvergesAndSpentReplayRevokes() throws Exception {
        var c=cookie(signIn(REVIEWER));
        clock.advance(121);
        var results=race(() -> { var r=renew(c); return new Result(r.getStatus(),Wire.JSON.readTree(r.getContentAsString()),r.getHeader("Set-Cookie")); },
            () -> { var r=renew(c); return new Result(r.getStatus(),Wire.JSON.readTree(r.getContentAsString()),r.getHeader("Set-Cookie")); });
        for(var r:results) assertEquals(200,r.status());
        assertEquals(results.get(0).cache(),results.get(1).cache());
        assertFalse(results.get(0).cache().contains(c.getValue()));
        // A lost rotation response can safely recover during the bounded overlap.
        assertEquals(200,renew(c).getStatus());
        clock.advance(121);
        assertEquals(401,renew(c).getStatus());
        get(401,"/api/me",results.get(0).body().get("accessToken").asText());
    }

    @Test void absoluteExpiryAndDisabledAccount() throws Exception {
        reviewer=login(REVIEWER);
        var user=signup("DONOR",true);
        var initial=signIn(user.email());
        db.update("UPDATE account SET active=FALSE WHERE id=?",user.id());
        assertEquals(401,renew(cookie(initial)).getStatus());
        get(401,"/api/me",bearer(initial));
        var r=signIn(REVIEWER);
        clock.advance(7*86400);
        assertEquals(401,renew(cookie(r)).getStatus());
    }

    @Test void csrfAndUnknownTokensCannotRevokeSession() throws Exception {
        var r=signIn(REVIEWER); var c=cookie(r);
        for(String path:List.of("/api/auth/refresh","/api/auth/logout")) {
            assertEquals(403,mvc.perform(post(path).cookie(c)).andReturn().getResponse().getStatus());
            assertEquals(403,mvc.perform(post(path).cookie(c).header("Origin",ORIGIN)).andReturn().getResponse().getStatus());
            assertEquals(403,mvc.perform(post(path).cookie(c).header("Origin","https://evil.example").header("X-FoodBridge-Session","1"))
                .andReturn().getResponse().getStatus());
        }
        assertEquals(401,renew(new Cookie(c.getName(),c.getValue().substring(0,37)+"A".repeat(43))).getStatus());
        get(200,"/api/me",bearer(r));
        String id=c.getValue().substring(0,36);
        byte[] stored=db.queryForObject("SELECT token_hash FROM auth_session WHERE id=?",byte[].class,id);
        assertNotNull(stored); assertEquals(32,stored.length);
        assertFalse(Arrays.equals(stored,c.getValue().getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }
}
