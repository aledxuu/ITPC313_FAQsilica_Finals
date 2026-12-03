# FAQsilica: Integrated Student Organization Activity Approval and Fund Release Platform

ITPC 313 – System Integration and Architecture, Final Project (AY 2026–2027, 1st Semester)
Divine Word College of Legazpi · Team **FAQsilica** · Instructor: Neal Errol K. Bulawan

| Role | Member |
| --- | --- |
| Project Lead / Architect | Jessa Angela Sabueto |
| Integration Developer | Alex Mendoza Jr. |
| Data and Security Lead | Joey Manlapas |
| QA and Documentation Lead | Faith Red |

An activity proposal is approved and funded through one traceable flow. AAWS reads organization
and officer data from SORS, checks enrollment in SIS and the budget in FBS (REST through an API
gateway). When SASO gives the final approval, AAWS publishes `activity.approved` to RabbitMQ and
FBS creates the disbursement request. When the cashier releases funds, FBS publishes
`fund.released` and AAWS updates the status. **All data is synthetic** (RA 10173).

![Container diagram](docs/diagrams/c4-container.png)

## What is where

| Path | Contents |
| --- | --- |
| `docker-compose.yml` | All 11 containers; one command starts everything |
| `services/gateway` | API gateway :8080 (token issue, JWT check, rate limits, routing, Swagger UI) |
| `services/sors` | Student Organization Registry System :3001 + `db/init.sql` |
| `services/aaws` | Activity Approval Workflow System :3002 (workflow, adapters, outbox, consumers) |
| `services/fbs` | Finance and Budget System :3003 (funds, disbursements, outbox, consumer, ETL in `src/etl`) |
| `services/sis` | Mocked Student Information System :3004 (internal only) |
| `services/notification` | Mocked notification consumer -> Mailpit test inbox |
| `shared/` | JWT auth, RabbitMQ helper (retry, DLQ), outbox, JSON Schema validation, HTTP helpers |
| `contracts/openapi/` | OpenAPI 3.0.3 contracts: `gateway.yaml`, `aaws.yaml`, `fbs.yaml`, `sors.yaml`, `sis.yaml` |
| `contracts/schemas/` | Canonical JSON Schemas (Organization, Officer, ActivityFundRequest, events) |
| `tests/` | unit, contract, integration, security, load and failure tests |
| `docs/adr/` | Architecture Decision Records ADR-001 to ADR-007 |
| `docs/diagrams/` | C4 Context, Container, Component, UML deployment, Gantt (PNG + source) |

## Run it (clean machine)

Requirements: Docker Desktop (Windows/macOS) or Docker Engine + Compose v2 (Linux), Git.
Node.js 20+ is needed only to run the tests from your own machine.

```bash
git clone <this repository URL> faqsilica-integration
cd faqsilica-integration
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
# edit .env: set JWT_SECRET, DEMO_PASSWORD, POSTGRES_PASSWORD, RABBITMQ_PASSWORD
docker compose up --build -d
docker compose ps             # wait until every service is "healthy" (about 30-60 s)
```

Optional ETL step (reconciles the messy SORS export into FBS opening balances):

```bash
docker compose exec fbs node src/etl/reconcile-orgs.js src/etl/sors_export_messy.csv
```

| What | URL |
| --- | --- |
| API gateway | http://localhost:8080/api/v1 |
| Swagger UI (all contracts) | http://localhost:8080/docs |
| RabbitMQ management (user/password from `.env`) | http://localhost:15672 |
| Mailpit test inbox | http://localhost:8025 |

Stop: `docker compose down` (keeps data) or `docker compose down -v` (deletes the databases).

## Demo accounts (synthetic)

Every account uses the `DEMO_PASSWORD` from `.env`.

| Username | Role | Organization | Notes |
| --- | --- | --- | --- |
| `officer.ora` | officer | ORG-017 | happy path |
| `officer.paolo` | officer | ORG-017 | |
| `officer.rina` | officer | ORG-021 | other organization (object-level checks) |
| `officer.carlo` | officer | ORG-021 | SIS enrollment ON_HOLD: submission refused |
| `officer.mara` | officer | ORG-008 | organization not accredited: submission refused |
| `adviser.ben` / `adviser.lia` | adviser | ORG-017 / ORG-021 | step 1 |
| `dean.cruz` | dean | | step 2 |
| `saso.dela` | saso | | step 3, final approval |
| `finance.lim` | finance | | disbursements, liquidation confirm |
| `cashier.ruiz` | cashier | | release funds |
| `admin.root` | admin | | roles |

## Walk through the main flow with curl

```bash
GW=http://localhost:8080/api/v1
tok() { curl -s -X POST $GW/auth/token -H 'Content-Type: application/json' \
  -d "{\"username\":\"$1\",\"password\":\"$DEMO_PASSWORD\"}" | sed -E 's/.*"accessToken":"([^"]+)".*/\1/'; }
OFF=$(tok officer.ora); ADV=$(tok adviser.ben); DEAN=$(tok dean.cruz); SASO=$(tok saso.dela); FIN=$(tok finance.lim); CASH=$(tok cashier.ruiz)

# 1. Officer submits (organization details are filled from SORS; budget checked in FBS)
curl -s -X POST $GW/aaws/proposals -H "Authorization: Bearer $OFF" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"title":"Intercollegiate Coding Challenge","activityDate":"2026-12-12","venue":"AVR","amount":12500}'
# 2. Adviser, dean, SASO approve (replace PRP-2026-0001 with the id returned)
for T in $ADV $DEAN $SASO; do curl -s -X POST $GW/aaws/proposals/PRP-2026-0001/decisions \
  -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"decision":"APPROVE"}'; done
# 3. FBS created the disbursement from the activity.approved event
curl -s "$GW/fbs/disbursements?proposalId=PRP-2026-0001" -H "Authorization: Bearer $FIN"
# 4. Cashier releases; AAWS status becomes FUNDS_RELEASED via fund.released
curl -s -X POST $GW/fbs/disbursements/DSB-00001/release -H "Authorization: Bearer $CASH"
curl -s $GW/aaws/proposals/PRP-2026-0001/history -H "Authorization: Bearer $SASO"
```

## Tests

Run from your machine (Node 20+) after `npm install`, with `GATEWAY_URL=http://localhost:8080`,
`DEMO_PASSWORD` and `JWT_SECRET` set to your `.env` values. Or run inside the Docker network with
`docker compose run --rm tools <command>`, which reads `.env` for you.

| Command | What it checks |
| --- | --- |
| `npm run lint:contracts` | every OpenAPI file and JSON Schema is valid |
| `npm run test:unit` | approval state machine, canonical schemas (QA8), ETL normalization |
| `npm run test:contract` | live SORS, FBS, AAWS responses match their OpenAPI response schemas |
| `npm run test:integration` | FR-1 to FR-9 end to end through the gateway |
| `npm run test:security` | QA5: 100 unauthorized requests, all 401/403 |
| `npm run failure:replay` | QA4: 1,010 copies of one approval -> exactly 1 disbursement (needs `AMQP_URL`; use the tools container) |
| `npm run failure:poison` | invalid event goes straight to the DLQ (tools container) |
| `npm run failure:service-down` | QA3: FBS stopped during 20 final approvals; 0 lost, drained within 60 s (run on the host; uses the docker CLI) |
| `npm run failure:broker-down` | RabbitMQ stopped during 10 final approvals; outbox delivers after restart (host) |
| `npm run load:qa2` / `npm run load:qa1` | 50 virtual users for 60 s; p95 against QA2 (2 s) and QA1 (3 s). Raise the rate limits first (see `tests/load/load.js`) |
| `npm run dlq:list` / `npm run dlq:replay -- <queue>.dlq` | inspect and replay dead-lettered messages |

## Reliability in one paragraph

Events are written to an outbox table in the same transaction as the change and published by a relay
(ADR-005, ADR-007), so a broker outage never loses an approval. Consumers record each event id in
`processed_messages` in the same transaction as their change (ADR-003), so duplicates do nothing.
A failing handler is retried after 1 s, 5 s and 25 s through a TTL retry queue; after that, or at once
for a message that fails its JSON Schema, it goes to the queue's DLQ (`*.dlq`). Every service has
`/health` and `/ready` (database and broker checks) and Docker restarts it if it crashes.

## Security and privacy

JWT (HS256, 15-minute expiry) issued by the gateway and re-verified by every service; role checks on
every route and organization checks on every object; OpenAPI request validation after the role check;
rate limits (300/min per IP, 100/min per user, 10 logins/min per username); `helmet` headers; no
request bodies or tokens in logs; synthetic data only; secrets only in `.env`, never committed.
See `docs/adr` and the Final documentation for the OWASP API Top 10 threat model and RA 10173 notes.

## Release

Tag the version presented at the defense: `git tag -a v1.0 -m "Final defense" && git push origin v1.0`
