# TicketFlow coding prompts

Open the extracted project or attach its source without .env. Use one prompt at a time. If the assistant cannot access your local Docker engine, run the checks in PowerShell yourself.

## 1. Booking flow

Read README.md and inspect the existing TicketFlow project. Preserve its Docker build, Java 21, Spring Boot, JDBC, React and PostgreSQL. Implement GET /api/v1/events/{id}/seats and POST /api/v1/bookings with eventId and seatLabel. Add a service transaction. Rely on the database unique constraint to decide concurrent winners. Map duplicate seats to 409, missing seats to 404, malformed inputs to 400 and success to 201. Add an accessible seat picker with confirmation and refreshed availability. No real payments or personal data. Test two concurrent requests for the same free seat in an isolated test database. Expect one 201, one 409 and exactly one row. Keep existing data intact. Run available checks and report unverified ones. Explain each change and exact Windows PowerShell commands in Tanglish.

## 2. Retry safety

Add idempotency for booking POST with a unique request key scoped to a server-managed anonymous demo session. Use an explicit database migration compatible with existing tables. Persist the normalized request and response atomically with the reservation. Same key and payload must replay the original result. Same key and changed payload must return 409. Preserve the key across network retries. Test concurrent identical requests and two different sessions competing for one seat. Explain session vs JWT in Tanglish. Do not claim JWT is implemented.

## 3. Optional extras after tests pass

Add Redis in Compose. Cache event metadata only, keep availability live from PostgreSQL. Implement a bounded per-session booking rate limit with 429 and Retry-After. Add repeatable tests for cache hits, expiry and throttling. Explain changes in Tanglish. Keep this local and document limitations.

## 4. Portfolio

Document only completed features. Include a diagram, run commands, demo script and real test output. Mark untested results clearly. Keep RabbitMQ, Kafka, Kubernetes, CDN, load balancing, monitoring and any other unimplemented features in a separate roadmap. Draft a short English LinkedIn post without publishing anything.
