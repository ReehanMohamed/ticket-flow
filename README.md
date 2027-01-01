# TicketFlow · Phase 2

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
3. Seat select panni confirm pannunga. My bookings-la booking number check pannunga. Sign out pannunga.
4. Same account JWT mode-la login pannunga. Same history varanum. Access token 5 minutes. Renew token button or automatic 401 retry fresh pair request pannum. Old refresh token reuse panna 401. Refresh token lifetime 8 hours from issue.
5. Tokens tab memory-la mattum irukkum. Page reload pannina JWT mode-la login thirumba thevai. Ithu UI storage decision. JWT protocol requirement illa. JWT request-la account and role DB-la lookup pannuvom.
6. Different account test panna separate browser profile use pannunga. Normal tabs cookies share pannum. Booking history owner ID verified login-la irunthu mattum varum.

## API under /api/v1

Every POST needs the X-TicketFlow header with value ticketflow. JSON bodies use Content-Type application/json. No cross-origin access is configured.

| Route | Input | Result |
|---|---|---|
| POST /auth/register | email, password | 201 or duplicate 409 |
| POST /auth/login?mode=session | email, password | 200 and session cookie |
| POST /auth/login?mode=jwt | email, password | 200 and token pair |
| GET /auth/me | cookie or Bearer access token | 200 or 401 |
| POST /auth/refresh | refreshToken | 200 rotated tokens or 401 |
| POST /auth/logout | {} for session or refreshToken for JWT | 204 |
| GET /bookings/me | cookie or Bearer | owner history |
| GET /admin/stats | ADMIN only | 200 or 401/403 |

No default admin. Optional local demo only, register admin@example.invalid first and promote that one test user from PowerShell.

~~~powershell
docker compose exec db psql -U ticketflow -d ticketflow -c "UPDATE accounts SET role='ADMIN' WHERE email='admin@example.invalid';"
~~~

Session mode-la antha account login pannittu /api/v1/admin/stats open pannunga.
JWT logout revokes the supplied refresh token. A copied access token remains valid until expiry. Single-instance local HTTP demo only. Signing key and sessions reset at app restart. Use HTTPS, secure cookies, managed keys, rate limiting and session infrastructure before public deployment.

## How booking works

- GET /api/v1/events lists events. GET /api/v1/events/{id}/seats lists seat labels and availability.
- Authenticated POST /api/v1/bookings accepts {"eventId":1,"seatLabel":"A1"}. Use a real ID from GET. Seat labels normalize to uppercase. Successful bookings persist, even after restarting.
- BookingController HTTP request-a Java record-ku map pannum. BookingService input validate panni transaction manage pannum. BookingRepository SQL execute pannum.
- Event and seat existence separate-a check pannuvom. Availability UI-la kaattura time-kum user confirm pannura time-kum change aagalaam. Athanaala final decision database-la UNIQUE(event_id,seat_label) enforce pannum.
- INSERT ... ON CONFLICT DO NOTHING RETURNING id new booking create aana ID return pannum. Conflict aana empty result varum. Service 409 return pannum. Idhu duplicate prevention. Retry-ku same success response replay panra idempotency next phase.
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
