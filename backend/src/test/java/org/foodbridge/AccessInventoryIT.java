package org.foodbridge;

import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.*;
import static org.junit.jupiter.api.Assertions.*;

class AccessInventoryIT extends ApiTestBase {
    @Test
    void tiedApplicationsAndCompetingDecisions() throws Exception {
        members();
        var one=signup("RECIPIENT",false);
        var two=signup("DONOR",false);
        get(403,QUEUE,donor);
        var queue=get(200,QUEUE+"?size=50",reviewer);
        var items=queue.path("items");
        assertEquals(one.org(),items.get(items.size()-2).at("/organization/id").asLong());
        assertEquals(two.org(),items.get(items.size()-1).at("/organization/id").asLong());
        assertEquals(1,count("SELECT COUNT(*) FROM account WHERE organization_id=? AND password_hash LIKE '$2%'",one.org()));
        var path=QUEUE+"/"+one.org()+"/decision";
        var accept=body("version",0,"decision","APPROVED");
        var decline=body("version",0,"decision","REJECTED","reason","   ");
        post(422,path,reviewer,decline);
        decline.put("reason","Independent check failed");
        var outcomes=race(()->request("POST",path,reviewer,accept,null),
                          ()->request("POST",path,reviewer,decline,null));
        assertEquals(List.of(200,409),outcomes.stream().map(Result::status).sorted().toList());
        assertEquals(1,count("SELECT COUNT(*) FROM activity WHERE event_type='REVIEWED' AND organization_id=?",one.org()));
        assertEquals(1,count("SELECT COUNT(*) FROM organization WHERE id=? AND reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL AND version=1",one.org()));
        var invalid=body("email",two.email(),"password",uuid());
        var wrong=post(401,"/api/auth/login",null,invalid);
        var unknown=post(401,"/api/auth/login",null,invalid.put("email",uuid()+"@example.test"));
        for(String key:List.of("code","message","fieldErrors")) assertEquals(wrong.get(key),unknown.get(key));
    }

    @Test
    void stableScopePaginationAndLiteralSearch() throws Exception {
        members();
        String other=signup("DONOR",true).token();
        String term=uuid();
        String due=future(600);
        var food=food("KG",5,600).put("name",term+" %_ crate");
        long first=post(201,LOT,donor,food).get("id").asLong();
        long second=post(201,LOT,donor,food).get("id").asLong();
        post(201,LOT,other,food);
        long third=post(201,LOT,donor,food.put("name",term+" XY crate")).get("id").asLong();
        for(long id:List.of(first,second,third))post(200,LOT+"/"+id+"/publish",donor,body("version",0));
        String filter="?q="+term;
        var mine=get(200,"/api/me/listings"+filter+"&size=1",donor);
        assertEquals(3,mine.get("total").asInt());
        assertEquals(third,mine.at("/items/0/id").asLong());
        assertEquals(second,get(200,"/api/me/listings"+filter+"&size=1&page=1",donor).at("/items/0/id").asLong());
        var offers=get(200,LOT+filter+" %_",recipient);
        assertEquals(2,offers.get("total").asInt());
        assertEquals(first,offers.at("/items/0/id").asLong());
        assertEquals(second,offers.at("/items/1/id").asLong());
        assertEquals(0,get(200,LOT+filter+"&deadlineBefore="+due,recipient).get("total").asInt());
    }

    @Test
    void documentationIsNotPublicWhenDisabled() throws Exception {
        for (String path : List.of("/swagger-ui/index.html","/swagger-ui.html","/v3/api-docs",
                "/v3/api-docs.yaml","/v3/api-docs/swagger-config","/swagger-ui/swagger-ui.css")) {
            int status=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(path))
                .andReturn().getResponse().getStatus();
            assertTrue(status==401 || status==403 || status==404,path+" returned "+status);
        }
    }

    @Test
    void everyProtectedOperationRequiresABearerToken() throws Exception {
        int checked=0;
        var paths=Wire.SPEC.path("paths").fields();
        while(paths.hasNext()) {
            var entry=paths.next();
            if(entry.getKey().startsWith("/auth/")) continue;
            String uri="/api"+entry.getKey().replace("{id}","1").replace("{revision}","1");
            var methods=entry.getValue().fieldNames();
            while(methods.hasNext()) {
                call(401,methods.next().toUpperCase(Locale.ROOT),uri,null,null,null);
                checked++;
            }
        }
        assertEquals(35,checked);
    }

    @Test
    void authenticationLimitsHaveIndependentWindows() throws Exception {
        var login=body("email",REVIEWER,"password",PASSWORD);
        for(int i=0;i<12;i++) post(200,"/api/auth/login",null,login);
        var blocked=request("POST","/api/auth/login",null,login,null);
        assertEquals(429,blocked.status());
        for(int i=0;i<10;i++) post(400,"/api/auth/register",null,details("REVIEWER"));
        post(429,"/api/auth/register",null,details("DONOR"));
        clock.advance(60);
        post(200,"/api/auth/login",null,login);
        post(201,"/api/auth/register",null,details("DONOR"));
    }

    @Test @ExtendWith(OutputCaptureExtension.class)
    void onboardingReviewAndActiveIdentity(CapturedOutput output)throws Exception {
        reviewer=login(REVIEWER);
        assertFalse(get(200,"/api/me",reviewer).has("organization"));
        var input=details("RECIPIENT");
        String email=input.get("email").asText();
        input.put("email"," "+email.toUpperCase(Locale.ROOT)+" ");
        post(400,"/api/auth/register",null,input.deepCopy().put("role","REVIEWER"));
        post(400,"/api/auth/register",null,details("REVIEWER"));
        post(400,"/api/auth/register",null,details("DONOR").put("password","界".repeat(25)));
        var account=post(201,"/api/auth/register",null,input);
        assertEquals(email,account.get("email").asText());
        assertEquals("PENDING",account.at("/organization/decision").asText());
        post(409,"/api/auth/register",null,input);
        String token=login(email);
        get(403,LOT,token);
        get(403,QUEUE,token);
        get(403,INBOX,reviewer);
        get(403,REPORT+RANGE,reviewer);
        var pending=get(200,QUEUE+"?size=50",reviewer);
        var application=java.util.stream.StreamSupport.stream(pending.path("items").spliterator(),false)
            .filter(i->email.equals(i.path("email").asText())).findFirst().orElseThrow();
        assertEquals("Demo desk",application.path("contact").asText());
        String uri=QUEUE+"/"+account.at("/organization/id").asLong()+"/decision";
        var reject=body("version",application.get("version"),"decision","REJECTED");
        post(403,uri,token,reject);
        post(422,uri,reviewer,reject);
        reject.put("reason","Contact details could not be confirmed.");
        post(200,uri,reviewer,reject);
        post(409,uri,reviewer,reject);
        assertEquals(reject.get("reason"),get(200,"/api/me",login(email)).at("/organization/reason"));
        get(403,LOT,token);
        var approved=signup("RECIPIENT",true);
        get(200,LOT,approved.token());
        post(403,LOT,approved.token(),food("KG",4,900));
        post(401,"/api/auth/login",null,body("email",email,"password","IncorrectPassword"));
        db.update("UPDATE account SET active=false WHERE id=?",approved.id());
        get(401,"/api/me",approved.token());
        post(401,"/api/auth/login",null,body("email",approved.email(),"password",PASSWORD));
        get(401,"/api/me",token.substring(0,token.length()-5)+"wrong");
        clock.advance(1800);
        get(401,"/api/me",token);
        assertFalse(output.getAll().contains(email));
        assertFalse(output.getAll().contains(PASSWORD));
        assertFalse(output.getAll().contains(token));
    }

    @Test
    void draftValidationDiscoveryTermsAndOwnerScope()throws Exception {
        members();
        String stranger=signup("DONOR",true).token();
        var input=food("KG",10,900);
        var missing=input.deepCopy();
        missing.remove("storage");
        post(400,LOT,donor,missing);
        post(400,LOT,donor,input.deepCopy().put("remaining",10));
        post(400,LOT,donor,input.deepCopy().putNull("bestBefore"));
        post(400,LOT,donor,input.deepCopy().put("deadline","2030-04-01T10:00:00"));
        post(422,LOT,donor,input.deepCopy().put("quantity",new BigDecimal("0.0001")));
        post(422,LOT,donor,input.deepCopy().put("unit","PIECE").put("quantity",new BigDecimal("1.5")));
        post(422,LOT,donor,input.deepCopy().put("deadline",future(0)));
        post(422,LOT,donor,input.deepCopy().put("bestBefore",future(20)));
        post(422,LOT,donor,input.deepCopy().set("allergens",Wire.JSON.valueToTree(List.of("UNKNOWN","MILK"))));
        var draft=post(201,LOT,donor,input.put("bestBefore",future(900)));
        assertEquals(0,draft.get("remaining").asInt());
        long id=draft.get("id").asLong();
        String path=LOT+"/"+id;
        get(404,path,recipient);
        get(404,path,stranger);
        reserve(404,id,recipient,uuid(),intent(2));
        var change=body("version",0,"name","Pear %_ crate");
        patch(404,path,stranger,change);
        patch(400,path,donor,body("version",0));
        patch(400,path,donor,body("version",0,"name",null));
        post(404,path+"/publish",stranger,body("version",0));
        post(404,path+"/close",stranger,body("version",0,"reason","Withdraw"));
        var edit=patch(200,path,donor,change.putNull("bestBefore"));
        assertFalse(edit.has("bestBefore"));
        post(409,path+"/publish",donor,body("version",0));
        post(200,path+"/publish",donor,body("version",1));
        post(409,path+"/publish",donor,body("version",2));
        var offer=get(200,path,recipient);
        assertFalse(offer.has("address") || offer.has("version"));
        var update=patch(200,path,donor,body("version",2,"quantity",9,"allergens",List.of("WHEAT","MILK")));
        assertEquals(1,update.get("termsVersion").asInt());
        assertEquals(9,update.get("remaining").asInt());
        reserve(409,id,recipient,uuid(),intent(1));
        var intent=intent(1).put("termsVersion",1);
        reserve(400,id,recipient,"bad",intent);
        reserve(400,id,recipient,null,intent);
        reserve(422,id,recipient,uuid(),intent.deepCopy().put("proposedAt",future(900)));
        get(400,LOT+"?unknown=x",recipient);
        get(400,LOT+"?excludeAllergens=OTHER",recipient);
        get(422,LOT+"?minQty=2",recipient);
        get(400,LOT+"/0",donor);
        get(400,"/api/me/listings?size=51",donor);
        get(403,"/api/me/listings",recipient);
        get(403,LOT,donor);
        assertEquals(1,get(200,"/api/me/listings?state=AVAILABLE&q=PEAR",donor).get("total").asInt());
        assertEquals(0,get(200,"/api/me/listings?state=AVAILABLE",stranger).get("total").asInt());
        assertEquals(0,get(200,LOT+"?q=pear&excludeAllergens=SOY&excludeAllergens=MILK",recipient).get("total").asInt());
        assertEquals(0,get(200,LOT+"?page=999999",recipient).get("items").size());
        assertEquals(1,get(200,LOT+"?q=pear&area=central&unit=KG&minQty=9",recipient).get("total").asInt());
        var b=reserve(201,id,recipient,uuid(),intent);
        assertEquals(1,get(200,path,recipient).get("termsVersion").asInt());
        patch(409,path,donor,body("version",4,"name","Locked"));
        post(200,booking(b)+"/cancel",recipient,body("version",0,"reason","No transport"));
        patch(409,path,donor,body("version",5,"name","Still locked"));
        assertEquals(9,get(200,REPORT+RANGE,donor).at("/rows/0/listedQty").asInt());
        post(200,path+"/close",donor,body("version",5,"reason","End listing"));
        get(404,path,recipient);
        reserve(409,id,recipient,uuid(),intent);
        assertEquals("CLOSED",get(200,path,donor).get("state").asText());
    }

    @Test
    void loginAcceptsApprovedOriginWithoutCustomSessionHeader() throws Exception {
        var credentials = body("email", REVIEWER, "password", PASSWORD);
        var withOrigin = mvc.perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/auth/login")
                .header("Origin", "http://localhost:5173")
                .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                .content(Wire.JSON.writeValueAsBytes(credentials)))
            .andReturn().getResponse();
        assertEquals(200, withOrigin.getStatus());
        assertEquals("http://localhost:5173", withOrigin.getHeader("Access-Control-Allow-Origin"));
        assertTrue(String.valueOf(withOrigin.getHeader("Cache-Control")).contains("no-store"));
        assertNotNull(Wire.JSON.readTree(withOrigin.getContentAsString()).path("accessToken").asText(null));

        var withoutOrigin = post(200, "/api/auth/login", null, credentials);
        assertFalse(withoutOrigin.path("accessToken").asText().isBlank());
    }

    @Test
    void conservativeAllergenFiltersAndOutdatedDraft()throws Exception {
        members();
        String search=uuid();
        for(String label:List.of("UNKNOWN","OTHER","NONE_DECLARED","SOY","MILK")) {
            var data=food("KG",1,300).put("name",search+" %_"+label);
            data.set("allergens",Wire.JSON.valueToTree(List.of(label)));
            long id=post(201,LOT,donor,data).get("id").asLong();
            post(200,LOT+"/"+id+"/publish",donor,body("version",0));
        }
        assertEquals(1,get(200,LOT+"?q="+search+"&excludeAllergens=MILK&excludeAllergens=SOY",recipient)
            .get("total").asInt());
        var draft=post(201,LOT,donor,food("KG",1,1));
        clock.advance(1);
        String path=LOT+"/"+draft.get("id").asLong();
        post(422,path+"/publish",donor,body("version",0));
        patch(200,path,donor,body("version",0,"deadline",future(100)));
        post(200,path+"/publish",donor,body("version",1));
    }
}
