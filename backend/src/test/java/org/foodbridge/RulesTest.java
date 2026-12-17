package org.foodbridge;

import java.math.BigDecimal;
import java.time.*;
import java.util.List;
import org.foodbridge.access.Actor;
import org.foodbridge.common.*;
import org.foodbridge.listings.Food;
import org.foodbridge.reports.Reports;
import org.junit.jupiter.api.Test;
import org.springframework.util.LinkedMultiValueMap;
import static org.foodbridge.common.Rules.*;
import static org.junit.jupiter.api.Assertions.*;

class RulesTest {
    @Test void exactUnitsAndPrecision() {
        assertEquals(new BigDecimal("999999999.999"),quantity("quantity",new BigDecimal("999999999.999"),"KG"));
        assertEquals(new BigDecimal("1.000"),quantity("quantity",BigDecimal.ONE,"PIECE"));
        for(String raw:List.of("-1","0","0.0009","1.0001","1000000000"))
            assertEquals(422,assertThrows(Failure.class,()->quantity("quantity",new BigDecimal(raw),"KG")).status);
        assertEquals(422,assertThrows(Failure.class,()->quantity("quantity",new BigDecimal("1.25"),"PIECE")).status);
    }

    @Test void offsetRequiredAndUtcEquivalent() {
        assertEquals(Instant.parse("2030-05-10T04:30:00Z"),time("time","2030-05-10T10:00:00+05:30"));
        assertThrows(Failure.class,()->time("time","2030-05-10T10:00:00"));
        assertThrows(Failure.class,()->time("time","2030-02-30T10:00:00Z"));
        assertThrows(Failure.class,()->time("time","2030-05-10T10:00Z"));
    }

    @Test void safeIdsPaginationAndUnknownFilters() {
        assertEquals(MAX_INTEGER,id("9007199254740991"));
        for(String bad:List.of("-1","0","1.2","9007199254740992","1e2","")) assertThrows(Failure.class,()->id(bad));
        var input=new LinkedMultiValueMap<String,String>();
        var defaults=Filters.paged(input);
        assertEquals(10,defaults.size);
        assertEquals(0,defaults.page);
        input.add("page","4");
        input.add("size","50");
        assertEquals(200,Filters.paged(input).offset());
        assertThrows(Failure.class,()->Filters.report(input));
        input.add("size","2");
        assertThrows(Failure.class,()->Filters.paged(input));
    }

    @Test void approvalsCannotBeReplacedByRoleOrOrganizationAlone() {
        for(String decision:List.of("PENDING","REJECTED")) {
            var actor=new Actor(1,"DONOR",2L,decision);
            assertEquals(403,assertThrows(Failure.class,actor::member).status);
        }
        var reviewer=new Actor(2,"REVIEWER",null,null);
        reviewer.reviewer();
        assertThrows(Failure.class,reviewer::member);
        var donor=new Actor(3,"DONOR",4L,"APPROVED");
        donor.require("DONOR");
        assertThrows(Failure.class,()->donor.require("RECIPIENT"));
        assertThrows(Failure.class,donor::reviewer);
    }

    @Test void patchRetainsOmittedFieldsAndOnlyExplicitlyClearsBestBefore() {
        var now=Instant.parse("2030-01-01T00:00:00Z");
        var old=new Food("Fruit","PRODUCE",new BigDecimal("1.000"),"KG",now,now.plusSeconds(90),
            now.plusSeconds(80),"Cold",List.of("UNKNOWN"),"Central","Market Hall");
        var change=new Food.Patch();
        assertThrows(Failure.class,()->change.merge(old,now));
        change.name="  Apples  ";
        var edited=change.merge(old,now);
        assertEquals("Apples",edited.name());
        assertEquals(old.bestBefore(),edited.bestBefore());
        change.bestBefore(null);
        assertNull(change.merge(old,now).bestBefore());
        change.allergens=List.of("UNKNOWN","MILK");
        assertEquals(422,assertThrows(Failure.class,()->change.merge(old,now)).status);
    }

    @Test void retryHeaderRoundsUpToWholeSeconds() {
        assertEquals(1,Failure.limit(Duration.ofMillis(1)).retry);
        assertEquals(60,Failure.limit(Duration.ofSeconds(60)).retry);
        assertEquals(61,Failure.limit(Duration.ofSeconds(60,1)).retry);
    }

    @Test void csvRetainsFixedColumnsAndBlankInventoryFields() {
        BigDecimal zero=BigDecimal.ZERO;
        var row=new Reports.ImpactRow("=X\"Y",null,zero,zero,zero,null,zero,zero,0,0,null);
        String csv=Reports.csv(new Reports.Impact(Instant.EPOCH,Instant.EPOCH.plusSeconds(1),List.of(row)));
        assertTrue(csv.contains("\"'=X\"\"Y\",,"));
        assertEquals(11,csv.lines().toList().getLast().split(",",-1).length);
        assertTrue(csv.endsWith(",\r\n"));
    }
}
