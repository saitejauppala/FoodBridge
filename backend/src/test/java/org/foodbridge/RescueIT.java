package org.foodbridge;

import java.math.BigDecimal;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.Callable;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class RescueIT extends ApiTestBase {
    @Test
    void reportsRespectIndependentReceipt() throws Exception {
        String previous = null;
        for (int measured : List.of(5,7)) {
            members();
            var b = confirmed(publish("KG",10,900),7);
            var collected = post(200,pickup(b)+"/confirm-collection",donor,
                body("version",version(b),"quantity",measured,"code",issue(b),"note","Measured at pickup"));
            assertEquals(measured,collected.at("/evidence/donorQty").asInt());
            assertFalse(get(200,booking(b),recipient).has("evidence"));
            assertFalse(get(200,BOOK,recipient).at("/items/0").has("evidence"));
            assertFalse(get(200,INBOX,recipient).toString().contains("Measured at pickup"));
            for (String filter : List.of("", "&status=COLLECTED")) {
                assertEquals(measured,get(200,REPORT+RANGE+filter,donor).at("/rows/0/collectedQty").asInt());
                var row = get(200,REPORT+RANGE+filter,recipient).at("/rows/0");
                assertEquals(0,row.get("collectedQty").asInt());
                var csv = get(200,REPORT+".csv"+RANGE+filter,recipient).asText();
                assertTrue(csv.contains("\"KG\",,\"7.000\",\"0.000\""));
                if(previous != null) assertEquals(previous,csv);
                previous = csv;
            }
            clock.advance(1);
            String untilReceipt = "?from=2030-04-01T00:00:00Z&to="+future(0);
            post(200,pickup(b)+"/verify",recipient,body("version",version(collected),"quantity",7));
            assertEquals(measured,get(200,REPORT+untilReceipt,recipient).at("/rows/0/collectedQty").asInt());
        }
    }

    @Test
    void competeReplayReconcileAndReport()throws Exception {
        members();
        var secondUser=signup("RECIPIENT",true);
        String second=secondUser.token();
        long id=publish("KG",10,900);
        String path=LOT+"/"+id;
        String url=path+"/reservations";
        String k1=uuid(),k2=uuid();
        var request=intent(7);
        var race=race(()->request("POST",url,recipient,request,k1),()->request("POST",url,second,request,k2));
        assertEquals(List.of(201,409),race.stream().map(Result::status).sorted().toList());
        int index=race.getFirst().status()==201 ? 0 : 1;
        String winner=index==0 ? recipient : second;
        String other=index==0 ? second : recipient;
        String key=index==0 ? k1 : k2;
        var booking=race.get(index).body();
        assertEquals(List.of("CANCEL"),Wire.JSON.convertValue(booking.path("actions"),List.class));
        assertEquals(3,get(200,path,donor).get("remaining").asInt());
        var normalized=request.deepCopy().put("quantity",new BigDecimal("7.000"))
            .put("proposedAt",clock.instant().plusSeconds(60).atOffset(ZoneOffset.ofHoursMinutes(5,30))
                .format(java.time.format.DateTimeFormatter.ISO_OFFSET_DATE_TIME));
        String replayToken=winner;
        Callable<Result> replay=()->request("POST",url,replayToken,normalized,key);
        for(var retry:race(replay,replay)) {
            assertEquals(201,retry.status());
            assertEquals(booking,retry.body());
        }
        assertEquals(1,count("SELECT COUNT(*) FROM reservation WHERE listing_id=?",id));
        assertEquals(1,count("SELECT COUNT(*) FROM notification WHERE kind='REQUESTED' AND resource_id=?",booking.get("id").asLong()));
        reserve(409,id,winner,key,intent(6));
        get(404,booking(booking),other);
        get(400,BOOK+"?status=UNKNOWN",winner);
        assertEquals(0,get(200,BOOK+"?listingId="+id,other).get("total").asInt());
        assertEquals(1,get(200,BOOK+"?status=RESERVED&listingId="+id,donor).get("total").asInt());
        var rest=reserve(201,id,other,uuid(),intent(3));
        assertEquals("ALLOCATED",get(200,path,donor).get("state").asText());
        assertEquals(booking,reserve(201,id,winner,key,request));
        var cancel=body("version",0,"reason","Group cancelled");
        post(404,booking(rest)+"/cancel",winner,cancel);
        post(200,booking(rest)+"/cancel",other,cancel);
        post(409,booking(rest)+"/cancel",other,cancel);
        assertEquals(3,get(200,path,donor).get("remaining").asInt());
        String slot=booking(booking)+"/pickup-slot";
        var proposal=body("version",0,"action","PROPOSE","proposedAt",future(120));
        patch(403,slot,winner,proposal);
        patch(404,slot,other,proposal);
        patch(422,slot,donor,proposal.deepCopy().put("proposedAt",future(60)));
        var counter=patch(200,slot,donor,proposal);
        patch(409,slot,winner,body("version",0,"action","ACCEPT"));
        var confirmed=accept(winner,counter);
        String pickup=pickup(confirmed);
        assertEquals("11 Demo Place",confirmed.path("address").asText());
        assertEquals(1,count("SELECT COUNT(*) FROM pickup WHERE reservation_id=?",booking.get("id").asLong()));
        var version=body("version",version(confirmed));
        post(404,pickup+"/code",other,version);
        post(403,pickup+"/code",donor,version);
        String code=post(200,pickup+"/code",winner,version).get("code").asText();
        var handover=body("version",version(confirmed),"code",code,"quantity",7);
        post(403,pickup+"/confirm-collection",winner,handover);
        post(422,pickup+"/confirm-collection",donor,handover.deepCopy().put("quantity",6));
        clock.advance(120);
        var collected=post(200,pickup+"/confirm-collection",donor,handover);
        assertFalse(collected.has("address") || collected.has("contact"));
        post(409,pickup+"/confirm-collection",donor,handover);
        assertFalse(get(200,booking(booking),winner).has("evidence"));
        assertFalse(get(200,BOOK+"?listingId="+id,winner).at("/items/0").has("evidence"));
        assertFalse(get(200,INBOX,winner).toString().contains("7 kg"));
        var receipt=body("version",version(collected),"quantity",6);
        post(403,pickup+"/verify",donor,receipt);
        post(404,pickup+"/verify",other,receipt);
        post(422,pickup+"/verify",winner,receipt);
        var dispute=post(200,pickup+"/verify",winner,receipt.put("note","Measured six"));
        assertEquals("DISPUTED",dispute.get("status").asText());
        assertEquals(7,dispute.at("/evidence/donorQty").asInt());
        var row=get(200,REPORT+RANGE,donor).at("/rows/0");
        assertEquals(0,row.get("verifiedQty").asInt());
        assertEquals(1,row.get("disputedPickups").asInt());
        assertEquals(7,row.get("disputedQty").asInt());
        clock.advance(780);
        // Renew credentials while preserving every inventory, scope and dispute assertion.
        donor=login(donorEmail);
        winner=login(index==0 ? recipientEmail : secondUser.email());
        other=login(index==0 ? secondUser.email() : recipientEmail);
        var before=get(200,REPORT+RANGE,donor);
        assertEquals(3,before.at("/rows/0/expiredQty").asInt());
        jobs.expire();jobs.expire();
        assertEquals(before,get(200,REPORT+RANGE,donor));
        String correct=pickup+"/corrections";
        var correction=body("version",version(dispute),"quantity",6,"reason","Reweighed");
        post(404,correct,other,correction);
        post(422,correct,winner,correction.deepCopy().put("quantity",8));
        var first=post(201,correct,winner,correction);
        post(403,correct+"/1/accept",winner,body("version",version(first)));
        post(403,correct,winner,correction.deepCopy().put("version",version(first)));
        var latest=post(201,correct,donor,correction.put("version",version(first)).put("reason","Second check"));
        var current=body("version",version(latest));
        post(409,correct+"/1/accept",winner,current);
        post(404,correct+"/2/accept",other,current);
        var done=post(200,correct+"/2/accept",winner,current);
        post(409,correct+"/2/accept",winner,current);
        assertEquals(0,done.get("actions").size());
        assertEquals(6,done.at("/evidence/verifiedQty").asInt());
        assertEquals(2,count("SELECT COUNT(*) FROM correction WHERE pickup_id=?",confirmed.at("/pickup/id").asLong()));
        assertEquals(booking,reserve(201,id,winner,key,request));
        row=get(200,REPORT+RANGE,donor).at("/rows/0");
        assertEquals(10,row.get("listedQty").asInt());
        assertEquals(10,row.get("reservedQty").asInt());
        assertEquals(7,row.get("collectedQty").asInt());
        assertEquals(6,row.get("verifiedQty").asInt());
        assertEquals(1,row.get("shortfallQty").asInt());
        assertEquals(3,row.get("expiredQty").asInt());
        assertEquals(1,row.get("completedPickups").asInt());
        assertEquals(0,row.get("disputedPickups").asInt());
        assertEquals(2,row.get("avgMinutesToCollection").asInt());
        String csv=get(200,REPORT+".csv"+RANGE,donor).asText();
        assertTrue(csv.contains("\"KG\",\"10.000\",\"10.000\",\"7.000\",\"6.000\",\"3.000\",\"1.000\""));
        assertFalse(csv.contains("Demo"));
        assertFalse(get(200,REPORT+RANGE+"&status=VERIFIED",donor).at("/rows/0").has("listedQty"));
        assertEquals(0,get(200,REPORT+RANGE,other).at("/rows/0/verifiedQty").asInt());
        assertFalse(get(200,REPORT+RANGE,winner).at("/rows/0").has("expiredQty"));
        assertTrue(get(200,REPORT+".csv"+RANGE,other).asText().contains("\"KG\",,\"3.000\",\"0.000\""));
        assertEquals(0,get(200,REPORT+RANGE+"&category=BAKERY",donor).get("rows").size());
        String unread=INBOX+"?unreadOnly=true";
        var inbox=get(200,unread,donor);
        assertEquals(inbox.get("total"),inbox.get("unreadCount"));
        String read=INBOX+"/"+inbox.at("/items/0/id").asLong()+"/read";
        patch(404,read,winner,null);
        var seen=patch(200,read,donor,null);
        clock.advance(2);
        assertEquals(seen,patch(200,read,donor,null));
        assertEquals(inbox.get("unreadCount").asInt()-1,get(200,INBOX,donor).get("unreadCount").asInt());
    }
}
