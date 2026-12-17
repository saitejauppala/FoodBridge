package org.foodbridge.inbox;

import java.math.BigDecimal;
import java.time.*;
import org.foodbridge.bookings.Bookings;
import org.foodbridge.common.Events;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import static org.foodbridge.common.Rules.*;

@Component
public class Jobs {
    private final JdbcClient db;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final Events events;
    private final Bookings bookings;
    private final boolean enabled;

    public Jobs(JdbcClient db, Clock clock, TransactionTemplate tx, Events events, Bookings bookings,
                @Value("${foodbridge.jobs}") boolean enabled) {
        this.db = db;
        this.clock = clock;
        this.tx = tx;
        this.events = events;
        this.bookings = bookings;
        this.enabled = enabled;
    }

    @Scheduled(cron="0 * * * * *",zone="UTC")
    public void expiryTick() { if (enabled) expire(); }

    @Scheduled(cron="0 * * * * *",zone="UTC")
    public void urgentTick() { if (enabled) urgent(); }

    public void expire() {
        var ids = db.sql("""
            SELECT id FROM food_listing WHERE processed_at IS NULL AND deadline<=? AND published_at IS NOT NULL
            ORDER BY deadline,id LIMIT 50
            """).param(sql(clock.instant())).query(Long.class).list();
        for (long id : ids) tx.executeWithoutResult(s -> expireLot(id));
    }

    private record Lot(BigDecimal unallocated, Instant deadline, int version, boolean closed) {}
    private record Held(long id, BigDecimal quantity, String status) {}

    private void expireLot(long id) {
        Lot lot = db.sql("""
            SELECT remaining,deadline,version,closed_at FROM food_listing
            WHERE id=? AND processed_at IS NULL AND published_at IS NOT NULL FOR UPDATE
            """).param(id).query((r,i) -> new Lot(r.getBigDecimal(1),instant(r,"deadline"),r.getInt(3),
                                                   r.getTimestamp(4)!=null)).optional().orElse(null);
        var now = clock.instant();
        if (lot == null || now.isBefore(lot.deadline)) return;
        var held = db.sql("""
            SELECT id,quantity,status FROM reservation WHERE listing_id=?
            AND status IN ('RESERVED','PICKUP_CONFIRMED') ORDER BY id LIMIT 100 FOR UPDATE
            """).param(id).query((r,i) -> new Held(r.getLong(1),r.getBigDecimal(2),r.getString(3))).list();
        if (lot.unallocated.signum() > 0 && !lot.closed) {
            events.listing(id,lot.version+1,null,"EXPIRED","AVAILABLE","EXPIRED",lot.unallocated,lot.deadline,null);
            db.sql("""
                INSERT INTO notification(account_id,event_key,kind,message,resource,resource_id,created_at)
                SELECT a.id,CONCAT('stock-expiry-',l.id),'EXPIRED','Unreserved stock expired.','LISTING',l.id,l.deadline
                FROM food_listing l JOIN account a ON a.organization_id=l.donor_id WHERE l.id=?
                """).param(id).update();
        }
        for (Held h : held) {
            db.sql("UPDATE reservation SET status='EXPIRED',version=version+1,updated_at=? WHERE id=?")
                .params(sql(lot.deadline),h.id).update();
            bookings.invalidate(h.id,now);
            events.booking(h.id,null,"EXPIRED",h.status,h.quantity,lot.deadline,null,"The pickup deadline passed.");
        }
        db.sql("""
            UPDATE food_listing SET expired_stock=expired_stock+remaining,remaining=0,processed_at=?,
                                    updated_at=GREATEST(updated_at,deadline),version=version+1 WHERE id=?
            """).param(held.size() == 100 ? null : sql(now)).param(id).update();
    }

    public void urgent() {
        tx.executeWithoutResult(s -> {
            var now = clock.instant();
            db.sql("""
                INSERT INTO notification(account_id,event_key,kind,message,resource,resource_id,created_at)
                SELECT a.id,CONCAT('urgent-',l.id),'URGENT','Nearby food has two hours or less left for pickup.',
                       'LISTING',l.id,?
                FROM food_listing l JOIN organization o ON o.area=l.area AND o.type='RECIPIENT' AND o.decision='APPROVED'
                JOIN account a ON a.organization_id=o.id AND a.active=TRUE
                LEFT JOIN notification n ON n.account_id=a.id AND n.event_key=CONCAT('urgent-',l.id)
                WHERE l.published_at IS NOT NULL AND l.closed_at IS NULL AND l.remaining>0 AND l.deadline>?
                  AND l.deadline<=? AND n.id IS NULL
                ORDER BY l.deadline,l.id,a.id LIMIT 500
                ON DUPLICATE KEY UPDATE read_at=notification.read_at
                """).params(sql(now),sql(now),sql(now.plusSeconds(7200))).update();
        });
    }
}
