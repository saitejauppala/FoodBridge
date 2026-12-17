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
    private final int loginLimit;
    private final int registerLimit;
    private final Map<String,Window> windows = new LinkedHashMap<>();

    AccessController(AccessService service, JwtEncoder encoder, Clock clock,
                     @Value("${foodbridge.login-limit}") int loginLimit,
                     @Value("${foodbridge.register-limit}") int registerLimit) {
        this.service = service;
        this.encoder = encoder;
        this.clock = clock;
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
        throttle("login-" + request.getRemoteAddr(), loginLimit);
        AccountView account = service.login(input);
        var now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        var expiry = now.plusSeconds(1800);
        var claims = JwtClaimsSet.builder().issuer("foodbridge").audience(List.of("foodbridge-api"))
            .subject(Long.toString(account.id())).issuedAt(now).expiresAt(expiry).build();
        var token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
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
