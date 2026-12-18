package org.foodbridge.feedback;

import java.util.Optional;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.*;

interface FeedbackRepository extends JpaRepository<Feedback,Long> {
    boolean existsByPickupId(long pickupId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select f from Feedback f where f.id=:id")
    Optional<Feedback> lockById(long id);
}
