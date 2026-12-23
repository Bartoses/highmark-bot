// mpwrWaivers.js — signed rider waivers from Polaris (MPWR: Customers → person → Waivers) → DB2 `waivers`, and matching them to
// FareHarbor bookings for the Guide app ("1 of 2 signed"). Winter guests book in FareHarbor but sign in MPWR (Sean, 2026-12-22).
// Reads MPWR, never writes to it. Stored: signer's name, email, phone, signing time, ride date, waiver type, how many others they
// signed for. Never stored or logged: address, birthdate, licence, names of the others (often children), the PDF.
import { getToken, decodeMpwrStream, mpwrTable, fieldNames } from './mpwrSync.js';
import { normalizePhone } from './phoneUtils.js';
export { fieldNames };

const BASE = 'https://mpwr-hq.poladv.com', TZ = 'America/Denver', DAY = 864e5;
const localDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
const utc = (s) => { const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(String(s)) ? s : `${s}Z`); return Number.isFinite(t) ? t : null; };   // MPWR times without a zone are UTC
const lower = (s) => String(s ?? '').trim().toLowerCase() || null;
export const lastName = (s) => { const w = lower(s)?.replace(/[^\p{L}\s'-]/gu, ' ').split(/\s+/).filter((x) => x && !/^(jr|sr|ii|iii|iv)$/.test(x)) ?? []; return w.length > 1 ? w[w.length - 1] : null; };

// People signed for besides the signer. MPWR keeps numbered fields per extra person; only the count is used. Pure.
export function extraParticipants(row) {
  const people = new Set();
  for (const [k, v] of Object.entries(row ?? {})) {
    if (v === null || v === undefined || v === '' || !/participant|passenger|minor/i.test(k)) continue;
    if (Array.isArray(v)) return v.length;
    if (typeof v === 'number' && /count|number|total/i.test(k)) return v;
    const n = /\d+/.exec(k); if (n && typeof v === 'string') people.add(n[0]);
  }
  return people.size;
}
export function waiverRecord(row, customer) {
  const at = utc(row?.createdDate), ride = /^\d{4}-\d\d-\d\d/.exec(String(row?.proposedRideDate ?? ''))?.[0] ?? null;
  if (!row?.id || at === null) return null;
  return { provider: 'mpwr', waiver_id: String(row.id), client_id: 'csr_rea', provider_customer_id: String(customer.id), first_name: customer.firstName ?? null, last_name: customer.lastName ?? null,
    email: lower(row.driverEmail ?? customer.email), phone: normalizePhone(String(row.driverPrimaryPhone ?? customer.phone ?? '')) || null, signed_at: new Date(at).toISOString(), ride_date: ride,
    participants: extraParticipants(row), status: 'completed', document_title: row.waiverTemplateName ?? null, marketing_opt_in: false };        // a waiver is never marketing consent
}

const tableReader = (page) => async (path) => {
  const root = await page(path);
  const t = Object.entries(root ?? {}).filter(([k]) => /customers/.test(k)).map(([, r]) => mpwrTable(r?.data)).find(Boolean);
  if (!t) throw new Error(`no list on ${path.split('?')[0].replace(/[0-9a-f-]{36}/i, ':id')}: ${fieldNames(root).slice(0, 700)}`);
  return t;
};
async function pool(items, n, fn) { const todo = [...items]; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = todo.shift());) await fn(x); })); }

// Reads and stores the waivers of these customers, skipping anyone whose waiver from about their last activity we already have.
async function saveWaivers(crm, table, customers, { cap, now, out }) {
  const known = new Map(), ids = [...customers.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await crm.from('waivers').select('provider_customer_id, signed_at').eq('provider', 'mpwr').in('provider_customer_id', ids.slice(i, i + 100));
    if (error) throw new Error(`waivers table: ${error.message}`);
    for (const w of data ?? []) known.set(w.provider_customer_id, Math.max(known.get(w.provider_customer_id) ?? 0, Date.parse(w.signed_at)));
  }
  const at = (c) => utc(c.lastActivityAt) ?? now, todo = [...customers.values()].filter((c) => !(known.get(c.id) >= at(c) - 15 * 60e3)).sort((a, b) => at(b) - at(a)).slice(0, cap);
  await pool(todo, 3, async (c) => {
    try {
      const rows = (await table(`/customers/${c.id}/waivers`)).rows;
      out.checked++;
      const recs = rows.map((r) => waiverRecord(r, c)).filter((r) => r && Date.parse(r.signed_at) >= now - 60 * DAY);
      if (!recs.length) return;
      const { error } = await crm.from('waivers').upsert(recs, { onConflict: 'provider,waiver_id' });
      if (error) throw new Error(error.message);
      out.saved += recs.length;
    } catch (e) { out.errors++; if (out.errors === 1) console.warn(`[mpwrWaivers] ${e.message}`); }
  });
}

// The first page of the customer list (25 people): picks up friends in a group, whose names aren't on any booking. Its order isn't
// strictly newest first and its next page can't be asked for, so booked guests are looked up by name instead (searchGuests).
async function syncAccount(crm, table, { sinceDays, cap, now }) {
  const out = { customers: 0, checked: 0, saved: 0, errors: 0 };
  const { rows, totalRows } = await table('/customers');
  const recent = new Map(rows.filter((c) => utc(c.lastActivityAt) >= now - sinceDays * DAY).map((c) => [c.id, c]));
  out.customers = recent.size; out.total = totalRows ?? null;
  await saveWaivers(crm, table, recent, { cap, now, out });
  return out;
}

// Who to look up: bookings riding today or tomorrow every run; on the hour also the last 14 days, so late finds still land.
// → [{ last, email, phone, account: 'kremmling' | 'steamboat' }], one per last name + account, in the order given. Pure.
export function guestsToSearch(bookings, cap = 90) {
  const by = new Map();
  for (const b of bookings) {
    const last = lastName(b.name); if (!last || /fuel|trailer|gift|ava bag/i.test(b.item ?? '')) continue;
    const account = /kremmling/i.test(b.item ?? '') ? 'kremmling' : 'steamboat', k = `${account}|${last}`, g = by.get(k) ?? by.set(k, { last, account, emails: new Set(), phones: new Set() }).get(k);
    if (lower(b.email)) g.emails.add(lower(b.email));
    const p = normalizePhone(String(b.phone ?? '')); if (p) g.phones.add(p);
  }
  return [...by.values()].slice(0, cap);
}
async function searchGuests(crm, tables, totals, { now, log }) {
  const out = { guests: 0, found: 0, checked: 0, saved: 0, errors: 0, ignored: 0 }, today = localDay(now), start = Date.parse(`${today}T00:00:00-07:00`), hourly = new Date(now).getUTCMinutes() < 5;
  const { data, error } = await crm.from('bookings').select('start_at, name:raw_payload->booking->contact->>name, email:raw_payload->booking->contact->>email, phone:raw_payload->booking->contact->>phone, item:raw_payload->booking->availability->item->>name')
    .like('fareharbor_pk', '#%').eq('status', 'booked').gte('start_at', new Date(start - (hourly ? 14 : 0) * DAY).toISOString()).lt('start_at', new Date(start + 2 * DAY).toISOString()).order('start_at', { ascending: false }).limit(500);
  if (error) throw new Error(`bookings: ${error.message}`);
  // today first, then tomorrow, then the most recent rides
  const turn = (b) => { const n = Math.round((Date.parse(`${localDay(b.start_at)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY); return n === 0 ? 0 : n > 0 ? 1 : 1 - n; };
  const guests = guestsToSearch((data ?? []).map((b) => ({ b, n: turn(b) })).sort((x, y) => x.n - y.n).map((x) => x.b)); out.guests = guests.length;
  const hits = new Map(Object.keys(tables).map((k) => [k, new Map()]));
  await pool(guests, 3, async (g) => {
    const table = tables[g.account]; if (!table) return;
    try {
      const mine = (c) => lastName(`x ${c.lastName}`) === g.last || g.emails.has(lower(c.email)) || g.phones.has(normalizePhone(String(c.phone ?? '')));
      const t = await table(`/customers?search=${encodeURIComponent(g.last)}&sort=mostRelevant`);
      if (totals[g.account] && (t.totalRows ?? 0) >= totals[g.account]) { out.ignored++; return; }          // the whole list came back: search not applied
      let rows = t.rows.filter(mine);
      // a common name can fill the page with other people: look the booker up by email too
      if (t.rows.length < (t.totalRows ?? 0) && g.emails.size) rows = rows.concat((await table(`/customers?search=${encodeURIComponent([...g.emails][0])}&sort=mostRelevant`)).rows.filter(mine));
      const fresh = rows.filter((c) => (utc(c.lastActivityAt) ?? now) >= now - 45 * DAY);
      if (fresh.length) out.found++;
      for (const c of fresh) hits.get(g.account).set(c.id, c);
    } catch (e) { out.errors++; if (out.errors === 1) log(`[mpwrWaivers] search: ${e.message}`); }
  });
  for (const [k, m] of hits) if (m.size) await saveWaivers(crm, tables[k], m, { cap: 150, now, out });
  return out;
}

// accounts: MPWR account ids. Every run: the newest customers of each account, then every booked guest by name.
export async function runWaiverSync(crm, accounts, { fetchImpl = globalThis.fetch, token = null, now = Date.now(), log = console.log } = {}) {
  const auth = token ?? getToken(), results = [], tables = {}, totals = {}, env = { kremmling: Number(process.env.MPWR_OUTFITTER_KREMMLING), steamboat: Number(process.env.MPWR_OUTFITTER_STEAMBOAT) };
  const { data: last, error } = await crm.from('waivers').select('signed_at').eq('provider', 'mpwr').not('provider_customer_id', 'is', null).limit(1);
  if (error) { log(`[mpwrWaivers] not ready: ${error.message}`); return null; }                       // db2_mpwr_waivers.sql not applied yet
  const d = new Date(now), full = !last?.length || (d.getUTCHours() === 11 && d.getUTCMinutes() < 5);
  for (const id of [...new Set(accounts.filter(Boolean).map(Number))]) {
    const table = tableReader(async (path) => {
      const [p, q] = path.split('?');
      const res = await fetchImpl(`${BASE}${p}.data${q ? `?${q}` : ''}`, { headers: { Accept: '*/*', Cookie: `__xauth=Bearer ${auth}; __outfitter_session=${id}`, Referer: `${BASE}${p}` }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`page returned ${res.status}`);
      return decodeMpwrStream(await res.text());
    });
    try {
      const r = await syncAccount(crm, table, { sinceDays: full ? 14 : 3, cap: full ? 200 : 60, now });
      log(`[mpwrWaivers] account ${id}: customers=${r.total} recent=${r.customers} checked=${r.checked} saved=${r.saved} errors=${r.errors}`);
      results.push({ id, ...r });
      for (const k of Object.keys(env)) if (env[k] === id) { tables[k] = table; totals[k] = r.total; }
    } catch (e) { log(`[mpwrWaivers] account ${id} failed: ${e.message}`); results.push({ id, error: e.message }); }
  }
  if (Object.keys(tables).length) {
    try {
      const s = await searchGuests(crm, tables, totals, { now, log });
      log(`[mpwrWaivers] booked guests looked up=${s.guests} with recent activity=${s.found} checked=${s.checked} saved=${s.saved} errors=${s.errors}${s.ignored ? ` SEARCH IGNORED x${s.ignored}` : ''}`);
      results.push({ id: 'search', ...s });
    } catch (e) { log(`[mpwrWaivers] search failed: ${e.message}`); results.push({ id: 'search', error: e.message }); }
  }
  return results;
}

// ── matching (pure) ──────────────────────────────────────────────────────────
// bookings: [{ pk, pax, match: { email, phone, last } }] of one day. Guests also sign the evening before, and MPWR then dates the ride that
// day: so the same email / phone counts when signed up to 14 days before the ride, the same last name on the ride day or the day before.
// signed is never cut to the booked number: passengers sign too, and a booking may count sleds. Email / phone first; then last name, only when every booking with that name belongs to the same person.
// → { byPk: Map(pk → { signed, of, names[] }), unmatched: [{ name, signed_at, people }] }
export function matchWaivers(bookings, waivers, date) {
  const byPk = new Map(), unmatched = [], once = new Set();
  const back = (n) => new Date(Date.parse(`${date}T12:00:00Z`) - n * DAY).toISOString().slice(0, 10);
  const day = (w) => localDay(w.signed_at), onDay = (w) => w.ride_date === date || day(w) === date;
  const sorted = (waivers ?? []).filter((w) => onDay(w) || (day(w) >= back(14) && day(w) < date && !(w.ride_date > date)))
    .sort((a, b) => onDay(b) - onDay(a) || (b.participants || 0) - (a.participants || 0));
  for (const w of sorted) {
    const name = [w.first_name, w.last_name].filter(Boolean).join(' ').toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (x) => x.toUpperCase()) || 'Guest';
    const who = `${name}|${w.email ?? w.phone ?? ''}`; if (once.has(who)) continue; once.add(who);            // signed twice = one person
    let hits = bookings.filter((b) => (w.email && b.match?.email === lower(w.email)) || (w.phone && b.match?.phone === w.phone));
    if (!hits.length && w.last_name && (onDay(w) || day(w) === back(1))) {
      const same = bookings.filter((b) => b.match?.last && b.match.last === lastName(`x ${w.last_name}`));
      if (new Set(same.map((b) => b.match.email ?? b.match.phone ?? b.pk)).size === 1) hits = same;
    }
    const people = 1 + (Number(w.participants) || 0);
    if (!hits.length) { if (onDay(w)) unmatched.push({ name, signed_at: w.signed_at, people }); continue; }
    const early = onDay(w) ? '' : ` (signed ${new Date(w.signed_at).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' })})`;
    for (const b of hits) { const x = byPk.get(b.pk) ?? byPk.set(b.pk, { signed: 0, of: b.people || b.pax || 1, names: [] }).get(b.pk); x.signed += people; x.names.push(`${name}${people > 1 ? ` +${people - 1}` : ''}${early}`); }
  }
  return { byPk, unmatched };
}
export async function loadWaivers(crm, date) {
  try {
    const from = new Date(Date.parse(`${date}T00:00:00-07:00`) - 14 * DAY).toISOString(), to = new Date(Date.parse(`${date}T00:00:00-07:00`) + DAY).toISOString(), cols = 'waiver_id, first_name, last_name, email, phone, signed_at, ride_date, participants';
    const base = () => crm.from('waivers').select(cols).eq('provider', 'mpwr');
    const [a, b, c] = await Promise.all([base().eq('ride_date', date).limit(1000), base().gte('signed_at', from).lt('signed_at', to).limit(1000), base().order('signed_at', { ascending: false }).limit(1)]);
    if (a.error || b.error) return null;
    return { rows: [...new Map([...(a.data ?? []), ...(b.data ?? [])].map((w) => [w.waiver_id, w])).values()], latest: c.data?.[0]?.signed_at ?? null };
  } catch { return null; }
}
