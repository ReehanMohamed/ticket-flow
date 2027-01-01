package lk.ticketflow;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import java.util.List;

@SpringBootApplication
public class TicketFlow {
    public static void main(String[] args) {
        SpringApplication.run(TicketFlow.class, args);
    }
}

@RestController
class EventController {
    private final JdbcTemplate db;

    EventController(JdbcTemplate db) {
        this.db = db;
    }

    public record Event(long id, String title, String venue, String startsAt,
                        int priceLkr, int available) {}

    @GetMapping("/api/v1/events")
    public List<Event> events() {
        return db.query("""
            SELECT e.*, count(s.label) FILTER (WHERE b.id IS NULL) AS available
            FROM events e
            LEFT JOIN seats s ON e.id = s.event_id
            LEFT JOIN bookings b ON b.event_id = s.event_id AND b.seat_label = s.label
            GROUP BY e.id ORDER BY e.starts_at
            """, (row, index) -> new Event(row.getLong("id"), row.getString("title"),
            row.getString("venue"), row.getTimestamp("starts_at").toInstant().toString(),
            row.getInt("price_lkr"), row.getInt("available")));
    }
}
