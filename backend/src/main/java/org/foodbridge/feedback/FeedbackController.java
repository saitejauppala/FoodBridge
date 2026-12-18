package org.foodbridge.feedback;

import org.foodbridge.access.Actor;
import org.foodbridge.common.Filters;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import static org.foodbridge.common.Rules.*;

@RestController
@RequestMapping("/api")
class FeedbackController {
    private final FeedbackService feedback;
    FeedbackController(FeedbackService feedback) { this.feedback=feedback; }

    @PostMapping("/pickups/{id}/feedback") @ResponseStatus(HttpStatus.CREATED)
    FeedbackService.FeedbackView submitFeedback(@AuthenticationPrincipal Actor a, @PathVariable String id,
                                                @RequestBody FeedbackService.FeedbackInput input) {
        return feedback.submit(a,id(id),input);
    }

    @GetMapping("/me/feedback")
    Page<FeedbackService.FeedbackView> listFeedback(@AuthenticationPrincipal Actor a,
                                                   @RequestParam MultiValueMap<String,String> params) {
        return feedback.list(a,Filters.paged(params,"pickupId"));
    }

    @GetMapping("/me/feedback/summary")
    FeedbackService.FeedbackSummary feedbackSummary(@AuthenticationPrincipal Actor a) { return feedback.summary(a); }

    @PostMapping("/feedback/{id}/response") @ResponseStatus(HttpStatus.CREATED)
    FeedbackService.FeedbackView respondToFeedback(@AuthenticationPrincipal Actor a, @PathVariable String id,
                                                   @RequestBody FeedbackService.ResponseInput input) {
        return feedback.respond(a,id(id),input);
    }
}
