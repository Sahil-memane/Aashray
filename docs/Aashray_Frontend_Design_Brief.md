# Aashray · Frontend screen and interaction brief

Design a mobile-first winter relief coordination app for three people working on the same delivery: a coordinator receiving donated clothing, a caretaker reporting what a shelter needs tonight, and a volunteer taking a bundle on a trip. The most important screen is the volunteer’s active delivery. At a glance, it must answer “What am I carrying?”, “Where do I go now?” and “What do I do when I arrive?”

## Scope and page count

**Design 19 product page templates**: 3 authentication, 3 role homes, 4 shared operational pages, 3 delivery/discovery pages, 2 shelter-request pages and 4 coordinator tools. The existing public health check is a separate technical page, making **20 routes to account for**. Create/edit modes, filters, confirmation sheets, mobile menu, and delivery lifecycle states reuse these templates. The numbers below are design references only.

This is a target design for the full hackathon roadmap. Generate the core flow first: 01–10, 13–16, 18–19. Add richer inventory to 05/16 at P8, map 11 at P9, plan 17 at P10 and trip search 12 at P11. Optional features have explicit gates below. Route names are proposed logical paths and can use hash routing in the current app. The deployment health screen remains reachable at the actual path `/health`.

## Navigation contract

After sign-in, load `/me`. The stored role selects the home and menu. A direct link to another role’s tool resolves to an access message with **Go to my home**. A signed-out deep link resumes after sign-in only if the returned role can access it. Keep the selected role fixed throughout the session. Account menu shows name, role, **Copy my user ID** for coordinator provisioning and **Sign out**.

| Role | Mobile bottom bar, in order | More menu | Desktop navigation |
|---|---|---|---|
| Volunteer | Find deliveries · My deliveries · Map · More | On your way, Tonight’s plan, Alerts, Account | Same destinations in a left rail, account at foot |
| Shelter caretaker | My shelter · Requests · Incoming · More | Map, Alerts, Account | My shelter, Requests, Incoming, Map, Alerts |
| Coordinator | Overview · Stock · Requests · More | Deliveries, Places & access, Map, Tonight’s plan, Break it, Alerts, Account | Overview, Stock, Requests, Deliveries, Map, Tonight’s plan, Places & access, Break it, Alerts |

Header bell opens 10 for all roles, with the caller’s unread count. Hide destinations whose feature has not shipped. In the core volunteer bar, Alerts can occupy the Map slot until P9. Desktop rail items and mobile More use the same routes. More is a dismissible sheet with focus return. Detail views show a back link named for their source, keep the bottom bar, and preserve filters and scroll position on return. A linked map marker or alert opens the underlying record. A stale link offers **Refresh list**.

## Shared visual system

Use a quiet light theme suitable for reading outside on a phone. Give urgency to a specific shelter or delivery rather than painting the whole interface red. Use the wordmark **Aashray** in the navigation header; concentrate visual detail in locations, quantities and route diagrams. Use fictional place names and schematic routes in design files. The map implementation uses the actual map service.

| Token | Value | Application |
|---|---|---|
| Canvas / surface | `#F5F6F1` / `#FFFFFF` | Page background / forms, sheets and list panels |
| Ink / supporting text | `#172723` / `#455D55` | Headings and quantities / labels and timestamps |
| Primary / pressed | `#155443` / `#0D3D31` | Primary button with white text, selected navigation |
| Selected surface | `#E4F1E9` | Active filter or navigation item with dark green text |
| Dividers / control outline | `#D6DED7` / `#73847B` | Separate rows / identify interactive fields |
| Attention | `#784600` on `#FFF1D4` | Clock icon and “Awaiting pickup” or “Destination changed” |
| Urgent / destructive | `#922D23` on `#FCE9E5` | Triangle and “Needs attention”, destructive confirmations |
| In transit / focus | `#204D80` on `#E8F0FA` / `#2369AA` | Route arrow and “In transit” / 3 px focus ring |
| Success | `#20553F` on `#E2F3E8` | Check and “Delivered”. Keep available and delivered labels distinct |

**Type and layout.** Use system sans or Inter with a system fallback. Mobile title 28/34 px, desktop title 36/42, section 20/26, body and inputs 16/24, metadata 14/20. Use tabular figures for units, temperatures and minutes. Use a 4 px spacing base, 16 px mobile gutters, 24 px desktop gutters, 12 px panel radius and 8 px field radius. At 390 px use one column and a sticky primary action above the safe area on task detail. At 768 px allow list/detail split; at 1200 px use a 224 px rail and a bounded content area. Place forms in a column up to 560 px wide. Stock and plan tables become labeled rows on narrow screens.

**Component library.** Provide app header, role navigation, back link, page title, field with visible label/hint/error, integer stepper with direct keyboard entry, item select, location picker with text alternative, status chip with icon and text, quantity group, match card, numbered stop list, delivery timeline, alert banner, segmented filter, confirmation sheet and retry panel. Use a location pin for places, package for bundles, building for shelter and person for volunteers. Render “10 blankets”, “8°C tonight”, “18 min”, and “Updated 2 min ago” as separate text elements. Never make a map pin or color the only way to identify need.

**Interaction rules.** Use one prominent action per task state. Minimum 44 px targets; keyboard-operable dialogs with focus containment and Escape; persistent labels; readable at 200% zoom. Announce submitted results and meaningful state changes via a polite live region. Keep polling updates from moving keyboard focus or reordering a card under the pointer. On first load show row skeletons. During refresh retain last data and show its age. On failure show “Couldn’t load [resource]” and **Try again**. Offline: “Connection lost. Showing last update.” Disable writes until connectivity returns. After an ambiguous claim response, retry with the same idempotency key. Treat server-confirmed quantities and transitions as authoritative. Format times in local IST with date when crossing midnight.

## Screen specifications

### 01 · Sign in · `/sign-in`

Public entry. Center a narrow panel headed **Sign in to Aashray** with **Email**, **Password**, reveal-password control and **Sign in**. Secondary action **Create a volunteer account** → 02. Use email keyboard and password-manager autocomplete. While submitting show “Signing in…”. Invalid credentials stay on the form with an inline message. Unconfirmed email → 03. Successful sign-in loads the role profile and opens 04, 05 or 06. If profile lookup fails, offer **Retry account lookup** and **Sign out**.

### 02 · Create volunteer account · `/sign-up`

From 01. Fields in order: **Name** (2–60 characters), **Email**, **Password**, with requirements matching the configured pool. Copy: “New accounts start as volunteers. A coordinator can link you to a shelter.” **Create account** → 03. **Already have an account? Sign in** → 01. Preserve non-secret input on validation errors. No role picker.

### 03 · Confirm email · `/confirm-email`

From registration or unconfirmed sign-in. Show “Enter the code sent to [email]”, one pasteable **Confirmation code** input, **Confirm email**, **Resend code**, **Back to sign in**. Handle expired/incorrect codes inline and show resend feedback. Success → 01 with “Email confirmed. Sign in to continue.”

### 04 · Find deliveries · `/volunteer`

Volunteer home. Header **Find deliveries**, optional **Resume delivery** → 08 if active. Location row **Use my location** and manual starting-point picker; explain how location improves travel estimates. Present ranked match cards, up to 20, each with item and quantity, collection point → shelter, time, tonight’s low, shortfall and one plain reason. Card action **View match** → 13. Secondary **Find one on my way** → 12. Fallback labels “Travel time estimated” and “Forecast unavailable”. Empty: “No matching bundles right now” with **Refresh matches**. Denied location retains manual selection.

### 05 · Coordinator overview · `/coordinator`

Coordinator home. Lead with **Needs attention**: outstanding reroutes, claim status, shelter and **Review delivery** → 08. Below, list open requests by need with **View request** → 14. Provide shortcuts **Receive stock** → 16, **Add a place** → 18 and **Open tonight’s plan** → 17. Count open requests, active deliveries and flagged deliveries using accessible records; each count links to its filtered list. Empty: “No deliveries need attention.” Inventory detail becomes available after P8.

### 06 · My shelter · `/shelter`

Caretaker home. Use the linked shelter name as the title; show tonight’s low with forecast timestamp. Primary **Request supplies** → 15. “Current needs” previews each item’s remaining units → 14. “Incoming deliveries” previews quantities and pickup status → 08. **See all requests** → 09; **See incoming** → 07. If the account has no linked shelter show “Ask your coordinator to link your shelter” and **Copy my user ID**. Disable shelter mutations until linked.

### 07 · Delivery list · `/deliveries`

Entry from role navigation, homes or 11. Heading by role: **My deliveries**, **Incoming deliveries**, or **All deliveries**. Filters **Active / Completed** plus **Needs attention** for coordinators. Rows show bundle contents, pickup → destination, last change and status. **View delivery** → 08. A caretaker sees incoming deliveries for their shelter; a volunteer sees their own. Empty volunteer state links to 04. Coordinator exception rows lead to the resolution controls on 08.

### 08 · Delivery detail and handoff · `/deliveries/:claimId`

From 07, a successful claim, an alert or map. Header includes item, quantity and state. Body: pickup and destination names/addresses, numbered stops, progress **Claimed → Picked up → Delivered**, latest change and **View on map** → 11. Footer follows the role/state matrix. Refresh the record after each action.

| Viewer and state | Controls and response |
|---|---|
| Owning volunteer, claimed | **Mark picked up**; secondary **Release delivery** opens reason sheet, max 200 characters. Show pickup deadline only when expiry is enabled. |
| Owning volunteer, picked up | **Confirm delivery** opens “Ask the caretaker for the 4-digit handoff code”, numeric input preserving leading zeros, **Confirm handoff**. Incorrect code stays inline; locked code after five attempts disables retries. |
| Receiving caretaker, incoming | Show the four-digit code in a labeled private panel on this detail screen with “Share this code at handoff.” Refresh on reroute; remove code when no longer assigned. |
| Volunteer, rerouted | Banner with previous and new shelter and reason. **Accept new destination** acknowledges the alert; **Can’t go** collects a release reason. A picked-up bundle can enter “Needs attention”. |
| Coordinator, needs attention | Show last known custody, issue and stock location. **Confirm bundle returned** opens a release confirmation; complete only after physical return. |
| Delivered or released | Show final state and time. **Back to deliveries**. For volunteers add **Find another delivery** → 04. |

During an active trip show **Share my location** opt-in, sharing status and **Stop sharing**. Explain foreground-only updates. Never show the expected code to volunteers or coordinators. A stale action reloads the current state before another attempt.

### 09 · Requests · `/requests`

From caretaker or coordinator menu. Header **Requests**, primary **New request** → 15. Filters for status and item; coordinator also filters by shelter. Each row shows shelter, item, requested, committed, delivered and remaining, status and last change. Select row → 14. Caretaker scope is their assigned shelter. Empty: “No open requests” with **New request**. A volunteer reading a request from a match sees a read-only 14.

### 10 · Alerts · `/alerts`

Personal inbox from header bell or More. Group by date with unread indicator, event title, time, reason and relevant delivery/request link. Examples: “Destination changed”, “Bundle released”, “Delivery needs attention”. **Review change** → 08; **View request** → 14. Reroute acceptance acknowledges an existing reassignment; avoid offering a second claim. Poll every five seconds while open, deduplicate by ID, and show “You’re all caught up” for an empty inbox. No phone push or broadcast composer.

### 11 · Live map · `/map`

Signed-in users. Map/list toggle, marker legend, **Collection points**, **Shelters** and permitted **Active volunteers** filters. Show a bottom sheet on pin selection. Station: available unit count and item breakdown; coordinator **View stock** → 16. Shelter: outstanding need, forecast low and urgency label → scoped requests. Volunteer: active delivery and “Last seen …” → permitted 08. Mobile sheet has a close button and does not cover zoom controls. Provide an equivalent keyboard-accessible place list. Refresh data around every 15 seconds; active volunteer shares about every 20 seconds with consent. Exclude locations older than two minutes; caretaker sees only volunteers approaching their shelter. Volunteers cannot browse other volunteers. On tile failure retain list mode.

### 12 · On your way · `/on-your-way`

Volunteer entry from 04 or More. **Start**, **Destination**, **Depart at** (IST); choose endpoints on a map or via accessible coordinate/place entry. **Find deliveries** calculates a detour against the direct journey. Up to three results show “+6 min”, quantity, cold-priority reason and ordered stops. **View match** → 13 with the trip context; a combined itinerary still requires a distinct claim per bundle. Empty: “Nothing on your way right now” with **See all matches** → 04. Use the plan’s inclusive 10-minute limit. Trip endpoints are transient.

### 13 · Match review · `/matches/:bundleId/:requestId`

Volunteer entry from 04, 12 or 17. Heading e.g. **Deliver 10 blankets**. Show collection point and receiving shelter as ordered stops with addresses, bundle size, reported shortfall, forecast and duration. Include extra minutes only for trip matches. **Claim delivery** reserves once; disable double taps. Success or a replay of the same request → 08. “Just taken” and “This need is already covered” both offer **See next match** → refreshed 04 or previous results. A review does not reserve stock. On an expired deep link reload eligible matches before enabling claim.

### 14 · Request detail · `/requests/:id`

From 05, 06, 09, 10, 11 or 13. Show shelter, status, item, note, updated time and four labeled numbers: needed, committed, delivered, remaining. Show relevant incoming deliveries to authorized caretakers/coordinators via 08. **Update need** → 15 for owning caretaker or coordinator. Volunteer view only presents permitted request data. On reduction, show a pending or confirmed reroute message based on the returned state. The handoff code belongs exclusively on 08.

### 15 · Request editor and review · `/requests/new`, `/requests/:id/edit`

Caretaker or coordinator. New form: **Shelter** prefilled/read-only for caretaker, select for coordinator; **Item** with Blankets, Adult jackets, Children’s jackets, Sweaters; **Quantity needed** integer 1–500; **Note (optional)**. **Review request** opens summary; **Edit** returns to form, **Submit request** → 14. Edit mode changes quantity only, 0–500; “0 means no more needed.” If below committed demand, explain that active deliveries may change; **Save updated need**. On a version conflict load fresh counts and ask for review before resubmission. Optional voice uses **Dictate request**, Hindi/Marathi language selector and editable parsed rows with explicit confirmation. Keep typing available on unsupported browsers, parsing failure or missing Bedrock access.

### 16 · Station stock and ledger · `/stock`

Coordinator. Station selector, item filter and **Receive stock**. Receive sheet: **Collection point**, **Item**, **Quantity** integer 1–20; **Add bundle**. Success shows contents and station and refreshes stock. If no point exists, **Add collection point** → 18 and return. Core shows available bundles. P8 adds four counts per item: Available, Reserved, In transit, Delivered, and recent ledger entries with time, item, quantity, transition and event reason. Keep units distinct from bundle counts. Optional photo upload only once supported: private image, 2 MB limit, progress and retry. Demo stress fixtures never appear in real stock totals.

### 17 · Tonight’s plan · `/plan`

Coordinator from 05 or rail; volunteer from More. Coordinator inputs **Number of trips** (1–20), **Generate plan**. Put “Simulation on demo data” above the comparison when seeded data is used. Compare proposed allocation versus first-come-first-served for the same trip budget: units reaching cold shelters and total travel minutes. List proposed bundle, quantity, pickup, shelter, forecast and one reason. **Unmet needs** groups gaps by missing stock or insufficient trips. Optional **Explain plan** adds a plain-language summary; keep deterministic reasons if the model fails. Volunteer variant shows suggested trips and **View match** → 13 without coordinator controls. Label “Stock is reserved when a volunteer claims a delivery.” P12 adds “Not served for 2 days” only when the computed fairness boost applies.

### 18 · Places and account access · `/manage`

Coordinator from More, rail or 16. Three tabs: **Collection points**, **Shelters**, **Account access**. Place lists show name, address and city. **Add collection point / Add shelter** opens form with **Name**, **Address**, **City**, **Latitude** (−90 to 90) and **Longitude** (−180 to 180); **Save place** refreshes and selects it. Account access uses **User ID**, **Role** (Volunteer, Shelter caretaker, Coordinator) and **Linked shelter** required for caretaker. Review target ID and role, then **Save role**. Show “User not found” or “Shelter not found” inline. No user-directory/search endpoint is assumed. Use fictional places in the judging dataset.

### 19 · Break it · `/demo/stress`

Coordinator-only demo from More or rail. Explain “Simulate volunteers claiming the same demo bundle.” Attempt preset **50 / 500** and **Run claim test**. While running, disable repeat submit and announce progress without invented counters. Result panel uses actual attempts, winners, rejected claims, errors and elapsed milliseconds. Highlight the single-winner invariant and explicitly flag an unexpected result. **Run again** starts a fresh demo. **Back to overview** → 05. No live volunteer names or real inventory.

### 20 · Backend health · `/health` · technical route

Public diagnostic, accessible by direct link. Display **Aashray**, **Backend health**, checking/success/unavailable state and the API’s actual result. Preserve the deployed health integration during auth rollout. Exclude this route from the operational role menus.

## Prototype connections to demonstrate

| Scenario | Click-through frames and decisive state |
|---|---|
| First pickup | 02 → 03 → 01 → 04 → 13 → 08. Second volunteer on the same match sees “Just taken”. |
| Handoff across two devices | Caretaker 06 → 07 → 08 displays code. Volunteer 07 → 08 enters code → Delivered. Refresh caretaker view and station counts. |
| Need changes mid-trip | Caretaker 14 → 15 → 14 reduces need. Volunteer 10 → 08 accepts destination change. If no destination exists, coordinator 05 → 08 reviews return. |
| Station setup through planning | Coordinator 18 creates point → 16 receives bundle → 09/15 records need → 17 proposes delivery. Volunteer 17 → 13 independently claims it. |
| Existing trip | Volunteer 04 → 12 enters trip → 13 → 08. Map 11 opens the permitted delivery and returns to the same filtered map. |

## Claude Design handoff

Generate reusable components first, then frames at **390 × 844** and **1440 × 900**. Name frames by role, page and state (e.g. “Volunteer / Delivery / Picked up”). Use a consistent fictional example across screens: River Road Collection Point has one bundle of 10 blankets; Lotus Night Shelter requests 20, with a low of 8°C and an 18-minute trip. After one claim, show 10 committed and 10 remaining. Pickup moves 10 units from reserved to in transit; delivery moves 10 into delivered. Use clearly fictional four-digit code 4821 only on the caretaker frame and in the volunteer’s manually filled input. Produce loading, empty, failed and success variants for list/form primitives and explicit conflict, wrong-code, reroute and locked variants for the delivery flow.

For the first design pass, connect the five journeys above using the same data and components. Generate role-appropriate destinations only. Keep field values, totals, units, code visibility, button labels and allowed transitions consistent when switching viewport or role. Avoid marketing pages, invented impact totals, leaderboards and decorative dashboard charts. Deliver a component sheet with tokens, mobile and desktop screens, linked flows and state variants.

**Contract decisions.** This brief follows the implementation roadmap where it refines the project overview: P10 includes a volunteer plan view, and P11 uses `POST /plan/on-route` with up to three cards. The broader project doc also describes a five-result trip endpoint. Resolve the API name at integration; the screen consumes ordered stops and extra minutes either way. Use role-filtered list data for detail pages until individual read endpoints exist. Keep notification acknowledgment, optional expiry, photo and voice controls gated on supporting endpoints. Bedrock verification is pending; show plan reasons from computed data while the summary service is unavailable.

Project references: [feature, data and API contracts](Aashray_Project_Doc.md) · [implementation order and exit criteria](Aashray_Implementation_Doc.md).
