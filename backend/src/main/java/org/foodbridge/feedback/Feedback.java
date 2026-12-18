package org.foodbridge.feedback;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name="handover_feedback")
class Feedback {
    @Id @GeneratedValue(strategy=GenerationType.IDENTITY) Long id;
    @Column(nullable=false, unique=true) long pickupId;
    long recipientActor;
    Integer foodQuality;
    Integer taste;
    Integer freshness;
    Integer packaging;
    Integer quantityAccuracy;
    Integer pickupCoordination;
    int overall;
    @Column(length=2000) String comments;
    Instant createdAt;
    @Column(length=2000) String donorResponse;
    Long responseActor;
    Instant respondedAt;
    @Version int version;
}
