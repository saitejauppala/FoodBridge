package org.foodbridge;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.net.http.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.TestPropertySource;

import static org.junit.jupiter.api.Assertions.*;

/** Run explicitly after verify. Compare an actual HTTP response from the local documentation server. */
@SpringBootTest(classes={FoodBridge.class,ApiTestBase.FixedTime.class},webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestPropertySource(properties={"springdoc.api-docs.enabled=true","springdoc.api-docs.version=OPENAPI_3_0",
    "springdoc.swagger-ui.enabled=true","spring.web.resources.add-mappings=true","springdoc.paths-to-match=/api/**"})
class ContractCheck extends ApiTestBase {
    @LocalServerPort int port;

    @Test
    void documentationIsPublicAndProtectedApisRemainSecure() throws Exception {
        for (String path : List.of("/swagger-ui/index.html","/v3/api-docs","/v3/api-docs/swagger-config",
                "/swagger-ui/swagger-ui.css","/swagger-ui/swagger-ui-bundle.js","/v3/api-docs.yaml")) {
            var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path)).GET().build();
            var response=HttpClient.newHttpClient().send(request,HttpResponse.BodyHandlers.ofString());
            assertEquals(200,response.statusCode(),path);
            var stale=HttpRequest.newBuilder(request,(k,v)->true).header("Authorization","Bearer invalid").build();
            assertEquals(200,HttpClient.newHttpClient().send(stale,HttpResponse.BodyHandlers.discarding()).statusCode());
        }

        var protectedRequest=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+"/api/me")).GET().build();
        var protectedResponse=HttpClient.newHttpClient().send(protectedRequest,HttpResponse.BodyHandlers.ofString());
        assertEquals(401,protectedResponse.statusCode());

        var invalidRequest=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+"/api/me"))
            .header("Authorization","Bearer invalid-token").GET().build();
        var invalidResponse=HttpClient.newHttpClient().send(invalidRequest,HttpResponse.BodyHandlers.ofString());
        assertEquals(401,invalidResponse.statusCode());
    }

    private static Set<String> keys(JsonNode node) {
        var keys=new TreeSet<String>();
        node.fieldNames().forEachRemaining(keys::add);
        return keys;
    }

    private static Map<String,Boolean> parameters(JsonNode operation) {
        Map<String,Boolean> result=new TreeMap<>();
        for (var param : operation.path("parameters"))
            result.put(param.get("in").asText()+"/"+param.get("name").asText(),param.path("required").asBoolean());
        return result;
    }

    private static void media(JsonNode expectedDoc,JsonNode actualDoc,JsonNode expected,JsonNode actual) {
        if(expected.has("$ref")) {
            assertEquals(expected.get("$ref"),actual.get("$ref"));
            expected=expectedDoc.at(expected.get("$ref").asText().substring(1));
            actual=actualDoc.at(actual.get("$ref").asText().substring(1));
        }
        assertEquals(keys(expected.path("content")),keys(actual.path("content")));
        for(String medium:keys(expected.path("content"))) {
            var left=expected.path("content").path(medium).path("schema");
            var right=actual.path("content").path(medium).path("schema");
            assertEquals(left.path("$ref"),right.path("$ref"));
            assertEquals(left.path("type"),right.path("type"));
        }
    }

    private static Set<String> required(JsonNode schema) {
        var fields=new TreeSet<String>();
        schema.path("required").forEach(n->fields.add(n.asText()));
        return fields;
    }

    @Test
    void compareAllOperationsOverHttp()throws Exception {
        var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+"/v3/api-docs")).GET().build();
        var response=HttpClient.newHttpClient().send(request,HttpResponse.BodyHandlers.ofString());
        assertEquals(200,response.statusCode());
        JsonNode actual=Wire.JSON.readTree(response.body()), expected=Wire.SPEC;
        assertEquals("/api",actual.at("/servers/0/url").asText());
        assertEquals(expected.get("security"),actual.get("security"));
        assertEquals("bearer",actual.at("/components/securitySchemes/bearerAuth/scheme").asText());
        assertEquals(keys(expected.get("paths")),keys(actual.get("paths")));
        int count=0;
        for(String path:keys(expected.get("paths"))) {
            var left=expected.get("paths").get(path);
            var right=actual.get("paths").get(path);
            assertEquals(keys(left),keys(right),path);
            for(String method:keys(left)) {
                count++;
                var e=left.get(method);
                var a=right.get(method);
                assertEquals(e.get("operationId"),a.get("operationId"));
                assertEquals(e.path("security"),a.path("security"));
                assertEquals(parameters(e),parameters(a));
                assertEquals(e.path("requestBody").path("required"),a.path("requestBody").path("required"));
                media(expected,actual,e.path("requestBody"),a.path("requestBody"));
                assertEquals(keys(e.get("responses")),keys(a.get("responses")));
                for(String status:keys(e.get("responses")))
                    media(expected,actual,e.get("responses").get(status),a.get("responses").get(status));
            }
        }
        assertEquals(32,count);
        for(String name:keys(expected.at("/components/schemas"))) {
            var e=expected.at("/components/schemas/"+name);
            var a=actual.at("/components/schemas/"+name);
            assertFalse(a.isMissingNode(),name);
            assertEquals(keys(e.path("properties")),keys(a.path("properties")),name);
            assertEquals(required(e),required(a),name);
            for (String key : List.of("oneOf","enum","format","items","pattern"))
                assertEquals(e.path(key),a.path(key),name+"."+key);
            for (String key : keys(e.path("properties")))
                assertEquals(e.path("properties").path(key),a.path("properties").path(key),name+"."+key);
        }
    }
}
