package org.foodbridge.bookings;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import org.foodbridge.access.Actor;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ActionsTest {
    private final Actor donor=new Actor(1,"DONOR",1L,"APPROVED");
    private final Actor recipient=new Actor(2,"RECIPIENT",2L,"APPROVED");
    private final Instant now=Instant.EPOCH;
    private List<String> actions(Actor a,String state,Booking.Correction latest){
        return Booking.actions(a,state,"RECIPIENT",now.plusSeconds(1),now,latest);
    }

    @Test void proposalOwnershipAndTime() {
        assertEquals(List.of("CANCEL"),actions(recipient,"RESERVED",null));
        assertEquals(List.of("PROPOSE","ACCEPT","CANCEL"),actions(donor,"RESERVED",null));
        assertEquals(List.of("PROPOSE","CANCEL"),Booking.actions(donor,"RESERVED","RECIPIENT",now,now,null));
        assertEquals(List.of("COLLECT","CANCEL"),actions(donor,"PICKUP_CONFIRMED",null));
        assertEquals(List.of("ISSUE_CODE","CANCEL"),actions(recipient,"PICKUP_CONFIRMED",null));
    }

    @Test void verificationAndDisagreement() {
        assertTrue(actions(donor,"COLLECTED",null).isEmpty());
        assertEquals(List.of("VERIFY"),actions(recipient,"COLLECTED",null));
        assertEquals(List.of("CORRECT"),actions(donor,"DISPUTED",null));
        var last=new Booking.Correction(1,"DONOR",BigDecimal.ONE,"Recount",now,null);
        assertTrue(actions(donor,"DISPUTED",last).isEmpty());
        assertEquals(List.of("CORRECT","ACCEPT_CORRECTION"),actions(recipient,"DISPUTED",last));
    }

    @Test void terminalStatesHaveNoActions() {
        for(String state:List.of("VERIFIED","EXPIRED","CANCELLED"))
            for(var a:List.of(donor,recipient)) assertTrue(actions(a,state,null).isEmpty());
    }
}
