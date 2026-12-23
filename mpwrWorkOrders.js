// mpwrWorkOrders.js — MPWR (Polaris Adventures) work-order sync
//
// Pulls OPEN fleet work orders for each CSR outfitter (Kremmling + Steamboat)
// and upserts them into DB2 `work_orders` so the operator briefing can surface
// per-location, actionable maintenance items (e.g. "RZR PRO S4 down — power
// steering loss"). Idempotent — safe to run repeatedly.
//
// Reuses the MPWR auth + turbo-stream decoder from mpwrSync.js. Auth is the
// shared MPWR_TOKEN (auto-refreshed by mpwrTokenRefresh.js).
//
// Endpoints (React Router v7 data routes, per __outfitter_session cookie):
//   GET /work-orders.data              → list (all WOs for the outfitter)
//   GET /work-orders/{shortId}.data    → detail (+ vehicle: model + rentability)
//
// The "Out of Service" badge in MPWR is NOT a work-order field — it's derived
// from the vehicle's rentability (rentabilityStatus / dispositionStatus), so we
// enrich each OPEN work order from its detail route.

import { getToken, decodeMpwrStream, mpwrTable, allMpwrRows, fieldNames } from './mpwrSync.js';

const MPWR_BASE = 'https://mpwr-hq.poladv.com';

// Outfitter id → our fleet slug. Mirrors mpwrSync's outfitter set.
function fleetForOutfitter(outfitterId) {
  if (Number(outfitterId) === Number(process.env.MPWR_OUTFITTER_KREMMLING)) return 'kremmling';
  if (Number(outfitterId) === Number(process.env.MPWR_OUTFITTER_STEAMBOAT)) return 'steamboat';
  if (Number(outfitterId) === Number(process.env.MPWR_OUTFITTER_RABBIT_EARS)) return 'rabbit_ears';
  return null;
}

// ── Pure helpers (unit-tested) ────────────────────────────────────────────────

// MPWR workType is PascalCase enum: DamageRepair, CheckEngineLight,
// PreventativeMaintenance, TireRotationOrReplacement, MechanicalFailure,
// OilChange, AccidentDamage, MachineBreakIn. Humanize → "Damage Repair".
export function humanizeWorkType(workType) {
  if (!workType) return 'Work order';
  return String(workType).replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
}

// A retired vehicle (dispositioned / inactive — sold or pulled from the fleet)
// whose work order was never formally closed. These are never-closed cruft, not
// actionable maintenance, so they're flagged and excluded from the briefing.
export function isVehicleRetired(vehicle) {
  if (!vehicle || typeof vehicle !== 'object') return false;
  if (vehicle.isActive === false) return true;
  const disp = String(vehicle.dispositionStatus ?? '').toLowerCase().trim();
  return disp !== '' && disp !== 'none';
}

// Derive "out of service" = a vehicle still in the fleet that is currently down
// (Not Rentable for a maintenance/safety reason). rentabilityStatus is
// "Available" / "Rentable" when usable and "Not Rentable" when down. Retired
// vehicles are NOT out-of-service (they're gone) — they're handled separately.
export function deriveOutOfService(vehicle) {
  if (!vehicle || typeof vehicle !== 'object') return false;
  if (isVehicleRetired(vehicle)) return false;
  const status = String(vehicle.rentabilityStatus ?? '').toLowerCase();
  if (/not\s*rentable/.test(status)) return true;
  // Any non-disposition not-rentable reason means the unit is flagged/down.
  if (Array.isArray(vehicle.notRentableReasons) &&
      vehicle.notRentableReasons.some((r) => !/disposition/i.test(String(r)))) return true;
  return false;
}

export function buildWorkOrderUrl(shortId) {
  return shortId ? `${MPWR_BASE}/work-orders/${shortId}` : null;
}

// Map a raw MPWR list row (+ optional detail) into a DB2 `work_orders` record.
// `detail` is the decoded detail-route data ({ workOrder, vehicle, ... }) when
// available; null otherwise. Pure — no I/O.
export function normalizeWorkOrderRow(row, { fleet, outfitterId, detail = null } = {}) {
  const vehicle = detail?.vehicle ?? null;
  return {
    id:                        row.shortId,
    mpwr_id:                   row.id ?? null,
    outfitter_id:              outfitterId ?? null,
    fleet:                     fleet ?? null,
    work_type:                 row.workType ?? null,
    is_closed:                 isClosedRow(row),
    is_safety_issue:           !!row.isSafetyIssue,
    out_of_service:            vehicle ? deriveOutOfService(vehicle) : null,
    retired:                   vehicle ? isVehicleRetired(vehicle) : null,
    asset_family:              vehicle?.assetFamilyName ?? null,
    model_year:                vehicle?.modelYear ?? null,
    rentability_status:        vehicle?.rentabilityStatus ?? null,
    disposition_status:        vehicle?.dispositionStatus ?? null,
    unit_name:                 (row.vehicleUnitNumber ?? vehicle?.unitNumber ?? '').toString().trim() || null,
    vin:                       row.vin ?? vehicle?.vin ?? null,
    mileage:                   row.mileage ?? null,
    engine_hours:              row.engineHours ?? null,
    work_to_be_done:           row.workToBeDone ?? null,
    notes:                     row.notes ?? null,
    created_date:              row.createdDate ?? null,
    estimated_completion_date: row.estimatedCompletionDate ?? null,
    closed_date:               isClosedRow(row) ? (row.closedDate ?? null) : null,
    url:                       buildWorkOrderUrl(row.shortId),
    synced_at:                 new Date().toISOString(),
  };
}

// ── Fetchers ──────────────────────────────────────────────────────────────────

async function fetchWorkOrderPage(outfitterId, token, query = '') {
  const res = await fetch(`${MPWR_BASE}/work-orders.data${query}`, {
    headers: {
      'Accept':  '*/*',
      'Cookie':  `__xauth=Bearer ${token}; __outfitter_session=${outfitterId}`,
      'Referer': `${MPWR_BASE}/work-orders`,
    },
  });
  if (!res.ok) throw new Error(`MPWR work-orders list returned ${res.status}`);
  return decodeMpwrStream(await res.text());
}

async function fetchWorkOrders(outfitterId, token) {
  let accounts = [], layout = null;
  const out = await allMpwrRows(async (query) => {
    const root = await fetchWorkOrderPage(outfitterId, token, query);
    if (!query) { accounts = findOutfitters(root); layout = root?.['routes/_authenticated/_layout']; }
    return workOrderTable(root);
  });
  return { ...out, accounts, layout };
}

// The list rows, or an error naming what the page holds instead. An empty list is a real answer; a page without a list is not
// (from 2026-12-02 a changed page read as "0 work orders" for weeks). Field names only, never values. Pure.
export function workOrderTable(root) {
  const table = mpwrTable(root?.['routes/_authenticated/work-orders/_layout']?.data);
  if (!table) throw new Error(`MPWR work-orders page has no list where expected. ${describePage(root)}`);
  if (table.rows.length && !table.rows.some((r) => r?.shortId)) throw new Error(`MPWR work-order rows have changed: ${fieldNames(table.rows[0]).slice(0, 900)}`);
  return table;
}

// Closed? Newer rows may carry a status or closed date instead of isClosed. Pure.
export const isClosedRow = (r) => (typeof r?.isClosed === 'boolean' ? r.isClosed : /clos|complete/i.test(String(r?.status ?? '')) || !!r?.closedDate);

// Our own Polaris accounts named anywhere in the page (Rabbit Ears is a third one, first seen 2026-12-22). Pure.
export function findOutfitters(root) {
  const found = new Map(), seen = new Set();
  const walk = (o) => {
    if (!o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    const own = Object.entries(o).filter(([, v]) => typeof v === 'string' || typeof v === 'number');
    const name = own.map(([, v]) => v).find((v) => /^Colorado Sled Rentals|^Rabbit Ears Adventures/i.test(String(v)));
    const id = own.find(([k, v]) => /^(id|value|outfitterId|legacyId|outfitterNumber)$/i.test(k) && /^\d{1,6}$/.test(String(v)))?.[1];
    if (name && id !== undefined) found.set(String(id), String(name).slice(0, 60));
    for (const v of Object.values(o)) walk(v);
  };
  walk(root);
  return [...found].map(([id, name]) => ({ id, name }));
}

// Field names (never values) of what the page holds. Pure.
export function describePage(root) {
  const keys = (o) => (o && typeof o === 'object' ? Object.keys(o).slice(0, 25).join(', ') : typeof o);
  const inside = Object.entries(root ?? {}).filter(([k]) => /work-order/.test(k))
    .map(([k, v]) => `${k} → data {${keys(v?.data)}} tableState {${keys(v?.data?.tableState)}}`).join(' | ');
  return `Page holds: ${keys(root)}. ${inside}.`.slice(0, 900);
}

async function fetchWorkOrderDetail(shortId, outfitterId, token) {
  const res = await fetch(`${MPWR_BASE}/work-orders/${shortId}.data`, {
    headers: {
      'Accept':  '*/*',
      'Cookie':  `__xauth=Bearer ${token}; __outfitter_session=${outfitterId}`,
      'Referer': `${MPWR_BASE}/work-orders/${shortId}`,
    },
  });
  if (!res.ok) throw new Error(`MPWR work-order detail ${shortId} returned ${res.status}`);
  const root = decodeMpwrStream(await res.text());
  const data = root?.['routes/_authenticated/work-orders.$workOrderId/_layout']?.data ?? Object.entries(root ?? {}).find(([k, v]) => /work-order/i.test(k) && v?.data?.vehicle)?.[1]?.data ?? null;
  const vehicle = data?.vehicle ?? data?.workOrder?.vehicle ?? null;
  if (!vehicle) throw new Error(`no vehicle on the page: ${fieldNames(Object.fromEntries(Object.entries(root ?? {}).filter(([k]) => /work-order/i.test(k)))).slice(0, 700)}`);
  return { ...data, vehicle };
}

// ── Sync one outfitter ──────────────────────────────────────────────────────

async function syncWorkOrdersForOutfitter(outfitterId, fleet, db2, token) {
  const { rows: all, complete, total, accounts, layout } = await fetchWorkOrders(outfitterId, token);
  const open = all.filter((r) => r?.shortId && !isClosedRow(r));

  let upserted = 0, errors = 0;
  const openIds = [];

  for (const row of open) {
    openIds.push(row.shortId);
    let detail = null;
    try {
      detail = await fetchWorkOrderDetail(row.shortId, outfitterId, token);
    } catch (err) {
      // Detail failure must not block the upsert — we still record the open WO
      // (out_of_service stays null until a later sync enriches it).
      console.warn(`[mpwrWorkOrders] detail ${row.shortId}: ${err.message}`);
    }
    const record = normalizeWorkOrderRow(row, { fleet, outfitterId, detail });
    try {
      const { error } = await db2.from('work_orders').upsert(record, { onConflict: 'id' });
      if (error) throw error;
      upserted++;
    } catch (err) {
      console.error(`[mpwrWorkOrders] upsert ${row.shortId}: ${err.message}`);
      errors++;
    }
  }

  // Stale-close: any row still marked open for this fleet that's no longer in
  // the current open set has been completed/closed in MPWR — flag it so it
  // drops out of the briefing. Skip when the open set is empty to avoid wiping
  // everything on a transient fetch hiccup, or when Polaris has more rows than we read.
  // An explicit total (even 0) is Polaris' own answer: nothing open means every order we still hold open is done.
  if (complete && (openIds.length || total !== null)) {
    try {
      let q = db2.from('work_orders').update({ is_closed: true, synced_at: new Date().toISOString() })
        .eq('fleet', fleet).eq('is_closed', false);
      // PostgREST "not in" filter
      if (openIds.length) q = q.not('id', 'in', `(${openIds.map((id) => `"${id}"`).join(',')})`);
      await q;
    } catch (err) {
      console.warn(`[mpwrWorkOrders] stale-close ${fleet}: ${err.message}`);
    }
  }

  return { fleet, outfitterId, total: all.length, open: open.length, upserted, errors, accounts, layout };
}

// ── Public entry point ────────────────────────────────────────────────────────

export async function runWorkOrderSync(db2) {
  if (!process.env.MPWR_TOKEN) {
    console.log('[mpwrWorkOrders] Skipping — MPWR_TOKEN not set');
    return null;
  }
  if (!db2) {
    console.log('[mpwrWorkOrders] Skipping — no DB2 client');
    return null;
  }

  const outfitters = [
    { id: Number(process.env.MPWR_OUTFITTER_KREMMLING), fleet: 'kremmling' },
    { id: Number(process.env.MPWR_OUTFITTER_STEAMBOAT), fleet: 'steamboat' },
    { id: Number(process.env.MPWR_OUTFITTER_RABBIT_EARS), fleet: 'rabbit_ears' },     // optional: otherwise found on the page below
  ].filter((o) => o.id && !Number.isNaN(o.id));

  if (!outfitters.length) {
    console.warn('[mpwrWorkOrders] No outfitter IDs configured');
    return null;
  }

  // getToken() throws when MPWR_TOKEN is expired/missing — must not propagate
  // past this function. Left uncaught, it crashes the whole cron-worker
  // process (see runMpwrSync's per-outfitter catch for the same reasoning),
  // blocking unrelated duties (scheduled messages, operator digests, KB
  // refresh) for the rest of that tick.
  let token;
  try {
    token = getToken();
  } catch (err) {
    console.error(`[mpwrWorkOrders] Skipping — ${err.message}`);
    return outfitters.map((o) => ({ fleet: o.fleet, error: err.message }));
  }

  const results = [];
  for (const o of outfitters) {
    try {
      const r = await syncWorkOrdersForOutfitter(o.id, o.fleet, db2, token);
      console.log(`[mpwrWorkOrders] ${o.fleet}: total=${r.total} open=${r.open} upserted=${r.upserted} errors=${r.errors}`);
      results.push(r);
      // Rabbit Ears is its own Polaris account; use its id from the account list on the page when no env var gives it.
      if (!outfitters.some((x) => x.fleet === 'rabbit_ears')) {
        const rea = r.accounts.find((x) => /rabbit ears/i.test(x.name) && !outfitters.some((y) => String(y.id) === x.id));
        if (rea) { outfitters.push({ id: Number(rea.id), fleet: 'rabbit_ears' }); console.log(`[mpwrWorkOrders] Rabbit Ears account found: ${rea.id}`); }
        else if (o === outfitters[outfitters.length - 1]) console.warn(`[mpwrWorkOrders] Rabbit Ears account not found. Accounts: ${r.accounts.map((x) => `${x.id}=${x.name}`).join('; ') || 'none'}. Layout: ${fieldNames(r.layout).slice(0, 2500)}`);
      }
    } catch (err) {
      console.error(`[mpwrWorkOrders] ${o.fleet} failed: ${err.message}`);
      results.push({ fleet: o.fleet, outfitterId: o.id, error: err.message });
    }
  }
  return results;
}

export { fleetForOutfitter };
