package lk.ticketflow;

import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import lk.ticketflow.BookingController.*;

@Service
public class BookingService {
    private final BookingRepository repository;

    private final AnalyticsRepository analytics;

    public BookingService(BookingRepository repository, AnalyticsRepository analytics) {
        this.analytics = analytics;
        this.repository = repository;
    }

    private void checkEvent(Long id) {
        if (id == null || id <= 0)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid event ID");
        if (!repository.eventExists(id))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Event not found");
    }

    @Transactional(readOnly = true)
    public List<Seat> seats(long eventId) {
        checkEvent(eventId);
        return repository.seats(eventId);
    }

    public List<Booking> mine(long owner) {
        return repository.mine(owner);
    }

    @Transactional
    public Booking reserve(Request request, long owner) {
        String label = request.seatLabel() == null ? "" :
            request.seatLabel().strip().toUpperCase(Locale.ROOT);
        if (!label.matches("[A-Z]{1,3}[1-9][0-9]{0,3}"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid seat label");
        checkEvent(request.eventId());
        long id = request.eventId();
        if (!repository.seatExists(id, label))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Seat not found");
        Booking booking = repository.claim(id, label, owner)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "Seat already booked"));
        analytics.enqueue(booking.id(), AnalyticsRepository.BOOKED);
        return booking;
    }
}
