package org.foodbridge.listings;

import java.math.BigDecimal;
import java.sql.*;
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
public class Listings {
    public sealed interface Detail permits Offer, OwnListing {}
    public record Offer(long id, String donorName, String name, String category, BigDecimal remaining,
                        String unit, Instant preparedAt, Instant bestBefore, Instant deadline, String storage,
                        List<String> allergens, String area, int termsVersion) implements Detail {}
    public record OwnListing(long id, String name, String category, BigDecimal quantity, String unit,
                             Instant preparedAt, Instant bestBefore, Instant deadline, String storage,
                             List<String> allergens, String area, String address, BigDecimal remaining,
                             String state, Instant publishedAt, Instant updatedAt, int version,
                             int termsVersion) implements Detail {
        Food food() { return new Food(name,category,quantity,unit,preparedAt,bestBefore,deadline,
                                      storage,allergens,area,address); }
    }

    private static final String LIVE = """
        l.published_at IS NOT NULL AND l.closed_at IS NULL AND l.deadline>:now AND l.remaining>0
        """;
    private static final String STATE = """
        CASE WHEN l.closed_at IS NOT NULL THEN 'CLOSED'
             WHEN l.published_at IS NULL THEN 'DRAFT'
             WHEN l.deadline<=:now THEN
                IF(l.remaining>0 OR l.expired_stock>0 OR EXISTS (
                    SELECT 1 FROM reservation e WHERE e.listing_id=l.id
                    AND e.status IN ('RESERVED','PICKUP_CONFIRMED','EXPIRED')), 'EXPIRED','CLOSED')
             WHEN l.remaining=0 THEN 'ALLOCATED' ELSE 'AVAILABLE' END
        """;
    private static final String OWN = "SELECT l.*," + STATE + " effective FROM food_listing l WHERE l.donor_id=:org";
    private static final String OFFERS = """
        SELECT l.id,o.name donor,l.name,l.category,l.remaining,l.unit,l.prepared_at,l.best_before,
               l.deadline,l.storage,l.allergens,l.area,l.terms_version
        FROM food_listing l JOIN organization o ON o.id=l.donor_id WHERE
        """ + LIVE;
    private final JdbcClient db;
    private final Events events;
    private final Clock clock;

    public Listings(JdbcClient db, Events events, Clock clock) {
        this.db = db;
        this.events = events;
        this.clock = clock;
    }

    private static OwnListing own(ResultSet r, int row) throws SQLException {
        String state = r.getString("effective");
        return new OwnListing(r.getLong("id"), r.getString("name"), r.getString("category"),
            r.getBigDecimal("quantity"),r.getString("unit"),instant(r,"prepared_at"),instant(r,"best_before"),
            instant(r,"deadline"),r.getString("storage"),List.of(r.getString("allergens").split(",")),
            r.getString("area"),r.getString("address"),state.equals("EXPIRED") ? BigDecimal.ZERO :
            r.getBigDecimal("remaining"), state, instant(r,"published_at"),instant(r,"updated_at"),
            r.getInt("version"),r.getInt("terms_version"));
    }

    private static Offer offer(ResultSet r, int row) throws SQLException {
        return new Offer(r.getLong("id"),r.getString("donor"),r.getString("name"),r.getString("category"),
            r.getBigDecimal("remaining"),r.getString("unit"),instant(r,"prepared_at"),instant(r,"best_before"),
            instant(r,"deadline"),r.getString("storage"),List.of(r.getString("allergens").split(",")),
            r.getString("area"),r.getInt("terms_version"));
    }

    private OwnListing getOwn(Actor a, long id, Instant now) {
        return db.sql(OWN + " AND l.id=:id").param("org",a.org()).param("id",id).param("now",sql(now))
            .query(Listings::own).optional().orElseThrow(Failure::missing);
    }

    public Detail get(Actor a, long id) {
        a.member();
        Instant now = clock.instant();
        if (a.donor()) return getOwn(a,id,now);
        return db.sql(OFFERS + " AND l.id=:id").param("id",id).param("now",sql(now))
            .query(Listings::offer).optional().orElseThrow(Failure::missing);
    }

    private static Map<String,Object> values(Food food, Instant now) {
        Map<String,Object> args = new HashMap<>();
        args.put("name",food.name());
        args.put("category",food.category());
        args.put("qty",food.quantity());
        args.put("unit",food.unit());
        args.put("prepared",sql(food.preparedAt()));
        args.put("best",sql(food.bestBefore()));
        args.put("deadline",sql(food.deadline()));
        args.put("storage",food.storage());
        args.put("allergens",String.join(",",food.allergens()));
        args.put("area",food.area());
        args.put("address",food.address());
        args.put("now",sql(now));
        return args;
    }

    @Transactional
    public OwnListing create(Actor a, Food.Input input) {
        a.require("DONOR");
        Instant now = clock.instant();
        var food = input.merge(null,now);
        db.sql("""
            INSERT INTO food_listing(donor_id,name,category,quantity,unit,prepared_at,best_before,deadline,
                                     storage,allergens,area,address,created_at,updated_at)
            VALUES(:org,:name,:category,:qty,:unit,:prepared,:best,:deadline,:storage,:allergens,:area,:address,:now,:now)
            """).params(values(food,now)).param("org",a.org()).update();
        long id = db.sql("SELECT LAST_INSERT_ID()").query(Long.class).single();
        return result(a,id,now,"DRAFTED",null,food.quantity(),null);
    }

    private Instant lock(Actor a, long id, Long version) {
        a.require("DONOR");
        int current = db.sql("SELECT version FROM food_listing WHERE id=? AND donor_id=? FOR UPDATE")
            .params(id,a.org()).query(Integer.class).optional().orElseThrow(Failure::missing);
        checkVersion(version,current);
        return clock.instant();
    }

    private OwnListing result(Actor a, long id, Instant now, String event, String old,
                              BigDecimal qty, String reason) {
        var lot = getOwn(a,id,now);
        events.listing(id,lot.version,a.id(),event,old,lot.state,qty,now,reason);
        return lot;
    }

    @Transactional
    public OwnListing edit(Actor a, long id, Food.Patch input) {
        Instant now = lock(a,id,input.version);
        var old = getOwn(a,id,now);
        if (!Set.of("DRAFT","AVAILABLE").contains(old.state)
            || db.sql("SELECT EXISTS(SELECT 1 FROM reservation WHERE listing_id=?)").param(id).query(Boolean.class).single())
            throw conflict("LOCKED_TERMS", "Only open lots without booking history can be edited.");
        var food = input.merge(old.food(),now);
        db.sql("""
            UPDATE food_listing SET name=:name,category=:category,quantity=:qty,unit=:unit,
                prepared_at=:prepared,best_before=:best,deadline=:deadline,storage=:storage,allergens=:allergens,
                area=:area,address=:address,remaining=IF(published_at IS NULL,0,:qty),updated_at=:now,
                version=version+1,terms_version=terms_version+IF(published_at IS NULL,0,1) WHERE id=:id
            """).params(values(food,now)).param("id",id).update();
        return result(a,id,now,"EDITED",old.state,food.quantity(),null);
    }

    @Transactional
    public OwnListing publish(Actor a, long id, Long version) {
        Instant now = lock(a,id,version);
        var old = getOwn(a,id,now);
        if (!old.state.equals("DRAFT")) throw conflict("NOT_DRAFT", "Only a draft can be published.");
        old.food().validateTimes(now);
        db.sql("UPDATE food_listing SET published_at=?,remaining=quantity,updated_at=?,version=version+1 WHERE id=?")
            .params(sql(now),sql(now),id).update();
        return result(a,id,now,"PUBLISHED","DRAFT",old.quantity,null);
    }

    @Transactional
    public OwnListing close(Actor a, long id, Reason input) {
        Instant now = lock(a,id,input.version());
        String reason = note("reason",input.reason());
        var old = getOwn(a,id,now);
        if (Set.of("CLOSED","EXPIRED").contains(old.state)) throw conflict("LOT_ENDED","This lot has ended.");
        db.sql("UPDATE food_listing SET closed_at=?,close_reason=?,remaining=0,updated_at=?,version=version+1 WHERE id=?")
            .params(sql(now),reason,sql(now),id).update();
        return result(a,id,now,"WITHDRAWN",old.state,old.remaining,reason);
    }

    private static String common(Filters f, Map<String,Object> args) {
        String where = "";
        if (f.has("category")) {
            where += " AND l.category=:category";
            args.put("category",f.one("category",CATEGORIES));
        }
        if (f.has("q")) {
            where += " AND LOCATE(:q,l.name)>0";
            args.put("q",text("q",f.get("q"),1,120));
        }
        return where;
    }

    @Transactional(readOnly=true)
    public Page<OwnListing> mine(Actor a, Filters f) {
        a.require("DONOR");
        Map<String,Object> args = new HashMap<>();
        args.put("org",a.org());
        args.put("now",sql(clock.instant()));
        String query = OWN + common(f,args);
        if (f.has("state")) {
            query += " AND (" + STATE + ")=:state";
            args.put("state", f.one("state",STATES));
        }
        long total = db.sql("SELECT COUNT(*) FROM (" + query + ") lots").params(args).query(Long.class).single();
        var items = db.sql(query + " ORDER BY l.updated_at DESC,l.id DESC LIMIT :size OFFSET :offset")
            .params(args).param("size",f.size).param("offset",f.offset()).query(Listings::own).list();
        return new Page<>(items,f.page,f.size,total);
    }

    @Transactional(readOnly=true)
    public Page<Offer> discover(Actor a, Filters f) {
        a.require("RECIPIENT");
        Map<String,Object> args = new HashMap<>();
        args.put("now",sql(clock.instant()));
        String query = OFFERS + common(f,args);
        if (f.has("area")) {
            query += " AND l.area=:area";
            args.put("area",area(f.get("area")));
        }
        if (f.has("deadlineBefore")) {
            query += " AND l.deadline<:before";
            args.put("before",sql(time("deadlineBefore",f.get("deadlineBefore"))));
        }
        if (f.has("unit")) {
            query += " AND l.unit=:unit";
            args.put("unit",f.one("unit",UNITS));
        }
        if (f.has("minQty")) {
            if (!f.has("unit")) throw invalid("unit","Select a unit for the minimum amount.");
            try {
                args.put("min",quantity("minQty",new BigDecimal(f.get("minQty")),(String)args.get("unit")));
                query += " AND l.remaining>=:min";
            } catch (NumberFormatException e) { throw bad("minQty","Enter a number."); }
        }
        if (f.has("excludeAllergens")) {
            Set<String> excluded = new LinkedHashSet<>(List.of("UNKNOWN","OTHER"));
            for (String value : f.all("excludeAllergens")) {
                String item = choice("excludeAllergens", value, ALLERGENS);
                if (item.equals("NONE_DECLARED") || !excluded.add(item))
                    throw bad("excludeAllergens","Select distinct, specific allergens.");
            }
            int i = 0;
            for (String value : excluded) {
                query += " AND FIND_IN_SET(:exclude" + i + ",l.allergens)=0";
                args.put("exclude" + i++,value);
            }
        }
        long total = db.sql("SELECT COUNT(*) FROM (" + query + ") lots").params(args).query(Long.class).single();
        var items = db.sql(query + " ORDER BY l.deadline,l.id LIMIT :size OFFSET :offset")
            .params(args).param("size",f.size).param("offset",f.offset()).query(Listings::offer).list();
        return new Page<>(items,f.page,f.size,total);
    }
}
