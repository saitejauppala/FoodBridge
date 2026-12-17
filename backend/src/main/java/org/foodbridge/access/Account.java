package org.foodbridge.access;

import java.time.Instant;
import jakarta.persistence.*;

@Entity
class Account {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) Long id;
    String email;
    String passwordHash;
    String name;
    boolean active;
    String role;
    @OneToOne(cascade = CascadeType.PERSIST)
    @JoinColumn(name="organization_id") Organization organization;
    Instant createdAt;
    Instant updatedAt;
    @Version int version;

    Actor actor() {
        return new Actor(id, role, organization == null ? null : organization.id,
            organization == null ? null : organization.decision);
    }

    AccessService.AccountView view() {
        return new AccessService.AccountView(id, name, email, role, organization == null ? null : organization.view());
    }
}
