package lk.ticketflow;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class EventController {
    private final EventService service;
    private final Accounts accounts;

    public EventController(EventService service, Accounts accounts) {
        this.service = service;
        this.accounts = accounts;
    }

    @GetMapping("/events")
    public ResponseEntity<List<EventService.Event>> events() {
        var catalog = service.catalog();
        return ResponseEntity.ok().header("X-Cache", catalog.status()).body(catalog.events());
    }

    @DeleteMapping("/admin/cache/events")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void invalidate(HttpServletRequest request) {
        accounts.requireAdmin(request);
        service.invalidate();
    }
}
