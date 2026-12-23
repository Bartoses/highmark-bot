// emailResults.js — Numbers → Emails → "What guests did after the email" (managers). Sean, 2026-12-23: "do we know for sure no clicks,
// and did they make it to the website or do anything". One line per ride recap sent in the period: buttons clicked (our own click
// tracking, scanners left out), whether they opened their photo page, and whether they booked again.
// Honest limits, said on the page: replies, reviews actually written, and a friend booking without the shared link can't be seen.
import { requireManager, GUIDE_TZ } from "./guideApp.js";
import { numbersWindow, brandOf } from "./numbersReport.js";
import { localDate, addDays } from "./rideRecap.js";
import { lastName } from "./mpwrWaivers.js";

const BUTTONS = { "google-review": "Google review", "see-photos": "Photos", "share-sms": "Share the code", "share-social": "Post on Instagram", "book-next": "Book again",
  newsletter: "Newsletter sign-up", "follow-instagram": "Instagram", "follow-facebook": "Facebook" };
export function buttonLabel(url) {
  let u; try { u = new URL(url); } catch { return "A link"; }
  if (/^\/r\/photos/.test(u.pathname)) return "Photos";
  const c = u.searchParams.get("utm_content") ?? "";
  return BUTTONS[c] ?? (/^merch/.test(c) ? "Merch" : /^\/r\/ride/.test(u.pathname) ? "Ride page" : u.hostname.replace(/^www\./, ""));
}
const digits = (p) => { const d = String(p ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : null; };
const lower = (s) => String(s ?? "").trim().toLowerCase() || null;
const person = (b) => ({ email: lower(b?.contact?.email), phone: digits(b?.contact?.phone), last: lastName(b?.contact?.name) });
// Same email or phone AND the same last name: an agency's address is on many guests' bookings, so an address alone proves nothing.
const same = (a, b) => !!a.last && a.last === b.last && ((a.email && a.email === b.email) || (a.phone && a.phone === b.phone));

// sends: email_sends rows · logs: recap_log rows · clicks: email_events (human clicks) · rides: bookings the recaps were about ·
// later: bookings made since the first of these emails. Booking rows are { fareharbor_pk, company, status, booked_at, start_at, contact, item, total, refs }. Pure.
export function summarizeAfter({ sends = [], logs = [], clicks = [], rides = [], later = [] }, { brand = "all", tz = GUIDE_TZ } = {}) {
  const ride = new Map(rides.map((r) => [r.fareharbor_pk, r])), pksOf = new Map(), byClick = new Map();
  for (const l of logs) (pksOf.get(l.send_id) ?? pksOf.set(l.send_id, []).get(l.send_id)).push(l.booking_id);
  for (const c of clicks) (byClick.get(c.send_id) ?? byClick.set(c.send_id, []).get(c.send_id)).push(c);
  const used = new Set(), guests = [];
  // newest email first, so someone with two recaps gets a later booking counted once, under the last email before it
  for (const s of [...sends].sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)))) {
    const b = ride.get(s.reference); if (!b) continue;
    const br = brandOf(b); if (brand !== "all" && br !== brand) continue;
    const own = new Set([s.reference, ...(pksOf.get(s.id) ?? [])]), me = person(b), num = String(s.reference).replace(/\D/g, "");
    const after = later.filter((x) => x.status === "booked" && Date.parse(x.booked_at) > Date.parse(s.sent_at) && !own.has(x.fareharbor_pk) && !used.has(x.fareharbor_pk));
    const again = after.filter((x) => same(me, person(x))), friends = after.filter((x) => new RegExp(`friend-#?${num}(?!\\d)`).test(String(x.refs ?? "")) && !again.includes(x));
    for (const x of [...again, ...friends]) used.add(x.fareharbor_pk);
    const show = (x) => ({ item: x.item ?? null, ride_date: x.start_at ? localDate(x.start_at, tz) : null, booked_at: x.booked_at, cents: Number(x.total) || 0, from_email: /followupemail|ride_recap/i.test(String(x.refs ?? "")) });
    const seen = new Map();
    for (const c of [...(byClick.get(s.id) ?? [])].sort((p, q) => String(p.created_at).localeCompare(String(q.created_at)))) { const l = buttonLabel(c.url); if (!seen.has(l)) seen.set(l, c.created_at); }
    guests.push({ name: String(b.contact?.name ?? "").trim() || "Guest", brand: br, item: b.item ?? null, ride_date: b.start_at ? localDate(b.start_at, tz) : null, sent_at: s.sent_at, bounced: !!s.bounced_at,
      had_photo: !!s.has_photo, photos_opened: seen.has("Photos"), clicks: [...seen].map(([label, at]) => ({ label, at })), again: again.map(show), friends: friends.map(show) });
  }
  const did = (g) => (g.again.length || g.friends.length ? 2 : g.clicks.length ? 1 : 0);
  guests.sort((a, b) => did(b) - did(a) || String(b.sent_at).localeCompare(String(a.sent_at)));
  const n = (f) => guests.filter(f).length, cents = (k) => guests.reduce((t, g) => t + g[k].reduce((u, x) => u + x.cents, 0), 0);
  return { totals: { sent: guests.length, clicked: n((g) => g.clicks.length), had_photo: n((g) => g.had_photo), photos_opened: n((g) => g.photos_opened),
    again: n((g) => g.again.length), again_cents: cents("again"), friends: guests.reduce((t, g) => t + g.friends.length, 0), friends_cents: cents("friends") }, guests };
}

const BCOLS = "fareharbor_pk, company, status, booked_at, start_at, contact:raw_payload->booking->contact, item:raw_payload->booking->availability->item->>name, total:raw_payload->booking->receipt_total, refs:raw_payload->booking->>online_booking_references";
async function inChunks(ids, read) {
  const parts = []; for (let i = 0; i < ids.length; i += 80) parts.push(ids.slice(i, i + 80));
  const res = await Promise.all(parts.map(read));
  for (const r of res) if (r.error) throw new Error(r.error.message);
  return res.flatMap((r) => r.data ?? []);
}
async function pages(read, size = 400) {
  const out = [];
  for (let off = 0; off < 8000; off += size) { const r = await read(off, off + size - 1); if (r.error) throw new Error(r.error.message); out.push(...(r.data ?? [])); if ((r.data ?? []).length < size) break; }
  return out;
}

// GET /guide/api/email-results?range&from&to&brand — read only when someone opens the list, so Numbers itself stays light
export async function handleEmailResults(deps, args) {
  const a = await (deps.requireManager ?? requireManager)(deps, args?.t); if (a.error) return a.error;
  const w = numbersWindow({ range: args.range, from: args.from, to: args.to, today: localDate(deps.now ?? new Date(), GUIDE_TZ) });
  const at = (d) => new Date(`${d}T00:00:00-07:00`).toISOString(), crm = deps.crm;
  const sends = (await pages((x, y) => crm.from("email_sends").select("id, reference, subject, sent_at, bounced_at, photo:photo_hint->hosted_photo").eq("client_id", "csr_rea").eq("category", "recap").eq("status", "sent")
    .gte("sent_at", at(w.cur.start)).lt("sent_at", at(addDays(w.cur.end, 1))).order("sent_at").range(x, y)))
    .filter((s) => !/^\[TEST\]/.test(String(s.subject ?? ""))).map((s) => ({ ...s, has_photo: !!s.photo }));
  const ids = sends.map((s) => s.id);
  if (!ids.length) return { status: 200, body: { window: w, ...summarizeAfter({}) } };
  const [logs, clicks, rides, later] = await Promise.all([
    inChunks(ids, (p) => crm.from("recap_log").select("send_id, booking_id").in("send_id", p)),
    inChunks(ids, (p) => crm.from("email_events").select("send_id, url, created_at").eq("type", "click").eq("is_bot", false).in("send_id", p)),
    inChunks([...new Set(sends.map((s) => s.reference).filter(Boolean))], (p) => crm.from("bookings").select(BCOLS).in("fareharbor_pk", p)),
    pages((x, y) => crm.from("bookings").select(BCOLS).like("fareharbor_pk", "#%").eq("status", "booked").gt("booked_at", sends[0].sent_at).order("booked_at").order("fareharbor_pk").range(x, y)),
  ]);
  const brand = args.brand === "csr" || args.brand === "rea" ? args.brand : "all";
  return { status: 200, body: { window: w, ...summarizeAfter({ sends, logs, clicks, rides, later }, { brand }) } };
}
