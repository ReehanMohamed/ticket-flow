package lk.ticketflow;

import jakarta.servlet.http.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.Instant;
import java.util.*;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class Accounts {
    public record User(long id, String email, String role) {}
    public record Credentials(String email, String password) {}
    public record Login(User user, String mode, String accessToken, String refreshToken) {}
    private static final String ISSUER = "https://ticketflow.local";
    private final JdbcTemplate db;
    private final BCryptPasswordEncoder passwords = new BCryptPasswordEncoder(11);
    private final String dummy = passwords.encode(UUID.randomUUID().toString());
    private final SecureRandom random = new SecureRandom();
    private final NimbusJwtEncoder encoder;
    private final NimbusJwtDecoder decoder;

    public Accounts(JdbcTemplate db, @org.springframework.beans.factory.annotation.Value("${JWT_SECRET_B64}") String secret) {
        this.db = db;
        byte[] bytes = Base64.getDecoder().decode(secret);
        if (bytes.length < 32) throw new IllegalArgumentException("JWT signing key must contain at least 32 bytes");
        var key = new SecretKeySpec(bytes,"HmacSHA256");
        encoder = NimbusJwtEncoder.withSecretKey(key).algorithm(MacAlgorithm.HS256).build();
        decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(ISSUER));
    }

    private ResponseStatusException denied() {
        return new ResponseStatusException(HttpStatus.UNAUTHORIZED);
    }

    private String validate(Credentials c) {
        String email = c.email()==null ? "" : c.email().strip().toLowerCase(Locale.ROOT);
        if (email.length()>254 || !email.matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")
                || c.password()==null || c.password().length()<12
                || c.password().getBytes(StandardCharsets.UTF_8).length>72)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        return email;
    }

    public User register(Credentials credentials) {
        String email = validate(credentials);
        return db.query("""
            INSERT INTO accounts(email,password_hash) VALUES (?,?)
            ON CONFLICT(email) DO NOTHING RETURNING id,email,role
            """, (rs,i)->new User(rs.getLong(1),rs.getString(2),rs.getString(3)),
            email,passwords.encode(credentials.password())).stream().findFirst()
            .orElseThrow(()->new ResponseStatusException(HttpStatus.CONFLICT));
    }

    private User user(long id) {
        return db.query("SELECT email,role FROM accounts WHERE id=?",
            (rs,i)->new User(id,rs.getString(1),rs.getString(2)),id)
            .stream().findFirst().orElseThrow(this::denied);
    }

    public Login login(Credentials credentials, String mode, HttpServletRequest request) {
        String email = validate(credentials);
        record Row(long id, String hash) {}
        var row = db.query("SELECT id,password_hash FROM accounts WHERE email=?",
            (rs,i)->new Row(rs.getLong(1),rs.getString(2)),email)
            .stream().findFirst().orElse(new Row(-1,dummy));
        if (!passwords.matches(credentials.password(),row.hash()) || row.id()<0) throw denied();
        if (!Set.of("session","jwt").contains(mode))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var account = user(row.id());
        var old = request.getSession(false);
        if (old!=null) old.invalidate();
        if (mode.equals("jwt")) return issue(account);
        request.getSession(true).setAttribute("account",account.id());
        return new Login(account,"session",null,null);
    }

    public User require(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        if (header!=null) {
            if (!header.startsWith("Bearer ")) throw denied();
            try {
                var jwt = decoder.decode(header.substring(7));
                if (jwt.getExpiresAt()==null || !jwt.getExpiresAt().isAfter(Instant.now())
                    || !jwt.getAudience().contains("ticketflow-api")) throw denied();
                return user(Long.parseLong(jwt.getSubject()));
            } catch (JwtException | IllegalArgumentException ex) { throw denied(); }
        }
        var session = request.getSession(false);
        if (session!=null && session.getAttribute("account") instanceof Long id) return user(id);
        throw denied();
    }

    private String digest(String token) {
        if (token==null || token.length()!=43) throw denied();
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }

    private Login issue(User account) {
        Instant now = Instant.now();
        var claims = JwtClaimsSet.builder().issuer(ISSUER).audience(List.of("ticketflow-api"))
            .subject(Long.toString(account.id())).issuedAt(now).expiresAt(now.plusSeconds(300))
            .id(UUID.randomUUID().toString()).build();
        var header = JwsHeader.with(MacAlgorithm.HS256).build();
        String access = encoder.encode(JwtEncoderParameters.from(header,claims)).getTokenValue();
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String refresh = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        db.update("DELETE FROM refresh_tokens WHERE expires_at<=now()");
        db.update("INSERT INTO refresh_tokens VALUES (?,?,now()+interval '8 hours')",
            digest(refresh),account.id());
        return new Login(account,"jwt",access,refresh);
    }

    @Transactional
    public Login refresh(String token) {
        long id = db.query("""
            DELETE FROM refresh_tokens WHERE token_hash=? AND expires_at>now()
            RETURNING account_id
            """,(rs,i)->rs.getLong(1),digest(token)).stream().findFirst().orElseThrow(this::denied);
        return issue(user(id));
    }

    public void logout(HttpServletRequest request,String token) {
        if (token!=null) db.update("DELETE FROM refresh_tokens WHERE token_hash=?",digest(token));
        var session = request.getSession(false);
        if (session!=null) session.invalidate();
    }

    public void requireAdmin(HttpServletRequest request) {
        if (!require(request).role().equals("ADMIN"))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
    }

    public Long count(HttpServletRequest request) {
        requireAdmin(request);
        return db.queryForObject("SELECT count(*) FROM bookings",Long.class);
    }
}
