package org.foodbridge.common;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.DateTimeException;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import static org.foodbridge.common.Failure.*;

public final class Rules {
    private Rules() {}
    public static final long MAX_INTEGER = 9007199254740991L;
    public static final Set<String> CATEGORIES = Set.of("PREPARED","PRODUCE","BAKERY","PACKAGED","OTHER");
    public static final Set<String> UNITS = Set.of("KG","PIECE");
    public static final Set<String> ALLERGENS = Set.of("UNKNOWN","NONE_DECLARED","MILK","EGG","FISH",
        "SHELLFISH","TREE_NUT","PEANUT","WHEAT","SOY","SESAME","OTHER");
    public static final Set<String> STATES = Set.of("DRAFT","AVAILABLE","ALLOCATED","CLOSED","EXPIRED");
    public static final Set<String> STATUSES = Set.of("RESERVED","PICKUP_CONFIRMED","COLLECTED","DISPUTED",
        "VERIFIED","CANCELLED","EXPIRED");

    public record Version(Long version) {}
    public record Reason(Long version, String reason) {}
    public record Page<T>(List<T> items, long page, int size, long total) {}

    public static String text(String field, String value, int min, int max) {
        if (value == null) throw bad(field, "This field is required.");
        String s = value.strip();
        int length = s.codePointCount(0, s.length());
        if (length < min || length > max) throw bad(field, "Enter " + min + " to " + max + " characters.");
        return s;
    }

    public static String note(String field, String value) {
        return text(field, value, 1, 500);
    }

    public static String area(String value) {
        return text("area", value, 1, 80).replaceAll("(?U)\\s+", " ");
    }

    public static String choice(String field, String value, Set<String> allowed) {
        if (value == null || !allowed.contains(value.strip())) throw bad(field, "Choose a supported value.");
        return value.strip();
    }

    public static long integer(String field, String raw, long min, long max) {
        if (raw != null && raw.matches("[0-9]{1,16}")) {
            long value = Long.parseLong(raw);
            if (value >= min && value <= max) return value;
        }
        throw bad(field, "Enter an integer between " + min + " and " + max + ".");
    }

    public static long id(String raw) {
        return integer("id", raw, 1, MAX_INTEGER);
    }

    public static long version(String field, Long value) {
        if (value == null || value < 0 || value > MAX_INTEGER) throw bad(field, "Provide a valid version.");
        return value;
    }

    public static void checkVersion(Long supplied, long current) {
        if (version("version", supplied) != current)
            throw conflict("STALE_VERSION", "This record changed. Refresh it and review the current details.");
    }

    public static BigDecimal quantity(String field, BigDecimal q, String unit) {
        if (q == null) throw bad(field, "Enter an amount.");
        if (q.signum() <= 0 || q.scale() > 3 || q.compareTo(new BigDecimal("999999999.999")) > 0)
            throw invalid(field, "Enter 0.001 to 999999999.999 with at most three decimal places.");
        if ("PIECE".equals(unit) && q.stripTrailingZeros().scale() > 0)
            throw invalid(field, "Use whole pieces.");
        return q.setScale(3);
    }

    public static Instant time(String field, String raw) {
        try {
            String value = text(field, raw, 1, 64).toUpperCase(Locale.ROOT);
            if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})"))
                throw new DateTimeException("offset");
            Instant t = OffsetDateTime.parse(value).toInstant();
            if (t.isBefore(Instant.parse("1000-01-01T00:00:00Z")) || !t.isBefore(Instant.parse("+10000-01-01T00:00:00Z")))
                throw new DateTimeException("range");
            return t.truncatedTo(ChronoUnit.MICROS);
        } catch (DateTimeException ex) {
            throw bad(field, "Use an RFC 3339 date and time with an explicit offset.");
        }
    }

    public static Instant instant(ResultSet rs, String column) throws SQLException {
        var ts = rs.getTimestamp(column);
        return ts == null ? null : ts.toInstant();
    }

    public static Timestamp sql(Instant instant) {
        return instant == null ? null : Timestamp.from(instant);
    }
}
