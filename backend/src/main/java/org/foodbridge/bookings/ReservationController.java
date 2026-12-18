package org.foodbridge.bookings;

import org.foodbridge.access.Actor;
import org.foodbridge.common.Filters;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

import static org.foodbridge.common.Rules.*;

@RestController
@RequestMapping("/api")
class ReservationController {
    private final Bookings bookings;
    private final Reservations reservations;

    ReservationController(Bookings bookings, Reservations reservations) {
        this.bookings = bookings;
        this.reservations = reservations;
    }

    @PostMapping("/listings/{id}/reservations") @ResponseStatus(HttpStatus.CREATED)
    Booking reserve(@AuthenticationPrincipal Actor a, @PathVariable String id,
                    @RequestHeader("Idempotency-Key") String key, @RequestBody Reservations.Reserve input) {
        return reservations.reserve(a,id(id),key,input);
    }

    @GetMapping("/reservations")
    Page<Booking> listReservations(@AuthenticationPrincipal Actor a, @RequestParam MultiValueMap<String,String> params) {
        return bookings.list(a, Filters.paged(params,"status","listingId"));
    }

    @GetMapping("/reservations/{id}")
    Booking getReservation(@AuthenticationPrincipal Actor a, @PathVariable String id) { return bookings.get(a,id(id)); }

    @GetMapping("/me/disputes")
    Page<Booking> listDonorDisputes(@AuthenticationPrincipal Actor a, @RequestParam MultiValueMap<String,String> params) {
        return bookings.disputes(a,Filters.paged(params,"status","from","to"));
    }

    @GetMapping("/reservations/{id}/corrections")
    Page<Booking.Correction> correctionHistory(@AuthenticationPrincipal Actor a, @PathVariable String id,
                                              @RequestParam MultiValueMap<String,String> params) {
        return bookings.corrections(a,id(id),Filters.paged(params));
    }

    @PatchMapping("/reservations/{id}/pickup-slot")
    Booking updateSlot(@AuthenticationPrincipal Actor a, @PathVariable String id, @RequestBody Reservations.Slot input) {
        return reservations.slot(a,id(id),input);
    }

    @PostMapping("/reservations/{id}/cancel")
    Booking cancelReservation(@AuthenticationPrincipal Actor a, @PathVariable String id, @RequestBody Reason input) {
        return reservations.cancel(a,id(id),input);
    }
}
