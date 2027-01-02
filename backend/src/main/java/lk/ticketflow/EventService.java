package lk.ticketflow;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import lk.ticketflow.EventRepository.Metadata;

@Service
public class EventService {
    private static final String KEY = "tf:catalog:v1";
    private final EventRepository repository;
    private final StringRedisTemplate redis;
    private final ObjectMapper json;
    private final Duration ttl;
    private final Map<String,Counter> outcomes;

    public EventService(EventRepository repository, StringRedisTemplate redis,
                        ObjectMapper json, @Value("${ticketflow.catalog.ttl}") Duration ttl,
                        MeterRegistry registry) {
        outcomes = Map.of(
            "HIT", registry.counter("ticketflow.catalog.requests","result","HIT"),
            "MISS", registry.counter("ticketflow.catalog.requests","result","MISS"),
            "BYPASS", registry.counter("ticketflow.catalog.requests","result","BYPASS"));
        this.repository = repository;
        this.redis = redis;
        this.json = json;
        this.ttl = ttl;
    }

    public record Event(long id, String title, String venue, String startsAt, int priceLkr, int available) {}
    public record Catalog(String status, List<Event> events) {}
    private record Snapshot(String status, List<Metadata> rows) {}

    private Snapshot metadata() {
        try {
            String cached = redis.opsForValue().get(KEY);
            if (cached != null) {
                Metadata[] rows = json.readValue(cached, Metadata[].class);
                if (rows != null) return new Snapshot("HIT", List.of(rows));
            }
        } catch (DataAccessException | JacksonException ex) {
            return new Snapshot("BYPASS", repository.metadata());
        }
        List<Metadata> rows = repository.metadata();
        try {
            redis.opsForValue().set(KEY, json.writeValueAsString(rows), ttl);
            return new Snapshot("MISS", rows);
        } catch (DataAccessException | JacksonException ex) {
            return new Snapshot("BYPASS", rows);
        }
    }

    public Catalog catalog() {
        Snapshot snapshot = metadata();
        outcomes.get(snapshot.status()).increment();
        var counts = repository.availability();
        return new Catalog(snapshot.status(), snapshot.rows().stream().map(m ->
            new Event(m.id(), m.title(), m.venue(), m.startsAt(), m.priceLkr(),
                      counts.getOrDefault(m.id(), 0))).toList());
    }

    public void invalidate() {
        try {
            redis.delete(KEY);
        } catch (DataAccessException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
    }
}
