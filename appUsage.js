// appUsage.js — who uses the ride app, how often, and which screens (Sean, 2027-01-02). The phone adds up its own opens and taps and sends
// one small row when the app is put away; owners read it in Settings → App use. Table: db2_app_usage.sql (DB2). Never any guest data.
import { localDate, addDays } from "./rideRecap.js";

const TZ = "America/Denver";
// what can be counted, in plain words; anything else is dropped
export const USE_LABELS = Object.freeze({
  today: "Today", business: "The business", season: "Season", numbers: "Numbers", snow: "Snow", settings: "Settings", ride: "A ride",
  call: "Call a guest", directions: "Directions", fareharbor: "Open in FareHarbor", claim: "This is mine", photo: "Add photos", finish: "Finish ride", returned: "Sled returned",
});

/** {open:2, snow:1, junk:9} → only known names, whole numbers, capped. Pure. */
export function cleanEvents(n) {
  const out = {};
  for (const [k, v] of Object.entries(n && typeof n === "object" ? n : {})) {
    const c = Math.min(200, Math.floor(Number(v)));
    if ((k === "open" || Object.hasOwn(USE_LABELS, k)) && c > 0) out[k] = c;
  }
  return out;
}

/** Rows of two weeks → this week's picture, with the week before to compare. Pure. */
export function summarizeUsage(rows, staff, today) {
  const from = addDays(today, -6), before = addDays(today, -13);
  const people = new Map((staff ?? []).filter((x) => x.phone).map((x) => [x.phone, { name: x.display_name ?? "No name", role: x.role ?? null, opens: 0, days: new Set(), last: null, screens: {} }]));
  const screens = {}; let opens = 0, prev = 0; const prevPeople = new Set();
  for (const r of rows ?? []) {
    const day = localDate(r.at, TZ), ev = cleanEvents(r.events), n = ev.open ?? 0;
    if (day < before || day > today) continue;
    const p = people.get(r.phone);                                   // somebody taken off the staff list still counts in the totals
    if (p && (!p.last || r.at > p.last)) p.last = r.at;
    if (day < from) { prev += n; if (n) prevPeople.add(r.phone); continue; }
    opens += n;
    if (p) { p.opens += n; p.days.add(day); }
    for (const [k, v] of Object.entries(ev)) if (k !== "open") { screens[k] = (screens[k] ?? 0) + v; if (p) p.screens[k] = (p.screens[k] ?? 0) + v; }
  }
  const top = (s, n) => Object.entries(s).sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, count]) => ({ key, label: USE_LABELS[key], count }));
  const list = [...people.values()].map((p) => ({ name: p.name, role: p.role, opens: p.opens, days: p.days.size, last: p.last, top: top(p.screens, 3).map((x) => x.label) }))
    .sort((a, b) => b.opens - a.opens || String(b.last ?? "").localeCompare(String(a.last ?? "")) || a.name.localeCompare(b.name));
  return { from, to: today, opens, prev_opens: prev, change_pct: prev ? Math.round(1000 * (opens - prev) / prev) / 10 : null,
    used: list.filter((p) => p.days > 0).length, staff: list.length, people: list, screens: top(screens, 20),
    unused: Object.keys(USE_LABELS).filter((k) => !screens[k]).map((k) => USE_LABELS[k]) };
}
const missingTable = (e) => e && (e.code === "42P01" || e.code === "PGRST205" || /app_usage/.test(e.message ?? ""));

// POST /guide/api/use — { t, view, n: {open:1, today:2} }. Counting must never get in anyone's way: whatever happens, the phone hears "ok".
export async function handleAppUse(deps, { t, view = null, n = null }) {
  const a = await deps.authed(deps, t); if (a.error) return a.error;
  const events = cleanEvents(n);
  if (Object.keys(events).length && process.env.TEST_MODE !== "true") {
    try {
      const { error } = await deps.crm.from("app_usage").insert({ client_id: "csr_rea", phone: a.me.phone, view: ["manager", "guide", "shop"].includes(view) ? view : null, events });
      if (error && !missingTable(error)) console.warn("[USAGE]", error.message);
    } catch (e) { console.warn("[USAGE]", e.message); }
  }
  return { status: 200, body: { ok: true } };
}

// GET /guide/api/usage — owners only
export async function handleAppUsage(deps, { t }) {
  const a = await deps.authed(deps, t); if (a.error) return a.error;
  const staff = await deps.loadStaff(deps.db1, "csr_rea", deps.crm);
  if (!staff.find((x) => x.phone === a.me.phone)?.owner) return { status: 403, body: { error: "Owners only" } };
  const rows = [];
  for (let off = 0; off < 10000; off += 1000) {
    const { data, error } = await deps.crm.from("app_usage").select("phone, events, at").eq("client_id", "csr_rea")
      .gte("at", new Date(`${addDays(a.date, -14)}T00:00:00Z`).toISOString()).order("at", { ascending: true }).range(off, off + 999);
    if (error) { if (missingTable(error)) return { status: 200, body: { ready: false } }; throw new Error("could not read app use"); }
    rows.push(...(data ?? [])); if ((data ?? []).length < 1000) break;
  }
  return { status: 200, body: { ready: true, ...summarizeUsage(rows, staff, a.date) } };
}
