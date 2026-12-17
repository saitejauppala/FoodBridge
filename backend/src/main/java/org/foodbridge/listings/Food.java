package org.foodbridge.listings;

import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import static org.foodbridge.common.Failure.*;
import static org.foodbridge.common.Rules.*;

public record Food(String name, String category, BigDecimal quantity, String unit, Instant preparedAt,
                   Instant bestBefore, Instant deadline, String storage, List<String> allergens, String area,
                   String address) {
    public static class Input {
        @JsonSetter(nulls=Nulls.FAIL) public String name;
        @JsonSetter(nulls=Nulls.FAIL) public String category;
        @JsonSetter(nulls=Nulls.FAIL) public BigDecimal quantity;
        @JsonSetter(nulls=Nulls.FAIL) public String unit;
        @JsonSetter(nulls=Nulls.FAIL) public String preparedAt;
        @JsonSetter(nulls=Nulls.FAIL) public String deadline;
        @JsonSetter(nulls=Nulls.FAIL) public String storage;
        @JsonSetter(nulls=Nulls.FAIL,contentNulls=Nulls.FAIL) public List<String> allergens;
        @JsonSetter(nulls=Nulls.FAIL) public String area;
        @JsonSetter(nulls=Nulls.FAIL) public String address;
        private String bestBefore;
        private boolean provided;
        @JsonSetter("bestBefore") public void bestBefore(String value) {
            provided = true;
            bestBefore = value;
        }

        private static <T> T select(T value, T previous) { return value == null ? previous : value; }

        public Food merge(Food old, Instant now) {
            if (provided && bestBefore == null && old == null) throw bad("bestBefore", "Omit absent values.");
            String u = choice("unit", select(unit,old == null ? null : old.unit), UNITS);
            var food = new Food(
                text("name",select(name, old == null ? null : old.name),1,120),
                choice("category",select(category, old == null ? null : old.category),CATEGORIES),
                org.foodbridge.common.Rules.quantity("quantity",select(quantity, old == null ? null : old.quantity),u), u,
                preparedAt == null && old != null ? old.preparedAt : time("preparedAt",preparedAt),
                !provided && old != null ? old.bestBefore : bestBefore == null ? null : time("bestBefore",bestBefore),
                deadline == null && old != null ? old.deadline : time("deadline",deadline),
                note("storage",select(storage, old == null ? null : old.storage)),
                declarations(select(allergens,old == null ? null : old.allergens)),
                org.foodbridge.common.Rules.area(select(area,old == null ? null : old.area)),
                text("address",select(address,old == null ? null : old.address),5,300));
            food.validateTimes(now);
            if (food.equals(old)) throw bad("body", "Change at least one food detail.");
            return food;
        }

        private List<String> declarations(List<String> list) {
            if (list == null || list.isEmpty()) throw bad("allergens", "Provide an allergen declaration.");
            var values = list.stream().map(a -> choice("allergens",a,ALLERGENS)).toList();
            if (new HashSet<>(values).size() != values.size()) throw bad("allergens", "Remove duplicate declarations.");
            if (values.size() > 1 && (values.contains("NONE_DECLARED") || values.contains("UNKNOWN")))
                throw invalid("allergens", "Use UNKNOWN or NONE_DECLARED alone.");
            return values;
        }
    }
    public static final class Patch extends Input { public Long version; }

    public void validateTimes(Instant now) {
        if (preparedAt.isAfter(now)) throw invalid("preparedAt", "Preparation cannot be in the future.");
        if (!deadline.isAfter(now)) throw invalid("deadline", "Choose a future pickup deadline.");
        if (bestBefore != null && bestBefore.isBefore(deadline))
            throw invalid("bestBefore", "Best before cannot precede the pickup deadline.");
    }
}
