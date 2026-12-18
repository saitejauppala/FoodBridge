package org.foodbridge;

import java.math.BigDecimal;
import java.util.List;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class DonationTemplatesIT extends ApiTestBase {
    private static final String TEMPLATES = "/api/me/templates";

    private ObjectNode template(String templateName, String name, Object quantity) {
        return body("templateName",templateName,"name",name,"description","Daily surplus of freshly baked bread.",
            "category","BAKERY","quantity",quantity,
            "unit","KG","storage","Keep chilled","allergens",List.of("WHEAT"),"area","Central",
            "address","11 Demo Place");
    }

    @Test
    void approvedDonorsManageOnlyTheirTemplates() throws Exception {
        members();
        var other = signup("DONOR",true);
        var pending = signup("DONOR",false);

        get(403,TEMPLATES,recipient);
        get(403,TEMPLATES,reviewer);
        get(403,TEMPLATES,pending.token());
        post(403,TEMPLATES,recipient,template("Bread","Sourdough",4));
        post(403,TEMPLATES,pending.token(),template("Bread","Sourdough",4));
        var missing = template("Bread","Sourdough",4);
        missing.remove("name");
        post(400,TEMPLATES,donor,missing);
        post(422,TEMPLATES,donor,template("Bread","Sourdough",new BigDecimal("0.0001")));
        post(422,TEMPLATES,donor,template("Pieces","Rolls",1.5).put("unit","PIECE"));

        var created = post(201,TEMPLATES,donor,template("Daily bakery","Sourdough loaf",4));
        long id = created.path("id").asLong();
        assertFalse(created.has("preparedAt"));
        assertFalse(created.has("bestBefore"));
        assertFalse(created.has("deadline"));
        put(403,TEMPLATES+"/"+id,recipient,template("Bread","Sourdough",4));
        put(403,TEMPLATES+"/"+id,reviewer,template("Bread","Sourdough",4));
        call(403,"DELETE",TEMPLATES+"/"+id,recipient,null,null);
        call(403,"DELETE",TEMPLATES+"/"+id,reviewer,null,null);
        assertEquals(id,get(200,TEMPLATES,donor).at("/0/id").asLong());
        assertEquals(0,get(200,TEMPLATES,other.token()).size());
        get(404,TEMPLATES+"/"+id,other.token());
        put(404,TEMPLATES+"/"+id,other.token(),template("Stolen","Sourdough loaf",4));
        call(404,"DELETE",TEMPLATES+"/"+id,other.token(),null,null);

        var updated = put(200,TEMPLATES+"/"+id,donor,template("Morning bread","Country loaf",5));
        assertEquals("Morning bread",updated.path("templateName").asText());
        assertEquals("Country loaf",updated.path("name").asText());
        call(204,"DELETE",TEMPLATES+"/"+id,donor,null,null);
        get(404,TEMPLATES+"/"+id,donor);
        assertEquals(0,get(200,TEMPLATES,donor).size());
    }

    @Test
    void templateDetailsCanSeedAnOrdinaryDraftWithoutPublishingIt() throws Exception {
        members();
        var template = post(201,TEMPLATES,donor,
            template("Evening surplus","Vegetable curry",new BigDecimal("12.500")));
        var draftBody = body("name",template.path("name").asText(),"category",template.path("category").asText(),
            "quantity",template.path("quantity").decimalValue(),"unit",template.path("unit").asText(),
            "preparedAt",future(-60),"deadline",future(600),"storage",template.path("storage").asText(),
            "allergens",List.of("WHEAT"),"area",template.path("area").asText(),
            "address",template.path("address").asText());
        var draft = post(201,LOT,donor,draftBody);
        assertEquals("DRAFT",draft.path("state").asText());
        assertEquals(0,draft.path("remaining").decimalValue().compareTo(new BigDecimal("0.000")));
        assertFalse(draft.has("publishedAt"));
    }

    private JsonNode put(int status, String uri, String token, Object input) throws Exception {
        return call(status,"PUT",uri,token,input,null);
    }
}
