package org.foodbridge.listings;

import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;

import static org.foodbridge.common.Failure.*;
import static org.foodbridge.common.Rules.*;

public record DonationTemplate(long id, String templateName, String name, String description, String category,
        BigDecimal quantity, String unit, String storage, List<String> allergens, String area,
        String address, Instant createdAt, Instant updatedAt) {

    public static class TemplateInput {
        @JsonSetter(nulls=Nulls.FAIL) public String templateName;
        @JsonSetter(nulls=Nulls.FAIL) public String name;
        @JsonSetter(nulls=Nulls.FAIL) public String description;
        @JsonSetter(nulls=Nulls.FAIL) public String category;
        @JsonSetter(nulls=Nulls.FAIL) public BigDecimal quantity;
        @JsonSetter(nulls=Nulls.FAIL) public String unit;
        @JsonSetter(nulls=Nulls.FAIL) public String storage;
        @JsonSetter(nulls=Nulls.FAIL,contentNulls=Nulls.FAIL) public List<String> allergens;
        @JsonSetter(nulls=Nulls.FAIL) public String area;
        @JsonSetter(nulls=Nulls.FAIL) public String address;

        Values validate() {
            String u = choice("unit",unit,UNITS);
            if (allergens == null || allergens.isEmpty()) throw bad("allergens","Provide an allergen declaration.");
            var declared = allergens.stream().map(a -> choice("allergens",a,ALLERGENS)).toList();
            if (new HashSet<>(declared).size() != declared.size())
                throw bad("allergens","Remove duplicate declarations.");
            if (declared.size() > 1 && (declared.contains("NONE_DECLARED") || declared.contains("UNKNOWN")))
                throw invalid("allergens","Use UNKNOWN or NONE_DECLARED alone.");
            return new Values(text("templateName",templateName,1,120),
                text("name",name,1,120),note("description",description),choice("category",category,CATEGORIES),
                org.foodbridge.common.Rules.quantity("quantity",quantity,u),u,note("storage",storage),declared,
                org.foodbridge.common.Rules.area(area),text("address",address,5,300));
        }
    }

    record Values(String templateName, String name, String description, String category, BigDecimal quantity, String unit,
                  String storage, List<String> allergens, String area, String address) {}
}
