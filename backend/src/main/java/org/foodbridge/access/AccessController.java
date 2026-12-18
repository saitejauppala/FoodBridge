package org.foodbridge.access;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.time.Clock;
import java.time.Instant;
import java.time.Duration;
import java.util.*;

import io.swagger.v3.oas.annotations.Operation;
import org.foodbridge.common.Filters;
import org.foodbridge.common.Rules.Page;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

import static org.foodbridge.access.AccessService.*;
import static org.foodbridge.common.Failure.*;
import static org.foodbridge.common.Rules.id;

@RestController
@RequestMapping("/api")
class AccessController {
    record Session(String accessToken, Instant expiresAt, AccountView account) {}
    private static final String REFRESH_COOKIE = "foodbridge_refresh";
    private final AccessService service;
    private final LoginSessions sessions;
    private final JwtEncoder encoder;
    private final Clock clock;
    private final List<String> origins;
    private final boolean cookieSecure;
    private final String cookieSameSite;
    private final int loginLimit;
    private final int registerLimit;
    private final Map<String,Window> windows = new LinkedHashMap<>();

    AccessController(AccessService service, LoginSessions sessions, JwtEncoder encoder, Clock clock,
                     @Value("${foodbridge.login-limit}") int loginLimit,
                     @Value("${foodbridge.register-limit}") int registerLimit,
                     @Value("${foodbridge.origins}") List<String> origins,
                     @Value("${foodbridge.refresh-cookie-secure:true}") boolean cookieSecure,
                     @Value("${foodbridge.refresh-cookie-same-site:Lax}") String cookieSameSite) {
        this.service = service;
        this.sessions = sessions;
        this.encoder = encoder;
        this.clock = clock;
        this.loginLimit = loginLimit;
        this.registerLimit = registerLimit;
        this.origins = origins;
        this.cookieSecure = cookieSecure;
        if (!Set.of("Strict", "Lax", "None").contains(cookieSameSite)
            || "None".equals(cookieSameSite) && !cookieSecure)
            throw new IllegalStateException("Refresh cookies require a supported SameSite mode and Secure for None.");
        this.cookieSameSite = cookieSameSite;
    }

    private record Window(Instant until, int count) {}

    private synchronized void throttle(String key, int max) {
        Instant now = clock.instant();
        windows.values().removeIf(w -> !now.isBefore(w.until));
        if (!windows.containsKey(key) && windows.size() >= 4096) throw limit(Duration.ofMinutes(1));
        Window w = windows.getOrDefault(key, new Window(now.plusSeconds(60), 0));
        if (w.count >= max) throw limit(Duration.between(now, w.until));
        windows.put(key, new Window(w.until, w.count + 1));
    }

    @PostMapping("/auth/register")
    @ResponseStatus(HttpStatus.CREATED)
    AccountView register(@Valid @RequestBody Registration input, HttpServletRequest request) {
        throttle("register-" + request.getRemoteAddr(), registerLimit);
        try {
            return service.register(input);
        } catch (DataIntegrityViolationException ex) {
            if (ex.getMostSpecificCause() instanceof java.sql.SQLException sql && sql.getErrorCode() == 1062)
                throw conflict("EMAIL_EXISTS", "That email is already registered.");
            throw ex;
        }
    }

    @PostMapping("/auth/login")
    ResponseEntity<Session> login(@Valid @RequestBody Credentials input, HttpServletRequest request) {
        throttle("login-" + request.getRemoteAddr(), loginLimit);
        AccountView account = service.login(input);
        LoginSessions.Issued refresh = sessions.create(account.id());
        return issue(account, refresh);
    }

    @PostMapping("/auth/refresh")
    @Operation(operationId="refreshSession")
    ResponseEntity<Session> refresh(@CookieValue(name=REFRESH_COOKIE, required=false) String token,
                                   HttpServletRequest request) {
        requireTrustedOrigin(request);
        LoginSessions.Issued refresh = sessions.rotate(token);
        Actor actor = service.authenticate(refresh.accountId(), refresh.sessionId());
        return issue(service.me(actor), refresh);
    }

    @PostMapping("/auth/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(operationId="logoutSession")
    ResponseEntity<Void> logout(@CookieValue(name=REFRESH_COOKIE, required=false) String token,
                                HttpServletRequest request) {
        requireTrustedOrigin(request);
        sessions.revoke(token);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
            .header(HttpHeaders.SET_COOKIE, refreshCookie("", Duration.ZERO).toString()).build();
    }

    private ResponseEntity<Session> issue(AccountView account, LoginSessions.Issued refresh) {
        var now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        var expiry = now.plusSeconds(1800);
        var claims = JwtClaimsSet.builder().issuer("foodbridge").audience(List.of("foodbridge-api"))
            .subject(Long.toString(account.id())).claim("sid", refresh.sessionId())
            .issuedAt(now).expiresAt(expiry).build();
        var token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims));
        var session = new Session(token.getTokenValue(), expiry, account);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header(HttpHeaders.SET_COOKIE,
                refreshCookie(refresh.refreshToken(), Duration.between(clock.instant(), refresh.expiresAt())).toString())
            .body(session);
    }

    private void requireTrustedOrigin(HttpServletRequest request) {
        if (!origins.contains(request.getHeader(HttpHeaders.ORIGIN))) throw forbidden();
    }

    private ResponseCookie refreshCookie(String value, Duration maxAge) {
        return ResponseCookie.from(REFRESH_COOKIE, value).httpOnly(true).secure(cookieSecure)
            .sameSite(cookieSameSite).path("/api/auth").maxAge(maxAge).build();
    }

    @GetMapping("/me")
    AccountView getMe(@AuthenticationPrincipal Actor actor) { return service.me(actor); }

    @GetMapping("/review/organizations")
    Page<Application> listApplications(@AuthenticationPrincipal Actor actor,
                                       @RequestParam MultiValueMap<String,String> params) {
        return service.pending(actor, Filters.paged(params));
    }

    @PostMapping("/review/organizations/{id}/decision")
    OrganizationView decideApplication(@AuthenticationPrincipal Actor actor, @PathVariable String id,
                                       @RequestBody Decision input) {
        return service.decide(actor, id(id), input);
    }
}
