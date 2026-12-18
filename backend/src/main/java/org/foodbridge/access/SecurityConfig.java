package org.foodbridge.access;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.List;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import org.foodbridge.common.ApiErrors;
import org.foodbridge.common.Failure;
import org.foodbridge.common.Rules;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.*;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.core.*;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.core.env.Environment;
import org.springframework.web.cors.*;

@Configuration
class SecurityConfig {
    @Bean PasswordEncoder passwords() { return new BCryptPasswordEncoder(); }

    @Bean
    @Profile({"local","test","render"})
    @org.springframework.core.annotation.Order(0)
    ApplicationRunner reviewer(AccessService access, @Value("${foodbridge.reviewer-email}") String email,
                                @Value("${foodbridge.reviewer-password}") String password) {
        return args -> access.provision(email, password);
    }

    @Bean
    SecretKey jwtKey(@Value("${foodbridge.jwt-key}") String key, @Value("${foodbridge.pickup-key}") String pickup) {
        if (key.getBytes(StandardCharsets.UTF_8).length < 32 || pickup.getBytes(StandardCharsets.UTF_8).length < 32
            || key.equals(pickup)) throw new IllegalStateException("Configure distinct keys of at least 32 bytes.");
        return new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
    }

    @Bean JwtEncoder encoder(SecretKey key) { return new NimbusJwtEncoder(new ImmutableSecret<>(key)); }

    @Bean
    JwtDecoder decoder(SecretKey key, Clock clock) {
        var decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
        decoder.setJwtValidator(jwt -> {
            var now = clock.instant();
            boolean valid = "foodbridge".equals(jwt.getClaimAsString("iss"))
                && jwt.getAudience() != null && jwt.getAudience().contains("foodbridge-api")
                && jwt.getExpiresAt() != null && now.isBefore(jwt.getExpiresAt())
                && jwt.getIssuedAt() != null && !now.isBefore(jwt.getIssuedAt())
                && (jwt.getNotBefore() == null || !now.isBefore(jwt.getNotBefore()));
            return valid ? OAuth2TokenValidatorResult.success()
                : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token"));
        });
        return decoder;
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, ApiErrors errors, AccessService access,
            LoginSessions sessions,
            Environment environment,
            @Value("${foodbridge.origins}") List<String> origins,
            @Value("${springdoc.api-docs.enabled}") boolean docs) throws Exception {
        if (origins.isEmpty() || origins.contains("*")) throw new IllegalStateException("Set explicit UI origins.");
        var cors = new CorsConfiguration();
        cors.setAllowedOrigins(origins);
        if (environment.matchesProfiles("render") && (origins.size() != 1
            || !origins.get(0).matches("https://[a-zA-Z0-9-]+(\\.[a-zA-Z0-9-]+)+")))
            throw new IllegalStateException("Set UI_ORIGINS to the exact HTTPS site origin.");
        cors.setAllowedHeaders(List.of("Authorization","Content-Type","Accept","Idempotency-Key"));
        cors.setExposedHeaders(List.of("Retry-After","Content-Disposition","X-Trace-Id"));
        cors.setAllowedMethods(List.of("GET","POST","PATCH","PUT","DELETE","OPTIONS"));
        cors.setAllowCredentials(true);
        var paths = PathPatternRequestMatcher.withDefaults();
        var publicDocs = new OrRequestMatcher(
            paths.matcher(HttpMethod.GET,"/v3/api-docs"),
            paths.matcher(HttpMethod.GET,"/v3/api-docs/swagger-config"),
            paths.matcher(HttpMethod.GET,"/v3/api-docs.yaml"),
            paths.matcher(HttpMethod.GET,"/swagger-ui.html"),
            paths.matcher(HttpMethod.GET,"/swagger-ui/**"));
        boolean development = docs && environment.matchesProfiles("local", "test")
            && java.util.Arrays.stream(environment.getActiveProfiles())
                .allMatch(List.of("local","demo","test")::contains);
        var bearer = new DefaultBearerTokenResolver();
        http.csrf(c -> c.disable()).cors(c -> c.configurationSource(req -> cors))
            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .requestCache(c -> c.disable())
            .authorizeHttpRequests(a -> {
                a.requestMatchers(HttpMethod.GET, "/health").permitAll();
                a.requestMatchers(HttpMethod.POST,
                    "/api/auth/register",
                    "/api/auth/login",
                    "/api/auth/refresh",
                    "/api/auth/logout"
                ).permitAll();

                if (development) a.requestMatchers(publicDocs).permitAll();

                a.requestMatchers("/api/**").authenticated()
                .anyRequest().denyAll();
            })
            .exceptionHandling(e -> e
                .authenticationEntryPoint((req,res,ex) -> errors.write(req,res,Failure.unauthorized()))
                .accessDeniedHandler((req,res,ex) -> errors.write(req,res,Failure.forbidden())))
            .oauth2ResourceServer(o -> o
                .bearerTokenResolver(req -> development && publicDocs.matches(req) ? null : bearer.resolve(req))
                .authenticationEntryPoint((req,res,ex) -> errors.write(req,res,Failure.unauthorized()))
                .jwt(j -> j.jwtAuthenticationConverter(jwt -> {
                    try {
                        String sessionId = jwt.getClaimAsString("sid");
                        if (sessionId == null) throw new InvalidBearerTokenException("Invalid bearer token");
                        Actor actor = access.authenticate(Rules.id(jwt.getSubject()), sessionId);
                        return UsernamePasswordAuthenticationToken.authenticated(actor, null, List.of());
                    } catch (Failure e) {
                        throw new InvalidBearerTokenException("Invalid bearer token");
                    }
                })));
        return http.build();
    }
}
