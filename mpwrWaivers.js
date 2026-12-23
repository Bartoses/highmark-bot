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

// The sort that puts recent customers first, by the names the page itself gives. Pure.
export function recentFirst(table) {
  const vals = (table?.sorts?.values ?? []).filter((v) => /activity/i.test(v));
  const v = vals.find((x) => /desc|^-/i.test(x)) ?? null;
  return v && table.sorts.name ? `${encodeURIComponent(table.sorts.name)}=${encodeURIComponent(v)}` : '';
}

async function syncAccount(crm, page, { sinceDays, cap, now }) {
  const out = { customers: 0, checked: 0, saved: 0, errors: 0, list: {} };
  const table = async (path) => { const root = await page(path); const t = Object.entries(root ?? {}).filter(([k]) => /customers/.test(k)).map(([, r]) => mpwrTable(r?.data)).find(Boolean); if (!t) throw new Error(`no list on ${path.replace(/[0-9a-f-]{36}/i, ':id')}: ${fieldNames(root).slice(0, 700)}`); return t; };
  const since = now - sinceDays * DAY, recent = new Map(), t0 = await table('/customers'), sort = recentFirst(t0);
  let t = sort ? await table(`/customers?${sort}`) : t0, seen = 0, undated = 0, inOrder = true, newest = 0, oldest = Infinity;
  for (let n = 0; n < 12; n++) {
    seen += t.rows.length;
    for (const c of t.rows) { const at = utc(c.lastActivityAt); if (at === null) undated++; else { newest = Math.max(newest, at); oldest = Math.min(oldest, at); } if (at !== null && at >= since) recent.set(c.id, c); }
    const times = t.rows.map((c) => utc(c.lastActivityAt) ?? 0), sorted = times.every((x, i) => !i || x <= times[i - 1]);
    inOrder &&= sorted;
    if (!t.rows.length || seen >= (t.totalRows ?? 0) || (sorted && times[times.length - 1] < since) || !t.pagination?.skip?.name) break;
    t = await table(`/customers?${[sort, `${encodeURIComponent(t.pagination.skip.name)}=${seen}`].filter(Boolean).join('&')}`);
  }
  out.customers = recent.size;
  // how much of the customer list this saw (counts and dates only), to tell "nobody signed" from "we missed them"
  out.list = { total: t.totalRows ?? null, seen, undated, sort: sort || 'page default', in_order: inOrder, newest: newest ? localDay(newest) : null, oldest: Number.isFinite(oldest) ? localDay(oldest) : null };
  const known = new Map(), ids = [...recent.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await crm.from('waivers').select('provider_customer_id, signed_at').eq('provider', 'mpwr').in('provider_customer_id', ids.slice(i, i + 100));
    if (error) throw new Error(`waivers table: ${error.message}`);
    for (const w of data ?? []) known.set(w.provider_customer_id, Math.max(known.get(w.provider_customer_id) ?? 0, Date.parse(w.signed_at)));
  }
  // already have a waiver from about their last activity → nothing new to read
  const todo = [...recent.values()].filter((c) => !(known.get(c.id) >= utc(c.lastActivityAt) - 15 * 60e3)).sort((a, b) => utc(b.lastActivityAt) - utc(a.lastActivityAt)).slice(0, cap);
  const work = async () => {
    for (let c; (c = todo.shift());) {
      try {
        const rows = (await table(`/customers/${c.id}/waivers`)).rows;
        out.checked++;
        const recs = rows.map((r) => waiverRecord(r, c)).filter((r) => r && Date.parse(r.signed_at) >= now - 60 * DAY);
        if (!recs.length) continue;
        const { error } = await crm.from('waivers').upsert(recs, { onConflict: 'provider,waiver_id' });
        if (error) throw new Error(error.message);
        out.saved += recs.length;
      } catch (e) { out.errors++; if (out.errors === 1) console.warn(`[mpwrWaivers] ${e.message}`); }
    }
  };
  await Promise.all([work(), work(), work()]);
  return out;
}

// accounts: MPWR account ids. Every run reads customers active in the last 3 days; first run and once a day, 14 days.
export async function runWaiverSync(crm, accounts, { fetchImpl = globalThis.fetch, token = null, now = Date.now(), log = console.log } = {}) {
  const auth = token ?? getToken(), results = [];
  const { data: last, error } = await crm.from('waivers').select('signed_at').eq('provider', 'mpwr').not('provider_customer_id', 'is', null).limit(1);
  if (error) { log(`[mpwrWaivers] not ready: ${error.message}`); return null; }                       // db2_mpwr_waivers.sql not applied yet
  const d = new Date(now), full = !last?.length || (d.getUTCHours() === 11 && d.getUTCMinutes() < 5);
  for (const id of [...new Set(accounts.filter(Boolean).map(Number))]) {
    const page = async (path) => {
      const [p, q] = path.split('?');
      const res = await fetchImpl(`${BASE}${p}.data${q ? `?${q}` : ''}`, { headers: { Accept: '*/*', Cookie: `__xauth=Bearer ${auth}; __outfitter_session=${id}`, Referer: `${BASE}${p}` }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`page returned ${res.status}`);
      return decodeMpwrStream(await res.text());
    };
    try {
      const r = await syncAccount(crm, page, { sinceDays: full ? 14 : 3, cap: full ? 200 : 60, now });
      log(`[mpwrWaivers] account ${id}: recent=${r.customers} checked=${r.checked} saved=${r.saved} errors=${r.errors} list=${JSON.stringify(r.list)}`);
      results.push({ id, ...r });
    } catch (e) { log(`[mpwrWaivers] account ${id} failed: ${e.message}`); results.push({ id, error: e.message }); }
  }
  return results;
}

// ── matching (pure) ──────────────────────────────────────────────────────────
// bookings: [{ pk, pax, match: { email, phone, last } }] of one day. A waiver counts for a day when its ride date is that day, or it was
// signed that day. Email / phone first; then last name, only when every booking with that name belongs to the same person.
// → { byPk: Map(pk → { signed, of, names[] }), unmatched: [{ name, signed_at, people }] }
export function matchWaivers(bookings, waivers, date) {
  const byPk = new Map(), unmatched = [], once = new Set();
  const sorted = (waivers ?? []).filter((w) => w.ride_date === date || localDay(w.signed_at) === date).sort((a, b) => (b.participants || 0) - (a.participants || 0));
  for (const w of sorted) {
    const name = [w.first_name, w.last_name].filter(Boolean).join(' ').toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (x) => x.toUpperCase()) || 'Guest';
    const who = `${name}|${w.email ?? w.phone ?? ''}`; if (once.has(who)) continue; once.add(who);            // signed twice = one person
    let hits = bookings.filter((b) => (w.email && b.match?.email === lower(w.email)) || (w.phone && b.match?.phone === w.phone));
    if (!hits.length && w.last_name) {
      const same = bookings.filter((b) => b.match?.last && b.match.last === lastName(`x ${w.last_name}`));
      if (new Set(same.map((b) => b.match.email ?? b.match.phone ?? b.pk)).size === 1) hits = same;
    }
    const people = 1 + (Number(w.participants) || 0);
    if (!hits.length) { unmatched.push({ name, signed_at: w.signed_at, people }); continue; }
    for (const b of hits) { const x = byPk.get(b.pk) ?? byPk.set(b.pk, { signed: 0, of: b.pax || 1, names: [] }).get(b.pk); x.signed += people; x.names.push(people > 1 ? `${name} +${people - 1}` : name); }
  }
  for (const x of byPk.values()) x.signed = Math.min(x.signed, x.of);
  return { byPk, unmatched };
}
export async function loadWaivers(crm, date) {
  try {
    const from = `${date}T00:00:00-07:00`, to = new Date(Date.parse(from) + DAY).toISOString(), cols = 'waiver_id, first_name, last_name, email, phone, signed_at, ride_date, participants';
    const base = () => crm.from('waivers').select(cols).eq('provider', 'mpwr');
    const [a, b, c] = await Promise.all([base().eq('ride_date', date).limit(1000), base().gte('signed_at', new Date(Date.parse(from)).toISOString()).lt('signed_at', to).limit(1000), base().order('signed_at', { ascending: false }).limit(1)]);
    if (a.error || b.error) return null;
    return { rows: [...new Map([...(a.data ?? []), ...(b.data ?? [])].map((w) => [w.waiver_id, w])).values()], latest: c.data?.[0]?.signed_at ?? null };
  } catch { return null; }
}
