package org.foodbridge.access;

import java.math.BigDecimal;
import java.time.Clock;
import java.util.List;

import org.foodbridge.listings.Food;
import org.foodbridge.listings.Listings;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.*;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** Only inserts a new, fixed synthetic dataset. Never reviews existing applications. */
@Component
@Profile({"local & demo & !render", "render & cloud-demo & !local & !test"})
@Order(1)
class DemoFixture implements ApplicationRunner {
    private final Accounts accounts;
    private final AccessService access;
    private final Listings listings;
    private final Clock clock;
    private final String password;
    private final String reviewer;

    DemoFixture(Accounts accounts, AccessService access, Listings listings, Clock clock,
                @Value("${DEMO_PASSWORD}") String password,
                @Value("${foodbridge.reviewer-password}") String reviewerPassword,
                @Value("${foodbridge.reviewer-email}") String reviewer) {
        if (password.equals(reviewerPassword)) throw new IllegalStateException("Use a separate demo password.");
        this.accounts = accounts;
        this.access = access;
        this.listings = listings;
        this.clock = clock;
        this.password = password;
        this.reviewer = reviewer;
    }

    @Override @Transactional
    public void run(ApplicationArguments args) {
        if (accounts.count() != 1) return;
        Actor reviewerActor = accounts.findByEmail(reviewer.strip().toLowerCase(java.util.Locale.ROOT))
            .orElseThrow().actor();
        reviewerActor.reviewer();
        var donor = fixture("donor","Market Kitchen","DONOR",reviewerActor);
        fixture("north","North Community Table","RECIPIENT",reviewerActor);
        fixture("west","West Street Pantry","RECIPIENT",reviewerActor);
        fixture("pending","New Neighbours","RECIPIENT",null);
        publish(donor,"Garden vegetables","PRODUCE","KG",10,110,"Keep chilled.",List.of("NONE_DECLARED"));
        publish(donor,"Whole wheat loaves","BAKERY","PIECE",16,240,"Keep sealed and dry.",List.of("WHEAT"));
    }

    private Actor fixture(String name, String org, String type, Actor reviewer) {
        var newAccount = access.register(new AccessService.Registration("Demo "+name, name+"@example.test",
            password,org,type,"Demo desk "+name,"Central"));
        if (reviewer != null) {
            var sample = new AccessService.Decision();
            sample.decision = "APPROVED";
            sample.version = 0L;
            access.decide(reviewer,newAccount.organization().id(),sample);
        }
        return access.fixtureActor(newAccount.id());
    }

    private void publish(Actor donor, String name, String category, String unit, int amount, int minutes,
                         String storage, List<String> allergens) {
        var input = new Food.Input();
        input.name = name;
        input.category = category;
        input.quantity = BigDecimal.valueOf(amount);
        input.unit = unit;
        input.preparedAt = clock.instant().minusSeconds(1800).toString();
        input.deadline = clock.instant().plusSeconds(60L*minutes).toString();
        input.storage = storage;
        input.allergens = allergens;
        input.area = "Central";
        input.address = "12 Sample Lane, collection door";
        var draft = listings.create(donor,input);
        listings.publish(donor,draft.id(),(long)draft.version());
    }
}
