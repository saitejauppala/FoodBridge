package org.foodbridge.listings;

import org.foodbridge.access.Actor;
import org.foodbridge.common.Filters;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import static org.foodbridge.common.Rules.*;
import static org.foodbridge.listings.Listings.*;

@RestController
@RequestMapping("/api")
class ListingController {
    private final Listings listings;
    ListingController(Listings listings) { this.listings = listings; }

    @PostMapping("/listings") @ResponseStatus(HttpStatus.CREATED)
    OwnListing createDraft(@AuthenticationPrincipal Actor a, @RequestBody Food.Input input) {
        return listings.create(a,input);
    }

    @PatchMapping("/listings/{id}")
    OwnListing editListing(@AuthenticationPrincipal Actor a, @PathVariable String id, @RequestBody Food.Patch input) {
        return listings.edit(a,id(id),input);
    }

    @PostMapping("/listings/{id}/publish")
    OwnListing publishListing(@AuthenticationPrincipal Actor a, @PathVariable String id, @RequestBody Version input) {
        return listings.publish(a,id(id),input.version());
    }

    @PostMapping("/listings/{id}/close")
    OwnListing closeListing(@AuthenticationPrincipal Actor a, @PathVariable String id, @RequestBody Reason input) {
        return listings.close(a,id(id),input);
    }

    @GetMapping("/me/listings")
    Page<OwnListing> listMyListings(@AuthenticationPrincipal Actor a, @RequestParam MultiValueMap<String,String> params) {
        return listings.mine(a,Filters.paged(params,"state","q","category"));
    }

    @GetMapping("/listings")
    Page<Offer> discoverListings(@AuthenticationPrincipal Actor a, @RequestParam MultiValueMap<String,String> params) {
        return listings.discover(a,Filters.paged(params,"q","area","category","unit","minQty","excludeAllergens","deadlineBefore"));
    }

    @GetMapping("/listings/{id}")
    Detail getListing(@AuthenticationPrincipal Actor a, @PathVariable String id) { return listings.get(a,id(id)); }
}
