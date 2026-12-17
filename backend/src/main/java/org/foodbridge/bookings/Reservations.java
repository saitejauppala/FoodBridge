package org.foodbridge.bookings;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;

import com.fasterxml.jackson.annotation.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.foodbridge.access.Actor;
import org.foodbridge.common.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import static org.foodbridge.common.Failure.*;
import static org.foodbridge.common.Rules.*;

@Service
public class Reservations {
    public record Reserve(BigDecimal quantity, String proposedAt, Long termsVersion) {}
    public static class Slot {
        public String action;
        public Long version;
        @JsonSetter(nulls=Nulls.FAIL) public String proposedAt;
    }
    private record Stock(String unit, BigDecimal remaining, Instant deadline, long terms, boolean closed) {}
    private final Bookings bookings;
    private final JdbcClient db;
    private final ObjectMapper json;
    private final TransactionTemplate tx;
    private final Events events;
    private final Clock clock;

    public Reservations(Bookings bookings, JdbcClient db, ObjectMapper json, TransactionTemplate tx,
                        Events events, Clock clock) {
        this.bookings = bookings;
        this.db = db;
        this.json = json;
        this.tx = tx;
        this.events = events;
        this.clock = clock;
    }

    private static String hash(long id, BigDecimal amount, Instant proposed, long terms) {
        String canonical = id + "|" + amount.toPlainString() + "|" + proposed + "|" + terms;
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(canonical.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private Booking replay(long account, String key, String hash) {
        return db.sql("SELECT request_hash,creation_response FROM reservation_request WHERE account_id=? AND request_key=?")
            .params(account,key).query((rs,i) -> {
                if (!hash.equals(rs.getString(1))) throw conflict("KEY_REUSED","Use a fresh key for a different request.");
                String body = rs.getString(2);
                try { return json.readValue(body,Booking.class); }
                catch (Exception ex) { throw new IllegalStateException("Cannot decode the saved booking.", ex); }
            }).optional().orElse(null);
    }

    private String encode(Booking booking) {
        try { return json.writeValueAsString(booking); }
        catch (Exception e) { throw new IllegalStateException("Cannot encode the booking.",e); }
    }

    public Booking reserve(Actor a, long id, String rawKey, Reserve input) {
        a.require("RECIPIENT");
        String key;
        try {
            key = UUID.fromString(rawKey).toString();
            if (!key.equalsIgnoreCase(rawKey)) throw new IllegalArgumentException();
        } catch (IllegalArgumentException | NullPointerException e) {
            throw bad("Idempotency-Key","Send a UUID for this reservation.");
        }
        BigDecimal amount = quantity("quantity",input.quantity,null);
        Instant proposed = time("proposedAt",input.proposedAt);
        long terms = version("termsVersion",input.termsVersion);
        String digest = hash(id,amount,proposed,terms);
        try {
            return tx.execute(s -> {
                Booking saved = replay(a.id(),key,digest);
                if (saved != null) return saved;
                Stock stock = db.sql("""
                    SELECT unit,remaining,deadline,terms_version,closed_at FROM food_listing
                    WHERE id=? AND published_at IS NOT NULL FOR UPDATE
                    """).param(id).query((rs,i) -> new Stock(rs.getString("unit"),rs.getBigDecimal("remaining"),
                        instant(rs,"deadline"),rs.getLong("terms_version"),rs.getTimestamp("closed_at") != null))
                    .optional().orElseThrow(Failure::missing);
                // READ COMMITTED sees the winner even when we waited for its listing lock.
                saved = replay(a.id(),key,digest);
                if (saved != null) return saved;
                Instant now = clock.instant();
                if (stock.closed || !now.isBefore(stock.deadline)) throw conflict("LOT_ENDED","This offer has ended.");
                if (stock.terms != terms) throw conflict("CHANGED_TERMS","Review the updated offer before reserving.");
                quantity("quantity",amount,stock.unit);
                if (stock.remaining.compareTo(amount) < 0) throw stock(stock.remaining.toPlainString() + " " + stock.unit);
                checkSlot(proposed,now,stock.deadline);
                db.sql("UPDATE food_listing SET remaining=remaining-?,updated_at=?,version=version+1 WHERE id=?")
                    .params(amount,sql(now),id).update();
                db.sql("""
                    INSERT INTO reservation(listing_id,recipient_id,quantity,status,proposed_at,proposed_by,created_at,updated_at)
                    VALUES(?,?,?,'RESERVED',?,'RECIPIENT',?,?)
                    """).params(id,a.org(),amount,sql(proposed),sql(now),sql(now)).update();
                long bookingId = db.sql("SELECT LAST_INSERT_ID()").query(Long.class).single();
                Booking created = bookings.at(a,bookingId,now);
                db.sql("""
                    INSERT INTO reservation_request(account_id,request_key,request_hash,reservation_id,creation_response,created_at)
                    VALUES(?,?,?,?,?,?)
                    """).params(a.id(),key,digest,bookingId,encode(created),sql(now)).update();
                events.booking(bookingId,a.id(),"REQUESTED",null,amount,now,null,"Review a new pickup request.");
                return created;
            });
        } catch (DuplicateKeyException race) {
            // Concurrent first use against different lots. The losing stock write has already rolled back.
            Booking saved = tx.execute(s -> replay(a.id(),key,digest));
            if (saved == null) throw race;
            return saved;
        }
    }

    private static void checkSlot(Instant proposed, Instant now, Instant deadline) {
        if (!proposed.isAfter(now) || !proposed.isBefore(deadline))
            throw invalid("proposedAt","Choose a future pickup before the deadline.");
    }

    @Transactional
    public Booking slot(Actor a, long id, Slot input) {
        var lock = bookings.lock(a,id,false,input.version);
        lock.state("RESERVED");
        var b = lock.booking();
        var now = lock.now();
        if (a.role().equals(b.proposedBy())) throw forbidden();
        String action = choice("action",input.action,Set.of("ACCEPT","PROPOSE"));
        if (action.equals("ACCEPT")) {
            if (input.proposedAt != null) throw bad("proposedAt","Accept the current time without a new proposal.");
            if (!now.isBefore(b.proposedAt())) throw conflict("SLOT_PASSED","Propose a new time.");
            db.sql("INSERT INTO pickup(reservation_id,scheduled_at,created_at,updated_at) VALUES(?,?,?,?)")
                .params(id,sql(b.proposedAt()),sql(now),sql(now)).update();
            bookings.advance(id,"PICKUP_CONFIRMED",now);
            events.booking(id,a.id(),"CONFIRMED",b.status(),b.quantity(),now,null,"The pickup time is confirmed.");
        } else {
            Instant proposed = time("proposedAt",input.proposedAt);
            checkSlot(proposed,now,b.listing().deadline());
            if (proposed.equals(b.proposedAt())) throw invalid("proposedAt","Propose a different time.");
            db.sql("UPDATE reservation SET proposed_at=?,proposed_by=? WHERE id=?").params(sql(proposed),a.role(),id).update();
            bookings.advance(id,"RESERVED",now);
            events.booking(id,a.id(),"COUNTERED",b.status(),b.quantity(),now,null,"Review the new pickup time.");
        }
        return bookings.at(a,id,now);
    }

    @Transactional
    public Booking cancel(Actor a, long id, Reason input) {
        var lock = bookings.lock(a,id,false,input.version());
        lock.state("RESERVED","PICKUP_CONFIRMED");
        var now = lock.now();
        var b = lock.booking();
        String reason = note("reason", input.reason());
        db.sql("UPDATE reservation SET cancellation_reason=? WHERE id=?").params(reason,id).update();
        bookings.advance(id,"CANCELLED",now);
        bookings.invalidate(id,now);
        db.sql("""
            UPDATE food_listing SET remaining=remaining+IF(closed_at IS NULL,?,0),version=version+1,updated_at=?
            WHERE id=?
            """).params(b.quantity(),sql(now),b.listing().id()).update();
        if (lock.withdrawn()) {
            int version = db.sql("SELECT version FROM food_listing WHERE id=?").param(b.listing().id()).query(Integer.class).single();
            events.listing(b.listing().id(),version,a.id(),"WITHDRAWN","CLOSED","CLOSED",b.quantity(),now,reason);
        }
        events.booking(id,a.id(),"CANCELLED",b.status(),b.quantity(),now,reason,"The pickup was cancelled.");
        return bookings.at(a,id,now);
    }
}
