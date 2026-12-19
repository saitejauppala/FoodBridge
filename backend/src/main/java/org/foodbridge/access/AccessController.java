package org.foodbridge.access;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.time.Clock;
import java.time.Instant;
import java.time.Duration;
import java.util.*;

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
    private final AccessService service;
    private final JwtEncoder encoder;
    private final Clock clock;
    private final SessionStore sessions;
    private final Duration accessTtl;
    private final boolean secureCookie;
    private final List<String> origins;
    static final String COOKIE = "fb_session_v2";
    private final int loginLimit;
    private final int registerLimit;
    private final Map<String,Window> windows = new LinkedHashMap<>();

    AccessController(AccessService service, JwtEncoder encoder, Clock clock, SessionStore sessions,
                     @Value("${foodbridge.access-ttl:15m}") Duration accessTtl,
                     @Value("${foodbridge.cookie-secure:false}") boolean secureCookie,
                     @Value("${foodbridge.origins}") List<String> origins,
                     @Value("${foodbridge.login-limit}") int loginLimit,
                     @Value("${foodbridge.register-limit}") int registerLimit) {
        this.service = service;
        this.encoder = encoder;
        this.clock = clock;
        if(accessTtl.compareTo(Duration.ofSeconds(30))<0 || accessTtl.compareTo(Duration.ofMinutes(30))>0)
            throw new IllegalStateException("Access TTL must be between 30 seconds and 30 minutes.");
        this.sessions=sessions;
        this.accessTtl=accessTtl;
        this.secureCookie=secureCookie;
        this.origins=origins;
        this.loginLimit = loginLimit;
        this.registerLimit = registerLimit;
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
        checkOrigin(request, false);
        throttle("login-" + request.getRemoteAddr(), loginLimit);
        AccountView account = service.login(input);
        // Replacing this browser's session must not leave its old credential live.
        sessions.logout(cookie(request));
        return issue(sessions.create(account.id()), account);
    }

    @PostMapping("/auth/refresh")
    ResponseEntity<Session> refresh(HttpServletRequest request) {
        checkOrigin(request, true);
        SessionStore.Grant grant=sessions.refresh(cookie(request));
        return issue(grant,service.me(service.authenticate(grant.accountId())));
    }

    @PostMapping("/auth/logout")
    ResponseEntity<Void> logout(HttpServletRequest request) {
        checkOrigin(request, true);
        sessions.logout(cookie(request));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
            .header(HttpHeaders.SET_COOKIE, cookieHeader("",Duration.ZERO)).build();
    }

    private void checkOrigin(HttpServletRequest request, boolean required) {
        String origin=request.getHeader("Origin");
        if ((required && origin==null) || (origin!=null && !origins.contains(origin))) throw forbidden();
        // Custom header forces preflight, preventing form-based login/refresh/logout CSRF.
        // Originless password API clients remain compatible; cookie operations always require it.
        if ((required || origin!=null) && !"1".equals(request.getHeader("X-FoodBridge-Session"))) throw forbidden();
    }

    private String cookie(HttpServletRequest request) {
        if(request.getCookies()==null) return null;
        return Arrays.stream(request.getCookies()).filter(c -> COOKIE.equals(c.getName()))
            .map(jakarta.servlet.http.Cookie::getValue).findFirst().orElse(null);
    }

    private String cookieHeader(String value, Duration age) {
        return ResponseCookie.from(COOKIE,value).httpOnly(true).secure(secureCookie)
            .sameSite("Lax").path("/api/auth").maxAge(age).build().toString();
    }

    private ResponseEntity<Session> issue(SessionStore.Grant grant, AccountView account) {
        var now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        var expiry = now.plus(accessTtl);
        if(expiry.isAfter(grant.expiresAt())) expiry=grant.expiresAt();
        var claims = JwtClaimsSet.builder().issuer("foodbridge").audience(List.of("foodbridge-api"))
            .subject(Long.toString(account.id())).claim("sid",grant.id()).issuedAt(now).expiresAt(expiry).build();
        var token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header(HttpHeaders.SET_COOKIE,cookieHeader(grant.credential(),Duration.between(clock.instant(),grant.expiresAt())))
            .body(new Session(token.getTokenValue(), expiry, account));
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
