package lk.ticketflow;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class EventRepository {
    private final JdbcTemplate db;

    public EventRepository(JdbcTemplate db) { this.db = db; }

    public record Metadata(long id, String title, String venue, String startsAt, int priceLkr) {}

    public List<Metadata> metadata() {
        return db.query("""
            SELECT id,title,venue,starts_at,price_lkr FROM events ORDER BY starts_at,id
            """, (row, i) -> new Metadata(row.getLong("id"), row.getString("title"),
                row.getString("venue"), row.getTimestamp("starts_at").toInstant().toString(),
                row.getInt("price_lkr")));
    }

    public Map<Long,Integer> availability() {
        Map<Long,Integer> counts = new HashMap<>();
        db.query("""
            SELECT s.event_id, count(*) FILTER (WHERE b.id IS NULL) AS available
            FROM seats s LEFT JOIN bookings b
              ON b.event_id=s.event_id AND b.seat_label=s.label
            GROUP BY s.event_id
            """, row -> { counts.put(row.getLong("event_id"), row.getInt("available")); });
        return counts;
    }
}
