// mpwrWaivers.js — signed rider waivers live in MPWR under Customers → (person) → Waivers (Sean, 2026-12-22).
// Step 1 only: log the FIELD NAMES of those two pages so the real sync can be built. Reads, never writes; no names, emails,
// addresses or other values are logged or stored.
import { getToken, decodeMpwrStream } from './mpwrSync.js';

const BASE = 'https://mpwr-hq.poladv.com';

// Names and types only. Anything that isn't a plain field name (an id, a person's name used as a key) prints as ":key". Pure.
export function fieldNames(v, depth = 0) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.length}${v.length && depth < 7 ? ' × ' + fieldNames(v[0], depth + 1) : ''}]`;
  if (typeof v !== 'object') return typeof v;
  if (depth >= 7) return '{…}';
  const keys = Object.keys(v), plain = (k) => (/^routes\/[\w./$-]+$/.test(k) || /^[a-z][A-Za-z]{0,40}$/.test(k) || k === 'root' ? k : ':key');
  return `{${keys.slice(0, 40).map((k) => `${plain(k)}:${fieldNames(v[k], depth + 1)}`).join(', ')}}`;
}

export async function logWaiverPageFields({ fetchImpl = globalThis.fetch, log = console.log, outfitterId = Number(process.env.MPWR_OUTFITTER_STEAMBOAT), token = null } = {}) {
  const auth = token ?? getToken();
  const page = async (path) => {
    const res = await fetchImpl(`${BASE}${path}.data`, { headers: { Accept: '*/*', Cookie: `__xauth=Bearer ${auth}; __outfitter_session=${outfitterId}`, Referer: `${BASE}${path}` } });
    if (!res.ok) throw new Error(`page returned ${res.status}`);
    return decodeMpwrStream(await res.text());
  };
  const only = (root, re) => Object.fromEntries(Object.entries(root ?? {}).filter(([k]) => re.test(k)));
  const list = only(await page('/customers'), /customers/);
  log(`[mpwrWaivers] customers page: ${fieldNames(list).slice(0, 3000)}`);
  const rows = Object.values(list).map((r) => r?.data?.tableState?.rows ?? r?.data?.tableServerState?.rows).find((r) => Array.isArray(r) && r.length);
  const id = rows?.[0]?.id ?? rows?.[0]?.customerId;
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) { log('[mpwrWaivers] no customer id where expected'); return false; }
  log(`[mpwrWaivers] waivers page: ${fieldNames(only(await page(`/customers/${id}/waivers`), /customers/)).slice(0, 3000)}`);
  return true;
}
