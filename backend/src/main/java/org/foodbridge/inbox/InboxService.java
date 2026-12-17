package org.foodbridge.inbox;

import java.time.*;
import java.sql.*;
import java.util.*;
import org.foodbridge.access.Actor;
import org.foodbridge.common.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static org.foodbridge.common.Rules.*;

@Service
public class InboxService {
    public record Notice(long id, String kind, String resource, long resourceId, String message,
                         Instant createdAt, Instant readAt) {}
    public record Inbox(List<Notice> items, long page, int size, long total, long unreadCount) {}
    private final JdbcClient db;
    private final Clock clock;
    public InboxService(JdbcClient db, Clock clock) { this.db = db; this.clock = clock; }

    private static Notice notice(ResultSet r, int i) throws SQLException {
        return new Notice(r.getLong("id"),r.getString("kind"),r.getString("resource"),r.getLong("resource_id"),
            r.getString("message"),instant(r,"created_at"),instant(r,"read_at"));
    }

    @Transactional(readOnly=true)
    public Inbox list(Actor a, Filters f) {
        a.member();
        boolean unread = f.has("unreadOnly") && f.one("unreadOnly", Set.of("true","false")).equals("true");
        String where = " FROM notification WHERE account_id=?" + (unread ? " AND read_at IS NULL" : "");
        var items = db.sql("SELECT *" + where + " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?")
            .params(a.id(),f.size,f.offset()).query(InboxService::notice).list();
        long count = db.sql("SELECT COUNT(*) FROM notification WHERE account_id=? AND read_at IS NULL")
            .param(a.id()).query(Long.class).single();
        long total = unread ? count : db.sql("SELECT COUNT(*)" + where).param(a.id()).query(Long.class).single();
        return new Inbox(items,f.page,f.size,total,count);
    }

    @Transactional
    public Notice read(Actor a, long id) {
        a.member();
        db.sql("UPDATE notification SET read_at=? WHERE account_id=? AND id=? AND read_at IS NULL")
            .params(sql(clock.instant()),a.id(),id).update();
        return db.sql("SELECT * FROM notification WHERE account_id=? AND id=?")
            .params(a.id(),id).query(InboxService::notice).optional().orElseThrow(Failure::missing);
    }
}
