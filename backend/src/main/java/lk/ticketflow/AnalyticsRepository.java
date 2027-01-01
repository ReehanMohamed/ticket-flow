package lk.ticketflow;

import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class AnalyticsRepository {
    static final String BOOKED = "booking.created";
    static final String PAID = "payment.completed";
    public record Activity(long bookingId, String kind, long eventId, int amountLkr) {}
    public record EventStats(long eventId, String title, long bookings, long payments,
                             long tickets, long revenueLkr) {}
    private final JdbcTemplate db;

    public AnalyticsRepository(JdbcTemplate db) { this.db = db; }

    public void enqueue(long bookingId, String kind) {
        db.update("INSERT INTO analytics_outbox(booking_id,kind) VALUES (?,?) ON CONFLICT DO NOTHING",
                  bookingId, kind);
    }

    public List<Activity> pendingBatch() {
        return db.query("""
            SELECT o.booking_id,o.kind,b.event_id,
                   CASE WHEN o.kind='payment.completed' THEN p.amount_lkr ELSE 0 END
            FROM analytics_outbox o JOIN bookings b ON b.id=o.booking_id
            LEFT JOIN mock_payments p ON p.booking_id=o.booking_id
            WHERE o.published_at IS NULL
            ORDER BY o.booking_id,o.kind LIMIT 50 FOR UPDATE OF o SKIP LOCKED
            """, (rs,i) -> new Activity(rs.getLong(1),rs.getString(2),rs.getLong(3),rs.getInt(4)));
    }

    public void published(Activity activity) {
        db.update("UPDATE analytics_outbox SET published_at=clock_timestamp() WHERE booking_id=? AND kind=?",
                  activity.bookingId(),activity.kind());
    }

    public void record(Activity activity, int partition, long offset) {
        // A replay advances the location of the fact. Never trust an amount from the wire.
        int written = db.update("""
            INSERT INTO analytics_facts(booking_id,kind,event_id,amount_lkr,partition_no,kafka_offset)
            SELECT o.booking_id,o.kind,b.event_id,
                   CASE WHEN o.kind='payment.completed' THEN p.amount_lkr ELSE 0 END, ?, ?
            FROM analytics_outbox o JOIN bookings b ON b.id=o.booking_id
            LEFT JOIN mock_payments p ON p.booking_id=o.booking_id
            WHERE o.booking_id=? AND o.kind=? AND b.event_id=?
              AND (o.kind<>'payment.completed' OR p.id IS NOT NULL)
            ON CONFLICT (booking_id,kind) DO UPDATE
            SET partition_no=excluded.partition_no,
                kafka_offset=CASE WHEN analytics_facts.partition_no=excluded.partition_no
                    THEN greatest(analytics_facts.kafka_offset,excluded.kafka_offset)
                    ELSE excluded.kafka_offset END,
                amount_lkr=excluded.amount_lkr
            """,partition,offset,activity.bookingId(),activity.kind(),activity.eventId());
        if (written!=1) throw new IllegalStateException("Missing analytics source");
    }

    public List<EventStats> byEvent() {
        return db.query("""
            SELECT e.id,e.title,
                   count(*) FILTER (WHERE f.kind='booking.created') AS bookings,
                   count(*) FILTER (WHERE f.kind='payment.completed') AS payments,
                   count(*) FILTER (WHERE f.kind='ticket.issued') AS tickets,
                   coalesce(sum(f.amount_lkr) FILTER (WHERE f.kind='payment.completed'),0)
            FROM events e LEFT JOIN analytics_facts f ON f.event_id=e.id
            GROUP BY e.id ORDER BY bookings DESC,e.id
            """, (rs,i)->new EventStats(rs.getLong(1),rs.getString(2),rs.getLong(3),
                rs.getLong(4),rs.getLong(5),rs.getLong(6)));
    }

    public long pendingCount() {
        return db.queryForObject("""
            SELECT count(*) FROM analytics_outbox o
            WHERE o.published_at IS NULL OR NOT EXISTS (
              SELECT 1 FROM analytics_facts f WHERE f.booking_id=o.booking_id AND f.kind=o.kind)
            """,Long.class);
    }
}
