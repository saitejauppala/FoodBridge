package org.foodbridge;

import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.foodbridge.inbox.Jobs;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.*;
import org.springframework.boot.test.context.*;
import org.springframework.context.annotation.*;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.testcontainers.containers.MySQLContainer;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(classes={FoodBridge.class,ApiTestBase.FixedTime.class})
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ActiveProfiles("test")
abstract class ApiTestBase {
    @TestConfiguration
    static class FixedTime {
        @Bean @Primary TestClock controlledTime() { return new TestClock(); }
        // Only this test context issues a deterministic sequence with leading zeroes.
        @Bean @Primary java.security.SecureRandom testPickupSequence() {
            return new java.security.SecureRandom() {
                private int next;
                @Override public synchronized int nextInt(int bound) {
                    return ++next % bound;
                }
            };
        }
    }

    private static final MySQLContainer<?> MYSQL;
    static {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        if (System.getenv("FB_TEST_URL")==null) {
            MYSQL = new MySQLContainer<>("mysql:8.4.8").withDatabaseName("foodbridge_test")
                .withCommand("--default-time-zone=+00:00");
            MYSQL.start();
        } else MYSQL = null;
    }

    @DynamicPropertySource
    static void connection(DynamicPropertyRegistry registry) {
        if (MYSQL != null) {
            registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
            registry.add("spring.datasource.username", MYSQL::getUsername);
            registry.add("spring.datasource.password", MYSQL::getPassword);
        } else {
            String url = System.getenv("FB_TEST_URL");
            if (!url.matches("jdbc:mysql://[^/]+/foodbridge_test(\\?.*)?"))
                throw new IllegalStateException("Use a dedicated foodbridge_test database.");
            registry.add("spring.datasource.url",()->url);
        }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate db;
    @Autowired TestClock clock;
    @Autowired Jobs jobs;
    static final String PASSWORD="LocalTestReviewer42!";
    static final String REVIEWER="reviewer@example.test";
    static final String LOT="/api/listings";
    static final String BOOK="/api/reservations";
    static final String INBOX="/api/notifications";
    static final String REPORT="/api/reports/impact";
    static final String QUEUE="/api/review/organizations";
    static final String RANGE="?from=2030-04-01T00:00:00Z&to=2030-05-01T00:00:00Z";
    @org.junit.jupiter.api.BeforeEach
    void nextRateWindow() { clock.advance(61); }

    String reviewer;
    String donor;
    String recipient;
    String donorEmail;
    String recipientEmail;
    record User(String token, String email, long org, long id) {}
    record Result(int status, JsonNode body, String cache) {}

    static String uuid() { return UUID.randomUUID().toString(); }
    static ObjectNode body(Object... fields) {
        var obj=Wire.JSON.createObjectNode();
        for(int i=0;i<fields.length;i+=2) obj.set(fields[i].toString(),Wire.JSON.valueToTree(fields[i+1]));
        return obj;
    }
    String future(long seconds) { return clock.instant().plusSeconds(seconds).toString(); }

    Result request(String method, String uri, String token, Object input, String key) throws Exception {
        var builder=MockMvcRequestBuilders.request(HttpMethod.valueOf(method),uri);
        if(token!=null) builder.header("Authorization","Bearer "+token);
        if(key!=null) builder.header("Idempotency-Key",key);
        if(input!=null) builder.contentType(MediaType.APPLICATION_JSON).content(Wire.JSON.writeValueAsBytes(input));
        var response=mvc.perform(builder).andReturn().getResponse();
        var dto=Wire.check(method.toLowerCase(Locale.ROOT),uri,response);
        return new Result(response.getStatus(),dto,response.getHeader("Cache-Control"));
    }

    // Digest all persistent columns for rejected writes, including notices, history and immutable replays.
    String snapshot() throws Exception {
        var digest=MessageDigest.getInstance("SHA-256");
        for (String table : List.of("organization","account","food_listing","reservation","pickup","verification",
                                     "donation_template","correction","activity","notification","reservation_request",
                                     "handover_feedback","persistent_login_session")) {
            db.query("SELECT * FROM "+table+" ORDER BY id",(org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                for(int column=1;column<=rs.getMetaData().getColumnCount();column++) {
                    byte[] value=rs.getBytes(column);
                    digest.update((byte)(value==null ? 0 : 1));
                    if(value!=null) digest.update(value);
                }
            });
        }
        return HexFormat.of().formatHex(digest.digest());
    }

    JsonNode call(int expected, String method, String uri, String token, Object input, String key) throws Exception {
        boolean unchanged=expected>=400 && !method.equals("GET");
        String before=unchanged?snapshot():null;
        Result r=request(method,uri,token,input,key);
        assertEquals(expected,r.status,method+" "+uri+" "+(r.body==null ? "" : r.body.path("code").asText()));
        if(unchanged) assertEquals(before,snapshot(),method+" "+uri);
        if(expected==200 && (uri.endsWith("/code") || uri.endsWith("/login"))) assertTrue(r.cache.contains("no-store"));
        return r.body;
    }
    JsonNode get(int status,String uri,String token)throws Exception {return call(status,"GET",uri,token,null,null);}
    JsonNode post(int status,String uri,String token,Object input)throws Exception {return call(status,"POST",uri,token,input,null);}
    JsonNode patch(int status,String uri,String token,Object input)throws Exception {return call(status,"PATCH",uri,token,input,null);}
    String login(String email)throws Exception {
        return post(200,"/api/auth/login",null,body("email",email,"password",PASSWORD)).get("accessToken").asText();
    }
    ObjectNode details(String type) {
        return body("name","Casey","type",type,"email",uuid()+"@example.test","password",PASSWORD,
                    "organizationName","Organization "+uuid(),"contact","Demo desk","area","Central");
    }
    User signup(String type,boolean approve)throws Exception {
        var account=post(201,"/api/auth/register",null,details(type));
        String email=account.get("email").asText();
        long org=account.at("/organization/id").asLong();
        String token=login(email);
        if(approve) post(200,QUEUE+"/"+org+"/decision",reviewer,body("version",0,"decision","APPROVED"));
        return new User(token,email,org,account.get("id").asLong());
    }
    void members() throws Exception {
        reviewer=login(REVIEWER);
        var d=signup("DONOR",true);
        var r=signup("RECIPIENT",true);
        donor=d.token; donorEmail=d.email;
        recipient=r.token; recipientEmail=r.email;
    }
    ObjectNode food(String unit,int amount,long seconds) {
        return body("name","Apple %_ crate","category","PRODUCE","quantity",amount,"unit",unit,
            "preparedAt",future(-60),"deadline",future(seconds),"storage","Chilled",
            "allergens",List.of("NONE_DECLARED"),"area","Central","address","11 Demo Place");
    }
    long publish(String unit,int amount,long seconds)throws Exception {
        long id=post(201,LOT,donor,food(unit,amount,seconds)).get("id").asLong();
        post(200,LOT+"/"+id+"/publish",donor,body("version",0));
        return id;
    }
    ObjectNode intent(int amount) { return body("quantity",amount,"termsVersion",0,"proposedAt",future(60)); }
    JsonNode reserve(int status,long lot,String who,String key,Object input)throws Exception {
        return call(status,"POST",LOT+"/"+lot+"/reservations",who,input,key);
    }
    String booking(JsonNode b) { return BOOK+"/"+b.get("id").asLong(); }
    String pickup(JsonNode b) { return "/api/pickups/"+b.at("/pickup/id").asLong(); }
    int version(JsonNode b) { return b.path("version").asInt(); }
    JsonNode accept(String actor,JsonNode b)throws Exception {
        return patch(200,booking(b)+"/pickup-slot",actor,body("version",version(b),"action","ACCEPT"));
    }
    JsonNode confirmed(long lot,int amount)throws Exception {
        return accept(donor,reserve(201,lot,recipient,uuid(),intent(amount)));
    }
    String issue(JsonNode b)throws Exception {
        return post(200,pickup(b)+"/code",recipient,body("version",version(b))).get("code").asText();
    }
    JsonNode collect(JsonNode b,String code,int amount)throws Exception {
        return post(200,pickup(b)+"/confirm-collection",donor,body("version",version(b),"code",code,"quantity",amount));
    }
    long count(String query,Object... args) { return db.queryForObject(query,Long.class,args); }

    List<Result> race(Callable<Result> first,Callable<Result> second)throws Exception {
        var start=new CyclicBarrier(2);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->{start.await(10,TimeUnit.SECONDS);return first.call();});
            var b=pool.submit(()->{start.await(10,TimeUnit.SECONDS);return second.call();});
            return List.of(a.get(30,TimeUnit.SECONDS),b.get(30,TimeUnit.SECONDS));
        }
    }
}
