package org.foodbridge.bookings;

import java.sql.*;
import java.time.*;
import java.util.*;

import org.foodbridge.access.Actor;
import org.foodbridge.common.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static org.foodbridge.bookings.Booking.*;
import static org.foodbridge.common.Failure.*;
import static org.foodbridge.common.Rules.*;

@Service
public class Bookings {
    public static final String EFFECTIVE = """
        CASE WHEN r.status IN ('RESERVED','PICKUP_CONFIRMED') AND l.deadline<=:now
             THEN 'EXPIRED' ELSE r.status END
        """;
    private static final String BASE = " FROM reservation r JOIN food_listing l ON r.listing_id=l.id ";
    private static final String PROJECTION = """
        SELECT r.*,l.name,l.category,l.unit,l.prepared_at,l.best_before,l.deadline,l.storage,l.allergens,l.area,
               d.name donor,u.name recipient,p.id pickup_id,p.scheduled_at,p.collected_at,
               IF(r.status='PICKUP_CONFIRMED' AND l.deadline>:now,l.address,NULL) address,
               IF(r.status='PICKUP_CONFIRMED' AND l.deadline>:now,IF(:donor,u.contact,d.contact),NULL) contact,
               IF(:donor OR v.recipient_qty IS NOT NULL,v.donor_qty,NULL) donor_qty,
               IF(:donor OR v.recipient_qty IS NOT NULL,v.donor_note,NULL) donor_note,
               v.recipient_qty,v.recipient_note,v.verified_qty,v.verified_at,
               c.revision,c.proposed_by corrected_by,c.quantity correction_qty,c.reason,c.created_at corrected_at,
               c.accepted_at,
        """ + EFFECTIVE + " effective " + BASE + """
        JOIN organization d ON d.id=l.donor_id JOIN organization u ON u.id=r.recipient_id
        LEFT JOIN pickup p ON p.reservation_id=r.id
        LEFT JOIN verification v ON v.pickup_id=p.id
        LEFT JOIN correction c ON c.pickup_id=p.id AND c.revision=(
            SELECT MAX(c2.revision) FROM correction c2 WHERE c2.pickup_id=p.id)
        """;

    private final JdbcClient db;
    private final Clock clock;
    public Bookings(JdbcClient db, Clock clock) { this.db = db; this.clock = clock; }

    private static String scope(Actor a) {
        a.member();
        return a.donor() ? " WHERE l.donor_id=:org" : " WHERE r.recipient_id=:org";
    }

    private Booking project(Actor a, ResultSet rs, Instant now) throws SQLException {
        var food = new BookedFood(rs.getLong("listing_id"),rs.getString("name"),rs.getString("category"),
            rs.getString("unit"),instant(rs,"prepared_at"),instant(rs,"best_before"),instant(rs,"deadline"),
            rs.getString("storage"),List.of(rs.getString("allergens").split(",")),rs.getString("area"));
        var pickup = rs.getObject("pickup_id") == null ? null :
            new Pickup(rs.getLong("pickup_id"),instant(rs,"scheduled_at"),instant(rs,"collected_at"));
        var last = rs.getObject("revision") == null ? null :
            new Correction(rs.getLong("revision"),rs.getString("corrected_by"),rs.getBigDecimal("correction_qty"),
                           rs.getString("reason"),instant(rs,"corrected_at"),instant(rs,"accepted_at"));
        var evidence = rs.getObject("donor_qty") == null ? null :
            new Evidence(rs.getBigDecimal("donor_qty"),rs.getString("donor_note"),rs.getBigDecimal("recipient_qty"),
                         rs.getString("recipient_note"),last,rs.getBigDecimal("verified_qty"),instant(rs,"verified_at"));
        var status = rs.getString("effective");
        var proposed = instant(rs,"proposed_at");
        var proposer = rs.getString("proposed_by");
        return new Booking(rs.getLong("id"),food,rs.getString("donor"),rs.getString("recipient"),
            rs.getBigDecimal("quantity"),status,proposed,proposer,pickup,rs.getString("address"),
            rs.getString("contact"),evidence,rs.getString("cancellation_reason"),
            Booking.actions(a,status,proposer,proposed,now,last),instant(rs,"created_at"),instant(rs,"updated_at"),
            rs.getInt("version"));
    }

    public Booking get(Actor a, long id) { return at(a,id,clock.instant()); }

    Booking at(Actor a, long id, Instant now) {
        return db.sql(PROJECTION + scope(a) + " AND r.id=:id").param("org",a.org()).param("id",id)
            .param("now",sql(now)).param("donor",a.donor()).query((rs,i) -> project(a,rs,now))
            .optional().orElseThrow(Failure::missing);
    }

    @Transactional(readOnly=true)
    public Page<Booking> list(Actor a, Filters f) {
        return list(a,f,false);
    }

    @Transactional(readOnly=true)
    public Page<Booking> disputes(Actor a, Filters f) {
        a.require("DONOR");
        return list(a,f,true);
    }

    private Page<Booking> list(Actor a, Filters f, boolean disputes) {
        Instant now = clock.instant();
        var where = scope(a);
        Map<String,Object> args = new HashMap<>();
        args.put("org",a.org());
        args.put("now",sql(now));
        if (disputes) {
            where += """
                 AND r.status IN ('DISPUTED','VERIFIED') AND EXISTS (
                    SELECT 1 FROM pickup dp JOIN verification dv ON dv.pickup_id=dp.id
                    WHERE dp.reservation_id=r.id AND dv.donor_qty<>dv.recipient_qty
                """;
            Instant from=f.has("from") ? time("from",f.get("from")) : null;
            Instant to=f.has("to") ? time("to",f.get("to")) : null;
            if (from!=null && to!=null && !from.isBefore(to)) throw bad("to","Choose an end after the start.");
            if (from!=null) { where+=" AND dv.recipient_at>=:from"; args.put("from",sql(from)); }
            if (to!=null) { where+=" AND dv.recipient_at<:to"; args.put("to",sql(to)); }
            where+=")";
        }
        if (f.has("listingId")) {
            where += " AND r.listing_id=:listing";
            args.put("listing",id(f.get("listingId")));
        }
        if (f.has("status")) {
            where += " AND (" + EFFECTIVE + ")=:status";
            args.put("status",f.one("status",disputes ? Set.of("DISPUTED","VERIFIED") : STATUSES));
        }
        long total = db.sql("SELECT COUNT(*)" + BASE + where).params(args).query(Long.class).single();
        var items = db.sql(PROJECTION + where + " ORDER BY r.updated_at DESC,r.id DESC LIMIT :size OFFSET :offset")
            .params(args).param("donor",a.donor()).param("size",f.size).param("offset",f.offset())
            .query((rs,i) -> project(a,rs,now)).list();
        return new Page<>(items,f.page,f.size,total);
    }

    @Transactional(readOnly=true)
    public Page<Correction> corrections(Actor a, long id, Filters f) {
        var b=get(a,id);
        if (b.pickup()==null) return new Page<>(List.of(),f.page,f.size,0);
        long pickup=b.pickup().id();
        long total=db.sql("SELECT COUNT(*) FROM correction WHERE pickup_id=?").param(pickup).query(Long.class).single();
        var items=db.sql("SELECT * FROM correction WHERE pickup_id=? ORDER BY revision DESC LIMIT ? OFFSET ?")
            .params(pickup,f.size,f.offset()).query((r,i)->new Correction(r.getLong("revision"),r.getString("proposed_by"),
                r.getBigDecimal("quantity"),r.getString("reason"),instant(r,"created_at"),instant(r,"accepted_at"))).list();
        return new Page<>(items,f.page,f.size,total);
    }

    record Locked(Booking booking, Instant now, boolean withdrawn) {
        void state(String... allowed) {
            if (!List.of(allowed).contains(booking.status())) throw conflict("INVALID_STATE","This action is no longer available.");
        }
    }

    // Resolve membership without locks, then take every row in the same order for all transitions.
    Locked lock(Actor a, long id, boolean byPickup, Long version) {
        record Keys(long listing, long reservation) {}
        String lookup = "SELECT l.id,r.id" + BASE + (byPickup ? " JOIN pickup p ON p.reservation_id=r.id " : "")
            + scope(a) + (byPickup ? " AND p.id=:id" : " AND r.id=:id");
        Keys keys = db.sql(lookup).param("org",a.org()).param("id",id)
            .query((rs,i) -> new Keys(rs.getLong(1),rs.getLong(2))).optional().orElseThrow(Failure::missing);
        boolean closed = db.sql("SELECT closed_at IS NOT NULL FROM food_listing WHERE id=? FOR UPDATE")
            .param(keys.listing).query(Boolean.class).single();
        int current = db.sql("SELECT version FROM reservation WHERE id=? FOR UPDATE")
            .param(keys.reservation).query(Integer.class).single();
        checkVersion(version,current);
        db.sql("SELECT id FROM pickup WHERE reservation_id=? FOR UPDATE").param(keys.reservation)
            .query(Long.class).optional().ifPresent(p -> db.sql("SELECT id FROM verification WHERE pickup_id=? FOR UPDATE")
                .param(p).query(Long.class).optional());
        var now = clock.instant();
        return new Locked(at(a,keys.reservation,now),now,closed);
    }

    void advance(long id, String state, Instant at) {
        db.sql("UPDATE reservation SET status=?,version=version+1,updated_at=? WHERE id=?")
            .params(state,sql(at),id).update();
    }

    public void invalidate(long reservationId, Instant now) {
        db.sql("""
            UPDATE pickup SET code_digest=NULL,expires_at=NULL,updated_at=?,version=version+1
            WHERE reservation_id=?
            """).params(sql(now),reservationId).update();
    }
}
