// snowReport.js — live snow + weather + avalanche for the places the crew rides (Guide app "Snow" tab, and the SMS bot's
// snow_conditions knowledge). Free public sources, no keys:
//   • NRCS SNOTEL (official snow stations, hourly) — AWDB REST API: depth, new snow (24 h / 7 d from the depth series), SWE, temp
//   • National Weather Service gridded forecast — current temp / feels-like / wind / gusts at each spot and the snow forecast
//     (next 24 h / 3 days / 7 days). Public domain. Open-Meteo is only a fallback (its free tier is non-commercial).
//   • CAIC (Colorado Avalanche Information Center) — today's + tomorrow's danger by elevation band. CAIC regroups its forecast
//     areas every day (areaIds change), so each place is matched to the area whose polygon CONTAINS it, never by a fixed id.
//   • National Weather Service — active alerts (Winter Storm Warning, Avalanche Warning, …) at each spot
// Each source is fetched, cached and allowed to fail on its own: a dead source hides its numbers, never the page.
// Station ids/coordinates verified against the AWDB stations API (2026-11-29). The bot's old config pointed "Rabbit Ears" at
// 713 = Red Mountain Pass (San Juan County) and "Columbine" at 369 = Brumley (Lake County) — both wrong; see SNOTEL_STATIONS.

const AWDB = "https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1";
const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
const CAIC = "https://avalanche.state.co.us/avid";
const NWS = "https://api.weather.gov";
const UA = "ride-log-snow/1.0 (ops dashboard)";

// Official stations (NRCS AWDB, all Routt County). ft = station elevation.
export const SNOTEL_STATIONS = {
  rabbit_ears:    { id: "709:CO:SNTL",  name: "Rabbit Ears",    ft: 9390,  lat: 40.36735, lon: -106.74118 },
  tower:          { id: "825:CO:SNTL",  name: "Tower",          ft: 10610, lat: 40.5374,  lon: -106.67655 },
  dry_lake:       { id: "457:CO:SNTL",  name: "Dry Lake",       ft: 8240,  lat: 40.5337,  lon: -106.7814 },
  elk_river:      { id: "467:CO:SNTL",  name: "Elk River",      ft: 8710,  lat: 40.84758, lon: -106.96861 },
  columbine:      { id: "408:CO:SNTL",  name: "Columbine",      ft: 9170,  lat: 40.39591, lon: -106.60437 },
  elkhead_divide: { id: "1252:CO:SNTL", name: "Elkhead Divide", ft: 8780,  lat: 40.79637, lon: -107.10113 },
  lynx_pass:      { id: "607:CO:SNTL",  name: "Lynx Pass",      ft: 8910,  lat: 40.07832, lon: -106.67095 },
};

const COTRIP = "https://maps.cotrip.org/";
// Cams (Sean, 2026-11-30): snow stake + Buff Pass parking lot; plus the public Rabbit Ears / Steamboat cam pages. `cam:true` = a Cam button.
const CAMS = {
  steamboat_stake: { label: "Snow stake cam (live)", url: "https://www.youtube.com/live/Vz_BJ5NJOM0", cam: true },
  steamboat_cams: { label: "Mid-mtn + summit snow cams", url: "https://www.steamboatpilot.com/webcams", cam: true },
  buff_lot: { label: "Buff Pass parking lot cam", url: "https://share3.earthcam.net/tJ90CoLmq7TzrY396Yd88PN-LGPG_7LcFwWSD6ItD3c!/dashboard", cam: true },
  rabbit_ears: { label: "Rabbit Ears Pass cams", url: "https://opensnow.com/location/rabbitearspass/cams", cam: true },
};
// The places, south → north. `at` = where the forecast/avalanche/alerts are taken (ft for the model's elevation).
// `stations` = the snow stations shown for the place, each with a plain note of what it measures.
export const SNOW_PLACES = [
  { key: "lynx_pass", name: "Gore / Lynx Pass", short: "Lynx Pass", at: { lat: 40.0783, lon: -106.671, ft: 8910 },
    stations: [{ s: "lynx_pass", note: "Lynx Pass station, 8,910 ft" }],
    links: [{ label: "CO-134 Gore Pass road + cams (COtrip)", url: COTRIP }] },
  { key: "rabbit_ears", name: "Rabbit Ears Pass", short: "Rabbit Ears", at: { lat: 40.3674, lon: -106.7412, ft: 9390 },
    stations: [{ s: "rabbit_ears", note: "West summit (Rabbit Ears station), 9,390 ft" }, { s: "columbine", note: "East summit (Columbine station), 9,170 ft" }],
    links: [CAMS.rabbit_ears, { label: "US-40 road + cams (COtrip)", url: COTRIP }] },
  { key: "ski_area", name: "Steamboat ski area", short: "Ski area", at: { lat: 40.4535, lon: -106.7395, ft: 10500 },
    // No snow sensor on the mountain: snow from the 2 nearest (Tower = summit height, 6.7 mi NE; Dry Lake = lower, 6 mi N);
    // weather from Storm Peak Observatory at the top of the mountain (CAIC station table, DRI station "STORM").
    stations: [{ s: "tower", note: "Summit height: Tower station, 10,610 ft, 6.7 mi NE (nearest snow sensor)" },
               { s: "dry_lake", note: "Lower down: Dry Lake station, 8,240 ft, 6 mi N" }],
    sensor: "Nearest snow sensors (Tower · Dry Lake) · Storm Peak weather", obs: "Storm Peak Observat", resort: "303021",
    links: [CAMS.steamboat_stake, CAMS.steamboat_cams, { label: "Mountain report", url: "https://www.steamboat.com/the-mountain/mountain-report" }] },
  { key: "buff_pass", name: "Buffalo Pass", short: "Buff Pass", at: { lat: 40.5374, lon: -106.6766, ft: 10300 },
    stations: [{ s: "tower", note: "Summit (Tower), 10,610 ft" }, { s: "dry_lake", note: "Road / Dry Lake, 8,240 ft" }],
    links: [CAMS.buff_lot] },
  { key: "california_park", name: "California Park", short: "Calif. Park", at: { lat: 40.785, lon: -107.06, ft: 8600 },
    stations: [{ s: "elkhead_divide", note: "Elkhead Divide station, 8,780 ft (west edge of the park)" }],
    links: [] },
  { key: "steamboat_lake", name: "Steamboat Lake", short: "Stbt Lake", at: { lat: 40.805, lon: -106.955, ft: 8100 },
    stations: [{ s: "elk_river", note: "Elk River station, 8,710 ft (3 mi north)" }],
    links: [] },
  { key: "hahns_peak", name: "Hahns Peak", short: "Hahns Pk", at: { lat: 40.8086, lon: -106.938, ft: 9300 },
    stations: [{ s: "elk_river", note: "Elk River station, 8,710 ft (closest)" }],
    links: [] },
];

// ── tiny in-memory cache (per process) ──
const CACHE = new Map(), SHOW_OLD = 90 * 60e3;
export async function cached(key, ttlMs, fn, { fresh = false } = {}) {
  const hit = CACHE.get(key);
  if (!fresh && hit && Date.now() - hit.at < ttlMs) return hit.value;
  if (!fresh && hit && Date.now() - hit.at < Math.max(SHOW_OLD, 2 * ttlMs)) {       // up to 90 min old (or twice its normal life): answer now, re-read behind it (a failed read keeps this one)
    hit.busy ??= Promise.resolve().then(fn).then((value) => { if (CACHE.get(key) === hit) CACHE.set(key, { at: Date.now(), value }); }, () => {}).finally(() => { hit.busy = null; });
    return hit.value;
  }
  const value = await fn();
  CACHE.set(key, { at: Date.now(), value });
  return value;
}
export function clearSnowCache() { CACHE.clear(); }

async function getJson(url, fetchImpl, ms = 12000) {
  const res = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ── SNOTEL ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// AWDB hourly dates are station-local STANDARD time (MST, UTC−7, no daylight saving) → "YYYY-MM-DD HH:MM".
// Hourly stamps are Mountain STANDARD time (UTC−7) all year. Checked against the clock 2026-11-30 (latest "20:00" seen at 03:41 UTC),
// even though the stations API lists dataTimeZone −8 — don't "fix" this to −8, that puts readings in the future.
export function awdbTimeToIso(s) { return s ? String(s).replace(" ", "T") + ":00-07:00" : null; }
function mstStamp(ms) { return new Date(ms - 7 * 3600e3).toISOString().slice(0, 16).replace("T", " "); }
const median = a => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : null; };

// Snowfall from an hourly depth series. Two lessons from Sean's OpenSnow comparison (2026-11-30):
//  • "New 24h" means the 24 h ending at 6 am Mountain (what resorts + OpenSnow report each morning), not the 24 h ending now —
//    a storm that ended yesterday noon was showing +0″.
//  • Depth minus depth undercounts: new snow settles as it falls. So snowfall = the sum of each climb (trough → peak) in the
//    depth series, after a 5-reading median to drop the ±1″ sensor jitter; a climb counts only when it's ≥ 2″ (noise floor).
export function snowfallBetween(pts, fromMs, toMs) {
  const w = pts.filter(p => p.t >= fromMs - 2 * 3600e3 && p.t <= toMs);
  if (w.length < 3) return null;
  const sm = w.map((p, i) => ({ t: p.t, v: median(w.slice(Math.max(0, i - 2), i + 3).map(x => x.v)) })).filter(p => p.t >= fromMs);
  if (!sm.length) return null;
  let trough = sm[0].v, peak = sm[0].v, total = 0;
  for (const { v } of sm.slice(1)) {
    if (v > peak) peak = v;
    else if (v < peak - 1) { if (peak - trough >= 2) total += peak - trough; trough = v; peak = v; }
    if (v < trough) { trough = v; peak = v; }
  }
  if (peak - trough >= 2) total += peak - trough;
  return Math.round(total);
}
// The most recent 6 am Mountain (13:00 UTC; Mountain standard time, the season we care about) at or before `ms`.
export function last6amMountain(ms) {
  const d = new Date(ms), t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 13);
  return t <= ms ? t : t - 864e5;
}

// Snow on the ground now (median of the last 3 hourly readings — sensors jitter ±1″) and snowfall: 24 h to 6 am, since 6 am, 7 days.
export function summarizeSnotel(series, { now: nowMs = Date.now() } = {}) {
  const pts = (series?.SNWD ?? []).filter(v => Number.isFinite(v?.value)).map(v => ({ t: Date.parse(awdbTimeToIso(v.date)), v: v.value })).filter(p => Number.isFinite(p.t));
  if (!pts.length) return null;
  pts.sort((a, b) => a.t - b.t);
  const last = pts[pts.length - 1];
  const now = median(pts.slice(-3).map(p => p.v));
  const six = last6amMountain(Math.min(nowMs, last.t + 3600e3));
  const lastOf = el => { const a = (series?.[el] ?? []).filter(v => Number.isFinite(v?.value)); return a.length ? a[a.length - 1].value : null; };
  // warmest station reading in the last 24 h — above freezing then cold again = melt-freeze crust
  const t24 = (series?.TOBS ?? []).filter(v => Number.isFinite(v?.value) && Date.parse(awdbTimeToIso(v.date)) >= last.t - 24 * 3600e3).map(v => v.value);
  return { depth_in: now == null ? null : Math.round(now),
    new_24h_in: snowfallBetween(pts, six - 24 * 3600e3, six), new_today_in: snowfallBetween(pts, six, last.t),
    new_7d_in: snowfallBetween(pts, last.t - 168 * 3600e3, last.t), window_end: new Date(six).toISOString(),
    swe_in: lastOf("WTEQ"), temp_f: lastOf("TOBS"), temp_max_24h: t24.length ? Math.max(...t24) : null, reading_at: new Date(last.t).toISOString() };
}

export async function fetchSnotel(ids, { fetchImpl = fetch, now = Date.now() } = {}) {
  const url = `${AWDB}/data?stationTriplets=${ids.join(",")}&elements=SNWD,TOBS,WTEQ&duration=HOURLY` +
    `&beginDate=${encodeURIComponent(mstStamp(now - 8 * 864e5))}&endDate=${encodeURIComponent(mstStamp(now + 3600e3))}`;
  const data = await getJson(url, fetchImpl, 20000);
  const out = {};
  for (const st of Array.isArray(data) ? data : []) {
    const series = {};
    for (const el of st.data ?? []) series[el?.stationElement?.elementCode] = el.values ?? [];
    out[st.stationTriplet] = summarizeSnotel(series, { now });
  }
  return out;
}

// ── National Weather Service gridded forecast (primary; public domain, commercial use OK) ─────────────────────────
// /points/{lat},{lon} → the forecast grid cell (cached a day) → /gridpoints/… layers, each a list of
// {validTime:"2026-11-29T18:00:00+00:00/PT6H", value}. Expanded to hours: levels repeat, amounts (snowfall) split evenly.
export function isoDurationHours(d) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(String(d ?? ""));
  return m ? (Number(m[1] || 0) * 24 + Number(m[2] || 0) + (Number(m[3] || 0) >= 30 ? 1 : 0)) || 1 : 1;
}
function hourly(layer, { amount = false, conv = v => v } = {}) {
  const out = new Map();
  for (const { validTime, value } of layer?.values ?? []) {
    if (value == null || typeof value === "object") continue;
    const [start, dur] = String(validTime).split("/");
    const t0 = Date.parse(start), n = isoDurationHours(dur);
    if (!Number.isFinite(t0)) continue;
    for (let i = 0; i < n; i++) out.set(t0 + i * 3600e3, conv(amount ? value / n : value));
  }
  return out;
}
const cToF = c => c * 9 / 5 + 32, kmhToMph = k => k / 1.609344, mmToIn = mm => mm / 25.4;
const localDate = ms => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Denver" });
export function summarizeNwsGrid(props, now = Date.now()) {
  if (!props) return null;
  const T = hourly(props.temperature, { conv: cToF }), A = hourly(props.apparentTemperature, { conv: cToF });
  const W = hourly(props.windSpeed, { conv: kmhToMph }), G = hourly(props.windGust, { conv: kmhToMph });
  const S = hourly(props.snowfallAmount, { amount: true, conv: mmToIn }), C = hourly(props.skyCover);
  const h0 = Math.floor(now / 3600e3) * 3600e3, at = (m, t) => m.get(t) ?? m.get(t - 3600e3) ?? null;
  const r = v => (Number.isFinite(v) ? Math.round(v) : null), r1 = v => Math.round(10 * v) / 10;
  const snowBetween = (a, b) => { let s = 0; for (const [t, v] of S) if (t >= a && t < b) s += v; return r1(s); };
  const sky = (snow, cover) => snow >= 0.1 ? (snow >= 4 ? 75 : 73) : cover == null ? null : cover < 25 ? 0 : cover < 70 ? 2 : 3;   // → WMO-ish code
  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = localDate(now + i * 864e5);
    const hrs = [...T.keys()].filter(t => localDate(t) === date), temps = hrs.map(t => T.get(t));
    let snow = 0; for (const [t, v] of S) if (localDate(t) === date && (i > 0 || t >= h0)) snow += v;
    const gusts = [...G].filter(([t]) => localDate(t) === date).map(([, v]) => v);
    const covers = [...C].filter(([t]) => localDate(t) === date && new Date(t).getUTCHours() >= 14 && new Date(t).getUTCHours() <= 23).map(([, v]) => v);
    if (!temps.length && !snow) continue;
    days.push({ date, snow_in: r1(snow), hi_f: temps.length ? r(Math.max(...temps)) : null, lo_f: temps.length ? r(Math.min(...temps)) : null,
      gust_mph: gusts.length ? r(Math.max(...gusts)) : null, code: sky(snow, covers.length ? covers.reduce((a, b) => a + b, 0) / covers.length : null) });
  }
  const snowNow = at(S, h0) ?? 0;
  return {
    now: { temp_f: r(at(T, h0)), feels_f: r(at(A, h0)), wind_mph: r(at(W, h0)), gust_mph: r(at(G, h0)), code: sky(snowNow * 6, at(C, h0)), at: new Date(h0).toISOString() },
    next_24h_in: snowBetween(h0, h0 + 24 * 3600e3), next_72h_in: snowBetween(h0, h0 + 72 * 3600e3), days, source: "nws",
    updated_at: props.updateTime ?? null,
  };
}
// NWS text forecast ("Tonight", "Monday", …): the snow amount from "New snow accumulation of …" and the chance of precip.
const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20 };
const numOf = w => (/^\d+(\.\d+)?$/.test(w) ? Number(w) : NUMW[String(w).toLowerCase()] ?? null);
export function parseSnowPhrase(text) {
  const m = /new snow accumulation of ([^.]*?)\s*(?:inch|inches)\b/i.exec(String(text ?? ""));
  if (!m) return null;
  const t = m[1].trim().toLowerCase();
  if (/less than (?:a |one )?half(?: an)?/.test(t)) return { text: "<½″", min: 0, max: 0.5 };
  let r = /less than (?:about )?(\w+)/.exec(t); if (r && numOf(r[1]) != null) return { text: `<${numOf(r[1])}″`, min: 0, max: numOf(r[1]) };
  r = /(\w+)\s+to\s+(\w+)/.exec(t); if (r && numOf(r[1]) != null && numOf(r[2]) != null) return { text: `${numOf(r[1])}–${numOf(r[2])}″`, min: numOf(r[1]), max: numOf(r[2]) };
  r = /(?:around|about|up to)?\s*(\w+)$/.exec(t); if (r && numOf(r[1]) != null) return { text: `${numOf(r[1])}″`, min: numOf(r[1]), max: numOf(r[1]) };
  return null;
}
export function summarizeNwsText(periods) {
  return (periods ?? []).slice(0, 14).map(p => {
    const snow = parseSnowPhrase(p.detailedForecast);
    const pop = p.probabilityOfPrecipitation?.value ?? null;
    return { name: p.name, short: p.shortForecast ?? "", pop, snow: snow?.text ?? null, snow_max: snow?.max ?? 0, snow_min: snow?.min ?? 0,
      start: p.startTime ?? null, end: p.endTime ?? null, day: p.isDaytime !== false,
      snowy: !!snow || /snow/i.test(p.shortForecast ?? "") && !/blowing snow/i.test(p.shortForecast ?? "") || false };
  });
}
export async function fetchNwsForecast(p, { fetchImpl = fetch, now = Date.now() } = {}) {
  const urls = await cached(`nwspt2:${p.lat},${p.lon}`, 864e5, async () => {
    const j = await getJson(`${NWS}/points/${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, fetchImpl);
    if (!j?.properties?.forecastGridData) throw new Error("no NWS grid");
    return { grid: j.properties.forecastGridData, text: j.properties.forecast ?? null };
  });
  const [g, t] = await Promise.all([getJson(urls.grid, fetchImpl, 20000), urls.text ? getJson(urls.text, fetchImpl, 20000).catch(() => null) : null]);
  const out = summarizeNwsGrid(g?.properties, now);
  if (out) { out.periods = summarizeNwsText(t?.properties?.periods); applyTextSnow(out, out.periods, now); }
  return out;
}

// The snow AMOUNTS come from the NWS written forecast ("New snow accumulation of 3 to 7 inches") rather than the gridded
// snowfall numbers: the grid runs well under what NWS tells the public (Sean compared with OpenSnow, 2026-12-18: ski area
// grid 7.2″ for 7 days vs the forecast text 3–7 + 3–5 + 1–2 + 1 ≈ 12″, OpenSnow 11″). Each period counts as the middle of
// its range ("<1″" = ½″); overnight snow is booked on the next morning, the way ski areas and OpenSnow report it. The
// range itself is kept too (next_*_range: "8–15″"). Periods without an amount leave the grid numbers alone. Pure.
export function applyTextSnow(out, periods, now = Date.now()) {
  const ps = (periods ?? []).filter(p => p.start && p.end);
  if (!out || !ps.some(p => p.snow)) return out;
  const mid = p => (p.snow ? Math.max(0.25, (p.snow_min + p.snow_max) / 2) : 0);
  const r1 = v => Math.round(10 * v) / 10, rr = v => (v < 1 ? (v > 0 ? "<1" : "0") : String(Math.round(v)));
  const win = (hours) => {
    const a = now, b = now + hours * 3600e3; let m = 0, lo = 0, hi = 0;
    for (const p of ps) {
      const s0 = Date.parse(p.start), e0 = Date.parse(p.end); if (!(e0 > a && s0 < b)) continue;
      const f = Math.max(0, Math.min(e0, b) - Math.max(s0, a)) / Math.max(1, e0 - s0);
      m += mid(p) * f; lo += p.snow_min * f; hi += p.snow_max * f;
    }
    return { in: r1(m), range: hi > 0 ? (rr(lo) === rr(hi) ? rr(hi) : `${rr(lo)}–${rr(hi)}`) + "″" : null };
  };
  const d24 = win(24), d72 = win(72), d7 = win(7 * 24);
  out.next_24h_in = d24.in; out.next_72h_in = d72.in; out.next_7d_in = d7.in;
  out.next_24h_range = d24.range; out.next_72h_range = d72.range; out.next_7d_range = d7.range;
  const byDate = new Map();
  for (const p of ps) {
    if (!p.snow || Date.parse(p.end) <= now) continue;
    const s0 = Date.parse(p.start), key = localDate(p.day ? s0 : s0 + 12 * 3600e3);   // night → the next morning
    byDate.set(key, (byDate.get(key) ?? 0) + mid(p));
  }
  for (const d of out.days ?? []) d.snow_in = r1(byDate.get(d.date) ?? 0);
  out.snow_source = "nws_text";
  return out;
}

// ── Open-Meteo (fallback only — its free tier is for non-commercial use) ────────────────────────────────────────────
// one call for every place ──────────────────────────────────────────────────────────────────────────
export async function fetchForecasts(points, { fetchImpl = fetch } = {}) {
  const q = new URLSearchParams({
    latitude: points.map(p => p.lat).join(","), longitude: points.map(p => p.lon).join(","),
    elevation: points.map(p => Math.round(p.ft * 0.3048)).join(","),
    current: "temperature_2m,apparent_temperature,wind_speed_10m,wind_gusts_10m,weather_code",
    hourly: "snowfall", daily: "snowfall_sum,temperature_2m_max,temperature_2m_min,weather_code,wind_gusts_10m_max",
    temperature_unit: "fahrenheit", wind_speed_unit: "mph", precipitation_unit: "inch", timezone: "America/Denver", forecast_days: "7",
  });
  const j = await getJson(`${OPEN_METEO}?${q}`, fetchImpl);
  return (Array.isArray(j) ? j : [j]).map(summarizeForecast);
}
export function summarizeForecast(j) {
  if (!j || !j.daily) return null;
  const c = j.current ?? {}, h = j.hourly ?? {}, d = j.daily;
  const nowKey = c.time ? String(c.time).slice(0, 13) : null;
  let start = (h.time ?? []).findIndex(t => String(t).slice(0, 13) >= nowKey);
  if (start < 0) start = 0;
  const sum = n => Math.round(10 * (h.snowfall ?? []).slice(start, start + n).reduce((s, v) => s + (Number(v) || 0), 0)) / 10;
  const r1 = v => Number.isFinite(v) ? Math.round(v) : null;
  return {
    now: { temp_f: r1(c.temperature_2m), feels_f: r1(c.apparent_temperature), wind_mph: r1(c.wind_speed_10m), gust_mph: r1(c.wind_gusts_10m), code: c.weather_code ?? null, at: c.time ?? null },
    next_24h_in: sum(24), next_72h_in: sum(72),
    days: (d.time ?? []).map((t, i) => ({ date: t, snow_in: Math.round(10 * (Number(d.snowfall_sum?.[i]) || 0)) / 10,
      hi_f: r1(d.temperature_2m_max?.[i]), lo_f: r1(d.temperature_2m_min?.[i]), gust_mph: r1(d.wind_gusts_10m_max?.[i]), code: d.weather_code?.[i] ?? null })),
  };
}
export const next7 = fc => fc ? Math.round(10 * fc.days.reduce((s, x) => s + x.snow_in, 0)) / 10 : null;

// WMO weather code → a word + an icon
export function skyFor(code) {
  if (code == null) return null;
  if (code === 0) return { icon: "☀️", text: "Clear" };
  if (code <= 2) return { icon: "🌤️", text: "Partly cloudy" };
  if (code === 3) return { icon: "☁️", text: "Cloudy" };
  if (code === 45 || code === 48) return { icon: "🌫️", text: "Fog" };
  if (code >= 71 && code <= 77) return { icon: "🌨️", text: code === 75 ? "Heavy snow" : "Snow" };
  if (code === 85 || code === 86) return { icon: "🌨️", text: "Snow showers" };
  if (code >= 51 && code <= 67) return { icon: "🌧️", text: "Rain / drizzle" };
  if (code >= 80 && code <= 82) return { icon: "🌦️", text: "Showers" };
  if (code >= 95) return { icon: "⛈️", text: "Thunder" };
  return { icon: "☁️", text: "Cloudy" };
}

// ── CAIC ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function polygonsOf(g) { return !g ? [] : g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []; }
const inPolygon = (pt, poly) => pointInRing(pt, poly[0] ?? []) && !poly.slice(1).some(h => pointInRing(pt, h));
// The CAIC area containing the point; else the area whose edge is within ~5 km (Lynx Pass sits right on a zone line);
// else null (no CAIC forecast covers it).
export function areaForPoint(features, lat, lon, maxKm = 5) {
  const pt = [lon, lat];
  const hit = (features ?? []).find(f => polygonsOf(f.geometry).some(p => inPolygon(pt, p)));
  if (hit) return hit.id ?? hit.properties?.id ?? null;
  const k = Math.cos(lat * Math.PI / 180);
  let best = null, bd = Infinity;
  const segKm = ([x1, y1], [x2, y2]) => {                     // distance from the spot to an edge, km (flat-earth, fine at this scale)
    const ax = (x1 - lon) * k, ay = y1 - lat, bx = (x2 - lon) * k, by = y2 - lat, dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const u = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    return Math.hypot(ax + u * dx, ay + u * dy) * 111;
  };
  for (const f of features ?? []) for (const poly of polygonsOf(f.geometry)) {
    const ring = poly[0] ?? [];
    for (let i = 1; i < ring.length; i++) { const d = segKm(ring[i - 1], ring[i]); if (d < bd) { bd = d; best = f.id ?? f.properties?.id; } }
  }
  return bd <= maxKm ? best : null;
}
const DANGER = { low: 1, moderate: 2, considerable: 3, high: 4, extreme: 5, veryHigh: 5 };
const DANGER_WORD = { 1: "Low", 2: "Moderate", 3: "Considerable", 4: "High", 5: "Extreme" };
const band = v => DANGER[v] ? { level: DANGER[v], word: DANGER_WORD[DANGER[v]] } : null;
const stripHtml = s => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "’").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
export function summarizeAvalanche(product) {
  if (!product) return null;
  const days = (product.dangerRatings?.days ?? []).map(d => {
    const alp = band(d.alp), tln = band(d.tln), btl = band(d.btl);
    const top = Math.max(alp?.level ?? 0, tln?.level ?? 0, btl?.level ?? 0);
    return { date: d.date, alp, tln, btl, top: top ? { level: top, word: DANGER_WORD[top] } : null };
  });
  const summary = stripHtml(product.avalancheSummary?.days?.[0]?.content);
  return { days: days.slice(0, 2), summary: summary.length > 320 ? summary.slice(0, 317).replace(/\s+\S*$/, "") + "…" : summary,
    issued_at: product.issueDateTime ?? null, expires_at: product.expiryDateTime ?? null,
    problems: (product.avalancheProblems?.days?.[0] ?? []).map(p => p?.type).filter(Boolean).slice(0, 3) };
}
export async function fetchAvalanche(points, { fetchImpl = fetch, now = new Date() } = {}) {
  const dt = new Date(now).toISOString().replace(/\.\d{3}Z$/, ".000Z");
  const [products, areas] = await Promise.all([
    getJson(`${CAIC}/products/all?datetime=${dt}&includeExpired=true`, fetchImpl, 20000),
    getJson(`${CAIC}/products/all/area?productType=avalancheforecast&datetime=${dt}&includeExpired=true`, fetchImpl, 20000),
  ]);
  const fcs = (Array.isArray(products) ? products : []).filter(p => p?.type === "avalancheforecast");
  return points.map(p => {
    const id = areaForPoint(areas?.features, p.lat, p.lon);
    return id ? summarizeAvalanche(fcs.find(f => f.areaId === id)) : null;
  });
}
export const prettyProblem = t => ({ windSlab: "Wind slab", persistentSlab: "Persistent slab", stormSlab: "Storm slab", wetSlab: "Wet slab",
  wetLoose: "Wet loose", dryLoose: "Dry loose", deepPersistentSlab: "Deep persistent slab", cornice: "Cornice", glide: "Glide" }[t] ?? t);

// ── NWS alerts ──────────────────────────────────────────────────────────────────────────────────────────────────────
export async function fetchAlerts(p, { fetchImpl = fetch } = {}) {
  const j = await getJson(`${NWS}/alerts/active?point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, fetchImpl);
  return (j?.features ?? []).map(f => f.properties).filter(Boolean)
    .map(x => ({ event: x.event, headline: x.headline ?? null, ends: x.ends ?? x.expires ?? null, severity: x.severity ?? null }));
}

// ── conditions: what it's like out there (Sean, 2026-11-30: "not really a ride call, just how the conditions are — powder or
// icy or tough to see, pending weather and temperatures"). Plain tags from the snow sensors + the Weather Service, most important first.
// Avalanche danger is shown on its own, not here. Thresholds are first guesses to tune with the crew.
export const CONDITION_RULES = { powder: 4, fresh24: 1, fresh7: 6, thaw: 34, freeze: 30, wet: 34, wind: 30, cold: -10, thin: 12 };
export function snowConditions(p, R = CONDITION_RULES) {
  const tags = [];
  const add = (key, icon, label, why) => tags.push({ key, icon, label, why });
  const st = (p?.stations ?? []).find(s => s.ok) ?? {};
  const n24 = p?.new_24h_in ?? 0, n7 = p?.new_7d_in ?? 0, d = p?.depth_in;
  const now = p?.now ?? {}, temp = now.temp_f ?? st.temp_f ?? null, today = (p?.days ?? [])[0] ?? {};
  const sky = String((p?.periods ?? [])[0]?.short ?? "");
  const warmest = Math.max(st.temp_max_24h ?? -99, today.hi_f ?? -99);
  if (p?.resort?.surface) add("surface", "🎿", p.resort.surface, `${p.resort.name} report`);
  if (n24 >= R.powder) add("powder", "❄️", "Powder", `+${n24}″ in the 24 h to 6 am`);
  else if (n24 >= R.fresh24 || n7 >= R.fresh7) add("fresh", "🌨️", "Fresh snow", n24 >= R.fresh24 ? `+${n24}″ in 24 h` : `+${n7}″ this week`);
  if (/fog|blowing snow|blizzard|heavy snow|snow\b|snow showers/i.test(sky) && !/slight chance|chance/i.test(sky) || (now.code != null && now.code >= 71 && now.code <= 86) || now.code === 45 || now.code === 48)
    add("visibility", "🌫️", "Hard to see", sky || "snowing now");
  if (temp != null && temp >= R.wet) add("wet", "💧", "Wet / heavy snow", `${Math.round(temp)}° now`);
  else if (warmest >= R.thaw && temp != null && temp <= R.freeze && n24 < 2) add("icy", "🧊", "Icy / crusty", `${Math.round(warmest)}° earlier, ${Math.round(temp)}° now`);
  if (now.gust_mph != null && now.gust_mph >= R.wind) add("wind", "💨", n7 >= R.fresh7 || n24 >= R.fresh24 ? "Wind drifting" : "Wind-packed", `gusts ${now.gust_mph} mph`);
  if (d != null && d < R.thin && !p?.resort) add("thin", "🪨", "Thin cover", `${d}″ on the ground — watch for rocks`);
  if (now.feels_f != null && now.feels_f <= R.cold) add("cold", "🥶", "Very cold", `feels ${now.feels_f}°`);
  if (!tags.some(t => ["powder", "fresh", "icy", "wet", "thin", "surface"].includes(t.key)) && d != null) add("packed", "✅", "Packed / settled", n7 ? `+${n7}″ this week` : "no new snow this week");
  return tags;
}

// One line for the morning text: the deepest spots (with new snow), the worst avalanche level, and a storm if one's coming.
export function snowBriefingLine(r) {
  const places = r?.places ?? [];
  const withDepth = places.filter(p => p.depth_in != null && !p.borrowed_snow).sort((a, b) => b.depth_in - a.depth_in);
  if (!withDepth.length) return null;
  const parts = [withDepth.slice(0, 3).map(p => `${p.short} ${p.depth_in}″` + (p.new_24h_in ? ` (+${p.new_24h_in})` : "")).join(" · ")];
  const worst = places.map(p => p.avalanche?.days?.[0]?.top).filter(Boolean).sort((a, b) => b.level - a.level)[0];
  if (worst) parts.push(`Avy ${worst.level} ${worst.word}`);
  if (r.storm) parts.push(`Storm: ~${r.storm.inches}″ ${r.storm.place} in 3 days`);
  else { const nx = places.filter(p => p.next_7d_in != null).sort((a, b) => b.next_7d_in - a.next_7d_in)[0]; if (nx && nx.next_7d_in >= 1) parts.push(`next 7d: ${nx.next_7d_in}″ ${nx.short}`); }
  for (const key of ["powder", "icy", "visibility"]) {                        // only the conditions worth a heads-up in a text
    const at = places.filter(p => (p.conditions ?? []).some(t => t.key === key));
    if (at.length) parts.push(`${at[0].conditions.find(t => t.key === key).label}: ${at.map(p => p.short).join(", ")}`);
  }
  return `❄️ ${parts.join(" · ")}`;
}

// ── CAIC weather-station table (live observations, e.g. Storm Peak Observatory on top of the ski area) ──
// https://stations.avalanche.state.co.us/zones.php — one HTML table per zone: Station, Elev, Temp, MxTp, MnTp, DewP, RH, Spd, Dir, Gst, …
const CAIC_STATIONS = "https://stations.avalanche.state.co.us/zones.php";
const numOrNull = v => { const n = Number(String(v ?? "").trim()); return String(v ?? "").trim() && Number.isFinite(n) ? n : null; };
export function parseCaicStationTable(html) {
  const out = {};
  for (const m of String(html ?? "").matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...m[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map(c => ({ attrs: c[1], text: c[2].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim() }));
    if (cells.length < 10 || !/[a-z]/i.test(cells[0].text)) continue;
    const t = /title=(\d{4}-\d{2}-\d{2})_(\d{2}:\d{2})/.exec(cells[0].attrs);
    out[cells[0].text] = { name: cells[0].text, ft: numOrNull(cells[1].text), temp_f: numOrNull(cells[2].text), max_f: numOrNull(cells[3].text),
      min_f: numOrNull(cells[4].text), rh: numOrNull(cells[6].text), wind_mph: numOrNull(cells[7].text), dir: numOrNull(cells[8].text),
      gust_mph: numOrNull(cells[9].text), at: t ? `${t[1]}T${t[2]}` : null };
  }
  return out;
}
export async function fetchCaicStations({ fetchImpl = fetch } = {}) {
  const res = await fetchImpl(CAIC_STATIONS, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseCaicStationTable(await res.text());
}

// ── Resort-reported snow (Colorado Ski Country's public feed, the same numbers the resorts post each morning) ──
// Steamboat = snocountry_resort_id "303021". Gives 24 h / 48 h / overnight snowfall, mid-mountain depth, surface, lifts open.
const CSCUSA_FEED = "https://snow.coloradoski.com/view/publicreport-feed";
const SURFACE = { PP: "Packed powder", MM: "Machine made", P: "Powder", HP: "Hard pack", LSGR: "Loose granular", FG: "Frozen granular",
  WP: "Wet packed", WG: "Wet granular", IC: "Icy", CRUST: "Crust", SPR: "Spring snow", VAR: "Variable", WS: "Wet snow" };
export const surfaceWords = code => String(code ?? "").split(/[\/,]/).map(c => c.trim().toUpperCase()).filter(Boolean).map(c => SURFACE[c] ?? c).join(" / ");
export function resortReport(feed, id) {
  for (const r of [...(feed?.open_resorts ?? []), ...(feed?.closed_resorts ?? [])]) {
    if (String(r?.resort?.snocountry_resort_id) !== String(id)) continue;
    const x = r.snow_report ?? {};
    const n = v => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);
    return { name: r.resort.resort_title, open: !!r.resort.is_open, new_24h_in: n(x.snow_total_24_hour), new_48h_in: n(x.snow_total_48_hour),
      overnight_in: n(x.overnight_snowfall), depth_in: n(x.mid_mountain_snow_depth), surface: surfaceWords(x.surface_conditions) || null,
      surface_code: x.surface_conditions ?? null, lifts_open: n(x.open_lifts), lifts_total: n(x.available_lifts ?? r.resort.available_lifts),
      updated_at: x.updated ?? null, note: x.resort_conditions ?? null };
  }
  return null;
}
// ── trail grooming (Colorado Snowmobile Association; the local clubs fill it in) ─────────────────────────────────────
// Sean, 2026-12-23: "show what's groomed and how much and where". One page per area, no feed, so the page is read as text. Volunteers update it
// when they can: the report's own date is always shown, "groomed" is only said with its date, and last season's date is never shown as if it were new.
export const groomingUrl = (area) => `https://snowmobilecolo.com/content.aspx?page_id=1980&club_id=45117&module_id=1980&area_id=${area}`;
export const GROOM_AREAS = [
  { id: 6, name: "Steamboat · Rabbit Ears · Buff Pass", places: (n) => [/dumont|muddy/i.test(n) && "rabbit_ears", /tower/i.test(n) && "buff_pass", /latigo/i.test(n) && "lynx_pass"].filter(Boolean) },
  { id: 33, name: "North Routt · Hahns Peak", places: () => ["hahns_peak", "steamboat_lake"] },
];
const plain = (x) => String(x ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&#0?39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").trim();
const usDate = (v) => { const m = String(v ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null; };
const inches = (v) => { const n = parseFloat(v); return n > 0 ? n : null; };      // 0.00 is what clubs leave blank, even on a groomed trail
export function parseGrooming(html, { today }) {
  const y = Number(today.slice(0, 4)), season = `${Number(today.slice(5, 7)) >= 7 ? y : y - 1}-10-01`;
  return String(html ?? "").split('class="border-box"').slice(1).map((b) => {
    const one = (re) => plain(b.match(re)?.[1]), f = {};
    for (const m of b.matchAll(/<label>([\s\S]*?)<\/label>\s*<div>([\s\S]*?)<\/div>/g)) f[plain(m[1]).toLowerCase()] = plain(m[2]);
    const name = one(/trail-name-div">([\s\S]*?)<\/div>/), said = f["grooming status"] ?? "", status = one(/trail-status-text[^>]*>([\s\S]*?)<\/div>/);
    const state = /^\s*not/i.test(said) || !said ? "no" : /partial/i.test(said) ? "part" : /groomed/i.test(said) ? "yes" : "no";
    const on = usDate(f["date groomed"]);
    // the clubs' "Go to: … P.S. donate" tail and bare links are dropped
    const note = one(/grooming-info">([\s\S]*?)<\/div>/).split(/\n?\s*(?:go to:|p\.s\.|please support|donate|https?:\/\/|www\.)/i)[0].replace(/\s+/g, " ").replace(/\s*(cheers|thx|thanks)[.!]?\s*$/i, "").trim().slice(0, 400) || null;
    return { name, status: /partial/i.test(status) ? "Partly open" : /closed/i.test(status) ? "Closed" : /open/i.test(status) ? "Open" : null, groomed: state, no_snow: /no snow/i.test(`${said} ${status}`),
      groomed_on: on && on >= season && on <= today && !/no snow/i.test(said) ? on : null, base_in: inches(f["estimated base"]), new_48h_in: inches(f.snowfall), reported_on: usDate(f["last report"]), note };
  }).filter((t) => t.name);
}
export async function fetchGrooming({ fetchImpl = fetch, now = new Date() } = {}) {
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Denver" });
  const areas = await Promise.all(GROOM_AREAS.map(async (a) => {
    try {
      const res = await fetchImpl(groomingUrl(a.id), { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const trails = parseGrooming(await res.text(), { today }).map((t) => ({ ...t, places: a.places(t.name) }));
      if (!trails.length) return null;
      return { name: a.name, url: groomingUrl(a.id), trails, reported_on: trails.map((t) => t.reported_on).filter(Boolean).sort().pop() ?? null };
    } catch { return null; }
  }));
  if (!areas.some(Boolean)) throw new Error("no trail reports could be read");
  return areas.filter(Boolean);
}
export async function fetchResortFeed({ fetchImpl = fetch } = {}) { return getJson(CSCUSA_FEED, fetchImpl, 20000); }

// ── the whole report ────────────────────────────────────────────────────────────────────────────────────────────────
export const STORM_INCHES = 6;   // highlight a place when this much is forecast in the next 3 days

export function buildSnowReport({ snotel = {}, forecasts = [], avalanche = [], alerts = [], obs = {}, resorts = null, grooming = null, errors = {}, now = new Date() }) {
  const places = SNOW_PLACES.map((pl, i) => {
    const fc = forecasts[i] ?? null;
    const stations = pl.stations.map(({ s, note }) => {
      const st = SNOTEL_STATIONS[s], r = snotel[st.id] ?? null;
      return { id: st.id, name: st.name, ft: st.ft, note, ...(r ?? {}), ok: !!r,
        url: `https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=${st.id.split(":")[0]}` };
    });
    const main = stations.find(s => s.ok) ?? null;
    // the resort's own reported snow (ski area) — used when posted in the last 36 h
    const rr = pl.resort && resorts ? resortReport(resorts, pl.resort) : null;
    const reported = rr && rr.updated_at && Date.parse(now) - Date.parse(rr.updated_at) < 36 * 3600e3 ? rr : null;
    // a live weather station for the place (Storm Peak on the ski area) beats the forecast model for "now"
    const o = pl.obs ? obs[pl.obs] ?? null : null;
    const nowWx = fc?.now ? { ...fc.now } : null;
    if (o && nowWx) {
      if (o.temp_f != null) nowWx.temp_f = o.temp_f;
      if (o.wind_mph != null) nowWx.wind_mph = o.wind_mph;
      if (o.gust_mph != null) nowWx.gust_mph = o.gust_mph;
      nowWx.source = "Storm Peak Observatory";
    }
    return {
      key: pl.key, name: pl.name, short: pl.short, lat: pl.at.lat, lon: pl.at.lon, ft: pl.at.ft,
      depth_in: reported?.depth_in ?? main?.depth_in ?? null, new_24h_in: reported?.new_24h_in ?? main?.new_24h_in ?? null,
      new_7d_in: reported ? null : main?.new_7d_in ?? null, new_today_in: reported ? null : main?.new_today_in ?? null, new_48h_in: reported?.new_48h_in ?? null,
      resort: reported, snow_source: reported ? "reported" : main ? "sensor" : null,
      stations, now: nowWx, obs: o ? { name: "Storm Peak Observatory", ft: o.ft, temp_f: o.temp_f, max_f: o.max_f, min_f: o.min_f, wind_mph: o.wind_mph, gust_mph: o.gust_mph, rh: o.rh, at: o.at } : null,
      sky: skyFor(fc?.now?.code), next_24h_in: fc?.next_24h_in ?? null, next_72h_in: fc?.next_72h_in ?? null,
      next_7d_in: fc?.next_7d_in ?? next7(fc), next_24h_range: fc?.next_24h_range ?? null, next_72h_range: fc?.next_72h_range ?? null,
      next_7d_range: fc?.next_7d_range ?? null, days: fc?.days ?? [], periods: fc?.periods ?? [], avalanche: avalanche[i] ?? null, alerts: alerts[i] ?? [],
      borrowed_snow: !!pl.sensor && !reported,                                   // snow numbers come from a nearby spot's sensor (ski area)
      sensor: reported ? `Reported by ${reported.name} · mid-mountain` : pl.sensor ? pl.sensor : main ? `${main.name} sensor · ${main.ft.toLocaleString("en-US")} ft` : `Forecast at ${pl.at.ft.toLocaleString("en-US")} ft · no snow sensor`,
      wx_url: `https://forecast.weather.gov/MapClick.php?lat=${pl.at.lat}&lon=${pl.at.lon}`,
      storm: !!(fc && fc.next_72h_in >= STORM_INCHES), links: pl.links,
    };
  });
  for (const pl of places) pl.conditions = snowConditions(pl);
  // the next storm: the biggest 3-day forecast anywhere (≥ STORM_INCHES), and when it peaks
  const top = places.filter(p => p.storm).sort((a, b) => b.next_72h_in - a.next_72h_in)[0];
  let storm = null;
  if (top) {
    const peak = top.days.slice(0, 4)      // the next 72 h end on the 4th morning, and overnight snow is counted on the morning after
      .reduce((m, d) => (d.snow_in > (m?.snow_in ?? -1) ? d : m), null);
    storm = { place: top.name, key: top.key, inches: top.next_72h_in, peak_date: peak?.date ?? null,
      places: places.filter(p => p.storm).map(p => ({ name: p.short, inches: p.next_72h_in })) };
  }
  return { generated_at: new Date(now).toISOString(), places, storm, grooming, errors,
    sources: {
      snotel: "NRCS SNOTEL stations (hourly)", forecast: "National Weather Service", avalanche: "Colorado Avalanche Information Center", alerts: "National Weather Service",
      avalanche_url: "https://avalanche.state.co.us/", roads_url: COTRIP,
    } };
}

// NWS per place; any place NWS can't answer falls back to one Open-Meteo call for those places.
async function forecastsFor(pts, { fetchImpl, now }) {
  const out = await Promise.all(pts.map(p => fetchNwsForecast(p, { fetchImpl, now }).catch(() => null)));
  const miss = out.map((x, i) => (x ? null : i)).filter(i => i != null);
  if (miss.length) {
    const fb = await fetchForecasts(miss.map(i => pts[i]), { fetchImpl }).catch(() => []);
    miss.forEach((i, k) => { if (fb[k]) out[i] = { ...fb[k], source: "open-meteo" }; });
  }
  if (!out.some(Boolean)) throw new Error("no forecast");
  return out;
}
const TTL = { snotel: 15 * 60e3, forecast: 30 * 60e3, avalanche: 30 * 60e3, alerts: 15 * 60e3, obs: 15 * 60e3, resorts: 15 * 60e3, grooming: 2 * 3600e3 };
export async function getSnowReport({ fetchImpl = fetch, fresh = false, now = new Date() } = {}) {
  const ids = [...new Set(Object.values(SNOTEL_STATIONS).map(s => s.id))];
  const pts = SNOW_PLACES.map(p => p.at);
  const errors = {};
  const safe = (name, p) => p.catch(e => { errors[name] = String(e?.message ?? e).slice(0, 120); return null; });
  const [snotel, forecasts, avalanche, alerts, obs, resorts, grooming] = await Promise.all([
    safe("snotel", cached("snotel", TTL.snotel, () => fetchSnotel(ids, { fetchImpl, now: +now }), { fresh })),
    safe("forecast", cached("forecast", TTL.forecast, () => forecastsFor(pts, { fetchImpl, now: +now }), { fresh })),
    safe("avalanche", cached("avalanche", TTL.avalanche, () => fetchAvalanche(pts, { fetchImpl, now }), { fresh })),
    safe("alerts", cached("alerts", TTL.alerts, () => Promise.all(pts.map(p => fetchAlerts(p, { fetchImpl }).catch(() => []))), { fresh })),
    safe("stations", cached("obs", TTL.obs, () => fetchCaicStations({ fetchImpl }), { fresh })),
    safe("resort report", cached("resorts", TTL.resorts, () => fetchResortFeed({ fetchImpl }), { fresh })),
    safe("trail grooming", cached("grooming", TTL.grooming, () => fetchGrooming({ fetchImpl, now }), { fresh })),
  ]);
  return buildSnowReport({ snotel: snotel ?? {}, forecasts: forecasts ?? [], avalanche: avalanche ?? [], alerts: alerts ?? [], obs: obs ?? {}, resorts, grooming, errors, now });
}

// One short paragraph for the SMS bot's knowledge (knowledge_base snow_conditions.summary).
export function snowReportSummary(r) {
  const lines = (r?.places ?? []).filter(p => p.depth_in != null || p.next_7d_in != null).map(p => {
    const bits = [];
    if (p.depth_in != null) bits.push(`${p.depth_in}" on ground` + (p.new_24h_in ? ` (+${p.new_24h_in}" 24h)` : ""));
    if (p.next_7d_in != null) bits.push(`${p.next_7d_in}" forecast next 7 days`);
    const av = p.avalanche?.days?.[0]?.top; if (av) bits.push(`avalanche ${av.word}`);
    return `${p.name}: ${bits.join(", ")}`;
  });
  return lines.join(" | ");
}
