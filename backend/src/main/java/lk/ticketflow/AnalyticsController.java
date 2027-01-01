package lk.ticketflow;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AnalyticsController {
    private final Accounts accounts;
    private final AnalyticsService analytics;

    public AnalyticsController(Accounts accounts, AnalyticsService analytics) {
        this.accounts = accounts;
        this.analytics = analytics;
    }

    @GetMapping("/api/v1/admin/analytics")
    public AnalyticsService.Dashboard dashboard(HttpServletRequest request) {
        accounts.requireAdmin(request);
        return analytics.dashboard();
    }
}
