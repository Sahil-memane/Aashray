# Aashray

> **Aashray** (आश्रय, "shelter") gets donated blankets and warm clothes to the shelters that need them most tonight, using trips volunteers are already making, without two volunteers ever claiming the same bundle.

Built for **Winter Hacks (WeMakeDevs × AWS Builder Center)** and deployed in `ap-south-1` (Mumbai).

- **Live App (AWS Amplify):** https://aashray.amplify.app
- **Live API Health:** https://lpeaemqf22.execute-api.ap-south-1.amazonaws.com/health

---

## Problem & Users

During winter cold snaps, volunteer clothing drives frequently leave shelters unbalanced: visible shelters receive duplicate deliveries while colder or harder-to-reach shelters go unserved, volunteers waste trips arriving after stock is already claimed, and shelter needs shift mid-route.

Aashray serves three roles over a shared, authorization-enforced workflow:

1. **Volunteer:** Claims compatible bundles atomically, follows pickup -> 4-digit delivery handoff verification, views **Tonight's Plan** & **On Your Way** detour matches (<= 10 min extra), shares live delivery location only while active, and receives automatic release/reroute alerts.
2. **Shelter Caretaker:** Manages open clothing requests (isolated strictly to their own `shelter_id`), reads the 4-digit handoff code on arrival, and receives inbound volunteer alerts.
3. **Coordinator:** Creates stock bundles and master locations, monitors station inventory (`available`, `reserved`, `in_transit`, `delivered`) and stock audit events, reviews `NEEDS_ATTENTION` reroute exceptions, compares **Tonight's Plan** against first-come-first-served, and triggers the **Break it** concurrency stress check.

---

## Architecture

```mermaid
flowchart LR
    U["Browser / Phone PWA (React + TypeScript)"] -->|"HTTPS (Cognito SRP)"| COG["Amazon Cognito User Pool"]
    U -->|"Map Tiles & Styles (Referer API Key)"| LOCM["Amazon Location Geo-Maps"]
    U -->|"HTTPS + Bearer Access Token"| APIGW["API Gateway HTTP API v2 (JWT Authorizer + Throttling)"]

    APIGW --> LAM["Python 3.12 Lambdas + CommonLayer (Pydantic + Cedar RBAC)"]
    LAM -->|"Conditional TransactWriteItems"| DDB["Amazon DynamoDB (11 Tables + GSIs + TTL)"]
    LAM -->|"Route Matrix (6h Cache)"| LOCR["Amazon Location Geo-Routes"]

    EB["EventBridge Scheduler (3h)"] --> WTH["WeatherFunction (Open-Meteo)"]
    WTH --> DDB

    DDB -->|"Requests Stream"| RER["RerouteFunction"]
    RER -->|"Unretriable Failures"| DLQ["SQS Dead-Letter Queue"]
    RER -->|"In-App Notifications + Alerts"| SNS["Amazon SNS AlertTopic"]

    LAM --> CW["CloudWatch Logs + LambdaErrorsAlarm + RerouteIteratorAgeAlarm"]
```

### Where AWS Fits

| AWS Service | Resource / Configuration | Role in Aashray |
|---|---|---|
| **AWS Amplify Hosting** | `https://aashray.amplify.app` | Hosts React + TypeScript PWA with SPA rewrite rules |
| **Amazon Cognito** | User Pool + `volunteer`, `shelter`, `coordinator` groups (`ALLOW_USER_SRP_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH`) | Authentication, group assignment via post-confirmation trigger, JWT access-token issuance |
| **Amazon API Gateway** | HTTP API (`ap-south-1`), `CognitoJwt` authorizer, `DefaultRouteSettings` (50 burst / 25 req/s) | Routing, JWT verification, Amplify CORS origin restriction, budget protection |
| **AWS Lambda** | 15 single-purpose Python 3.12 functions + `CommonLayer` (`cedarpy`, `pydantic`, shared domain logic) | Strict per-function least-privilege IAM roles and Cedar policy enforcement (`policies/aashray.cedar`) |
| **Amazon DynamoDB** | On-demand tables: `Users`, `Shelters`, `CollectionPoints`, `Bundles`, `Requests`, `Claims`, `Notifications` (TTL), `Inventory`, `StockEvents`, `VolunteerLocations` (10m TTL), `TravelTimes` (6h TTL) | Conditional `TransactWriteItems` preventing double bookings, version locking, stock event ledger, caching |
| **DynamoDB Streams + SQS + SNS** | `Requests` stream -> `RerouteFunction` + `RerouteDeadLetterQueue` + `AlertTopic` | Automatic `CLAIMED` release, `PICKED_UP` rerouting, or `NEEDS_ATTENTION` coordinator email escalation |
| **EventBridge Scheduler** | 3-hour cron -> `WeatherFunction` | Refreshes `Shelters.tonight_min_c` from Open-Meteo forecasts |
| **Amazon Location Service** | `aashray-map` referer-restricted API key (`geo-maps:*`) + `geo-routes:CalculateRouteMatrix` | Live map rendering + real road travel times cached in `TravelTimes` |
| **Amazon CloudWatch** | Function logs + `LambdaErrorsAlarm` (`Errors >= 3`) + `RerouteIteratorAgeAlarm` (`IteratorAge >= 60s`) | Error detection and stream processing health |

---

## Core Capabilities & Engineering Highlights

- **Zero-Double-Booking Claims (`P4`):** `POST /claims` executes a single atomic DynamoDB `TransactWriteItems` across `Bundles`, `Requests` (with remaining-need decrement), `Claims` (with `Idempotency-Key` record), and `Inventory` (`available -> reserved`). Idempotent retries replay `200`; conflicting key reuse returns `422 KEY_REUSED`; concurrent loss returns `409 BUNDLE_TAKEN`.
- **Two-Person Physical Verification (`P5`):** Caretaker owns the 4-digit `handoff_code` (explicitly stripped from volunteer & suggestion payloads). Five incorrect verification attempts lock the claim with `423 CODE_LOCKED` for coordinator inspection.
- **Cold-Weather & Fairness Prioritization (`P6`, `P10`, `P12`):** Shelters are ranked using `urgency = min(1.0, coldness * (1 + 0.2 * min(days_skipped, 3)))` with floor `0.1`, where `coldness = clip((18 - tonight_min_c) / 12, 0, 1)`. Successful deliveries stamp `Shelters.last_served_date` in IST inside the delivery transaction.
- **Automatic Mid-Trip Rerouting (`P7`):** Updating or cancelling an open request triggers `RerouteFunction` via DynamoDB Streams: pre-pickup `CLAIMED` bundles are cleanly released (`available` restored); post-pickup `PICKED_UP` claims move atomically to the highest-ranked compatible shelter, notify the volunteer, or escalate to `NEEDS_ATTENTION` + SNS email when no match fits.
- **Station Inventory Ledger (`P8`):** Atomic inventory transitions (`available`, `reserved`, `in_transit`, `delivered`) paired with immutable `StockEvents` audit entries and `scripts/rebuild_inventory.py`, isolated from `is_demo` stress records.
- **Privacy-Preserving Live Map & Detour Matching (`P9`, `P11`):** Volunteer GPS requires an active `CLAIMED`/`PICKED_UP` delivery, enforces a 10-second rate guard (`429`), sets a 10-minute TTL (filtered to <= 2 minutes on read), is hidden from other volunteers, and deletes on delivery or release. `POST /plan/on-route` evaluates real `geo-routes` detours (`start -> pickup -> drop -> end <= direct + 10 min`) without persisting trip endpoints.

---

## Local Setup & Deployment

### Prerequisites

- Python 3.12
- Node.js (LTS)
- Docker (for `sam build --use-container`)
- AWS CLI v2 & AWS SAM CLI configured with `ap-south-1`

### 1. Environment & Dependencies

```powershell
# Configure local env (never commit .env)
Copy-Item .env.example .env

# Create and activate isolated Python 3.12 venv
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
```

### 2. Run Tests & Frontend Build

```powershell
# Backend unit tests (117 tests covering authz, claims, delivery, weather, reroute, inventory, map, planner)
pytest tests/unit -q

# Frontend typecheck, lint & production bundle
cd frontend
npm install
npm run lint
npm run build
```

### 3. Build, Deploy & Seed AWS Stack

```powershell
sam validate --lint --region ap-south-1
sam build --use-container --region ap-south-1
sam deploy --region ap-south-1 --parameter-overrides "FrontendOrigin=https://aashray.amplify.app CoordinatorEmail=<coordinator-email>"

# Optional: provision demo users & baseline seed data + inventory rebuild
./scripts/create_demo_users.sh
python scripts/seed.py
python scripts/rebuild_inventory.py
```

Configure `frontend/.env.production` (or Amplify environment variables) with the stack outputs `ApiUrl`, `UserPoolId`, `UserPoolClientId`, and `VITE_MAP_KEY` (`aashray-map`).

---

## Measured Live Results (`ap-south-1`, 20 Dec 2026)

| Check | Measured Outcome |
|---|---|
| **Backend unit suite (`pytest tests/unit -q`)** | `117 passed` (mocked DynamoDB/moto + handler contract tests) |
| **Break it concurrency (`POST /demo/stress`, 50 attempts)** | `winners=1, rejected=49, throttled=0, errors=0, claims_stored=1, double_bookings=0, verified=true, duration_ms=1601` |
| **Break it concurrency (`POST /demo/stress`, 500 attempts)** | `winners=1, rejected=499, throttled=0, errors=0, claims_stored=1, double_bookings=0, verified=true, duration_ms=13524` |
| **Handoff security & lockout (`POST /claims/{id}/deliver`)** | 4-digit code verified (`FULFILLED`); 5 wrong attempts returned `423 CODE_LOCKED` |
| **Colder-first ranking (`GET /matches`)** | Equal-distance shelters ranked `8°C` (`0.92`) above `16°C` (`0.18`); `WeatherFunction` updated `3/3` shelters (`0` failed) |
| **Stream rerouting (`RerouteFunction`)** | Pre-pickup released (`RELEASED`), post-pickup moved (`REROUTE` notification + ack), no-fit escalated (`NEEDS_ATTENTION` + SNS), duplicate event replay returned `{'released': 0, 'moved': 0, 'flagged': 0, 'stale': 0}` |
| **Station inventory (`GET /inventory`, `rebuild_inventory.py`)** | `6` `(point_id, item_type)` rows rebuilt cleanly; `is_demo` isolation confirmed under 50-attempt stress |
| **Live map & privacy (`GET /map`, `POST /claims/{id}/location`)** | Referer-restricted style fetch verified (`160` layers); active coordinate visible only to coordinator & receiving caretaker (`0` to other volunteers); deleted immediately on release |
| **Tonight's Plan & On Your Way (`GET /plan`, `POST /plan/on-route`)** | Real `geo-routes` matrix (`estimated=false`, `6` cached pairs in `TravelTimes`), `GET /plan?trips=6` scheduled `5` trips (`55` units), `POST /plan/on-route` returned `5` Kothrud-Hadapsar detours (`+0` min top, all `<=10` min) and `0` for far Mumbai route; `Shelters.last_served_date` updated in IST on deliver |

---

## Known Limits & Scope Notes

- **Concurrency stress scope:** `Break it` runs worker threads inside a single coordinator-locked Lambda against live DynamoDB `TransactWriteItems`; it proves database conditional-write exclusivity under parallel contention rather than simulating independent external phones.
- **Amazon Bedrock (`NOT_AUTHORIZED`):** This AWS account is not authorized to invoke `apac.amazon.nova-lite-v1:0`, so runtime plan summaries fall back to deterministic template sentences and Phase 13 voice request parsing is deferred.
- **Regional concurrency quota:** Mumbai (`ap-south-1`) unreserved Lambda concurrency on this account is `10`.
- **Seasonal Pune temperatures:** Actual 20 Dec Pune lows (`16.8–17.6°C`) sit near the urgency floor (`18°C`), so live colder-first differentiation checks used labeled test forecast values (`8°C` vs `16°C`).
- **Privacy guarantee:** Zero personal details about shelter residents are stored; volunteer location sharing uses no persistent movement history.

## AI Tools

See [docs/AI_TOOLS.md](docs/AI_TOOLS.md).
