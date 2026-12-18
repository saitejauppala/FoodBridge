package org.foodbridge.access;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import java.util.Set;

import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import org.foodbridge.common.Filters;
import org.foodbridge.common.Rules.Page;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static org.foodbridge.common.Failure.*;
import static org.foodbridge.common.Rules.*;

@Service
public class AccessService {
    public record Registration(String name, @NotBlank @Email String email, String password,
                               String organizationName, String type, String contact, String area) {
        public Registration { email = normalize(email); }
    }
    public record Credentials(@NotBlank @Email String email, String password) {
        public Credentials { email = normalize(email); }
    }
    public record OrganizationView(long id, String name, String type, String area, String decision, String reason) {}
    public record AccountView(long id, String name, String email, String role, OrganizationView organization) {}
    public record Application(OrganizationView organization, String applicant, String email, String contact,
                              Instant requestedAt, int version) {}
    public static class Decision {
        public Long version;
        public String decision;
        @JsonSetter(nulls=Nulls.FAIL) public String reason;
    }

    private final Accounts accounts;
    private final Organizations organizations;
    private final LoginSessions sessions;
    private final PasswordEncoder passwords;
    private final JdbcClient db;
    private final Clock clock;
    private final String dummyHash;

    AccessService(Accounts accounts, Organizations organizations, LoginSessions sessions,
                  PasswordEncoder passwords, JdbcClient db, Clock clock) {
        this.accounts = accounts;
        this.organizations = organizations;
        this.sessions = sessions;
        this.passwords = passwords;
        this.db = db;
        this.clock = clock;
        dummyHash = passwords.encode(java.util.UUID.randomUUID().toString());
    }

    private static String normalize(String raw) {
        return raw == null ? null : raw.strip().toLowerCase(Locale.ROOT);
    }

    private static String password(String raw) {
        if (raw == null || raw.isBlank() || raw.codePointCount(0,raw.length()) < 12
            || raw.getBytes(StandardCharsets.UTF_8).length > 72)
            throw bad("password", "Use at least 12 characters and no more than 72 UTF-8 bytes.");
        return raw;
    }

    @Transactional
    public AccountView register(Registration input) {
        Organization o = new Organization();
        o.type = choice("type", input.type, Set.of("RECIPIENT","DONOR"));
        o.name = text("organizationName", input.organizationName, 1, 120);
        o.area = area(input.area);
        o.contact = text("contact", input.contact, 3, 120);
        o.decision = "PENDING";
        o.createdAt = o.updatedAt = clock.instant();
        Account a = create(input.name, input.email, input.password, o);
        audit(a.id, o, null);
        return a.view();
    }

    @Transactional
    public void provision(String email, String password) {
        password(password);
        var existing = accounts.findByEmail(normalize(email));
        if (existing.isEmpty()) create("Local reviewer", normalize(email), password, null);
        else existing.get().actor().reviewer();
    }

    private Account create(String name, String email, String rawPassword, Organization org) {
        Account a = new Account();
        a.email = text("email", email, 1, 254);
        a.name = text("name", name, 1, 120);
        a.passwordHash = passwords.encode(password(rawPassword));
        a.organization = org;
        a.role = org == null ? "REVIEWER" : org.type;
        a.active = true;
        a.createdAt = a.updatedAt = clock.instant();
        return accounts.saveAndFlush(a);
    }

    @Transactional(readOnly=true)
    public AccountView login(Credentials credentials) {
        String raw = password(credentials.password);
        var user = accounts.findByEmail(text("email", credentials.email, 1, 254));
        if (!passwords.matches(raw, user.map(a -> a.passwordHash).orElse(dummyHash))
            || user.isEmpty() || !user.get().active) throw unauthorized();
        return user.get().view();
    }

    @Transactional(readOnly=true)
    public Actor authenticate(long id, String sessionId) {
        if (!sessions.active(sessionId)) throw unauthorized();
        return accounts.findByIdAndActiveTrue(id).orElseThrow(org.foodbridge.common.Failure::unauthorized).actor();
    }

    Actor fixtureActor(long id) {
        return accounts.findByIdAndActiveTrue(id).orElseThrow(org.foodbridge.common.Failure::unauthorized).actor();
    }

    @Transactional(readOnly=true)
    public AccountView me(Actor actor) {
        return accounts.findByIdAndActiveTrue(actor.id()).orElseThrow(org.foodbridge.common.Failure::unauthorized).view();
    }

    @Transactional(readOnly=true)
    public Page<Application> pending(Actor actor, Filters f) {
        actor.reviewer();
        var items = db.sql("""
            SELECT o.id,o.name,o.type,o.area,o.contact,o.created_at,o.version,a.name applicant,a.email
            FROM organization o JOIN account a ON a.organization_id=o.id
            WHERE o.decision='PENDING' ORDER BY o.created_at,o.id LIMIT ? OFFSET ?
            """).params(f.size, f.offset()).query((rs,n) -> new Application(
                new OrganizationView(rs.getLong("id"), rs.getString("name"), rs.getString("type"),
                    rs.getString("area"), "PENDING", null), rs.getString("applicant"), rs.getString("email"),
                rs.getString("contact"), instant(rs,"created_at"), rs.getInt("version"))).list();
        long total = db.sql("SELECT COUNT(*) FROM organization WHERE decision='PENDING'").query(Long.class).single();
        return new Page<>(items, f.page, f.size, total);
    }

    @Transactional
    public OrganizationView decide(Actor actor, long id, Decision input) {
        actor.reviewer();
        var o = organizations.lock(id).orElseThrow(org.foodbridge.common.Failure::missing);
        checkVersion(input.version, o.version);
        if (!"PENDING".equals(o.decision)) throw conflict("ALREADY_REVIEWED", "This application was already reviewed.");
        String verdict = choice("decision", input.decision, Set.of("APPROVED","REJECTED"));
        if ("REJECTED".equals(verdict) && (input.reason == null || input.reason.isBlank()))
            throw invalid("reason", "Explain why this application was rejected.");
        o.reason = input.reason == null ? null : note("reason", input.reason);
        o.decision = verdict;
        o.reviewerId = actor.id();
        o.reviewedAt = o.updatedAt = clock.instant();
        audit(actor.id(), o, "PENDING");
        return o.view();
    }

    private void audit(long actor, Organization o, String old) {
        db.sql("""
            INSERT INTO activity(event_key,actor_id,organization_id,event_type,old_state,new_state,occurred_at,reason)
            VALUES(?,?,?,?,?,?,?,?)
            """).param("org-" + o.id + "-" + o.decision).param(actor).param(o.id)
            .param(old == null ? "REGISTERED" : "REVIEWED").param(old).param(o.decision)
            .param(sql(o.updatedAt)).param(o.reason).update();
    }
}
