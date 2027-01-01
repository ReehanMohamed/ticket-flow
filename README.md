# TicketFlow · Phase 0

Local portfolio demo. React + Vite → Spring Boot 4 (Java 21, JDBC) → PostgreSQL 17.
Only event browsing is implemented. Data is fictional. Keep the demo on localhost.

## Windows 11 · Tanglish walkthrough

1. Docker Desktop open pannunga. Linux containers mode-la engine ready aagattum. First build-ku internet venum. PowerShell-la compose.yaml irukkura folder-ku vaanga.

~~~powershell
docker version
docker compose version
git --version
~~~

Docker output-la Client, Server rendu sections venum. Server error na Docker Desktop running-a check pannunga. Git version control-ku mattum thevai.

2. Local database password oru thadavai create pannunga. Existing .env iruntha preserve pannum.

~~~powershell
if (!(Test-Path .env)) {
    "DB_PASSWORD=$([guid]::NewGuid().ToString('N'))" | Set-Content .env -Encoding ascii
    "APP_PORT=8080" | Add-Content .env -Encoding ascii
}
docker compose config --quiet
~~~

.env Git-la upload panna koodathu. Database volume first start-la password save pannum. Appuram password mattum change panna connection fail aagalam.

3. App build panni start pannunga.

~~~powershell
docker compose up -d --build
docker compose ps
~~~

Dockerfile first React assets build pannum. Maven athai Spring Boot JAR-kulla pack pannum. Compose PostgreSQL ready aanathum app start pannum. Named volume data-va restart-ku appuramum preserve pannum.

4. Rendu endpoints-um verify pannunga.

~~~powershell
Get-Content -Raw .\verify.ps1
~~~

Script read pannittu run pannunga. Script execution blocked na keezha irukkura manual commands use pannunga.

~~~powershell
.\verify.ps1
~~~

~~~powershell
Invoke-RestMethod http://127.0.0.1:8080/api/v1/events | Format-Table
Start-Process http://127.0.0.1:8080
~~~

Fresh DB-la Campus Cricket Cup, Student Tech Day rendu cards-um 12 seats each kaattanum. Script HTML shell + API check pannum. Browser-la React render aaguthaa neenga confirm pannunga.

5. Database-la direct-a count verify pannunga.

~~~powershell
docker compose exec db psql -U ticketflow -d ticketflow -c "SELECT event_id, count(*) FROM seats GROUP BY event_id;"
~~~

Expected rendu rows, ovvoru count-um 12. schema.sql tables create pannum. data.sql demo events + seats insert pannum. Restart-la duplicates avoid panna ON CONFLICT DO NOTHING use pannirukkom. Existing table change panna explicit migration thevai.

6. First checkpoint save pannunga.

~~~powershell
git init -b main
git add .
git status --short
~~~

.env.example mattum track aaganum. .env list-la iruntha commit panna vendam.

~~~powershell
git commit -m "Bootstrap TicketFlow event catalog with Spring Boot, React and PostgreSQL"
git switch -c feature/seat-booking
~~~

7. Source change pannina docker compose up -d --build repeat pannunga. Work mudinja docker compose down run pannunga. Volume delete panna vendam.

## Database design

~~~mermaid
erDiagram
    EVENTS ||--o{ SEATS : contains
    SEATS ||--o| BOOKINGS : reserves
    EVENTS {
        bigint id PK
        text slug UK
        text title
        text venue
        timestamptz starts_at
        int price_lkr
    }
    SEATS {
        bigint event_id PK,FK
        text label PK
    }
    BOOKINGS {
        bigint id PK
        bigint event_id FK
        text seat_label FK
        timestamptz created_at
    }
~~~

A1 rendu different events-la irukkalaam. Same event-la A1-ku oru booking mattum allow panna bookings table-la UNIQUE(event_id, seat_label) irukku. Ippo cancellation illa. Later cancellation add pannumbothu active bookings-ku mattum uniqueness enforce panna migration venum.

## Troubleshooting

- Port busy na .env-la APP_PORT=8081 set panni compose up repeat pannunga. Browser URL-la port-um maathunga.
- Build fail na docker compose build --progress=plain try pannunga. First error check pannunga.
- App start fail na docker compose logs --tail 80 app db paathuttu secrets remove panni mattum share pannunga.
- Docker build-only setup. Host-la Java, Maven, Node.js, PostgreSQL install panna thevai illa.
