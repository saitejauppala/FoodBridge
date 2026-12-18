package org.foodbridge.listings;

import org.foodbridge.access.Actor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import static org.foodbridge.common.Rules.id;

@RestController
@RequestMapping("/api/me/templates")
class DonationTemplateController {
    private final DonationTemplates templates;

    DonationTemplateController(DonationTemplates templates) {
        this.templates = templates;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    DonationTemplate createTemplate(@AuthenticationPrincipal Actor actor,
                                    @RequestBody DonationTemplate.TemplateInput input) {
        return templates.create(actor,input);
    }

    @GetMapping
    java.util.List<DonationTemplate> listTemplates(@AuthenticationPrincipal Actor actor) {
        return templates.list(actor);
    }

    @GetMapping("/{id}")
    DonationTemplate getTemplate(@AuthenticationPrincipal Actor actor, @PathVariable String id) {
        return templates.get(actor,id(id));
    }

    @PutMapping("/{id}")
    DonationTemplate updateTemplate(@AuthenticationPrincipal Actor actor, @PathVariable String id,
                                    @RequestBody DonationTemplate.TemplateInput input) {
        return templates.update(actor,id(id),input);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteTemplate(@AuthenticationPrincipal Actor actor, @PathVariable String id) {
        templates.delete(actor,id(id));
    }
}
