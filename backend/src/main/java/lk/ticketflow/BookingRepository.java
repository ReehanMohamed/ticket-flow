package lk.ticketflow;

import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import lk.ticketflow.BookingController.*;

@Repository
public class BookingRepository {
    private final JdbcTemplate db;

    public BookingRepository(JdbcTemplate db) {
        this.db = db;
    }

    public boolean eventExists(long id) {
        return Boolean.TRUE.equals(db.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM events WHERE id=?)", Boolean.class, id));
    }

    public boolean seatExists(long id, String label) {
        return Boolean.TRUE.equals(db.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM seats WHERE event_id=? AND label=?)",
            Boolean.class, id, label));
    }

    public List<Seat> seats(long id) {
        return db.query("""
            SELECT s.label, b.id IS NULL AS available
            FROM seats s LEFT JOIN bookings b
              ON b.event_id=s.event_id AND b.seat_label=s.label
            WHERE s.event_id=? ORDER BY length(s.label), s.label
            """, (rs, i) -> new Seat(rs.getString("label"), rs.getBoolean("available")), id);
    }

    public List<Booking> mine(long owner) {
        return db.query("SELECT id,event_id,seat_label FROM bookings WHERE account_id=? ORDER BY id DESC",
            (rs,i)->new Booking(rs.getLong(1),rs.getLong(2),rs.getString(3)),owner);
    }

    public Optional<Booking> claim(long id, String label, long owner) {
        // The unique index arbitrates simultaneous attempts, even across app replicas.
        return db.query("""
            INSERT INTO bookings(event_id, seat_label, account_id) VALUES (?, ?, ?)
            ON CONFLICT (event_id, seat_label) DO NOTHING
            RETURNING id
            """, (rs, i) -> new Booking(rs.getLong("id"), id, label), id, label, owner)
            .stream().findFirst();
    }
}
