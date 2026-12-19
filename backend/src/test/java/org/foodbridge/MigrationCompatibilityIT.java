package org.foodbridge;

import java.sql.*;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.testcontainers.containers.MySQLContainer;
import static org.junit.jupiter.api.Assertions.*;

/** Independent empty disposable schemas; never clean, repair or edit Flyway history. */
class MigrationCompatibilityIT {
    @ParameterizedTest @ValueSource(ints={5,6})
    void upgradesExistingHistoryAndPreservesAccounts(int version) throws Exception {
        MySQLContainer<?> mysql=null;
        String url=System.getenv("FB_TEST_URL"), user=System.getenv("FB_TEST_USER"), password=System.getenv("FB_TEST_PASSWORD");
        if(url==null) {
            mysql=new MySQLContainer<>("mysql:8.4.8").withDatabaseName("foodbridge_migration_v"+version);
            mysql.start(); url=mysql.getJdbcUrl(); user=mysql.getUsername(); password=mysql.getPassword();
        } else {
            if(!url.matches("jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/foodbridge_test(\\?.*)?"))
                throw new IllegalStateException("Local migration checks require the disposable loopback runner.");
            url=url.replace("/foodbridge_test","/foodbridge_migration_v"+version);
        }
        try {
            var old=Flyway.configure().dataSource(url,user,password).cleanDisabled(true).target(Integer.toString(version)).load();
            old.migrate();
            Map<String,Integer> checksums=new HashMap<>();
            for(var m:old.info().applied()) checksums.put(m.getVersion().toString(),m.getChecksum());
            try(var connection=DriverManager.getConnection(url,user,password); var sql=connection.createStatement()) {
                sql.executeUpdate("INSERT INTO account(email,password_hash,name,role,created_at,updated_at) VALUES('migration@example.test','synthetic-not-a-login','Preserved reviewer','REVIEWER',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))");
                if(version==6) sql.executeUpdate("INSERT INTO persistent_login_session(id,account_id,token_hash,created_at,last_used_at,expires_at) VALUES('00000000-0000-0000-0000-000000000001',1,UNHEX(REPEAT('00',32)),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 7 DAY))");
            }
            var latest=Flyway.configure().dataSource(url,user,password).cleanDisabled(true).load();
            latest.migrate(); latest.validate();
            assertEquals(7,latest.info().applied().length);
            for(var m:latest.info().applied()) if(checksums.containsKey(m.getVersion().toString()))
                assertEquals(checksums.get(m.getVersion().toString()),m.getChecksum());
            try(var connection=DriverManager.getConnection(url,user,password); var sql=connection.createStatement()) {
                try(var r=sql.executeQuery("SELECT name FROM account WHERE email='migration@example.test'")) { assertTrue(r.next()); assertEquals("Preserved reviewer",r.getString(1)); }
                if(version==6) try(var r=sql.executeQuery("SELECT revoked_at FROM persistent_login_session")) { assertTrue(r.next()); assertNotNull(r.getTimestamp(1)); }
            }
            assertEquals(0,latest.migrate().migrationsExecuted);
        } finally { if(mysql!=null) mysql.stop(); }
    }
}
