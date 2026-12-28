// mpwrTokenRefresh.js — Auto-refresh MPWR JWT via headless login
//
// Usage:
//   node mpwrTokenRefresh.js          (or: npm run refresh-token)
//
// What it does:
//   1. Launches headless Chrome and logs into mpwr-hq.poladv.com
//   2. Extracts the fresh __xauth JWT cookie
//   3. Updates local .env (MPWR_TOKEN=...)
//   4. If RAILWAY_API_TOKEN is set — pushes the new token to highmark-cron (the only reader)
//
// Required env vars: MPWR_EMAIL, MPWR_PASSWORD
// Optional env vars: RAILWAY_API_TOKEN (enables auto-push to Railway)
//
// One-time setup:
//   npm run refresh-token          (runs this script)
//   npx playwright install chromium  (installs headless Chrome, ~90MB, one time)
//
// Automated daily run: .github/workflows/mpwr-token-refresh.yml (GitHub Actions,
// 0 13 * * * UTC ≈ 7am MT). Runs on a GitHub-hosted runner so it doesn't depend on
// any laptop being awake/online — a prior macOS LaunchAgent doing this locally
// missed a run when the laptop had no internet at 8am, leaving highmark-cron
// crash-looping for ~24h (2026-07-03). That LaunchAgent has been removed.

import 'dotenv/config';
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname  = dirname(fileURLToPath(import.meta.url));
const ENV_PATH   = join(__dirname, '.env');
const PROJECT_ID = process.env.RAILWAY_PROJECT_ID || 'f0af0844-40da-47d1-94e7-07c5bfb430f9';
const RAILWAY_API = 'https://backboard.railway.app/graphql/v2';

// ── Railway API ───────────────────────────────────────────────────────────────

// Account/workspace tokens authenticate via `Authorization: Bearer`; project
// tokens (Project Settings → Tokens) via `Project-Access-Token`. Try Bearer
// first, then fall back so either kind works in RAILWAY_API_TOKEN.
async function railwayGql(query, variables = {}) {
  const token = process.env.RAILWAY_API_TOKEN;
  const authHeaders = [
    { 'Authorization': `Bearer ${token}` },
    { 'Project-Access-Token': token },
  ];
  let lastErr;
  for (const auth of authHeaders) {
    const res = await fetch(RAILWAY_API, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    const json = await res.json();
    if (!json.errors) return json.data;
    lastErr = new Error(json.errors[0].message);
    if (!/not authorized|unauthorized/i.test(lastErr.message)) break;
  }
  throw lastErr;
}

// Known IDs for the production environment + the one service that reads
// MPWR_TOKEN (highmark-cron). The website doesn't use it, and changing a
// variable restarts the service — it was restarting every day for nothing. Used when the token (e.g. a project token) isn't allowed to run
// the project lookup query but can still write variables.
const FALLBACK_ENV_ID   = 'a52fd6c4-ccc5-4d4c-9742-3c3c49fb59ba';
const FALLBACK_SERVICES = [
  { id: '4fa2a047-aef1-4631-a19a-90cb9621dd68', name: 'highmark-cron' },
];

async function lookupRailwayTargets() {
  try {
    const data = await railwayGql(`
      query($id: String!) {
        project(id: $id) {
          environments { edges { node { id name } } }
          services      { edges { node { id name } } }
        }
      }
    `, { id: PROJECT_ID });
    return {
      envId:    data.project.environments.edges.find(e => e.node.name === 'production')?.node.id,
      services: data.project.services.edges.map(e => e.node).filter(s => FALLBACK_SERVICES.some(k => k.id === s.id)),
    };
  } catch (err) {
    console.warn(`[refresh] Railway project lookup failed (${err.message}) — using known env/service IDs`);
    return { envId: FALLBACK_ENV_ID, services: FALLBACK_SERVICES };
  }
}

async function pushToRailway(newToken) {
  const { envId, services } = await lookupRailwayTargets();

  if (!envId) throw new Error('Railway: production environment not found');

  for (const svc of services) {
    await railwayGql(`
      mutation($input: VariableUpsertInput!) { variableUpsert(input: $input) }
    `, {
      input: {
        projectId:     PROJECT_ID,
        environmentId: envId,
        serviceId:     svc.id,
        name:          'MPWR_TOKEN',
        value:         newToken,
      },
    });
    console.log(`[refresh] Railway ✅  ${svc.name}`);
  }
}

// ── Local .env ────────────────────────────────────────────────────────────────

function updateLocalEnv(newToken) {
  try {
    let content = readFileSync(ENV_PATH, 'utf8');
    if (/^MPWR_TOKEN=/m.test(content)) {
      content = content.replace(/^MPWR_TOKEN=.*$/m, `MPWR_TOKEN=${newToken}`);
    } else {
      content += `\nMPWR_TOKEN=${newToken}\n`;
    }
    writeFileSync(ENV_PATH, content);
    console.log('[refresh] Local .env updated');
  } catch (err) {
    console.warn('[refresh] Could not update .env:', err.message);
  }
}

// ── Playwright login ──────────────────────────────────────────────────────────

async function fetchFreshToken() {
  const email    = process.env.MPWR_EMAIL;
  const password = process.env.MPWR_PASSWORD;
  if (!email || !password) throw new Error('MPWR_EMAIL or MPWR_PASSWORD not set');

  console.log('[refresh] Launching headless browser...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });

  // MPWR's login flow occasionally hiccups (run #60 2026-08-30, run #71
  // 2026-09-09 — both a page.click timeout hitting a disabled/stale button on
  // first load, gone on the very next scheduled run with no code change).
  // Retry once with a fresh page + full reload before failing the whole run,
  // so a one-off flake self-heals instead of leaving MPWR_TOKEN stale for a
  // full day until the next cron tick.
  const MAX_ATTEMPTS = 2;
  try {
    let lastErr;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const page = await context.newPage();
      try {
        return await attemptLogin(page, email, password);
      } catch (err) {
        lastErr = err;
        console.warn(`[refresh] Attempt ${attempt}/${MAX_ATTEMPTS} failed: ${err.message}`);
      } finally {
        await page.close();
      }
    }
    throw lastErr;
  } finally {
    await browser.close();
  }
}

async function attemptLogin(page, email, password) {
  // Navigate to MPWR — normally lands on a splash page with a Login button
  // that redirects to Auth0. Observed 2026-08-30: the run failed because
  // page.click('button:has-text("Login")') matched a *disabled* type="submit"
  // button belonging to the login form itself (MPWR sometimes lands directly
  // on the Auth0 form, skipping the splash) — the click then hung waiting for
  // that button to become enabled, which never happens until the form fields
  // below are filled, so it timed out after 30s. Detect which case we're in
  // before deciding whether to click.
  await page.goto('https://mpwr-hq.poladv.com', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1500);

  const alreadyOnLoginForm = await page.$('input[name="username"]');
  if (!alreadyOnLoginForm) {
    // Click the Login button — triggers Auth0 redirect to auth.polaris.com
    await page.click('button:has-text("Login"), a:has-text("Login")');
    await page.waitForURL('**/auth.polaris.com/**', { timeout: 15000 });
  }

  // Auth0 Universal Login form
  await page.waitForSelector('input[name="username"]', { timeout: 10000 });
  await page.fill('input[name="username"]', email);
  await page.fill('input[name="password"]', password);

  // Submit and wait for redirect back to MPWR
  await Promise.all([
    page.waitForURL('**/mpwr-hq.poladv.com/**', { timeout: 30000 }),
    page.click('button[type="submit"]'),
  ]);

  // Give the app a moment to set cookies
  await page.waitForTimeout(2000);

  const cookies   = await page.context().cookies('https://mpwr-hq.poladv.com');
  const authCookie = cookies.find(c => c.name === '__xauth');
  if (!authCookie) throw new Error('__xauth cookie not found — login may have failed');

  // Strip "Bearer " prefix — MPWR_TOKEN stores just the JWT
  const jwt     = authCookie.value.replace(/^Bearer\s+/, '');
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  const exp     = new Date(payload.exp * 1000);

  console.log(`[refresh] Fresh JWT obtained`);
  console.log(`[refresh] Expires: ${exp.toISOString()} (${exp.toLocaleString('en-US', { timeZone: 'America/Denver' })} MT)`);

  return jwt;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const jwt = await fetchFreshToken();

  updateLocalEnv(jwt);

  if (process.env.RAILWAY_API_TOKEN) {
    console.log('[refresh] Pushing to Railway...');
    await pushToRailway(jwt);
    console.log('[refresh] Railway updated — new token active on next cron tick ✅');
  } else {
    console.log('\n[refresh] RAILWAY_API_TOKEN not set — set it in .env to enable auto-push.');
    console.log('[refresh] New token saved to .env. Copy it to Railway manually if needed.\n');
  }

  console.log('[refresh] Done ✅');
}

main().catch(err => {
  console.error('[refresh] Failed:', err.message);
  process.exit(1);
});
