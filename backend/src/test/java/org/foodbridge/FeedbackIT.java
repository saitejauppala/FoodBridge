package org.foodbridge;

import java.util.List;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class FeedbackIT extends ApiTestBase {
    static final String FEEDBACK="/api/me/feedback";
    static final String SUMMARY=FEEDBACK+"/summary";
    static final String DISPUTES="/api/me/disputes";

    JsonNode received(boolean disputed) throws Exception {
        var b=confirmed(publish("KG",5,900),5);
        var collected=collect(b,issue(b),5);
        return post(200,pickup(b)+"/verify",recipient,body("version",version(collected),
            "quantity",disputed?4:5,"note","Independent measurement"));
    }
    ObjectNode ratings(int overall) {
        return body("foodQuality",2,"taste",null,"freshness",3,"packaging",4,
            "quantityAccuracy",1,"pickupCoordination",5,"overall",overall,"comments","Could be improved.");
    }

    @Test void privateFeedbackSummaryResponseAndQuantityIsolation() throws Exception {
        members();
        var empty=get(200,SUMMARY,donor);
        assertEquals(0,empty.path("total").asInt());
        assertFalse(empty.has("overallAverage"));
        var b=received(true);
        var before=get(200,REPORT+RANGE,donor);
        var submitted=post(201,pickup(b)+"/feedback",recipient,ratings(1));
        assertFalse(submitted.has("taste"));
        assertEquals(get(200,"/api/me",donor).at("/organization/id"),submitted.get("donorId"));
        assertEquals(b.get("id"),submitted.get("reservationId"));
        assertEquals(before,get(200,REPORT+RANGE,donor));
        assertEquals(b,get(200,booking(b),recipient));
        assertEquals(submitted,get(200,FEEDBACK+"?pickupId="+b.at("/pickup/id").asLong(),donor).at("/items/0"));
        post(409,pickup(b)+"/feedback",recipient,ratings(5));
        var second=received(false);
        post(201,pickup(second)+"/feedback",recipient,body("overall",5,"taste",4));
        var summary=get(200,SUMMARY,donor);
        assertEquals(2,summary.path("total").asInt());
        assertEquals(3,summary.path("overallAverage").asInt());
        assertEquals(1,summary.at("/distribution/0/count").asInt());
        assertEquals(1,summary.at("/distribution/4/count").asInt());
        assertEquals(1,summary.at("/categories/1/count").asInt());
        assertEquals(4,summary.at("/categories/1/average").asInt());
        String response="/api/feedback/"+submitted.path("id").asLong()+"/response";
        post(403,response,recipient,body("response","Not allowed"));
        post(400,response,donor,body("response"," "));
        post(400,response,donor,body("response","x".repeat(2001)));
        var answered=post(201,response,donor,body("response","Thank you. We will improve packaging."));
        assertEquals(submitted.get("comments"),answered.get("comments"));
        assertEquals(1,answered.path("overall").asInt());
        assertTrue(answered.has("respondedAt"));
        post(409,response,donor,body("response","Replacement"));
        assertEquals(answered,get(200,FEEDBACK+"?pickupId="+b.at("/pickup/id").asLong(),recipient).at("/items/0"));
        var outsider=signup("DONOR",true);
        post(404,response,outsider.token(),body("response","Not yours"));
        get(404,FEEDBACK+"?pickupId="+b.at("/pickup/id").asLong(),outsider.token());
        assertEquals(0,get(200,FEEDBACK,outsider.token()).path("total").asInt());
        assertEquals(0,get(200,SUMMARY,outsider.token()).path("total").asInt());
        assertEquals(1,get(200,FEEDBACK+"?size=1&page=1",recipient).path("items").size());
    }

    @Test void eligibilityValidationAndAuthorization() throws Exception {
        members();
        var b=confirmed(publish("KG",5,900),5);
        String path=pickup(b)+"/feedback";
        post(409,path,recipient,ratings(2));
        var collected=collect(b,issue(b),5);
        post(409,path,recipient,ratings(2));
        var verified=post(200,pickup(b)+"/verify",recipient,body("version",version(collected),"quantity",5));
        assertEquals("VERIFIED",verified.path("status").asText());
        for (String category:List.of("foodQuality","taste","freshness","packaging","quantityAccuracy","pickupCoordination","overall")) {
            for (int invalid:List.of(-1,0,6)) post(422,path,recipient,ratings(3).put(category,invalid));
            post(400,path,recipient,ratings(3).put(category,2.5));
            post(400,path,recipient,ratings(3).put(category,"5"));
        }
        post(400,path,recipient,body("comments","Missing overall"));
        post(400,path,recipient,ratings(2).putNull("overall"));
        post(400,path,recipient,ratings(2).put("comments","x".repeat(2001)));
        post(400,path,recipient,ratings(2).put("donorId",999));
        post(400,path,recipient,ratings(2).put("recipientId",999));
        post(401,path,null,ratings(2));
        post(403,path,donor,ratings(2));
        post(403,path,reviewer,ratings(2));
        post(403,path,signup("RECIPIENT",false).token(),ratings(2));
        var other=signup("RECIPIENT",true);
        post(404,path,other.token(),ratings(2));
        get(404,FEEDBACK+"?pickupId="+b.at("/pickup/id").asLong(),other.token());
        get(403,SUMMARY,recipient);
        get(403,FEEDBACK,reviewer);
        get(401,FEEDBACK,null);
        post(201,path,recipient,ratings(2).put("comments","x".repeat(2000)));
    }

    @Test void concurrentFeedbackAndResponsesHaveOneWinner() throws Exception {
        members();
        var b=received(false);
        String path=pickup(b)+"/feedback";
        var results=race(()->request("POST",path,recipient,ratings(1),null),
                         ()->request("POST",path,recipient,ratings(5),null));
        assertEquals(List.of(201,409),results.stream().map(Result::status).sorted().toList());
        assertEquals(1,count("SELECT COUNT(*) FROM handover_feedback WHERE pickup_id=?",b.at("/pickup/id").asLong()));
        var f=get(200,FEEDBACK,donor).at("/items/0");
        String response="/api/feedback/"+f.path("id").asLong()+"/response";
        var replies=race(()->request("POST",response,donor,body("response","First"),null),
                         ()->request("POST",response,donor,body("response","Second"),null));
        assertEquals(List.of(201,409),replies.stream().map(Result::status).sorted().toList());
    }

    @Test void donorDisputesReuseMutualCorrectionWorkflowAndScopedHistory() throws Exception {
        members();
        var b=received(true);
        received(false);
        assertEquals(1,get(200,DISPUTES,donor).path("total").asInt());
        assertEquals(0,get(200,DISPUTES+"?status=VERIFIED",donor).path("total").asInt());
        assertEquals(0,get(200,DISPUTES+"?from="+future(1),donor).path("total").asInt());
        assertEquals(0,get(200,DISPUTES+"?to="+future(0),donor).path("total").asInt());
        assertEquals(1,get(200,DISPUTES+"?from="+future(0)+"&to="+future(1),donor).path("total").asInt());
        get(400,DISPUTES+"?from="+future(1)+"&to="+future(0),donor);
        get(400,DISPUTES+"?status=COLLECTED",donor);
        get(400,DISPUTES+"?from=bad",donor);
        get(403,DISPUTES,recipient);
        get(401,DISPUTES,null);
        var outsider=signup("DONOR",true);
        assertEquals(0,get(200,DISPUTES,outsider.token()).path("total").asInt());
        String history=booking(b)+"/corrections", correct=pickup(b)+"/corrections";
        get(404,history,outsider.token());
        var proposal=body("version",version(b),"quantity",4,"reason","Reweighed with recipient");
        post(404,correct,outsider.token(),proposal);
        post(422,correct,donor,proposal.deepCopy().put("quantity",6));
        post(400,correct,donor,proposal.deepCopy().put("reason"," "));
        var first=post(201,correct,donor,proposal);
        post(403,correct+"/1/accept",donor,body("version",version(first)));
        post(403,correct,donor,proposal.deepCopy().put("version",version(first)));
        var second=post(201,correct,recipient,proposal.deepCopy().put("version",version(first)).put("reason","Agreed after checking"));
        post(409,correct+"/1/accept",donor,body("version",version(second)));
        post(409,correct+"/2/accept",donor,body("version",version(first)));
        post(404,correct+"/2/accept",outsider.token(),body("version",version(second)));
        var done=post(200,correct+"/2/accept",donor,body("version",version(second)));
        assertEquals("VERIFIED",done.path("status").asText());
        assertEquals(5,done.at("/evidence/donorQty").asInt());
        assertEquals(4,done.at("/evidence/recipientQty").asInt());
        assertEquals(4,done.at("/evidence/verifiedQty").asInt());
        post(409,correct,donor,proposal.deepCopy().put("version",version(done)));
        assertEquals(0,get(200,DISPUTES+"?status=DISPUTED",donor).path("total").asInt());
        assertEquals(1,get(200,DISPUTES+"?status=VERIFIED",donor).path("total").asInt());
        var h=get(200,history,donor);
        assertEquals(2,h.path("total").asInt());
        assertTrue(h.at("/items/0").has("acceptedAt"));
        assertFalse(h.at("/items/1").has("acceptedAt"));
        assertEquals(h,get(200,history,recipient));
        assertEquals(1,get(200,history+"?size=1&page=1",donor).at("/items/0/revision").asInt());
    }
}
