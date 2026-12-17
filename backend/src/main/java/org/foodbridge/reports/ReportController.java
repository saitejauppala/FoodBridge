package org.foodbridge.reports;

import org.foodbridge.access.Actor;
import org.foodbridge.common.Filters;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/reports")
class ReportController {
    private final Reports reports;
    ReportController(Reports reports) { this.reports = reports; }

    @GetMapping("/impact")
    Reports.Impact getImpact(@AuthenticationPrincipal Actor a, @RequestParam MultiValueMap<String,String> params) {
        return reports.impact(a,Filters.report(params));
    }

    @GetMapping(value="/impact.csv",produces="text/csv")
    ResponseEntity<String> exportImpact(@AuthenticationPrincipal Actor a, @RequestParam MultiValueMap<String,String> params) {
        var report = reports.impact(a,Filters.report(params));
        return ResponseEntity.ok().contentType(MediaType.parseMediaType("text/csv;charset=UTF-8"))
            .header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"foodbridge-impact.csv\"")
            .body(Reports.csv(report));
    }
}
