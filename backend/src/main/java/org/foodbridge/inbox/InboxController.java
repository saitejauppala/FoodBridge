package org.foodbridge.inbox;

import org.foodbridge.access.Actor;
import org.foodbridge.common.Filters;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import static org.foodbridge.common.Rules.id;

@RestController
@RequestMapping("/api/notifications")
class InboxController {
    private final InboxService inbox;
    InboxController(InboxService inbox) { this.inbox = inbox; }

    @GetMapping
    InboxService.Inbox listNotifications(@AuthenticationPrincipal Actor a, @RequestParam MultiValueMap<String,String> params) {
        return inbox.list(a, Filters.paged(params,"unreadOnly"));
    }

    @PatchMapping("/{id}/read")
    InboxService.Notice readNotification(@AuthenticationPrincipal Actor a, @PathVariable String id) {
        return inbox.read(a,id(id));
    }
}
