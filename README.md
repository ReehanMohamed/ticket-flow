# TicketFlow · Phase 10

## Local monitoring and observability

Use PowerShell in the project root with the existing TicketFlow environment
files and Docker Desktop. The Cloudflare Worker build argument and the app
on http://127.0.0.1:8081 are unchanged.

~~~powershell
.\monitor.ps1
~~~

This builds the shared app image once, uses both Compose files, validates
Prometheus and NGINX, checks five targets and the Grafana APIs, and exercises
the dashboard with local traffic. It runs the existing k6 workload and
temporarily stops app2 to observe a pending and firing alert. A finally block
starts app2 again. Use `-SkipFailure` to avoid the interruption, `-SkipLoad`
to omit k6 or `-SkipBuild` with an already built Phase 10 image. Anonymous
POST probes produce real 401 outcomes without writing bookings or payments.
The script checks all panel queries against Prometheus. The booking and
payment charts count HTTP attempts, including retries, rather than sales.

| Local service | Address |
|---|---|
| [TicketFlow Operations](http://127.0.0.1:3000/d/ticketflow-operations) | Grafana on port 3000 |
| [Scrape targets](http://127.0.0.1:9090/targets) | Prometheus on port 9090 |
| [Alert rules](http://127.0.0.1:9090/alerts) | Prometheus on port 9090 |

Sign in to Grafana as `admin` with `GRAFANA_PASSWORD` in the ignored
root .env file. The script generates it only when absent. Grafana uses the
value to initialize its persistent database on first start. Editing .env
later does not rotate an existing Grafana password. Avoid printing the
expanded Compose configuration. No external notifications are configured.

The overlay adds two named volumes for Grafana and Prometheus. Prometheus
retains up to three days of samples with a 512 MB retention target. The
write-ahead log, active data and compaction can use additional disk space.
To stop only the monitoring services and keep the application and volumes:

~~~powershell
docker compose -f compose.yaml -f compose.monitor.yaml stop grafana prometheus kafka-exporter
~~~

### Reading the dashboard

Monitoring tracks known signals such as errors and saturation. Observability
uses those signals to investigate system behavior. This phase provides
metrics and local alerts. The dashboard opens on the last 15 minutes and
refreshes every five seconds.

* Spring Boot Actuator exposes health without component details and a
  Prometheus endpoint on internal port 9091. NGINX blocks Actuator routes.
  Micrometer instruments requests, the JVM and HikariCP. The application
  pre-registers one catalog counter per HIT, MISS and BYPASS outcome.
* Prometheus scrapes each replica directly every five seconds with a
  four-second timeout. The `up` metric indicates scrape reachability.
  A successful scrape alone does not guarantee that all dependencies are up.
* Grafana uses its provisioned Prometheus datasource at
  `http://prometheus:9090`. PromQL is the query language used for the
  dashboard and alert rules. For example, this query counts API requests
  per second by replica, using one-minute rates to handle counter resets.

~~~promql
sum by (replica) (rate(http_server_requests_seconds_count{job="ticketflow",uri=~"/api/.*"}[1m]))
~~~

* Histograms count observations in latency buckets. The dashboard sums
  bucket rates across replicas before estimating P50, P95 and P99. P95
  estimates the time within which 95 percent of requests finished. P99
  focuses on the slowest one percent. Idle periods can have no percentile.
* Redis hit ratio is the HIT rate divided by HIT + MISS + BYPASS rates.
  BYPASS means the application used PostgreSQL after a cache problem.
  A zero denominator means there is no ratio for that interval.
* RabbitMQ's built-in Prometheus plugin exposes per-object metrics
  internally on port 15692. The dashboard separates ready and unacknowledged
  messages for tf.ticket and tf.ticket.dead.
* Kafka Exporter reads the existing broker on port 9092 and exposes metrics
  internally on port 9308. Consumer lag is the difference between a
  partition's latest offset and the group's committed position. Negative
  sentinel values are excluded. No offsets are reset. The dashboard follows
  ticketflow-analytics-v1 on ticketflow.activity.v1.

### Local alerts

| Alert | Condition |
|---|---|
| BackendUnreachable | Replica scrape down for 30 seconds |
| BrokerMetricsMissing | RabbitMQ or Kafka Exporter scrape down for one minute |
| DeadLetterQueuePending | Failed ticket messages present for 15 seconds |
| KafkaConsumerLag | Total measured lag above 100 for two minutes |
| HighApiErrorRate | More than 5% 5xx responses with at least 20 API attempts over five minutes |

Prometheus evaluates rules every five seconds. A condition is pending during
its hold period, firing once that period elapses, and inactive after recovery.
If interrupted during the test, check `docker compose ps` and start app2
with `docker compose start app2` if necessary.

### Observed local run

The Phase 10 build passed two Java tests. The existing application verification
script passed on 8081. All five scrape targets were up, all five rules passed
promtool, and the Grafana datasource health check and all 16 dashboard panel
queries returned usable results. The Prometheus runtime reported 3d and
512 MiB retention. The three internal health checks returned 200, while
NGINX returned 404 for the health, prometheus and env paths under /actuator.

The existing k6 workload ran with 10 VUs for 30 seconds against local NGINX.

| Requests | Requests/s | Average | P95 | P99 | Failed | app-1 | app-2 | app-3 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,211 | 40.33 | 245.96 ms | 155.7 ms | 10 s | 0 | 404 | 404 | 403 |

These are client measurements from a single local run. The slow tail
deserves investigation. Dashboard percentiles are bucket estimates of
server time over a rolling minute, so they can differ from k6.

In a separate app2 failure test, BackendUnreachable was observed pending
at 15:41:32, firing at 15:42:06, and resolved at 15:44:01 Sri Lanka time
after restart. All four catalog checks during the outage succeeded via
app-1 and app-3. The other four rules were validated but not forced to fire.

## Phase 9

## Discover, checkout and My Tickets

Run the PowerShell setup in the NGINX section below. Leave
`VITE_POSTER_ORIGIN` empty for local artwork. When upgrading a running
installation, rebuild the shared app image, start the stack and reload
the mounted NGINX configuration after validating it.

~~~powershell
docker compose build app
docker compose up -d --no-build
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
.\verify.ps1
.\race.ps1
~~~

Open http://127.0.0.1:8081. Discover shows upcoming events from the API,
with LKR amounts and dates in Asia/Colombo. The catalog refreshes every
15 seconds while visible. Title keywords determine the category and artwork
because the catalog does not supply a category. Search matches title and
venue. The banner loads at high priority and other illustrations load lazily.

Select a seat, then sign in or register without losing the selection. A
reservation is final only after the database accepts the seat. A 409
refreshes the seat map so another seat can be selected. Checkout uses the
saved booking price. Mock Pay never requests card details. A retry reuses
the account and booking specific UUID from sessionStorage. My Tickets
shows pending reservations, confirmed tickets and payment history. Legacy
bookings remain confirmed. Admins can open Analytics for a five-second
refresh of the Kafka dashboard.

### Private ticket images

`GET /api/v1/payments/{id}/qr` takes a payment ID. The session or bearer
token identifies the owner. A missing identity returns 401. Another
account's payment or a missing ticket returns 404. While RabbitMQ processing
is pending, the endpoint returns 202 with Retry-After. When the PDF exists,
it returns a 200 image/png encoding the same ticket UUID as the PDF.
The wallet fetches the image through the authenticated API and revokes
its temporary browser URL when the ticket leaves the page.

### Cloudflare poster CDN

~~~powershell
Set-Location frontend
npm install
npm run build
npm run cdn
Set-Location ..
~~~

Only the two checked-in illustrations, cricket.svg and technology.svg,
are inputs to the poster build. The build computes SHA-256 over each
file's exact bytes, writes local copies under frontend/public/posters,
and produces frontend/cdn containing the two versioned SVGs and an
exact-path _headers file. This last directory is the only intended
CDN upload directory. The scripts do not deploy. Never upload the
repository, application bundle, environment files, QR images or PDFs.

The root Compose environment passes `VITE_POSTER_ORIGIN` to the Dockerfile
before Vite builds the UI. For standalone builds set the variable in the
shell. Allowed origins are `https://ticketflow-assets.reehanmhd9.workers.dev`
and HTTPS Pages project or preview origins. Paths, ports, credentials,
query strings and fragments are rejected. The CDN serves
`/<name>-<sha256>.svg` at its root. A failed remote image falls back to
`/posters/<name>-<sha256>.svg` locally. Clear the variable and rebuild
to return to local mode.

The checker defaults to the TicketFlow Worker. Use -Origin to check Pages.
It checks the two expected paths, raw hashes, SVG MIME types and cache
directives and reports elapsed milliseconds and CF-Cache-Status when present.

~~~powershell
.\check-cdn.ps1
.\check-cdn.ps1 -Origin 'https://your-project.pages.dev'
~~~

NGINX keeps API and private ticket responses private, no-store. HTML and
missing assets use no-cache. Only successful versioned JS, CSS and poster
paths receive public, max-age=31536000, immutable. NGINX proxy caching is
disabled. The race suite checks these policies and compares served poster
bytes against the source SVGs. The QR tests cover owner access, a wrong
account, anonymous access, pending delivery and PNG bytes. Maven also
decodes the QR symbols in both formats.

### Local Phase 9 verification

Both Java tests and the isolated analytics and regression suites passed.
The test browser completed registration with a selected seat, reserved it,
made a mock payment, displayed the QR and downloaded a PDF. A mobile JWT
login and renewal recovered the same ticket. The catalog fit 320, 390,
768 and 1360 pixel viewports. Blocking the configured remote poster requests
in Chrome exercised local fallback. These checks used local infrastructure.
No Cloudflare deployment or live edge measurement was performed.

## Phase 8

## NGINX and horizontal scaling

Keep the existing database and RabbitMQ environment files. Run these commands
from the project root in PowerShell. The first command adds a random 32-byte
Base64 signing key only when missing. It preserves valid keys and stops on
invalid or duplicate entries. Keep both environment files private.

~~~powershell
.\setup-key.ps1
docker compose config --quiet
docker compose build app
docker compose up -d --no-build
.\verify.ps1
~~~

On the first upgrade Compose moves the localhost binding on port 8081 from
the old app to NGINX. Sign in again after migrating from the old in-memory
sessions and ephemeral signing key. Keep the named volumes.

**Horizontal scaling** adds processes serving the same workload. **Vertical
scaling** gives one process more memory or CPU. Here the same Java image runs
as app, app2 and app3. Only app initializes SQL. The replicas wait for its
HTTP health check and disable SQL initialization. All three share PostgreSQL,
Redis, Kafka, RabbitMQ and Mailpit. More replicas also mean more JVM memory,
database connections and background workers. On a small Docker VM, allow
extra startup time and enough memory for the test stack alongside development.

**Reverse proxy and round robin.** NGINX serves the UI and API on
http://127.0.0.1:8081 and cycles requests across healthy backends on port
8080. Only the proxy publishes the application port. Docker DNS refreshes
upstream addresses. Inspect `X-Instance-ID` to see which replica responded.
**Passive failure detection** uses real request failures. One connection
failure or timeout excludes a peer for five seconds. NGINX can try another
peer on transport failure but cannot resend a submitted POST. An interrupted
payment can be retried by the client using its original idempotency key.

**Shared Redis sessions.** Each replica resolves the HttpOnly, SameSite Strict
`TFSESSION` cookie in the same `tf:sessions` namespace with a 30-minute idle
timeout. No sticky routing is required. Losing Redis session data requires a
fresh login. **Shared JWT verification** uses the same `JWT_SECRET_B64` on
each replica. A five-minute access token remains verifiable across restarts.
Refresh tokens still rotate in PostgreSQL and expire after eight hours.

**Distributed rate limiting.** The same Redis Lua counters cover all replicas.
NGINX replaces forwarded addresses with its TCP peer. The application uses
X-Real-IP only from the Docker DNS address of nginx. Five login attempts per
minute share one IP window. Ten booking requests per minute share one
authenticated account window. A NAT gateway can group clients under one IP.
Redis outages block rate-limited operations. Use a valid bearer token for
receipt replay during an outage since session lookup itself depends on Redis.

Both transactional outboxes use row locking with SKIP LOCKED. Payment
uniqueness, ticket row locks, the shared Kafka consumer group and unique
analytics facts protect against duplicate processing across instances.

### Local load and failover checks

~~~powershell
.\race.ps1 -AnalyticsOnly
.\race.ps1 -RegressionOnly
.\race.ps1 -LoadOnly
~~~

The first two suites also run together with `.\race.ps1`. All use disposable
Compose projects with separate credentials and no published ports. The first
checks session and bearer identity on all replicas, Kafka recovery and replay,
then stops only the isolated app2 and checks app-1 and app-3. The second checks
distributed limits, concurrent reservations, payments, PDFs and broker outages.

Load testing measures how the service responds to concurrent requests. The
optional `load` profile runs k6 with 10 virtual users for 30 seconds against
only `http://nginx/api/v1/events` inside the Compose network. Redirects and
usage reporting are disabled. Use `.\race.ps1 -AnalyticsOnly -WithLoad` to
measure before the analytics scenario. The summary shows requests per second,
average, p95 and p99 latency, failures and counters per backend. P95 means
95 percent of observed requests completed within that duration. The isolated
catalog cache expires after three seconds. Results depend on VM resources
and cache state. A single run cannot establish a speedup over one backend.

Observed with k6 1.4.2 on the isolated Docker stack, 10 VUs, 30 seconds,
no separate warm-up. The rate below comes from k6 including the time for
outstanding requests to finish.

| Requests | Requests/s | Average | P95 | P99 | Failed | app-1 | app-2 | app-3 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,983 | 59.16 | 166.07 ms | 168.03 ms | 3 s | 0.00% | 661 | 661 | 661 |

All responses identified a backend. The high P99 indicates that some
requests were much slower despite the even distribution.

## Kafka event analytics

Keep the existing environment files and volumes. For a fresh checkout, follow
the database and RabbitMQ setup below first. Start from the project root.

~~~powershell
docker compose config --quiet
docker compose up -d --build
docker compose ps
pwsh -NoProfile -ExecutionPolicy Bypass -File .\verify.ps1
pwsh -NoProfile -ExecutionPolicy Bypass -File .\race.ps1
~~~

Sign in to [TicketFlow](http://127.0.0.1:8081) as an existing **ADMIN** using
a session or JWT. The dashboard polls `GET /api/v1/admin/analytics` every five
seconds. Customers do not see the dashboard. The server verifies the current
role on every request and returns 401 for an anonymous caller or 403 for a
customer. See the optional local administrator setup in the API section below.

The response includes `bookings`, `payments`, `tickets`, `revenueLkr`,
`pending`, `updatedAt` and `events`. The events array ranks all events by
booking count, breaking ties by event ID. Two aggregate SQL queries use one
consistent snapshot for totals, the ranking and the pending count. The timestamp
records when the dashboard snapshot was read. Pending counts unpublished
outbox entries and entries still missing a fact, counting each entry once.

### What flows through Kafka

| Kind | Committed source | Contribution to mock revenue |
|---|---|---:|
| `booking.created` | A new seat reservation | 0 |
| `payment.completed` | A new successful mock payment | Saved payment amount |
| `ticket.issued` | The first stored ticket PDF | 0 |

The **transactional outbox** stores each milestone in PostgreSQL in the
transaction that creates it. Payment retries and duplicate PDF deliveries
produce no extra milestones. Startup backfills existing bookings, payments
and stored PDFs with conflict-safe inserts. This does not generate new
receipts, tickets or mail. Analytics are eventually consistent.

The **producer** polls once per second. It locks up to 50 committed rows with
`FOR UPDATE SKIP LOCKED`, sends through KafkaTemplate and waits for broker
acknowledgement before marking rows published. Producer idempotence and
`acks=all` are enabled. Blocking for metadata or buffer space is bounded at
three seconds and the delivery timeout is eight seconds. A failed batch rolls
back for retry. A second scheduler thread keeps RabbitMQ work independent.

The **broker** is a single Apache Kafka 4.1.2 node using KRaft, with no
ZooKeeper. It has a 256–512 MiB JVM heap and an internal listener on
`kafka:9092`. No Kafka host port is published. The development volume
`kafkadata` retains the log and group positions. Replication factor one
does not provide failover if the broker or its storage is lost.

The **topic** `ticketflow.activity.v1` is a named stream with three
**partitions**. Each partition is an ordered log. A booking ID string is the
message key so all milestones for that booking use the same partition.
The JSON value contains only `bookingId`, `kind`, `eventId` and `amountLkr`.
No customer identity or authentication data is sent.

The **consumer** uses `@KafkaListener` in **consumer group**
`ticketflow-analytics-v1`. Group members share partition assignments. An
**offset** is a position within a partition. Each record is processed in
a PostgreSQL transaction before the listener container commits its offset.
Auto-commit is off. A group without a saved position starts at the earliest
retained record. Transient processing failures retry with a one-second delay.
**Consumer lag** is the gap between the end of a partition and the group's
committed position. It differs from the dashboard pending count because
unpublished rows have not reached Kafka and duplicate records can share a fact.

**Replay** delivers old activity again. The **idempotent consumer** upserts
one fact per booking ID and kind and records the partition and offset. It
reads the actual event and successful payment amount from PostgreSQL. A
repeated payment event advances its delivery position without adding revenue.

| Kafka | RabbitMQ |
|---|---|
| Stores an activity log for analytics and replay | Delivers PDF and email work to a ticket worker |
| Retained records can be read by independent groups | Successful acknowledgement removes a queue delivery |
| Group offsets track progress | Failed ticket jobs retry and then go to the dead-letter queue |

### Inspect and verify

~~~powershell
docker compose exec kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server kafka:9092 --describe --topic ticketflow.activity.v1
docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server kafka:9092 --describe --group ticketflow-analytics-v1
~~~

The default race script runs two disposable stacks in sequence. Use
`-AnalyticsOnly` or `-RegressionOnly` to run one suite. The analytics test
pauses only its own Kafka broker, creates three reservations and mock payments,
and waits for all three RabbitMQ PDFs. It resumes Kafka, verifies nine facts
and republishes those nine outbox entries in the isolated database. The test
checks that all offsets advance while counts and revenue remain unchanged.
No development consumer offsets or volumes are reset.

The isolated Phase 7 run produced three bookings, three successful payments
and three PDF tickets while Kafka was paused. All nine entries were pending.
After recovery the dashboard reported LKR 2,000 in simulated revenue. A second
publication advanced all nine offsets and left nine facts and LKR 2,000.
Anonymous, customer and admin requests returned 401, 403 and 200 respectively.
The revenue figure depends on the test event prices.

## Asynchronous demo tickets

Keep the existing `.env`, PostgreSQL volume and Redis service. For a fresh
checkout, configure the database first as described below. Run these commands
from the project root in PowerShell. Generate the separate, ignored broker
environment file once and retain it with the RabbitMQ volume.

~~~powershell
if (!(Test-Path .rabbitmq.env)) {
    @('RABBITMQ_DEFAULT_USER=ticketflow',
      "RABBITMQ_DEFAULT_PASS=$([guid]::NewGuid().ToString('N'))") |
        Set-Content -Encoding ascii .rabbitmq.env
}
docker compose config --quiet
docker compose up -d --build
docker compose ps
pwsh -NoProfile -ExecutionPolicy Bypass -File .\verify.ps1
pwsh -NoProfile -ExecutionPolicy Bypass -File .\race.ps1
~~~

Use [TicketFlow](http://127.0.0.1:8081) to sign in, reserve a seat and complete
a simulated payment. Choose **Download QR Ticket** in payment history. If the
ticket is pending, wait a few seconds and retry. The client uses the current
session or JWT to fetch the file. Open [Mailpit](http://127.0.0.1:8025)
to inspect the captured confirmation and attachment. This local inbox is shared
across demo accounts. Use fictional addresses only. SMTP stays inside Docker
on port 1025 with no external relay. RabbitMQ has no published host port.

| GET /api/v1/payments/{id}/ticket | Result |
|---|---|
| 200 | Owner's stored PDF attachment |
| 202 | Ticket processing, with Retry-After in seconds |
| 401 | Authentication required |
| 404 | Missing payment, another owner's payment or no ticket event |

Existing payments are preserved without sending retroactive confirmations.
The ticket contains a random UUID reference. Its QR encodes only that UUID.
Event times use Asia/Colombo. The amount is the saved mock payment amount.
The PDF is a demo document and does not authorize real admission.

### From payment to inbox

1. **Transactional outbox.** A new payment and one ticket request commit in the
   same PostgreSQL transaction. A replay returns the stored receipt without
   creating another request. Payment processing does not wait for the broker,
   PDF or SMTP. A partial index covers only unpublished rows.
2. **Producer.** A scheduled publisher locks the oldest pending row using
   `FOR UPDATE SKIP LOCKED`. It sends a persistent message containing only
   the payment ID. Up to 20 independent sends run per poll.
3. **Message broker, exchange and routing key.** RabbitMQ receives the message.
   Its default direct exchange routes the key `tf.ticket` to the durable
   queue with that name. A queue buffers work until a consumer can handle it.
   The development broker has a stable hostname and a named data volume.
4. **Acknowledgements.** The publisher sets `published_at` only after a positive
   correlated broker confirm with no mandatory return. A failure or timeout
   leaves the row pending for the next poll. A crash after broker acceptance
   but before the database commit can cause another delivery.
5. **Idempotent consumer.** The Rabbit listener locks the outbox row and loads
   the verified payment and booking. It generates a PDFBox ticket with a ZXing
   QR only if no PDF exists. The PDF transaction commits before a second
   transaction locks the row, sends its stored attachment to Mailpit and sets
   `mailed_at`. The listener container acknowledges delivery after successful
   processing. Already completed steps are skipped on redelivery.
6. **Retry and dead-letter queue.** Processing runs immediately, then retries
   after one second and two seconds. After the third failure the listener
   rejects without requeue. RabbitMQ routes the rejected message to the
   durable `tf.ticket.dead` queue for investigation. A failed email can leave
   a downloadable PDF. A dead letter is not automatically republished.

**SMTP limitation.** If Mailpit accepts the email and the worker fails before
the database commits `mailed_at`, a retry can deliver the same attachment
twice. SMTP and PostgreSQL do not share a transaction.

### Ticket verification

`mvn -f backend/pom.xml test` renders a PDF, reads its text, decodes the QR
from the rendered page and compares it to the UUID. The Docker build runs the
same test. The race script uses disposable PostgreSQL, Redis, RabbitMQ and
Mailpit services. Only the isolated broker enables the management plugin for
duplicate and invalid message injection. The suite checks owner access, a
broker outage and recovery, dead-letter routing, database state and byte-for-byte
agreement between Mailpit attachments and downloaded PDFs.

## Simulated payments

No funds move, no payment provider is contacted and no card data is requested.
Use the existing Compose setup and run `docker compose up -d --build` from
the repository root. Keep the existing environment and PostgreSQL volume.

1. Sign in with a session or JWT. Choose an available seat and click **Reserve Seat**.
2. The reservation immediately takes the seat. It remains pending until paid.
   Unpaid reservations do not expire automatically.
3. In **My Bookings**, check the saved LKR price and click **Mock Pay**.
   A confirmed booking and a simulated receipt appear in **Payment history**.
4. If a response is lost, retry in the same tab. The client stores a
   `crypto.randomUUID()` key in session storage per account and booking before
   sending. It keeps that key on network failure and clears it after confirmation.
   After a reload, sign in again if needed and check history before retrying.
   A different tab may have a different key. PostgreSQL still prevents a second payment.

### Payment contract

Both routes require a verified session or JWT. Send the standard
`X-TicketFlow: ticketflow` header on POST, plus `Content-Type: application/json`
and `Idempotency-Key: <UUID>`. Send only `{"bookingId":42}` using your own
reservation ID. The server derives the account and amount. The receipt fields
are `id`, `bookingId`, `amountLkr` and `paidAt` (UTC).

| POST /api/v1/payments | HTTP | Idempotency-Replayed |
|---|---:|---|
| First success | 201 | false |
| Same account, UUID and booking | 200, original receipt | true |
| Missing or malformed key, invalid booking ID or extra field such as amount | 400 | — |
| Unauthenticated | 401 | — |
| Missing or another account's booking | 404 | — |
| Reused key for another booking, different key for a paid booking or legacy booking | 409 | — |

`GET /api/v1/payments/me` returns only the signed-in account's receipts,
newest ID first. Booking responses keep the existing fields and add `priceLkr`
and `status` (`PENDING` or `CONFIRMED`).

### Data integrity and retries

The additive schema keeps existing booking prices null. Those bookings remain
confirmed without a payment row. New bookings copy the PostgreSQL event price
in the same INSERT that reserves the seat, independent of cached catalog data.
Later event price changes do not affect that amount.

The payment service locks the owned booking with `SELECT ... FOR UPDATE` in
one transaction. The receipt is also the durable idempotency record. The unique
booking constraint allows one receipt per reservation. The unique account and
UUID pair scopes each key to one user. The booking ID is the full fingerprint.
If `INSERT ... ON CONFLICT DO NOTHING RETURNING` returns no row, a separate
query checks the account, UUID and booking ID before replaying the stored receipt.
A mismatch raises a conflict and rolls back the transaction. Redis is not involved.

### Isolated verification

Run `.\verify.ps1` for the local smoke checks and `.\race.ps1` after
building the image for the isolated integration tests. The race suite checks
ten simultaneous same-key payments, conflicting keys and bookings, a discarded
response, authorization, input validation, owner history and replay while
Redis is stopped. Only the temporary database receives price changes and a
legacy fixture. The script checks one receipt after the ten-way race, then
checks the final four paid reservations against their saved prices and owners.

## Redis catalog and rate limits

Run from the existing project root with Docker Desktop running. Keep the existing
`.env` and `pgdata`. NGINX publishes the application at http://127.0.0.1:8081.
The app waits for PostgreSQL and Redis health checks during Compose startup.
Redis 7 runs on the internal Compose network with temporary storage. Recreating
the Redis container clears its catalog and counters. Both the Redis connection
and command timeouts are one second.

~~~powershell
docker compose config --quiet
docker compose up -d --build
docker compose ps
.\verify.ps1
.\verify.ps1 -CacheBenchmark
.\race.ps1
~~~

### Event catalog

`GET /api/v1/events` returns the existing JSON array. The `X-Cache` header
describes the metadata lookup.

| Header | How the server handled metadata |
|---|---|
| MISS | Read PostgreSQL, then store JSON at `tf:catalog:v1` for 300 seconds |
| HIT | Read the JSON from Redis without extending the TTL |
| BYPASS | Serve PostgreSQL data when the cache is unavailable |

Only `id`, `title`, `venue`, `startsAt` and `priceLkr` are cached. Every
request runs one grouped availability query across all events. A booking is
visible on the next read even during a cache hit. Event metadata edits can
take up to five minutes to appear. An admin can invalidate the catalog early
using a session cookie or Bearer token and the `X-TicketFlow: ticketflow`
header. The next successful catalog read repopulates the key.

### Fixed windows

| Operation | Counter identity | Allowance per 60 seconds |
|---|---|---:|
| POST /api/v1/auth/login | Direct remote IP, shared across session and JWT | 5 |
| POST /api/v1/bookings | Authenticated account ID | 10 |

One atomic Redis Lua script increments the counter and sets its expiry on
the first request only. Successful and failed attempts count. The booking
interceptor authenticates first, so anonymous requests receive 401 without
using an account slot. NGINX replaces client-supplied IP headers. Clients behind one
proxy may share the login limit.

Blocked requests receive 429 with the remaining whole seconds rounded up in
`Retry-After`. If Redis becomes unavailable, login, authenticated booking
and admin invalidation return 503. Catalog reads continue with BYPASS.
Redis stores no passwords, authentication tokens, booking receipts or seat counts.

### Cache measurements

Run `.\verify.ps1 -CacheBenchmark -Benchmark` to run the cache and SQL
benchmarks together. If Windows blocks the unsigned scripts, review them first
and use a separate PowerShell process for each run.

~~~powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\verify.ps1 -CacheBenchmark -Benchmark
pwsh -NoProfile -ExecutionPolicy Bypass -File .\race.ps1
~~~

The cache benchmark deletes only `tf:catalog:v1` before each pair. One HTTP
client times the complete GET responses and checks MISS followed by HIT.
Deletion and the first warm-up pair are excluded. Avoid other catalog requests
during measurement because they may populate the key between calls.

Local Docker Compose run with Redis 7.4.12, two events and one existing booking

| Pair | MISS ms | HIT ms |
|---:|---:|---:|
| 1 | 21.890 | 14.440 |
| 2 | 13.527 | 10.328 |
| 3 | 11.893 | 10.386 |
| 4 | 11.228 | 9.015 |
| 5 | 14.931 | 10.724 |
| 6 | 17.856 | 9.379 |
| 7 | 11.784 | 9.668 |
| **Median** | **13.527** | **10.328** |

Median MISS divided by median HIT was **1.31×**. These HTTP timings include
live availability and response serialization. They vary with host load and
catalog size. The comparison measures a cold key against a warm key.

The isolated race script uses a separate Compose network, temporary PostgreSQL
and a three-second test catalog TTL. It tests expiration, availability on a HIT,
concurrent limits, ownership, duplicate booking, admin permissions and Redis
outage behavior. Only the isolated Redis service is stopped during the outage.

## Booking history index benchmark

With Docker Compose running, use PowerShell in the repository root. The first
command runs the existing smoke checks. The second runs those checks and then
benchmarks PostgreSQL. No application rebuild is required for the script.

~~~powershell
.\verify.ps1
.\verify.ps1 -Benchmark
~~~

If Windows blocks the downloaded unsigned script, inspect it first. The following
command uses a process-only execution policy and leaves system settings unchanged.

~~~powershell
pwsh -NoProfile -ExecutionPolicy Bypass -Command '.\verify.ps1 -Benchmark'
~~~

### Query and index review

`BookingRepository.mine` binds the authenticated account ID to this query.

~~~sql
SELECT id, event_id, seat_label
FROM bookings
WHERE account_id = ?
ORDER BY id DESC;
~~~

The live table already has three B-tree indexes. The primary key supports ID
lookups, the unique key on `(event_id, seat_label)` prevents double booking,
and `bookings_owner_idx (account_id, id DESC)` groups each owner's rows in
the requested order. No additional production index or query change was needed.

### Method

1. In one psql connection and transaction, copy the booking column definitions,
   defaults and identity into a temporary table. Keep the primary key and seat
   uniqueness in both configurations. Omit foreign keys so no live accounts,
   events or seats are required.
2. Use `generate_series(1, 100000)` to interleave 1,000 accounts across 100
   events. Check that each account owns exactly 100 rows, then use the same
   analyzed data for both configurations. The script runs `ANALYZE` once after loading.
3. Run the query for account 501 against the temporary table with
   `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`. Discard one warm-up and take the
   fourth sorted PostgreSQL execution time from seven measured executions.
4. Add only the temporary owner index, measure its main fork using
   `pg_relation_size`, then repeat the same query and sampling procedure.
5. Outside the timings, execute the SELECT in each configuration and compare
   all 100 ordered rows including every selected field. Roll back the transaction.
   On SQL errors, psql exits and PostgreSQL cleans up the temporary session data.

### Measured results

Local Docker Compose, PostgreSQL 17.12, 2027-01-01. The final verification run
produced the following medians and corresponding plans.

| Owner index | Median ms | Local hits / reads | Extra index bytes | Plan, root first |
|---|---:|---:|---:|---|
| Without | 5.435 | 834 / 0 | 0 | Sort → Seq Scan |
| With | 0.156 | 103 / 0 | 3,178,496 | Sort → Bitmap Heap Scan → Bitmap Index Scan |

**34.84× speedup** (baseline median divided by indexed median) and **97.13%
lower execution time** (100 × (1 − indexed median / baseline median)).
Both queries returned the same 100 records in the same order. PostgreSQL used
the owner index to locate rows, then sorted them because the bitmap scan
visits heap pages in physical order.

Sorted execution times in milliseconds, excluding warm-ups

- Without owner index — 5.040, 5.272, 5.301, 5.435, 5.463, 5.963, 6.441
- With owner index — 0.144, 0.146, 0.150, 0.156, 0.174, 0.180, 0.184

An earlier run measured 10.569 ms and 0.475 ms (22.25×). Host load, cache
state and data distribution affect timings. These are warm temporary-table
execution measurements. They exclude planning, index construction, HTTP,
authentication and client latency. The application already uses the index.

## Existing project upgrade

Existing .env, DB_PASSWORD, APP_PORT=8081 and pgdata preserve pannunga.
Source changes apply pannina piragu project root PowerShell-la run pannunga.

~~~powershell
docker compose up -d --build
.\verify.ps1
.\race.ps1
Start-Process http://127.0.0.1:8081
~~~

Fresh install mattum .env.example copy panni unique DB_PASSWORD set pannunga.
Old bookings account_id NULL. Seats booked-ah irukkum. Yaarukkum assign aagaathu.
Script fail aana docker compose logs --tail 80 app check pannunga. Credentials share panna vendam.

## Session vs JWT demo

1. Register click pannunga. Sample email and unique 12+ character demo password use pannunga (max 72 UTF-8 bytes). Real password reuse panna vendam. Public registration always CUSTOMER.
2. Session mode-la browser HttpOnly cookie send pannum. Server session-la account ID irukkum. Refresh pannina login continue aagum. Idle timeout 30 minutes.
3. Reserve a seat and use Mock Pay in My Bookings. Check the receipt number and sign out.
4. Same account JWT mode-la login pannunga. Same history varanum. Access token 5 minutes. Renew token button or automatic 401 retry fresh pair request pannum. Old refresh token reuse panna 401. Refresh token lifetime 8 hours from issue.
5. Tokens tab memory-la mattum irukkum. Page reload pannina JWT mode-la login thirumba thevai. Ithu UI storage decision. JWT protocol requirement illa. JWT request-la account and role DB-la lookup pannuvom.
6. Different account test panna separate browser profile use pannunga. Normal tabs cookies share pannum. Booking history owner ID verified login-la irunthu mattum varum.

## API under /api/v1

Every POST and DELETE needs the X-TicketFlow header with value ticketflow. JSON bodies use Content-Type application/json. No cross-origin access is configured.

| Route | Input | Result |
|---|---|---|
| POST /auth/register | email, password | 201 or duplicate 409 |
| POST /auth/login?mode=session | email, password | 200 and session cookie, 401, 429 or 503 |
| POST /auth/login?mode=jwt | email, password | 200 and token pair, 401, 429 or 503 |
| GET /events | public | 200 with X-Cache |
| POST /bookings | authenticated, eventId and seatLabel | 201, 400, 401, 404, 409, 429 or 503 |
| DELETE /admin/cache/events | ADMIN only | 204, 401, 403 or 503 |
| GET /auth/me | cookie or Bearer access token | 200 or 401 |
| POST /auth/refresh | refreshToken | 200 rotated tokens or 401 |
| POST /auth/logout | {} for session or refreshToken for JWT | 204 |
| GET /bookings/me | cookie or Bearer | owner history |
| POST /payments | bookingId and Idempotency-Key | 201, replay 200, 400, 401, 404 or 409 |
| GET /payments/me | cookie or Bearer | owner receipts or 401 |
| GET /payments/{id}/ticket | cookie or Bearer | 200 PDF, 202, 401 or 404 |
| GET /admin/stats | ADMIN only | 200 or 401/403 |

No default admin. Optional local demo only, register admin@example.invalid first and promote that one test user from PowerShell.

~~~powershell
docker compose exec db psql -U ticketflow -d ticketflow -c "UPDATE accounts SET role='ADMIN' WHERE email='admin@example.invalid';"
~~~

Session mode-la antha account login pannittu /api/v1/admin/stats open pannunga.
JWT logout revokes the supplied refresh token. A copied access token remains valid until expiry. The shared signing key and Redis sessions survive individual backend restarts. This local HTTP demo requires HTTPS and secure cookies before public deployment.

## How booking works

- GET /api/v1/events lists events. GET /api/v1/events/{id}/seats lists seat labels and availability.
- Authenticated POST /api/v1/bookings accepts {"eventId":1,"seatLabel":"A1"}. Use a real ID from GET. Seat labels normalize to uppercase. Successful bookings persist, even after restarting.
- BookingController HTTP request-a Java record-ku map pannum. BookingService input validate panni transaction manage pannum. BookingRepository SQL execute pannum.
- Event and seat existence separate-a check pannuvom. Availability UI-la kaattura time-kum user confirm pannura time-kum change aagalaam. Athanaala final decision database-la UNIQUE(event_id,seat_label) enforce pannum.
- A duplicate seat reservation returns 409. Idempotent replay applies only to mock payments.
- 200 list, 201 created, 400 malformed label or invalid ID, 404 missing event or seat, 409 seat already booked.

## Test without using demo seats

After the main build, run from this folder in Windows PowerShell.

~~~powershell
.\race.ps1
~~~

Script execute panna policy allow pannala na script inspect pannittu PowerShell terminal-la contents paste pannalaam. Appadi paste pannumbothu Push-Location $PSScriptRoot line-a Push-Location . endu maathunga.

Test compose separate project name, separate network, memory-la temporary PostgreSQL use pannum. Host port thevai illa. node:22-alpine image local-la illaina pull aagum. Session user and JWT user registration, 401/403, token rotation and logout test pannum. Two requests async-a send pannum. Expected HTTP 201 + 409, count 12 to 11, second event unchanged, PostgreSQL booking count exactly 1. Script mudinja temporary containers remove aagum. Main DB touch pannaathu.

## Manual demo

Rendu browser tabs open panni same event, same free seat select pannunga. First tab confirm pannittu second tab refresh pannaama confirm pannunga. First tab-la booking number, second tab-la conflict message varanum. Ithu stale availability demo. Concurrent test-ku race.ps1 use pannunga.

## Git and next steps

Old repo-la custom edits iruntha diff review pannittu merge pannunga. .env commit panna vendam. Existing phase 0 main.js replaced by main.jsx. API and UI on the same origin. Stop with docker compose down. Keep the database volume.
