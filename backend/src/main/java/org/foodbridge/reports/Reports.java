package org.foodbridge.reports;

import java.math.BigDecimal;
import java.time.*;
import java.util.*;

import org.foodbridge.access.Actor;
import org.foodbridge.bookings.Bookings;
import org.foodbridge.common.Filters;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static org.foodbridge.common.Failure.invalid;
import static org.foodbridge.common.Rules.*;

@Service
public class Reports {
    public record Impact(Instant from, Instant to, List<ImpactRow> rows) {}
    public record ImpactRow(String unit, BigDecimal listedQty, BigDecimal reservedQty, BigDecimal collectedQty,
                            BigDecimal verifiedQty, BigDecimal expiredQty, BigDecimal shortfallQty,
                            BigDecimal disputedQty, long disputedPickups, long completedPickups,
                            BigDecimal avgMinutesToCollection) {}

    private final JdbcClient db;
    private final Clock clock;
    public Reports(JdbcClient db, Clock clock) { this.db = db; this.clock = clock; }

    // The booking branch has at most one pickup and one verification per reservation.
    // Inventory is a separate stream. Neither corrections nor notices multiply amounts.
    private static final String BOOKING_EVENTS = """
            SELECT unit,'reserved' stage,created_at moment,quantity qty,0 loss,NULL micros FROM scoped
            UNION ALL SELECT unit,'collected',collected_at,donor_qty,0,NULL FROM scoped WHERE collected_at IS NOT NULL
            UNION ALL SELECT unit,'disputed',collected_at,quantity,0,NULL FROM scoped WHERE effective='DISPUTED'
            UNION ALL SELECT unit,'verified',verified_at,verified_qty,quantity-verified_qty,
                             TIMESTAMPDIFF(MICROSECOND,published_at,collected_at)
                      FROM scoped WHERE verified_at IS NOT NULL
        """;
    private static final String INVENTORY_EVENTS = """
            UNION ALL SELECT unit,'listed',published_at,quantity,0,NULL FROM inventory
            UNION ALL SELECT unit,'expired',deadline,expired_stock+remaining,0,NULL FROM inventory
                      WHERE closed_at IS NULL AND deadline<=:now AND expired_stock+remaining>0
            UNION ALL SELECT unit,'expired',deadline,quantity,0,NULL FROM scoped WHERE effective='EXPIRED'
        """;
    private static final String TOTALS = """
        SELECT unit,
            SUM(IF(stage='listed',qty,0)) listed,
            SUM(IF(stage='reserved',qty,0)) reserved_qty,
            SUM(IF(stage='collected',qty,0)) collected,
            SUM(IF(stage='verified',qty,0)) verified,
            SUM(IF(stage='expired',qty,0)) expired,
            SUM(loss) shortfall,
            SUM(IF(stage='disputed',qty,0)) disputed,
            SUM(stage='disputed') disputed_count,
            SUM(stage='verified') completed_count,
            ROUND(AVG(micros)/60000000,1) minutes_avg
        FROM stages WHERE moment>=:start AND moment<:end GROUP BY unit ORDER BY unit
        """;

    @Transactional(readOnly=true)
    public Impact impact(Actor a, Filters f) {
        a.member();
        Instant from = time("from",f.get("from"));
        Instant to = time("to",f.get("to"));
        if (!from.isBefore(to) || Duration.between(from,to).compareTo(Duration.ofDays(366))>0)
            throw invalid("to","Choose an end after the start, within 366 days.");
        boolean inventory = a.donor() && !f.has("status");
        Map<String,Object> args = new HashMap<>();
        args.put("org",a.org());
        args.put("donor",a.donor());
        args.put("start",sql(from));
        args.put("end",sql(to));
        args.put("now",sql(clock.instant()));
        String scope = a.donor() ? "l.donor_id=:org" : "r.recipient_id=:org";
        String category = "";
        if (f.has("category")) {
            args.put("category",f.one("category",CATEGORIES));
            category = " AND l.category=:category";
        }
        String status = "";
        if (f.has("status")) {
            args.put("status",f.one("status",STATUSES));
            status = " AND (" + Bookings.EFFECTIVE + ")=:status";
        }
        String query = """
            WITH scoped AS (
                SELECT l.unit,l.deadline,l.published_at,r.created_at,r.quantity,p.collected_at,
                       CASE WHEN :donor OR v.recipient_at IS NOT NULL THEN v.donor_qty ELSE 0 END donor_qty,
                       v.verified_at,v.verified_qty,
            """ + Bookings.EFFECTIVE + """
                  effective
                FROM reservation r JOIN food_listing l ON l.id=r.listing_id
                LEFT JOIN pickup p ON p.reservation_id=r.id LEFT JOIN verification v ON v.pickup_id=p.id
                WHERE
            """ + scope + category + status + "), ";
        if (inventory) query += """
            inventory AS (SELECT l.* FROM food_listing l WHERE l.donor_id=:org AND l.published_at IS NOT NULL
            """ + category + "), ";
        query += "stages AS (" + BOOKING_EVENTS + (inventory ? INVENTORY_EVENTS : "") + ") " + TOTALS;
        var rows = db.sql(query).params(args).query((r,i) -> new ImpactRow(r.getString("unit"),
            inventory ? r.getBigDecimal("listed") : null,r.getBigDecimal("reserved_qty"),
            r.getBigDecimal("collected"),r.getBigDecimal("verified"),inventory ? r.getBigDecimal("expired") : null,
            r.getBigDecimal("shortfall"),r.getBigDecimal("disputed"),r.getLong("disputed_count"),
            r.getLong("completed_count"),r.getBigDecimal("minutes_avg"))).list();
        return new Impact(from,to,rows);
    }

    private static String cell(Object value) {
        if (value == null) return "";
        String text = value instanceof BigDecimal n ? n.toPlainString() : value.toString();
        if (value instanceof String && !text.isEmpty() && "=+-@\t\r\n".indexOf(text.charAt(0))>=0) text = "'" + text;
        return "\"" + text.replace("\"","\"\"") + "\"";
    }

    public static String csv(Impact report) {
        var out = new StringBuilder("unit,listedQty,reservedQty,collectedQty,verifiedQty,expiredQty,shortfallQty,"
            + "disputedQty,disputedPickups,completedPickups,avgMinutesToCollection\r\n");
        for (var row : report.rows) {
            var line = new StringJoiner(",");
            for (Object value : new Object[]{row.unit,row.listedQty,row.reservedQty,row.collectedQty,row.verifiedQty,
                    row.expiredQty,row.shortfallQty,row.disputedQty,row.disputedPickups,row.completedPickups,
                    row.avgMinutesToCollection}) line.add(cell(value));
            out.append(line).append("\r\n");
        }
        return out.toString();
    }
}
