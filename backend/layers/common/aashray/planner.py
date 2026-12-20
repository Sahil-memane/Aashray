"""Pure planning logic for Tonight's Plan, First-Come baseline, On Your Way, Stop Order, and Fairness."""

from datetime import date, datetime, timedelta, timezone
from itertools import permutations

from aashray import scoring

IST = timezone(timedelta(hours=5, minutes=30))


def ist_today() -> str:
    return datetime.now(IST).date().isoformat()


def compute_days_skipped(shelter: dict, shelter_requests: list[dict], today_ist: date | None = None) -> int:
    """IST days since the later of shelter.last_served_date and oldest open request date."""
    today = today_ist or datetime.now(IST).date()
    last_served = None
    if shelter.get("last_served_date"):
        try:
            last_served = date.fromisoformat(str(shelter["last_served_date"])[:10])
        except ValueError:
            pass
    req_dates = []
    for req in shelter_requests:
        if req.get("created_at"):
            try:
                dt = datetime.fromisoformat(str(req["created_at"]))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                req_dates.append(dt.astimezone(IST).date())
            except ValueError:
                pass
    oldest_req = min(req_dates) if req_dates else None
    if last_served and oldest_req:
        anchor = max(last_served, oldest_req)
    else:
        anchor = last_served or oldest_req
    if not anchor:
        return 0
    return max(0, (today - anchor).days)


def urgency(coldness: float, days_skipped: int = 0) -> float:
    """Coldness is 0..1 from scoring.py; floor 0.1 keeps warm shelters eligible; +20%/day up to 3 days."""
    return max(coldness, scoring.URGENCY_FLOOR) * (1.0 + 0.2 * min(max(days_skipped, 0), 3))


def score(units: int, urg: float, minutes: float, min_minutes: float = 10.0) -> float:
    return units * urg / max(minutes, min_minutes)


def fits(bundle: dict, req: dict, left: int) -> bool:
    return bundle["item_type"] == req["item_type"] and int(bundle["quantity"]) <= left


def plan_tonight(bundles: list[dict], requests: list[dict], minutes: dict, max_trips: int | None = None) -> list[tuple[str, str]]:
    """Greedy allocation by score = units * urgency / max(minutes, 10)."""
    free = {b["bundle_id"]: b for b in bundles}
    left = {r["request_id"]: int(r["quantity_remaining"]) for r in requests}
    plan: list[tuple[str, str]] = []
    while max_trips is None or len(plan) < max_trips:
        options = [
            (
                score(int(b["quantity"]), float(r["urgency"]), minutes[k]),
                b["bundle_id"],
                r["request_id"],
            )
            for b in free.values()
            for r in requests
            if left[r["request_id"]] > 0
            and fits(b, r, left[r["request_id"]])
            and (k := (b["point_id"], r["shelter_id"])) in minutes
        ]
        if not options:
            return plan
        _, bundle_id, request_id = max(options)
        left[request_id] -= int(free.pop(bundle_id)["quantity"])
        plan.append((bundle_id, request_id))
    return plan


def first_come(bundles: list[dict], requests: list[dict], minutes: dict, max_trips: int | None = None) -> list[tuple[str, str]]:
    """Baseline: oldest open request takes the oldest reachable matching bundle that fits."""
    free = sorted(bundles, key=lambda b: b.get("created_at", ""))
    plan: list[tuple[str, str]] = []
    for r in sorted(requests, key=lambda r: r.get("created_at", "")):
        left = int(r["quantity_remaining"])
        for b in list(free):
            if max_trips is not None and len(plan) >= max_trips:
                return plan
            if fits(b, r, left) and (b["point_id"], r["shelter_id"]) in minutes:
                free.remove(b)
                left -= int(b["quantity"])
                plan.append((b["bundle_id"], r["request_id"]))
    return plan


def summarize_metrics(pairs: list[tuple[str, str]], bundle_by_id: dict, req_by_id: dict, minutes: dict) -> dict:
    total_units = 0
    cold_units = 0
    total_minutes = 0.0
    for bid, rid in pairs:
        b = bundle_by_id[bid]
        r = req_by_id[rid]
        qty = int(b["quantity"])
        total_units += qty
        if float(r.get("coldness", 0.0)) >= 0.5:
            cold_units += qty
        total_minutes += float(minutes.get((b["point_id"], r["shelter_id"]), 0.0))
    return {
        "trips": len(pairs),
        "total_units": total_units,
        "cold_units": cold_units,
        "total_minutes": round(total_minutes),
    }


def compute_gaps(requests: list[dict], pairs: list[tuple[str, str]], free_bundles: list[dict], bundle_by_id: dict) -> list[dict]:
    allocated: dict[str, int] = {}
    used_ids = {bid for bid, _ in pairs}
    for bid, rid in pairs:
        allocated[rid] = allocated.get(rid, 0) + int(bundle_by_id[bid]["quantity"])

    remaining_free = [b for b in free_bundles if b["bundle_id"] not in used_ids]
    gaps = []
    for r in requests:
        left = int(r["quantity_remaining"]) - allocated.get(r["request_id"], 0)
        if left <= 0:
            continue
        has_fitting_stock = any(fits(b, r, left) for b in remaining_free)
        gaps.append({
            "request_id": r["request_id"],
            "shelter_id": r["shelter_id"],
            "shelter_name": r.get("shelter_name", r["shelter_id"]),
            "item_type": r["item_type"],
            "unmet_units": left,
            "tonight_min_c": r.get("tonight_min_c"),
            "reason": "Not enough trips" if has_fitting_stock else "No matching stock available",
        })
    return gaps


def on_your_way(bundles: list[dict], requests: list[dict], t: dict, max_extra: float = 10.0) -> list[dict]:
    """t[(a, b)] is road minutes; 'start' and 'end' are the volunteer's own trip."""
    if ("start", "end") not in t:
        return []
    direct = float(t["start", "end"])
    found = []
    for b in bundles:
        for r in requests:
            if not fits(b, r, int(r["quantity_remaining"])):
                continue
            p, s = b["point_id"], r["shelter_id"]
            if ("start", p) not in t or (p, s) not in t or (s, "end") not in t:
                continue
            pickup_m = float(t["start", p])
            delivery_m = float(t[p, s])
            finish_m = float(t[s, "end"])
            detour_total = pickup_m + delivery_m + finish_m
            extra = detour_total - direct
            if extra <= max_extra:
                found.append({
                    "bundle_id": b["bundle_id"],
                    "request_id": r["request_id"],
                    "extra_minutes": max(0, round(extra)),
                    "direct_minutes": max(0, round(direct)),
                    "detour_minutes": max(0, round(detour_total)),
                    "pickup_minutes": max(0, round(pickup_m)),
                    "delivery_minutes": max(0, round(delivery_m)),
                    "finish_minutes": max(0, round(finish_m)),
                    "score": round(score(int(b["quantity"]), float(r["urgency"]), extra, min_minutes=1.0), 4),
                })
    return sorted(found, key=lambda o: o["score"], reverse=True)


def best_stop_order(start: str, claims: list[dict], t: dict) -> list[tuple[str, str, str]]:
    """Try every order of up to 4 stops, keeping each pickup before its drop."""
    stops = [
        (kind, c["claim_id"], c[kind])
        for c in claims
        for kind in ("pickup", "drop")
        if not (kind == "pickup" and c["status"] == "PICKED_UP")
    ]
    if not stops:
        return []
    if len(stops) > 4:
        raise ValueError("TOO_MANY_STOPS")

    def valid(order):
        seen = [(kind, cid) for kind, cid, _ in order]
        return all(
            seen.index(("pickup", cid)) < i
            for i, (kind, cid) in enumerate(seen)
            if kind == "drop" and ("pickup", cid) in seen
        )

    def total(order):
        path = [start] + [place for _, _, place in order]
        return sum(float(t[a, b]) for a, b in zip(path, path[1:]) if a != b)

    return list(min((o for o in permutations(stops) if valid(o)), key=total))
