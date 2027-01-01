package lk.ticketflow;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

@Repository
public class PaymentRepository {
    public record Reservation(Integer priceLkr) {}
    public record Receipt(long id, long bookingId, int amountLkr, String paidAt) {}

    private static final RowMapper<Receipt> RECEIPT = (rs, i) -> new Receipt(
        rs.getLong("id"), rs.getLong("booking_id"), rs.getInt("amount_lkr"),
        rs.getTimestamp("paid_at").toInstant().toString());
    private final JdbcTemplate db;

    public PaymentRepository(JdbcTemplate db) { this.db = db; }

    public Optional<Reservation> lock(long owner, long bookingId) {
        return db.query("""
            SELECT price_lkr FROM bookings WHERE id=? AND account_id=? FOR UPDATE
            """, (rs,i) -> new Reservation(rs.getObject(1, Integer.class)), bookingId, owner)
            .stream().findFirst();
    }

    public Optional<Receipt> insert(long owner, long bookingId, UUID key, int amount) {
        return db.query("""
            INSERT INTO mock_payments(booking_id,account_id,request_key,amount_lkr)
            VALUES (?,?,?,?) ON CONFLICT DO NOTHING
            RETURNING id,booking_id,amount_lkr,paid_at
            """, RECEIPT, bookingId, owner, key, amount).stream().findFirst();
    }

    public Optional<Receipt> replay(long owner, UUID key, long bookingId) {
        return db.query("""
            SELECT id,booking_id,amount_lkr,paid_at FROM mock_payments
            WHERE account_id=? AND request_key=? AND booking_id=?
            """, RECEIPT, owner, key, bookingId).stream().findFirst();
    }

    public List<Receipt> history(long owner) {
        return db.query("""
            SELECT id,booking_id,amount_lkr,paid_at FROM mock_payments
            WHERE account_id=? ORDER BY id DESC
            """, RECEIPT, owner);
    }
}
