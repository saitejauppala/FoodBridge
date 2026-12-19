package org.foodbridge.access;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import org.foodbridge.common.Failure;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Durable, absolutely bounded sessions. No plaintext refresh credentials are stored. */
@Service
public class SessionStore {
    public record Grant(long accountId, String id, String credential, Instant expiresAt) {}
    private record Row(long account, long generation, byte[] hash, Instant rotated, Instant expires, Instant revoked) {}
    private record Outcome(Grant grant, boolean invalid) {}
    private final JdbcClient db;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final SecretKey key;
    private final Duration lifetime;
    // Longer than the client's request timeout. Concurrent responses converge on one successor.
    private static final Duration OVERLAP = Duration.ofMinutes(2);

    public SessionStore(JdbcClient db, TransactionTemplate tx, Clock clock, SecretKey key,
            @Value("${foodbridge.session-ttl:7d}") Duration lifetime) {
        if (lifetime.compareTo(Duration.ofHours(1)) < 0 || lifetime.compareTo(Duration.ofDays(30)) > 0)
            throw new IllegalStateException("Session TTL must be between 1 hour and 30 days.");
        this.db=db; this.tx=tx; this.clock=clock; this.key=key; this.lifetime=lifetime;
    }

    public Grant create(long account) {
        return tx.execute(status -> {
            String id=UUID.randomUUID().toString();
            Instant now=clock.instant(), expires=now.plus(lifetime);
            String token=credential(id,0);
            db.sql("INSERT INTO auth_session(id,account_id,generation,token_hash,rotated_at,expires_at) VALUES(?,?,0,?,?,?)")
                .params(id,account,hash(token),now,expires).update();
            return new Grant(account,id,token,expires);
        });
    }

    public Grant refresh(String token) {
        String id=id(token);
        if(id==null) throw Failure.unauthorized();
        Outcome result=tx.execute(status -> {
            Row r=lock(id);
            Instant now=clock.instant();
            if(r==null || r.revoked!=null || !now.isBefore(r.expires)) return new Outcome(null,true);
            boolean active=db.sql("SELECT active FROM account WHERE id=?").param(r.account)
                .query(Boolean.class).optional().orElse(false);
            if(!active) { revokeId(id); return new Outcome(null,true); }
            byte[] presented=hash(token);
            boolean current=MessageDigest.isEqual(presented,r.hash);
            Long usedGeneration=current ? null : db.sql("SELECT generation FROM auth_session_token WHERE session_id=? AND token_hash=?")
                .params(id,presented).query(Long.class).optional().orElse(null);
            boolean overlap=now.isBefore(r.rotated.plus(OVERLAP));
            if(!current && !(usedGeneration!=null && usedGeneration==r.generation-1 && overlap)) {
                // Only a recognized spent credential can revoke a family, never a guessed secret.
                if(usedGeneration!=null) revokeId(id);
                return new Outcome(null,true);
            }
            long generation=r.generation;
            if(current && !overlap) {
                db.sql("INSERT INTO auth_session_token(session_id,generation,token_hash) VALUES(?,?,?)")
                    .params(id,generation,r.hash).update();
                generation++;
                db.sql("UPDATE auth_session SET generation=?,token_hash=?,rotated_at=? WHERE id=?")
                    .params(generation,hash(credential(id,generation)),now,id).update();
            }
            return new Outcome(new Grant(r.account,id,credential(id,generation),r.expires),false);
        });
        // Revocation commits before returning 401.
        if(result==null || result.invalid) throw Failure.unauthorized();
        return result.grant;
    }

    public void logout(String token) {
        String id=id(token);
        if(id==null) return;
        tx.executeWithoutResult(status -> {
            Row r=lock(id);
            if(r==null || r.revoked!=null) return;
            byte[] presented=hash(token);
            if(MessageDigest.isEqual(presented,r.hash) || db.sql(
                    "SELECT EXISTS(SELECT 1 FROM auth_session_token WHERE session_id=? AND token_hash=?)")
                    .params(id,presented).query(Boolean.class).single()) revokeId(id);
        });
    }

    public boolean active(String id, long account) {
        if(id==null) return false;
        return db.sql("SELECT EXISTS(SELECT 1 FROM auth_session WHERE id=? AND account_id=? AND revoked_at IS NULL AND expires_at>?)")
            .params(id,account,clock.instant()).query(Boolean.class).single();
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay=3600000, initialDelay=3600000)
    public void cleanup() {
        db.sql("DELETE FROM auth_session WHERE expires_at<? LIMIT 500")
            .param(clock.instant().minus(Duration.ofDays(1))).update();
    }

    private Row lock(String id) {
        return db.sql("SELECT * FROM auth_session WHERE id=? FOR UPDATE").param(id).query((r,n) ->
            new Row(r.getLong("account_id"),r.getLong("generation"),r.getBytes("token_hash"),
                r.getTimestamp("rotated_at").toInstant(),r.getTimestamp("expires_at").toInstant(),
                r.getTimestamp("revoked_at")==null ? null : r.getTimestamp("revoked_at").toInstant()))
            .optional().orElse(null);
    }
    private void revokeId(String id) {
        db.sql("UPDATE auth_session SET revoked_at=? WHERE id=?").params(clock.instant(),id).update();
    }
    private String credential(String id,long generation) {
        try {
            Mac mac=Mac.getInstance("HmacSHA256");
            mac.init(key);
            byte[] secret=mac.doFinal(("foodbridge-refresh-v2:"+id+":"+generation).getBytes(StandardCharsets.UTF_8));
            return id+"."+Base64.getUrlEncoder().withoutPadding().encodeToString(secret);
        } catch(java.security.GeneralSecurityException e) { throw new IllegalStateException(e); }
    }
    private static byte[] hash(String value) {
        try { return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)); }
        catch(java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    private static String id(String token) {
        if(token==null || !token.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{43}")) return null;
        return token.substring(0,36);
    }
}
