package lk.ticketflow;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import lk.ticketflow.Accounts.*;

@RestController
@RequestMapping("/api/v1")
public class AuthController {
    private final Accounts accounts;
    public AuthController(Accounts accounts) { this.accounts = accounts; }
    public record Token(String refreshToken) {}

    @PostMapping("/auth/register")
    @ResponseStatus(HttpStatus.CREATED)
    public User register(@RequestBody Credentials credentials) {
        return accounts.register(credentials);
    }

    @PostMapping("/auth/login")
    public Login login(@RequestBody Credentials credentials,
                       @RequestParam(name="mode",defaultValue="session") String mode,
                       HttpServletRequest request) {
        return accounts.login(credentials,mode,request);
    }

    @PostMapping("/auth/refresh")
    public Login refresh(@RequestBody Token token) { return accounts.refresh(token.refreshToken()); }

    @PostMapping("/auth/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(HttpServletRequest request,@RequestBody(required=false) Token token) {
        accounts.logout(request,token==null ? null : token.refreshToken());
    }

    @GetMapping("/auth/me")
    public User me(HttpServletRequest request) { return accounts.require(request); }

    @GetMapping("/admin/stats")
    public Map<String,Long> stats(HttpServletRequest request) {
        return Map.of("bookings",accounts.count(request));
    }
}
