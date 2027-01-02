package lk.ticketflow;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
public class TicketController {
    private final Accounts accounts;
    private final TicketService tickets;

    public TicketController(Accounts accounts, TicketService tickets) {
        this.accounts = accounts;
        this.tickets = tickets;
    }

    @GetMapping("/api/v1/payments/{id}/qr")
    public ResponseEntity<byte[]> qr(@PathVariable("id") long id, HttpServletRequest request)
            throws java.io.IOException {
        var result = tickets.owned(id, accounts.require(request).id());
        if (result.isEmpty()) return ResponseEntity.notFound().build();
        var ticket = result.get();
        if (ticket.pdf()==null) return ResponseEntity.accepted().header("Retry-After","2").build();
        return ResponseEntity.ok().contentType(MediaType.IMAGE_PNG)
            .cacheControl(CacheControl.noStore().cachePrivate())
            .body(TicketPdf.qrPng(ticket.reference()));
    }

    @GetMapping("/api/v1/payments/{id}/ticket")
    public ResponseEntity<byte[]> download(@PathVariable("id") long id, HttpServletRequest request) {
        var result = tickets.owned(id, accounts.require(request).id());
        if (result.isEmpty()) return ResponseEntity.notFound().build();
        var ticket = result.get();
        if (ticket.pdf()==null) return ResponseEntity.accepted().header("Retry-After","2").build();
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_PDF)
            .header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\"TicketFlow-"+ticket.reference()+".pdf\"")
            .body(ticket.pdf());
    }
}
