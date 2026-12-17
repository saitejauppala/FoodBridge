package org.foodbridge.bookings;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.foodbridge.access.Actor;

public record Booking(long id, BookedFood listing, String donorName, String recipientName, BigDecimal quantity,
                      String status, Instant proposedAt, String proposedBy, Pickup pickup, String address,
                      String contact, Evidence evidence, String cancellationReason, List<String> actions,
                      Instant createdAt, Instant updatedAt, int version) {
    public record BookedFood(long id, String name, String category, String unit, Instant preparedAt,
                             Instant bestBefore, Instant deadline, String storage, List<String> allergens, String area) {}
    public record Pickup(long id, Instant scheduledAt, Instant collectedAt) {}
    public record Correction(long revision, String proposedBy, BigDecimal quantity, String reason, Instant createdAt,
                             Instant acceptedAt) {}
    public record Evidence(BigDecimal donorQty, String donorNote, BigDecimal recipientQty, String recipientNote,
                           Correction latestCorrection, BigDecimal verifiedQty, Instant verifiedAt) {}

    static List<String> actions(Actor a, String state, String proposer, Instant proposed, Instant now, Correction last) {
        var result = new ArrayList<String>();
        switch (state) {
            case "RESERVED" -> {
                if (!a.role().equals(proposer)) {
                    result.add("PROPOSE");
                    if (proposed.isAfter(now)) result.add("ACCEPT");
                }
                result.add("CANCEL");
            }
            case "PICKUP_CONFIRMED" -> {
                result.add(a.donor() ? "COLLECT" : "ISSUE_CODE");
                result.add("CANCEL");
            }
            case "COLLECTED" -> { if (!a.donor()) result.add("VERIFY"); }
            case "DISPUTED" -> {
                if (last == null || !last.proposedBy().equals(a.role())) {
                    result.add("CORRECT");
                    if (last != null) result.add("ACCEPT_CORRECTION");
                }
            }
        }
        return result;
    }
}
