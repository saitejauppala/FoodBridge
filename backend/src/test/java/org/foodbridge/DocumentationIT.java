package org.foodbridge;

import java.net.URI;
import java.net.http.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(classes={FoodBridge.class,ApiTestBase.FixedTime.class},
    webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties={"springdoc.api-docs.enabled=true","springdoc.swagger-ui.enabled=true",
        "spring.web.resources.add-mappings=true","server.address=127.0.0.1"})
@ActiveProfiles({"test","production"})
class DocumentationIT extends ApiTestBase {
    @LocalServerPort int port;

    @Test
    void readinessIsPublicAndPreflightRequiresApprovedOrigin() throws Exception {
        var http=HttpClient.newHttpClient();
        var base="http://127.0.0.1:"+port;
        var health=http.send(HttpRequest.newBuilder(URI.create(base+"/health")).GET().build(),
            HttpResponse.BodyHandlers.ofString());
        assertEquals(200,health.statusCode());
        assertTrue(health.body().isEmpty());
        for (String origin:List.of("http://localhost:5173","https://unapproved.example.test")) {
            for (String method:List.of("GET","POST","PATCH")) {
                var request=HttpRequest.newBuilder(URI.create(base+"/api/listings"))
                    .method("OPTIONS",HttpRequest.BodyPublishers.noBody())
                    .header("Origin",origin).header("Access-Control-Request-Method",method)
                    .header("Access-Control-Request-Headers","Authorization, Content-Type, Accept, Idempotency-Key")
                    .build();
                var res=http.send(request,HttpResponse.BodyHandlers.discarding());
                boolean allowed=origin.equals("http://localhost:5173");
                assertEquals(allowed ? 200 : 403,res.statusCode());
                assertEquals(allowed ? origin : "",res.headers().firstValue("Access-Control-Allow-Origin").orElse(""));
            }
        }
    }

    @Test
    void enabledPropertiesCannotPublishDocumentationOutsideDevelopment() throws Exception {
        var http=HttpClient.newHttpClient();
        for(String path:List.of("/swagger-ui.html","/swagger-ui/index.html","/swagger-ui/swagger-ui.css",
                "/v3/api-docs","/v3/api-docs.yaml","/v3/api-docs/swagger-config","/error")) {
            var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path)).GET().build();
            var response=http.send(request,HttpResponse.BodyHandlers.ofString());
            assertEquals(401,response.statusCode(),path);
            assertEquals("UNAUTHORIZED",Wire.JSON.readTree(response.body()).path("code").asText());
        }
    }
}
