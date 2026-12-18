package org.foodbridge;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;
import com.fasterxml.jackson.databind.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mock.web.MockHttpServletResponse;
import org.yaml.snakeyaml.Yaml;
import static org.junit.jupiter.api.Assertions.*;

final class Wire {
    static final ObjectMapper JSON = new ObjectMapper()
        .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);
    static final JsonNode SPEC;
    static {
        try (var stream = new ClassPathResource("FoodBridge-OpenAPI.yaml").getInputStream()) {
            Object source = new Yaml().load(stream);
            SPEC = JSON.valueToTree(source);
        } catch (Exception e) { throw new ExceptionInInitializerError(e); }
    }

    static JsonNode operation(String method, String uri) {
        String route = uri.split("\\?",2)[0].substring(4);
        var paths = SPEC.get("paths").fields();
        while (paths.hasNext()) {
            var p = paths.next();
            String expression = p.getKey().replace(".","\\.").replace("{id}","[^/]+").replace("{revision}","[^/]+");
            if (route.matches(expression) && p.getValue().has(method)) return p.getValue().get(method);
        }
        throw new AssertionError(method + " " + route);
    }

    private static JsonNode resolve(JsonNode schema) {
        return schema.has("$ref") ? SPEC.at(schema.get("$ref").asText().substring(1)) : schema;
    }

    static JsonNode check(String method, String uri, MockHttpServletResponse res) throws Exception {
        var op = operation(method,uri);
        var response = resolve(op.path("responses").path(String.valueOf(res.getStatus())));
        if (res.getStatus()==204) {
            assertFalse(response.has("content"));
            assertEquals(0,res.getContentAsByteArray().length);
            assertNull(res.getContentType());
            return null;
        }
        assertTrue(response.has("content"), () -> "Undeclared status " + res.getStatus() + " on " + op.path("operationId"));
        var media = response.get("content").fieldNames().next();
        assertNotNull(res.getContentType());
        assertTrue(res.getContentType().startsWith(media));
        response.path("headers").fieldNames().forEachRemaining(h -> assertNotNull(res.getHeader(h),h));
        if (res.getStatus()==429) assertTrue(Long.parseLong(res.getHeader("Retry-After"))>=1);
        if (media.equals("text/csv")) return JSON.getNodeFactory().textNode(res.getContentAsString());
        JsonNode body = JSON.readTree(res.getContentAsByteArray());
        validate(body,response.get("content").get(media).get("schema"),"$");
        if (res.getStatus()>=400) {
            assertEquals(res.getStatus(),body.path("status").asInt());
            assertEquals(res.getHeader("X-Trace-Id"),body.path("traceId").asText());
        }
        return body;
    }

    static void validate(JsonNode value, JsonNode raw, String path) {
        JsonNode schema = resolve(raw);
        assertNotNull(value,path);
        assertFalse(value.isNull(),path);
        if (schema.has("oneOf")) {
            int matches=0;
            for (var candidate : schema.get("oneOf")) {
                try { validate(value,candidate,path); matches++; } catch (AssertionError ignored) {}
            }
            assertEquals(1,matches,path);
            return;
        }
        switch (schema.path("type").asText()) {
            case "object" -> {
                assertTrue(value.isObject(),path);
                for (var field : schema.path("required")) assertTrue(value.has(field.asText()),path+"."+field.asText());
                assertTrue(value.size() >= schema.path("minProperties").asInt(),path);
                value.fields().forEachRemaining(e -> {
                    String child = path+"."+e.getKey();
                    assertTrue(schema.path("properties").has(e.getKey()),child);
                    validate(e.getValue(),schema.get("properties").get(e.getKey()),child);
                });
            }
            case "array" -> {
                assertTrue(value.isArray(),path);
                assertTrue(value.size()>=schema.path("minItems").asInt());
                var seen = new HashSet<JsonNode>();
                for (var item : value) {
                    if (schema.path("uniqueItems").asBoolean()) assertTrue(seen.add(item),path);
                    validate(item,schema.get("items"),path+"[]");
                }
            }
            case "string" -> {
                assertTrue(value.isTextual(),path);
                var text = value.asText();
                int count = text.codePointCount(0,text.length());
                assertTrue(count >= schema.path("minLength").asInt(),path);
                assertTrue(count <= schema.path("maxLength").asInt(Integer.MAX_VALUE),path);
                if (schema.has("pattern")) assertTrue(Pattern.matches(schema.get("pattern").asText(),text),path);
                if (schema.has("enum")) {
                    boolean found = false;
                    for (var entry : schema.get("enum")) if (entry.equals(value)) found=true;
                    assertTrue(found,path);
                }
                if ("date-time".equals(schema.path("format").asText())) {
                    assertTrue(text.endsWith("Z"),path);
                    Instant.parse(text);
                }
            }
            case "integer","number" -> {
                assertTrue(value.isNumber(),path);
                if ("integer".equals(schema.get("type").asText())) assertTrue(value.isIntegralNumber(),path);
                BigDecimal amount=value.decimalValue();
                if (schema.has("minimum")) assertTrue(amount.compareTo(schema.get("minimum").decimalValue())>=0,path);
                if (schema.has("maximum")) assertTrue(amount.compareTo(schema.get("maximum").decimalValue())<=0,path);
                if (schema.has("multipleOf")) assertEquals(0,amount.remainder(schema.get("multipleOf").decimalValue()).signum(),path);
            }
            default -> fail("Unsupported schema at "+path);
        }
    }

    private Wire() {}
}
