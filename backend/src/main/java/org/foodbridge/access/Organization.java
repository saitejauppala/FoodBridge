package org.foodbridge.access;

import java.time.Instant;
import jakarta.persistence.*;

@Entity
class Organization {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) Long id;
    String name;
    String type;
    String contact;
    String area;
    String decision;
    String reason;
    Long reviewerId;
    Instant reviewedAt;
    Instant createdAt;
    Instant updatedAt;
    @Version int version;

    AccessService.OrganizationView view() {
        return new AccessService.OrganizationView(id, name, type, area, decision,
            "REJECTED".equals(decision) ? reason : null);
    }
}
