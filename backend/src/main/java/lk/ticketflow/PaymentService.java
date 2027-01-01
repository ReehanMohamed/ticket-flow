package lk.ticketflow;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import lk.ticketflow.PaymentRepository.Receipt;

@Service
public class PaymentService {
    public record Result(Receipt receipt, boolean replayed) {}
    private final PaymentRepository payments;
    private final TicketRepository tickets;

    private final AnalyticsRepository analytics;

    public PaymentService(PaymentRepository payments, TicketRepository tickets, AnalyticsRepository analytics) {
        this.analytics = analytics;
        this.payments = payments;
        this.tickets = tickets;
    }

    @Transactional
    public Result pay(long owner, long bookingId, UUID key) {
        var reservation = payments.lock(owner, bookingId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (reservation.priceLkr() == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Legacy booking already confirmed");
        }
        var created = payments.insert(owner, bookingId, key, reservation.priceLkr());
        if (created.isPresent()) {
            tickets.enqueue(created.get().id());
            analytics.enqueue(bookingId, AnalyticsRepository.PAID);
            return new Result(created.get(), false);
        }

        // A separate statement sees the committed winner under PostgreSQL READ COMMITTED.
        // Both the account key and the complete fingerprint (booking ID) must match.
        return payments.replay(owner, key, bookingId)
            .map(receipt -> new Result(receipt, true))
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT));
    }

    public List<Receipt> history(long owner) { return payments.history(owner); }
}
