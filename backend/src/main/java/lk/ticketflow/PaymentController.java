package lk.ticketflow;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import lk.ticketflow.PaymentRepository.Receipt;

@RestController
@RequestMapping("/api/v1/payments")
public class PaymentController {
    private final Accounts accounts;
    private final PaymentService payments;

    public PaymentController(Accounts accounts, PaymentService payments) {
        this.accounts = accounts;
        this.payments = payments;
    }

    @PostMapping
    public ResponseEntity<Receipt> pay(HttpServletRequest request,
            @RequestHeader(name="Idempotency-Key", required=false) String rawKey,
            @RequestBody(required=false) JsonNode body) {
        long owner = accounts.require(request).id();
        if (rawKey == null || !rawKey.matches("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Expected a UUID Idempotency-Key");
        }
        // Enforce a closed request shape even if global JSON settings ignore extra fields.
        if (body == null || !body.isObject() || body.size() != 1 || !body.has("bookingId")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only bookingId is accepted");
        }
        var id = body.get("bookingId");
        if (!id.isIntegralNumber() || !id.canConvertToLong() || id.longValue() <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid booking ID");
        }
        var result = payments.pay(owner, id.longValue(), UUID.fromString(rawKey));
        return ResponseEntity.status(result.replayed() ? HttpStatus.OK : HttpStatus.CREATED)
            .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
            .body(result.receipt());
    }

    @GetMapping("/me")
    public List<Receipt> mine(HttpServletRequest request) {
        return payments.history(accounts.require(request).id());
    }
}
