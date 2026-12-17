# Aashray: Project Document

> **Aashray** (आश्रय, "shelter") gets donated blankets and warm clothes to the shelters that need them most tonight, using trips volunteers are already making, without two volunteers ever claiming the same bundle.

| Item | Detail |
|---|---|
| Event | Winter Hacks, Bharat Builds Tour event 03 (WeMakeDevs with AWS Builder Center) |
| Dates | 17 Dec 2026, 8:00 AM IST to 20 Dec 2026, midnight IST |
| Team | ClutchX, 1 developer |
| Listed idea | Blanket Run |
| Region | `ap-south-1` (Mumbai) |
| Document status | Build specification. Nothing here is implemented yet. |

## Contents

1. [Project Overview](#1-project-overview)
2. [Hackathon Requirements](#2-hackathon-requirements)
3. [Key Features](#3-key-features)
4. [Unique Selling Points](#4-unique-selling-points)
5. [Repository Structure](#5-repository-structure)
6. [Technology Stack](#6-technology-stack)
7. [Database Design](#7-database-design)
8. [API Design](#8-api-design)
9. [Data Sources and Data Flow](#9-data-sources-and-data-flow)
10. [External Integrations](#10-external-integrations)
11. [Deployment Architecture](#11-deployment-architecture)
12. [AI Module](#12-ai-module)
13. [Security Architecture](#13-security-architecture)
14. [Scalability Strategy](#14-scalability-strategy)
15. [Testing and Demo](#15-testing-and-demo)
16. [AWS Service Map](#16-aws-service-map)
17. [Core Workflows](#17-core-workflows)

---

## 1. Project Overview

### Project Name
**Aashray**

### Platform Type
Aashray is a **mobile-first web application (PWA)**, not a native Android or iOS app. It opens in a browser from one Amplify link, is designed for phone screens first, and can be added to the home screen. Coordinators can use the same site on a laptop. There is one React codebase and no app store release.

- Judges and testers can open a link without installing anything.
- Location and microphone need HTTPS (Amplify provides it) and the user's permission.
- Voice input depends on browser support, so test on Android Chrome. Typing always works.
- Alerts appear in the app while it is open. Push notifications are not in scope.

### Problem Statement
Volunteer groups collect donated blankets and jackets at several collection points, while night shelters separately ask for what they are short of. When this is coordinated over chat groups and spreadsheets, stock counts go stale, two volunteers can set off for the same bundle, and a shelter's need can change while a delivery is on the road. Warm items then sit in one place while people go without in another.

### Target Users

| User | What they do in Aashray | Device |
|---|---|---|
| Volunteer | Finds a delivery, claims a bundle, picks it up, delivers it | Phone |
| Shelter caretaker | Requests items by voice or form, updates needs, confirms receipt | Phone |
| Coordinator (NGO or group lead) | Records stock, manages shelters and collection points, handles exceptions | Laptop or phone |

### Existing Problems

| Problem | Consequence |
|---|---|
| No single live view of stock | Donations pile up at some points and run out at others |
| Claims made by chat message | Duplicate pickups and wasted trips |
| Needs change after a volunteer leaves | Delivery arrives where it is no longer needed |
| Requests arrive as free-form calls or voice notes in Hindi or Marathi | Someone has to transcribe and count them by hand |
| "First come, first served" allocation | The coldest or emptiest shelter may be served last |

### Proposed Solution
A mobile-first web app with one shared, strongly guarded record of stock, requests and claims.

- A live map shows stock at collection points, shortfall at shelters and volunteers on active deliveries.
- **On your way:** a volunteer enters a trip they are already making and gets deliveries that add under 10 minutes.
- **Tonight's Plan:** the system proposes the evening's deliveries and compares them with first-come-first-served.
- Claims are atomic database transactions, so one bundle has at most one active claim.
- Station counts (available, reserved, in transit, delivered) change in the same transaction as the claim.

### Expected Impact
These are targets to measure in a pilot, not results.

| Measure | Target |
|---|---|
| Duplicate claims on one bundle | 0 |
| Time for a caretaker to file a request | Under 30 seconds |
| Extra travel for an "On your way" match | 10 minutes or less |
| Units reaching shelters at 12°C or colder, same demo data and trip count | Higher with Tonight's Plan than first-come-first-served |
| Time for a volunteer to claim a delivery | 3 taps or fewer |
| Deliveries turned away as "no longer needed" | Near 0, through rerouting |

---

## 2. Hackathon Requirements

| Requirement | How Aashray meets it |
|---|---|
| University students in India, 18 or older | Each member registers and qualifies individually |
| Student verification on AWS Builder Center | Every member verifies before building further |
| New work only, started after the opening | Fresh public repository with commits from 17 Dec |
| Must use AWS, **shown in the demo video** | SAM deploy, DynamoDB, CloudWatch logs and architecture on screen |
| Public repository | GitHub |
| Demo video of up to 3 minutes on YouTube | Public or unlisted, link tested in a signed-out browser |
| Short writeup: problem, build, where AWS fits | `README.md` and the submission form |
| AI coding tools listed in the writeup | `docs/AI_TOOLS.md` |
| Deadline | 20 Dec, midnight IST, no late entries |

### Judging Criteria

| Criterion | Our answer |
|---|---|
| Idea and impact | A named user (shelter caretaker) and a specific moment (a cold night, short of blankets) |
| Built on AWS | Serverless backend, Amazon Location Service, Strands Agents, Cedar, SAM CLI and LocalStack |
| Design and usability | Live map, three role-specific screens, large buttons |
| Execution | One complete request-to-delivery path before any extra feature |
| Demo video | Scripted around "On your way", the Plan comparison and "Break it" |

The judges score only what is submitted. A feature not shown in the video does not count.

### Amazon Fast-Track Interview
Up to 10 students per hackathon may be put forward, from pre-final year (2028) and final year (2027). It is decided separately from prizes and is not guaranteed.

> **Action:** the event page says student verification can happen before or after submission. The fast-track section of the rules says status must be verified before the hackathon you enter. Verify now, and ask contact@wemakedevs.org for written confirmation.

## 3. Key Features

### F1. Role-Based Sign-In

| Field | Detail |
|---|---|
| Problem solved | Stops strangers from changing stock or confirming deliveries |
| User flow | Sign up with email, confirm code, start as volunteer. A coordinator upgrades caretaker accounts and links them to a shelter. |
| Inputs | Email, password, name |
| Outputs | Signed tokens, role-specific home screen |
| Technologies | Amazon Cognito, API Gateway JWT authorizer, Cedar |

### F2. Stock Ledger and Station Counts

| Field | Detail |
|---|---|
| Problem solved | Nobody knows what each collection point holds, or why a number changed |
| User flow | Coordinator picks a collection point, chooses item type and count |
| Inputs | Collection point, item type, quantity (1 to 20) |
| Outputs | Bundle `AVAILABLE`, updated station counts, one history entry |
| Technologies | Lambda, DynamoDB transaction |

Each station and item type has four counts:

| Event | Available | Reserved | In transit | Delivered |
|---|---|---|---|---|
| Receive 30 | 30 | 0 | 0 | 0 |
| Claim 10 | 20 | 10 | 0 | 0 |
| Pickup | 20 | 0 | 10 | 0 |
| Delivery | 20 | 0 | 0 | 10 |

The four counts always add up to the total received. Every change is also written to `StockEvents`.

### F3. Shelter Requests

| Field | Detail |
|---|---|
| Problem solved | Needs are scattered across calls and chats |
| User flow | Caretaker fills a form, reviews, submits. Can raise or lower the need later. |
| Inputs | Item type, quantity needed, optional note |
| Outputs | Open request on the priority list |
| Technologies | React, Lambda, DynamoDB |

### F4. Race-Proof Claims

| Field | Detail |
|---|---|
| Problem solved | Two volunteers taking the same bundle |
| User flow | Volunteer opens a suggested match or plan item, taps **Claim**. Success shows pickup details. Otherwise "Just taken" and the next match. |
| Inputs | Bundle ID, request ID, idempotency key |
| Outputs | Claim record, or a `409` conflict |
| Technologies | DynamoDB `TransactWriteItems` with condition expressions |

### F5. Cold-Priority Matching and Routing

| Field | Detail |
|---|---|
| Problem solved | The most urgent shelter is not served first |
| User flow | Volunteer shares location and sees matches ordered by score, each with a one-line reason |
| Inputs | Volunteer location, open requests, available bundles, tonight's forecast low, road travel times |
| Outputs | Ranked list of bundle and shelter pairs |
| Technologies | Lambda, Amazon Location Service `CalculateRouteMatrix`, Open-Meteo, EventBridge |

The routing problem is split into three parts:

| Part | Question | Method |
|---|---|---|
| Road times | How long between any two places? | Amazon Location route matrix. No hand-written shortest-path code. |
| Allocation | Which bundle goes to which shelter? | Greedy: take the best score, update stock and need, repeat |
| Stop order | In what order for one volunteer? | Up to 4 stops: try every order where each pickup comes before its drop |

```text
urgency = max(0.1, clamp((18 - tonight_min_c) / 12, 0, 1))
score   = units * urgency / max(trip_minutes, 10)
```

`units` is the bundle quantity. A pair is eligible only if item types match and the bundle fits `quantity_remaining`. A missing forecast counts as urgency 0.5. The floor of 0.1 keeps warm nights from scoring everything zero.

**Example:** 10 blankets to an 8°C shelter 25 minutes away scores 10 × 0.83 / 25 = **0.33**. The same load to a 14°C shelter 12 minutes away scores 10 × 0.33 / 12 = **0.28**. The colder shelter wins despite the longer trip.

**Limits:** greedy allocation is easy to explain but not guaranteed optimal. Min-cost flow is the next step if it matters.

### F6. Mid-Route Rescue

| Field | Detail |
|---|---|
| Problem solved | A shelter's need drops while a volunteer is travelling |
| User flow | Caretaker lowers the need. The affected volunteer gets an alert with a new destination and the reason, then taps **Accept** (marks the alert read) or **Can't go** (calls release). |
| Inputs | New quantity needed |
| Outputs | Reassigned or released claim, notification, coordinator alert if no destination exists |
| Technologies | DynamoDB Streams, Lambda, SNS |

Rules:

1. Newest claims are moved first.
2. A claim not yet picked up is released, and its bundle becomes `AVAILABLE` again.
3. A picked-up claim is moved to the highest-scoring compatible request.
4. If none exists, the claim becomes `NEEDS_ATTENTION` and the coordinator is emailed.

If time is short, ship rules 1, 2 and 4 first (flag every picked-up claim), then add rule 3.

### F7. Live Map

| Field | Detail |
|---|---|
| Problem solved | Nobody can see where stock, need and volunteers are |
| User flow | Signed-in user opens the map and taps a marker for details |
| Inputs | Station counts, open requests, forecast, consented volunteer positions |
| Outputs | Markers that update by polling |
| Technologies | Amazon Location Service maps, MapLibre GL JS |

| On the map | Shows | Updates | Visible to |
|---|---|---|---|
| Collection points | Stock available | When stock changes | All signed-in users |
| Shelters (stands in for caretakers) | Shortfall and tonight's low, red to green | When needs change | All signed-in users |
| Volunteers on an active delivery | Position and "last seen" | Every 15 to 30 seconds | Coordinator and the receiving caretaker |

Caretakers are shown at their shelter and are not tracked. Volunteer tracking needs consent and only works while the app is open and in front. It pauses when the volunteer switches to a navigation app, so the map shows the last known position and its age.

### F8. Delivery Confirmation

| Field | Detail |
|---|---|
| Problem solved | No proof that items arrived |
| User flow | Volunteer taps **Picked up**, travels, asks the caretaker for the 4-digit handoff code shown on the caretaker's screen, enters it |
| Inputs | Claim ID, handoff code |
| Outputs | Claim, bundle and request updated together |
| Technologies | Lambda, DynamoDB transaction |

### F9. Alerts and Expiry

| Field | Detail |
|---|---|
| Problem solved | Claimed bundles forgotten, urgent requests ignored |
| User flow | A claim not picked up within 2 hours is released. Urgent unclaimed requests are emailed to the coordinator. |
| Inputs | Scheduled events |
| Outputs | Released claims, in-app notifications, coordinator email |
| Technologies | EventBridge, Lambda, SNS |

### F10. On Your Way

| Field | Detail |
|---|---|
| Problem solved | Volunteering means a separate trip, so fewer people help |
| User flow | Volunteer enters "from" and "to" and a time, sees deliveries with their extra minutes, claims |
| Inputs | Origin, destination, departure time |
| Outputs | Up to 5 suggestions adding 10 minutes or less |
| Technologies | Lambda, Amazon Location route matrix |

```text
extra_minutes = t(from, pickup) + t(pickup, shelter) + t(shelter, to) - t(from, to)
```

Keep pairs with `extra_minutes <= 10`, ranked by `units * urgency / max(extra_minutes, 1)`. Two deliveries (4 stops) can be combined if the total detour stays within 10 minutes. Each is still a separate claim.

### F11. Tonight's Plan

| Field | Detail |
|---|---|
| Problem solved | First-come-first-served can miss the coldest shelters |
| User flow | Coordinator opens the plan and sees it beside a first-come-first-served result for the same data and number of trips |
| Inputs | Available bundles, open requests, forecast, travel times, number of trips |
| Outputs | Proposed deliveries, comparison, and a **gap list**: each unmet need with its reason (no stock, or not enough trips) |
| Technologies | Lambda, Amazon Location, Strands Agents and Bedrock for an optional plain-language summary |

The plan is a proposal. It reserves nothing until a volunteer claims an item. The baseline takes the oldest request first and gives it the oldest matching bundle. The comparison is a simulation on demo data and is labelled as one on screen.

### F12. Fairness Boost (if time remains)

A shelter with an open need and no delivery in the last 24 hours gets `urgency * 1.25`, so far-off shelters are not always last.

### Priority Order

| Priority | Features | If time runs short |
|---|---|---|
| P0 | F1, F2, F3, F4, F8 | Must ship |
| P1 | F5, F7, F10, F11, "Break it" test | The demo depends on these |
| P2 | F6, F9, F12, plan summary by AI | Cut F12, then F9, then the AI summary. Keep at least the simple F6. |
| Deferred | Voice requests, bundle photos, what-if controls | Not in this build |

---

## 4. Unique Selling Points

A list, a claim button and a map are what most teams will think of first. These go beyond the listed brief, though another team could still arrive at similar ideas.

| # | Feature | What the judge sees | Why it matters |
|---|---|---|---|
| U1 | **On your way** | A trip from Kothrud to Hadapsar turns into a delivery with "+7 min" | People help without making a separate trip |
| U2 | **Tonight's Plan** with comparison | Planned versus first-come-first-served, plus the gap list | Shows that the choice of who gets what changes the outcome |
| U3 | **Break it** | 500 competing claims, 1 winner, 0 double bookings | Proves the hard part on screen. The test runs in one Lambda with up to 100 threads, so say "500 attempts", not "500 users". |
| U4 | **Self-healing deliveries** | A need drops and the volunteer is redirected | The app follows the need until handoff |

The numbers in U1 are an illustration. Show the real values from the app.

### Future Readiness

| Next step | What already supports it |
|---|---|
| More cities | Every shelter and collection point gets a `city` field |
| More item types (medicine, food) | `item_type` is data, not code. Perishables would need expiry rules. |
| Several NGOs on one platform | Add `org_id` and a Cedar condition on it |
| Voice, WhatsApp or phone intake | A parser can turn text into a draft for the existing request API |
| Better allocation | The planner is one function, so min-cost flow can replace the greedy loop |

---

## 5. Repository Structure

```text
aashray/
├── README.md                     # Problem, setup, architecture, where AWS fits
├── LICENSE                       # Open-source licence for the public repo
├── .gitignore                    # Excludes .env, .aws-sam/, node_modules/
├── .env.example                  # Variable names only, never real values
├── amplify.yml                   # Amplify build steps for the frontend/ app root
├── template.yaml                 # SAM: all AWS resources and permissions
├── samconfig.toml                # Saved deploy settings (no secrets)
├── docker-compose.yml            # LocalStack for local development
├── Makefile                      # Shortcuts: test, build, deploy, seed
│
├── .github/workflows/
│   └── ci.yml                    # Lint, test, sam validate, sam build
│
├── backend/
│   ├── functions/
│   │   ├── stock/app.py          # Collection points and bundles
│   │   ├── shelters/app.py       # Shelter records
│   │   ├── requests/app.py       # Create, list, change needs
│   │   ├── claims/app.py         # Claim, pickup, deliver, release
│   │   ├── matches/app.py        # Ranked and on-the-way suggestions
│   │   ├── plan/app.py           # Tonight's Plan and comparison
│   │   ├── map/app.py            # Map data, volunteer positions
│   │   ├── agent/app.py          # Strands: plan summary
│   │   ├── reroute/app.py        # DynamoDB Streams consumer
│   │   ├── weather/app.py        # Scheduled forecast refresh
│   │   ├── sweeper/app.py        # Claim expiry and urgent alerts
│   │   ├── notifications/app.py  # In-app alert feed
│   │   ├── auth_trigger/app.py   # Adds new users to the volunteer group
│   │   └── demo/app.py           # "Break it" stress test and reset
│   │
│   ├── layers/common/
│   │   ├── requirements.txt      # pydantic, cedarpy
│   │   └── aashray/
│   │       ├── __init__.py           # Package marker
│   │       ├── db.py                 # Table access and transaction builders
│   │       ├── authz.py              # Cedar evaluation wrapper
│   │       ├── models.py             # Pydantic request and response schemas
│   │       ├── scoring.py            # Priority formula and planner
│   │       ├── routing.py            # Route matrix, detour, stop order
│   │       ├── notify.py             # In-app and SNS notifications
│   │       ├── errors.py             # Standard error responses
│   │
│   │       └── policies/
│   │           └── aashray.cedar # Authorization rules, shipped inside the layer
│   │
│   └── functions/agent/requirements.txt  # strands-agents
│
├── frontend/
│   ├── index.html                # App entry page
│   ├── package.json              # Dependencies and scripts
│   ├── vite.config.ts            # Build and PWA settings
│   ├── public/                   # Icons and web app manifest
│   └── src/
│       ├── main.tsx              # React bootstrap
│       ├── App.tsx               # Routes by role
│       ├── api/client.ts         # Fetch wrapper that attaches the token
│       ├── auth/                 # Cognito sign-up and sign-in
│       ├── pages/volunteer/      # Matches, my deliveries
│       ├── pages/shelter/        # Requests, incoming map, handoff code
│       ├── pages/map/            # MapLibre live map
│       ├── pages/coordinator/    # Stock, shelters, exceptions, Break it
│       ├── components/           # Shared UI pieces
│       └── hooks/                # Polling, location
│
├── tests/
│   ├── unit/                     # Scoring, policies, validation
│   ├── integration/              # Transactions against LocalStack
│   └── fixtures/plan.json        # Demo data for the plan comparison
│
├── scripts/
│   ├── seed.py                   # Loads fictional demo data
│   └── create_demo_users.sh      # One account per role
│
└── docs/
    ├── architecture.md           # Diagrams and design decisions
    ├── demo_script.md            # 3-minute video plan
    └── AI_TOOLS.md               # AI coding tools used
```

---

## 6. Technology Stack

### Frontend

| Technology | Purpose |
|---|---|
| React + TypeScript | User interface |
| Vite + `vite-plugin-pwa` | Build tool, installable web app |
| Tailwind CSS | Styling |
| MapLibre GL JS | Map rendering |

### Backend

| Technology | Purpose |
|---|---|
| Python 3.12 on AWS Lambda | Business logic |
| Amazon API Gateway (HTTP API) | REST endpoints |
| Pydantic | Input validation |
| boto3 | AWS SDK |
| Cedar (through `cedarpy`) | Authorization |

### Database and Storage

| Technology | Purpose |
|---|---|
| Amazon DynamoDB (on-demand) | All application data |
| DynamoDB Streams | Triggers rerouting on request changes |
| Amazon Location Service | Map tiles and road travel times |

### AI

| Technology | Purpose |
|---|---|
| Strands Agents SDK | Plain-language plan summary |
| Amazon Bedrock, `apac.amazon.nova-lite-v1:0` | Language model, called from Mumbai through the APAC inference profile |

### DevOps

| Technology | Purpose |
|---|---|
| AWS SAM CLI | Infrastructure as code, build, deploy |
| Docker | Local builds and LocalStack |
| LocalStack (Hobby plan) | Local AWS emulation |
| Amazon CloudWatch | Logs, metrics, alarms |

### Cloud and Deployment

| Technology | Purpose |
|---|---|
| AWS Amplify Hosting | Frontend hosting from GitHub |
| AWS CloudFormation (through SAM) | Resource provisioning |
| Amazon EventBridge | Scheduled jobs |
| Amazon SNS | Coordinator email alerts |

### Testing

| Technology | Purpose |
|---|---|
| pytest | Backend unit and integration tests |
| Vitest | Frontend unit tests |

### Authentication

| Technology | Purpose |
|---|---|
| Amazon Cognito user pool | Accounts, tokens, role groups |

### CI/CD

| Technology | Purpose |
|---|---|
| GitHub Actions | Checks on every push |
| Amplify auto-build | Frontend deploy on push to `main` |
| `sam deploy` (manual) | Backend deploy |

### Deliberately Not Used

EC2, Lightsail, ECS, RDS, SageMaker, OpenSearch, EKS Anywhere, Firecracker, Finch, Corretto and PartyRock have no necessary job here. Adding them would raise cost and weaken the design. S3 and Amazon Transcribe are not needed now that photos and voice are deferred.

### New Technologies Explained

#### AWS SAM CLI
A command-line tool that reads `template.yaml` and creates the described AWS resources. `sam build` packages the code, `sam deploy` creates or updates the stack. You deploy **with** it, not **on** it.

#### DynamoDB Transactions
`TransactWriteItems` applies several writes as one unit: all succeed or none do. Each write can carry a condition such as "only if status is `AVAILABLE`". This is what prevents double claims.

#### DynamoDB Streams
An ordered feed of item changes. A Lambda subscribes to it, so lowering a shelter's need automatically starts rerouting. Delivery can repeat, so the handler must be safe to run twice.

#### Cedar
A language for authorization rules, written separately from application code. Each check asks: may this principal take this action on this resource? Everything is denied unless a `permit` rule matches, and a `forbid` rule always wins.

#### Strands Agents
An open-source SDK for building AI agents in Python. Aashray uses it to send text to a model and receive output that matches a Pydantic schema.

#### Amazon Bedrock
A managed service for calling foundation models through an API. There are no model servers to run. **Test one call early**, since some new accounts have reported being blocked.

#### LocalStack
Runs AWS-like services in Docker on your laptop. Since March 2026 it needs a free account and an auth token (`LOCALSTACK_AUTH_TOKEN`), and the free Hobby plan is for non-commercial use. Never commit the token. Check that the services you need are included in your plan.

#### Amazon Location Service
AWS's map and routing service. The browser draws tiles with MapLibre using a restricted API key. Lambda calls `CalculateRouteMatrix` with its IAM role and gets travel time and distance for every origin and destination pair. Billing counts origins × destinations.

#### Progressive Web App (PWA)
A website that can be added to a phone's home screen and behaves much like an app, without an app store.

---

## 7. Database Design

DynamoDB is schemaless and **does not enforce foreign keys**. "FK" below means a logical reference that the application validates. Types: `S` string, `N` number, `BOOL` boolean, `M` map. Timestamps are ISO 8601 UTC strings. All tables use on-demand capacity.

### Entity Relationships

```mermaid
erDiagram
    USERS ||--o{ CLAIMS : makes
    SHELTERS ||--o{ REQUESTS : raises
    SHELTERS ||--o{ USERS : employs
    COLLECTION_POINTS ||--o{ BUNDLES : holds
    COLLECTION_POINTS ||--o{ INVENTORY : counts
    INVENTORY ||--o{ STOCK_EVENTS : logs
    CLAIMS ||--o| VOLUNTEER_LOCATIONS : tracks
    BUNDLES ||--o{ CLAIMS : "has history of"
    REQUESTS ||--o{ CLAIMS : "is served by"
    USERS ||--o{ NOTIFICATIONS : receives
```

### 7.1 `Users`

| Column | Type | Constraints |
|---|---|---|
| `user_id` | S | **PK**, Cognito `sub` |
| `name` | S | Required, 2 to 60 characters |
| `role` | S | `VOLUNTEER`, `SHELTER`, `COORDINATOR` |
| `shelter_id` | S | FK to `Shelters`, required for `SHELTER` |
| `created_at` | S | Required |

Relationships: one user has many claims and notifications. Indexes: none.

### 7.2 `Shelters`

| Column | Type | Constraints |
|---|---|---|
| `shelter_id` | S | **PK** |
| `name`, `address`, `city` | S | Required |
| `lat`, `lng` | N | Required, valid ranges |
| `tonight_min_c` | N | Set by the weather job |
| `forecast_updated_at` | S | Set by the weather job |
| `last_delivered_at` | S | Set on delivery, used by the fairness boost |
| `active` | BOOL | Default `true` |

Relationships: one shelter has many requests and caretakers. Indexes: none (small table, scanned).

### 7.3 `CollectionPoints`

| Column | Type | Constraints |
|---|---|---|
| `point_id` | S | **PK** |
| `name`, `address`, `city` | S | Required |
| `lat`, `lng` | N | Required |
| `active` | BOOL | Default `true` |

Relationships: one point has many bundles. Indexes: none.

### 7.4 `Bundles`

| Column | Type | Constraints |
|---|---|---|
| `bundle_id` | S | **PK** |
| `point_id` | S | FK to `CollectionPoints` |
| `item_type` | S | `BLANKET`, `JACKET_ADULT`, `JACKET_CHILD`, `SWEATER` |
| `quantity` | N | Integer 1 to 20 |
| `status` | S | `AVAILABLE`, `CLAIMED`, `PICKED_UP`, `DELIVERED` |
| `active_claim_id` | S | FK to `Claims`, absent when `AVAILABLE` |
| `is_demo` | BOOL | Default `false` |
| `version` | N | Increases on every write |
| `created_at` | S | Required |

Indexes: GSI `status-point-index` (PK `status`, SK `point_id`).

### 7.5 `Requests`

| Column | Type | Constraints |
|---|---|---|
| `request_id` | S | **PK** |
| `shelter_id` | S | FK to `Shelters` |
| `item_type` | S | Same values as bundles |
| `quantity_needed` | N | Integer 0 to 500 |
| `quantity_committed` | N | Sum of active claims, 0 or more |
| `quantity_delivered` | N | 0 or more |
| `quantity_remaining` | N | `needed - committed - delivered` |
| `status` | S | `OPEN`, `FULFILLED`, `CANCELLED` |
| `note` | S | Optional, up to 200 characters |
| `version` | N | Increases on every write |
| `created_at` | S | Required |

Indexes:
- GSI `status-created-index` (PK `status`, SK `created_at`)
- GSI `shelter-created-index` (PK `shelter_id`, SK `created_at`)

`quantity_remaining` is stored because condition expressions cannot calculate it. It may go negative only when a shelter lowers its need, which triggers rerouting.

### 7.6 `Claims`

| Column | Type | Constraints |
|---|---|---|
| `claim_id` | S | **PK**, UUIDv5 of volunteer ID and idempotency key |
| `bundle_id` | S | FK to `Bundles` |
| `request_id` | S | FK to `Requests` |
| `volunteer_id` | S | FK to `Users` |
| `quantity` | N | Copied from the bundle |
| `status` | S | `CLAIMED`, `PICKED_UP`, `DELIVERED`, `RELEASED`, `NEEDS_ATTENTION` |
| `handoff_code` | S | 4 digits, never returned to the volunteer |
| `failed_code_attempts` | N | Maximum 5 |
| `reroute_reason` | S | Optional |
| `expires_at` | S | Claim time plus 2 hours |
| `version` | N | Increases on every write |
| `created_at` | S | Required |

Indexes:
- GSI `volunteer-created-index` (PK `volunteer_id`, SK `created_at`)
- GSI `request-status-index` (PK `request_id`, SK `status`)
- GSI `status-expiry-index` (PK `status`, SK `expires_at`)

### 7.7 `Notifications`

| Column | Type | Constraints |
|---|---|---|
| `user_id` | S | **PK**, FK to `Users` |
| `sort_key` | S | **SK**, `created_at#uuid` |
| `type` | S | `REROUTE`, `RELEASED`, `HANDED_OFF`, `URGENT` |
| `message` | S | Required |
| `claim_id` | S | Optional FK |
| `read` | BOOL | Default `false` |
| `ttl` | N | Epoch seconds, auto-deleted after 7 days |

GSIs are eventually consistent. Use them to find candidates, and rely on conditions on the base tables for correctness.

### 7.8 `Inventory`

| Column | Type | Constraints |
|---|---|---|
| `point_id` | S | **PK** |
| `item_type` | S | **SK** |
| `available`, `reserved`, `in_transit`, `delivered` | N | Units, 0 or more |

### 7.9 `StockEvents`

| Column | Type | Constraints |
|---|---|---|
| `station` | S | **PK**, `point_id#item_type` |
| `sort_key` | S | **SK**, `timestamp#claim_id or bundle_id` |
| `type` | S | `RECEIVED`, `CLAIMED`, `PICKED_UP`, `DELIVERED`, `RELEASED`, `RETURNED` |
| `quantity` | N | Units moved |
| `claim_id`, `actor` | S | Who and what caused it |

### 7.10 `VolunteerLocations`

| Column | Type | Constraints |
|---|---|---|
| `claim_id` | S | **PK** |
| `volunteer_id` | S | FK to `Users` |
| `lat`, `lng` | N | Last position only, no history |
| `updated_at` | S | Required |
| `ttl` | N | Epoch seconds, 10 minutes after the update |

DynamoDB TTL deletion can lag, so reads also ignore positions older than 10 minutes and claims that have ended.

### 7.11 `RouteCache`

Holds collection point to shelter travel times (`pair_id` PK, `minutes`, `distance_km`, `ttl` of a few hours). Check the Amazon Location service terms on caching before keeping results longer.

### 7.12 Core Transactions

| Operation | Writes applied atomically | Conditions |
|---|---|---|
| Receive | Create bundle; inventory available `+q`; event | Bundle ID unused |
| Claim | Bundle to `CLAIMED`; create Claim; Request committed `+q`, remaining `-q`; available `-q`, reserved `+q`; event | Bundle `AVAILABLE`; claim ID unused; request `OPEN` and remaining `>= q` |
| Pickup | Claim and bundle to `PICKED_UP`; reserved `-q`, in transit `+q`; event | Claim `CLAIMED`, owned by caller |
| Deliver | Claim and bundle to `DELIVERED`; committed `-q`, delivered `+q`; in transit `-q`, station delivered `+q`; event | Claim `PICKED_UP`; code matches |
| Release before pickup | Claim `RELEASED`; bundle `AVAILABLE`; committed `-q`, remaining `+q`; reserved `-q`, available `+q`; event | Claim `CLAIMED` |
| Return after pickup | Claim `RELEASED`; bundle `AVAILABLE`; committed `-q`, remaining `+q`; in transit `-q`, available `+q`; event | Claim `NEEDS_ATTENTION`, coordinator |
| Flag | Claim to `NEEDS_ATTENTION` | Claim `PICKED_UP`, owned by caller |
| Reroute | Claim gets new request; old request committed `-q`, remaining `+q`; new request committed `+q`, remaining `-q` | Claim version unchanged; new request remaining `>= q` |

Every write also increments `version`.

---

## 8. API Design

**Base URL:** `https://{api-id}.execute-api.ap-south-1.amazonaws.com`

**Authentication:** `Authorization: Bearer <Cognito access token>` on every endpoint.

**Error format:**

```json
{ "error": { "code": "BUNDLE_TAKEN", "message": "Someone just claimed this bundle." } }
```

**Common errors:** `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `429 THROTTLED`, `500 INTERNAL`.

### Endpoint Summary

| # | Method | Endpoint | Allowed role |
|---|---|---|---|
| 1 | GET | `/me` | Any |
| 2 | PATCH | `/users/{id}/role` | Coordinator |
| 3 | GET, POST | `/shelters` | GET any, POST coordinator |
| 4 | GET, POST | `/collection-points` | GET any, POST coordinator |
| 5 | GET, POST | `/bundles` | GET any, POST coordinator |
| 6 | GET | `/inventory` | Coordinator |
| 7 | GET, POST | `/requests` | Shelter, coordinator (GET any) |
| 8 | PATCH | `/requests/{id}` | Owning shelter, coordinator |
| 9 | GET | `/map` | Any signed-in |
| 10 | GET | `/matches` | Volunteer |
| 11 | POST | `/claims` | Volunteer |
| 12 | GET | `/claims` | Role-filtered |
| 13 | POST | `/claims/{id}/pickup` | Owning volunteer |
| 14 | POST | `/claims/{id}/deliver` | Owning volunteer |
| 15 | POST | `/claims/{id}/release` | Owning volunteer, coordinator |
| 16 | GET | `/notifications` | Own only |
| 17 | POST | `/demo/stress` | Coordinator |
| 18 | POST | `/matches/on-the-way` | Volunteer |
| 19 | GET | `/plan?trips=` | Coordinator |
| 20 | POST | `/plan/summary` | Coordinator |
| 21 | POST | `/claims/{id}/location` | Owning volunteer |

### 8.1 Account and Master Data

| Endpoint | Request | Response | Validation | Specific errors |
|---|---|---|---|---|
| `GET /me` | None | `200 {user_id,name,role,shelter_id}` | Valid token | None |
| `PATCH /users/{id}/role` | `{role, shelter_id?}` | `200` user | Shelter role needs an existing shelter | `404` |
| `GET /shelters` | None | `200 {items:[...]}` | None | None |
| `POST /shelters` | `{name,address,city,lat,lng}` | `201` shelter | Required fields, coordinate ranges | `400` |
| `GET /collection-points` | None | `200 {items:[...]}` | None | None |
| `POST /collection-points` | `{name,address,city,lat,lng}` | `201` point | As above | `400` |
| `GET /bundles?status=` | Query | `200 {items:[...]}` | Known status | `400` |
| `POST /bundles` | `{point_id,item_type,quantity}` | `201` bundle | Point exists, quantity 1 to 20 | `404` |
| `GET /inventory?point_id=` | Query | `200` counts and recent events | Point exists | `404` |

### 8.2 Requests

**`GET /requests?status=OPEN`** returns `200 {items:[...]}`. Shelter users see only their own. Coordinators and volunteers see all open requests. The handoff code is never included.

**`POST /requests`**

```json
{ "shelter_id": "sh_01", "item_type": "BLANKET", "quantity_needed": 20, "note": "New arrivals" }
```
- Response: `201` with the request, `quantity_remaining: 20`, `status: "OPEN"`.
- Validation: quantity 1 to 500; caretaker may use only their own shelter.
- Errors: `403`, `404`.

**`PATCH /requests/{id}`**

```json
{ "quantity_needed": 5, "version": 3 }
```
- Response: `200` updated request, `{ "reroute_triggered": true }` when committed exceeds the new need.
- Validation: 0 to 500 (0 means no more needed).
- Errors: `409 VERSION_CONFLICT` (reload and retry), `403`.



### 8.3 Matching and Claims

**`GET /matches?lat=18.52&lng=73.85`**

```json
{ "items": [ { "bundle_id":"b_12", "request_id":"r_07", "score":0.78, "distance_km":4.2,
  "trip_minutes":18, "tonight_min_c":9, "reason":"9°C tonight, 20 blankets short, 18 min" } ] }
```
- Validation: coordinates in range. Returns up to 20 items.

**`POST /claims`** with header `Idempotency-Key: <uuid>`

```json
{ "bundle_id": "b_12", "request_id": "r_07" }
```
- Response: `201` claim. Repeating the same key returns `200` with the original claim.
- Validation: item types match; bundle quantity fits the remaining need.
- Errors: `409 BUNDLE_TAKEN`, `409 NEED_ALREADY_MET`, `422 ITEM_MISMATCH`, `422 KEY_REUSED` (same key, different body).

**`GET /claims`** returns `200 {items:[...]}`. Volunteers see their own. Caretakers see incoming claims **with** the handoff code. Coordinators see all.

**`POST /claims/{id}/pickup`**: no body; `200` claim; errors `403`, `409 INVALID_STATE`.

**`POST /claims/{id}/deliver`**: body `{ "handoff_code": "4821" }`; `200` claim; code must be 4 digits; errors `422 WRONG_CODE`, `423 CODE_LOCKED` after 5 attempts, `409 INVALID_STATE`.

**`POST /claims/{id}/release`**: body `{ "reason": "Vehicle problem" }`; `200` claim; reason up to 200 characters; on a picked-up claim, the volunteer's call moves it to `NEEDS_ATTENTION`. A coordinator can release a `NEEDS_ATTENTION` claim once the bundle is back. Error `409 INVALID_STATE` otherwise.

### 8.4 Map, Routing and Plan

**`GET /map`** returns `{points:[...], shelters:[...], volunteers:[...]}`. The `volunteers` list is filtered by role: coordinator sees all active, a caretaker sees only those heading to their shelter, volunteers see none.

**`POST /claims/{id}/location`**: body `{ "lat": 18.51, "lng": 73.85 }`; `204`; only while the claim is `CLAIMED` or `PICKED_UP`, at most one update every 15 seconds.

**`POST /matches/on-the-way`**: body `{ "from": {lat,lng}, "to": {lat,lng}, "depart_at": "..." }`; returns up to 5 items with `extra_minutes` and ordered `stops`. An empty list is a valid answer.

**`GET /plan?trips=6`** returns `{ "plan": [...], "baseline": [...], "gaps": [...] }`. `trips` 1 to 20.

**`POST /plan/summary`** returns a short explanation of the computed plan. Errors: `503 AI_UNAVAILABLE` (the screen keeps its template reasons).

Route failures: fall back to an estimate from straight-line distance and mark results `"estimated": true`.

### 8.5 Notifications and Demo

**`GET /notifications?since=<timestamp>`** returns `200 {items:[...]}` for the caller only. The app polls every 5 seconds. Error: `400` for a bad timestamp.

**`POST /demo/stress`**

```json
{ "attempts": 500 }
```
```json
{ "attempts":500, "winners":1, "rejected":499, "errors":0, "duration_ms":3200 }
```
The numbers above are illustrative. The endpoint creates its own demo bundle and request, retries transaction conflicts with random backoff, and then verifies the stored data. Validation: `attempts` 2 to 500. Errors: `403`, `429 DEMO_RUNNING`.

---

## 9. Data Sources and Data Flow

### Data Sources

| Data | Source | Storage |
|---|---|---|
| Shelters and collection points | Entered by coordinator; fictional seed data for the demo | DynamoDB |
| Stock | Coordinator entry | `Bundles` |
| Needs | Caretaker form | `Requests` |
| Road times | Amazon Location route matrix | `RouteCache` (short TTL) |
| Weather | Open-Meteo forecast, every 3 hours | `Shelters.tonight_min_c` |
| Volunteer location for matching | Browser geolocation, per request | Not stored |
| Volunteer location on active delivery | Browser geolocation, with consent | Last position only, 10-minute expiry |

No training dataset is needed. `tests/fixtures/plan.json` holds the fictional data used for planner tests and the comparison.

### End-to-End Flow

```mermaid
flowchart LR
    C[Caretaker] -->|form| P[PWA]
    P -->|map tiles| M[Amazon Location]
    L -->|route matrix| M
    V[Volunteer] --> P
    K[Coordinator] --> P
    P -->|JWT| G[API Gateway]
    G --> L[Lambda + Cedar]
    L --> D[(DynamoDB)]
    L --> A[Strands agent] --> B[Bedrock Nova Lite]
    D -->|Streams| R[Reroute Lambda]
    R --> D
    R --> N[SNS + Notifications]
    E[EventBridge schedule] --> W[Weather and sweeper Lambdas]
    W --> O[Open-Meteo]
    W --> D
    P -->|poll| G
```

### Claim Flow

```mermaid
sequenceDiagram
    participant A as Volunteer A
    participant B as Volunteer B
    participant API as Claims Lambda
    participant DB as DynamoDB
    A->>API: POST /claims (b_12)
    B->>API: POST /claims (b_12)
    API->>DB: Transaction for A (bundle AVAILABLE?)
    API->>DB: Transaction for B (bundle AVAILABLE?)
    DB-->>API: A succeeds
    DB-->>API: B cancelled (conflict or condition failed)
    API-->>A: 201 Claim
    API-->>B: 409 BUNDLE_TAKEN
```

A transaction cancelled only because of a conflict is retried. The answer `BUNDLE_TAKEN` is returned when the condition itself fails.

### Reroute Flow

```mermaid
flowchart TD
    A[Shelter lowers need] --> B[Request remaining becomes negative]
    B --> C[Stream invokes reroute Lambda]
    C --> D{Claim picked up?}
    D -->|No| E[Release claim, free the bundle]
    D -->|Yes| F{Another open request fits?}
    F -->|Yes| G[Move claim in one transaction]
    F -->|No| H[Mark NEEDS_ATTENTION, email coordinator]
    E --> I[Notify volunteer]
    G --> I
```

### How the Frontend Receives Data
REST responses for actions, polling every 5 seconds for claims and notifications, and every 15 seconds for the map. Route-based suggestions load on request, not on a timer, to limit routing calls. Polling is simpler than WebSockets and sufficient at this scale.

---

## 10. External Integrations

| Type | Service | Use | Notes |
|---|---|---|---|
| Weather API | Open-Meteo | Tonight's low per shelter | No API key; free use is for non-commercial projects. Keep the last value if a call fails. |
| AI API | Amazon Bedrock | Plan summary | Called with an IAM role |
| Maps and routing | Amazon Location Service | Tiles, travel times | API key restricted to the app's domain for tiles; IAM for routing |
| Navigation | Google Maps directions link | Turn-by-turn | Opens a URL, no key or SDK |
| Authentication | Amazon Cognito | Sign-in | Email and password |
| Notifications | Amazon SNS | Coordinator email | Each recipient must confirm the subscription |

There is no payment gateway, webhook or government API. SMS is left out because of cost and Indian DLT registration requirements.

---

## 11. Deployment Architecture

```mermaid
flowchart TB
    GH[GitHub public repo]
    GH -->|push to main| AMP[Amplify Hosting]
    GH -->|push| CI[GitHub Actions checks]
    DEV[Developer laptop] -->|sam deploy| CFN[CloudFormation stack: aashray]
    subgraph MUM[AWS ap-south-1]
        AMP
        CFN --> APIGW[API Gateway]
        CFN --> FN[Lambda functions]
        CFN --> DDB[DynamoDB tables]
        CFN --> COG[Cognito]
        AMP -.tiles.-> LOC[Amazon Location]
        FN -.routes.-> LOC
        CFN --> EVT[EventBridge and SNS]
    end
```

The APAC inference profile may run model calls in other Asia Pacific Regions.

### Environments

| Environment | Purpose |
|---|---|
| Local | `sam local start-api` with LocalStack |
| Demo | The single deployed stack used for the video and judging |

### Deployment Steps

1. Install AWS CLI, SAM CLI and Docker.
2. Run `aws configure` with a non-root identity and region `ap-south-1`.
3. Run `sam build --use-container`.
4. Run `sam deploy --guided` once, then `sam build --use-container && sam deploy`.
5. In Amplify, connect the GitHub repo with app root `frontend`.
6. Set `VITE_API_URL`, `VITE_USER_POOL_ID`, `VITE_USER_POOL_CLIENT_ID` and `VITE_MAP_API_KEY`.
7. Allow the Amplify URL in the API's CORS settings.
8. Run `scripts/seed.py` and `scripts/create_demo_users.sh`.

### Function Settings

| Function | Memory | Timeout |
|---|---|---|
| CRUD and claims | 256 MB | 10 s |
| Agent | 1024 MB | 29 s |
| Matches and plan | 512 MB | 15 s |
| Demo stress | 1024 MB | 29 s |
| Reroute, weather, sweeper | 256 MB | 60 s |

### Cost
Estimated total for the hackathon is **about $1 to $5**, mostly Bedrock, routing and hosting. This is an estimate, not a quote. A route matrix is billed per origin × destination pair (the Core car rate was listed at $0.50 per 1,000 when checked on 17 Dec 2026), so cache point-to-shelter times and pre-filter by distance. Stay on the Free plan, set a $10 AWS Budgets alert, and do not create NAT Gateways or always-on servers.

---

## 12. AI Module

| Task | AI used? | Reason |
|---|---|---|
| Summarise Tonight's Plan in plain language | Yes, optional, with template fallback | Readability |
| Choose a destination, route, rank, authorize, count stock | **No** | Must be predictable and testable |

```mermaid
flowchart LR
    P[Planner output: numbers and reasons] --> S[Strands agent] --> N[Nova Lite] --> T[Short summary]
    S -.error.-> F[Template sentences]
```

**Guardrails:** the agent has no write tools, receives only computed plan data (no personal data), and is told to use only the numbers given. The model ID is an environment variable. Check the summary against the plan before showing it in the video.

Voice requests in Hindi or Marathi are deferred. They can be added later without changing the request API.

---

## 13. Security Architecture

| Layer | Control |
|---|---|
| Identity | Cognito; new accounts default to volunteer |
| API | JWT authorizer, throttling, CORS limited to the Amplify URL |
| Authorization | Cedar check in every handler |
| Compute | A separate least-privilege IAM role per function |
| Data | Encryption at rest (DynamoDB, S3) and HTTPS in transit |
| Maps | API key limited to map actions and the Amplify domain |
| Secrets | No keys in code; `.env` ignored before the first commit |
| Input | Pydantic validation; React output escaping |
| Demo endpoint | Coordinator only, one run at a time, demo records only |

### Cedar Policy Examples

```cedar
permit (
  principal in Aashray::Role::"volunteer",
  action == Aashray::Action::"claimBundle",
  resource
);

permit (
  principal in Aashray::Role::"volunteer",
  action in [Aashray::Action::"pickupClaim", Aashray::Action::"deliverClaim"],
  resource
) when { resource.volunteer == principal };

permit (
  principal in Aashray::Role::"shelter",
  action == Aashray::Action::"updateRequest",
  resource
) when { resource.shelter_id == principal.shelter_id };
```

### Privacy

- Do not collect any data about the people staying in shelters.
- Volunteer position is shared only with consent, only during an active delivery, and only with the coordinator and receiving caretaker. No movement history is kept.
- On-your-way origins and destinations are used for the query and not stored.
- Shelter locations are shown only to signed-in users. Sign-up is open, so approve real volunteers before using real addresses.
- Use fictional names and addresses in the public demo. Get a shelter's permission before showing it in the video.

---

## 14. Scalability Strategy

| Area | Now | When it grows |
|---|---|---|
| Compute | Lambda scales per request | Request higher concurrency quota |
| Database | On-demand DynamoDB | Partition status indexes by `city#status` to avoid hot keys |
| Matching | Compare all open requests and bundles in memory | Filter by city, then by geohash |
| Allocation | Greedy | Min-cost flow |
| Routing calls | Cache point-to-shelter times | Scheduled matrix refresh per city |
| Updates | 5-second polling | WebSocket API or AWS AppSync events |
| Stream processing | One consumer | Add retries with a dead-letter queue |
| AI | On-demand calls | Cache summaries, add rate limits per user |

**Known limits:** new AWS accounts may have low Lambda concurrency, so test load with 50 before 500. All claims on one bundle contend on one item, which is intended: only one can win.

### Monitoring
CloudWatch structured logs with a request ID, and alarms on Lambda errors and stream processing age.

---

## 15. Testing and Demo

### Critical Tests

| Test | Pass condition |
|---|---|
| 500 claims on one bundle | Exactly 1 claim stored |
| Two bundles racing for the last units of a need | Committed never exceeds need |
| Same idempotency key twice | One claim |
| Need lowered during delivery | Claim moved or flagged once, even if the stream event repeats |
| Volunteer acts on another's claim | `403` |
| Bedrock unavailable | Plan still shows with template reasons |
| Claim, pickup, deliver, release | Four station counts always add up to units received |
| Planner run | No bundle used twice, no need exceeded |
| On-your-way result | Every suggestion adds 10 minutes or less, pickup before drop |
| Route service fails | Estimated times are used and labelled |
| Caretaker opens map | Sees only volunteers heading to their shelter |

Run final concurrency tests against the deployed AWS stack, not only the emulator.

### Video Script (keep under 3:00)

| Time | Scene |
|---|---|
| 0:00 to 0:15 | One shelter, one cold night, blankets sitting elsewhere |
| 0:15 to 0:35 | Live map: stock, red and green shelters, volunteers |
| 0:35 to 1:10 | On your way: enter a trip, claim the suggestion on a real phone |
| 1:10 to 1:30 | Pickup and handoff code; station counts change |
| 1:30 to 1:55 | Tonight's Plan beside first-come-first-served, then the gap list |
| 1:55 to 2:20 | Two phones claim at once, then "Break it" |
| 2:20 to 2:40 | A need drops and the volunteer is redirected |
| 2:40 to 2:55 | Architecture with CloudWatch logs, closing line |

If volunteer movement on screen is simulated for the video, label it as simulated.

### Definition of Done

- [ ] A request can go from creation to confirmed delivery on two phones.
- [ ] "Break it" shows one winner on the deployed stack.
- [ ] The map, On your way and the Plan comparison work on the deployed stack.
- [ ] Rerouting works on camera.
- [ ] A fresh clone can be set up by following the README.
- [ ] No secrets in the repository history.
- [ ] Video link opens in a signed-out browser.

---

## 16. AWS Service Map

### Services Used

| Service | Job in Aashray | SAM resource or setup | Features | Proof in video |
|---|---|---|---|---|
| Amplify Hosting | Serves the PWA, rebuilds on push | Amplify console, `amplify.yml` | All screens | App URL on phone |
| API Gateway | HTTP API, JWT check, CORS, throttling | `AWS::Serverless::HttpApi` | All actions | Architecture |
| Lambda | All backend logic | `AWS::Serverless::Function` | All | CloudWatch logs |
| DynamoDB | Data and atomic claims | `AWS::DynamoDB::Table` | F2 to F6, F8 | "Break it" |
| DynamoDB Streams | Starts rerouting | `StreamSpecification` and function event | F6 | Reroute scene |
| Location Service | Map and road times | API key, IAM permission | F5, F7, F10, F11 | Map and On your way |
| Cognito | Sign-in and groups | `AWS::Cognito::UserPool` and client | F1 | Login |
| EventBridge | Weather, expiry and alert schedules | `ScheduleV2` function events | F5, F9 | Architecture |
| SNS | Coordinator email | `AWS::SNS::Topic` | F6, F9 | Email on screen |
| Bedrock | Language model | IAM permission on the agent function | F11 summary | Plan screen |
| CloudWatch | Logs and alarms | Automatic logs, `AWS::CloudWatch::Alarm` | Operations | Live logs |

### AWS Open-Source Tools Used

| Tool | Job | Where it lives | Proof in video |
|---|---|---|---|
| SAM CLI | Build and deploy | `template.yaml` | `sam deploy` output |
| Strands Agents | Plan summary | `functions/agent` | Plan screen |
| Cedar | Authorization | `backend/layers/common/aashray/policies/` | A blocked action |
| LocalStack | Local integration tests (a third-party tool on the event's list) | `docker-compose.yml` | Test run |

### Listed Services Not Used

| Service | Reason |
|---|---|
| EC2, Lightsail, ECS and Fargate, EKS Anywhere | Lambda covers all compute |
| RDS | DynamoDB conditional transactions cover the data needs |
| SageMaker AI | No model is trained |
| S3 | No files to store after photos were deferred |
| OpenSearch | No full-text search is needed |
| Firecracker, Corretto | No custom virtual machines and no Java |
| Finch | Docker is used; Finch is a possible substitute for local builds |
| PartyRock | No role in the deployed product |

---

## 17. Core Workflows

| # | Workflow | Trigger | Steps and services | Result | If it fails |
|---|---|---|---|---|---|
| W1 | Onboarding | Sign-up | Cognito, trigger Lambda adds volunteer group, coordinator upgrades caretakers | Role-specific screens | Resend confirmation code |
| W2 | Stock intake | Coordinator adds bundle | API Gateway, Cedar, stock Lambda, DynamoDB transaction | Bundle `AVAILABLE`, counts updated | Show error, nothing saved |
| W3 | Need by form | Caretaker submits | API Gateway, Cedar, requests Lambda, DynamoDB | Request `OPEN` | Show field errors |
| W4 | Live map | Map opened | Map Lambda, DynamoDB, Amazon Location tiles | Current markers | Show the list view |
| W5 | Weather refresh | Every 3 hours | EventBridge, weather Lambda, Open-Meteo, DynamoDB | Updated `tonight_min_c` | Keep last value |
| W6 | Matching | Volunteer opens list | Matches Lambda reads DynamoDB, route matrix, scores | Ranked pairs with reasons | Estimated times |
| W7 | Claim | Claim tap | Cedar, claims Lambda, DynamoDB transaction | Claim `CLAIMED` | `409`, show next match |
| W8 | Delivery | Pickup, then code entry | Two transactions; request becomes `FULFILLED` when delivered reaches needed | `DELIVERED` | Code locks after 5 tries |
| W9 | Reroute | Need lowered | Streams, reroute Lambda, transaction, SNS if stuck | Released, moved or `NEEDS_ATTENTION` | Retry, then dead-letter queue |
| W10 | Release and expiry | Volunteer cancels, or 2 hours pass | Release transaction; EventBridge and sweeper for expiry | Bundle `AVAILABLE` | Next run retries |
| W11 | Urgent alert | Every 30 minutes | Sweeper finds requests over 1 hour old, unclaimed, at 12°C or colder; SNS | Coordinator email | Still visible in app |
| W12 | Break it | Coordinator tap | Demo Lambda runs competing transactions on a demo bundle | 1 winner shown | Report errors and reset |
| W13 | Release to production | Push to `main` | GitHub Actions checks, Amplify builds frontend, manual `sam deploy` for backend | Updated app | Fix and redeploy |
| W14 | On your way | Volunteer enters a trip | Matches Lambda, route matrix, detour filter | Suggestions with extra minutes | Say none fit; show ranked list |
| W15 | Tonight's Plan | Coordinator opens plan | Plan Lambda, route matrix, greedy and baseline, optional Strands summary | Plan, comparison, gaps | Template reasons |
