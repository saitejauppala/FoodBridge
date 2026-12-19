package org.foodbridge;

import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LifecycleIT extends ApiTestBase {
    @Test
    void codeIsShortLivedAndConfirmedCancellationReleasesOnce() throws Exception {
        members();
        long lot=publish("KG",4,120);
        var confirmed=confirmed(lot,3);
        var code=post(200,pickup(confirmed)+"/code",recipient,body("version",version(confirmed)));
        assertTrue(code.path("code").asText().matches("0[0-9]{5}"));
        assertEquals(future(120),code.path("expiresAt").asText());
        assertEquals(version(confirmed),version(get(200,booking(confirmed),recipient)));
        var cancel=body("version",version(confirmed),"reason","Schedule changed");
        post(200,booking(confirmed)+"/cancel",donor,cancel);
        post(409,booking(confirmed)+"/cancel",recipient,cancel);
        assertEquals(4,get(200,LOT+"/"+lot,donor).path("remaining").asInt());
        assertEquals(0,count("SELECT COUNT(*) FROM pickup WHERE reservation_id=? AND code_digest IS NOT NULL",
                             confirmed.path("id").asLong()));
        assertFalse(get(200,booking(confirmed),recipient).has("address"));
    }

    @Test
    void urgentNoticesRespectAreaAndApproval() throws Exception {
        members();
        var outside=signup("RECIPIENT",true);
        var pending=signup("RECIPIENT",false);
        db.update("UPDATE organization SET area='Outside' WHERE id=?",outside.org());
        long id=publish("KG",2,7201);
        jobs.urgent();
        String query="SELECT COUNT(*) FROM notification WHERE kind='URGENT' AND resource_id=? AND account_id=?";
        long account=get(200,"/api/me",recipient).get("id").asLong();
        assertEquals(0,count(query,id,account));
        clock.advance(1);
        jobs.urgent(); jobs.urgent();
        assertEquals(1,count(query,id,account));
        assertEquals(0,count(query,id,outside.id()));
        assertEquals(0,count(query,id,pending.id()));
    }

    @Test
    void rotateLockRetryAndConfirmOnlyOnce()throws Exception {
        members();
        long lot=publish("KG",1,3600);
        var b=confirmed(lot,1);
        String path=pickup(b);
        String confirm=path+"/confirm-collection";
        String first=issue(b);
        long id=b.at("/pickup/id").asLong();
        assertEquals(32,count("SELECT LENGTH(code_digest) FROM pickup WHERE id=?",id));
        assertFalse(get(200,booking(b),recipient).has("code"));
        post(429,path+"/code",recipient,body("version",version(b)));
        clock.advance(60);
        String next=issue(b);
        assertNotEquals(first,next);
        var body=body("code",first,"quantity",1,"version",version(b));
        post(400,confirm,donor,body.deepCopy().put("code",123456));
        post(400,confirm,donor,body.deepCopy().put("code","12345"));
        for(int i=1;i<=5;i++) {
            assertEquals(422,request("POST",confirm,donor,body,null).status());
            assertEquals(i,count("SELECT failed_attempts FROM pickup WHERE id=?",id));
            assertEquals(0,count("SELECT COUNT(*) FROM verification WHERE pickup_id=?",id));
            assertEquals(b,get(200,booking(b),donor));
        }
        post(429,confirm,donor,body.put("code",next));
        post(429,path+"/code",recipient,body("version",version(b)));
        clock.advance(600);
        assertEquals(422,request("POST",confirm,donor,body,null).status());
        assertEquals(1,count("SELECT failed_attempts FROM pickup WHERE id=?",id));
        String fresh=issue(b);
        var result=collect(b,fresh,1);
        assertEquals("COLLECTED",result.get("status").asText());
        assertEquals(1,count("SELECT COUNT(*) FROM pickup WHERE id=? AND code_digest IS NULL AND collected_at IS NOT NULL",id));
        post(409,confirm,donor,body.put("code",fresh));
    }

    @Test
    void verifiedAtBoundaryUnitsAndEmptyCsv()throws Exception {
        members();
        String start=future(0);
        assertEquals(0,get(200,REPORT+RANGE,donor).get("rows").size());
        assertEquals(1,get(200,REPORT+".csv"+RANGE,donor).asText().lines().count());
        get(400,REPORT,recipient);
        get(400,REPORT+".csv?extra=1",recipient);
        get(422,REPORT+"?from="+start+"&to="+start,donor);
        get(422,REPORT+".csv?from="+start+"&to="+future(367*86400L),donor);
        var piece=publish("PIECE",4,900);
        reserve(422,piece,recipient,uuid(),intent(1).put("quantity",new BigDecimal("1.1")));
        var b=confirmed(piece,4);
        publish("KG",3,900);
        clock.advance(61);
        var collected=collect(b,issue(b),4);
        clock.advance(60);
        String split=future(0);
        var result=post(200,pickup(b)+"/verify",recipient,body("version",version(collected),"quantity",4));
        assertEquals("VERIFIED",result.get("status").asText());
        assertEquals(4,result.at("/evidence/verifiedQty").asInt());
        var early=get(200,REPORT+"?from="+start+"&to="+split,donor).get("rows");
        assertEquals(2,early.size());
        assertEquals("KG",early.get(0).get("unit").asText());
        assertEquals("PIECE",early.get(1).get("unit").asText());
        assertEquals(4,early.get(1).get("collectedQty").asInt());
        assertEquals(0,early.get(1).get("verifiedQty").asInt());
        assertFalse(early.get(1).has("avgMinutesToCollection"));
        var late=get(200,REPORT+"?from="+split+"&to="+future(1),donor).at("/rows/0");
        assertEquals(4,late.get("verifiedQty").asInt());
        assertEquals(0,late.get("collectedQty").asInt());
        assertEquals(1,late.get("completedPickups").asInt());
        assertEquals(1,late.get("avgMinutesToCollection").asInt());
        clock.advance(779);
        // This business boundary is now also the 15-minute access-token boundary.
        donor=login(donorEmail);
        recipient=login(recipientEmail);
        assertEquals("CLOSED",get(200,LOT+"/"+piece,donor).get("state").asText());
        jobs.expire();
        assertEquals("VERIFIED",get(200,booking(b),recipient).get("status").asText());
    }

    @Test
    void deadlineBeforeJobsAndWithdrawalPreserveHeldQuantities()throws Exception {
        members();
        var id=publish("KG",10,120);
        jobs.urgent();jobs.urgent();
        assertEquals(1,count("""
            SELECT COUNT(*) FROM notification n JOIN account a ON a.id=n.account_id
            WHERE a.email=? AND n.resource_id=? AND n.kind='URGENT'
            """,recipientEmail,id));
        var held=confirmed(id,3);
        var pending=reserve(201,id,recipient,uuid(),intent(2));
        String code=issue(held);
        var oldOffer=get(200,LOT+"/"+id,donor);
        post(200,LOT+"/"+id+"/close",donor,body("version",version(oldOffer),"reason","End offers"));
        var open=publish("KG",4,120);
        var withdrawn=publish("KG",5,120);
        var cancelled=confirmed(withdrawn,5);
        issue(cancelled);
        post(200,LOT+"/"+withdrawn+"/close",donor,body("version",2,"reason","No more stock"));
        post(200,booking(cancelled)+"/cancel",recipient,body("version",1,"reason","Cannot attend"));
        assertEquals(0,get(200,LOT+"/"+withdrawn,donor).get("remaining").asInt());
        assertEquals(0,count("SELECT COUNT(*) FROM pickup WHERE id=? AND code_digest IS NOT NULL",cancelled.at("/pickup/id").asLong()));
        clock.advance(60);
        assertFalse(get(200,booking(pending),donor).get("actions").toString().contains("ACCEPT"));
        patch(409,booking(pending)+"/pickup-slot",donor,body("version",0,"action","ACCEPT"));
        clock.advance(60);
        reserve(409,open,recipient,uuid(),intent(1));
        patch(409,booking(pending)+"/pickup-slot",donor,body("version",0,"action","PROPOSE","proposedAt",future(1)));
        post(409,booking(held)+"/cancel",recipient,body("version",1,"reason","Too late"));
        post(409,pickup(held)+"/code",recipient,body("version",1));
        post(409,pickup(held)+"/confirm-collection",donor,body("version",1,"quantity",3,"code",code));
        var expired=get(200,booking(held),recipient);
        assertEquals("EXPIRED",expired.get("status").asText());
        assertFalse(expired.has("address") || expired.has("contact"));
        assertEquals(2,get(200,BOOK+"?status=EXPIRED",recipient).get("total").asInt());
        assertEquals(5,get(200,REPORT+RANGE+"&status=EXPIRED",recipient).at("/rows/0/reservedQty").asInt());
        var before=get(200,REPORT+RANGE,donor);
        assertEquals(9,before.at("/rows/0/expiredQty").asInt());
        jobs.expire();
        var once=snapshot();
        jobs.expire();
        assertEquals(once,snapshot());
        assertEquals(before,get(200,REPORT+RANGE,donor));
        assertEquals("CLOSED",get(200,LOT+"/"+id,donor).get("state").asText());
        assertEquals(2,count("SELECT COUNT(*) FROM activity WHERE event_type='EXPIRED' AND listing_id=?",id));
        assertEquals(2,count("SELECT COUNT(*) FROM notification WHERE kind='EXPIRED' AND resource='RESERVATION' AND resource_id=?",held.get("id").asLong()));
        assertEquals(0,count("SELECT COUNT(*) FROM pickup WHERE reservation_id=? AND code_digest IS NOT NULL",held.get("id").asLong()));
    }

    @Test
    void simultaneousFirstUseAndCollectionCancellationRace()throws Exception {
        members();
        long id=publish("KG",2,600);
        String key=uuid();
        var input=intent(2);
        var creation=race(()->request("POST",LOT+"/"+id+"/reservations",recipient,input,key),
                          ()->request("POST",LOT+"/"+id+"/reservations",recipient,input,key));
        assertEquals(201,creation.getFirst().status());
        assertEquals(201,creation.getLast().status());
        assertEquals(creation.getFirst().body(),creation.getLast().body());
        assertEquals(1,count("SELECT COUNT(*) FROM reservation WHERE listing_id=?",id));
        var b=accept(donor,creation.getFirst().body());
        String code=issue(b);
        var race=race(()->request("POST",booking(b)+"/cancel",recipient,body("version",1,"reason","Cancelled"),null),
            ()->request("POST",pickup(b)+"/confirm-collection",donor,body("version",1,"code",code,"quantity",2),null));
        assertEquals(List.of(200,409),race.stream().map(Result::status).sorted().toList());
        boolean cancelled=get(200,booking(b),donor).get("status").asText().equals("CANCELLED");
        assertEquals(cancelled?2:0,get(200,LOT+"/"+id,donor).get("remaining").asInt());
        assertEquals(cancelled?0:1,count("SELECT COUNT(*) FROM verification WHERE pickup_id=?",b.at("/pickup/id").asLong()));
    }

    @Test
    void oneKeyForTwoLotsRollsBackTheLoser()throws Exception {
        members();
        long first=publish("KG",1,600);
        long second=publish("KG",1,600);
        var input=intent(1);
        String key=uuid();
        var attempts=race(()->request("POST",LOT+"/"+first+"/reservations",recipient,input,key),
                          ()->request("POST",LOT+"/"+second+"/reservations",recipient,input,key));
        assertEquals(List.of(201,409),attempts.stream().map(Result::status).sorted().toList());
        assertEquals(1,count("SELECT SUM(remaining) FROM food_listing WHERE id IN (?,?)",first,second));
        assertEquals(1,count("SELECT COUNT(*) FROM reservation WHERE listing_id IN (?,?)",first,second));
    }
}
