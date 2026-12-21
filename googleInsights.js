// googleInsights.js — Guide app "Insights" tab (managers only): website traffic (Google Analytics 4), Google search
// (Search Console), and our own data (bookings, emails, referral codes) side by side, with plain-English findings.
//
// Phase 1 (Sean, 2026-12-19): GA4 + Search Console + email + bookings. Google Ads / Meta / Business Profile come later.
// Access: "Sign in with Google" once (sean@coloradosledrentals.com). We keep only the REFRESH token, encrypted with
// AES-256-GCM (key derived from GUIDE_LINK_SECRET), in DB2 `google_connections` (db2_google_analytics.sql). The
// scopes are read-only except `adwords` (Google has no read-only Ads scope — we only ever call search/report endpoints).
//
// Env: GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET (OAuth client "Web application" in Google Cloud, redirect
// URI <PUBLIC_BASE_URL>/google/oauth/callback). Without them the tab shows the setup steps instead of failing.
import crypto from "node:crypto";
import { bookingDiscounts } from "./guideApp.js";

export const GOOGLE_SCOPES = [
  "openid", "email",
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/webmasters.readonly",
  "https://www.googleapis.com/auth/adwords",            // Phase 2 (Google Ads); asked now so Sean signs in only once
  "https://www.googleapis.com/auth/business.manage",    // Phase 4 (Business Profile)
];
const CLIENT_ID = () => (process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim() || null;
const CLIENT_SECRET = () => (process.env.GOOGLE_OAUTH_CLIENT_SECRET || "").trim() || null;
export const googleConfigured = () => !!(CLIENT_ID() && CLIENT_SECRET());
const baseUrl = () => (process.env.PUBLIC_BASE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "https://highmark-bot-production.up.railway.app")).replace(/\/+$/, "");
export const redirectUri = () => `${baseUrl()}/google/oauth/callback`;
const secret = () => (process.env.GUIDE_LINK_SECRET || process.env.EMAIL_TRACKING_SECRET || process.env.OUTBOUND_API_KEY || "").trim() || null;
export const INSIGHT_TZ = "America/Denver";

// ── token encryption + signed OAuth state (pure) ─────────────────────────────
const keyFor = (s) => crypto.createHash("sha256").update(`google-token|${s}`).digest();
export function encryptToken(plain, s = secret()) {
  if (!s || !plain) return null;
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", keyFor(s), iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}
export function decryptToken(box, s = secret()) {
  try {
    const [v, iv, tag, enc] = String(box ?? "").split(".");
    if (v !== "v1" || !s) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", keyFor(s), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
  } catch { return null; }
}
const stateSig = (body, s) => crypto.createHmac("sha256", s).update(`gstate:${body}`).digest("base64url").slice(0, 32);
export function signState({ phone, now = Date.now(), s = secret() }) {
  if (!s || !phone) return null;
  const body = Buffer.from(JSON.stringify({ p: phone, ts: now, n: crypto.randomBytes(6).toString("hex") })).toString("base64url");
  return `${body}.${stateSig(body, s)}`;
}
export function verifyState(state, { now = Date.now(), s = secret(), maxAgeMs = 15 * 60e3 } = {}) {
  if (!s || typeof state !== "string" || !state.includes(".")) return null;
  const [body, mac] = state.split(".");
  const want = stateSig(body, s);
  if (!mac || mac.length !== want.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  try { const j = JSON.parse(Buffer.from(body, "base64url").toString()); return now - j.ts <= maxAgeMs && now >= j.ts - 60e3 ? { phone: j.p } : null; } catch { return null; }
}
export function buildAuthUrl(state) {
  const q = new URLSearchParams({ client_id: CLIENT_ID(), redirect_uri: redirectUri(), response_type: "code", scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state, login_hint: "sean@coloradosledrentals.com" });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

// ── Google HTTP ──────────────────────────────────────────────────────────────
async function gfetch(fetchImpl, url, { token, body, method } = {}) {
  const res = await fetchImpl(url, { method: method ?? (body ? "POST" : "GET"), headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j?.error?.message || j?.error_description || `Google ${res.status}`); e.status = res.status; throw e; }
  return j;
}
export async function exchangeCode(code, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: CLIENT_ID(), client_secret: CLIENT_SECRET(), redirect_uri: redirectUri(), grant_type: "authorization_code" }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(j.error_description || j.error || "Google sign-in failed");
  let email = null;
  try { email = JSON.parse(Buffer.from(String(j.id_token).split(".")[1], "base64url").toString()).email ?? null; } catch { /* no id token */ }
  return { access_token: j.access_token, refresh_token: j.refresh_token ?? null, expires_in: j.expires_in, scope: j.scope ?? "", email };
}
const tokenCache = new Map();   // client_id → { token, exp }
export async function accessToken(conn, fetchImpl = globalThis.fetch) {
  const hit = tokenCache.get(conn.client_id);
  if (hit && hit.exp > Date.now() + 60e3) return hit.token;
  const refresh = decryptToken(conn.refresh_token_enc);
  if (!refresh) { const e = new Error("Google connection expired — sign in again"); e.reconnect = true; throw e; }
  const res = await fetchImpl("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: refresh, client_id: CLIENT_ID(), client_secret: CLIENT_SECRET(), grant_type: "refresh_token" }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) { const e = new Error(j.error === "invalid_grant" ? "Google access was removed or expired — sign in again" : (j.error_description || "Google token refresh failed")); e.reconnect = j.error === "invalid_grant"; throw e; }
  tokenCache.set(conn.client_id, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3000) * 1000 });
  return j.access_token;
}

// ── connection storage (DB2 google_connections) ──────────────────────────────
export async function loadConnection(crm, clientId = "csr_rea") {
  const { data, error } = await crm.from("google_connections").select("*").eq("client_id", clientId).maybeSingle();
  if (error) return { missingTable: /google_connections/.test(error.message || "") || error.code === "42P01" || error.code === "PGRST205", conn: null };
  return { conn: data ?? null };
}
export async function saveConnection(crm, row) {
  const { error } = await crm.from("google_connections").upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: "client_id" });
  if (error) throw new Error(`could not save the Google connection: ${error.message}`);
}

// ── listing what the account can see ─────────────────────────────────────────
export async function listProperties(token, fetchImpl = globalThis.fetch) {
  const j = await gfetch(fetchImpl, "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200", { token });
  return (j.accountSummaries ?? []).flatMap(a => (a.propertySummaries ?? []).map(p => ({ id: String(p.property).replace("properties/", ""), name: p.displayName, account: a.displayName })));
}
export async function listSites(token, fetchImpl = globalThis.fetch) {
  const j = await gfetch(fetchImpl, "https://www.googleapis.com/webmasters/v3/sites", { token });
  return (j.siteEntry ?? []).filter(x => x.permissionLevel !== "siteUnverifiedUser").map(x => x.siteUrl);
}
// Best guess when the account has several: the one that mentions coloradosledrentals.
export const pickDefault = (list, get = (x) => x) => list.find(x => /coloradosled/i.test(String(get(x)))) ?? list[0] ?? null;

// ── date windows (pure) ──────────────────────────────────────────────────────
const ymd = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: INSIGHT_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Last N full days (yesterday back), and the N days before that for comparison.
export function windows(days, now = new Date()) {
  const end = addDays(ymd(now), -1), start = addDays(end, -(days - 1));
  return { cur: { start, end }, prev: { start: addDays(start, -days), end: addDays(start, -1) }, days };
}

// ── GA4 reports ──────────────────────────────────────────────────────────────
// GA4 rows → [{dim1, dim2.., metric1..}] with numbers parsed. Pure.
export function gaRows(report) {
  const dims = (report?.dimensionHeaders ?? []).map(h => h.name), mets = (report?.metricHeaders ?? []).map(h => h.name);
  return (report?.rows ?? []).map(r => {
    const o = {};
    dims.forEach((n, i) => { o[n] = r.dimensionValues?.[i]?.value ?? ""; });
    mets.forEach((n, i) => { o[n] = Number(r.metricValues?.[i]?.value ?? 0) || 0; });
    return o;
  });
}
const M = (...names) => names.map(name => ({ name }));
const D = (...names) => names.map(name => ({ name }));
export function gaRequests(w) {
  const both = [{ startDate: w.cur.start, endDate: w.cur.end, name: "cur" }, { startDate: w.prev.start, endDate: w.prev.end, name: "prev" }];
  const cur = [{ startDate: w.cur.start, endDate: w.cur.end }];
  const core = M("sessions", "totalUsers", "newUsers", "engagedSessions", "keyEvents", "ecommercePurchases", "purchaseRevenue");
  return [
    [ // batch 1
      { dateRanges: both, metrics: core },
      { dateRanges: cur, dimensions: D("date"), metrics: M("sessions", "totalUsers", "ecommercePurchases"), orderBys: [{ dimension: { dimensionName: "date" } }], limit: 400 },
      { dateRanges: both, dimensions: D("sessionDefaultChannelGroup"), metrics: M("sessions", "engagedSessions", "keyEvents", "ecommercePurchases", "purchaseRevenue"), limit: 20 },
      { dateRanges: cur, dimensions: D("sessionSourceMedium"), metrics: M("sessions", "engagedSessions", "keyEvents", "ecommercePurchases", "purchaseRevenue"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: 15 },
      { dateRanges: cur, dimensions: D("landingPage"), metrics: M("sessions", "engagedSessions", "keyEvents", "ecommercePurchases"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: 12 },
    ],
    [ // batch 2
      { dateRanges: cur, dimensions: D("deviceCategory"), metrics: M("sessions", "ecommercePurchases"), limit: 5 },
      { dateRanges: cur, dimensions: D("region", "city"), metrics: M("sessions", "ecommercePurchases"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: 12 },
      { dateRanges: cur, dimensions: D("sessionCampaignName", "sessionSourceMedium"), metrics: M("sessions", "keyEvents", "ecommercePurchases", "purchaseRevenue"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: 15 },
      { dateRanges: cur, dimensions: D("eventName"), metrics: M("eventCount"), orderBys: [{ metric: { metricName: "eventCount" }, desc: true }], limit: 25 },
      { dateRanges: cur, dimensions: D("pagePath"), metrics: M("screenPageViews", "totalUsers"), orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }], limit: 12 },
    ],
  ];
}
const pct = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null);
const sumBy = (rows, k) => rows.reduce((n, r) => n + (r[k] || 0), 0);
// Split a two-range report (GA adds a "dateRange" dimension) into cur/prev rows.
const split = (rows) => ({ cur: rows.filter(r => r.dateRange === "cur" || r.dateRange === "date_range_0"), prev: rows.filter(r => r.dateRange === "prev" || r.dateRange === "date_range_1") });

export function shapeGa(b1, b2) {
  const [rTot, rDaily, rCh, rSrc, rLand] = (b1?.reports ?? []).map(gaRows);
  const [rDev, rGeo, rCamp, rEv, rPages] = (b2?.reports ?? []).map(gaRows);
  const tot = split(rTot ?? []);
  const t = (rows) => rows[0] ?? {};
  const c = t(tot.cur), p = t(tot.prev);
  const totals = {};
  for (const k of ["sessions", "totalUsers", "newUsers", "engagedSessions", "keyEvents", "ecommercePurchases", "purchaseRevenue"]) totals[k] = { cur: c[k] || 0, prev: p[k] || 0, change_pct: pct(c[k] || 0, p[k] || 0) };
  totals.engagementRate = { cur: c.sessions ? Math.round((1000 * (c.engagedSessions || 0)) / c.sessions) / 10 : null, prev: p.sessions ? Math.round((1000 * (p.engagedSessions || 0)) / p.sessions) / 10 : null };
  const ch = split(rCh ?? []);
  const prevCh = new Map(ch.prev.map(r => [r.sessionDefaultChannelGroup, r]));
  const channels = ch.cur.map(r => ({ name: r.sessionDefaultChannelGroup || "(other)", sessions: r.sessions, prev: prevCh.get(r.sessionDefaultChannelGroup)?.sessions ?? 0,
    change_pct: pct(r.sessions, prevCh.get(r.sessionDefaultChannelGroup)?.sessions ?? 0), engaged_pct: r.sessions ? Math.round((100 * r.engagedSessions) / r.sessions) : 0,
    purchases: r.ecommercePurchases, revenue: r.purchaseRevenue, key_events: r.keyEvents })).sort((a, b) => b.sessions - a.sessions);
  const events = (rEv ?? []).map(r => ({ name: r.eventName, count: r.eventCount }));
  const purchasesTracked = totals.ecommercePurchases.cur > 0 || events.some(e => e.name === "purchase" && e.count > 0);
  return {
    totals, purchases_tracked: purchasesTracked,
    daily: (rDaily ?? []).map(r => ({ date: `${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6, 8)}`, sessions: r.sessions, users: r.totalUsers, purchases: r.ecommercePurchases })),
    channels,
    sources: (rSrc ?? []).map(r => ({ name: r.sessionSourceMedium, sessions: r.sessions, engaged_pct: r.sessions ? Math.round((100 * r.engagedSessions) / r.sessions) : 0, purchases: r.ecommercePurchases, revenue: r.purchaseRevenue, key_events: r.keyEvents })),
    landing: (rLand ?? []).map(r => ({ path: r.landingPage || "/", sessions: r.sessions, engaged_pct: r.sessions ? Math.round((100 * r.engagedSessions) / r.sessions) : 0, purchases: r.ecommercePurchases, key_events: r.keyEvents })),
    pages: (rPages ?? []).map(r => ({ path: r.pagePath, views: r.screenPageViews, users: r.totalUsers })),
    devices: (rDev ?? []).map(r => ({ name: r.deviceCategory, sessions: r.sessions, purchases: r.ecommercePurchases })),
    places: (rGeo ?? []).filter(r => r.city && r.city !== "(not set)").map(r => ({ name: `${r.city}, ${r.region}`, sessions: r.sessions, purchases: r.ecommercePurchases })),
    campaigns: (rCamp ?? []).filter(r => r.sessionCampaignName && !/^\((not set|direct|organic|referral)\)$/.test(r.sessionCampaignName))
      .map(r => ({ name: r.sessionCampaignName, source: r.sessionSourceMedium, sessions: r.sessions, purchases: r.ecommercePurchases, revenue: r.purchaseRevenue, key_events: r.keyEvents })),
    events,
  };
}
export async function fetchGa(token, propertyId, w, fetchImpl = globalThis.fetch) {
  const [q1, q2] = gaRequests(w);
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:batchRunReports`;
  const [b1, b2, rt] = await Promise.all([
    gfetch(fetchImpl, url, { token, body: { requests: q1 } }),
    gfetch(fetchImpl, url, { token, body: { requests: q2 } }),
    gfetch(fetchImpl, `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runRealtimeReport`, { token, body: { metrics: [{ name: "activeUsers" }] } }).catch(() => null),
  ]);
  return { ...shapeGa(b1, b2), active_now: rt ? Number(rt.rows?.[0]?.metricValues?.[0]?.value ?? 0) : null };
}

// ── Search Console ───────────────────────────────────────────────────────────
export function shapeGsc(tot, prevTot, queries, pages) {
  const one = (j) => { const r = j?.rows?.[0] ?? {}; return { clicks: r.clicks || 0, impressions: r.impressions || 0, ctr: r.ctr || 0, position: r.position || 0 }; };
  const c = one(tot), p = one(prevTot);
  const row = (r) => ({ key: r.keys?.[0] ?? "", clicks: r.clicks || 0, impressions: r.impressions || 0, ctr: Math.round((r.ctr || 0) * 1000) / 10, position: Math.round((r.position || 0) * 10) / 10 });
  return {
    totals: { clicks: { cur: c.clicks, prev: p.clicks, change_pct: pct(c.clicks, p.clicks) }, impressions: { cur: c.impressions, prev: p.impressions, change_pct: pct(c.impressions, p.impressions) },
      ctr: Math.round(c.ctr * 1000) / 10, position: Math.round(c.position * 10) / 10, prev_position: Math.round(p.position * 10) / 10 },
    queries: (queries?.rows ?? []).map(row), pages: (pages?.rows ?? []).map(r => ({ ...row(r), key: String(row(r).key).replace(/^https?:\/\/[^/]+/, "") || "/" })),
  };
}
export async function fetchGsc(token, site, w, fetchImpl = globalThis.fetch) {
  // Search Console data lags ~2-3 days; the same window is used anyway (the last days just read low).
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const q = (range, extra = {}) => gfetch(fetchImpl, url, { token, body: { startDate: range.start, endDate: range.end, dataState: "all", ...extra } });
  const [tot, prev, queries, pages] = await Promise.all([q(w.cur), q(w.prev), q(w.cur, { dimensions: ["query"], rowLimit: 25 }), q(w.cur, { dimensions: ["page"], rowLimit: 10 })]);
  return shapeGsc(tot, prev, queries, pages);
}

// ── our own data: bookings, emails, referral codes ───────────────────────────
const localDay = (iso) => (iso ? ymd(new Date(iso)) : null);
const inRange = (d, r) => d && d >= r.start && d <= r.end;
// FareHarbor rows: the website button that led to the booking (online_booking_references) + discount codes used. Pure.
export function bookingFacts(row) {
  const fh = String(row.fareharbor_pk ?? "").startsWith("#");
  const raw = row.raw_payload?.booking ?? row.raw_payload ?? {};
  const total = fh ? (Number(raw.receipt_total) || 0) : (Number(row.total_cents) || 0);
  const disc = fh ? bookingDiscounts(raw) : [];
  const codes = disc.map(d => d.label);
  const discount = disc.reduce((n, d) => n + d.cents, 0);
  const lead = row.start_at && row.booked_at ? Math.max(0, Math.round((Date.parse(row.start_at) - Date.parse(row.booked_at)) / 864e5)) : null;
  const aff0 = String(raw.affiliate_company?.name ?? "").trim(), aff = /colorado sled|rabbit ears/i.test(aff0) ? "" : aff0;   // our own "affiliate" = staff-made
  const ref = String(raw.online_booking_references ?? "").trim().replace(/^https?:\/\//, "").slice(0, 40);
  const source = !fh ? `Polaris (${row.booking_source || "other"})` : aff ? "Partner / agency" : ref ? "Website" : (raw.payments ?? []).some(p => p?.type === "in-store") ? "In store / phone" : "FareHarbor direct";
  return { fh, total, codes: [...new Set(codes)], ref: fh && !aff ? ref || null : null, source, partner: aff || null, booked: localDay(row.booked_at), pax: Number(row.customer_count) || 0, discount, lead };
}
export function summarizeBookings(rows, w) {
  const live = (rows ?? []).filter(r => r.status === "booked" || r.status === "cancelled").map(r => ({ ...bookingFacts(r), status: r.status, brand: /rabbitears/i.test(String(r.company ?? "")) ? "REA" : "CSR" }));
  const pick = (range) => live.filter(x => x.status === "booked" && inRange(x.booked, range));
  const cur = pick(w.cur), prev = pick(w.prev);
  const group = (arr, key) => {
    const m = new Map();
    for (const x of arr) for (const k of [].concat(key(x) ?? [])) { const g = m.get(k) ?? m.set(k, { key: k, bookings: 0, revenue_cents: 0 }).get(k); g.bookings++; g.revenue_cents += x.total; }
    return [...m.values()].sort((a, b) => b.revenue_cents - a.revenue_cents || b.bookings - a.bookings);
  };
  const rev = (a) => a.reduce((n, x) => n + x.total, 0);
  const daily = new Map();
  for (const x of cur) { const g = daily.get(x.booked) ?? daily.set(x.booked, { date: x.booked, bookings: 0, revenue_cents: 0 }).get(x.booked); g.bookings++; g.revenue_cents += x.total; }
  return {
    totals: { bookings: { cur: cur.length, prev: prev.length, change_pct: pct(cur.length, prev.length) }, revenue_cents: { cur: rev(cur), prev: rev(prev), change_pct: pct(rev(cur), rev(prev)) },
      riders: cur.reduce((n, x) => n + x.pax, 0), discount_cents: cur.reduce((n, x) => n + x.discount, 0),
      lead_days_median: (() => { const l = cur.map(x => x.lead).filter(x => x != null).sort((a, b) => a - b); return l.length ? l[Math.floor(l.length / 2)] : null; })(),
      same_week_pct: (() => { const l = cur.filter(x => x.lead != null); return l.length ? Math.round((100 * l.filter(x => x.lead <= 7).length) / l.length) : null; })() },
    by_source: group(cur, x => x.source),
    by_brand: group(cur, x => x.brand),
    website_buttons: group(cur.filter(x => x.ref), x => x.ref),
    codes: group(cur.filter(x => x.codes.length), x => x.codes),
    partners: group(cur.filter(x => x.partner), x => x.partner),
    daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}
// email_sends rows (category, status, sent_at, opened_at, clicked_at, campaign_id, subject). Pure.
export function summarizeEmail(rows, w) {
  const sent = (rows ?? []).filter(r => r.status === "sent" && inRange(localDay(r.sent_at), w.cur) && !/^\[TEST\]/.test(String(r.subject ?? "")));
  const by = new Map();
  for (const r of sent) {
    const kind = r.category === "recap" ? "Ride recaps" : r.category === "marketing" ? "Newsletters" : r.category === "transactional" ? "Booking emails" : (r.category || "Other");
    const g = by.get(kind) ?? by.set(kind, { kind, sent: 0, opened: 0, clicked: 0, bounced: 0, campaigns: new Set() }).get(kind);
    g.sent++; if (r.opened_at) g.opened++; if (r.clicked_at) g.clicked++; if (r.bounced_at) g.bounced++;
    if (r.campaign_id) g.campaigns.add(r.campaign_id);
  }
  const list = [...by.values()].map(g => ({ kind: g.kind, sent: g.sent, opened: g.opened, clicked: g.clicked, bounced: g.bounced,
    click_pct: g.sent ? Math.round((1000 * g.clicked) / g.sent) / 10 : 0, campaigns: g.campaigns.size }))
    .sort((a, b) => b.sent - a.sent);
  return { kinds: list, sent: sent.length, clicked: sent.filter(r => r.clicked_at).length };
}

// ── plain-English findings (pure) ────────────────────────────────────────────
const n0 = (x) => Math.round(x).toLocaleString("en-US");
const $0 = (c) => `$${n0((c || 0) / 100)}`;
const chg = (p) => (p == null ? "" : p > 0 ? `up ${Math.round(p)}%` : p < 0 ? `down ${Math.abs(Math.round(p))}%` : "flat");
export function buildFindings({ ga, gsc, bookings, email, days }) {
  const out = [];
  const span = days === 7 ? "this week" : `in the last ${days} days`, vs = days === 7 ? "the week before" : `the ${days} days before`;
  if (ga) {
    const s = ga.totals.sessions;
    if (s.prev) out.push({ tone: s.change_pct >= 0 ? "good" : "watch", text: `${n0(s.cur)} website visits ${span}, ${chg(s.change_pct)} on ${vs}.` });
    const movers = ga.channels.filter(c => c.prev >= 20 && Math.abs(c.change_pct ?? 0) >= 25).sort((a, b) => Math.abs(b.sessions - b.prev) - Math.abs(a.sessions - a.prev));
    if (movers[0]) out.push({ tone: movers[0].change_pct > 0 ? "good" : "watch", text: `${movers[0].name} traffic is ${chg(movers[0].change_pct)} (${n0(movers[0].prev)} → ${n0(movers[0].sessions)} visits).` });
    const mob = ga.devices.find(d => d.name === "mobile"), all = sumBy(ga.devices, "sessions");
    if (mob && all) out.push({ tone: "info", text: `${Math.round((100 * mob.sessions) / all)}% of visitors are on a phone — check new pages and ads on a phone first.` });
    const weak = ga.landing.filter(l => l.sessions >= 30 && l.engaged_pct < 40).sort((a, b) => b.sessions - a.sessions)[0];
    if (weak) out.push({ tone: "watch", text: `${weak.path} gets ${n0(weak.sessions)} visits but only ${weak.engaged_pct}% stick around — worth a look (slow, unclear, or the wrong people landing there).` });
    if (!ga.purchases_tracked) out.push({ tone: "watch", text: "Google Analytics isn't seeing FareHarbor bookings yet, so it can't say which traffic books. Turn on FareHarbor's Google Analytics 4 setting (FareHarbor dashboard → Settings → Integrations → Google Analytics) so purchases show here." });
  }
  if (gsc) {
    const top = gsc.queries.find(q => !/colorado sled|rabbit ears adv/i.test(q.key));
    if (top) out.push({ tone: "info", text: `Top Google search that isn't your name: "${top.key}" — ${n0(top.clicks)} clicks, average position ${top.position}.` });
    const near = gsc.queries.filter(q => q !== top && q.position > 4 && q.position <= 12 && q.impressions >= 50).sort((a, b) => b.impressions - a.impressions)[0];
    if (near) out.push({ tone: "idea", text: `"${near.key}" is seen ${n0(near.impressions)} times but you're at position ${near.position}. A page or section that answers it well could move you into the top 3.` });
  }
  if (bookings) {
    const b = bookings.totals;
    out.push({ tone: (b.bookings.change_pct ?? 0) >= 0 ? "good" : "watch", text: `${n0(b.bookings.cur)} bookings made ${span} (${$0(b.revenue_cents.cur)})${b.bookings.prev ? `, ${chg(b.bookings.change_pct)} on ${vs}` : ""}.` });
    const btn = bookings.website_buttons[0];
    if (btn) out.push({ tone: "info", text: `Website button that booked the most: "${btn.key}" — ${btn.bookings} booking${btn.bookings === 1 ? "" : "s"}, ${$0(btn.revenue_cents)}.` });
    const code = bookings.codes[0];
    if (code) out.push({ tone: "info", text: `Most-used discount code: ${code.key} on ${code.bookings} booking${code.bookings === 1 ? "" : "s"} (${$0(code.revenue_cents)} booked).` });
    if (ga && ga.totals.sessions.cur && b.bookings.cur) out.push({ tone: "info", text: `About 1 booking for every ${n0(ga.totals.sessions.cur / b.bookings.cur)} website visits (all booking sources counted).` });
  }
  if (email?.sent) {
    const nl = email.kinds.find(k => k.kind === "Newsletters");
    if (nl && nl.sent >= 20) out.push({ tone: "info", text: `${n0(nl.sent)} newsletter emails sent${nl.campaigns > 1 ? ` (${nl.campaigns} sends)` : ""}; ${n0(nl.clicked)} people clicked (${nl.click_pct}%).` });
    const rc = email.kinds.find(k => k.kind === "Ride recaps");
    if (rc) out.push({ tone: rc.clicked ? "good" : "info", text: `${rc.sent} ride recap email${rc.sent === 1 ? "" : "s"} sent, ${rc.clicked} clicked a link${rc.sent >= 5 ? ` (${rc.click_pct}%)` : ""}. Photos added in the Guide app make people click.` });
  }
  return out.slice(0, 10);
}

// ── morning text: the few insights worth a text (pure) ───────────────────────
// Company-wide numbers — the briefing only adds this for unscoped manager/owner/marketing recipients.
const k$ = (c) => { const d = (c || 0) / 100; return d >= 10000 ? `$${(d / 1000).toFixed(1).replace(/\.0$/, "")}k` : `$${n0(d)}`; };
const arrow = (p) => (p == null ? "" : p > 0 ? ` (▲${Math.round(p)}% vs prior wk)` : p < 0 ? ` (▼${Math.abs(Math.round(p))}% vs prior wk)` : " (flat vs prior wk)");
export function formatInsightsForSms(r) {
  if (!r) return null;
  const lines = [];
  const B = r.bookings, A = r.ga, Q = r.gsc, E = r.email;
  if (B?.totals?.bookings?.cur) lines.push(`• ${B.totals.bookings.cur} bookings made, ${k$(B.totals.revenue_cents.cur)}${arrow(B.totals.revenue_cents.change_pct)}`);
  if (A?.totals?.sessions?.cur) {
    const mv = [...(A.channels ?? [])].filter(c => c.prev >= 20 && Math.abs(c.change_pct ?? 0) >= 25).sort((a, b) => Math.abs(b.sessions - b.prev) - Math.abs(a.sessions - a.prev))[0];
    lines.push(`• Website: ${n0(A.totals.sessions.cur)} visits${arrow(A.totals.sessions.change_pct)}${mv ? `; ${mv.name} ${mv.change_pct > 0 ? "▲" : "▼"}${Math.abs(Math.round(mv.change_pct))}%` : ""}`);
  }
  if (B?.totals?.lead_days_median != null && B.totals.bookings.cur >= 5) lines.push(`• Booked a median ${B.totals.lead_days_median} days ahead; ${B.totals.same_week_pct}% for the coming week`);
  const btn = B?.website_buttons?.[0];
  if (btn) lines.push(`• Top website button: "${btn.key}" → ${btn.bookings} booking${btn.bookings === 1 ? "" : "s"}, ${k$(btn.revenue_cents)}`);
  const code = B?.codes?.find(c => !/^unused|^discount\b/i.test(c.key)) ;
  if (code) lines.push(`• Discounts: ${k$(B.totals.discount_cents)} given; top code ${code.key} (${code.bookings} booking${code.bookings === 1 ? "" : "s"})`);
  const partner = B?.partners?.[0];
  if (partner) lines.push(`• Partners: ${partner.key} ${partner.bookings} booking${partner.bookings === 1 ? "" : "s"}, ${k$(partner.revenue_cents)}`);
  const q = Q?.queries?.find(x => !/colorado sled|rabbit ears adv/i.test(x.key));
  if (q) lines.push(`• Top Google search: "${q.key}" (${n0(q.clicks)} clicks, pos ${q.position})`);
  const rc = E?.kinds?.find(k => k.kind === "Ride recaps"), nl = E?.kinds?.find(k => k.kind === "Newsletters");
  const em = [rc && rc.sent ? `${rc.sent} ride recaps, ${rc.clicked} clicked` : null, nl && nl.sent >= 20 ? `newsletter ${nl.click_pct}% clicked` : null].filter(Boolean);
  if (em.length) lines.push(`• Email: ${em.join(" · ")}${rc && rc.sent && !rc.clicked ? " (guide photos get clicks)" : ""}`);
  if (A && !A.purchases_tracked) lines.push("• GA can't see FareHarbor bookings yet: turn on FH's GA4 setting");
  if (!lines.length) return null;
  return ["📈 INSIGHTS (last 7 days)", ...lines.slice(0, 6), "More: Guide app → Insights"].join("\n");
}
// Briefing helpers: never throw, never slow the text by more than ~8 s.
export async function insightsReportForBriefing(crm, { now = new Date() } = {}) {
  if (!crm) return null;
  try {
    const { conn } = await loadConnection(crm);
    return await Promise.race([buildInsights({ crm, conn, days: 7, now }), new Promise((res) => setTimeout(() => res(null), 8000))]);
  } catch { return null; }
}
export async function insightsForBriefing(crm, opts = {}) {
  return formatInsightsForSms(await insightsReportForBriefing(crm, opts));
}

// Rabbit Ears' GA4 property: the one on the connected account named "Rabbit Ears…" that isn't the main (CSR) property. Cached 6 h.
const reaProps = new Map();
export function pickReaProperty(props, mainId) {
  return (props ?? []).find((p) => /rabbit\s*ears/i.test(`${p.name}`) && String(p.id) !== String(mainId ?? "")) ?? null;
}
async function reaProperty(token, conn, fetchImpl) {
  const k = `${conn?.client_id ?? "-"}|${conn?.ga_property ?? ""}`, hit = reaProps.get(k);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.p;
  const p = pickReaProperty(await listProperties(token, fetchImpl), conn?.ga_property);
  reaProps.set(k, { at: Date.now(), p });
  return p;
}

// ── the report (cached 30 min per window) ────────────────────────────────────
const cache = new Map();
// w (optional): { cur:{start,end}, prev:{start,end}, days } — any window + comparison (the Numbers tab passes same-time-last-year).
export async function buildInsights({ crm, conn, days = 7, w = null, now = new Date(), fetchImpl = globalThis.fetch, fresh = false }) {
  const custom = !!w;
  w = w ?? windows(days, now);
  days = w.days ?? days;
  const key = `${conn?.client_id ?? "-"}|${conn?.ga_property ?? ""}|${conn?.gsc_site ?? ""}|${w.cur.start}|${w.cur.end}|${w.prev.start}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 30 * 60e3) return hit.data;
  const errors = {};
  const fromIso = new Date(`${w.prev.start}T00:00:00-07:00`).toISOString();
  const [bk, em] = await Promise.all([
    custom ? Promise.resolve({ data: null, skipped: true })     // the Numbers tab does its own sales numbers
      : crm.from("bookings").select("fareharbor_pk, company, status, booked_at, start_at, customer_count, total_cents, booking_source, raw_payload").gte("booked_at", fromIso).limit(5000),
    crm.from("email_sends").select("category, status, sent_at, opened_at, clicked_at, bounced_at, subject, campaign_id").gte("sent_at", new Date(`${w.cur.start}T00:00:00-07:00`).toISOString()).limit(20000),
  ]);
  if (bk.error) errors.bookings = "could not read bookings";
  if (em.error) errors.email = "could not read email results";
  const bookings = bk.error || bk.skipped ? null : summarizeBookings(bk.data, w);
  const email = em.error ? null : summarizeEmail(em.data, w);
  let ga = null, gsc = null, gaRea = null;
  if (conn && googleConfigured()) {
    let token = null;
    try { token = await accessToken(conn, fetchImpl); } catch (e) { errors.google = e.message; if (e.reconnect) errors.reconnect = true; }
    if (token) {
      const [g, s, r] = await Promise.allSettled([
        conn.ga_property ? fetchGa(token, conn.ga_property, w, fetchImpl) : Promise.resolve(null),
        conn.gsc_site ? fetchGsc(token, conn.gsc_site, w, fetchImpl) : Promise.resolve(null),
        // Rabbit Ears' own GA4 property (tag added 2026-12-21) — found by name on the same Google account
        reaProperty(token, conn, fetchImpl).then((p) => (p ? fetchGa(token, p.id, w, fetchImpl).then((x) => ({ ...x, property: p.id, name: p.name })) : null)),
      ]);
      if (g.status === "fulfilled") ga = g.value; else errors.analytics = g.reason?.message ?? "Google Analytics failed";
      if (s.status === "fulfilled") gsc = s.value; else errors.search = s.reason?.message ?? "Search Console failed";
      if (r.status === "fulfilled") gaRea = r.value; else gaRea = { error: r.reason?.message ?? "Rabbit Ears Google Analytics failed" };   // never blocks the rest
    }
  }
  const data = { days, window: w, generated_at: new Date().toISOString(), ga, ga_rea: gaRea, gsc, bookings, email, findings: buildFindings({ ga, gsc, bookings, email, days }), errors };
  if (!Object.keys(errors).length) cache.set(key, { at: Date.now(), data });
  return data;
}
export const clearInsightsCache = () => { cache.clear(); tokenCache.clear(); reaProps.clear(); };

// ── Guide app handlers (managers only; deps.requireManager does the auth) ────
export async function handleInsights(deps, { t, days = 7, fresh = false }) {
  const a = await deps.requireManager(deps, t); if (a.error) return a.error;
  const n = [7, 28, 90].includes(Number(days)) ? Number(days) : 7;
  const { conn, missingTable } = await loadConnection(deps.crm);
  const google = { configured: googleConfigured(), connected: !!conn, email: conn?.google_email ?? null, ga_property: conn?.ga_property ?? null, ga_name: conn?.ga_name ?? null,
    gsc_site: conn?.gsc_site ?? null, missing_table: !!missingTable, redirect_uri: redirectUri() };
  const report = await buildInsights({ crm: deps.crm, conn, days: n, fresh: !!fresh, fetchImpl: deps.fetchImpl ?? globalThis.fetch });
  return { status: 200, body: { google, ...report } };
}
export async function handleGoogleConnect(deps, { t }) {
  const a = await deps.requireManager(deps, t); if (a.error) return a.error;
  if (!googleConfigured()) return { status: 400, body: { error: "Google sign-in isn't set up yet (GOOGLE_OAUTH_CLIENT_ID / SECRET)." } };
  const state = signState({ phone: a.me.phone });
  if (!state) return { status: 500, body: { error: "Missing link secret" } };
  return { status: 200, body: { url: buildAuthUrl(state) } };
}
const page = (title, msg) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font:17px -apple-system,system-ui,sans-serif;max-width:480px;margin:40px auto;padding:0 16px;color:#1f2a24"><h1 style="font-size:22px">${title}</h1><p>${msg}</p>
<p><a href="/guide" style="display:inline-block;background:#1f4d3a;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none">Back to the Guide app</a></p></body>`;
const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// GET /google/oauth/callback?code&state → html
export async function handleGoogleCallback(deps, { code, state, error }) {
  if (error) return { status: 200, html: page("Google not connected", `Google said: ${escHtml(error)}. Nothing was changed.`) };
  const st = verifyState(state);
  if (!st || !code) return { status: 400, html: page("Link expired", "That sign-in link is old or wasn't started from the Guide app. Open Insights and tap Connect Google again.") };
  try {
    const tok = await exchangeCode(code, deps.fetchImpl ?? globalThis.fetch);
    const { conn: prev } = await loadConnection(deps.crm);
    const refresh = tok.refresh_token ?? decryptToken(prev?.refresh_token_enc);
    if (!refresh) return { status: 400, html: page("Almost", "Google didn't hand over offline access. Remove “Highmark” at myaccount.google.com/permissions, then connect again.") };
    let props = [], sites = [];
    try { props = await listProperties(tok.access_token, deps.fetchImpl ?? globalThis.fetch); } catch { /* no GA access */ }
    try { sites = await listSites(tok.access_token, deps.fetchImpl ?? globalThis.fetch); } catch { /* no GSC access */ }
    const p = props.find(x => x.id === prev?.ga_property) ?? pickDefault(props, x => `${x.name} ${x.account}`);
    const site = sites.includes(prev?.gsc_site) ? prev.gsc_site : pickDefault(sites);
    await saveConnection(deps.crm, { client_id: "csr_rea", google_email: tok.email, scopes: tok.scope, refresh_token_enc: encryptToken(refresh),
      ga_property: p?.id ?? null, ga_name: p ? `${p.name}` : null, gsc_site: site ?? null, connected_by: st.phone, connected_at: new Date().toISOString() });
    clearInsightsCache();
    return { status: 200, html: page("Google connected ✓", `Signed in as ${escHtml(tok.email ?? "your Google account")}. ${p ? `Analytics: ${escHtml(p.name)}.` : "No Google Analytics property found on this account."} ${site ? `Search Console: ${escHtml(site)}.` : "No Search Console site found."} Open Insights in the Guide app.`) };
  } catch (e) {
    return { status: 500, html: page("Google not connected", escHtml(e.message)) };
  }
}
// POST /guide/api/google/settings { t, ga_property?, gsc_site?, disconnect? }  → also returns the choices
export async function handleGoogleSettings(deps, { t, ga_property, gsc_site, disconnect = false, list = false }) {
  const a = await deps.requireManager(deps, t); if (a.error) return a.error;
  const { conn } = await loadConnection(deps.crm);
  if (!conn) return { status: 400, body: { error: "Google isn't connected" } };
  if (disconnect) {
    await deps.crm.from("google_connections").delete().eq("client_id", "csr_rea");
    clearInsightsCache();
    return { status: 200, body: { ok: true, disconnected: true } };
  }
  const token = await accessToken(conn, deps.fetchImpl ?? globalThis.fetch);
  const fx = deps.fetchImpl ?? globalThis.fetch;
  const [props, sites] = await Promise.all([listProperties(token, fx).catch(() => []), listSites(token, fx).catch(() => [])]);
  if (list) return { status: 200, body: { properties: props, sites, ga_property: conn.ga_property, gsc_site: conn.gsc_site } };
  const patch = {};
  if (ga_property !== undefined) { const p = props.find(x => x.id === String(ga_property)); if (!p) return { status: 400, body: { error: "Unknown Analytics property" } }; patch.ga_property = p.id; patch.ga_name = p.name; }
  if (gsc_site !== undefined) { if (!sites.includes(gsc_site)) return { status: 400, body: { error: "Unknown Search Console site" } }; patch.gsc_site = gsc_site; }
  await saveConnection(deps.crm, { ...conn, ...patch });
  clearInsightsCache();
  return { status: 200, body: { ok: true, ...patch } };
}
