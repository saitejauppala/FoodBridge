package org.foodbridge.listings;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.foodbridge.access.Actor;
import org.foodbridge.common.Failure;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static org.foodbridge.common.Failure.missing;
import static org.foodbridge.common.Rules.instant;
import static org.foodbridge.common.Rules.sql;

@Service
public class DonationTemplates {
    private final JdbcClient db;
    private final Clock clock;

    public DonationTemplates(JdbcClient db, Clock clock) {
        this.db = db;
        this.clock = clock;
    }

    private static DonationTemplate map(ResultSet r, int row) throws SQLException {
        return new DonationTemplate(r.getLong("id"),r.getString("template_name"),r.getString("name"),
            r.getString("description"),r.getString("category"),r.getBigDecimal("quantity"),r.getString("unit"),
            r.getString("storage"),List.of(r.getString("allergens").split(",")),r.getString("area"),
            r.getString("address"),instant(r,"created_at"),instant(r,"updated_at"));
    }

    private static Map<String,Object> args(DonationTemplate.Values v, Instant now) {
        Map<String,Object> args = new HashMap<>();
        args.put("templateName",v.templateName());
        args.put("name",v.name());
        args.put("description",v.description());
        args.put("category",v.category());
        args.put("quantity",v.quantity());
        args.put("unit",v.unit());
        args.put("storage",v.storage());
        args.put("allergens",String.join(",",v.allergens()));
        args.put("area",v.area());
        args.put("address",v.address());
        args.put("now",sql(now));
        return args;
    }

    private DonationTemplate owned(Actor actor, long id) {
        actor.require("DONOR");
        return db.sql("SELECT * FROM donation_template WHERE donor_id=:org AND id=:id")
            .param("org",actor.org()).param("id",id).query(DonationTemplates::map)
            .optional().orElseThrow(Failure::missing);
    }

    @Transactional
    public DonationTemplate create(Actor actor, DonationTemplate.TemplateInput input) {
        actor.require("DONOR");
        var values = input.validate();
        Instant now = clock.instant();
        db.sql("""
            INSERT INTO donation_template(donor_id,template_name,name,description,category,quantity,unit,storage,
                allergens,area,address,created_at,updated_at)
            VALUES(:org,:templateName,:name,:description,:category,:quantity,:unit,:storage,:allergens,:area,:address,:now,:now)
            """).params(args(values,now)).param("org",actor.org()).update();
        long id = db.sql("SELECT LAST_INSERT_ID()").query(Long.class).single();
        return owned(actor,id);
    }

    @Transactional(readOnly=true)
    public List<DonationTemplate> list(Actor actor) {
        actor.require("DONOR");
        return db.sql("SELECT * FROM donation_template WHERE donor_id=:org ORDER BY updated_at DESC,id DESC")
            .param("org",actor.org()).query(DonationTemplates::map).list();
    }

    @Transactional(readOnly=true)
    public DonationTemplate get(Actor actor, long id) {
        return owned(actor,id);
    }

    @Transactional
    public DonationTemplate update(Actor actor, long id, DonationTemplate.TemplateInput input) {
        actor.require("DONOR");
        owned(actor,id);
        var values = input.validate();
        Instant now = clock.instant();
        db.sql("""
            UPDATE donation_template SET template_name=:templateName,name=:name,description=:description,category=:category,
                quantity=:quantity,unit=:unit,storage=:storage,allergens=:allergens,area=:area,
                address=:address,updated_at=:now WHERE id=:id AND donor_id=:org
            """).params(args(values,now)).param("id",id).param("org",actor.org()).update();
        return owned(actor,id);
    }

    @Transactional
    public void delete(Actor actor, long id) {
        actor.require("DONOR");
        int deleted = db.sql("DELETE FROM donation_template WHERE id=:id AND donor_id=:org")
            .param("id",id).param("org",actor.org()).update();
        if (deleted != 1) throw missing();
    }
}
