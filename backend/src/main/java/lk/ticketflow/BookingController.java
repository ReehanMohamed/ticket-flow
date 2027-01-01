package lk.ticketflow;

import java.util.List;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class BookingController {
    private final BookingService service;

    private final Accounts accounts;

    public BookingController(BookingService service, Accounts accounts) {
        this.accounts = accounts;
        this.service = service;
    }

    public record Request(Long eventId, String seatLabel) {}
    public record Seat(String label, boolean available) {}
    public record Booking(long id, long eventId, String seatLabel, Integer priceLkr, String status) {}

    @GetMapping("/events/{id}/seats")
    public List<Seat> seats(@PathVariable("id") long id) {
        return service.seats(id);
    }

    @PostMapping("/bookings")
    @ResponseStatus(HttpStatus.CREATED)
    public Booking reserve(@RequestBody Request request, @RequestAttribute("bookingOwner") long owner) {
        return service.reserve(request,owner);
    }

    @GetMapping("/bookings/me")
    public List<Booking> mine(HttpServletRequest http) {
        return service.mine(accounts.require(http).id());
    }
}
