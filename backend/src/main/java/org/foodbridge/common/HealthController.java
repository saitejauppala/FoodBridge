package org.foodbridge.common;

import java.sql.SQLException;
import javax.sql.DataSource;
import org.springframework.boot.availability.ApplicationAvailability;
import org.springframework.boot.availability.ReadinessState;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class HealthController {
    private final ApplicationAvailability availability;
    private final DataSource database;

    HealthController(ApplicationAvailability availability, DataSource database) {
        this.availability = availability;
        this.database = database;
    }

    @GetMapping("/health")
    ResponseEntity<Void> health() {
        if (availability.getReadinessState() == ReadinessState.ACCEPTING_TRAFFIC) {
            try (var connection = database.getConnection()) {
                if (connection.isValid(2)) return ResponseEntity.ok().build();
            } catch (SQLException unavailable) {
                // Never include connection details in a public response.
            }
        }
        return ResponseEntity.status(503).build();
    }
}
