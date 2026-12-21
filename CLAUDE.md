# Highmark Bot

AI texting + operations platform for Colorado Sled Rentals / Rabbit Ears Adventures (client id `csr_rea`), built by Whiteout
Solutions. Node.js/Express on Railway (auto-deploys `main`), Twilio, Claude, two Supabase databases. Sean (owner) is the person
you work for; he isn't a developer, so explain results in plain words.

This file holds only what you can't see in the code. The full build history (why things are the way they are, past incidents,
per-feature notes) is in `docs/HISTORY.md` — search it before changing a feature you don't know. `Roadmap` has what's planned next.

## How Sean wants changes made
- Work on a branch and open a PR. Merge only after Sean says OK in chat, because `main` deploys straight to production.
- Anything that changes how an email looks (ride recap, newsletter, booking email): send Sean `[TEST]` copies rendered from the
  branch first and wait for his OK (his rule since 2026-11-22). Queue them with `rideRecap.queueRecapEmail` to
  `recap_settings.test_to` (transport `gmail`, dry run); the Apps Script `drainQueue` sends them within 10 minutes. Images that only
  exist on the branch aren't on the live site yet, so embed them as data URIs and say so.
- Never send real email or texts to guests outside the systems Sean has switched on. Ride recaps are live (6 pm); guest SMS
  automation (`messaging_config`) is deliberately off.
- Database schema changes go in a `db1_*.sql` / `db2_*.sql` file; apply only after Sean OKs it, then note it in docs/HISTORY.md.
- Never write to MPWR (Polaris). Never print secret values.
- Guides never see teammates' phone numbers; money, booking source and discounts are managers only.
- After a merge: wait for both Railway services to deploy the new commit, then check `GET /` returns "Highmark running".
- Add a short dated entry to `docs/HISTORY.md` for each change. Edit this file only when a rule or hidden fact changes.
- No model names in commits, PRs or code.

## Testing
- Cloud sessions: `npm run test:cloud` (sets the proxy flag Node's `fetch` needs, Mountain time, and the Anthropic key alias).
  Locally / CI: `npm test`. It's a live run against the real DB1/DB2 (tagged test rows, cleaned up after), so don't run it while a
  GitHub CI run is going — they share rows and test phone numbers. CI (`.github/workflows/test.yml`) runs it on every PR.
- For a quick check, build a copy of `test.js` whose `main()` calls only the test groups you touched (e.g. `testGuideApp`,
  `testSnowReport`, `testGoogleInsights`) and run that, then the full suite via CI.
- The test server runs with `TEST_MODE=true` but writes to the shared production DB1, and the live cron worker delivers anything
  queued. So outbound fan-out code must refuse to enqueue under `TEST_MODE` (see `enqueueCampaign`, `scheduleFollowUps`).
- UI changes: preview with Playwright against a local `TEST_MODE` server, intercepting POSTs so nothing is written. Run Playwright
  scripts from the scratchpad, not the repo (the repo pins a different Playwright).

## Cloud session access (network secrets — send `Authorization: Bearer proxy-injected`)
- `https://highmark-bot-production.up.railway.app/api/v1/*` — outbound API (health, audience, previews, dry runs). Real sends need
  `dry_run:false` + `idempotency_key`; don't.
- `https://api.supabase.com/v1/projects/aiiguzslqiemksrvfvwk/database/query` — DB2 SQL (`"read_only":true` unless applying an
  approved change). DB1 (`qygcmdyxvjlzbmpdpesc`) is reached through the Supabase MCP connector.
- `https://backboard.railway.com/graphql/v2` — deployments + logs. Services: web `highmark-bot`
  `f19d84b0-8f97-4f8c-9391-616386560329`, cron `highmark-cron` `4fa2a047-aef1-4631-a19a-90cb9621dd68`, FH→DB2 writer `web`
  `bcca97fc-45b0-4571-a9eb-0513bd38dcd8` (repo `Bartoses/csr-webhook`).
- Not reachable from the cloud: Twilio, Resend, Apps Script / Gmail (needs Sean's Google login).
- GitHub: only `gh api` REST works. Merge with `gh api -X PUT repos/bartoses/highmark-bot/pulls/N/merge -f merge_method=squash -f sha=<head>`.

## Facts the code doesn't tell you
- **Two databases.** DB1 = the bot (conversations, leads, scheduled messages, portal users, operator phones, opt-outs — DB1 is the
  opt-out authority). DB2 = the CSR CRM (bookings, customers, contacts + consent, email sends, ride logs/media, recaps, work orders).
- **FareHarbor bookings reach DB2 through a separate service** (`Bartoses/csr-webhook`), wrapped as `raw_payload.booking`. Item,
  contact, referral (`online_booking_references`), discounts and opt-in flags live only in that payload. `fareharborNormalizer.js`
  links customer/activity so rows show in `daily_manifest`. MPWR/Polaris rows come from `mpwrSync.js` (pk `CO-…`).
- `daily_manifest.waiver_signed` is false for every row — waivers live in Smartwaiver, which has no live feed yet.
- FareHarbor rentals have one customer per sled; "Credit to <booking>" line items are rebooking credits, not discounts.
- **Email:** csr_rea's DNS is controlled by FareHarbor's web team, so the domain can't be verified with Resend. Guest email goes out
  through Sean's Gmail ("send as" info@coloradosledrentals.com) via the Apps Script in the "CSR Emails" project (`docs/apps-script/`,
  change process in `HANDOFF.md`, pushed with clasp from Sean's Mac). Opens are unreliable (Apple/Gmail auto-open); count clicks.
- **Consent:** `contacts.opted_in` and `email_marketing_consent` default TRUE in the schema, so always set them explicitly from a
  real choice. Marketing goes only to explicit consent unless a segment opts into grandfathered/assumed.
- **Morning text** (06:30) goes to `operator_phones` (DB1). A phone with all 4 locations ticked counts as the whole company and gets
  the one-message summary (`buildMorningSummary`); Sean wants it short, each number once, actions only in TO DO.
- `MPWR_TOKEN` is a ~24 h token refreshed daily by `.github/workflows/mpwr-token-refresh.yml`; if it goes stale only the MPWR sync
  degrades.
- **Numbers tab** (Guide app, managers) is the one place for sales/marketing numbers, compared with the same time last year. Google
  (GA4 + Search Console) is connected as sean@coloradosledrentals.com via an OAuth client in the `highmark-polaris-ingest` Cloud project.
  Rabbit Ears has its own GA4 property ("Rabbit Ears Adventures", tag since 2026-12-21), found by name on the same account.
- Railway services run in US East next to both databases. The system clock is UTC; Sean's dates are Mountain time.
- This repo is public — keep personal details and anything sensitive out of committed files.
