package lk.ticketflow;

import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import lk.ticketflow.AnalyticsRepository.EventStats;

@Service
public class AnalyticsService {
    public record Dashboard(long bookings, long payments, long tickets, long revenueLkr,
                            List<EventStats> events, long pending, Instant updatedAt) {}
    private final AnalyticsRepository repository;

    public AnalyticsService(AnalyticsRepository repository) { this.repository = repository; }

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Dashboard dashboard() {
        var events = repository.byEvent();
        long bookings=0, payments=0, tickets=0, revenue=0;
        for (var event : events) {
            bookings+=event.bookings();
            payments+=event.payments();
            tickets+=event.tickets();
            revenue+=event.revenueLkr();
        }
        return new Dashboard(bookings,payments,tickets,revenue,events,repository.pendingCount(),Instant.now());
    }
}
