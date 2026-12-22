// fareharborBackup.js — safety net for missed FareHarbor webhooks.
//
// FareHarbor bookings normally reach DB2 within seconds through the webhook service (Bartoses/csr-webhook). That service's own
// 15-minute sync calls a FareHarbor address that doesn't exist (404), so a missed webhook was never recovered. This compares
// FareHarbor's list of bookings by create date with DB2 `bookings` and repairs only what differs:
//   • missing in DB2            → fetched in full and inserted (never overwrites a row the webhook wrote meanwhile)
//   • status differs (cancelled, rebooked, …) → fetched in full and updated
// customer_id / activity_id are filled by fareharborNormalizer on the next cron tick. Sends nothing to anyone.
// Not covered: a missed edit that leaves the status alone (a payment, a date change on an older booking),
// and the payment history of a booking added here (FareHarbor sends that only with webhooks; the paid total is right).
//
// CLI (dry run unless --apply): node --env-file=.env fareharborBackup.js [days] [--apply]

import { fhCreateDateUrl, fhBookingDetailUrl } from "./bookingConfirmations.js";

const COMPANIES = [
  { shortname: "coloradosledrentals", userKeyEnv: "FAREHARBOR_USER_KEY_CSR" },
  { shortname: "rabbitearsadventures", userKeyEnv: "FAREHARBOR_USER_KEY_REA" },
];
const MAX_REPAIRS = 40;                 // per company per run; the next run continues
const chunk = (a, n) => a.reduce((o, x, i) => (i % n ? o[o.length - 1].push(x) : o.push([x]), o), []);

// Every :00 / :30 tick looks at the last 3 UTC days; one tick a day looks back 30.
export const backupDays = (now = new Date()) => (now.getUTCHours() === 11 && now.getUTCMinutes() < 5 ? 30 : 3);

// What needs repair. listed = FareHarbor's [{pk, uuid, status}], have = Map("#pk" → DB2 status). Pure.
export function planRepairs(listed, have) {
  const seen = new Set(), missing = [], changed = [];
  for (const b of listed) {
    const pk = `#${b.pk}`;
    if (!b.pk || !b.uuid || seen.has(pk)) continue;
    seen.add(pk);
    if (!have.has(pk)) missing.push(b);
    else if (b.status && b.status !== have.get(pk)) changed.push(b);
  }
  return { missing, changed };
}

// Same columns and rules as csr-webhook main.py, so a repaired row looks like a webhook row. Pure.
export function bookingRow(booking, company, now = new Date()) {
  const av = booking.availability ?? {}, customers = booking.customers ?? [], lines = booking.line_items ?? [], at = now.toISOString();
  const disc = lines.filter((l) => l.description === "Discount Code" && (l.offset || 0) < 0).reduce((n, l) => n + l.offset, 0);
  const row = {
    fareharbor_pk: `#${booking.pk}`, status: booking.status ?? "booked", uuid: booking.uuid ?? null, booked_at: booking.created_at ?? null,
    customer_count: booking.customer_count || customers.length, booking_notes: booking.note ?? null,
    affiliate: booking.affiliate_company?.shortname ?? null, agent: booking.booked_by?.name ?? null,
    company: booking.company?.shortname ?? company, updated_at: at, cancelled_at: booking.status === "cancelled" ? at : null,
    arrival_time: booking.arrival_time ?? null, arrival_display: booking.arrival_display ?? null,
    checked_in: customers.some((c) => c.checkin_status?.type === "checked-in"),
    invoice_price_cents: booking.invoice_price ?? null, discount_cents: disc || null, line_items: lines.length ? lines : null,
  };
  if (booking.receipt_total != null) row.receipt_total_cents = booking.receipt_total;
  if (booking.amount_paid != null) row.amount_paid_cents = booking.amount_paid;
  if (av.start_at || av.item?.name) Object.assign(row, { raw_payload: { booking }, start_at: av.start_at ?? null, end_at: av.end_at ?? null });
  return row;
}

// Updating a row we already have: FareHarbor's lookup leaves out payments (and sometimes who booked it), so anything it doesn't
// send keeps its stored value. Pure.
export function mergeRow(row, stored) {
  const out = Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null || k === "cancelled_at"));
  const old = stored?.raw_payload?.booking ?? stored?.raw_payload ?? {};
  if (out.raw_payload) out.raw_payload = { ...(stored?.raw_payload?.booking ? stored.raw_payload : {}), booking: { ...old, ...out.raw_payload.booking } };
  return out;
}

export async function runFareHarborBackup(crm, { days = 3, apply = true, now = new Date(), fetchImpl = globalThis.fetch, env = process.env } = {}) {
  const out = { listed: 0, missing: [], changed: [], repaired: 0, errors: [] };
  for (const { shortname, userKeyEnv } of COMPANIES) {
    try {
      if (!env.FAREHARBOR_APP_KEY || !env[userKeyEnv]) throw new Error("FareHarbor key not set");
      const headers = { "X-FareHarbor-API-App": env.FAREHARBOR_APP_KEY, "X-FareHarbor-API-User": env[userKeyEnv] };
      const get = async (url) => {
        const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`FareHarbor HTTP ${res.status}`);
        return res.json();
      };
      const listed = [];
      for (let i = 0; i < days; i++) listed.push(...((await get(fhCreateDateUrl(shortname, new Date(now.getTime() - i * 864e5).toISOString().slice(0, 10)))).bookings ?? []));
      out.listed += listed.length;
      const have = new Map();
      for (const part of chunk(listed, 200)) {
        const { data, error } = await crm.from("bookings").select("fareharbor_pk, status").in("fareharbor_pk", part.map((b) => `#${b.pk}`));
        if (error) throw new Error(`could not read bookings: ${error.message}`);      // never treat an unreadable database as "all missing"
        for (const r of data ?? []) have.set(r.fareharbor_pk, r.status);
      }
      const { missing, changed } = planRepairs(listed, have);
      out.missing.push(...missing.map((b) => `#${b.pk}`)); out.changed.push(...changed.map((b) => `#${b.pk}`));
      if (!apply) continue;
      const isNew = new Set(missing);
      for (const b of [...missing, ...changed].slice(0, MAX_REPAIRS)) {
        try {
          const { booking } = await get(fhBookingDetailUrl(shortname, b.uuid));
          if (!booking?.pk) throw new Error("no booking in the reply");
          const row = bookingRow(booking, shortname, now);
          let res;
          if (isNew.has(b)) res = await crm.from("bookings").upsert(row, { onConflict: "fareharbor_pk", ignoreDuplicates: true });
          else {
            const { data, error } = await crm.from("bookings").select("raw_payload").eq("fareharbor_pk", row.fareharbor_pk).maybeSingle();
            if (error || !data) throw new Error(error?.message ?? "stored booking not found");
            res = await crm.from("bookings").update(mergeRow(row, data)).eq("fareharbor_pk", row.fareharbor_pk);
          }
          if (res.error) throw new Error(res.error.message);
          out.repaired++;
        } catch (e) { out.errors.push(`#${b.pk}: ${e.message}`); }
      }
    } catch (e) { out.errors.push(`${shortname}: ${e.message}`); }
  }
  return out;
}

if (process.argv[1]?.endsWith("fareharborBackup.js")) {
  const { createClient } = await import("@supabase/supabase-js");
  const crm = createClient(process.env.CRM_SUPABASE_URL, process.env.CRM_SUPABASE_KEY);
  const days = Number(process.argv.find((a) => /^\d+$/.test(a))) || 3, apply = process.argv.includes("--apply");
  console.log(apply ? "APPLYING" : "Dry run", `— last ${days} days`, JSON.stringify(await runFareHarborBackup(crm, { days, apply })));
}
