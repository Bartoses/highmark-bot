// warmStart.js — after an update the new server loads what people open most, and only then says it's ready. Railway keeps sending
// everyone to the old server until GET / answers 200 (railway.json healthcheck), so nobody meets a cold one (Sean, 2026-12-23).
// A step that fails or hangs never blocks an update: whatever happens, the server is ready after `capMs`. Keep that well under
// railway.json's healthcheckTimeout, or Railway throws the update away.

export const WARM_CAP_MS = 150e3;

let ready = true;                       // tests and local runs are ready at once; only a real start waits
export const isReady = () => ready;

/** Run every step (each {name, run}) one after another (the old server shares the database); resolves with what happened. Never rejects. */
export async function warmStart(steps, { capMs = WARM_CAP_MS, log = console.log } = {}) {
  ready = false;
  const t0 = Date.now(), done = [], failed = [];
  let timer;
  const cap = new Promise((r) => { timer = setTimeout(r, capMs, "cap"); });
  const all = (async () => {
    for (const { name, run } of steps) { try { await run(); done.push(name); } catch (e) { failed.push(`${name}: ${e?.message ?? e}`); } }
  })();
  const capped = (await Promise.race([all, cap])) === "cap";
  clearTimeout(timer);
  ready = true;
  const late = capped ? steps.map((s) => s.name).filter((n) => !done.includes(n) && !failed.some((f) => f.startsWith(`${n}:`))) : [];
  log(`[START] ready after ${((Date.now() - t0) / 1000).toFixed(1)} s — loaded ${done.join(", ") || "nothing"}${failed.length ? ` | failed ${failed.join("; ")}` : ""}${late.length ? ` | still loading ${late.join(", ")}` : ""}`);
  return { done, failed, late, capped };
}
