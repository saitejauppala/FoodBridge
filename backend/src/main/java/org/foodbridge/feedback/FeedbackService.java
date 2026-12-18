package org.foodbridge.feedback;

import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.foodbridge.access.Actor;
import org.foodbridge.common.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static org.foodbridge.common.Failure.*;
import static org.foodbridge.common.Rules.*;

@Service
public class FeedbackService {
    public record FeedbackInput(Integer foodQuality, Integer taste, Integer freshness, Integer packaging,
                                Integer quantityAccuracy, Integer pickupCoordination, Integer overall, String comments) {}
    public record ResponseInput(String response) {}
    public record FeedbackView(long id, long pickupId, long reservationId, long listingId, String listingName,
                               long donorId, String donorName, String recipientName,
                               Integer foodQuality, Integer taste, Integer freshness, Integer packaging,
                               Integer quantityAccuracy, Integer pickupCoordination, int overall, String comments,
                               Instant createdAt, String donorResponse, Instant respondedAt) {}
    public record CategoryAverage(String category, long count, BigDecimal average) {}
    public record RatingCount(int rating, long count) {}
    public record FeedbackSummary(long total, BigDecimal overallAverage, List<RatingCount> distribution,
                                  List<CategoryAverage> categories) {}
    private record Owner(long reservation, long listing, long donor, String donorName, String recipientName,
                         String listingName, String status, Instant collected, Instant received) {}

    private static final String JOINS = """
        FROM pickup p JOIN reservation r ON r.id=p.reservation_id
        JOIN food_listing l ON l.id=r.listing_id
        JOIN organization d ON d.id=l.donor_id JOIN organization u ON u.id=r.recipient_id
        LEFT JOIN verification v ON v.pickup_id=p.id
        """;
    private final FeedbackRepository repository;
    private final JdbcClient db;
    private final Clock clock;
    public FeedbackService(FeedbackRepository repository, JdbcClient db, Clock clock) {
        this.repository=repository; this.db=db; this.clock=clock;
    }

    private String scope(Actor a) {
        a.member();
        return a.donor() ? "l.donor_id=:org" : "r.recipient_id=:org";
    }

    private Owner owner(Actor a, long pickup) {
        return db.sql("""
            SELECT r.id reservation,l.id listing,l.donor_id,d.name donor,u.name recipient,l.name,
                   r.status,p.collected_at,v.recipient_at
            """ + JOINS + " WHERE p.id=:pickup AND " + scope(a)).param("pickup",pickup).param("org",a.org())
            .query((r,i)->new Owner(r.getLong("reservation"),r.getLong("listing"),r.getLong("donor_id"),
                r.getString("donor"),r.getString("recipient"),r.getString("name"),r.getString("status"),
                instant(r,"collected_at"),instant(r,"recipient_at"))).optional().orElseThrow(Failure::missing);
    }

    private FeedbackView view(Feedback f, Owner o) {
        return new FeedbackView(f.id,f.pickupId,o.reservation,o.listing,o.listingName,o.donor,o.donorName,o.recipientName,
            f.foodQuality,f.taste,f.freshness,f.packaging,f.quantityAccuracy,f.pickupCoordination,f.overall,
            f.comments,f.createdAt,f.donorResponse,f.respondedAt);
    }

    private Integer rating(String field, Integer value) {
        if (value!=null && (value<1 || value>5)) throw invalid(field,"Choose 1 to 5 stars or Not applicable.");
        return value;
    }

    @Transactional
    public FeedbackView submit(Actor a, long pickup, FeedbackInput input) {
        a.require("RECIPIENT");
        owner(a,pickup); // Check ownership before acquiring any lock.
        // Serialize submissions for this handover. The unique key also protects the invariant in the database.
        db.sql("SELECT id FROM pickup WHERE id=? FOR UPDATE").param(pickup).query(Long.class).single();
        var o=owner(a,pickup);
        if (o.collected==null || o.received==null || !Set.of("DISPUTED","VERIFIED").contains(o.status))
            throw conflict("FEEDBACK_NOT_ELIGIBLE","Record your receipt before leaving optional feedback.");
        if (repository.existsByPickupId(pickup)) throw conflict("FEEDBACK_EXISTS","Feedback has already been submitted for this handover.");
        var f=new Feedback();
        f.pickupId=pickup; f.recipientActor=a.id(); f.createdAt=clock.instant();
        f.foodQuality=rating("foodQuality",input.foodQuality());
        f.taste=rating("taste",input.taste()); f.freshness=rating("freshness",input.freshness());
        f.packaging=rating("packaging",input.packaging());
        f.quantityAccuracy=rating("quantityAccuracy",input.quantityAccuracy());
        f.pickupCoordination=rating("pickupCoordination",input.pickupCoordination());
        if (input.overall()==null) throw bad("overall","Choose your overall experience rating.");
        f.overall=rating("overall",input.overall());
        f.comments=input.comments()==null ? null : text("comments",input.comments(),0,2000);
        if ("".equals(f.comments)) f.comments=null;
        return view(repository.saveAndFlush(f),o);
    }

    @Transactional(readOnly=true)
    public Page<FeedbackView> list(Actor a, Filters filters) {
        String where=" WHERE " + scope(a);
        var args=new HashMap<String,Object>(); args.put("org",a.org());
        if (filters.has("pickupId")) {
            long pickup=id(filters.get("pickupId"));
            owner(a,pickup);
            where+=" AND p.id=:pickup"; args.put("pickup",pickup);
        }
        String from=JOINS + " JOIN handover_feedback f ON f.pickup_id=p.id" + where;
        long total=db.sql("SELECT COUNT(*) " + from).params(args).query(Long.class).single();
        var ids=db.sql("SELECT f.id " + from + " ORDER BY f.created_at DESC,f.id DESC LIMIT :size OFFSET :offset")
            .params(args).param("size",filters.size).param("offset",filters.offset()).query(Long.class).list();
        var items=ids.stream().map(id->{var f=repository.findById(id).orElseThrow(Failure::missing);
            return view(f,owner(a,f.pickupId));}).toList();
        return new Page<>(items,filters.page,filters.size,total);
    }

    @Transactional
    public FeedbackView respond(Actor a, long id, ResponseInput input) {
        a.require("DONOR");
        // Scope the ID before locking, so unrelated feedback is never exposed.
        long pickup=db.sql("SELECT f.pickup_id " + JOINS +
            " JOIN handover_feedback f ON f.pickup_id=p.id WHERE f.id=:id AND " + scope(a))
            .param("id",id).param("org",a.org()).query(Long.class).optional().orElseThrow(Failure::missing);
        var o=owner(a,pickup);
        var f=repository.lockById(id).orElseThrow(Failure::missing);
        if (f.donorResponse!=null) throw conflict("RESPONSE_EXISTS","A donor response is already recorded.");
        f.donorResponse=text("response",input.response(),1,2000);
        f.responseActor=a.id(); f.respondedAt=clock.instant();
        return view(repository.saveAndFlush(f),o);
    }

    @Transactional(readOnly=true)
    public FeedbackSummary summary(Actor a) {
        a.require("DONOR");
        String from=JOINS + " JOIN handover_feedback f ON f.pickup_id=p.id WHERE " + scope(a);
        var categories=new ArrayList<CategoryAverage>();
        String[][] columns={{"foodQuality","food_quality"},{"taste","taste"},{"freshness","freshness"},
            {"packaging","packaging"},{"quantityAccuracy","quantity_accuracy"},
            {"pickupCoordination","pickup_coordination"},{"overall","overall"}};
        for (var column:columns) categories.add(db.sql("SELECT COUNT(f."+column[1]+"),AVG(f."+column[1]+") " + from)
            .param("org",a.org()).query((r,i)->new CategoryAverage(column[0],r.getLong(1),r.getBigDecimal(2))).single());
        var counts=db.sql("SELECT f.overall,COUNT(*) " + from + " GROUP BY f.overall").param("org",a.org())
            .query((r,i)->new RatingCount(r.getInt(1),r.getLong(2))).list();
        var distribution=new ArrayList<RatingCount>();
        for (int star=1;star<=5;star++) {
            int value=star;
            distribution.add(counts.stream().filter(c->c.rating()==value).findFirst().orElse(new RatingCount(value,0)));
        }
        var overall=categories.getLast();
        return new FeedbackSummary(overall.count(),overall.average(),distribution,categories);
    }
}
