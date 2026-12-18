package org.foodbridge.bookings;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import com.fasterxml.jackson.annotation.*;
import org.foodbridge.access.Actor;
import org.foodbridge.common.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import static org.foodbridge.common.Failure.*;
import static org.foodbridge.common.Rules.*;

@Service
public class Handover {
    public record CodeReceipt(String code, Instant expiresAt) {}
    public static class Receipt {
        public Long version;
        public BigDecimal quantity;
        @JsonSetter(nulls=Nulls.FAIL) public String note;
    }
    public static class Collection extends Receipt { public String code; }
    public record CorrectionInput(Long version, BigDecimal quantity, String reason) {}
    private record CodeState(byte[] digest, Instant expires, int failures, Instant issued, Instant locked) {
        int attempts(Instant now) {
            if (locked != null && now.isBefore(locked)) throw limit(Duration.between(now,locked));
            return locked == null ? failures : 0;
        }
    }

    private final Bookings bookings;
    private final JdbcClient db;
    private final Events events;
    private final TransactionTemplate tx;
    private final SecretKeySpec key;
    private final SecureRandom random;

    public Handover(Bookings bookings, JdbcClient db, Events events, TransactionTemplate tx,
                    @Value("${foodbridge.pickup-key}") String secret, SecureRandom random) {
        this.random = random;
        this.bookings = bookings;
        this.db = db;
        this.events = events;
        this.tx = tx;
        key = new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256");
    }

    private byte[] digest(long pickup, String code) {
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            return mac.doFinal((pickup + ":" + code).getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
    }

    private CodeState code(long id) {
        return db.sql("SELECT code_digest,expires_at,failed_attempts,issued_at,locked_until FROM pickup WHERE id=?")
            .param(id).query((r,i) -> new CodeState(r.getBytes("code_digest"),instant(r,"expires_at"),
                r.getInt("failed_attempts"),instant(r,"issued_at"),instant(r,"locked_until"))).single();
    }

    static String sixDigits(int number) { return String.format(Locale.ROOT,"%06d",number); }

    @Transactional
    public CodeReceipt issue(Actor a, long id, Long version) {
        a.require("RECIPIENT");
        var lock = bookings.lock(a,id,true,version);
        lock.state("PICKUP_CONFIRMED");
        var now = lock.now();
        var state = code(id);
        int failures = state.attempts(now);
        if (state.issued != null && now.isBefore(state.issued.plusSeconds(60)))
            throw limit(Duration.between(now,state.issued.plusSeconds(60)));
        String value;
        byte[] hash;
        do {
            value = sixDigits(random.nextInt(1_000_000));
            hash = digest(id,value);
        } while (state.digest != null && MessageDigest.isEqual(hash,state.digest));
        Instant deadline = lock.booking().listing().deadline();
        Instant expiry = deadline.isBefore(now.plusSeconds(600)) ? deadline : now.plusSeconds(600);
        db.sql("""
            UPDATE pickup SET code_digest=?,issued_at=?,expires_at=?,failed_attempts=?,locked_until=NULL,
                              updated_at=?,version=version+1 WHERE id=?
            """).params(hash,sql(now),sql(expiry),failures,sql(now),id).update();
        return new CodeReceipt(value,expiry);
    }

    private BigDecimal amount(Booking b, BigDecimal raw) {
        var q = quantity("quantity",raw,b.listing().unit());
        if (q.compareTo(b.quantity()) > 0) throw invalid("quantity","Enter at most the reserved quantity.");
        return q;
    }

    private String explanation(Booking b, BigDecimal q, String raw) {
        if (q.compareTo(b.quantity()) < 0 && (raw == null || raw.isBlank()))
            throw invalid("note","Explain the difference from the reserved amount.");
        return raw == null ? null : note("note",raw);
    }

    public Booking collect(Actor a, long id, Collection input) {
        a.require("DONOR");
        if (input.code == null || !input.code.matches("[0-9]{6}")) throw bad("code","Enter six digits.");
        Booking result = tx.execute(s -> {
            var lock = bookings.lock(a,id,true,input.version);
            lock.state("PICKUP_CONFIRMED");
            var now = lock.now();
            var b = lock.booking();
            var state = code(id);
            int failed = state.attempts(now);
            var q = amount(b,input.quantity);
            var note = explanation(b,q,input.note);
            if (state.digest == null || !now.isBefore(state.expires)
                || !MessageDigest.isEqual(state.digest,digest(id,input.code))) {
                failed++;
                db.sql("UPDATE pickup SET failed_attempts=?,locked_until=?,updated_at=?,version=version+1 WHERE id=?")
                    .param(failed).param(failed == 5 ? sql(now.plusSeconds(600)) : null).param(sql(now)).param(id).update();
                return null;
            }
            db.sql("""
                UPDATE pickup SET collected_at=?,code_digest=NULL,expires_at=NULL,failed_attempts=0,
                                  locked_until=NULL,updated_at=?,version=version+1 WHERE id=?
                """).params(sql(now),sql(now),id).update();
            db.sql("INSERT INTO verification(pickup_id,donor_qty,donor_note,donor_actor,donor_at) VALUES(?,?,?,?,?)")
                .param(id).param(q).param(note).param(a.id()).param(sql(now)).update();
            bookings.advance(b.id(),"COLLECTED",now);
            events.booking(b.id(),a.id(),"COLLECTED",b.status(),q,now,note,"Record the amount you received.");
            return bookings.at(a,b.id(),now);
        });
        // Invalid attempts commit only their counters. Signal the client after the transaction ends.
        if (result == null) throw invalid("code","The pickup code is incorrect or expired.");
        return result;
    }

    @Transactional
    public Booking verify(Actor a, long id, Receipt input) {
        a.require("RECIPIENT");
        var lock = bookings.lock(a,id,true,input.version);
        lock.state("COLLECTED");
        var b = lock.booking();
        var now = lock.now();
        var q = amount(b,input.quantity);
        var note = explanation(b,q,input.note);
        BigDecimal donor = db.sql("SELECT donor_qty FROM verification WHERE pickup_id=?").param(id)
            .query(BigDecimal.class).single();
        db.sql("""
            UPDATE verification SET recipient_qty=?,recipient_note=?,recipient_actor=?,recipient_at=?,
                                    version=version+1 WHERE pickup_id=?
            """).param(q).param(note).param(a.id()).param(sql(now)).param(id).update();
        if (donor.compareTo(q) == 0) finish(a,b,q,now,note);
        else {
            bookings.advance(b.id(),"DISPUTED",now);
            events.booking(b.id(),a.id(),"DISPUTED",b.status(),b.quantity(),now,note,
                           "The recorded amounts differ. Review both entries.");
        }
        return bookings.at(a,b.id(),now);
    }

    private void finish(Actor a, Booking b, BigDecimal q, Instant now, String reason) {
        int changed = db.sql("""
            UPDATE verification SET verified_qty=?,verified_at=?,version=version+1
            WHERE pickup_id=? AND verified_at IS NULL
            """).params(q,sql(now),b.pickup().id()).update();
        if (changed != 1) throw conflict("ALREADY_VERIFIED","This pickup is already verified.");
        bookings.advance(b.id(),"VERIFIED",now);
        events.booking(b.id(),a.id(),"VERIFIED",b.status(),q,now,reason,"Both organizations confirmed the quantity.");
    }

    @Transactional
    public Booking propose(Actor a, long id, CorrectionInput input) {
        var lock = bookings.lock(a,id,true,input.version);
        lock.state("DISPUTED");
        var b = lock.booking();
        var now = lock.now();
        var last = b.evidence().latestCorrection();
        if (last != null && last.proposedBy().equals(a.role())) throw forbidden();
        var q = amount(b,input.quantity);
        var reason = note("reason",input.reason);
        db.sql("""
            INSERT INTO correction(pickup_id,revision,quantity,reason,proposed_by,proposer_id,created_at)
            VALUES(?,?,?,?,?,?,?)
            """).params(id,last == null ? 1L : last.revision()+1,q,reason,a.role(),a.id(),sql(now)).update();
        bookings.advance(b.id(),"DISPUTED",now);
        events.booking(b.id(),a.id(),"CORRECTION",b.status(),q,now,reason,"Review a proposed correction.");
        return bookings.at(a,b.id(),now);
    }

    @Transactional
    public Booking accept(Actor a, long id, long revision, Long version) {
        var lock = bookings.lock(a,id,true,version);
        lock.state("DISPUTED");
        var b = lock.booking();
        var now = lock.now();
        var last = b.evidence().latestCorrection();
        if (last == null || last.revision() != revision)
            throw conflict("STALE_REVISION","Review the latest correction.");
        if (last.proposedBy().equals(a.role())) throw forbidden();
        db.sql("UPDATE correction SET accepted_by=?,accepted_at=?,version=version+1 WHERE pickup_id=? AND revision=?")
            .params(a.id(),sql(now),id,revision).update();
        finish(a,b,last.quantity(),now,last.reason());
        return bookings.at(a,b.id(),now);
    }
}
