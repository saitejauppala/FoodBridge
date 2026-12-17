package org.foodbridge.bookings;

import org.foodbridge.access.Actor;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import static org.foodbridge.common.Rules.*;

@RestController
@RequestMapping("/api/pickups/{id}")
class HandoverController {
    private final Handover handover;
    HandoverController(Handover handover) { this.handover = handover; }

    @PostMapping("/code")
    ResponseEntity<Handover.CodeReceipt> issueCode(@AuthenticationPrincipal Actor a, @PathVariable String id,
                                                   @RequestBody Version input) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(handover.issue(a,id(id),input.version()));
    }

    @PostMapping("/confirm-collection")
    Booking confirmCollection(@AuthenticationPrincipal Actor a, @PathVariable String id,
                              @RequestBody Handover.Collection input) {
        return handover.collect(a,id(id),input);
    }

    @PostMapping("/verify")
    Booking verifyReceipt(@AuthenticationPrincipal Actor a, @PathVariable String id, @RequestBody Handover.Receipt input) {
        return handover.verify(a,id(id),input);
    }

    @PostMapping("/corrections") @ResponseStatus(HttpStatus.CREATED)
    Booking proposeCorrection(@AuthenticationPrincipal Actor a, @PathVariable String id,
                              @RequestBody Handover.CorrectionInput input) {
        return handover.propose(a,id(id),input);
    }

    @PostMapping("/corrections/{revision}/accept")
    Booking acceptCorrection(@AuthenticationPrincipal Actor a, @PathVariable String id, @PathVariable String revision,
                             @RequestBody Version input) {
        return handover.accept(a,id(id),id(revision),input.version());
    }
}
