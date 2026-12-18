package org.foodbridge.access;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;

import org.foodbridge.common.Failure;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class LoginSessions {
    public record Issued(long accountId, String sessionId, String refreshToken, Instant expiresAt) {}
    private record Token(UUID sessionId, byte[] secret) {}
    private record Row(long accountId, byte[] current, byte[] previous, Instant expiresAt,
                       Instant rotatedAt, Instant revokedAt) {}
    private record Attempt(Issued issued, Failure failure) {}

    private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DECODER = Base64.getUrlDecoder();
    private static final Duration REPLAY_GRACE = Duration.ofSeconds(5);

    private final JdbcClient db;
    private final TransactionTemplate transactions;
    private final Clock clock;
    private final SecureRandom random;
    private final int lifetimeDays;

    public LoginSessions(JdbcClient db, TransactionTemplate transactions, Clock clock, SecureRandom random,
                         @Value("${foodbridge.refresh-session-days:30}") int lifetimeDays) {
        if (lifetimeDays < 1 || lifetimeDays > 90)
            throw new IllegalStateException("Refresh session lifetime must be between 1 and 90 days.");
        this.db = db;
        this.transactions = transactions;
        this.clock = clock;
        this.random = random;
        this.lifetimeDays = lifetimeDays;
    }

    public Issued create(long accountId) {
        return transactions.execute(status -> {
            Instant now = clock.instant();
            Instant expires = now.plus(Duration.ofDays(lifetimeDays));
            UUID id = UUID.randomUUID();
            byte[] secret = new byte[32];
            random.nextBytes(secret);
            db.sql("""
                DELETE FROM persistent_login_session
                WHERE expires_at < ? OR revoked_at < ?
                """).params(now.minus(Duration.ofDays(30)), now.minus(Duration.ofDays(30))).update();
            db.sql("""
                INSERT INTO persistent_login_session(id,account_id,token_hash,created_at,last_used_at,expires_at)
                VALUES(?,?,?,?,?,?)
                """).params(id.toString(), accountId, hash(secret), now, now, expires).update();
            return new Issued(accountId, id.toString(), encode(id, secret), expires);
        });
    }

    public Issued rotate(String rawToken) {
        Token token = decode(rawToken);
        if (token == null) throw Failure.unauthorized();
        Attempt attempt = transactions.execute(status -> rotateLocked(token));
        if (attempt == null) throw new IllegalStateException("Session transaction returned no result.");
        if (attempt.failure() != null) throw attempt.failure();
        return attempt.issued();
    }

    private Attempt rotateLocked(Token token) {
        Row row = db.sql("""
            SELECT s.account_id,s.token_hash,s.previous_token_hash,s.expires_at,s.rotated_at,s.revoked_at
            FROM persistent_login_session s WHERE s.id=? FOR UPDATE
            """).param(token.sessionId().toString()).query((r, i) -> new Row(r.getLong("account_id"),
                r.getBytes("token_hash"), r.getBytes("previous_token_hash"), instant(r, "expires_at"),
                instant(r, "rotated_at"), instant(r, "revoked_at"))).optional().orElse(null);
        if (row == null) return new Attempt(null, Failure.unauthorized());

        Instant now = clock.instant();
        if (row.revokedAt() != null || !now.isBefore(row.expiresAt())) {
            revoke(token.sessionId(), now);
            return new Attempt(null, Failure.unauthorized());
        }
        boolean active = db.sql("SELECT active FROM account WHERE id=?")
            .param(row.accountId()).query(Boolean.class).optional().orElse(false);
        if (!active) {
            revoke(token.sessionId(), now);
            return new Attempt(null, Failure.unauthorized());
        }

        byte[] presented = hash(token.secret());
        if (MessageDigest.isEqual(row.current(), presented)) {
            byte[] next = new byte[32];
            random.nextBytes(next);
            db.sql("""
                UPDATE persistent_login_session
                SET previous_token_hash=token_hash,token_hash=?,rotated_at=?,last_used_at=?
                WHERE id=? AND revoked_at IS NULL
                """).params(hash(next), now, now, token.sessionId().toString()).update();
            return new Attempt(new Issued(row.accountId(), token.sessionId().toString(),
                encode(token.sessionId(), next), row.expiresAt()), null);
        }
        if (row.previous() != null && MessageDigest.isEqual(row.previous(), presented)) {
            if (row.rotatedAt() != null && now.isBefore(row.rotatedAt().plus(REPLAY_GRACE)))
                return new Attempt(null, Failure.conflict("SESSION_ROTATED",
                    "This session is being renewed in another tab. Retry shortly."));
            revoke(token.sessionId(), now);
        }
        return new Attempt(null, Failure.unauthorized());
    }

    public boolean active(String sessionId) {
        UUID id = uuid(sessionId);
        if (id == null) return false;
        return db.sql("""
            SELECT EXISTS (
                SELECT 1 FROM persistent_login_session s JOIN account a ON a.id=s.account_id
                WHERE s.id=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.active=TRUE
            )
            """).params(id.toString(), clock.instant()).query(Boolean.class).single();
    }

    public void revoke(String rawToken) {
        Token token = decode(rawToken);
        if (token == null) return;
        transactions.executeWithoutResult(status -> {
            Row row = db.sql("""
                SELECT account_id,token_hash,previous_token_hash,expires_at,rotated_at,revoked_at
                FROM persistent_login_session WHERE id=? FOR UPDATE
                """).param(token.sessionId().toString()).query((r, i) -> new Row(r.getLong("account_id"),
                r.getBytes("token_hash"), r.getBytes("previous_token_hash"), instant(r, "expires_at"),
                instant(r, "rotated_at"), instant(r, "revoked_at"))).optional().orElse(null);
            if (row == null || row.revokedAt() != null) return;
            byte[] presented = hash(token.secret());
            if (MessageDigest.isEqual(row.current(), presented)
                || row.previous() != null && MessageDigest.isEqual(row.previous(), presented))
                revoke(token.sessionId(), clock.instant());
        });
    }

    private void revoke(UUID id, Instant at) {
        db.sql("UPDATE persistent_login_session SET revoked_at=? WHERE id=? AND revoked_at IS NULL")
            .params(at, id.toString()).update();
    }

    private static Instant instant(ResultSet row, String name) throws SQLException {
        var value = row.getTimestamp(name);
        return value == null ? null : value.toInstant();
    }

    private static byte[] hash(byte[] secret) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(secret);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required for session token hashing.", e);
        }
    }

    private static String encode(UUID id, byte[] secret) {
        return id + "." + ENCODER.encodeToString(secret);
    }

    private static Token decode(String raw) {
        if (raw == null || raw.length() > 100 || !raw.matches("[0-9a-f-]{36}\\.[A-Za-z0-9_-]{43}")) return null;
        int separator = raw.indexOf('.');
        UUID id = uuid(raw.substring(0, separator));
        if (id == null) return null;
        byte[] secret;
        try {
            secret = DECODER.decode(raw.substring(separator + 1));
        } catch (IllegalArgumentException e) {
            return null;
        }
        return secret.length == 32 ? new Token(id, secret) : null;
    }

    private static UUID uuid(String raw) {
        if (raw == null) return null;
        try {
            UUID id = UUID.fromString(raw);
            return id.toString().equals(raw) ? id : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
