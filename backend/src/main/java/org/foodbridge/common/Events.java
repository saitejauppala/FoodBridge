package org.foodbridge.common;

import java.math.BigDecimal;
import java.time.Instant;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import static org.foodbridge.common.Rules.sql;

@Component
public class Events {
    private final JdbcClient db;
    public Events(JdbcClient db) { this.db = db; }

    public void listing(long listing, int version, Long actor, String event, String oldState, String state,
                        BigDecimal amount, Instant at, String reason) {
        db.sql("""
            INSERT INTO activity(event_key,actor_id,donor_id,listing_id,event_type,old_state,new_state,
                                 quantity,unit,category,occurred_at,reason)
            SELECT ?,?,donor_id,id,?,?,?,?,unit,category,?,? FROM food_listing WHERE id=?
            """).param("listing-" + listing + "-" + version).param(actor).param(event).param(oldState).param(state)
            .param(amount).param(sql(at)).param(reason).param(listing).update();
    }

    public void booking(long id, Long actor, String kind, String oldState, BigDecimal amount, Instant at,
                        String reason, String message) {
        String key = db.sql("SELECT CONCAT('booking-',id,'-',version) FROM reservation WHERE id=?")
            .param(id).query(String.class).single();
        db.sql("""
            INSERT INTO activity(event_key,actor_id,donor_id,recipient_id,listing_id,reservation_id,pickup_id,
                                 event_type,old_state,new_state,quantity,unit,category,occurred_at,reason)
            SELECT ?,?,l.donor_id,r.recipient_id,l.id,r.id,p.id,?,?,r.status,?,l.unit,l.category,?,?
            FROM reservation r JOIN food_listing l ON r.listing_id=l.id
            LEFT JOIN pickup p ON p.reservation_id=r.id WHERE r.id=?
            """).param(key).param(actor).param(kind).param(oldState).param(amount).param(sql(at)).param(reason)
            .param(id).update();
        db.sql("""
            INSERT INTO notification(account_id,event_key,kind,message,resource,resource_id,created_at)
            SELECT a.id,?,?,?,'RESERVATION',r.id,?
            FROM reservation r JOIN food_listing l ON l.id=r.listing_id
            JOIN account a ON a.organization_id IN (r.recipient_id,l.donor_id)
            WHERE r.id=? AND a.id<>?
            """).params(key,kind,message,sql(at),id,actor == null ? 0L : actor).update();
    }
}
