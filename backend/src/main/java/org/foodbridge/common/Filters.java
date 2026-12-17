package org.foodbridge.common;

import java.util.*;
import org.springframework.util.MultiValueMap;
import static org.foodbridge.common.Failure.bad;
import static org.foodbridge.common.Rules.*;

public final class Filters {
    private final MultiValueMap<String,String> values;
    public final long page;
    public final int size;

    private Filters(MultiValueMap<String,String> values, boolean paged, String... keys) {
        this.values = values;
        var allowed = new HashSet<>(List.of(keys));
        if (paged) allowed.addAll(List.of("page", "size"));
        values.forEach((key, entries) -> {
            if (!allowed.contains(key)) throw bad("query", "Unsupported filter.");
            if (entries.isEmpty() || entries.stream().anyMatch(s -> s == null || s.isBlank())
                || entries.size() > 1 && !key.equals("excludeAllergens"))
                throw bad(key, "Check this filter.");
        });
        page = has("page") ? integer("page", get("page"), 0, MAX_INTEGER) : 0;
        size = has("size") ? (int)integer("size", get("size"), 1, 50) : 10;
    }

    public static Filters paged(MultiValueMap<String,String> values, String... keys) {
        return new Filters(values, true, keys);
    }

    public static Filters report(MultiValueMap<String,String> values) {
        return new Filters(values, false, "from", "to", "category", "status");
    }

    public long offset() { return page * size; }
    public boolean has(String key) { return values.containsKey(key); }
    public String get(String key) { return values.getFirst(key); }
    public List<String> all(String key) { return values.getOrDefault(key, List.of()); }
    public String one(String key, Set<String> options) { return choice(key, get(key), options); }
}
