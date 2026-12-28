// numbersReport.js — the Guide app "Numbers" tab (managers): ONE place for sales, where bookings come from, website +
// Google, emails and guide workload, for one date range compared with the same time last year.
// Sean, 2026-12-19: "one source", date picker = Yesterday · 7 days · 28 days · Season to date · Custom; compare with the same
// time last year; count by the day a booking was MADE, with a switch to the RIDE date. Replaces the New tab, the Insights tab
// and Season → Report (their numbers overlapped).
import { AsyncLocalStorage } from "node:async_hooks";
import { newBookingItem, loadDays, seasonReport, requireManager, GUIDE_TZ } from "./guideApp.js";
import { localDate, addDays } from "./rideRecap.js";
import { bookingFacts, loadConnection, buildInsights, googleConfigured, redirectUri, accessToken, listSites, fetchGsc } from "./googleInsights.js";

export const RANGES = ["yesterday", "7", "28", "season", "year", "custom"];
// Two brands, one FareHarbor account each: Rabbit Ears Adventures (company "rabbitearsadventures") and Colorado Sled Rentals
// (everything else, incl. Polaris/MPWR rentals). Sean, 2026-12-19: "make it noticeable what REA does vs CSR + a grand total".
export const BRANDS = { csr: "Colorado Sled Rentals", rea: "Rabbit Ears Adventures" };
export const brandOf = (row) => (/rabbitears/i.test(String(row?.company ?? "")) ? "rea" : "csr");
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const shiftYear = (d, n = -1) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCFullYear(x.getUTCFullYear() + n); return x.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5) + 1;
const fmt = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const fmtShort = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// The period asked for + the same time last year. Rolling ranges shift 364 days (same weekdays); season/custom shift a
// calendar year (same dates). Pure.
export function numbersWindow({ range = "7", from = null, to = null, today }) {
  const yday = addDays(today, -1);
  let cur, label;
  if (range === "yesterday") { cur = { start: yday, end: yday }; label = "Yesterday"; }
  else if (range === "28") { cur = { start: addDays(yday, -27), end: yday }; label = "Last 28 days"; }
  else if (range === "season") {
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    const sy = m >= 7 ? y : y - 1;
    cur = { start: `${sy}-11-01`, end: yday < `${sy}-11-01` ? `${sy}-11-01` : yday }; label = `Season ${sy}/${String(sy + 1).slice(2)} so far`;
  } else if (range === "year") { const y = today.slice(0, 4); cur = { start: `${y}-01-01`, end: yday < `${y}-01-01` ? `${y}-01-01` : yday }; label = `${y} so far`;
  } else if (range === "custom" && ISO.test(from ?? "") && ISO.test(to ?? "") && from <= to && daysBetween(from, to) <= 366) {
    cur = { start: from, end: to }; label = `${fmtShort(from)} – ${fmtShort(to)}`;
  } else { range = "7"; cur = { start: addDays(yday, -6), end: yday }; label = "Last 7 days"; }
  const rolling = ["yesterday", "7", "28"].includes(range);
  const prev = rolling ? { start: addDays(cur.start, -364), end: addDays(cur.end, -364) } : { start: shiftYear(cur.start), end: shiftYear(cur.end) };
  const span = (w) => (w.start === w.end ? fmt(w.start) : `${fmtShort(w.start)} – ${fmt(w.end)}`);
  return { range, label, cur, prev, days: daysBetween(cur.start, cur.end), cur_text: span(cur), prev_text: span(prev) };
}

// ── bookings in a window ─────────────────────────────────────────────────────
// Reads are split in two (2026-12-23: adding up the season held the small CRM database for ~20 s and Today waited up to 13 s behind it):
//  1. the plain columns of every booking in the range — under a millisecond of database time;
//  2. FareHarbor's stored record, only for bookings that are new or changed since we last saw them (`updated_at` moves with every
//     webhook and backup write), one small batch at a time. It is read whole: picking 28 pieces out of it in SQL makes the
//     database unpack the record 28 times (387 ms instead of 14 ms for the same rows).
const RAW_KEYS = ["pk", "status", "created_at", "receipt_total", "receipt_subtotal", "receipt_taxes", "amount_paid", "online_booking_references", "affiliate_company", "agent", "payments", "line_items", "contact"];
const COLS = "fareharbor_pk, customer_id, company, status, start_at, end_at, customer_count, product_title, booked_at, booking_source, location, total_cents, total_paid_cents, updated_at, customers(name)";
// stored record → { booking: only what the numbers use }. Webhook rows wrap the booking, older bulk-loaded rows don't. Pure.
export function slimPayload(raw) {
  const booking = {}, from = (k) => raw?.booking?.[k] ?? raw?.[k];
  for (const k of RAW_KEYS) { const v = from(k); if (v !== undefined && v !== null) booking[k] = v; }
  const av = from("availability");                 // most of the record's size is the tour's whole price list
  if (av) booking.availability = { pk: av.pk, start_at: av.start_at, end_at: av.end_at, item: av.item ? { pk: av.item.pk, name: av.item.name } : null };
  return Object.keys(booking).length ? { booking } : {};
}
const records = new WeakMap();                      // per database client: fareharbor_pk → { u: updated_at, raw }
const BATCH = 60, KEEP = 6000;
const background = new AsyncLocalStorage();           // set while preparing views ahead: rest between batches, so people using the app don't wait
let reading = Promise.resolve();                    // one batch at a time across the whole process, so other screens get their turn between them
async function attachRecords(crm, rows) {
  let have = records.get(crm); if (!have) records.set(crm, have = new Map());
  const want = new Map(rows.map((r) => [r.fareharbor_pk, r.updated_at]));
  const need = [...new Set(rows.filter((r) => r.fareharbor_pk && have.get(r.fareharbor_pk)?.u !== r.updated_at).map((r) => r.fareharbor_pk))];
  for (let i = 0; i < need.length; i += BATCH) {
    const batch = need.slice(i, i + BATCH);
    const turn = reading.then(async () => {
      const pks = batch.filter((pk) => have.get(pk)?.u !== want.get(pk)); if (!pks.length) return;      // another view read them while we waited
      const { data, error } = await crm.from("bookings").select("fareharbor_pk, updated_at, raw_payload").in("fareharbor_pk", pks);
      if (error) throw new Error("could not read bookings");
      for (const r of data ?? []) { have.delete(r.fareharbor_pk); have.set(r.fareharbor_pk, { u: r.updated_at, raw: slimPayload(r.raw_payload) }); }
    });
    reading = turn.catch(() => {});
    const t0 = Date.now(); await turn;
    // the rest happens outside the queue, so somebody's own tap goes straight through
    if (background.getStore() && i + BATCH < need.length) await new Promise((r) => setTimeout(r, Math.min(3000, (Date.now() - t0) * 2)));
  }
  const out = rows.map((r) => ({ ...r, raw_payload: have.get(r.fareharbor_pk)?.raw ?? {} }));
  for (const k of have.keys()) { if (have.size <= KEEP) break; have.delete(k); }      // oldest first
  return out;
}
async function pageRows(read, size, max) {
  const out = [];
  for (let off = 0; off < max; off += size) {
    let res = null;
    for (let tries = 0; tries < 3 && !(res && !res.error); tries++) res = await read(off, off + size - 1);
    if (res.error) throw new Error("could not read bookings");
    out.push(...(res.data ?? []));
    if ((res.data ?? []).length < size) break;
  }
  return out;
}
async function loadRows(crm, field, w) {
  const fromIso = new Date(`${w.start}T00:00:00-07:00`).toISOString(), toIso = new Date(`${addDays(w.end, 1)}T00:00:00-07:00`).toISOString();
  return attachRecords(crm, await pageRows((x, y) => crm.from("bookings").select(COLS).gte(field, fromIso).lt(field, toIso).order(field, { ascending: true }).order("fareharbor_pk").range(x, y), 1000, 8000));
}
const median = (a) => { const l = a.filter((x) => x != null).sort((x, y) => x - y); return l.length ? l[Math.floor(l.length / 2)] : null; };

// FareHarbor's words: "Online direct" (the guest booked on the website) vs "Offline direct" (staff booked it: phone, walk-in).
// A FareHarbor booking with a website reference = online; no reference, our own CSR/REA "affiliate", or paid in store = staff.
export function sourceLike(src) {
  if (!src) return { label: "Staff (phone / in person)" };
  if (src.kind === "partner" && /colorado sled|rabbit ears/i.test(src.label ?? "")) return { ...src, kind: "staff", label: "Staff (phone / in person)" };
  if (src.kind === "website") return { ...src, label: "Online (website)" };
  if (src.kind === "direct") return { ...src, label: "Staff (phone / in person)" };
  if (src.kind === "mpwr" && src.label === "Phone / walk-in") return { ...src, label: "Staff (phone / in person)" };
  if (src.kind === "mpwr" && src.label === "Website") return { ...src, label: "Online (website)" };
  return src;
}
// rows → the Sales + "where bookings come from" numbers. basis "made" groups days by booked_at, "ride" by start_at. Pure.
export function summarizeSales(rows, tours, { basis = "made", tz = GUIDE_TZ } = {}) {
  const items = [], cancelled = { bookings: 0, total_cents: 0 };
  for (const r of rows ?? []) {
    if (r.status === "rebooked") continue;                                  // the old half of a moved booking
    const it = newBookingItem(r, tours), f = bookingFacts(r);
    if (r.status === "cancelled") { cancelled.bookings++; cancelled.total_cents += it.total_cents; continue; }
    if (r.status !== "booked") continue;
    it.source = sourceLike(it.source);
    const raw = r.raw_payload?.booking ?? r.raw_payload ?? {};
    const fhRow = String(r.fareharbor_pk ?? "").startsWith("#");
    items.push({ ...it, brand: brandOf(r), customer_id: r.customer_id ?? null, subtotal_cents: fhRow ? Number(raw.receipt_subtotal) || 0 : it.total_cents, tax_cents: fhRow ? Number(raw.receipt_taxes) || 0 : 0, ref: f.ref, partner: f.partner, codes: f.codes, discount_cents: f.discount, lead: f.lead,
      day: localDate(basis === "ride" ? r.start_at : r.booked_at, tz) });
  }
  const sum = (k) => items.reduce((n, x) => n + (x[k] || 0), 0);
  const group = (key, sort = "money") => {
    const m = new Map();
    for (const x of items) for (const k of [].concat(key(x) ?? [])) {
      const g = m.get(k) ?? m.set(k, { key: k, bookings: 0, riders: 0, total_cents: 0 }).get(k);
      g.bookings++; g.riders += x.pax || 0; g.total_cents += x.total_cents || 0;
    }
    const list = [...m.values()];
    return sort === "key" ? list.sort((a, b) => String(a.key).localeCompare(String(b.key))) : list.sort((a, b) => b.total_cents - a.total_cents || b.bookings - a.bookings);
  };
  const disc = new Map();
  for (const x of items) for (const c of x.codes ?? []) { const g = disc.get(c) ?? disc.set(c, { key: c, bookings: 0, total_cents: 0 }).get(c); g.bookings++; g.total_cents += x.total_cents; }
  const withLead = items.filter((x) => x.lead != null);
  return {
    totals: { bookings: items.length, riders: sum("pax"), total_cents: sum("total_cents"), paid_cents: sum("paid_cents"), due_cents: sum("due_cents"),
      discount_cents: sum("discount_cents"), lead_days_median: median(items.map((x) => x.lead)),
      within_week_pct: withLead.length ? Math.round((100 * withLead.filter((x) => x.lead <= 7).length) / withLead.length) : null },
    cancelled,
    by_day: group((x) => x.day, "key"),
    by_location: group((x) => x.location ?? "other"),
    by_item: group((x) => x.label ?? x.item ?? "Other").slice(0, 12),
    by_source: group((x) => x.source?.label ?? "Direct"),
    website_buttons: group((x) => x.ref).slice(0, 10),
    partners: group((x) => x.partner).slice(0, 10),
    discounts: { cents: sum("discount_cents"), bookings: items.filter((x) => x.codes?.length).length, by_code: [...disc.values()].sort((a, b) => b.bookings - a.bookings).slice(0, 10) },
    daily_items: basis === "ride" ? (() => {
      const m = new Map();
      for (const x of items) { const k = `${x.day}|${x.label ?? x.item ?? "Other"}`; const g = m.get(k) ?? m.set(k, { day: x.day, item: x.label ?? x.item ?? "Other", bookings: 0, riders: 0, subtotal_cents: 0, tax_cents: 0, total_cents: 0 }).get(k);
        g.bookings++; g.riders += x.pax || 0; g.subtotal_cents += x.subtotal_cents || 0; g.tax_cents += x.tax_cents || 0; g.total_cents += x.total_cents || 0; }
      return [...m.values()].sort((a, b) => a.day.localeCompare(b.day) || b.total_cents - a.total_cents).slice(0, 400);
    })() : null,
    items: items.sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))).slice(0, 1500)
      .map(({ discount_cents, lead, ref, partner, customer_id, ...x }) => x),
    customer_ids: [...new Set(items.map((x) => x.customer_id).filter(Boolean))],
  };
}
const pct = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null);
export function compareTotals(cur, prev) {
  const out = {};
  for (const k of ["bookings", "riders", "total_cents", "due_cents", "discount_cents"]) out[k] = { cur: cur[k] ?? 0, prev: prev?.[k] ?? 0, change_pct: prev ? pct(cur[k] ?? 0, prev[k] ?? 0) : null };
  return out;
}

// Guided tours (not rentals) in the days map with no guide on at least one booking. Pure.
export function toursWithoutGuide(daysMap) {
  const out = [];
  for (const [date, deps] of daysMap ?? []) for (const d of deps) {
    if (d.type === "rental" || d.type === "skip") continue;
    const open = d.bookings.filter((b) => !(d.assignees ?? []).some((x) => !x.booking_pks?.length || x.booking_pks.includes(b.pk)));
    if (open.length) out.push({ date, label: d.label, type: d.type, start_at: d.start_at, riders: open.reduce((n, b) => n + (b.pax || 0), 0) });
  }
  return out.sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
}

// Money that came in (and went back out) in the window, by the payment's own date — FareHarbor's "Gross transaction collected"
// and "Transaction vs refund". FareHarbor bookings only (Polaris rentals carry no payment dates). Pure.
export function summarizePayments(rows, w, { tz = GUIDE_TZ } = {}) {
  const inW = (iso) => { if (!iso) return false; const d = localDate(new Date(iso), tz); return d >= w.start && d <= w.end; };
  const out = { collected_cents: 0, refunds_cents: 0, payments: 0, refunds: 0, by_type: new Map() };
  const seen = new Set();
  for (const r of rows ?? []) {
    const list = (r.raw_payload?.booking ?? r.raw_payload ?? {}).payments ?? [];   // webhook rows wrap the booking; older bulk-loaded rows don't
    for (const p of Array.isArray(list) ? list : []) {
      if (seen.has(p.pk)) continue; seen.add(p.pk);
      if (p.status === "succeeded" && inW(p.created_at)) {
        const amt = Number(p.initial_amount_paid ?? p.amount_paid) || 0;
        out.collected_cents += amt; out.payments++;
        let type = p.type === "card" ? "Card" : p.type === "in-store" ? "In store" : String(p.type ?? "Other");
        if (p.type === "in-store" && p.in_store_payment_type) { try { type = (typeof p.in_store_payment_type === "string" ? JSON.parse(p.in_store_payment_type) : p.in_store_payment_type).name ?? type; } catch { /* keep */ } }
        out.by_type.set(type, (out.by_type.get(type) ?? 0) + amt);
      }
      for (const f of p.refunds ?? []) if (!f.is_cancelled && inW(f.created_at)) { out.refunds_cents += Number(f.amount_refunded) || 0; out.refunds++; }
    }
  }
  return { collected_cents: out.collected_cents, refunds_cents: out.refunds_cents, net_cents: out.collected_cents - out.refunds_cents, payments: out.payments, refunds: out.refunds,
    by_type: [...out.by_type.entries()].map(([key, cents]) => ({ key, cents })).sort((a, b) => b.cents - a.cents) };
}
// Bookings that could have a payment in the window: made before it ended, riding no earlier than 30 days before it began.
async function loadPaymentRows(crm, w) {
  return attachRecords(crm, await pageRows((x, y) => crm.from("bookings").select("fareharbor_pk, company, updated_at").like("fareharbor_pk", "#%")
    .lt("booked_at", new Date(`${addDays(w.end, 1)}T00:00:00-07:00`).toISOString()).gte("start_at", new Date(`${addDays(w.start, -30)}T00:00:00-07:00`).toISOString())
    .order("fareharbor_pk").range(x, y), 1000, 8000));
}
// New vs returning: a customer is returning if they had a booking made before this period. One read per 200 customers. → Set
async function returningIds(crm, ids, before) {
  const back = new Set();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await crm.from("bookings").select("customer_id").in("customer_id", ids.slice(i, i + 200)).lt("booked_at", new Date(`${before}T00:00:00-07:00`).toISOString()).limit(5000);
    if (error) throw new Error("could not read past bookings");
    for (const r of data ?? []) back.add(r.customer_id);
  }
  return back;
}

// CSR vs REA vs both, each with its own change from last year. Pure.
export function brandSplit(curRows, prevRows, tours, { basis = "made" } = {}) {
  const out = {};
  for (const b of ["csr", "rea"]) {
    const c = summarizeSales((curRows ?? []).filter((r) => brandOf(r) === b), tours, { basis }).totals;
    const p = (prevRows ?? []).filter((r) => brandOf(r) === b);
    out[b] = { name: BRANDS[b], totals: c, compare: compareTotals(c, p.length ? summarizeSales(p, tours, { basis }).totals : null) };
  }
  return out;
}

// ── what to act on (pure) ────────────────────────────────────────────────────
const money = (c) => `$${Math.round((c || 0) / 100).toLocaleString("en-US")}`;
export function actOn({ owed = [], unassigned = [], ga = null, gsc = null, email = null, gaRea = null, gscRea = null }) {
  const out = [];
  if (owed.length) {
    const total = owed.reduce((n, x) => n + x.due_cents, 0);
    out.push({ tone: "money", text: `Collect ${money(total)} from ${owed.length} booking${owed.length === 1 ? "" : "s"} riding in the next 14 days`,
      detail: owed.slice(0, 4).map((x) => `${x.name ?? "Guest"} ${money(x.due_cents)} · ${fmtShort(x.ride_date)}`).join(" · "),
      items: owed.slice(0, 20).map((x) => ({ label: `${x.name ?? "Guest"} owes ${money(x.due_cents)} · rides ${fmtShort(x.ride_date)}`, date: x.ride_date })) });
  }
  if (unassigned.length) out.push({ tone: "staff", text: `${unassigned.length} tour${unassigned.length === 1 ? "" : "s"} in the next 7 days ${unassigned.length === 1 ? "has" : "have"} no guide yet`,
    detail: unassigned.slice(0, 4).map((x) => `${fmtShort(x.date)} ${x.label}`).join(" · "), date: unassigned[0].date,
    items: unassigned.slice(0, 30).map((x) => ({ label: `${fmtShort(x.date)} · ${x.label}`, date: x.date })) });
  if (ga && !ga.purchases_tracked && (ga.totals?.sessions?.cur ?? 0) >= 300 && !(ga.events ?? []).some((e) => e.name === "purchase")) out.push({ tone: "web", text: "Turn on FareHarbor's Google Analytics setting so the website numbers show which traffic books", detail: "FareHarbor dashboard → Settings → Integrations → Google Analytics" });
  // website tips for each site we have numbers for; named by site when both companies are on screen
  const sites = [{ name: "coloradosledrentals.com", ga, gsc }, { name: "rabbitearsadventures.com", ga: gaRea, gsc: gscRea }].filter((x) => x.ga || x.gsc);
  const on = (x) => (sites.length > 1 ? ` on ${x.name}` : "");
  const web = [];
  for (const x of sites) {
    const weak = x.ga?.landing?.filter((l) => /^\//.test(l.path) && l.sessions >= 30 && l.engaged_pct < 40).sort((a, b) => b.sessions - a.sessions)[0];
    if (weak) web.push({ tone: "web", text: `The ${weak.path === "/" ? "home page" : `${weak.path} page`}${on(x)} gets ${weak.sessions.toLocaleString("en-US")} visits but only ${weak.engaged_pct}% stay — open it on a phone and check it`, detail: "Usually slow to load, unclear what to book, or the wrong people landing there" });
  }
  for (const x of sites) {
    const near = x.gsc?.queries?.filter((q) => q.position > 4 && q.position <= 12 && q.impressions >= 50 && !/colorado sled|rabbit ears adv/i.test(q.key)).sort((a, b) => b.impressions - a.impressions)[0];
    if (near) web.push({ tone: "web", text: `People search "${near.key}" ${near.impressions.toLocaleString("en-US")} times but find you at #${Math.round(near.position)}${on(x)}`, detail: "A page or section that answers it well could move you into the top 3, where most clicks go" });
  }
  out.push(...web.slice(0, 2));        // at most 2 website tips, so money / staffing / email stay on the list
  const rc = email?.kinds?.find((k) => k.kind === "Ride recaps");
  if (rc && rc.sent >= 3 && !rc.clicked) out.push({ tone: "email", text: `${rc.sent} ride recap emails, nobody clicked — add a group photo in the Guide app before 6 pm`, detail: "The email shows the photo the guide picks" });
  return out.slice(0, 5);
}

// ── GET /guide/api/numbers ───────────────────────────────────────────────────
// Speed (Sean, 2026-12-19: "anything to improve performance"): three caches so most taps never wait on the database —
//  1. "shared": everything that doesn't depend on the dates (next 14 days, next 7 days' tours, rest of season, tours) — 35 min;
//  2. "window": everything for one date range + count-by (bookings, payments, Google, returning customers) — 35 min, then
//     up to 8 h it is still shown at once (with its real time) while a new copy loads behind it — and it holds BOTH companies, so switching Both / CSR / Rabbit Ears never reads again;
//  3. every read inside a step runs at the same time. warmNumbers() fills the common views in the background.
// Load (Supabase disk/memory warning, 2026-12-22): the CRM database is a small server, so last year's rows, which don't change, are
// kept for a day ("lastYear"), and the warm-up runs every 30 min for the two everyday views; season + 28 days are prepared about every 4 h.
const cache = new Map();              // final bodies: key = window|basis|brand
const shared = { at: 0, p: null };
const windows = new Map();            // window|basis → { at, p }
const TTL = 35 * 60e3;                // a little longer than the 30-min warm-up, so warmed views never lapse between runs
const SHOW_OLD = 8 * 3600e3;          // older than TTL but under this: show it, refresh behind
const loading = new Map();            // window|basis → the refresh in progress (never two at once)
const pays = new Map();               // this period's payments, "start|end" → { at, p }: the same whether counted by booking or by ride
function sharePay(key, load, fresh) {
  const hit = pays.get(key);
  if (!fresh && hit && Date.now() - hit.at < 5 * 60e3) return hit.p;
  if (pays.size >= 12) pays.clear();
  const p = load(); pays.set(key, { at: Date.now(), p }); p.catch(() => { if (pays.get(key)?.p === p) pays.delete(key); });
  return p;
}
const lastYear = new Map();           // "rows|field|start|end" / "pay|start|end" → { at, p }
function keepDay(key, load) {
  const hit = lastYear.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600e3) return hit.p;
  for (const [k, v] of lastYear) if (Date.now() - v.at >= 24 * 3600e3 || lastYear.size >= 12) lastYear.delete(k);
  const p = load();
  lastYear.set(key, { at: Date.now(), p });
  p.catch(() => { if (lastYear.get(key)?.p === p) lastYear.delete(key); });
  return p;
}
const seasonEndFor = (today) => { const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)); return `${m >= 7 ? y + 1 : y}-04-30`; };
const retry = (fn) => fn().catch(() => fn());

function loadShared(deps, today, fresh) {
  if (!fresh && shared.p && shared.today === today && Date.now() - shared.at < TTL) return shared.p;
  const seasonEnd = seasonEndFor(today);
  shared.at = Date.now(); shared.today = today;
  shared.p = Promise.all([
    deps.crm.from("recap_tours").select("*").eq("client_id", "csr_rea").then((r) => (r.data ?? []).filter((x) => x.active !== false)),
    retry(() => loadRows(deps.crm, "start_at", { start: today, end: addDays(today, 13) })).catch(() => []),
    loadDays(deps.crm, deps.db1, { from: today, to: addDays(today, 6) }).catch(() => null),
    retry(() => loadRows(deps.crm, "start_at", { start: today, end: seasonEnd < today ? today : seasonEnd })).catch(() => []),
    loadConnection(deps.crm),
  ]).then(([tours, nextRows, next7, restRows, connRes]) => ({ tours, nextRows, next7, restRows, seasonEnd, conn: connRes.conn, missingTable: connRes.missingTable }))
    .catch((e) => { shared.p = null; throw e; });
  return shared.p;
}

function loadWindow(deps, w, basis, conn, today, fresh, freshCommon = fresh) {
  const key = `${w.cur.start}|${w.cur.end}|${basis}`;
  const hit = windows.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (!fresh && age < TTL) return hit.p;
  if (loading.has(key)) return !fresh && age < SHOW_OLD ? hit.p : loading.get(key);
  const field = basis === "ride" ? "start_at" : "booked_at";
  const fx = deps.fetchImpl ?? globalThis.fetch;
  const errors = {};
  const p = (async () => {
    const curP = retry(() => loadRows(deps.crm, field, w.cur)).catch((e) => { errors.sales = e.message; return []; });
    const [curRows, prevRows, payCur, payPrev, mkt, rea, staffDays] = await Promise.all([
      curP,
      keepDay(`rows|${field}|${w.prev.start}|${w.prev.end}`, () => retry(() => loadRows(deps.crm, field, w.prev))).catch(() => []),
      sharePay(`${w.cur.start}|${w.cur.end}`, () => retry(() => loadPaymentRows(deps.crm, w.cur)), freshCommon).catch(() => null),
      keepDay(`pay|${w.prev.start}|${w.prev.end}`, () => retry(() => loadPaymentRows(deps.crm, w.prev))).catch(() => null),
      buildInsights({ crm: deps.crm, conn, w: { cur: w.cur, prev: w.prev, days: w.days }, fresh: freshCommon, fetchImpl: fx }).catch((e) => ({ errors: { insights: e.message } })),
      // Google search for Rabbit Ears' own site (its Google Analytics comes with buildInsights as ga_rea)
      (async () => {
        if (!conn || !googleConfigured()) return { site: null, gsc: null };
        try {
          const token = await accessToken(conn, fx);
          const site = (await listSites(token, fx)).find((x) => /rabbitears/i.test(x)) ?? null;
          return { site, gsc: site ? await fetchGsc(token, site, { cur: w.cur, prev: w.prev, days: w.days }, fx) : null };
        } catch { return { site: null, gsc: null }; }
      })(),
      basis === "ride" && w.days <= 200 ? loadDays(deps.crm, deps.db1, { from: w.cur.start, to: w.cur.end }).catch(() => null) : Promise.resolve(null),
    ]);
    // returning customers for everyone in the window (the brand filter only picks from this set)
    let returning = null;
    if (basis === "made") {
      const ids = [...new Set(curRows.filter((r) => r.status === "booked").map((r) => r.customer_id).filter(Boolean))];
      returning = ids.length ? await returningIds(deps.crm, ids, w.cur.start).catch(() => null) : new Set();
    }
    Object.assign(errors, mkt.errors ?? {});
    return { at: Date.now(), curRows, prevRows, payCur, payPrev, mkt, rea, staffDays, returning, errors };
  })();
  loading.set(key, p);
  // Only a clean read replaces what we have; a failed one leaves the last good numbers in place.
  p.then((d) => { if (!Object.keys(d.errors).length) windows.set(key, { at: d.at, p }); }, () => {}).finally(() => loading.delete(key));
  for (const [k, v] of windows) if (Date.now() - v.at >= SHOW_OLD) windows.delete(k);
  if (!fresh && age < SHOW_OLD) return hit.p;
  return age < SHOW_OLD ? p.then((d) => (d.errors.sales ? hit.p : d), () => hit.p) : p;   // a failed refresh shows the last good copy
}

export async function computeNumbers(deps, { range = "7", from = null, to = null, basis = "made", brand = "all", fresh = false, freshShared = fresh, freshCommon = fresh }) {
  const now = deps.now ?? new Date();
  const today = localDate(now, GUIDE_TZ);
  const w = numbersWindow({ range, from, to, today });
  basis = basis === "ride" ? "ride" : "made";
  brand = brand === "csr" || brand === "rea" ? brand : "all";
  const key = `${w.cur.start}|${w.cur.end}|${basis}|${brand}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.body;

  if (fresh) for (const b of ["all", "csr", "rea"]) cache.delete(`${w.cur.start}|${w.cur.end}|${basis}|${b}`);   // every company view moves together
  const S = await loadShared(deps, today, freshShared);
  const D = await loadWindow(deps, w, basis, S.conn, today, fresh, freshCommon);
  const { tours } = S, { curRows, prevRows, payCur, payPrev, mkt } = D;
  const mine = (rows) => (brand === "all" ? rows : rows.filter((r) => brandOf(r) === brand));
  const in7 = addDays(today, 6);
  const upcoming = {
    next7: summarizeSales(mine(S.nextRows).filter((r) => r.start_at && localDate(r.start_at, GUIDE_TZ) <= in7), tours, { basis: "ride" }).totals,
    rest_of_season: { ...summarizeSales(mine(S.restRows), tours, { basis: "ride" }).totals, until: S.seasonEnd },
  };
  const payments = payCur ? { ...summarizePayments(mine(payCur), w.cur), last_year: payPrev ? summarizePayments(mine(payPrev), w.prev) : null } : null;
  const sales = summarizeSales(mine(curRows), tours, { basis });
  const last = summarizeSales(mine(prevRows), tours, { basis });
  const owed = summarizeSales(mine(S.nextRows), tours, { basis: "ride" }).items.filter((x) => x.due_cents > 0).sort((a, b) => b.due_cents - a.due_cents);
  const upcomingUnassigned = (S.next7?.days ? toursWithoutGuide(S.next7.days) : []).filter((x) => brand === "all" || (brand === "rea") === (x.type === "rea"));
  const customers = D.returning && sales.customer_ids.length
    ? (() => { const ret = sales.customer_ids.filter((id) => D.returning.has(id)).length; return { total: sales.customer_ids.length, returning: ret, new: sales.customer_ids.length - ret }; })() : null;
  let staffing = null;
  if (D.staffDays?.days) {
    const days = new Map([...D.staffDays.days].map(([k, list]) => [k, brand === "all" ? list : list.filter((x) => (brand === "rea") === (x.type === "rea"))]));
    const rep = seasonReport(days, today); staffing = { staff: rep.staff, unassigned: rep.unassigned, by_month: rep.by_month };
  }
  const gscRea = D.rea?.gsc ?? null;
  const errors = { ...D.errors }, old = Date.now() - D.at >= TTL;
  const body = {
    window: w, basis, brand, today, brands: BRANDS, brand_split: brandSplit(curRows, prevRows, tours, { basis }),
    google: { configured: googleConfigured(), connected: !!S.conn, email: S.conn?.google_email ?? null, ga_name: S.conn?.ga_name ?? null, gsc_site: S.conn?.gsc_site ?? null, missing_table: !!S.missingTable, redirect_uri: redirectUri() },
    act_on: actOn({ owed, unassigned: upcomingUnassigned, email: mkt.email,
      ga: brand === "rea" ? null : mkt.ga, gsc: brand === "rea" ? null : mkt.gsc,
      gaRea: brand === "csr" || mkt.ga_rea?.error ? null : (mkt.ga_rea ?? null), gscRea: brand === "csr" ? null : gscRea }),
    payments, customers,
    sales: { ...sales, customer_ids: undefined, compare: compareTotals(sales.totals, prevRows.length ? last.totals : null), last_year_bookings: last.totals.bookings },
    upcoming, ga: brand === "rea" ? null : (mkt.ga ?? null), ga_rea: brand === "csr" ? null : (mkt.ga_rea ?? null), gsc: brand === "rea" ? null : (mkt.gsc ?? null), gsc_rea: brand === "csr" ? null : gscRea,
    sites: { csr: S.conn?.gsc_site ?? null, rea: D.rea?.site ?? null }, email: mkt.email ?? null, staffing, errors, refreshing: old, generated_at: new Date(D.at).toISOString(),
  };
  if (!Object.keys(errors).length && !old) cache.set(key, { at: D.at, body });
  return body;
}

export async function handleNumbers(deps, args) {
  const a = await (deps.requireManager ?? requireManager)(deps, args?.t); if (a.error) return a.error;
  return { status: 200, body: await computeNumbers(deps, args ?? {}) };
}

// Background warm-up (web process): the views people open most are ready before anyone taps. 6 am – 10 pm Mountain only.
let bigAt = 0;
export async function warmNumbers(deps, { now = new Date(), only = null } = {}) {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: GUIDE_TZ, hour: "numeric", hour12: false }).format(now));
  if (hour < 6 || hour >= 22) return 0;
  let n = 0;
  const big = only !== "small" && Date.now() - bigAt >= 3.75 * 3600e3;      // season + 28 days: first run of the day, then about every 4 h
  if (big) bigAt = Date.now();
  // "by ride" comes right after the same dates "by booking": payments, Google and emails are the same, so only the rides are read (Sean, 2026-12-28)
  const views = [...(only === "big" ? [] : [["7", "made"], ["7", "ride"], ["yesterday", "made"], ["yesterday", "ride"]]), ...(big ? [["28", "made"], ["season", "made"]] : [])];
  await background.run(true, async () => {
    for (const [range, basis] of views) {
      try { await computeNumbers(deps, { range, basis, brand: "all", fresh: true, freshShared: range === "7" && basis === "made", freshCommon: basis === "made" }); n++; } catch { /* next time */ }
    }
  });
  return n;
}
export const clearNumbersCache = () => { cache.clear(); windows.clear(); loading.clear(); lastYear.clear(); pays.clear(); bigAt = 0; shared.p = null; };
