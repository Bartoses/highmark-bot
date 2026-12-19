// numbersReport.js — the Guide app "Numbers" tab (managers): ONE place for sales, where bookings come from, website +
// Google, emails and guide workload, for one date range compared with the same time last year.
// Sean, 2026-12-19: "one source", date picker = Yesterday · 7 days · 28 days · Season to date · Custom; compare with the same
// time last year; count by the day a booking was MADE, with a switch to the RIDE date. Replaces the New tab, the Insights tab
// and Season → Report (their numbers overlapped).
import { newBookingItem, loadDays, seasonReport, requireManager, GUIDE_TZ } from "./guideApp.js";
import { localDate, addDays } from "./rideRecap.js";
import { bookingFacts, loadConnection, buildInsights, googleConfigured, redirectUri, accessToken, listSites, fetchGsc } from "./googleInsights.js";

export const RANGES = ["yesterday", "7", "28", "season", "custom"];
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
  } else if (range === "custom" && ISO.test(from ?? "") && ISO.test(to ?? "") && from <= to && daysBetween(from, to) <= 366) {
    cur = { start: from, end: to }; label = `${fmtShort(from)} – ${fmtShort(to)}`;
  } else { range = "7"; cur = { start: addDays(yday, -6), end: yday }; label = "Last 7 days"; }
  const rolling = ["yesterday", "7", "28"].includes(range);
  const prev = rolling ? { start: addDays(cur.start, -364), end: addDays(cur.end, -364) } : { start: shiftYear(cur.start), end: shiftYear(cur.end) };
  const span = (w) => (w.start === w.end ? fmt(w.start) : `${fmtShort(w.start)} – ${fmt(w.end)}`);
  return { range, label, cur, prev, days: daysBetween(cur.start, cur.end), cur_text: span(cur), prev_text: span(prev) };
}

// ── bookings in a window ─────────────────────────────────────────────────────
const COLS = "fareharbor_pk, company, status, start_at, end_at, customer_count, product_title, booked_at, booking_source, location, total_cents, total_paid_cents, updated_at, raw_payload, customers(name)";
async function loadRows(crm, field, w) {
  const fromIso = new Date(`${w.start}T00:00:00-07:00`).toISOString(), toIso = new Date(`${addDays(w.end, 1)}T00:00:00-07:00`).toISOString();
  const out = [];
  for (let off = 0; off < 8000; off += 1000) {
    const { data, error } = await crm.from("bookings").select(COLS).gte(field, fromIso).lt(field, toIso).order(field, { ascending: true }).range(off, off + 999);
    if (error) throw new Error("could not read bookings");
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}
const median = (a) => { const l = a.filter((x) => x != null).sort((x, y) => x - y); return l.length ? l[Math.floor(l.length / 2)] : null; };

// rows → the Sales + "where bookings come from" numbers. basis "made" groups days by booked_at, "ride" by start_at. Pure.
export function summarizeSales(rows, tours, { basis = "made", tz = GUIDE_TZ } = {}) {
  const items = [], cancelled = { bookings: 0, total_cents: 0 };
  for (const r of rows ?? []) {
    if (r.status === "rebooked") continue;                                  // the old half of a moved booking
    const it = newBookingItem(r, tours), f = bookingFacts(r);
    if (r.status === "cancelled") { cancelled.bookings++; cancelled.total_cents += it.total_cents; continue; }
    if (r.status !== "booked") continue;
    if (it.source && /colorado sled|rabbit ears/i.test(it.source.label ?? "")) it.source = { ...it.source, label: "Booked by staff" };   // our own "affiliate"
    items.push({ ...it, brand: brandOf(r), ref: f.ref, partner: f.partner, codes: f.codes, discount_cents: f.discount, lead: f.lead,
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
    items: items.sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))).slice(0, 150)
      .map(({ codes, discount_cents, lead, ref, partner, ...x }) => ({ ...x, codes })),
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
export function actOn({ owed = [], unassigned = [], ga = null, gsc = null, email = null }) {
  const out = [];
  if (owed.length) {
    const total = owed.reduce((n, x) => n + x.due_cents, 0);
    out.push({ tone: "money", text: `Collect ${money(total)} from ${owed.length} booking${owed.length === 1 ? "" : "s"} riding in the next 14 days`,
      detail: owed.slice(0, 4).map((x) => `${x.name ?? "Guest"} ${money(x.due_cents)} · ${fmtShort(x.ride_date)}`).join(" · ") });
  }
  if (unassigned.length) out.push({ tone: "staff", text: `${unassigned.length} tour${unassigned.length === 1 ? "" : "s"} in the next 7 days ${unassigned.length === 1 ? "has" : "have"} no guide yet`,
    detail: unassigned.slice(0, 4).map((x) => `${fmtShort(x.date)} ${x.label}`).join(" · "), date: unassigned[0].date });
  if (ga && !ga.purchases_tracked) out.push({ tone: "web", text: "Turn on FareHarbor's Google Analytics setting so the website numbers show which traffic books", detail: "FareHarbor dashboard → Settings → Integrations → Google Analytics" });
  const weak = ga?.landing?.filter((l) => l.sessions >= 30 && l.engaged_pct < 40).sort((a, b) => b.sessions - a.sessions)[0];
  if (weak) out.push({ tone: "web", text: `${weak.path} gets ${weak.sessions.toLocaleString("en-US")} visits but only ${weak.engaged_pct}% stay — check it on a phone`, detail: "Slow, unclear, or the wrong people landing there" });
  const near = gsc?.queries?.filter((q) => q.position > 4 && q.position <= 12 && q.impressions >= 50 && !/colorado sled|rabbit ears adv/i.test(q.key)).sort((a, b) => b.impressions - a.impressions)[0];
  if (near) out.push({ tone: "web", text: `"${near.key}" is searched ${near.impressions.toLocaleString("en-US")} times but you're at position ${near.position}`, detail: "A page or section that answers it well could move you into the top 3" });
  const rc = email?.kinds?.find((k) => k.kind === "Ride recaps");
  if (rc && rc.sent >= 3 && !rc.clicked) out.push({ tone: "email", text: `${rc.sent} ride recap emails, nobody clicked — add a group photo in the Guide app before 6 pm`, detail: "The email shows the photo the guide picks" });
  return out.slice(0, 5);
}

// ── GET /guide/api/numbers ───────────────────────────────────────────────────
const cache = new Map();
export async function handleNumbers(deps, { t, range = "7", from = null, to = null, basis = "made", brand = "all", fresh = false }) {
  const a = await (deps.requireManager ?? requireManager)(deps, t); if (a.error) return a.error;
  const now = deps.now ?? new Date();
  const today = localDate(now, GUIDE_TZ);
  const w = numbersWindow({ range, from, to, today });
  basis = basis === "ride" ? "ride" : "made";
  brand = brand === "csr" || brand === "rea" ? brand : "all";
  const key = `${w.cur.start}|${w.cur.end}|${basis}|${brand}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 10 * 60e3) return { status: 200, body: hit.body };

  const field = basis === "ride" ? "start_at" : "booked_at";
  const { conn, missingTable } = await loadConnection(deps.crm);
  const toursP = deps.crm.from("recap_tours").select("*").eq("client_id", "csr_rea").then((r) => (r.data ?? []).filter((x) => x.active !== false));
  const errors = {};
  const [curRows, prevRows, tours, nextRows, next7, mkt] = await Promise.all([
    loadRows(deps.crm, field, w.cur).catch((e) => { errors.sales = e.message; return []; }),
    loadRows(deps.crm, field, w.prev).catch(() => []),
    toursP,
    loadRows(deps.crm, "start_at", { start: today, end: addDays(today, 13) }).catch(() => []),
    loadDays(deps.crm, deps.db1, { from: today, to: addDays(today, 6) }).catch(() => null),
    buildInsights({ crm: deps.crm, conn, w: { cur: w.cur, prev: w.prev, days: w.days }, fresh, fetchImpl: deps.fetchImpl ?? globalThis.fetch }).catch((e) => ({ errors: { insights: e.message } })),
  ]);
  const mine = (rows) => (brand === "all" ? rows : rows.filter((r) => brandOf(r) === brand));
  const split = brandSplit(curRows, prevRows, tours, { basis });
  // Google search for Rabbit Ears' own site (Search Console has it; there's no REA Google Analytics on this account)
  let gscRea = null, reaSite = null;
  if (conn && googleConfigured() && !mkt.errors?.reconnect) {
    try {
      const fx = deps.fetchImpl ?? globalThis.fetch, token = await accessToken(conn, fx);
      reaSite = (await listSites(token, fx)).find((x) => /rabbitears/i.test(x)) ?? null;
      if (reaSite) gscRea = await fetchGsc(token, reaSite, { cur: w.cur, prev: w.prev, days: w.days }, fx);
    } catch { gscRea = null; }
  }
  const seasonEnd = (() => { const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)); return `${m >= 7 ? y + 1 : y}-04-30`; })();
  const restRows = mine(await loadRows(deps.crm, "start_at", { start: today, end: seasonEnd < today ? today : seasonEnd }).catch(() => []));
  const in7 = addDays(today, 6);
  const upcoming = {
    next7: summarizeSales(mine(nextRows).filter((r) => r.start_at && localDate(r.start_at, GUIDE_TZ) <= in7), tours, { basis: "ride" }).totals,
    rest_of_season: { ...summarizeSales(restRows, tours, { basis: "ride" }).totals, until: seasonEnd },
  };
  const sales = summarizeSales(mine(curRows), tours, { basis });
  const last = summarizeSales(mine(prevRows), tours, { basis });
  const owed = summarizeSales(mine(nextRows), tours, { basis: "ride" }).items.filter((x) => x.due_cents > 0).sort((a, b) => b.due_cents - a.due_cents);
  const upcomingUnassigned = (next7?.days ? toursWithoutGuide(next7.days) : []).filter((x) => brand === "all" || (brand === "rea") === (x.type === "rea"));
  let staffing = null;
  if (basis === "ride" && w.days <= 200) {
    try {
      const d = await loadDays(deps.crm, deps.db1, { from: w.cur.start, to: w.cur.end });
      if (brand !== "all") for (const [k, list] of d.days) d.days.set(k, list.filter((x) => (brand === "rea") === (x.type === "rea")));
      const rep = seasonReport(d.days, today); staffing = { staff: rep.staff, unassigned: rep.unassigned, by_month: rep.by_month }; }
    catch { staffing = null; }
  }
  Object.assign(errors, mkt.errors ?? {});
  const body = {
    window: w, basis, brand, today, brands: BRANDS, brand_split: split,
    google: { configured: googleConfigured(), connected: !!conn, email: conn?.google_email ?? null, ga_name: conn?.ga_name ?? null, gsc_site: conn?.gsc_site ?? null, missing_table: !!missingTable, redirect_uri: redirectUri() },
    act_on: actOn({ owed, unassigned: upcomingUnassigned, ga: brand === "rea" ? null : mkt.ga, gsc: brand === "rea" ? gscRea : mkt.gsc, email: mkt.email }),
    sales: { ...sales, compare: compareTotals(sales.totals, prevRows.length ? last.totals : null), last_year_bookings: last.totals.bookings },
    upcoming, ga: brand === "rea" ? null : (mkt.ga ?? null), gsc: brand === "rea" ? null : (mkt.gsc ?? null), gsc_rea: brand === "csr" ? null : gscRea,
    sites: { csr: conn?.gsc_site ?? null, rea: reaSite }, email: mkt.email ?? null, staffing, errors, generated_at: new Date().toISOString(),
  };
  if (!Object.keys(errors).length) cache.set(key, { at: Date.now(), body });
  return { status: 200, body };
}
export const clearNumbersCache = () => cache.clear();
