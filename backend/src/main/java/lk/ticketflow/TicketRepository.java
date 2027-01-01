package lk.ticketflow;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class TicketRepository {
    public record Details(UUID reference, String title, String venue, Instant startsAt,
                          String seat, int amount, String email, byte[] pdf, boolean mailed) {}
    public record Download(UUID reference, byte[] pdf) {}

    private final JdbcTemplate db;

    public TicketRepository(JdbcTemplate db) { this.db = db; }

    public void enqueue(long paymentId) {
        db.update("INSERT INTO ticket_outbox(payment_id) VALUES (?)", paymentId);
    }

    public Optional<Long> nextPending() {
        return db.query("""
            SELECT payment_id FROM ticket_outbox WHERE published_at IS NULL
            ORDER BY created_at, payment_id LIMIT 1 FOR UPDATE SKIP LOCKED
            """, (rs,i) -> rs.getLong(1)).stream().findFirst();
    }

    public void published(long id) {
        db.update("UPDATE ticket_outbox SET published_at=now() WHERE payment_id=?", id);
    }

    public Details lock(long id) {
        return db.queryForObject("""
            SELECT t.ticket_id,e.title,e.venue,e.starts_at,b.seat_label,p.amount_lkr,
                   a.email,t.ticket_pdf,t.mailed_at IS NOT NULL AS mailed
            FROM ticket_outbox t JOIN mock_payments p ON p.id=t.payment_id
            JOIN bookings b ON b.id=p.booking_id AND b.account_id=p.account_id
            JOIN events e ON e.id=b.event_id JOIN accounts a ON a.id=p.account_id
            WHERE t.payment_id=? FOR UPDATE OF t
            """, (rs,i) -> new Details(rs.getObject("ticket_id",UUID.class),
                rs.getString("title"),rs.getString("venue"),rs.getTimestamp("starts_at").toInstant(),
                rs.getString("seat_label"),rs.getInt("amount_lkr"),rs.getString("email"),
                rs.getBytes("ticket_pdf"),rs.getBoolean("mailed")), id);
    }

    public void savePdf(long id, byte[] pdf) {
        db.update("UPDATE ticket_outbox SET ticket_pdf=? WHERE payment_id=?",pdf,id);
        db.update("""
            INSERT INTO analytics_outbox(booking_id,kind)
            SELECT booking_id,'ticket.issued' FROM mock_payments WHERE id=?
            ON CONFLICT DO NOTHING
            """, id);
    }

    public void mailed(long id) {
        db.update("UPDATE ticket_outbox SET mailed_at=clock_timestamp() WHERE payment_id=?", id);
    }

    public Optional<Download> owned(long id, long owner) {
        return db.query("""
            SELECT t.ticket_id,t.ticket_pdf FROM ticket_outbox t
            JOIN mock_payments p ON p.id=t.payment_id WHERE t.payment_id=? AND p.account_id=?
            """, (rs,i) -> new Download(rs.getObject(1,UUID.class),rs.getBytes(2)), id, owner)
            .stream().findFirst();
    }
}
