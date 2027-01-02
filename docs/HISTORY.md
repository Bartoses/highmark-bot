# Highmark Bot — build history

This was CLAUDE.md until 2026-12-19, when it was slimmed to the rules and hidden facts only (it had grown to 151 KB and every
session read all of it). Kept as the reference for why things are the way they are. New changes: add a dated entry under
"## Change log" at the end.


## What This Is
Summit is an AI SMS concierge built by Whiteout Solutions as a POC to demo to Steamboat Springs outdoor businesses (tour operators, lodges, activity companies) what an AI-powered guest texting service can do. Stack: Twilio + Claude API + Node.js/Express, deployed on Railway.

**Clients:**
- Colorado Sled Rentals + Rabbit Ears Adventures (CSR/REA) — +18335786496 (pending verification) | demo: +18668906657 (active)
- Lone Pine Performance — +18336489744 (pending verification)

**Railway URL:** https://highmark-bot-production.up.railway.app

---

## Roadmap
Before starting any new feature or task, read the `Roadmap` file in this directory. It defines the current state, phase priorities, and the strict order of next builds. Use it to understand what to build next and to avoid work that conflicts with planned direction.

---

## Rules — Follow These on Every Change
1. **Read the Roadmap** — check `Roadmap` to confirm the task aligns with current priorities
2. **Write tests** — add or update test cases covering the change
3. **Test locally** — run the full test suite and verify all scenarios pass
4. **Deploy** — commit and push to GitHub; Railway auto-deploys from `main`. CI
   (`.github/workflows/test.yml`) runs the full suite on every push/PR — keep it green.
5. **End-to-end verify** — run the Railway health check and confirm the deploy is live
6. **Update docs** — update CLAUDE.md, README.md, Roadmap, and memory files to reflect the change
7. **Email changes: send Sean test emails BEFORE any merge/deploy** (Sean's rule, 2026-11-22). For anything that changes an
   email's look (Ride Recap, newsletters, booking emails), queue `[TEST]` copies rendered from the branch's code to
   `recap_settings.test_to` (sean@coloradosledrentals.com) via `rideRecap.queueRecapEmail` (transport gmail, dry run; the Apps
   Script `drainQueue` sends them within 10 min) and wait for his OK. Images that only exist on the branch aren't on the live
   site yet: embed them as data URIs in the preview copies (Apple Mail shows them) and say so.

### CI (GitHub Actions — added 2026-06-10)
`.github/workflows/test.yml` runs `npm test` (full 2,615-case suite) on every push + PR.
It's a real integration run (spawns the server in TEST_MODE, hits live Supabase DB1/DB2 +
Anthropic), serialized via a concurrency group since tests share live rows + fixed test
phone numbers. Required repo secrets + non-secret env (FAREHARBOR_ENABLED=true,
CONFIRMATIONS_ENABLED=false, CLIENT_ID/NAME/PHONE, PERF_BUDGET_MULTIPLIER=3, TZ=America/Denver)
are in the workflow header. Set secrets with `gh secret set NAME` reading **stdin** — NOT
`--body -` (that stores the literal string "-"). Local gh uses
`GH_CONFIG_DIR=/Users/sbartosewcz/.gh-config` (~/.config is root-owned).
**TODO:** enable Railway "Wait for CI" to block deploys on red (pending a GitHub API incident
when first attempted; revisit). Until then CI is advisory.

**MPWR token refresh (`.github/workflows/mpwr-token-refresh.yml`, added 2026-07-04).**
`MPWR_TOKEN` is a ~24h JWT (see `mpwrSync.js` header) — when it expires, `highmark-cron`
crash-loops until a fresh one is pushed. This workflow runs daily (`0 13 * * *` UTC ≈
7am MT) on a GitHub-hosted runner: Playwright headless-logs into mpwr-hq.poladv.com
(`mpwrTokenRefresh.js`, now committed — was untracked before), extracts the fresh
`__xauth` JWT, and pushes it to both Railway services via the Railway GraphQL API
(`RAILWAY_API_TOKEN`), which auto-redeploys them. Secrets: `MPWR_EMAIL`, `MPWR_PASSWORD`,
`RAILWAY_API_TOKEN`. **Replaces** the prior macOS LaunchAgent (`com.highmark.mpwr-token-refresh`,
removed) — that ran from a personal laptop, so a missed 8am window (laptop asleep/offline)
left `highmark-cron` crash-looping for up to ~24h with no refresh until the next day
(happened 2026-07-03). The cloud runner has no such dependency. Verify health any time
with `gh run list --workflow=mpwr-token-refresh.yml` or trigger manually via
`gh workflow run mpwr-token-refresh.yml`.

**Crash-isolation fix (2026-07-06).** GitHub's own scheduled-workflow delivery is
best-effort — the 13:00 UTC schedule silently didn't fire on 2026-07-06 (no run at all
that day), so the token still went stale and `highmark-cron` crash-looped for ~2h until
manually re-triggered. Separately, the crash was worse than it needed to be:
`mpwrWorkOrders.runWorkOrderSync()` called `getToken()` **outside** its per-outfitter
try/catch (unlike `mpwrSync.runMpwrSync`, which already catches per-location), so the
expired-token throw propagated to `cron-worker.js`'s top-level catch → `process.exit(1)`
→ the **entire** worker died, blocking scheduled messages / operator digests / KB
refresh for that whole tick, not just the MPWR sync. Fixed: `getToken()` in
`runWorkOrderSync` is now try/caught (degrades to per-outfitter `{fleet, error}`), and
the MPWR sync window block in `cron-worker.js` is wrapped in its own try/catch as
defense-in-depth — an MPWR-side failure now only degrades MPWR, never the whole worker.
This does **not** fix GitHub's scheduling reliability — if the daily refresh keeps
getting silently skipped, add a second offset daily schedule as a cheap safety net.

**In-run retry + Node 24 (2026-09-10).** Run #71 (2026-09-09) failed with the
same symptom as the 2026-08-30 incident (`page.click` timing out on a
disabled Login button); run #72 (2026-09-10, next scheduled tick, unchanged
code) succeeded — confirms it's an occasional MPWR-side hiccup, not a broken
selector, but happening again means it's worth not waiting a full day to
self-heal. `fetchFreshToken` now retries the whole login flow once (fresh
page + full reload) before failing the run, so a one-off flake recovers
within the same run instead of leaving `MPWR_TOKEN` stale until the next
day's tick. Also bumped `actions/setup-node` to `node-version: 24` (GitHub
force-runs Node 20 actions on 24 anyway now and warns on every run — see
https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/).

**Runner pinned to ubuntu-24.04 (2026-10-24).** `ubuntu-latest` began migrating to
Ubuntu 26.04 (Oct 19, 2026); Playwright's `install --with-deps chromium` errors with
"does not support chromium on ubuntu26.04-x64", so the 2026-10-22 + 10-23 scheduled runs
failed in ~15s before ever logging in (the 10-21 run was a separate one-off Railway
"Not Authorized" after a successful login — local `RAILWAY_API_TOKEN` still validates, so
treated as transient). Fix: `runs-on: ubuntu-24.04`. Revisit once Playwright supports 26.04.
Follow-up: the `RAILWAY_API_TOKEN` secret was a project token (`highmark-refresh`) that Railway marked
"Token invalid" — reissued 2026-10-24. Project tokens can't run the `project(id)` lookup, so
`mpwrTokenRefresh.js` now (a) tries `Authorization: Bearer` then `Project-Access-Token`, and (b) falls
back to hardcoded production env + service IDs (`highmark-cron`, `highmark-bot`) if the lookup is
refused. If a service is ever recreated, update `FALLBACK_SERVICES`. Verified green (run 40104935051).

**Login-flow fix + repo-inactivity warning (2026-08-31).** Two issues surfaced together:
(1) GitHub emailed "workflow will be disabled soon" for `mpwr-token-refresh` — this is
GitHub's blanket 60-day-repo-inactivity auto-disable (any scheduled workflow in a repo
with no pushes in 60 days gets disabled; unrelated to whether the workflow itself has
been running/succeeding — this repo's last push before this fix was 2026-07-08, ~54
days). Any push resets the clock; no code change required, but if a repo goes quiet for
long stretches this will recur. (2) Run #60 (2026-08-30) genuinely failed — MPWR's
login page apparently landed directly on the Auth0 form instead of the usual splash
page, so `mpwrTokenRefresh.js`'s initial `page.click('button:has-text("Login")')`
matched the login form's own (disabled, unfillable-yet) submit button and hung 30s
waiting for it to become enabled. Fixed by detecting `input[name="username"]` before
deciding whether to click through a splash page at all. Runs #1–59 had all succeeded,
so this was a one-off site-side hiccup, not a long-standing break — but worth watching;
if it recurs, the login page structure may have changed for real and the selectors
need a proper update against the live site.

---

## File Structure
```
Roadmap                — project phases, priorities, next 5 builds — READ THIS BEFORE STARTING ANY TASK
clients.js             — per-client configuration registry + resolveClient(toNumber) — ADD NEW CLIENTS HERE
index.js               — main Express server, all bot logic, booking state machine; /sms route delegates to smsOrchestrator.js
smsOrchestrator.js     — /sms webhook body: keyword routing, opt-out gate, demo flow, booking state machine, lead capture, Claude default branch
voice.js               — Voice AI (Phase 1): Twilio Voice webhooks (/voice/incoming|status|recording), per-client agent config, TwiML builders, call logging to voice_calls, portal call-log endpoint
knowledgeBase.js       — FH items (24hr cron) + FH availability (3hr cron) + weather (1hr cron) + website (7-day cron, hash-gated) + crawler cron wiring
crawler.js             — Phase 2 whole-site crawler: crawlSite, classifyPageType, extractPageFacts (Haiku, hash-gated), buildCrawlerContext, runCrawlerForClient
clientConfig.js        — getRuntimeClientConfig(): merges DB settings into static client on every SMS request
phoneUtils.js          — phone normalization: normalizePhone, isValidPhone, formatPhoneForDisplay
livetruth.js           — live availability truth: isAvailabilitySensitive, resolveLiveTruth, buildTruthInstruction
conversationEngine.js  — config-driven conversation: getConversationConfig, buildMainMenu, routeMenuSelection
bookingConfirmations.js — FareHarbor webhook receiver + 30min bookings-by-create-date recovery poll + confirmation texts
fareharborNormalizer.js — links FareHarbor rows in DB2 `bookings` (customer_id/activity_id/total_cents) from raw_payload so they appear in daily_manifest; cron "recent" every tick + daily "full"; CLI: `node --env-file=.env fareharborNormalizer.js [--apply]`
fareharborContacts.js — mirrors FareHarbor guests into DB2 `contacts` with consent taken ONLY from FareHarbor's per-guest flags (never the table's default-TRUE); cron recent+daily full; CLI dry-runs by default
waiverImport.js — Smartwaiver CSV → DB2 `waivers` + `contacts` (email-match dedupe, email-only contacts, consent only from verified+ticked waivers, no DOB/licence stored); CLI dry-runs by default
customerFileImport.js — Polaris/MPWR "all riders" export (.xlsx/.csv) → DB2 `contacts`: dedupe within file (by email, phone-only rows folded) + against the CRM, consent `grandfathered` (never explicit), SMS never opted in, no DOB/address stored; CLI dry-runs by default
outboundApi.js — Bearer-key API (/api/v1) for Google Apps Script/automations: email + SMS audience preview, marketing send, booking-related (transactional) send; consent enforced server-side, dry-run by default, idempotent
outboundAudience.js — the single definition of "who may be emailed/texted" (segment → recipients + exclusion reasons); explicit consent by default, unknown segment fields rejected
emailSender.js — email queue → Resend batches → delivery tracking; claim-based (web + cron never double-send), consent re-checked at send time, Resend signed webhook → bounce/complaint suppression
rideMedia.js — ride photo/video Drive naming contract (Tour Photos/<YYYY-MM-DD>/"<Label> <time> - <Guide> - <NN>.jpg"), buildPhotoHint for recaps, pickRidePhotoName == Apps Script hmPickPhotoName_ (parity-tested)
rideRecap.js — Ride Recap: daily same-evening recap per finished FH ride (recap_settings/recap_tours/recap_log/recap_review/recap_rewards in DB2), renders branded HTML, queues transport='gmail' category='recap' rows (from_name + photo_hint for the Apps Script); referral-reward hook (off until reward_code); CLI previews by default
guideApp.js            — Guide Ride Log slice 1: signed briefing links (GUIDE_APP_LINKS, GUIDE_LINK_SECRET), today's FH departures by availability_pk, claim/split, ride_logs, photo upload → ride_media (hosted), handlers for /guide/api/*; public/guide.html = the phone page; open access via team code (GUIDE_TEAM_CODE, t='team:<code>:<staff phone>', any role) until Google sign-in; any-day browsing (‹ ›), "next booking" on an empty day, and GET /guide/api/season = every day of the season (Nov 1–Apr 30) with bookings/riders by location (managers past + future; guides upcoming + their own); managers also get per-booking price/paid/owed/source, a guide picker per booking (POST /guide/api/assign-booking) and Season → Report; bottom tab bar Today · Season · New · Settings; New = bookings made in the last 24 h/7 d/30 d with revenue (GET /guide/api/new); short-lived caches cleared on every save (`written()`), `?fresh=1` refresh. Railway services run in **US East (us-east4-eqdc4a)** since 2026-11-24, next to both Supabase DBs (were in Singapore)
googleInsights.js — Guide app Insights tab (managers): GA4 + Search Console via one "Sign in with Google" (refresh token AES-GCM encrypted in DB2 `google_connections`, db2_google_analytics.sql), plus bookings made (source, website button = FH `online_booking_references`, discount codes, partners) and email results from DB2, with plain-English findings; GET /guide/api/insights, /guide/api/google/connect, POST /guide/api/google/settings, GET /google/oauth/callback
snowReport.js — live snow report (Guide app Snow tab GET /guide/api/snow + the bot's snow_conditions KB): NRCS SNOTEL hourly (AWDB REST API; verified stations Rabbit Ears 709, Tower 825 + Dry Lake 457 = Buff Pass, Elk River 467 = Steamboat Lake/Hahns Peak, Elkhead Divide 1252 = California Park, Lynx Pass 607), NWS gridded forecast (Open-Meteo only as fallback — its free tier is non-commercial), CAIC avalanche danger matched by POLYGON (areaIds change daily), NWS alerts; per-source cache + failure isolation
recapSimple.js — Ride Recap "simple" template (recap_settings.template='simple'; default v1): renderSimpleRecap, hosted photos (POST /api/v1/recaps/photo → sharp → Supabase Storage recap-photos), route-map hero (recap_tours.map_url), live "Next storm"; preview: npm run recap:preview
emailTracking.js — marketing email opens + clicks: signed /e/c/ click links + /e/o/ open pixel (HMAC, EMAIL_TRACKING_SECRET), bot filter, DB2 `email_events`, per-campaign engagement stats
emailSuppression.js — address-level unsubscribe/suppress (every contact row carrying an email), do-not-email records
importUnsubscribes.js — legacy Google-Sheet unsubscribe list → suppression; CLI dry-runs by default
db2_email_sends.sql — DB2: per-recipient send queue + delivery log (APPLIED 2026-09-20)
docs/apps-script/ — Code.gs (Apps Script client that replaces the GmailApp+Sheet flow) + README (setup, env vars, API reference)
db2_contact_model.sql — DB2 migration: nullable contacts.phone, consent provenance/verification/suppression columns, CHECKs, `waivers` table (APPLIED 2026-09-20)
crm.js                 — contacts, campaigns, opt-out/opt-in (TCPA), auto-tagging; opt_outs writes to DB1, contacts mirror to DB2
chat.js                — interactive terminal chat simulator (no Twilio cost)
scheduler.js           — durable scheduled SMS: scheduleMessage() + processScheduledMessages()
cron-worker.js         — standalone Railway cron service entry point (node cron-worker.js, */5 * * * *)
test.js                — automated test suite (788 tests), spawns its own server on port 3099
demoFlow.js            — guided demo state machine for bookingMode=demo clients
demoAnalytics.js       — demo funnel event tracking: trackDemoEvent() + admin summary/events endpoints
followUpEngine.js      — lead follow-up sequencing: scheduleFollowUps() + checkAndMarkLeadEngaged()
campaigns.js           — campaign engine: createCampaign, selectAudience, enqueueCampaign, getCampaignStats
adminCampaigns.js      — campaign admin routes: POST/GET/PATCH campaigns + POST :id/send
emailTemplates.js      — Email Marketing: curated templates (newsletter/promo/season_announcement/thank_you), merge-field rendering, CAN-SPAM footer, HTML shell
emailCampaigns.js      — Email Marketing: email_campaigns CRUD, selectEmailAudience (crm_contacts/custom_emails), previewEmailCampaign, sendTestEmail
emailDomains.js         — Email Marketing Phase 2: per-client Resend sending domain — DB CRUD + resolveSendFrom() gate (verified-only)
resendDomains.js        — thin Resend Domain API wrapper: registerDomain/fetchDomain/triggerVerify, degrades gracefully
adminEmailCampaigns.js — Email Marketing portal routes: CRUD + templates + audience-preview + preview + send-test + public /email/unsubscribe/:token
portalAuth.js          — portal JWT middleware factory: makePortalAuth(supabase) + resolvePortalClientId(req)
adminPortal.js         — portal API handlers: dashboard, leads, campaigns, analytics, settings + admin user mgmt
adminInvites.js        — invite lifecycle handlers: create, info, accept, revoke, resend, deactivate; auto-delivers via emailService.js (email) or Twilio SMS fallback
emailService.js        — Resend-backed transactional email (portal invites): sendEmail(), buildInviteEmail(); degrades to {sent:false} when unconfigured or TEST_MODE
leads.js               — lead capture module: saveLead() + notifyBusinessOfLead() for informational clients
adminLeads.js          — admin lead management: list, get, update, summary routes
adminScheduledMessages.js — scheduled message queue visibility: GET /admin/scheduled-messages
adminClients.js        — client provisioning: create/update/list/readiness routes
selfSignup.js          — Sprint 7: public self-serve signup + onboarding status/approve handlers
smsOptIn.js            — Progressive SMS opt-in (Prompt 7B): isSmsIntent, detectConsentReply, copy builders
onboardingConfig.js    — auto-config pipeline: startAutoConfig, commitDraftToDb, getDraft, slugifyName, buildNextSteps
virtual-test.sh        — Twilio Virtual Phone test runner (10 scenarios)
verticals.js           — Sprint 6: vertical landing pages (/tour-operators, /snowmobile-rentals, /service-businesses) — VERTICALS config + renderVerticalPage(slug)
public/portal-login.html — client portal login page
public/portal.html     — client portal SPA: Dashboard, Leads, Campaigns, Partners, Analytics, Settings, Users & Access
public/portal-accept.html — invite acceptance page
public/signup.html     — Sprint 7: public self-serve signup form (businessName, websiteUrl, email, password)
public/portal-onboarding.html — Sprint 7: polling page for crawl status + draft preview + approve
partnerActivities.js   — Sprint 5: partner distribution — scoring, season filter, /track/partner resolver (Source 5 in bookingLinks)
ownerMode.js           — owner detection (detectOwner) + Phase X system prompt (buildOwnerInstruction) + pending-action confirmation gate
operatorIntentParser.js — deterministic operator NLP: detectOperatorIntent, parseDateRange, parseSeasonRange, extractCompanyFilter, isVagueFollowUp, mergeOperatorContext, extractOperatorContext
operatorBriefing.js    — operator command shortcut (detectAndHandleOperatorCommand), morning briefing builder, operational issue detection, per-employee location scoping + FLEET work-order section
mpwrWorkOrders.js      — MPWR fleet work-order sync (open WOs per outfitter → DB2 work_orders); reuses mpwrSync token + turbo-stream decoder
priorityEngine.js      — Operator Intelligence 2.0: deterministic issue scoring (scorePriorities/buildTodaysPriorities); ranks "what needs attention" per role
operatorRoles.js       — Operator Intelligence 2.0: role model (8 canonical + legacy normalize), detail tiers, ROLE_PROFILES (focus/cardOrder/priority weights)
mpwrSync.js            — MPWR (Polaris) booking sync → DB2; exports getToken + decodeMpwrStream (shared by mpwrWorkOrders.js)
actionEngine.js        — owner BI action handlers: get_bookings_by_date_range, report, daily_summary, get_lead_summary, send_campaign + buildOperatorInsight + Phase-X format helpers
agentOrchestrator.js   — multi-agent orchestrator (runOrchestrator); routes owner mode through detectAndHandleOperatorCommand before Claude
db1_schema.sql         — DB1 migration (Supabase Project 1 SQL editor)
db2_crm_schema.sql     — DB2 CRM schema (Supabase Project 2 SQL editor)
railway.json           — Railway deployment config
PROMPTS.md             — Session starter prompts
.env                   — local secrets (never commit)
```

**SQL migrations** (run once in Supabase DB1 SQL editor):
`db1_clients.sql`, `db1_client_pages.sql`, `db1_crawl_settings.sql`, `db1_lead_capture.sql`, `db1_lead_mgmt.sql`, `db1_lead_name.sql`, `db1_lead_followup.sql`, `db1_campaigns.sql`, `db1_portal.sql`, `db1_portal_invites.sql`, `db1_demo_analytics.sql`, `db1_cancellation_sent.sql`, `db1_opt_outs.sql`, `db1_waitlist.sql`, `db1_partner_activities.sql`, `db1_onboarding_status.sql`, `db1_sms_consent.sql`, `db1_operator_phones.sql`, `db1_operator_phones_rls.sql`, `db1_conversation_type.sql`, `db1_processed_messages.sql` (P0-4 inbound idempotency; applied to DB1 + RLS enabled), `db1_conversation_lock.sql` (P1-1 optimistic concurrency: `conversations.lock_version` — applied to DB1), `db1_voice.sql` (Voice AI: voice_numbers, voice_agents [+ai_enabled, voice], voice_calls — applied), `db1_voice_spam.sql` (Phase 4 shared spam network: spam_numbers — applied), `db1_operator_locations.sql` (per-employee briefing scoping: `operator_phones.locations TEXT[]` — applied to DB1), `db2_work_orders.sql` (+ RLS; MPWR fleet work orders — applied to DB2), `db1_operator_intelligence_2.sql` (OI 2.0: widen `operator_phones.role` to 8 canonical roles + `briefing_detail` to 4 tiers + add `display_name` — applied to DB1), `db1_dashboard_layout.sql` (OI 2.0 Phase 2: `portal_users.dashboard_layout` JSONB for Mission Control — applied to DB1), `db1_portal_invites_delivery.sql` (`portal_invites.phone` + `delivery_method` for auto-delivery — applied to DB1), `db1_email_campaigns.sql` (Email Marketing: `email_campaigns` table — applied to DB1), `db2_email_consent.sql` (Email Marketing: `contacts.email_marketing_consent` / `.email_unsubscribed_at` / `.email_unsubscribe_token` — applied to DB2), `db1_email_domains.sql` (Email Marketing Phase 2: `client_email_domains` table — **NOT YET APPLIED**, run in DB1 before using the per-client sending domain card), `db2_email_sends.sql` (DB2 — email send queue + delivery log; **applied 2026-09-20**), `db2_contact_model.sql` (DB2 — clean contact model for email+SMS outreach; **applied 2026-09-20**, see "Contact model + waiver import"), `db2_ride_recap.sql` (DB2 — Ride Recap tables + `email_sends` recap columns; **applied 2026-11-22**), `db2_ride_media.sql` (DB2 — Guide app photo ↔ departure/booking map; **applied 2026-11-23**), `db2_ride_logs.sql` (DB2 — Guide app: `ride_assignments`, `ride_logs`, `staff`, `recap_tours.route`, `ride_media` hosted columns; **applied 2026-11-23**), `db2_guide_ops.sql` (DB2 — Guide app: `shuttle_runs` van runs, `booking_equipment` sled/trailer per booking, `booking_staff_notes`; **applied 2026-11-23**; app: POST /guide/api/run, /guide/api/equipment, /guide/api/note), `db2_shuttle_settings.sql` (DB2 — Guide app: `shuttle_settings` per location [pickup lead minutes, fixed pickup times, start point, meeting spots, return minutes, seats] + `shuttle_runs.location`; **applied 2026-11-24**; app: Settings → Shuttles, POST /guide/api/admin/shuttle), `db2_ride_recap_v2.sql` (DB2 — `recap_settings.template` + `recap_tours.map_url` + storage buckets; **applied 2026-11-23**, csr_rea `template='simple'` since 2026-11-23, Grand Tour `map_url` set)

---

## Multi-Client Architecture

Client config lives in `clients.js` — edit that file to add or update clients.
Each client entry defines: `id`, `botName`, `tone`, `inboundPhones`, `supportPhone`, `handoffPhone`,
`bookingMode`, `fareharborCompanies`, `scrapeUrls`, `snotelStations`, `bookingUrls`, `services`, `faq`, `hours`, `crmEnabled`, `openerText`, `handoffReply`.

**To onboard a new client:**
1. Add an entry to `CLIENTS` in `clients.js`
2. Set `<CLIENT>_TWILIO_NUMBER` env var in Railway
3. No other code changes required — `resolveClient(toNumber)` routes automatically

**bookingMode values:** `fareharbor` | `informational` | `lead_capture` | `call_only` | `static_links` | `hybrid` | `api_live_booking` (alias for fareharbor) | `demo`

**Current clients:**
| Client | ID | Mode | Twilio Number |
|---|---|---|---|
| Colorado Sled Rentals + Rabbit Ears Adventures | `csr_rea` | `fareharbor` | +18335786496 (pending) · demo: +18668906657 |
| Lone Pine Performance | `lone_pine` | `informational` | +18336489744 (pending) |
| Highmark Demo | `highmark_demo` | `demo` | +18668906657 (active) |

**Railway env vars still needed per deployment:**
- `FAREHARBOR_ENABLED` — `true` for Tier 2 FH access
- `CONFIRMATIONS_ENABLED` — `true` when ready to text real guests
- `CONFIRMATIONS_TEST_PHONE` — redirect all confirmation texts here while testing

---

## Testing

### Local interactive chat (no Twilio cost)
```bash
npm run chat
```
Commands: `/reset` (fresh conversation), `/quit`

### Claude Code cloud sessions (environment `highmark-bot`, added 2026-11-22)
Run the suite with **`npm run test:cloud`**, not `npm test`. It sets `NODE_USE_ENV_PROXY=1` (Node's
built-in `fetch` ignores the cloud proxy without it → every Supabase call fails with "fetch failed"),
`TZ=America/Denver`, and maps `HIGHMARK_ANTHROPIC_API_KEY` → `ANTHROPIC_API_KEY` (the key is stored
under that name so Claude Code itself doesn't pick it up).
- DB1/DB2 keys are **network secrets** injected by the proxy (`apikey` header); `SUPABASE_KEY` /
  `CRM_SUPABASE_KEY` in the environment are placeholders. Code reading them still works.
- Like CI, this is a **live** run: it writes + cleans up tagged test rows in DB1/DB2. Don't run it while a
  GitHub CI run is in progress (they share test rows and phone numbers).
- FareHarbor keys are environment variables (added 2026-11-22). No Anthropic key by default, to save credits:
  the ~4 Claude-call checks fail fast with a placeholder key and spend nothing (CI covers them). Baseline
  2026-11-22 before FH keys: 3,253 pass / 7 fail (4 Claude + 3 FareHarbor). CI remains the full gate.
- Twilio and Resend hosts are not on the network allowlist, so nothing can text or email from a cloud session.
- **Production access via network secrets** (send `Authorization: Bearer proxy-injected`; the proxy swaps in the real key):
  - `https://highmark-bot-production.up.railway.app` — `OUTBOUND_API_KEY` → `/api/v1/*` (health, email
    audience/preview, dry-run + `[TEST]` sends). Real sends still need `dry_run:false` + `idempotency_key` — don't.
  - `https://api.supabase.com` — Supabase personal access token; sees the **CRM (DB2, `aiiguzslqiemksrvfvwk`) only**.
    SQL: `POST /v1/projects/aiiguzslqiemksrvfvwk/database/query {"query":…,"read_only":true}`. Apply DDL only
    after Sean reviews the migration file. DB1 (`qygcmdyxvjlzbmpdpesc`, "Chatbot") is reachable via the Supabase MCP connector.
  - `https://backboard.railway.com/graphql/v2` — Railway account token: deployments + `deploymentLogs` for
    `highmark-bot` (svc `f19d84b0-8f97-4f8c-9391-616386560329`), `highmark-cron` (`4fa2a047-aef1-4631-a19a-90cb9621dd68`),
    and "CSR Ops Report & Webhooks" / `web` (`bcca97fc-45b0-4571-a9eb-0513bd38dcd8`, the csr-webhook FH→DB2 writer).
- Not reachable from the cloud: Apps Script / Gmail delivery (`Higmark.gs`, needs Sean's Google login), Twilio, Resend.

### Full automated test suite
```bash
npm test
```
Spawns its own server on port 3099. Runs all 788 scenarios automatically.

### Server + curl tests (TEST_MODE)
```bash
# Terminal 1:
npm run dev:test
# Terminal 2:
curl http://localhost:3000/
curl -s -X POST http://localhost:3000/sms \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "Body=Hey&From=%2B15550001234&To=%2B15559999999"
```

### Twilio Virtual Phone testing
```bash
./virtual-test.sh          # show scenario menu
./virtual-test.sh 1        # new guest greeting
./virtual-test.sh 9        # DEMO trigger
```
Virtual Phone (acts as customer): `+18777804236`
Scenarios: 1=greeting, 2=snow conditions, 3=beginner booking, 4=experienced rider, 5=group of 8 handoff, 6=explicit handoff, 7=sentiment escalation, 8=reservation lookup, 9=DEMO trigger, 10=SUMMITDEMO

### Key scenarios to verify after every change
1. **Greeting** — fresh number gets the seasonal hardcoded opener
2. **Weather/forecast** — "snow forecast" returns live temps + 3-day forecast from LIVE DATA
3. **Booking menu** — "I want to book a tour" → numbered list of REA tours + CSR browse link
4. **Tour pick** — reply "2" → correct individual booking link sent
5. **No availability** — date with no slots → explicit message + browse-all links
6. **Same-day** — "can I book for today" → policy message + next available date
7. **Handoff** — "I want to speak to a person" returns handoff with client.handoffPhone
8. **Booking after handoff** — asking about tours after handoff re-engages (does NOT get redirect)
9. **HELP** — returns program info + STOP instruction + phone number
10. **STOP** — opt-out confirmation sent, subsequent messages dropped
11. **Reset** — `/reset` clears conversation and greeting fires again
12. **Rate limiting** — 11th message from same phone in 1 min returns 429

---

## Deployment
```bash
git add <changed files>    # never commit .env
git commit -m "your message"
git push origin main
curl https://highmark-bot-production.up.railway.app/
```
Expected: `{"status":"Highmark running ✅", ...}`

---

## Architecture Notes

### SMS Flow (per message, in order)
0. Twilio signature validation (P0-1) → 403 on forgery
1. Rate limiting (IP + phone)
1.5. **ACK-first + idempotency (P0-4, real SMS only):** respond `<Response></Response>`
   to Twilio immediately, then `claimInboundMessage(MessageSid)` — a duplicate (Twilio
   retry) is dropped. The reply is delivered out-of-band via `messages.create`, so the
   webhook never blocks on Claude (no 15s-timeout retry storms). TEST_MODE/UI keep the
   synchronous JSON response. `ack()` helper sends the empty TwiML exactly once.
2. STOP/HELP/START keywords (TCPA — processed before anything else)
3. Opted-out gate (silently drop)
4. Load conversation from Supabase
5. `checkAndMarkLeadEngaged()` — marks lead engaged if they replied
6. `getRuntimeClientConfig()` — merge DB settings into client object
7. Demo routing (`bookingMode=demo` → `handleDemoFlow()`, bypasses all production logic)
8. Intent + sentiment classification
9. Booking mode routing (per client.bookingMode)
10. Claude called with system prompt + KB context
11. Save conversation to Supabase
12. CRM upsert/tagging — only if `client.crmEnabled` is true
(`processed_messages` table = idempotency keys; cron worker prunes rows >3 days old.)

### Conversation Stage Machine
`new → discovery → engaged → considering → high_intent → lead_captured → closed | handoff`
Stored in `booking_data._stage` (no schema migration needed). Never downgrades. Frustrated → handoff.
Commercial Decision Layer (`buildResponsePlan`) runs before every Claude call: enforces answer-first, expertise-first behavior. `containsPhoneAsk()` post-validates and regenerates if needed.

### Webhook Security (P0-1)
`/sms` is guarded by `validateTwilioSignature` (twilioSignature.js) BEFORE the rate
limiters — forged requests get `403 <Response></Response>` and never reach the handler
or burn Claude/Twilio spend. Verifies the `X-Twilio-Signature` HMAC against the
reconstructed request URL + POST params using `TWILIO_AUTH_TOKEN`.
- **Bypasses** (no signature expected): `TEST_MODE=true`, and authenticated UI/console
  requests (`isUiReq`, x-internal-key).
- **Env knobs:** `TWILIO_VALIDATE=false` = ops kill-switch to disable validation without
  a deploy; `PUBLIC_BASE_URL` = override the signed-URL base if proxy host reconstruction
  is wrong (set to `https://highmark-bot-production.up.railway.app` if needed).
- Validation is ACTIVE in prod whenever `TWILIO_AUTH_TOKEN` is set. If legit inbound SMS
  starts returning 403, set `TWILIO_VALIDATE=false` to restore service immediately, then
  fix `PUBLIC_BASE_URL`.
- `evaluateTwilioRequest` (pure) is unit-tested.

**FareHarbor webhook auth (P0-2)** — `/fareharbor/webhook` (+ `/fareharbor/webhook/:token`)
gated by a shared secret in `FAREHARBOR_WEBHOOK_SECRET`. Secret accepted via path
segment (most robust), `?token=`, or `x-webhook-secret` header; forged requests → 403.
- **Opt-in / non-breaking:** if the env var is UNSET, the webhook stays open (current
  behavior) and logs an "UNAUTHENTICATED" warning. To enable: set the env var AND append
  the secret to the FareHarbor dashboard callback URL (e.g. `.../fareharbor/webhook/<secret>`).
- `secretsMatch` (constant-time) + `evaluateFareharborWebhook` (pure) are unit-tested.

### Rate Limiting
- **IP limiter** — 30 req/min per IP (express-rate-limit, in-memory; coarse bot filter,
  acceptable per-instance)
- **Phone limiter** — 10 msg/min per phone number, backed by the **shared store** (P0-5):
  Upstash Redis when configured, in-memory otherwise. Holds correctly across multiple web
  instances; fail-open on store error.
Both return `<Response></Response>` TwiML on 429.

### Shared Store (sharedStore.js — P0-5)
KV abstraction so rate-limit counters + the daily-summary cache work across web instances.
Backends: **Upstash Redis (REST)** when `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`
are set; **in-memory** (TTL Map) otherwise — identical to prior behavior, so deploying before
provisioning Upstash is zero-risk. `@upstash/redis` is lazy-imported only when configured.
API: `incrWithTtl(key, ttlSec)` (atomic fixed-window counter), `cacheGet/cacheSet(key,val,ttlSec)`,
`storeMode()` (surfaced in `GET /` health as `store`). Set the two env vars on BOTH the web
and cron services for full cross-process sharing. AI-insights cache is already DB-backed (shared).

### Conversation Store
Persisted in Supabase DB1 `conversations` table, keyed by (from_number, to_number):
```js
{
  messages:               [{ role, content, timestamp, intent, sentiment }],
  booking_step:           null | 1 | 2 | 3 | 4,
  booking_data:           { activity, date, groupSize, company, booking_pk, menuOptions },
  handoff:                false,
  consecutive_frustrated: 0,
  session_type:           "live" | "test",
  client_id:              "csr_rea",
  lock_version:           0   // P1-1 optimistic-concurrency counter (see below)
}
```

**P1-1 — optimistic concurrency (saveConversation, index.js).** `getConversation`
(select *) → mutate → `saveConversation` is a read-modify-write; two concurrent inbound
messages from the same phone (or a Twilio retry that slips past the MessageSid claim) both
load the same base row and a full-row upsert would last-write-wins, clobbering a turn.
`saveConversation` now does a **compare-and-swap on `lock_version`**: `UPDATE … WHERE
from_number AND to_number AND lock_version = <read value>` SET … `lock_version+1`. On a lost
race (0 rows updated) it reloads the winner's row, **merges this turn's new messages** onto
the winner's latest history (`diffNewMessages` by object identity — survives the `slice(-10)`
truncation; `mergeConversationMessages` bounded to 20), and retries (up to 6×, one per
serial writer ahead of it). `getConversation` stamps transient `_lockVersion` +
`_loadedMessages` (a snapshot copy, NOT the live array) on the convo; neither is persisted.
**Degrades gracefully:** if the `lock_version` column is absent (`isMissingColumnError`) or on
any unexpected error / retry exhaustion, it falls back to the prior last-write-wins upsert —
so deploying before running `db1_conversation_lock.sql` is zero-risk. Pure helpers
(`buildConversationRow`, `diffNewMessages`, `mergeConversationMessages`, `isMissingColumnError`)
are unit-tested. Migration `db1_conversation_lock.sql` (additive `ADD COLUMN IF NOT EXISTS`)
applied to DB1.

### Booking State Machine
- `null` — not started
- `1` — tour menu shown, waiting for guest to pick
- `2` — booking link sent
- `3` — confirmation text sent
- `4` — 30-min follow-up sent

### Booking Rules
- Same-day bookings NOT allowed — minimum 1 day advance booking required
- Availability window always starts from tomorrow
- Groups 6+ always handoff
- `informational` clients: booking intent → 3-step lead capture (if `leadCaptureEnabled`) or phone CTA

### Reporting — revenue by all 4 locations + cleaner visuals (2026-06-26)
Operations revenue was grouped by the **coarse** `daily_manifest.location` (only Steamboat/Kremmling — North Routt + Rabbit Ears were lumped into Steamboat). `resolveBookingLocation(bookings.location, activity, manifest.location)` (adminOperations.js) now resolves the finest location per row: MPWR `bookings.location` wins → else `deriveLocationFromTitle(activity)` (mpwrSync) → else the coarse manifest location. Applied at the shared fetches (`fetchBookingsForRevenue`, `fetchBookingsInWindow` both dims), so **revenue-by-location, tomorrow-prep, and the bookings list all split across Kremmling / Steamboat / North Routt / Rabbit Ears**; labels capitalized via `capLoc`. The portal Operations revenue render (`renderRevenue`) was cleaned up: **Revenue by location is the hero** (full-width bars + $ + bookings + % of total), Revenue by guide is **hidden when everyone's Unassigned** (was redundant), and the 30-day daily breakdown is collapsed into a `<details>`. The Mission Control **revenue widget** gained a "Next 7d by location" mini-breakdown (`revenue.by_location`). The **SMS briefing** matches: `enrichManifestRows` (operatorBriefing.js) now resolves the finest location for every manifest row (`bookings.location → deriveLocationFromTitle(activity) → coarse`), so the today/upcoming location lines split all 4 posts, and the 💰 revenue card adds a `By location (7d): Kremmling $… · Rabbit Ears $… · …` line (when >1 location has revenue).

**Revenue window + 4-location split fix (2026-06-26, follow-up).** Two related changes:
(1) **The location split was still Steamboat-only past 7 days** — `getUpcomingManifest()` (operatorBriefing.js) returned the coarse `daily_manifest.location` because it never called `enrichManifestRows`. It now routes the deduped rows through `enrichManifestRows(deduped, crmSupabase)`, so the finest location resolves in **both** the Mission Control revenue widget and the SMS briefing revenue card (verified live: next-30d csr_rea now splits Rabbit Ears \$2,112 + North Routt \$1,302 out of Steamboat). (2) **Revenue widget date-range window** — `handlePortalDashboardWidgets` (adminPortal.js) accepts `?rev_days=7|14|30|90` (default 7) and fetches a separate revenue-window manifest (`getUpcomingManifest`/`getUpcomingRevenue` at the wider window) for `revenue.upcoming`, `revenue.upcoming_bookings`, and `revenue.by_location`; the fixed-7-day "Upcoming Week" card is unchanged. The portal revenue widget renders a touch-friendly `7d/14d/30d/90d` segmented control (`mcSetRevDays`, persisted in `_mcState.revDays`) with per-location bars + booking counts + an empty state.

### Messaging pipeline audit — MPWR conversation tracking + branding fix (2026-07-01)
Full review of the portal Messaging page + guest-lifecycle SMS pipeline (`messagingEngine.js`, `bookingConfirmations.js`, `mpwrSync.js`, `scheduler.js`). Live-data finding: `messaging_config` for csr_rea has **every automation toggle OFF** (confirmations, cancellations, reminders, post-experience) as of this audit — confirmed intentional by the owner (not flipped in this session), but 3 underlying code gaps were fixed so the pipeline is correct whenever it's turned on:
1. **MPWR/Polaris (RZR) bookings never seeded a conversation.** `sendPolarisConfirmationIfNeeded` (mpwrSync.js) sent the confirmation text but skipped the equivalent of `preSeedConversation` — only the FareHarbor webhook path did this. Result: RZR guests (today's dominant booking source) never got `session_type='confirmed_guest'`, so the cancel/reschedule auto-replies never fired and the portal Conversations tab showed nothing for them. Fixed by extracting a shared `preSeedConfirmedGuestConversation(supabase, { guestPhone, toNumber, confirmationText, bookingData })` in messagingEngine.js — `bookingConfirmations.js`'s FH-specific `preSeedConversation` now delegates to it (byte-identical behavior), and `sendPolarisConfirmationIfNeeded` calls it too after a successful Polaris confirmation send. New shared `friendlyDateFromYmd` helper in mpwrSync.js (used by both the confirmation text and the pre-seed).
2. **Reminders/post-experience/30-min follow-up were invisible in the portal.** Only the initial confirmation ever got written to `conversations.messages` — scheduler.js's `processSingleMessage` just calls Twilio directly for every scheduled type. New `trackAutomatedMessage(supabase, { phone, toNumber, body, messageType })` (messagingEngine.js) does a best-effort read-then-append (not the full lock_version CAS `saveConversation` uses in index.js — deliberately lighter since these are low-frequency scheduled sends and scheduler.js runs standalone in `cron-worker.js`, which does not import index.js). Wired into scheduler.js for `reminder_24h`/`reminder_same_day`/`post_experience`/`booking_followup`, and into bookingConfirmations.js's cancellation-text send.
3. **Branding bug** — `DEFAULT_TEMPLATES` (confirmation/booking_followup/reminder_24h/reminder_same_day/post_experience) hardcoded "Colorado Sled Rentals"; a Rabbit Ears Adventures guest reminded via the FH path (or an REA past booking sent a manual post-experience text) would get the wrong brand name. Templates now use `{business}`; `resolveTemplate` defaults it to "Colorado Sled Rentals" when omitted (backward compatible). New `resolveBusinessName(shortname)` maps FH company shortnames → brand name; `scheduleReminders` derives it from `booking.company?.shortname`, `handlePortalRunPostExperience` (adminPortal.js) now selects DB2 `bookings.company` and passes it through. MPWR/RZR bookings are always genuinely CSR-branded (no REA equivalent), so `sendPolarisConfirmationIfNeeded` needed no change here.
- **Known limitation carried forward (not fixed — flagged for a future session):** `preSeedConfirmedGuestConversation` (like the prior FH-only version) REPLACES the conversation row on upsert — a repeat guest's prior thread history is not preserved across a new booking confirmation.
- All 3 fixes are inert while `messaging_config` stays all-OFF (every new code path is downstream of the existing enable_* gates or a manual admin action) — safe to deploy without changing live guest behavior. +16 tests in `test66` (messagingEngine.js) covering branding + the two new conversation-tracking helpers. 2856/2856 passing.

### Booking source + "made today" reporting (2026-06-30)
DB2 now captures, per MPWR booking, **how it came in** and **when it was actually created** — distinct from when the trip takes place. Fields on `bookings` (exposed in the `daily_manifest` view): `booked_at` (true creation timestamp from MPWR `order.createdDate`), `booking_method` (raw MPWR `order.bookingMethod`), `booking_source` (normalized bucket). Mapping (`normalizeBookingSource` in mpwrSync.js): `outfitter → walkin_phone` (staff booked it, walk-in/over-the-phone), `advWhiteLabel → online` (outfitter's own Polaris-powered site), `adv → marketplace` (Polaris Adventures consumer marketplace); unknowns pass through lowercased. Populated by `upsertOrder` every sync (active 90-day window); migration `db2_booking_source.sql` + view recreation applied to DB2.
- **New "booked" query dimension** (actionEngine `fetchBookingRows` `dateField`, intent `date_dimension:"booked"` via `isBookedDimension`). "how many bookings **made** today", "**new** bookings this week", "**created** yesterday", "**booked** today" filter by `booked_at` (not `start_at`) and add a **How they booked** source breakdown. Bare "bookings today" still = the day's manifest (trips taking place). A zero "made today" is answered as "No bookings made today yet" (no 90-day broaden). **List mode shows both dates** per line: trip date + `booked <date> (<Source>)`.
- **Briefing** `📥 BOOKED (made)` section (`getBookingsMadeStats` + `formatBookedRecently`): today/yesterday/last-7-days counts + revenue + 7d source mix + a "text 'booked today' to learn more" nudge. Suppressed for location-scoped recipients (company-wide aggregate). Injected in `buildActionCardBriefing` before the reply menu.
- **Portal** Operations → "📥 Booked (new orders)" card (`renderOpsMade`): today/yesterday/7d stat tiles + a How-they-booked bar breakdown. `GET /operations/summary` returns a pre-labeled `made` block.
- **Limitation:** the MPWR sync pulls a rolling **90-day-forward** window (by trip date), so a booking created recently for a trip >90 days out isn't captured until it enters the window; historical bookings (outside the window) have null `booked_at`/`booking_source`. Covers the near-term ("made today/yesterday/7d") case fully.

### Mobile-first UX pass — Leads + Operations cards, role-aware briefing menu (2026-06-26)
A focused mobile-first pass (PR #16) across the three daily-driver surfaces; verified via a Playwright render harness (375/390/1100px) + unit tests, suite 2797/2797.
- **Leads list → cards (public/portal.html `loadLeads`).** The 7-column table horizontal-scrolled on mobile; replaced with a tappable **card list** (`.lead-card`, works at 320px): whole card opens the detail panel (action controls `stopPropagation`), inline **Call/Text** (`tel:`/`sms:`) that are full-width thumb targets on mobile / a compact cluster on desktop (`Open →` pushed right), a status pill that **recolors in place** on inline change (`inlineStatusChange` swaps `pill-*`), a left rail flagging **new** (blue) / **contacted** (amber), and a "N new leads need a first touch" summary line. List capped at 860px on desktop for readability.
- **Operations bookings table → mobile cards (public/portal.html `renderOpsBookingCard` + `#opsCardList`).** The 8-col table hid Location + Status on mobile and had 11px tap targets. A card list shows ≤720px (desktop keeps the full **sortable table** — both populated from the same sorted rows in `renderOpsTableRows`): time + status pill, customer + pax, **activity · location** (no longer hidden), color-coded risk pills (Waiver / $due / No guide / VIP / Repeat), 44px Text/Call/Open. Reuses `openOpsBooking` + `statusPill`. The old mobile column-hiding CSS was removed in favor of the card swap.
- **Briefing → role-aware reply menu (operatorBriefing.js `buildReplyMenu`).** The SMS footer always listed all 8 commands; now it shows only those relevant to the recipient's role (owner/GM = all 8 unchanged, mechanic = 3, guide = 4), packed ≤4/line. **Canonical numbers never change** (every inline "Reply N" + `OPERATOR_MENU` depend on them); `1 Schedule` + `8 Ask AI` are universal. `ROLE_REPLY_MENU` maps role→numbers; pure + exported; +5 tests in `testOperatorIntelligence2`.

### Voice — listen window + operator-call exclusion (2026-06-27)
PR #23, voice.js. From a real test call that ended at ~29s. Suite 2810/2810.
- **Early-cutoff fix.** `buildGatherTwiml` set no explicit `timeout`, so Twilio's 5s default cut off a caller who paused to think after the receptionist asked a question; with the no-input limit at 2 it gave up after one reprompt and tried to transfer (to the owner's own number → fail). Added `timeout="8"` to every Gather + raised the no-input limit to 3 (two reprompts).
- **Operator exclusion.** `runMissedCallRecovery` now skips recovery SMS + conversation tracking when the caller is a registered operator/owner phone (`isRegisteredOperator`, mirrors `leads.saveLead`) — staff calling in are internal, not a guest communication. (Confirmed live: the answered-call → conversation-thread path works end-to-end; the only artifact was the owner calling from their operator number appending turns to their operator thread.)

### Settings editable-form polish (2026-06-27)
PR #22, public/portal.html.
- **Real toggle switches.** The Conversation card used `.toggle`/`.toggle-slider` classes that had **no CSS** (rendered as bare checkboxes). Added iOS-style switch CSS (on/off/disabled/focus-ring) and converted the **Features** card + **human-handoff** control to the same `.toggle-row` markup — every on/off control is now one consistent switch.
- **Sticky save bar.** The Save button sat at the bottom of a long multi-card form; wrapped it in `.settings-savebar` (sticky `bottom:0`, frosted, pinned to the viewport bottom of the `#content` scroller) + a "applies to your live bot" hint, so Save is always reachable.

### Knowledge + Settings UX pass (2026-06-27)
PR #21, public/portal.html. Suite 2808/2808.
- **Knowledge coverage strip (`loadKnowledge`).** A "📚 What your bot knows" hero card at the top: ok-page count + last-updated (`relTime`) + chips for each page type covered (`PAGE_TYPE_ICONS`/`LABELS`), so the owner answers "what does my bot know?" at a glance. Empty state prompts adding a URL + crawling.
- **Settings read-only view (`loadSettings`).** The General/Booking/Features `<table>` blocks now render via the shared compact `.lp-kv` list (the `row()`/`tog()` helpers emit `.lp-kv-row`; features show On/Off pills) — consistent with the lead panel. Editable form path unchanged.

### Answered-call tracking + Traffic Sources bars (2026-06-27)
PR #20. Suite 2808/2808.
- **Answered AI calls now tracked in Conversations (voice.js).** `trackRecoveryConversation` → **`trackCallConversation`** (exported): logs EVERY call into `conversations` keyed by (caller, business number) — **answered** calls record the transcript turns (`caller`→user / `agent`→assistant) under a 📞 "Called in" header; **transferred** calls note the handoff; **missed** calls keep the 📞 header + recovery text. In `runMissedCallRecovery` it runs whenever `smsSent || hasTurns || outcome==='transferred'` (was: only `smsSent`). Idempotent via `meta.recovery_done`.
- **E2E-verified.** Drove the real `handleVoiceStatus` → `runMissedCallRecovery` → `trackCallConversation` → real `saveConversation` against the **live DB** with a synthetic +1555 caller (Twilio mocked, cleaned up): produced a 📞 header + 3 transcript turns; duplicate webhook confirmed idempotency. Note: `index.js` `main()` is gated on `process.argv[1] === __filename`, so importing `getConversation`/`saveConversation` does NOT boot the server. +5 unit tests.
- **Analytics → Traffic Sources → Top Pages (public/portal.html `loadAttribution`).** Replaced the horizontal-scroll table with a ranked bar list (`.tsrc-*`): page · chats · leads (accent) · bookings (amber), bars scaled to the busiest page. Pairs with the lead-funnel chart.

### Call tracking + UX pass 4 — Campaigns/Conversations cards, dispatch actions (2026-06-27)
PR #19. Suite 2803/2803.
- **Track inbound calls + recovery texts (voice.js).** A missed-call recovery SMS was fire-and-forget — it never landed in `conversations`, so the operator never saw the bot text the caller back. `runMissedCallRecovery` now records the inbound call (📞 "Called in" guest event + AI summary) AND the recovery text into the conversation keyed by **(caller, business number)** — the same key the inbound-SMS flow uses, so a text-back lands in that thread and the bot continues. Marks `bookingData._origin='voice'`. `getConversation`/`saveConversation` threaded into `voiceDeps`; `runMissedCallRecovery` exported; gated on `smsSent` (so nothing logs in TEST_MODE). New helper `trackRecoveryConversation`. +6 tests.
- **Conversations list → cards on mobile (public/portal.html).** Rounded cards + left rail for Needs Attention (red) / Paused (orange); desktop keeps the dense 320px master-detail sidebar.
- **Campaigns → cards on mobile.** name + status pill, type · audience, last-fired · fire-count, View/Delete (`.camp-card`, shown ≤640px). Desktop keeps the table + bulk-select (`#campBulkBar` hidden on mobile to avoid duplicate checkboxes). Delete uses `--danger` (table's `--err` is undefined).
- **Operations dispatch board (public/portal.html).** The board HID Call/Text/View on mobile — the actions a dispatcher needs. Now the row stacks (time + customer on top) with a full-width row of three 42px Text/Call/View buttons below (`.ops-dispatch-actions` spans both grid cols). Desktop unchanged.

### Test-data hide + UX pass 3 — Leads panel, Ops filter, Analytics funnel (2026-06-27)
PR #18. Suite 2797/2797; UI verified via Playwright render harness.
- **Hide synthetic test data from the production portal (server).** Conversations from the fictional 555/999 test numbers (e.g. `+15550009999`) have a live `session_type`, so they showed in the Conversations list AND inflated the dashboard ROI/time-saved counts. Mirrored the leads test-phone exclusion (`from_number NOT ilike +1555%/+1999%`) on: `handleListConversations` + `handleConversationBadgeCount` (adminConversations.js), the dashboard all-time/period/activity convo queries (adminPortal.js `exTestConv` helper), and `handlePortalUsage` conversations_this_month. All gated on `TEST_MODE !== 'true'` (the suite uses +1555 numbers on the live DB). `session_type='test'` exclusion was already in place; this adds the test-*phone* exclusion.
- **Leads detail panel → action-first (public/portal.html).** Reordered the slide-in: big **Call/Text** at top, the request (`.lp-want`) prominent, ✨ AI follow-up, Status, then the six reference fields collapsed into one compact `.lp-kv` key:value list (was seven tall `.lp-grid` cards). Same element IDs → `openLeadPanel` unchanged.
- **Operations filter bar (public/portal.html).** Split the crammed Dim+Season horizontal-scroll row into two labeled rows so all four seasons fit. (Bar already collapses to an informative summary on mobile via `_opsFilterOpen = innerWidth > 720`.)
- **Analytics lead funnel (public/portal.html `renderLeadFunnelChart`).** Replaced four flat funnel stat-cards with a proportional bar chart (New→Contacted→Engaged→Converted) + stage-to-stage conversion %, so drop-off is visible at a glance. Uses existing funnel data (no API change).

### Mobile-first UX pass 2 — nav fix, Conversations thread, Mission Control widgets (2026-06-27)
PR #17, all `public/portal.html`; verified via Playwright render harness (390/1200px); suite 2797/2797.
- **Mobile nav badge fix (user-reported).** `fetchConvBadge` appended a `margin-left:auto` unread badge to **every** `[data-section="conversations"]` element — including the centered mobile bottom-nav item, knocking its icon off-center + showing a count the bottom nav doesn't need. Scoped the badge selector to `.nav-item[data-section="conversations"]` (sidebar only).
- **Conversations thread (`renderMsgBubble` + `openConversation`).** Consecutive messages from the same sender are **grouped** — the Guest/Bot/Agent label shows only when the sender changes (was on every bubble); continuation rows get `.msg-cont` (tuck up `-6px`). Mobile bubbles widened 72%→85% + roomier `#convMessages` padding. Added a "Pick a conversation" empty state (`#convEmptyState`) in the desktop thread pane.
- **Mission Control widgets (`mcWidgetBody` + `mcGotoCategory`).** Action Items are **tappable** — each priority routes by `category` to where you act on it (`handoff`→conversations, `leads`→leads, `fleet`/`safety`/`maintenance`→operator, else→operations) with a severity color rail (critical red / high amber) + a `›`. Leads widget leads with a hero "N new" number; hot leads tap → Leads. Shared widget CSS (`.mc-num`/`.mc-tap`/`.mc-chev`). The priorities endpoint already returns `category` (adminPortal.js line ~470).

### Leads — operator exclusion + AI follow-up (2026-06-26)
**Operators + test numbers are never leads.** `getOperatorPhoneSet(clientId, supabase)` (operatorBriefing.js) returns the client's registered operator phones; `isTestPhone(phone)` (phoneUtils.js) flags synthetic 555/999 numbers (test suite/portal, e.g. +15550009999). Lead reporting excludes both everywhere — `getHotLeads`/`getRecentLeads` (briefing + Mission Control leads widget), `handlePortalLeads` (portal list, via `.not("contact_phone","in",…)` + `.not(…ilike "+1555%"/"+1999%")`), and both funnels (dashboard ROI + widgets). **Test-phone exclusion is gated on `process.env.TEST_MODE !== "true"`** so the integration suite (which uses +1555 leads on the live DB) still works; operator exclusion is unconditional. `saveLead` (leads.js) refuses to create a lead for a registered operator phone (defense-in-depth; catches voice missed-call recovery etc.). One-time DB cleanups tagged existing operator-phone leads `lead_type='operator', status='ignored'` and test-phone leads `lead_type='test', status='ignored'`.
**Briefing handoffs exclude operators + answered threads (2026-06-29).** `detectUnresolvedHandoffs` (operatorBriefing.js) drives the "N guest messages need a reply" priority. It counted any `handoff=true / handoff_resolved=false` conversation — but staff who text the briefing system leave a stale `handoff` flag on their own thread, so the GM + ops-manager were miscounted as guests ("2 guest messages need a reply" — both phantom). Now also excludes **registered operator phones** (`getOperatorPhoneSet`), **synthetic test phones** (`isTestPhone`), and **threads where the bot/agent sent the last message** (guest already answered). Verified live: csr_rea 2 phantom → 0 real.

**AI follow-up.** `POST /portal/api/leads/:id/suggest` (`handleSuggestLeadFollowup`, Claude Haiku) returns `{ next_step, message }` from the lead + its recent conversation — a one-line next action + a ready-to-send SMS draft; degrades to a deterministic suggestion when Claude is off. The portal **Leads** UI: list columns are Name · **Wants** · **Came in via** (plain-English source badge — 📱 Text / 🌐 Website chat / 📞 Phone call / 🎬 Demo / 🤝 Partner / ✍️ Added by hand) · Phone · Status; the lead panel adds one-tap **📞 Call** (`tel:`) + **💬 Text** (`sms:`) and a **✨ Suggested follow-up** card with Copy + **Text it** (`sms:` prefilled with the draft).

### Lead Capture Flow (leads.js + informational mode)
Step 1: what service needed → Step 2: callback number → Step 3: preferred timeframe → `saveLead()` + `notifyBusinessOfLead()`. Abort on "call/phone/never mind/cancel/skip" → handoffReply.

### Demo Mode (demoFlow.js)
`highmark_demo` client owns +18668906657. Fully deterministic, no AI calls. 3 paths (Q&A / Lead Capture / Booking) + lead capture funnel. State in `booking_data._demo`. Global commands: MENU, BACK, START OVER, YES/4 → lead capture. Analytics tracked in `demo_events` via `demoAnalytics.js`.

### Lead Follow-up Engine (followUpEngine.js)
`scheduleFollowUps(supabase, lead, fromPhone)` queues SMS sequences into `scheduled_messages`. Cron worker cancels if lead becomes engaged/converted. Lead statuses: `new → contacted → engaged → converted/closed/ignored`. Edit `SEQUENCES` in followUpEngine.js to add/modify sequences.

### Campaign Engine (campaigns.js + adminCampaigns.js)
Outbound SMS to filtered audience (`all_leads`, `engaged_leads`, `new_leads`). Templates support `{{name}}` / `{{first_name}}`. Status: `draft → sending/scheduled`. Routes: `POST/GET/PATCH /admin/campaigns`, `POST /admin/campaigns/:id/send`.

**Test-safety outbound guard (2026-06-25).** The test suite spawns the web server with `TEST_MODE=true` but writes to the **shared prod DB1**, and the live `highmark-cron` worker delivers any queued sends — so a campaign/event/follow-up test once blasted the owner's real phone (an `engaged_lead`) with live SMS. The fan-out paths now refuse to enqueue when `process.env.TEST_MODE === "true"`: `enqueueCampaign` (campaigns.js) and `scheduleFollowUps` (followUpEngine.js) short-circuit before touching the DB; `fireCampaign` (campaignTriggers.js) computes reach but skips enqueue when `dryRun || TEST_MODE`. `/admin/simulate-event` accepts `dry_run:true` (previews eligibility without sending — also a real ops feature). Direct unit tests call these in the runner process (no `TEST_MODE`) with mock DBs, so their assertions are unaffected. Regression-locked in `test34` (enqueue guard) + the `simulate-event dry_run` assertion. The direct `scheduleMessage` scheduler path is intentionally NOT guarded (test17 uses synthetic +1555 numbers + its own client + cleanup).

### Client Portal (portalAuth.js + adminPortal.js)
`/portal` — Supabase Auth + `portal_users` table. Roles: `internal_admin`, `client_admin`, `client_user`. JWT validated on every `/portal/api/*` request. 3-layer client scoping. Sections: Dashboard, Leads, Campaigns, Partners, Analytics, Settings, Users & Access.
- `client_user` → read-only (403 on mutating operations)
- `client_admin` → manage own client + invite users (cannot escalate to internal_admin)
- `internal_admin` → access any client via `?client_id=`
- Settings PATCH: identity, contact info, booking mode, feature toggles (DB-backed clients only)

### Invite-Based Portal Access (adminInvites.js)
64-char token, 72h expiry, single-use. `portal-accept.html` → client sets password → auto sign-in. Admin routes: `POST/GET /admin/portal-invites`, `:id/resend`, `:id/revoke`. Portal routes: `GET/POST /portal/api/invites`, `GET/POST /portal/api/users`. `portal_users.client_id` (set from the invite's `client_id` at accept time) is what scopes a logged-in user to their assigned client — `portalAuth.js` reads it on every request.

**Auto-delivery (2026-07-05).** Invite creation/resend used to only return a raw `invite_url` for the admin to copy/paste and send out-of-band — no email was ever actually sent. `createInvite`/`resendInvite` now call `deliverInvite()`: attempts a real email via `emailService.js` (Resend), and if that isn't sent (no `RESEND_API_KEY`, or the send fails) falls back to texting the link via the existing Twilio account **when a phone number was given** on the invite. `delivery_method` (`email`/`sms`/null=manual) is persisted on the invite row and returned in the API response as `delivery: { method, email, sms }`; the portal's invite modal (`public/portal.html`) surfaces this ("✓ emailed to…" / "✓ texted the link" / "⚠ couldn't auto-deliver — copy this link") instead of always showing a raw link, and the invites table shows a "Sent via" column. Both channels self-guard on `TEST_MODE` (never fire for real during `npm test`, mirroring the `enqueueCampaign`/`notifyTeam` outbound-send convention) and degrade to the manual copy-link when neither is configured — zero-risk to deploy without `RESEND_API_KEY` set.
**Stale-invite fix.** A "pending" invite past its 72h `expires_at` used to still display as PENDING (and falsely block a fresh invite to the same email with a 409) until someone actually clicked the dead link. `effectiveInviteStatus()` now computes the true display status in both list endpoints, and `createInvite`'s duplicate-pending check auto-expires a stale blocker instead of rejecting the new invite. Migration: `db1_portal_invites_delivery.sql` (`portal_invites.phone`, `.delivery_method` — applied to DB1).

### Runtime Config Loader (clientConfig.js)
`getRuntimeClientConfig(client, supabase)` — called per request, applies DB overrides to static client objects. Normalizes `api_live_booking → fareharbor`. Builds `scrapeSources` from `client_scrape_sources` table and `bookingLinks` from `client_booking_options` table (both optional; fall back to static config). `humanHandoffEnabled: false` suppresses handoff routing.

### Scheduled Messages (scheduler.js)
`scheduleMessage()` inserts row; `processScheduledMessages()` worker: claim → opt-out check → send → update status. Retry: 5 min, 15 min, then `failed`. Stale lock recovery after 5 min. Railway cron service (`highmark-cron`) runs every 5 min.

### Booking Confirmations (bookingConfirmations.js)
FH webhook (authenticated — see Webhook Security/P0-2) + 30-min recovery poller (runs in the cron
worker; see the 2026-09-20 note below — it was a silent no-op before that). Confirmation link: `fareharbor.com/embeds/book/{shortname}/items/{pk}/booking/{uuid}/`.
**Idempotency (P0-2):** the "booked" path now does an atomic CLAIM — inserts the
`confirmations_sent` row (UNIQUE `booking_pk`) BEFORE sending; only the winning caller
texts, so webhook + poll can't double-send. On Twilio send failure the claim is rolled
back (deleted) so the poll retries. Cancellations idempotent via `cancellation_sent`
column. Rebooking: cancel old + confirm new.

### FareHarbor → DB2 `bookings` pipeline + normalizer (2026-09-20)
**How FH bookings reach DB2.** NOT via this repo. FareHarbor's dashboard has a "Supabase" webhook
(both CSR + REA, New + Updated bookings) → a **separate Railway service** (`web-production-59303`,
`/webhook/fareharbor`) that stores the raw payload in `bookings` (pk `#NNNNNNNNN`, `raw_payload` =
`{booking:{…}}`). MPWR/Polaris rows (pk `CO-XXX-XXX`) come from `mpwrSync.js`. Verified 2026-09-20 against
FareHarbor's `bookings-by-create-date` API: 19/19 FH bookings created since 2026-03-20 are in DB2 — coverage is
complete; FH volume is just low in the off-season. The other webhook on each account, "highmark", feeds this bot's
confirmation texts only (it does not write `bookings`); note the **CSR "highmark" webhook triggers on Updated
bookings only** (REA has New + Updated) — check in the FH dashboard.
**The external writer is `Bartoses/csr-webhook`** (Python/FastAPI). Root cause of the unlinked rows: its original
webhook called the Postgres function `upsert_fareharbor_booking()` (links customer + activity); commit `008bd93`
("direct upsert") dropped that; the "DB trigger" its comments mention does not exist. Fix = `linking.py` in that repo
(fill-NULL-only, unique-match activity, best-effort). ALSO: its 15-min `fh_sync` calls a FareHarbor path that 404s, so
it has never fetched anything (documented there). **The gap that mattered.** The external writer leaves `customer_id` + `activity_id` NULL, and the
`daily_manifest` view INNER JOINs `customers` and `activities` (and filters `status='booked'`) — so those bookings
were **invisible** to the ops board, briefings, revenue and the Mission Control widgets (5 Feb-2027 bookings ≈ $5.5k
+ ~115 booked 2025-26 rows). Money columns the view reads (`receipt_total_cents`, `amount_paid_cents`) were already
correct; `total_cents`/`total_paid_cents` (read by the portal bookings list) were NULL.
**`fareharborNormalizer.js`** fills the NULLs from `raw_payload` (handles both the wrapped webhook shape and the
older unwrapped bulk-load shape): customer = find-or-create in `customers` by E.164 phone (existing rows reused,
never renamed); activity = `activities.fareharbor_item_name` == payload `availability.item.name` **only when exactly
one activity matches** (else reported as unresolved, never guessed); totals mirror `receipt_total`/`amount_paid`.
**Only ever fills NULL columns — never overwrites** (~8% of older rows were hand-mapped differently). Scope:
`start_at >= 2025-01-01` (2021–22 history was never linked; left alone). CRM `contacts` are handled separately by `fareharborContacts.js` (below) —
the normalizer itself never touches `contacts`.
Runs in `cron-worker.js`: `recent` mode (rows updated in last 7d) every tick — re-heals a row the writer re-upserts —
and `full` sweep daily at 10:00 UTC, in its own try/catch. CLI dry-runs by default; `--apply` writes.
**Poller fix.** `pollNewBookings` called `/companies/{sn}/bookings/`, which does not exist (404) — it silently did
nothing (`if (!res.ok) continue`). It now uses FareHarbor's documented **`/minimal/bookings-by-create-date/{date}/`**
(built for webhook-outage recovery; UTC create date, window = today + yesterday), filters to bookings still needing
a text via `confirmations_sent`, fetches the full booking by uuid (`/bookings/{uuid}/`, cap 25/company/poll) and runs
the same idempotent `processBookingEvent`. Skips a company entirely when both confirmation + cancellation texts are
OFF in `messaging_config` (currently true for csr_rea), so it burns no API calls until messaging is enabled.
It recovers *texts* (and the confirmation-time CRM contact upsert); it does **not** insert missing `bookings` rows.
+28 tests (`testFareHarborNormalizer`, in-memory mock DB2, no network).

**New-item auto-create (2026-11-28).** The normalizer used to leave a booking unlinked (and so invisible in
`daily_manifest`) whenever its FareHarbor item name had no `activities` row — FH renames/re-releases items each
season, and 34 bookings (e.g. `2026`-era "Polaris 850 Khaos 155" Slash • Steamboat", "Sunset Ride - 3 Hour") hid this
way until fixed by hand. `fareharborNormalizer.js` now **creates** the activity (`deriveActivityFromItemName`: best-guess
category sled_rental/guided_tour/trailer/rzr_rental/other + location from the name/company; label drops the year prefix and
" • Location"; `fareharbor_item_name` stays VERBATIM incl. double spaces) and links the booking, once per new name per run.
Never when ANY row already carries that exact name (ambiguous → stays `no_activity_match`, never guessed). Opt-out:
`autoCreateActivities:false`; dry run reports `activitiesCreated` without inserting. `cron-worker.js` texts the owner
(`buildNewActivityAlert`, skipped in TEST_MODE) so the guessed category/location gets reviewed in DB2 → `activities`.
Webhook-written rows still show `equipment` null / `waiver_signed` false in `daily_manifest` (the view reads the
UNWRAPPED payload shape; the webhook wraps it as `{booking:{…}}`) — cosmetic, not fixed.

### FareHarbor guests → CRM `contacts` (fareharborContacts.js, 2026-09-20)
Makes FH guests known contacts so the bot recognizes them when they text in and they can be segmented (1,216
distinct guests since 2025; only 22 were already in `contacts`). **Not `upsertContact()`** — `contacts.opted_in` and
`email_marketing_consent` both DEFAULT TRUE and `upsertContact` opts every new contact in, but FareHarbor records each
guest's own choice on the booking form and **88% of bookings have SMS updates OFF**. Rules (unit-tested):
- **NEW contact:** `opted_in` = the guest's *latest* booking has `is_subscribed_for_sms_updates === true` AND the phone
  isn't in DB1 `opt_outs` / DB2 `opt_outs` mirror / `customers.sms_opt_out`; `email_marketing_consent` =
  `contact.is_subscribed_for_email_updates === true` AND an email exists. Both written **explicitly** (never the
  default). No/false flag → still a recognized contact (tags `fareharbor`, `booked`, `csr`/`rea`), just not campaign-eligible.
- **EXISTING contact:** consent is **never touched** (no upgrade, no downgrade — they may have opted in/out via
  another channel). Only blanks filled (name, email), tags unioned, `total_bookings` only rises, `last_activity` only advances.
- **Fail closed:** if DB1 `opt_outs` can't be read, every new contact is created `opted_in=false`. Inserts use
  `ignoreDuplicates` so a contact created mid-run (e.g. a guest texting STOP) is never overwritten.
Live dry-run (2026-09-20): 3,142 bookings → 1,216 guests → **1,194 new** contacts (163 SMS-opted-in, 140 email-consent)
+ 22 existing filled. **Deliberate deviation from the MPWR/FH-confirmation convention** (which opts every booked guest
in): to reach the other ~1,000, get explicit opt-in (e.g. a "reply YES for winter deals" text) rather than flipping the flag.
Cron: `recent` every tick + `full` daily 10:00 UTC (own try/catch). CLI: `node --env-file=.env fareharborContacts.js [--apply]`.

### Contact model + Smartwaiver import (db2_contact_model.sql + waiverImport.js, 2026-09-20)
Goal: be able to email/text past + present customers who have consented. **`contacts` = the messaging profile and
the consent authority; `customers` = booking identity; `waivers` = per-rider records.**
**Schema (DB2, applied):** `contacts.phone` is now NULLABLE (email-only people; the export has no phones) with
`contacts_reachable_chk` (phone OR email) and **`contacts_sms_needs_phone_chk` (`opted_in IS NOT TRUE OR phone IS NOT NULL`)**
— `opted_in` DEFAULTs TRUE, so forgetting to set it on a phone-less contact now FAILS LOUDLY instead of silently opting
them in. Partial unique index `contacts_email_only_key` (lower(email) WHERE phone IS NULL) — phone contacts may share an
email (families). New columns: `email_consent_source/_at`, `email_verified_at`, `email_suppressed_at/_reason` (set by the
future bounce/complaint webhook; `selectEmailAudience` already excludes suppressed), `sms_consent_source/_at`. New table
`waivers` (`unique(provider, waiver_id)`, RLS on, **deliberately no DOB/driver's-licence columns**).
**Provenance backfill tells the truth:** email consent = 349 `grandfathered` + 140 `fareharbor_flag`; SMS opt-in = 163
`fareharbor_flag` but **347 are "assumed"** (321 `assumed_on_booking`, 26 `assumed_on_inbound_sms`) — i.e. set by the
column default/convention, NOT an explicit choice. Only explicit-consent rows should get marketing TEXTS; see "Next".
**`waiverImport.js`:** matches by EMAIL (case-insensitive), never by name alone. Existing contact with that email →
enrich (fill blanks, union tags `waiver`/`smartwaiver`/`trailer_rental`/`avalanche_gear`, advance last_activity).
Customer with that email + a phone but no contact → phone+email contact (`opted_in` stays FALSE — a waiver says nothing
about SMS). Nobody found → email-only contact. **Email consent = the person's LATEST waiver ticked "Marketing Emails
Allowed" AND the address is VERIFIED** (some waiver "Completed Online"); unverified ("Pending Email Verification")
addresses are imported WITHOUT consent (typo'd/other-person addresses cause bounces + complaints) and upgrade on a
later import once verified. Existing contacts may be UPGRADED false→true by an eligible waiver but never downgraded,
and never when unsubscribed/suppressed; a contact whose phone has a *different* email is left alone. Live dry-run
(630 rows, 581 emails): 383 new email-only + 109 phone-linked + 88 enriched; 173 new email-consent + 32 upgrades;
199 pending-verification imported without consent. `node --env-file=.env waiverImport.js <csv> [--apply]`.
**FareHarbor mirror** (`fareharborContacts.js`) now also records `sms/email_consent_source = fareharbor_flag` + timestamps.
**Still to build (Roadmap):** the Apps-Script-callable outbound API + email send pipeline (Resend, bounce/complaint
webhook, unsubscribe), explicit SMS opt-in capture, ongoing Smartwaiver ingestion (webhook/API instead of CSV).

### Outbound messaging — email + text API, send pipeline, suppression (2026-09-20)
Replaces the old Apps Script → GmailApp → Google Sheet flow (Gmail daily caps, no bounce handling, unsubscribes in a
separate sheet nobody's code checked). The database is now the list; Apps Script is a thin client (`docs/apps-script/`).
**API** (`outboundApi.js`, mounted at `/api/v1`, Bearer `OUTBOUND_API_KEY`, 503 if unset): `GET /health`, `POST /email/audience`,
`POST /email/send`, `GET /email/campaigns/:id`, `POST /email/transactional`, `POST /sms/audience|send|transactional`.
**Rails:** every send **defaults to dry run** (`dry_run` must be the literal `false`); real sends need an `idempotency_key`
(retry ⇒ original result, never a second send); marketing email is **refused without a mailing address** (client `address`
or `MAILING_ADDRESS` env — csr_rea has none configured! CAN-SPAM); explicit consent only unless the segment sets
`include_grandfathered` (email) / `include_assumed_sms` (text); unknown segment fields → 400; `expected_recipients` tripwire
(refuse if audience > max(+10%, +3)); per-send cap `OUTBOUND_MAX_RECIPIENTS` (5000); marketing texts refused 9pm–8am Mountain
(TCPA) and get "Reply STOP" appended; SMS **fails closed** if the opt-out list is unreadable.
**Transactional** (booking-related): recipient is looked up from the booking (`booking_pk`) — the caller can't supply an
address; ignores a *marketing* unsubscribe (they still get mail about their own booking) but never a bounce/complaint
suppression or a STOP; max 5 per booking per 24h.
**Pipeline** (`emailSender.js`): `email_sends` (DB2) = queue + delivery log, unique `(campaign_id,email)`. The API enqueues and
kicks `drainEmailQueue`; the cron worker drains it every tick (own try/catch). A row is **claimed** (conditional UPDATE
queued→sending) so web + cron can never both send it; stuck `sending` rows recover after 10 min; each Resend batch (≤100) carries
an Idempotency-Key; a bad address fails the whole batch so it's retried one-by-one, `failed` after 3 attempts; **consent is
re-checked at send time**. Every marketing email has a per-recipient unsubscribe link + RFC 8058 one-click `List-Unsubscribe`
headers + the CAN-SPAM footer. **Webhook** `POST /webhooks/resend` (raw body, registered BEFORE `express.json()`; Svix signature
verified with `RESEND_WEBHOOK_SECRET`, 5-min replay window, 503 if unset): delivered / bounced / complained; a hard bounce or a
complaint **suppresses the address**.
**Suppression is per ADDRESS** (`emailSuppression.js`): unsubscribing/bouncing silences every contact row with that email
(case-insensitive), and an address that isn't a contact gets a do-not-email record so an import can't re-add it with
consent. `waiverImport.js` + `fareharborContacts.js` now refuse to consent an address suppressed anywhere.
**Unsubscribe route:** `GET /email/unsubscribe/:token` now shows a confirm page (bare GET no longer unsubscribes — email
security scanners "click" links); `POST` unsubscribes (the confirm button + Gmail/Yahoo one-click).
**Legacy unsubscribes:** the old sheet's 182 addresses (7 were currently consented!) → `node --env-file=.env
importUnsubscribes.js <csv> [--apply]`. **Must be applied before the first send.**
**Env (SET 2026-09-20 on Railway):** web ← `OUTBOUND_API_KEY` (random, retrievable from the Railway Variables tab), `RESEND_WEBHOOK_SECRET`, `MAILING_ADDRESS` (2151 Downhill Drive, Steamboat Springs, CO 80487), `PUBLIC_BASE_URL`; cron ← `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `MAILING_ADDRESS`, `PUBLIC_BASE_URL` (the cron previously had NO Resend vars and it drains the queue too). Resend webhook → `/webhooks/resend` created (delivered/bounced/complained/failed). **Sender:** the site's DNS is at **Cloudflare, controlled by FareHarbor's web team** (owner has no access; the SiteGround DNS editor is NOT authoritative). Until FH adds the Resend records for `coloradosledrentals.com` (registered in Resend, status not_started), campaigns + booking emails send from `OUTBOUND_FROM_EMAIL=news@usehighmark.com` (verified domain; display name = client/campaign name) with `OUTBOUND_REPLY_TO=info@coloradosledrentals.com` (both set on web+cron). `RESEND_FROM_EMAIL` is left alone (portal invites use it). Precedence in `resolveFrom()`: client's verified domain → OUTBOUND_FROM_EMAIL → RESEND_FROM_EMAIL. Once the domain verifies set `OUTBOUND_FROM_EMAIL` to `info@coloradosledrentals.com`. Old note: then set `RESEND_FROM_EMAIL` on BOTH services to `Colorado Sled Rentals <info@coloradosledrentals.com>` (currently `Highmark <invites@usehighmark.com>`). The queue worker also HOLDS marketing rows when no mailing address is configured on that service.
Unsubscribe links use `PUBLIC_BASE_URL` → `RAILWAY_PUBLIC_DOMAIN` → the Railway URL (never relative).
**Not built:** portal "Send" button (the Email Marketing composer can still only draft/preview/test), open/click tracking,
scheduled sends, ongoing Smartwaiver ingestion. Tests: `testOutboundMessaging` (~150 checks incl. a real in-process express
server with mock DBs).

### Gmail transport — send AS info@<domain> with no DNS access (2026-09-20)
**Why:** csr_rea's DNS is at Cloudflare under FareHarbor's web team (owner has no access; registrar is Tucows/SiteGround), so Resend can't
verify coloradosledrentals.com, and the owner needs the sender to be `info@coloradosledrentals.com`, free, easy, and independent of FareHarbor.
He already has info@ as a verified Gmail "Send mail as" alias. **Design:** the SYSTEM stays the brain (audience, consent re-check, suppression,
CAN-SPAM footer + unsubscribe link, tracking); **delivery** is done by the owner's Gmail via Apps Script. `email_sends.transport` = `resend` |
`gmail` (the Resend worker filters `transport != 'gmail'`). Flow: `POST /email/send {transport:"gmail"}` queues rows → Apps Script `POST /email/pull
{campaign_id, limit}` claims rendered messages (limit = today's `MailApp.getRemainingDailyQuota()` − reserve) → `GmailApp.sendEmail(..., {from: info@})` →
`POST /email/report {results}` (`ok` / `error` / `deferred` — quota exhaustion never burns a retry attempt). Both transports share ONE
`prepareRows()` (eligibility re-check + render), so rules cannot drift. A campaign larger than the daily quota finishes automatically via a daily
Apps Script time trigger (`continueSending`). Bounces: `checkBounces()` reads Gmail's delivery-failure notices → `POST /email/bounces` → address
suppressed (only addresses WE emailed via Gmail are acted on). `POST /email/preview` returns a rendered [TEST] copy; booking email with
`transport:"gmail"` returns the rendered message in the response. Stuck `sending` gmail rows recover after 30 min.
**Limits/honesty:** Gmail caps recipients/day (~100 free, ~1,500 Workspace); open/click tracking is our own (see "Email engagement
tracking" below), Gmail itself reports nothing; **Google isn't DKIM-signing the domain
(no `google._domainkey`, SPF lacks `_spf.google.com`, no DMARC)** so inbox placement is weaker than it could be — same as the owner's old
Gmail newsletters. When someone with DNS access adds those records (and/or the Resend records), placement improves and `transport:"resend"`
becomes available with no cap. Also fixed here: booking-email merge fields (`{{trip_date}}` etc.) are now resolved at QUEUE time (they used to
render blank at send time). Sender/reply-to precedence for the Resend path is `resolveFrom()` (see above).

### Apps Script queue drain + photo slot (APPLIED 2026-11-22)
`Higmark.gs` in the "CSR Emails" project (`1IeZ8Qp-bFhWMV4FEefyz7db6Bto6EXCVDo4Eg_YKOVNXoRaWPeOWoK10`, standalone, shared drive)
== `docs/apps-script/Code.gs`. New: `drainQueue` (trigger every 10 min) sends EVERY queued `transport='gmail'` row, not just the
last newsletter, so server-queued email (Ride Recaps, etc.) needs no manual step; `<!--PHOTO_SLOT-->` / `<!--PHOTO_ONLY-->` +
`photo_hint` / `from_name` support; `/email/report` results carry `photo`. `GoogleUpload.gs` `onOpen` → `addGoogleAdsMenu_`
(one `onOpen` now). Pushed via clasp from Sean's Mac (`~/code/csr-emails`, git-snapshotted; rollback `git checkout 790ff0b &&
clasp push`); verified live via the Drive connector: only those 2 files changed. Change process: `docs/apps-script/HANDOFF.md`.
Note: the script is standalone, so `onOpen` menus only appear if an installable on-open trigger exists; run functions from the editor.

### Ride Recap emails (rideRecap.js + db2_ride_recap.sql, 2026-11-22 — migration APPLIED 2026-11-22)
**LIVE (Sean, 2026-12-12):** `recap_settings.dry_run=false` for csr_rea. First real sends: the 2026-12-11 rides, sent 2026-12-12 09:12 MT via a one-off `node rideRecap.js --apply` (the 12-11 6 pm run had been dry; its test `recap_log` rows were removed and the test `email_sends` idempotency keys suffixed `-test`). Agency addresses (e.g. guestservices@movingmountains.com) get recaps too — Sean's call. A one-letter FareHarbor first name ("J Johnson") gets the no-name headline by design (`cleanFirstName`).
Cron (`runDueRideRecaps`, own try/catch) → at `recap_settings.send_hour` local, once per local day (day claimed via conditional
update of `last_run_on`) → `planRecaps` over DB2 `bookings` (FH rows only, `status='booked'`, end_at in [midnight of today −
`lookback_days`, now], item matched by `recap_tours`) → one recap per guest per ride day (dupe rows / multi-sled orders fold; pax
summed) → skips `recap_log`, unsubscribed/suppressed (`loadSuppressionSets().all`); no/bad email → `recap_review` → renders HTML +
text (`renderRideRecap`, pure; markers `<!--PHOTO_SLOT-->`/`<!--PHOTO_ONLY-->`) → ONE insert into `email_sends` (`transport='gmail'`,
`category='recap'`, `body_text`, `from_name`, `photo_hint` = `rideMedia.buildPhotoHint`, idempotency `recap-<pk>`) → `recap_log`.
`emailSender`: `prepareRows` 'recap' branch re-checks unsubscribe at send time and adds click/open tracking (`renderRecapRow`);
`/email/pull` messages gain `from_name` + `photo_hint` (null for other types); `/email/report` `photo` → `recap_log.photo`.
**Column facts (DB2, verified):** item/contact/order/ref/promo/opt-in live only in `raw_payload.booking` (see `bookingFacts`);
FareHarbor's `?ref=` is `online_booking_references` (the `online_ref` column is junk: prices/URLs); `guide_name` exists but is
empty; `end_at` always set. Sean's answers (2026-11-22, applied to DB2): On-Trail = REA; one review link (…OEAg) for both brands; weather per
`recap_settings.weather_points` (REA ranch / Columbine / Kremmling shop / Steamboat shop); prints + merch hidden; `reward_code`=FRIEND10. A/B: `RECAP_EXPERIMENTS` (subject / layout / share_cta), `chooseVariants` (50/50 until 20 real sends per arm, then Thompson sampling, seeded per booking), modes in `recap_settings.experiments`, variants logged in `recap_log.variants` + every link's `utm_term`; stats from real sends + `email_events` clicks; report `GET /api/v1/recaps/experiments`; migration `db2_ride_recap_ab.sql` (applied 2026-11-22). Route card: `trip.routeImage` (placeholder art only in sample renders). Photos: Code.gs `hmEmailPhoto_` sends Drive's 1200px thumbnail (big originals broke iPhone Mail).
Mobile: `x-apple-disable-message-reformatting` + `text-size-adjust` (iOS Mail was shrinking the email to fit), 17px body text, photo slot in a 260px-high `overflow:hidden` box.
Safety: `dry_run` default true (→ `test_to`, "[TEST]"), TEST_MODE writes nothing. Sharing (simplified 2026-11-22): email = 2 buttons; `/r/share` = "Send to a friend" + "Share to Instagram" (story image via share sheet, press-and-hold fallback) + small Copy/Facebook/Copy-link and `/r/ride` (public, OG tags, no personal data,
`ref=friend-<id>` booking button), `/r/og/{rea,csr}.png` (from `docs/og/render.cjs`). Tests: `testRideRecap`
+ `snapshots/ride-recap/*.html`. README "Ride Recap emails" has the operator how-to.

**Simple template (recapSimple.js, PR #39, merged 2026-11-23; csr_rea switched to `template='simple'` 2026-11-23; **LIVE since 2026-12-12** — `dry_run=false`, real recaps to guests at 6 pm).** Behind `recap_settings.template` ('v1' default =
unchanged). Stored HTML carries `<!--RR_PHOTO-->`/`<!--RR_NOPHOTO-->` blocks; `rideMedia.applyHostedPhotos` (run in
`emailSender.renderRecapRow`) keeps one: the hosted photo if the Apps Script uploaded one (`photo_hint.hosted_photo`), else the REA
route map / nothing. Code.gs `hmHostPhoto_` uploads to `/api/v1/recaps/photo` (`handleRecapPhotoUpload`: strict match →
`sharp` (optionalDependency) → Storage `recap-photos/<date>/<pk>*.jpg`). Photo matching is now strict for BOTH templates
(`pickRidePhotoName` lost its first-word fallback; `photo_hint.season='winter'` refuses RZR/UTV/summer names; `isStrictPhotoMatch`
on upload). **Live Apps Script = change sets 1–4 (pushed + verified end to end 2026-11-24, see docs/apps-script/HANDOFF.md).** The signed `/r/photos` page now shows **every** Guide app photo of the guest's ride (`ridePhotoList`: whole-group + tagged-to-this-booking `ride_media`, cover first, never hidden/videos/others' tagged photos) + the Drive recap photo + the REA map, with "Save all N photos". Simple sends log `variants.template='simple'` and count only toward
the subject experiment. README "Templates: v1 and simple" has the switch + hidden-when-missing table. Follow-up (Sean, 2026-11-23): simple now runs all 3 A/B tests,
learning per template (`tallyExperiments(..., {template})`); `/r/photos` gallery + signed links (`rideLinkSig`/`verifyRideLinkSig`, the
photo only shows on signed links); the REA map is the share-story picture when there's no photo and the 3rd photo-row thumbnail
(`photo_hint.map_url` → `processRidePhoto({mapBuf})`); "Post your ride on Instagram" + "Follow us" (Instagram/Facebook) in email and pages. Then: "Stay in the loop" section (newsletter + Instagram/Facebook buttons);
`db2_ride_media.sql` (applied 2026-11-23) = the Guide app's per-file record keyed by FareHarbor departure `availability_pk` (+ optional
`booking_pks`); `runRideRecap` loads it (degrades if missing) and `pickRideMediaForBooking` sets `trip.photo` = Drive file id →
`photo_hint.file_id`; `isStrictPhotoMatch` accepts that exact `file_id` on upload (Code.gs sends it).

### Email engagement tracking — opens, clicks, results panel (2026-11-06)
**Why:** Gmail-transport sends recorded nothing past "sent"; the owner wanted opens, clicks and who clicked. **Design** (`emailTracking.js`):
at render (`renderCampaignEmail`, shared by both transports via `prepareRows`) every http(s) body link becomes
`/e/c/<send_id>/<sig>?u=<dest>` and a 1×1 `/e/o/<send_id>/<sig>.gif` goes after the footer. `<sig>` = HMAC(`EMAIL_TRACKING_SECRET`) over send id
(+ destination for clicks) → no open redirect, no forged hits. Footer/unsubscribe links, mailto/tel/#, `data-notrack` links and the plain-text
part are never rewritten; previews/test sends (no send row) and transactional email are never tracked. Hits → DB2 `email_events`
(`db2_email_events.sql`; no IP stored); first HUMAN open/click → `email_sends.opened_at` / `clicked_at` (a click also sets opened_at). Scanner
user agents are stored with `is_bot` and excluded. Stats: `GET /api/v1/email/campaigns/:id?engagement=1` (reached, opened, clicked, rates,
unsubscribed-since, links by people, who clicked); shown as a **Results** card on `/newsletter` for a sent newsletter.
**Limits/honesty:** OFF until `EMAIL_TRACKING_SECRET` (≥16 chars) is set; rotating it breaks links in already-sent emails. Opens are
approximate (Apple MPP inflates, image blocking deflates); clicks are the reliable number. Campaigns sent before this can't be backfilled.

### Newsletter paste page + saved newsletters + full-document HTML (2026-09-20)
Owner wanted to "create HTML for the email and paste it somewhere" with the **CSR CRM database (DB2) as the source of truth**.
- **`newsletters` table (DB2, applied; RLS on):** id, client_id, name, subject, preview_text, html, segment jsonb, status `draft|sent`, campaign_id, sent_at.
  Contacts, consent, suppression, waivers, the send log (`email_sends`) AND now the newsletter content all live in DB2. (`email_campaigns` in DB1 still
  gets one row per send for portal history — a record, not the source of truth.)
- **API:** `GET/POST /api/v1/newsletters`, `GET /newsletters/:id` (list omits html). `/email/send | preview | audience` accept `{newsletter_id}` and then take
  subject/html/preview/segment FROM THE DATABASE (the caller can't override them); the default idempotency key is `newsletter-<id>`; a real send marks the
  newsletter `sent` + stores its campaign id; a sent newsletter can't be edited (409 — "save as new") and re-sending is a no-op. Client-scoped. Saves surface
  template warnings.
- **Page:** `public/newsletter.html` served at `GET /newsletter` (public shell; every action needs `OUTBOUND_API_KEY`, kept in localStorage; preview iframe is
  `sandbox=""`). Paste HTML → preview (footer included) → audience check → save. The Sheet menu then does Send me a test (→ `TEST_TO` sean@coloradosledrentals.com) / Send newsletter….
- **Full-document HTML:** a pasted design that is already a complete document (`<!doctype>`/`<html>`) is sent AS-IS; only the footer (address + unsubscribe) is injected
  before `</body>` (`isFullHtmlDocument`/`injectBeforeBodyEnd`). Wrapping it in our 600px card nested `<html>` in `<html>` and moved its `<style>` (mobile layout) into the
  body where Gmail drops it. Fragments keep the old wrapper. Plain-text alt now ignores `<head>`, `<title>`, hidden preheaders and decodes entities.
- **Apps Script (`docs/apps-script/Code.gs`) is pure ASCII** (enforced by a test): a clipboard once turned "…" into "Ä¶" and would have scrambled subject lines. It has a
  run-time budget (270 s) + a 10-minute recurring `continueSending` trigger so a big send resumes itself (Apps Script kills a run at 6 min). Owner's Workspace quota is 1,500/day.
- Owner's old template came from Mailchimp (`*|UNSUB|*` footer) — see the template-problem guard above.

### Polaris customer-file import (customerFileImport.js, 2026-10-25)
Polaris (Mike Keehn, 2026-10-22) sent every passenger/driver since the beginning (~7,600 rows, 18 cols incl. DOB + licence-scan
address). `node --env-file=.env customerFileImport.js <file.xlsx|csv> [--apply]` (dry-run default) loads them into DB2 `contacts`.
**Dedupe:** within the file by lowercased email (newest ride wins name/phone; phone-only rows fold into an email group with the
same number; a phone belongs to ONE contact — newest keeps it); against the CRM by email, then phone — matches are only enriched
(blanks, tags, recency), never duplicated/renamed; a phone whose contact has a DIFFERENT email is left alone + counted. Re-running is a no-op.
**Consent:** new contacts get `email_consent_source='grandfathered'` (excluded from sends unless `segment.include_grandfathered`) —
these people never ticked a box with us; `opted_in` is always false (no TCPA consent); addresses already unsubscribed/suppressed
get NO consent; junk/internal/typo-domain addresses are dropped. **Privacy:** DOB, street address, postal code are never stored; the
.xlsx path converts via python/openpyxl emitting only the needed columns. Tags: `customer`, `polaris_customer_file`, `csr`/`rea`,
location, `mpwr`/`arrival`, `rzr`/vehicle, `state_xx`, `high_risk`. Tests: `testCustomerFileImport` (31 checks, mock DB).
**Status:** APPLIED 2026-10-25 — 7,600 rows → 7,281 people: 5,972 new contacts (contacts 2,179 → 8,151), 1,193 enriched, 116 skipped (phone already on a contact with a different email). Verified: no duplicate phones/email-only addresses, 0 new contacts opted in for SMS, re-run is a no-op. 54 email pairs shared a phone (newest kept it; the other is email-only — may be one person with 2 addresses). Live runs from this laptop need `NODE_EXTRA_CA_CERTS` pointing at a bundle that includes the Zscaler intermediate (Node can't verify it otherwise).

### Activity Distribution Network (partnerActivities.js — Sprint 5)
Partners listed in `partner_activities` (DB1) surface as **Source 5** inside `resolveBookingLink()` with confidence `0.60` — only when no config (1.0/0.75), api (0.85), or crawl (0.70) match. Never overrides the client's own booking links. Context (≤12 partners, season-filtered) is appended to the `KNOWLEDGE_BASE` block in `getKnowledgeContext()`. All outbound URLs are rewritten to `/track/partner?id=<uuid>` which 302-redirects to `booking_url` and fire-and-forget logs `partner_link_clicked` to `web_events`. SMS sends that pick Source 5 log `partner_link_sent`. Portal → Partners page: CRUD + per-partner CTR analytics (`GET /portal/api/partners/analytics?days=30`). Categories: tour / rental / lodging / dining / transport / other. Seasons: all / winter / summer / shoulder (shoulder includes winter + summer partners).

### Voice AI — Phase 1: Infrastructure + Call Logging (voice.js)
First-class voice module that plugs into the existing platform (same clients, CRM, knowledge). Phase 1 answers inbound Twilio Voice calls per client, speaks a per-client greeting, then either **forwards to a human** (in business hours + an E.164 transfer target) or **takes a voicemail** (after hours / no target) — a call is never dropped. Every call is logged to `voice_calls` keyed by Twilio `CallSid` (idempotent upsert), with status + recording callbacks patching the same row.
- **Routes** (all guarded by the same P0-1 `validateTwilioSignature` as `/sms`, since Twilio signs voice callbacks too): `POST /voice/incoming` (answer + TwiML), `POST /voice/status` (Dial/voicemail action + status callback → status/duration/recording), `POST /voice/recording` (recording-status callback → `recording_url`, marks `outcome=voicemail`). Portal read: `GET /portal/api/voice/calls` (client-scoped log + `summarizeVoiceCallStats` dashboard counters).
- **Config resolution** (`buildVoiceAgentConfig`): `DEFAULT_VOICE_AGENT` ← client defaults (botName/industry) ← `voice_agents` DB row ← `voice_numbers.forwarding_number` (most specific). Last-resort transfer target is `client.handoffPhone` **only if E.164** (display numbers like `(970) 439-1707` are never dialed). Call routing prefers a `voice_numbers` row → `resolveClientById`, falling back to the SMS `resolveClient(toNumber)` mapping.
- **Pure helpers** (unit-tested, no I/O): `escapeXml`, `isE164`, `buildVoiceAgentConfig`, `buildGreeting`, `isWithinBusinessHours` (timezone-aware via `Intl`; `null` hours = always open), `buildIncomingTwiml` / `buildVoicemailTwiml` / `buildHangupTwiml`, `normalizeCallStatus` (Twilio status → our vocabulary), `summarizeVoiceCallStats`. DB writers (`claimCall`, `updateCallBySid`, `getVoiceAgent`, `getVoiceNumber`, `listVoiceCalls`) all degrade gracefully if `db1_voice.sql` hasn't been applied.
- **Migration:** `db1_voice.sql` — `voice_numbers`, `voice_agents`, `voice_calls`. Additive + non-breaking; SMS stack untouched. Run once in DB1, then point a Twilio number's Voice webhook at `/voice/incoming` and add a `voice_numbers` row (+ optional `voice_agents` row) for the client.
- **Outcomes vocabulary:** spam · lead · customer · booking · support · voicemail · transferred · completed · no_answer. (`spam_score`/`lead_score` columns exist now but are populated by later phases: Phase 3 lead qualification, Phase 4 shared spam network.)
- **Env:** reuses `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN`; callbacks use `PUBLIC_BASE_URL` when set (else Twilio resolves relative paths against the webhook host). Tests: `testVoiceAI()` in test.js (pure builders + config merge + hours + stat rollups + route guards).

### Voice AI — Phase 2: Conversational AI Receptionist (voice.js)
When a client's `voice_agents.ai_enabled = true`, the call becomes a real two-way conversation instead of a straight forward. Built on Twilio's **built-in speech `<Gather>`** (no Media-Streams websockets, no external STT/TTS vendors): caller speaks → Twilio transcribes → Claude answers from the client's knowledge base → `<Say>` the reply → listen again. The AI transfers to a human or ends the call only when it decides to. Conversation state + transcript persist on the `voice_calls` row across turns.
- **Route:** `POST /voice/respond` (same P0-1 guard) — one conversational turn. `/voice/incoming` branches: `aiEnabled && enabled && anthropic` → greet + `<Gather input="speech" action="/voice/respond" actionOnEmptyResult="true">`; otherwise Phase 1 forward/voicemail.
- **Turn loop** (`handleVoiceRespond`): loads call state from `voice_calls.metadata` (`{ turns:[{role,text}], no_input, kb }`), resolves client + agent config, lazily caches `getKnowledgeContext` in metadata after the first turn, calls Claude (`generateVoiceReply`, model `VOICE_AI_MODEL` = `claude-haiku-4-5-20251001` for low latency, max 200 tokens), then `parseAgentDecision` reads a trailing control token: `[TRANSFER]` → `<Dial>` the E.164 forwarding number (voicemail fallback if no agent answers / no E.164 target), `[END]` → friendly hangup, else `<Gather>` again. Empty `SpeechResult` reprompts once, then transfers or takes a message. `detectCallerEndIntent` is a belt-and-suspenders sign-off catch.
- **Post-call** (`handleVoiceStatus`): on FINAL parent-call completion (not the mid-call Dial action; gated on absence of `DialCallStatus` + terminal `CallStatus`), `summarizeVoiceCall` (Haiku, JSON out) writes a one-line `summary` + classifies `outcome` (idempotent — skips if a summary already exists).
- **Pure helpers** (unit-tested): `cleanForSpeech` (strips control tokens / URLs→"our website" / markdown / emoji), `parseAgentDecision`, `detectCallerEndIntent`, `buildReceptionistSystemPrompt` (persona + spoken-reply rules + KB; notes "take a message" when no live agent), `buildGatherTwiml`, `buildTranscript`. Claude callers `generateVoiceReply` / `summarizeVoiceCall` degrade to a safe transfer/empty result on error.
- **Spam guard (conversation-level):** solicitors never reach the human transfer line. `detectSpamSignals` (deterministic phrase match in `SPAM_PHRASES`) short-circuits instantly → polite decline + hangup + `outcome=spam`, `spam_score=0.95`; Claude can also emit a `[SPAM]` control token for subtler pitches (`parseAgentDecision` → action `spam`). Neither path ever `<Dial>`s. (Pre-answer robocall blocking via Twilio Lookup line-type/CNAM is a future hard-block.)
- **Latency:** per-turn it (1) skips the `voice_agents`/`voice_numbers` lookups by caching `client_id` + `fwd` in `voice_calls.metadata` at answer time, (2) caps injected KB to ~2800 chars, and (3) `generateVoiceReply` uses a raw API call with `cache_control: ephemeral` on the system block (KB) — a prompt-cache hit on turns 2+ cuts input tokens ~90% and shaves latency; SDK path is the fallback. Model `claude-haiku-4-5`, 160 max tokens.
- **Portal config:** `GET /portal/api/voice/config` (number(s) + agent) and `PATCH /portal/api/voice/config` (`forwarding_number` E.164-validated, `ai_enabled`, `welcome_prompt`, `business_hours`; mirrors forwarding onto `voice_numbers`; `client_user` → 403) via `handlePortalVoiceConfig` / `handlePortalUpdateVoiceConfig` + `validateVoiceConfigInput` + `normalizeBusinessHoursInput`. Lives in its own mobile-friendly portal section **Voice AI** (`sec-voice`, nav + mobile More): receptionist config, business-hours editor, and the call log + stat chips (`loadVoiceSection` → `loadVoiceConfig`/`renderVoiceHours`/`loadVoiceCalls`).
- **Persona (2026-06-28 — answer-first):** `buildReceptionistSystemPrompt` = warm, knowledgeable local who NEVER reveals it's an AI (says it's "with the team"). Rules tightened after live calls felt evasive/laggy: **ANSWER FIRST** from the KB (no stalling/deflecting), **do NOT re-greet** (the caller already heard the spoken greeting), **do NOT parrot** the caller's words back, and **at most one** short follow-up question — it must NOT end every turn with a question (the old "always end with an engaging follow-up" rule caused an interrogation feel). End-of-speech `speechTimeout` is **1s** (was 2s) so the agent jumps in the moment the caller stops talking.
- **Voice (TTS):** every `<Say>`/`<Gather>` uses Amazon Polly **neural** voices (default `Polly.Joanna-Neural`, far more human than standard Polly). Per-agent `voice_agents.voice` column, surfaced as a picker in the Voice AI tab (`VOICE_OPTIONS`), cached in `voice_calls.metadata.voice` and threaded through all turn TwiML. `generateVoiceReply` is capped at 120 tokens for snappier replies; the remaining per-turn delay is mostly Twilio's speech endpointing — a true low-latency upgrade is Media Streams (speech-to-speech).

### Voice AI — Phase 3: Hours, Seasons, Missed-Call Recovery (voice.js)
- **Business hours honored:** at answer time `isWithinBusinessHours(agent.business_hours)` is computed and cached in `voice_calls.metadata.within_hours`. The receptionist only transfers to a human when `isE164(fwd) && within_hours` — **outside hours it never dials**; the prompt switches to "team isn't available, take a message" mode and ends with `[END]`. Hours are edited in the Voice AI tab (per-day open/close, timezone from the client). Empty hours = always open (Phase 1/2 behavior).
- **Season awareness:** `resolveVoiceSeason(client)` reads the client's `seasonConfig` MM-DD ranges (the portal Season Ranges; winter wraps year-end), else month-based. Injected into the prompt so the receptionist only offers in-season activities and says when out-of-season ones return.
- **Missed-call recovery + lead scoring:** on final call completion `summarizeVoiceCall` now also returns `lead_score` (0–1, stored on the row). `runMissedCallRecovery` then logs every real (non-spam) caller as a lead via `saveLead` (`leadType/source: "voice"`) so they show in the Leads tab, and — for genuinely missed calls (after-hours / no-answer / voicemail, not transferred) — texts the caller back with `buildMissedCallSms` (TCPA-safe, "Reply STOP"). Idempotent via `metadata.recovery_done`; skipped in TEST_MODE. Deps wired in `voiceDeps`: `twilioClient`, `saveLead`.

### Voice AI — Phase 4: Shared Spam Network + Pre-Answer Block (voice.js)
A cross-client blocklist (`spam_numbers`, DB1) so a solicitor flagged on ANY client's call is hard-blocked for EVERYONE on their next call.
- **Learn:** whenever a call is classified spam (deterministic `detectSpamSignals` → score 0.95, or Claude `[SPAM]` → 0.9), `recordSpamNumber` upserts the caller into `spam_numbers` (increments `reports`, raises `score`, appends `sources`, sets `blocked` once `score ≥ SPAM_BLOCK_SCORE 0.9` OR `reports ≥ SPAM_BLOCK_REPORTS 2`).
- **Block (pre-answer):** `handleVoiceIncoming` looks up `From` FIRST; `isBlockedCaller(row)` true → `buildRejectTwiml()` (`<Reject/>`) — the robocaller is rejected **before the call is answered** (no greeting, no AI, no human, ~no cost), logged `outcome=spam`. One extra indexed DB read per call.
- **Portal:** `GET /portal/api/voice/spam` (`handlePortalVoiceSpam`) → network totals + this client's blocked-call count + recently blocked numbers; rendered as a "Spam screening" card in the Voice AI tab (`loadVoiceSpam`).
- **Migration:** `db1_voice_spam.sql` — `spam_numbers` (UNIQUE `phone_number`, RLS on). Applied.
- **Note:** pre-answer Twilio **Lookup** (line-type/CNAM) for unknown numbers is a future add (paid per-lookup); the shared blocklist is free + instant and covers repeat offenders.
- **Voice (TTS) default:** `Polly.Danielle-Neural` (newer, warmer). Per-agent override via the Voice AI tab picker.
- **Next:** Phase 5 industry agents. **COME BACK TO — real-time latency upgrade:** swap turn-based `<Gather>` speech for **Twilio Media Streams** (bidirectional audio websocket → streaming STT → Claude → streaming TTS) for sub-second, interruptible, speech-to-speech conversation, behind the same `/voice/*` routes. This is the true fix for per-turn delay (the current ~1–2s gap is mostly Twilio's speech endpointing).

### Self-Serve Signup (selfSignup.js — Sprint 7)
Public `/signup` page collects businessName / websiteUrl / email / password. `POST /api/signup` (rate-limited 10/hr per IP) validates, calls `auth.admin.createUser`, inserts a `portal_users` row (role=`client_admin`, client_id=null), inserts an `onboarding_drafts` placeholder (status=`processing`, `owner_auth_user_id`=auth user), kicks off `runOnboardingCrawl` via `setImmediate` (calls `startAutoConfig` then promotes the placeholder to status=`draft`, removing the duplicate row startAutoConfig creates internally), and texts `TEAM_NOTIFY_PHONE` (+17202892483). After signup the client signs in (same credentials), is redirected to `/portal/onboarding`, which polls `GET /portal/api/onboarding/status` every 3s. States returned: `processing` (spinner), `draft` (3-section preview Business/Bot/Booking + warnings + Approve), `failed` (error_message), `approved` / `saved` with `clientId` (redirect to `/portal/dashboard`). `POST /portal/api/onboarding/approve` calls `commitDraftToDb`, updates `portal_users.client_id`, notifies team. Migration `db1_onboarding_status.sql` extends `onboarding_drafts.status` CHECK to add `processing` and `failed` and adds `owner_auth_user_id` (+ index) and `error_message` columns. Dashboard handler (`adminPortal.js`) computes an `onboarding_banner` (kind: `twilio_pending` when no inbound phone yet, `test_mode` when inbound phone exists but `bot_mode='test'`) which `portal.html` renders above the checklist.

### Vertical Landing Pages (verticals.js — Sprint 6)
Three industry pages render server-side from a single `VERTICAL_SLUGS` array: `/tour-operators`, `/snowmobile-rentals`, `/service-businesses`. Each has a unique `<head>` (meta + canonical + FAQPage + SoftwareApplication JSON-LD), hero, dual-channel SMS + Web Chat demo conversations, and 3-item industry FAQ. Nav, demo CTAs, pricing section (Free/Growth/Pro — must mirror `public/home.html`), demo band, and footer are shared via `renderVerticalPage(slug)`. Homepage `.use-card` blocks now link to the matching vertical. `public/sitemap.xml` lists all 3 at priority 0.8.

### Whole-Site Crawler (crawler.js)
BFS crawl from `crawlSettings.primaryUrl`, same-domain only, skips junk paths. Per-page: classify (10 types) → Haiku fact extraction (hash-gated). Output: `buildCrawlerContext()` assembles ≤1500 char `WEBSITE KNOWLEDGE:` block from `client_pages` table. Cron: Monday 4am.
Enable: `crawlSettings: { enabled: true, primaryUrl: "https://..." }` in `clients.js` or via `crawl_settings` JSONB on DB-backed clients.

### Operator/Owner Mode — Phase X Intelligence (ownerMode.js + operatorIntentParser.js + operatorBriefing.js + actionEngine.js)
Two-layer system. **Layer 1** (deterministic, ~95% of operator queries): `detectOperatorIntent` parses intent + season/date range + grouping + metric + company/location filter. `detectAndHandleOperatorCommand` routes to action handlers in `actionEngine.js` (`get_bookings_by_date_range`, `report`, `daily_summary`, `get_lead_summary`, `analyze_performance`, `get_missed_leads`, `get_campaign_stats`, `send_campaign` w/ YES confirm, `flag_issue`). DB2 `daily_manifest` preferred (real pax + total + location); DB1 `confirmations_sent` fallback. **Layer 2** (Claude fallback): when Layer 1 returns null, `agentOrchestrator` calls Claude with `buildOwnerInstruction` (full Phase X rules) appended to the system prompt.

**Context memory across turns** (Phase X b). `mergeOperatorContext` merges the freshly-parsed intent with the prior turn's `_operator` slot persisted on `convo.bookingData`. Vague follow-ups inherit timeframe + entity + metric: "kremmling" → swap entity, "what about steamboat?" → swap entity keep timeframe, "and revenue?" → swap metric keep entity + timeframe. `extractOperatorContext` is what gets stamped after each successful structured route; the orchestrator threads `convo` in so persistence is automatic via reference mutation. `FILLER_STARTS` includes `and / or / but / &` to stop spurious company_filter extraction.

**Fallback intelligence on 0 rows** (Phase X c). `handleGetBookingsByDateRange` retry ladder: drop location → drop company → broaden to last 90 days. Each level prepends a one-line "I'm not seeing X — here's Y:" note. Truly-empty state suggests a campaign rather than emitting "no records". `buildOperatorInsight` (exported pure helper) picks one operator-facing insight per response from a strategy ladder: location dominance ≥60% → barely-contributing 2nd <15% with top 50–60% → company dominance ≥70% → small-group pattern (avg pax ≤2.4) → top activity ≥40%. `formatPhaseXBookingReply` renders the bullet template (• Bookings / Guests / Revenue + insight + optional By location: / By company: / Top activities:) for both `handleGetBookingsByDateRange` and `handleReport`.

**Owner detection** (`ownerMode.detectOwner`). Matches `fromNumber` against `client.ownerPhone` (preferred) or `operatorPhones[]`, both normalized to E.164. `getRuntimeClientConfig` derives both **from the `operator_phones` table** (per-phone `internal_mode_enabled`) on every request, so portal-added phones are recognized. When true, the orchestrator: (1) intercepts pending-action YES/NO confirmations, (2) tries `detectAndHandleOperatorCommand` for a deterministic reply, (3) falls through to Claude with `buildOwnerInstruction` appended. Customer-only actions (`capture_lead`, `escalate_to_human`) blocked via `isOwnerActionAllowed`.

**Operator inbound routing (critical).** `smsOrchestrator.handleSmsRequest` routes a recognized operator phone to `runOrchestrator` as the **FIRST** branch of the message chain — bypassing ALL guest flows (booking menus, lead capture, demo). This is essential because several guest branches (booking-intent, `menuKey`/`routeMenuSelection`) are NOT `!isOwner`-gated, so without the early short-circuit an operator's numeric briefing reply ("1") would be parsed as a booking-menu selection and return guest booking links instead of the manifest. The orchestrator handles numeric briefing replies (1–8 via `OPERATOR_MENU`) + structured queries deterministically, and free-form questions ("who's missing waivers?") via Claude in owner mode — and is called directly so it works regardless of `AGENT_ORCHESTRATOR_ENABLED`. Regression: `testOperatorInboundRouting`.

**Per-employee location scoping + FLEET work orders** (operatorBriefing.js). Each `operator_phones` row carries `locations TEXT[]` (subset of `steamboat / north_routt / kremmling / rabbit_ears`; empty = unscoped = owner view). When a phone is scoped, `generateDailyBriefing` **strict-filters** every location-bearing array (manifest, upcoming, unpaid, waivers, high-value, missing-phones, location mix) to those locations via `filterManifestByLocations`, recomputes upcoming revenue from the filtered rows, and **suppresses company-wide aggregates** (collected/season revenue, pacing, new-booking counts) so a post never leaks another location's numbers. The header gets a scope tag (`… · Kremmling`). `digest_types` section gating is now actually wired via `wantsSection(digestTypes, category)` (was a latent no-op): `bookings`→TODAY'S LOAD + NEXT 7 DAYS, `staffing`→ACTIONS, `revenue`→REVENUE + INSIGHTS, `leads`→FOLLOW UP, `weather`→CONDITIONS, `issues`→SYSTEM, `fleet`→FLEET work orders. `['all']` (default) shows everything — backward compatible.

**Briefing altitude — summary vs detailed** (`db1_operator_briefing_detail.sql`, `operator_phones.briefing_detail` ∈ `auto|summary|detailed`). `resolveDetailLevel(detail, locations)`: `auto` → **detailed** when scoped to a specific post (1–3 of 4 locations), **summary** for owner / all-locations / unscoped; explicit values override. **Detailed** (staff) = per-booking lines with phone + inline `⚠ no waiver`, named "Chase waivers (N): …", and the full work-order list with `⚠️ OVERDUE`/`due` flags + MPWR links. **Summary** (owner) = compact breakdowns (no per-booking phones), waiver count, and the fleet collapsed to a one-line rollup via `buildWorkOrderRollup` (`N units out of service — A Kremmling, B Steamboat` + `M overdue (oldest: UNIT, due DATE)`, no links). `isWorkOrderOverdue` flags any WO whose est. completion is in the past (most never-closed ones). Threaded through `generateDailyBriefing`/`dispatchOperatorDigests`; portal exposes a per-phone "Detail level" dropdown. `buildBriefingText` defaults to `detailed` for legacy/direct callers.

### Operator Intelligence 2.0 — the SMS Operations Center (priorityEngine.js + operatorRoles.js + operatorBriefing.js)
The briefing is an **action center, not a report** — each employee gets *their next actions*, role-aware, highest-impact first. Routed by **altitude tier**: `executive` (owner pulse) · `standard` (manager actions) · `operational` (staff play-by-play) · `diagnostic` (raw → falls back to legacy `buildBriefingText`). Tier resolves from `operator_phones.briefing_detail` (legacy `auto/summary/detailed` mapped via `normalizeDetail`); `auto` → the role's `defaultDetail`.
- **Roles** (`operatorRoles.js`): 8 canonical (`owner, general_manager, operations_manager, reservations, fleet, mechanic, guide, marketing`); legacy `owner/manager/sales/staff` normalized via `normalizeRole`. `ROLE_PROFILES[role]` = `{ defaultDetail, focusAreas[], cardOrder[], priorityWeights }`. `resolveFocusAreas(role, digestTypes)` — explicit focus areas override the role default.
- **Priority engine** (`priorityEngine.js`, pure, unit-tested): `scorePriorities(ctx, {role})` scores candidate issues by a rubric (safety 100, no-waiver-today 90, OOS-unit-needed-for-a-today-departure 85, VIP/large group 80, large unpaid 70, overdue repair 65, handoff 60, underbooked 55, pacing-down/missing-phone 50, high-value 45, maintenance-due 40), then re-weights by `ROLE_PROFILES.priorityWeights` so a mechanic's #1 ≠ an owner's. `buildTodaysPriorities(scored, n)` → the "TODAY'S PRIORITIES" header. The OOS-needed join matches an out-of-service unit's model tokens against today's booked activities.
- **Action-card briefing** (`buildActionCardBriefing` in `operatorBriefing.js`, pure): conversational greeting (`🏔 Good morning, John.`) + lead priority + `📋 TODAY'S PRIORITIES` (1–3) + role-ordered **action cards** (`headline · status · Reply N`, expanded to detail lines at operational tier) + the 2.0 reply menu. **Owner/manager cards carry the full high-level picture** (mirroring the legacy briefing): the `bookings`/`today` card adds `Locations · Vehicles · Pickups` summary lines (which locations the day is at), the `upcoming` card is a NEXT-7-DAYS projection (bookings · guests · revenue + locations + vehicle mix + busiest day), the `revenue` card adds `Largest upcoming: <name> $X (date, vehicle)`, and the `fleet` card adds the location breakdown (`4 Kremmling, 1 Steamboat`) + oldest overdue. These summary lines show at every tier; only operational adds per-booking detail (`breakdownLines` helper) (`1 Schedule · 2 Revenue · 3 Waivers · 4 Late returns · 5 Work orders · 6 Hot leads · 7 Staff · 8 Ask AI`). `OPERATOR_MENU` remapped to these 8; new reply handlers: `late returns`, `work orders`, `ask ai`. Free-text questions still fall through to the Claude Layer-2 Ask-AI path.
- **Time-of-day** (`resolveTimeOfDay(hour)`): **morning** (<11) = today's plan; **evening** (≥16) = tomorrow prep (`📅 Tomorrow` card from the upcoming window, "TOMORROW'S PREP" header). `dispatchOperatorDigests` derives it from which `digest_times` slot fired and passes `role`/`displayName`/`timeOfDay` into `generateDailyBriefing`.
- **Portal** Settings → Operator Intelligence is now a per-person config (Person/Role/Locations/Detail level/Focus areas/Delivery/Channels). Email/Push channels are stubbed "coming soon". Tests: `testOperatorIntelligence2`.

**Portal reorg + dedicated Operator Intelligence hub.** The sidebar nav is grouped into labeled sections — **Customers** (Conversations/Leads/Campaigns/Messaging) · **Operations** (Operations/Operator Intelligence/Voice AI, client-admin) · **Growth** (Analytics/Optimization/Partners) · **Setup** (Knowledge/Settings/Users) · **Admin** (Clients/New Client). The per-phone briefing config (operator phones) moved OUT of Settings into its own **Operator Intelligence** section (`sec-operator`, was "Operator View") which holds **📟 Briefing Recipients** (the operator-phones cards) + **🔧 Open Work Orders**. Work orders are individually accessible: `GET /portal/api/work-orders` (`handlePortalWorkOrders`, season-filtered via `getOpenWorkOrders`) returns each open WO with work type, created + estimated-completion dates, notes, out-of-service/overdue/safety flags, and the MPWR deep link; `loadWorkOrders` renders them as tap-to-open cards. Settings shows a pointer card to the section. **Briefing copy:** the lead line frames the day (load + count) instead of repeating priority #1; safety-flagged work orders read "Open work order: <unit> — <work type>" (not "Safety check").

**Phase 2 — Mission Control dashboard + midday briefing.** The portal **Dashboard** is now a per-user customizable **Mission Control**: a role-preset dropdown + draggable widget grid (SortableJS) above the existing ROI/funnel view. Widgets: Action Items (priority engine), Today's Bookings, Upcoming Week, Fleet & Work Orders, Revenue, Leads, Weather — all from one aggregator `GET /portal/api/dashboard/widgets?role=` (`handlePortalDashboardWidgets`, reuses the briefing detectors + `scorePriorities`). Layout persists per portal user via `PUT /portal/api/dashboard/layout` → `portal_users.dashboard_layout` JSONB (`db1_dashboard_layout.sql`). Widget registry + role→default-widget presets + `resolveDashboardWidgets(role, saved)` live in `operatorRoles.js` (`DASHBOARD_WIDGETS`, `DASHBOARD_PRESETS`). Briefing gained a **midday** variant (`resolveTimeOfDay` → `day` 11am–4pm): "Good afternoon" + `📋 STILL OPEN` header. **Still deferred:** Email/Push channels (no mailer/VAPID infra), the AI-module plug-in framework (priorityEngine `category→score` + card registry are the extension points).

**Season-aware fleet + ordered SMS delivery (iteration).** `getOpenWorkOrders` filters out **out-of-season vehicles** via `isWorkOrderInSeason(wo, currentSeason())` — in **summer**, snowmobile work orders (RMK / Khaos / Indy / sled, per `vehicleSeason(asset_family)`) are parked and excluded from the briefing + priorities (RZR/GENERAL kept); winter/shoulder keep everything. The briefing is sent via `sendChunkedSms` → `splitForSms` (splits at blank-line/section boundaries, packs whole sections ≤480 chars, sends sequentially with a ~1.1s delay) so a long multi-segment digest **arrives top-to-bottom in order** instead of as out-of-order concatenated SMS (greeting/priorities first, reply menu last). Both are pure-helper unit-tested in `testOperatorIntelligence2`.

The **🔧 FLEET / WORK ORDERS** section surfaces open MPWR maintenance scoped to the recipient's fleet(s) (`locationsToFleets`: Kremmling→`kremmling`, everything else→`steamboat`). `mpwrWorkOrders.runWorkOrderSync` (cron worker, same :00/:30 window as the booking sync) pulls `/work-orders.data` per outfitter, fetches `/work-orders/{id}.data` for each **open** WO to enrich model + rentability, and upserts into DB2 `work_orders`. **Out-of-service is derived from the vehicle, not the WO** — `rentabilityStatus` "Not Rentable" on an active unit = down; dispositioned/inactive vehicles are flagged `retired` and **excluded** from the briefing (never-closed cruft). `getOpenWorkOrders` returns open, non-retired WOs sorted by `workOrderUrgencyCmp` (out-of-service → safety issue → soonest est. completion). The MPWR deep link is always included. Pure helpers (`fleetForLocation`, `normalizeLocations`, `locationsToFleets`, `filterManifestByLocations`, `wantsSection`, `workOrderUrgencyCmp`, `buildWorkOrdersLines`, `humanizeWorkType`, `deriveOutOfService`, `isVehicleRetired`, `normalizeWorkOrderRow`) are unit-tested in `testLocationFleetBriefing`. Portal **Settings → Operator Intelligence** card adds a per-phone Locations checkbox row + a `fleet` section toggle. Reuses `MPWR_TOKEN` + `MPWR_OUTFITTER_*` (must be set on the **highmark-cron** service). Degrades gracefully if `db2_work_orders.sql` / the `locations` column are absent.

### Guide app — shared ride details + autosave (2026-12-12)
Sean: "make sure content added is saved properly — I get an error and refresh doesn't save it". Two causes: (1) `ride_logs` is one row
per (departure, person) and the page only showed YOUR row, so when two people filled in the same ride (Tree Line 12-11: "God" + Sean)
each saw only their own half and a refresh looked like a lost save; (2) Save only happened on the button, so typing + a refresh or no
signal lost it. Fix: `mergeRideLogs` (guideApp.js) = newest save wins, blank fields filled from older saves, `edited_by` names; the
page shows the merged log for the whole ride (a split-ride guide still gets their own) and the recap (`pickRideLogForBooking`) uses the
same merge. guide.html autosaves 1.5 s after typing (status line "✓ Saved · filled in by …" / "Not saved yet…" / "⚠️ Not saved. No signal…
trying again" with backoff), keeps unsent typing on the phone (`localStorage.guideDrafts`, 3 days) and re-sends it after a refresh;
autosave never changes Done; only a form someone typed in is saved (`S.dirtyPk`), never an untouched one. **The "miles" error:** the old
Save renamed `#miles` to `miles_saved` until the reload finished, so Save + done in a row (or a slow reload on LTE) threw "null is not an
object (evaluating '$("miles").value')" — removed, and saves now bail if the form isn't on screen. **Photo viewer (Sean, 2026-12-12):** tap a
photo → full-screen viewer (swipe / ‹ ›, "N of M"), big "★ Use as the email photo" + Remove; the cover carries an "EMAIL PHOTO" band in the
grid. The recap email shows the cover photo; every (non-hidden) photo of the ride is on the guest's `/r/photos` page.
**One button (Sean, 2026-12-12: "what's the difference between the two buttons?"):** Save / Save + done replaced by a bottom bar with the
save status ("✓ Saved by …" / "Saving…" / "⚠️ No signal…") + one **Finish ride** button (marks the ride DONE in the list and goes back;
"✓ Ride finished" once done). Form order = what the guest sees first: Best moment (highlight) → Conditions → Miles | High point side by side
with mi/ft suffixes and the tour's usual values as placeholders → Stops → Note for the team (never sent). Enter moves to the next field.
Tests in `testGuideApp` ("shared log: …").

### Guide app — full rental details + Open in FareHarbor (2026-12-18)
Sean: "is this really only one sled or is there 4? … open the booking in FareHarbor … full rental details that make sense". FareHarbor
keeps **one customer per sled** on rentals (each with its own rate + answers), so `rentalDetails(raw)` (guideApp.js, pure) adds them up:
`count` (sleds), `units` (rate names, e.g. 4 × "1 Day Rental"), `answers` (choice fields, e.g. Experience: Beginner ×4), `extras`
(yes-no answered Yes + counts, e.g. Mono/boot rental ×4), `not_taken` (yes-no nobody took, e.g. Damage Cap Upgrade), `arrive` (FH
arrival text), `discount` (line-item discount codes — managers only). Fees (Forest Service, card processing) are skipped. The manifest
card shows "N sleds" (not "party of N") + a grey details box; rental departures say "N sleds" in the list + header. Every booking gets
**Open in FareHarbor ↗** = the booking's own `raw.dashboard_url` (only a `https://fareharbor.com/` URL is passed on; needs a FareHarbor
login). **"NO WAIVER" pills removed:** `daily_manifest.waiver_signed` is false for every row (FH has no waivers — they're in Smartwaiver,
which has no live feed yet), so the pill was never real information; "WAIVER ✓" still shows if a row is ever true. The SMS briefing's
no-waiver priority reads the same column (not changed here). Tests: `testGuideApp` ("rental: …").

### Guide app — one slot per sled + discounts in the Season report (2026-12-18)
Sean: "need to be able to assign each sled — 4 sleds would be 4 sled assignments" and "are discounts captured in reporting?".
**Sled slots:** a rental booking's card shows a "Sleds — N of M assigned" box with one row per sled (`rental.count` = FareHarbor
customers); an empty row is an input (datalist of known sled units) that saves on Enter/blur to `booking_equipment` (kind `sled`, same
`/guide/api/equipment` + unique (booking_pk, kind, unit)); a filled row shows the unit + ×. Trailers / other stay in the small add row
below. Non-rental bookings keep the old single add row. **Discounts:** they were NOT reported — every revenue number is already net of
them. `bookingDiscounts(raw)` = FareHarbor line items with a negative offset (codes upper-cased so Sendit10/sendit10 merge; manual ones
by description; **"Credit to <booking>" excluded** — that's money moved from a rebooked booking). `seasonReport` adds `discounts`
{cents given away, bookings, revenue_cents booked on them, by_code[]}; Season → Report shows a **Discounts** card; managers also see
"Discount: BUDDY40 −$520" on each booking. Live 2026-12-18: $15,445 given on 44 bookings (BLACKFRIDAY $7,585 / 19, SNOW15 $5,119 / 16…).
FareHarbor only — MPWR/RZR discounts aren't in the data. Tests: `testGuideApp` ("discounts: …").

### Guide app — Insights tab: Google Analytics + Search Console + bookings + emails (2026-12-19, Phase 1)
Sean: "connect Google Analytics … website traffic, ad performance, email performance, useful website data" for the CSR team. His
answers: managers only; sources GA + Google Ads + Meta + Search Console + Business Profile (phased); questions = which ads make bookings,
where visitors come from, email results, plus a **weekly management email** (overall business performance + insights + ops info);
access = **Sign in with Google** as sean@coloradosledrentals.com. **Phase 1 (this):** `googleInsights.js` + a 📈 Insights tab (managers)
with 7/28/90-day windows (last full Mountain days vs the same span before): What stands out (findings), Bookings made (vs before, daily
bars, How they booked, **Website buttons that booked** = FH `online_booking_references`, Discounts used, Partners — our own CSR/REA
"affiliate" is staff-made, not a partner), Website (visits/people/engaged, active now, channels with change, top sources, campaigns incl.
`utm_source=ride_recap`, landing pages with low-engagement flag, devices, cities), Google search (clicks, impressions, position, top
searches; data lags 2–3 days), Emails (sent/clicked/bounced per kind; `[TEST]` copies excluded; opens not shown — Apple/Gmail auto-open).
Bookings + emails work without Google. **Setup (Sean, one time):** Google Cloud project → enable Analytics Data API, Analytics Admin API,
Search Console API → OAuth consent **Internal** → OAuth client (Web) with redirect `<PUBLIC_BASE_URL>/google/oauth/callback` → Railway web
vars `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` → Insights → Connect Google (`db2_google_analytics.sql` **applied 2026-12-19**). Sean: "set up Google later" — not done yet. Scopes asked
now (one sign-in): analytics.readonly, webmasters.readonly, adwords, business.manage. The GA property / Search Console site are auto-picked
(name contains "coloradosled"), changeable under the tab. If GA has no `purchase` events, a finding says to turn on FareHarbor's GA4
integration. 30-min cache; Refresh forces. **Next:** weekly management email (test copies to Sean first), Google Ads (needs a developer
token), Meta ads, Business Profile (Google API access approval). Tests: `testGoogleInsights`.
**Morning text (Sean, 2026-12-19: "add some good insights into tomorrow's text"):** `insightsForBriefing` → `formatInsightsForSms` adds a
`📈 INSIGHTS (last 7 days)` card before the reply menu (≤6 lines: bookings made vs prior week, median days booked ahead + % for the coming
week, top website button, discounts given + top code, partners, top Google search + website visits once connected, email clicks, GA tracking
gap) for the 06:30 morning text only, roles owner / general_manager / operations_manager / marketing / reservations, and only for phones
covering all 4 posts (or unscoped). 8 s timeout, never throws; the 1,480-char cap grows by the card so the menu is never cut.
**All 4 posts = whole company (Sean, 2026-12-19: "I want the numbers back"):** every csr_rea phone had all 4 locations ticked, which
`normalizeLocations` treated as a scoped post, so revenue, pacing, season and `📥 BOOKED` were hidden from everyone incl. the owners. It now
returns null (unscoped) when all 4 posts are ticked.

### Snow report (snowReport.js, 2026-11-29)
Sean: "real time and live snow amounts and weather and snow forecast at main places + avalanche forecast" for every employee.
Guide app **Snow** tab (everyone; bottom tab bar), laid out from Sean's example screenshot (2026-11-29): "the range" (peak height = the
picked number, places south → north, tap a peak) + one place card: name, sensor + elevation, big number, 4 tappable tiles (On ground /
Last 7d / Next 24h / Next 7d — they also set the range), now° · high/low, "Avy N Word ›" (expands CAIC danger by band, today + tomorrow,
problem, summary), 📷 Cam, the NWS forecast in words ("Saturday Night 1–3″ (79%)", `parseSnowPhrase`; "slight chance" periods skipped,
more/less shows every period), a 7-day snow bar chart, "Full 7-day forecast (weather.gov)", Stations + links; then a table of every spot
(Ground · Last 7d · Next 7d · Avy 1–5). Depth + new 24 h / 7 d come from the hourly SNOTEL depth series (median of 3 readings, never
negative). Storm banner when ≥ 6″ in 3 days; NWS alert banner. Places: Gore/Lynx Pass, Rabbit Ears,
Steamboat ski area (forecast only — no SNOTEL on the mountain), Buffalo Pass (summit Tower + road Dry Lake), California Park, Steamboat Lake,
Hahns Peak. Sean's follow-up answers (2026-11-29): opens on the spot with the most for the picked number (a spot with a sensor first),
default Next 7d, CSR light look; added a **New 24h** tile (5 tiles), **conditions** per spot (`snowConditions` — Sean, 2026-11-30: "not really a ride call, just how the conditions are": ❄️ Powder (4″+ new in
24 h), 🌨️ Fresh snow, 🌫️ Hard to see (fog / blowing snow / snowing, from the NWS short forecast + now), 🧊 Icy / crusty (34°+ in the last
24 h then ≤ 30° with no new snow), 💧 Wet / heavy (34°+ now), 💨 Wind-packed / drifting (gusts 30+), 🪨 Thin cover (< 12″), 🥶 Very cold (feels
≤ −10°), else ✅ Packed; each with its reason; avalanche stays separate; first-guess thresholds in `CONDITION_RULES`) as chips in the card +
an icon in the table, and a **snow line in the morning text** (`snowBriefingLine` → `knowledge_base.snow_conditions.data.line` → `buildConditionsLine`, e.g.
"❄️ Buff Pass 22″ (+3) · Calif. Park 9″ · Stbt Lake 8″ · Avy 3 Considerable · next 7d: 2″ Ski area · Icy / crusty: Lynx Pass" — powder / icy / hard-to-see spots only; also
the reply to "snow"/"conditions"). Server cache: SNOTEL/alerts 15 min, forecast/avalanche 30 min; Refresh forces a re-read at most once a minute.
**Bugs fixed with it:** the bot's `snotelStations` pointed "Rabbit Ears" at 713 (= Red Mountain Pass, San Juan Co.) and "Columbine" at 369
(= Brumley, Lake Co.), and the old CSV report-generator URL + CAIC `api-proxy` URL both 400/404'd — `knowledge_base.snow_conditions` had been
empty (`{stations:{}, avalanche_danger:null}`). `refreshSnowConditions` now uses snowReport.js (keeps the old data shape + adds
`new_snow_24h_in`). `campaignTriggers` `snow_fresh` now compares NEW snow in 24 h, not total depth (no `snow_fresh` campaigns exist).
CAIC JSON: `https://avalanche.state.co.us/avid/products/all?datetime=…&includeExpired=true` + `/avid/products/all/area?productType=avalancheforecast…`
(GeoJSON). Not live yet: CDOT road status / cams (COtrip API needs a free key) — links only.
**Ski area + cams (Sean, 2026-11-30: "Ski area should have all the data"):** there is no SNOTEL on Mt. Werner and steamboat.com's
report sits behind an Incapsula bot wall, so the ski area takes snow from the 2 nearest sensors (Tower 825 = summit height, 6.7 mi NE;
Dry Lake 457, 6 mi N — labeled as such; `borrowed_snow` keeps it out of the morning line so Buff Pass isn't counted twice) and LIVE weather
(temp, 24 h hi/lo, wind, gusts) from **Storm Peak Observatory** (DRI, 10,532 ft) via the CAIC station table
`https://stations.avalanche.state.co.us/zones.php` (`parseCaicStationTable`, 15-min cache). Rabbit Ears adds the **Columbine** station
(408, 9,170 ft, east summit). Cams (`CAMS`, shown as 📷 buttons): Steamboat snow stake (YouTube live), Steamboat Pilot mid-mtn/summit snow cams,
Buff Pass parking lot (EarthCam), Rabbit Ears Pass (OpenSnow). **Correct-data fix (Sean compared with OpenSnow, 2026-11-30):** (1) "New 24h" was the 24 h ending NOW, so a storm that ended Sat noon showed
+0″ on Sunday night — it is now the **24 h ending 6 am Mountain** (`last6amMountain`), the window resorts + OpenSnow report, plus
`new_today_in` (since 6 am); (2) new snow is the **sum of each climb** in the 5-reading-median depth series (`snowfallBetween`, ≥ 2″ noise floor),
not depth-minus-depth, which settling ate (Tower storm: +16″ as it fell vs +14″ by subtraction). (3) The ski area uses **Steamboat's own
report** from Colorado Ski Country's public feed `https://snow.coloradoski.com/view/publicreport-feed` (`resortReport`, snocountry id
303021): 24 h / 48 h / overnight / mid-mountain depth / surface (PP/MM → words) / lifts, if posted in the last 36 h, else the nearest sensors.
OpenSnow's backcountry numbers (Buff Pass, Rabbit Ears Peak) are labeled "Estimated" = a weather model, not a measurement; ours are the
SNOTEL sensors, so they can differ (sensor 9,390 ft vs OpenSnow's Rabbit Ears Peak 10,623 ft). The card says where each number comes from.
**Forecast amounts from the NWS words (Sean compared with OpenSnow again, 2026-12-18):** "last 24 h" matched (0″ everywhere) but our
"next 7 days" was low — it summed the NWS *gridded* `snowfallAmount` (ski area 7.2″) while the NWS *written* forecast said Mon 3–7 + Mon night
3–5 + Tue 1–2 + Tue night 1 ≈ 12″ and OpenSnow said 11″. `applyTextSnow(out, periods, now)` (pure) now sets next 24 h / 72 h / 7 d from the
text periods: each = middle of its range ("<1″" = ½″), prorated by overlap with the window, plus `next_*_range` (e.g. "8–16″"); day bars book
**overnight snow on the next morning** (like ski areas + OpenSnow). Periods with no amount leave the grid numbers. The Snow tab shows the range
under Next 24h / Next 7d and a "Forecast from the National Weather Service" line. Buff Pass stays below OpenSnow (NWS itself says less there).
AWDB hourly stamps are MST (UTC−7) even though the stations API says
dataTimeZone −8 — checked against the clock.

### Knowledge Base Refresh
All recurring refresh jobs run in the **cron worker** (`cron-worker.js`), NOT the web
process (P0-3). The worker ticks every 5 min; `knowledgeBase.dueKnowledgeJobs(now)`
maps each schedule below to a UTC window check, so each job fires exactly once per
occurrence regardless of how many web instances run. The web process only does a
one-shot, staleness-gated **boot warm-up** in `initKnowledgeBase`. The FareHarbor
fallback poll likewise moved to the worker (`pollNewBookings` + `isFareHarborPollDue`,
:00/:30 windows); the web keeps only the `/fareharbor/webhook` route.

| Data | Schedule (UTC) | Method |
|---|---|---|
| FH items (catalog, pricing) | Daily 2am | JS from FH API |
| FH availability | Every 3hr | JS from FH minimal endpoint |
| Weather | Every 1hr | OpenWeather (Steamboat + Rabbit Ears Pass + Storm Peak) |
| Snow conditions | Every 3hr (:30) | snowReport.js: 6 SNOTEL stations + NWS forecast + CAIC avalanche (+ morning-text snow line) |
| Website | Monday 3am | Single Haiku call, hash-gated |
| Whole-site crawl | Monday 4am | crawler.js BFS + per-page Haiku |
| Optimization analysis | Daily 5am | optimizationEngine per client |

### Season Detection
- `getCurrentSeason()` → `winter` (Nov-Mar), `shoulder` (Apr-May), `summer` (Jun-Oct)
- Shoulder: BOTH snowmobile + RZR knowledge injected
- RZR does NOT use FareHarbor — books via Polaris Adventures platform

### Special Triggers
- `DEMO` — sends Highmark-branded opener + notifies owner (+17202892483)
- `SUMMITDEMO` — resets conversation + sends seasonal opener (internal demos)
- `STOP / UNSUBSCRIBE / QUIT / END / CANCEL` — TCPA opt-out (processed first)
- `START / UNSTOP` — opt-in
- `HELP` — program name, msg frequency notice, STOP instruction, support phone

### TCPA Compliance Order (in /sms)
1. STOP keywords → opt-out + confirmation text
2. START keywords → opt-in
3. HELP → compliance response (works even for opted-out numbers)
4. Opted-out gate → silently drop message
5. All other processing

### Progressive SMS Opt-In on Web Chat (smsOptIn.js — Prompt 7B)
Web chat does NOT show consent on open. The state machine in `runSmsOptInFlow`
(webChat.js) runs after the first-message gate, before handoff/Claude:
1. **Consent pending** (`sms_consent_requested=true`) → `detectConsentReply` classifies
   yes/no/unknown. Yes → flips `sms_opted_in=true`, asks for phone. No → low-friction
   "I'll keep everything here in chat." Unknown → clears the flag, falls through.
2. **Already opted in + phone present** → `saveLead({ leadType: "sms_opt_in" })`,
   `linkSessionToLead`, `trackWebEvent("sms_opt_in_captured")`, and CRM
   `upsertContact(phone, { tags: ["sms_lead"] })` (DB2, only when `client.crmEnabled`).
3. **Not opted in + `isSmsIntent(message)`** → sets `sms_consent_requested=true`, sends
   `buildConsentPrompt(client)` (benefit-led with "Msg & data rates may apply. Reply STOP").
The existing web→SMS bridgePhone path is now gated on `convo.smsOptedIn`, so a phone
mentioned in passing without consent is ignored on the SMS side. Persisted on the
`conversations` row via columns `sms_opted_in`, `sms_opted_in_at`, `sms_consent_requested`
(migration: `db1_sms_consent.sql`).

### Message Length
Default 320 chars (2 texts). `enforceLength(text, max=320)` — never truncates URLs.

### DB1 vs DB2 — What Lives Where
- **DB1 (primary)**: conversations, leads, scheduled_messages, confirmations_sent, campaigns, campaign_recipients, portal_users, portal_invites, clients, demo_events, knowledge_base, client_pages, opt_outs (all clients)
- **DB2 (CSR/REA CRM)**: contacts, campaign_sends, opt_outs (mirror only — DB1 is authoritative)

**Test data cleanup:**
```sql
DELETE FROM conversations WHERE session_type = 'test';
DELETE FROM leads WHERE source = 'ui';
DELETE FROM opt_outs;  -- clear test opt-outs (DB1 only)
```

### Tier Model
- **Tier 1** ($200-300/mo): `FAREHARBOR_ENABLED=false` — bot Q&A + booking links
- **Tier 2** ($400-500/mo): `FAREHARBOR_ENABLED=true` — real-time availability + live KB

### FareHarbor API Notes
- Items: `/companies/{shortname}/items/`
- Availability: `/companies/{shortname}/items/{pk}/minimal/availabilities/date-range/{start}/{end}/`
  - Must use `minimal` endpoint (full date-range returns 403 for REA key)
  - Open slots: filter by `capacity > 0 || is_available === true`

### TEST_MODE
When `TEST_MODE=true` (local only, never set on Railway):
- Twilio sends skipped; `/sms` returns `{ reply: "..." }` JSON
- `/reset` endpoint available

---

### Email Marketing — "email creation" phase (2026-07-08)
First slice of the planned CRM Email Marketing feature (see Roadmap "PLANNED — Email Marketing" for
the full multi-phase plan and the locked design decisions). This phase covers **creating, previewing,
and test-sending** an email — it does NOT send to a full audience yet (that's a later phase, gated on
per-client domain verification + bounce/complaint handling).

- `emailTemplates.js` — pure module: `EMAIL_TEMPLATES` (newsletter/promo/season_announcement/thank_you),
  `renderMergeFields` (`{{first_name}}`/`{{last_name}}`/`{{business_name}}`), `buildEmailFooter` (CAN-SPAM
  physical address + unsubscribe link — appended to every render regardless of template),
  `wrapEmailShell` (table-based, inline-styled HTML shell for email-client compatibility),
  `renderEmailForRecipient` (full per-recipient render → `{subject, html, text}`).
- `emailCampaigns.js` — `email_campaigns` CRUD (draft-only edits), `selectEmailAudience` (`crm_contacts` —
  DB2 contacts with an email + `email_marketing_consent=true` + not unsubscribed, degrades gracefully to
  unfiltered contacts if `db2_email_consent.sql` hasn't been run yet; `custom_emails` — manual list),
  `previewEmailCampaign` (pure render for one sample recipient), `sendTestEmail` (one real Resend send via
  `emailService.js`, never touches the real audience).
- `emailService.js` — `sendEmail()` extended with optional `from` (display-name override, still uses the
  single Resend-verified `RESEND_FROM_EMAIL` address — per-client domains are a later phase) and `replyTo`.
  Backward compatible; existing invite-email callers unaffected.
- `adminEmailCampaigns.js` — portal routes (`/portal/api/email-campaigns*`, client_admin+ for
  mutations) + public `GET /email/unsubscribe/:token` (no auth — the CAN-SPAM one-click unsubscribe link
  embedded in every email footer; always returns a friendly page even for an unknown/stale token).
- Portal **Email Marketing** section (`sec-email-campaigns`, nav under Customers, next to Campaigns):
  card list, template picker, subject/preview-text/from-name/reply-to fields, merge-field insert buttons,
  audience selector (CRM contacts / custom list), a live iframe preview, and **Send test** (to the logged-in
  portal user's own email by default) — no "send to audience" button yet, by design.
- **Migrations for this phase (`db1_email_campaigns.sql`, `db2_email_consent.sql`) — APPLIED.**
  Existing `contacts.email` rows are grandfathered in as consented (2026-07-08 decision) — no
  re-opt-in campaign required, but CAN-SPAM unsubscribe still applies to every send.
- +30 tests (`testEmailCampaigns` in test.js) — pure helpers + route guards/validation.

### Email Marketing — Phase 2: per-client sending domain (2026-07-08)
Each client can now verify their own domain in Resend (SPF/DKIM/DMARC) instead of sending
marketing email from the shared `usehighmark.com` address — isolates deliverability/reputation
per client, per the locked design decision in the Roadmap.
- `resendDomains.js` — thin wrapper around the Resend Domain API (`registerDomain`, `fetchDomain`,
  `triggerVerify`), same degrade-gracefully-never-throw shape as `emailService.js`. Guarded by
  `TEST_MODE` so the test suite can never register/verify a real domain.
- `emailDomains.js` — orchestrates `resendDomains.js` against the new `client_email_domains` DB1
  table: `getClientDomain`, `createClientDomain` (registers with Resend + stores the DNS records
  it returns), `refreshClientDomain` (re-checks verification, optional force re-verify),
  `deleteClientDomain`. `resolveSendFrom(domainRow, displayName)` is the pure gate — returns a
  full `Name <local@domain>` address ONLY when `status === "verified"`, else `null` — so a
  half-configured domain can never silently start sending (the same failure class as the
  `RESEND_FROM_EMAIL` invite-delivery incident, 2026-07-06 note above).
- `emailService.js` `sendEmail()` gained `fromOverride` (a full from-address that wins over
  `from`/`RESEND_FROM_EMAIL`); `emailCampaigns.js` `sendTestEmail()` now takes an optional
  `domainRow` and resolves it through `resolveSendFrom` — falls back to the existing shared
  address whenever a client has no verified domain (non-breaking).
- Portal routes: `GET/POST/DELETE /portal/api/email-domain`, `POST /portal/api/email-domain/verify`
  (`adminEmailCampaigns.js`, client_admin+ for mutations). Portal UI: a "📧 Sending domain" card
  at the top of the Email Marketing section (`public/portal.html` `loadEmailDomainCard`) — empty
  state to add a domain, DNS-records-to-add view while pending, and a green verified banner
  showing the resolved from-address once done.
- **Migration needed — NOT YET APPLIED:** `db1_email_domains.sql` (DB1, `client_email_domains`
  table, one domain per client via `UNIQUE(client_id)`). Run before using this card.
- +16 tests (`testEmailDomains` in test.js) — pure `resolveSendFrom`/`normalizeDomainStatus` +
  route guards/validation only; deliberately does NOT exercise the live-Resend-call code paths
  (`createClientDomain`'s happy path, `refreshClientDomain` against a real row) via direct handler
  calls, since `test.js`'s runner process loads real `.env` credentials and is not itself
  `TEST_MODE` — same caution already applied to `sendTestEmail`'s test coverage.
- Still NOT built: Phase 4 (send-to-full-audience pipeline + bounce/complaint tracking) and
  Phase 6 (analytics) — see Roadmap "PLANNED — Email Marketing".

---

## Open TODOs

20. **Confirmations live test** — Twilio toll-free verification submitted 2026-03-24. Once approved, flip `CONFIRMATIONS_ENABLED=true` and verify texts arrive.
21. **Website** — usehighmark.com landing page at `/home`. Next: billing, plan enforcement, or advanced analytics.
22. **Voice AI — LIVE (Phase 1 + Phase 2)** — `db1_voice.sql` applied to DB1; `voice_numbers` + `voice_agents` (ai_enabled=true) rows exist for the demo number `+18668906657` forwarding to `+17202892483`. Twilio Voice webhook → `POST /voice/incoming`, status callback → `POST /voice/status`. Phases 1–4 deployed & call-tested: forward/voicemail, conversational AI receptionist (`<Gather>` speech), hours/seasons honored, missed-call→lead+recovery SMS, and the shared spam network with pre-answer `<Reject/>`. Live numbers `+18668906657` (demo) + `+18335786496` (csr_rea) → forward `+17202892483`. Portal **Voice AI** tab = config + hours editor + spam screening + call log. Neural TTS (`Polly.Danielle-Neural` default). **Next:** Phase 5 industry agents. **COME BACK TO:** Twilio **Media Streams** real-time speech-to-speech upgrade (the true per-turn latency fix) behind the same `/voice/*` routes.
23. **Messaging automation is OFF for csr_rea (intentional, per owner, 2026-07-01).** `messaging_config` has confirmations/cancellations/reminders/post-experience all disabled — guests currently get zero automated SMS after booking (no confirmation, reminder, or post-trip text). The underlying pipeline is correct and ready (see the 2026-07-01 messaging pipeline audit note above); it just needs the owner to flip the portal Messaging toggles on when ready. When that happens, do a controlled test-phone verification pass first (portal Settings → Messaging → Send Test Message) before it goes fully live.
24. **`preSeedConfirmedGuestConversation` replaces the conversation row on each new booking** — a repeat guest's prior thread history isn't preserved across bookings (pre-existing behavior on the FH path, now shared by the MPWR path too via the 2026-07-01 refactor). Would need a real read-modify-append instead of upsert to fix properly.


## Change log

- 2027-01-02 — Shop's picture on Today: sleds going out and due back by time and place, trailers and avalanche bags, deliveries, suits/boots, money owed, waivers
  found, and a "Multi-day rentals" list with call buttons. FareHarbor ends every rental the same afternoon, so the return day is worked out from the rate name
  ("3 Day Rental", `rentalUse`) and the shop view also reads the 9 days before (`shopRentals`, `shopExtras`). **Returned** button (`db2_rental_returns.sql`, needs
  Sean's OK to apply; no button without it): late sleds carry over, but only from days the shop used it. Winter rentals aren't in Polaris (last order there Nov 11),
  so Polaris can't confirm returns yet; the table's `source` leaves room. Rabbit Ears sleds live at the Ranch and aren't counted (Sean). Snow tab: mountain heights now match the real inches.
- 2027-01-02 — Ride app visual cleanup, no data or server changes (`public/guide.html`). One set of rules, written at the top of its `<style>`: 8 text sizes,
  3 corner sizes, named colors, one drawn icon set (`ic()`) instead of emoji. Real tablet and computer layouts (side menu from 1000 px, two columns where a
  screen has two parts); phones keep the same order. Visible keyboard focus. Fixed on the way: a day tapped in Season or Numbers opened "The business" for
  owners (`S.dayPick`), the van run's rider list was dark on dark (class clash), blank strips under ride cards, and a failed Numbers load had no retry.
- 2027-01-02 — Guide's picture + app use. **Guide**: Today opens on "Which one is yours?" (one tap claims the tour), then that tour only: start time, people and
  sleds, first names, health notes, guest notes, van, photo by 6 pm, avalanche danger for that day, snow, wind. **App use** (`appUsage.js`, `db2_app_usage.sql`):
  the phone adds up opens and screens and sends one row when the app is put away; Settings → App use, owners only, by the name picked at sign-in. Staff
  are told in the name menu. No guest data, never under TEST_MODE, and the app works without the table.
- 2027-01-02 — Today opens as one picture for managers (Sean: "like an infographic, see exactly what they need for their day"). **The day**: people, a
  bar per start time (tours / rentals), up to 3 things to do, next day, snow. **The business**: season booked vs last, each company, money to collect,
  what's ahead. Owners (operator role `owner`) open on the business, other managers on the day; the phone remembers the last choice. Ride list is
  unchanged below. "No guide yet" is left out on purpose until the guide schedule is in the app. Guide, shop and mechanic versions come later.
- 2026-12-28 — Speed (Sean waited 15 s for Numbers "7 days by ride", 8 s for Today). "By ride" for 7 days and yesterday is prepared ahead like "by
  booking", sharing the same payments and Google answers. Today, Season and Numbers keep each booking's stored record until it changes (`updated_at`)
  without FareHarbor's price list, instead of re-reading ~40 KB per booking every 30 s – 2 min. The Polaris login refresh only goes to highmark-cron: the
  website doesn't use it, and was restarting every day. Start-up loading runs one step at a time with rests; season + 28 days load after the switch.
- 2026-12-23 — Gentler start after an update (follow-up to #87): the first switch stayed online, but loading everything at once took 73 s and kept
  the small database so busy that days took 5–12 s on the old server. Now one thing at a time with rests, the 28-day and season numbers only after
  the switch, and the Season screen reads each stored booking once per change instead of all of them every 2 minutes. Cap 150 s, healthcheck 300 s.
- 2026-12-27 — Rabbit Ears recaps ask for a review on the Rabbit Ears Google listing (it had 1 review; both brands shared CSR's link before).
- 2026-12-24 — Staff link: `/guide#team=<code>` goes straight to "Who are you?". Shared from Settings → Staff. The code sits after the `#`, so it
  never reaches the server or its logs. The team code itself stays: without it the app (guest names, phones, sales) would be open to anyone with the address.
- 2026-12-23 — No slow spell after an update: `GET /` (Railway's healthcheck) answers 503 until the new server has loaded the Guide app, Snow and
  Numbers (`warmStart.js`), so the old server keeps answering meanwhile. Capped at 75 s and a failed step never blocks an update; healthcheckTimeout
  went from 30 to 150 s. On SIGTERM the old server finishes answers already under way. Before: the first day opened after an update got no answer for 15 s.
- 2026-12-23 — Guide app: tapping a day did nothing visible until the server answered, and a lost request spun forever (Sean's screenshot, 3 minutes
  after a deploy). Now the day opens at once with "Loading Sat, Dec 26…", a read gives up after 10 seconds, tries once more, then shows "Try again".
  Quick taps on several days always end on the last one. Season gets the next 4 booked days ready in the background.
- 2026-12-23 — Settings: one list that says what's set and what's missing (tours, shuttle pickups, staff, recap email), each topic on its own short page;
  rarely used fields are folded. "Save + next tour" walks through the tours that still need miles and stops. Leaving a form with unsaved changes asks
  first, and uploading a route map no longer wipes what was typed. Managers don't need a home place and rentals don't need miles or stops. Sean's
  pickup lead time "depends", so none is prefilled; he schedules guides in a Google Calendar or Sheet (not connected yet).
- 2026-12-23 — Season tab: a month calendar (people per day, darker = busier) with a short list under it, instead of 60+ big cards (9 screens → about 2).
  The current month lists the coming days, another month lists that month. Managers see owed, pickups without a van and tours without a guide; the
  orange dot is only owed / van, because no guides are assigned in the app yet and every day would have one. BUSY = the 5 biggest coming days with 10+
  people. Fixed: with a place picked, a day still showed the money and people of every place (`daySplit`).
- 2026-12-23 — Snow tab reflow (Sean's picks): the first page compares every spot in one list (ground, new, next 24 h, next 7 days, avalanche, feels +
  gusts), his main spots first (`SNOW_MAIN`), a short mountain strip on top. Tap a spot for its own page; trail grooming is its own page too.
  Fixed: "Storm coming … most on Fri" looked at 3 days while the storm total runs into the 4th morning, so it could name the wrong day.
- 2026-12-23 — Snow tab: trail grooming from the Colorado Snowmobile Association's area pages (Steamboat = area 6, Clark / North Routt = area 33; read as
  HTML, there is no feed, every 2 h). Volunteers fill it in, so every report shows its age and an old one says so. Traps handled: "not groomed" contains
  "groomed"; the groomed date can be last season's or a placeholder; a 0.00 base means blank. They don't publish miles groomed.
- 2026-12-23 — Numbers: light database reads. After PR #81 went live, Today still took 10-13 s once: the season warm-up held the small CRM database
  for ~20 s. Cause: picking 28 pieces out of `raw_payload` in SQL unpacks the ~40 KB record 28 times (387 ms vs 14 ms read whole). Now the plain
  columns are read for the range, and the stored record only for bookings whose `updated_at` moved, 60 at a time, one batch at a time
  (`attachRecords`). Every writer of `raw_payload` must keep moving `updated_at`. Totals checked equal to the old way for 7 days, season, 28 days.
- 2026-12-23 — Guide app speed. First opens after a quiet spell were the slow ones (Today 3.3 s, Snow 3.8 s, Season 2.1 s). Today is kept on the phone
  (`guideDay`, no phone numbers, today only, cleared on sign-out) and shows at once, then updates; it also opens with no signal. Staff, tours,
  shuttle settings and unit names answer from memory and re-read behind (a save clears them); day bookings are always read. Snow is read ahead
  every 20 min. The page itself uses an ETag, so it isn't downloaded again unless it changed. No extra scheduled database reads.
  Numbers by ride date: "paid in" left the headline (it counts payments made on those dates, not for those rides); no % against 1–4 bookings.
- 2026-12-23 — Today screen simplified (Sean picked it after Numbers): bookings first, shuttles below, one summary line instead of the money card, an
  orange "N pickups need a van" button that jumps to the shuttle card (only rides that haven't left), place buttons only for places with rides.
  The TO DO label is gone; the corner says DONE, N PHOTOS or, once a ride is over with nothing logged, ADD PHOTOS. Tour page: guide in one row
  that opens, money in the header line. Prices per tour and booking source are on the tour page, not the list.
- 2026-12-23 — Numbers tab simplified (Sean: "always optimize for simplicity through the app"): from about 7 phone screens to under 2. Top = sales vs
  last year, CSR vs REA, To do (tap for names), Coming up. Everything else is one row per topic that opens in place, one at a time. Each number
  lives in one place. "Count by" moved into the Dates sheet; website + email tips live in their own topic; dropped on purpose: jump row, cities,
  devices, sources table, "on site now". Fixed: Google's "(not set)" was shown as a page to fix. Next screen Sean wants simplified: Today.
- 2026-12-23 — Numbers → Emails: "What guests did after the email" (`emailResults.js`, `GET /guide/api/email-results`, managers only, read only
  when opened). Per ride recap: buttons clicked (our own click log, scanners left out), photo page opened, booked again since. A repeat booking
  needs the same email or phone AND the same last name, because agencies use one address for many guests; it counts once, under the last email
  before it. `ref=followupemail` marks a booking that came through the email's button. First look: 25 recaps, 0 clicks, none had a photo.
- 2026-12-23 — Guide app: a tour with several bookings now looks like it (Sean's picks). Day list: one card per tour, a line per booking; tapping a
  line opens the tour at that booking. Tour page: one numbered card per booking, closed = pickup, gear + sleds, notes, waivers + money; tap for
  the rest. Counts are people + sleds (`headcount` in guideApp.js): FareHarbor's customer_count leaves out passengers, who are only an
  "Additional Passenger" answer on the sled. UTVs / 2-up sleds show "3+ people" because their passengers aren't recorded. Rentals still count
  sleds. Waivers "N of M" uses people. Numbers and the morning text still use FareHarbor's rider count. Pickup time is read from the booking note.
- 2026-12-23 — Waivers: booked guests are looked up in MPWR by last name (`/customers?search=…&sort=mostRelevant`, the address MPWR itself
  uses), today + tomorrow every run and the last 14 days on the hour. Needed because the list's next page can't be asked for (all three ways
  were STUCK live) and its order isn't strictly newest first, so returning guests could be missed. The first 25 are still read for friends.
- 2026-12-23 — Polaris lists: turning the page works (waivers, work orders, reservations). MPWR ignored `skip` alone and sent page 1 each time,
  so only the newest 25 rows were read; `allMpwrRows` now tries skip+limit, skip, limit and keeps the one that brings new rows, and logs
  `next_page` (STUCK / `missing` if none does). Reservations read every page too (was the first only).
- 2026-12-22 — Waivers: guests who sign the evening before now match (email / phone up to 14 days before, last name the day before); found
  waivers aren't cut to the booked number (passengers sign too). Sean checked MPWR: its customer list is newest-first and goes from Dec 21
  straight to Dec 11 at Steamboat, so most Dec 16-22 guests have no waiver there; how they signed is an open question for the team.
- 2026-12-22 — Waivers, first live run (`db2_mpwr_waivers.sql` APPLIED): 26 waivers in 14 days, no errors, matching works, but almost none for
  rides Dec 16-22 and groups only match their booker. So the Guide app shows only waivers found, never "none"; the log now says how much of the
  MPWR customer list was read. Extra people on a waiver = `additionalParticipantFullName1-5` (only counted). Reservations read again (MPWR moved
  that page). Same evening: DB1 was down 18:15-19:58 MT until Sean restarted it (both Supabase projects are on Free plans, in separate orgs).
- 2026-12-22 — Rider waivers from Polaris in the Guide app ("1 of 2 signed"). `mpwrWaivers.js` (cron :00 / :30, all three MPWR accounts) reads
  customers active in the last 3 days (14 once a day) into `waivers` (provider `mpwr`; `db2_mpwr_waivers.sql`). Matching: email / phone, then last
  name when that name is one person's booking that day; otherwise listed as "not matched" for managers. No address, birthdate, licence, PDF
  or other people's names are stored. First live work-order run: Kremmling 1, Steamboat 0, Rabbit Ears 5 (MPWR account 3532), all six sleds
  "Dispositioned" in MPWR = retired, hidden. An account whose list says 0 now closes its old open orders.
- 2026-12-22 — Polaris work orders fixed + Rabbit Ears added. Around Dec 2 MPWR renamed the list inside its pages (tableState →
  workOrdersTable, customersTable…); `mpwrTable` accepts any "…Table", also for reservations. All pages of a list are read, and orders are
  only marked closed when the whole list was read. Rabbit Ears (own MPWR account → fleet `rabbit_ears`) is found from the account list on
  the page, or `MPWR_OUTFITTER_RABBIT_EARS`. A Rabbit Ears phone sees both the Rabbit Ears and Steamboat fleets. K42 stays retired (Sean).
- 2026-12-22 — FareHarbor backup sync (`fareharborBackup.js`, cron :00 / :30): compares FareHarbor's bookings by create date (last 3 days;
  30 days once a day at 11:00 UTC) with DB2 and adds missing bookings / fixes missed status changes. csr-webhook's own 15-min sync calls an
  address FareHarbor doesn't have (404) and never worked. FareHarbor's booking lookup has no `payments`, so updates merge into the stored
  payload. MPWR work orders (stale since 2026-12-02): a page without the expected list is now an error naming its fields, not "0 orders".
  Rabbit Ears is a third MPWR account (seen in Sean's screenshots, 5+ open orders) that was never synced; the log lists our accounts' ids.
  Rider waivers are in MPWR too (Customers → person → Waivers), also for FareHarbor guests, and not always the person who booked: match by
  email / phone, then last name + ride day. `mpwrWaivers.js` only logs that page's field names for now.
- 2026-12-22 — Numbers: season + 28 days are prepared about every 4 h (6 am – 10 pm; a cold open took 6–9 s). A view older than 35 min
  but under 8 h shows at once with its real time and refreshes behind (`refreshing`); the phone picks up the new copy. "Updated" now shows
  when the numbers were read, not when the phone loaded them. A failed refresh keeps the last good numbers on screen.
- 2026-12-22 — Numbers reads the CRM database far less (Supabase emailed a Disk IO warning; DB2 is on the Free plan's smallest server).
  Warm-up every 30 min (was 8) for 7 days + yesterday only (season / 28 days load on first open); results kept 35 min; last year's rows
  kept 24 h. Measured before: Numbers' booking reads were ~450 s of database time a day vs ~65 s for everything else. Postgres' own
  disk reads were tiny (109 MB database, all in memory), so the disk use itself was not directly traced; needs the Supabase chart.
- 2026-12-21 — Rabbit Ears website in Numbers + morning text. Sean added a GA4 property "Rabbit Ears Adventures" (G-H0YTZMPFM2) on the
  same Google account, put the tag on the Wix site (Marketing Integrations) and in REA FareHarbor (Settings → Analytics). `buildInsights`
  finds it by name (`pickReaProperty`, cached 6 h) and returns `ga_rea`; a failed REA read never blocks the rest. Numbers shows a REA
  website card next to CSR (orange), with a "tracking started Dec 21" note while there's no last year; the morning Website line adds
  "· REA n". Before this the REA site had no Google tag at all (only Wix stats + FareHarbor ref= buttons).
  On "Both" the Website section is one side-by-side card (visits / booked online / on site now per site) with each site's details
  folded; Act on names the site and shows at most 2 website tips; search rank reads "#10 average Google rank".
- 2026-12-19 — CLAUDE.md slimmed to rules + hidden facts (this file is the old one); `.claude/settings.json` deny rules for `.env`
  reads and commands that throw away work, force-push or push to `main`; `REVIEW.md` for Claude code reviews.
- 2026-12-19 — Morning text rewritten as one summary for owner / GM / ops / reservations / marketing on company-wide phones
  (Sean: "very repetitive… one summary, clear and actionable"): `buildMorningSummary` = TODAY (load, where, first start; ops also gets
  each booking) · TO DO (actions only, max 4; no revenue facts; no waiver tasks while `waiver_signed` is false for every row) ·
  BUSINESS (booked last 7 days vs prior + yesterday, next 7 days + busiest day + main location, discounts / top web button / lead time,
  website visits once Google is connected, recap clicks) · snow · 4-item reply menu. Replaces the cards + BOOKED + INSIGHTS sections
  for those phones (other roles keep the cards). Parts are now sent 4 s apart (1.1 s let them arrive out of order).
- 2026-12-19 — Guide app **Numbers** tab (`numbersReport.js`, GET /guide/api/numbers, managers only) replaces the New tab, the Insights tab and
  Season → Report, which overlapped (Sean: "one source"). One date picker (Yesterday · 7 days · 28 days · Season so far · Custom), always
  compared with the same time last year (rolling ranges 364 days back = same weekdays; season/custom = same dates), counted by day booked
  or (switch) ride date. Sections: Act on (money owed in the next 14 days, tours with no guide in the next 7, weak landing page, page-2
  Google search, recap photos) · Sales · Where bookings come from (source, website buttons, partners, discount codes) · On the books (next
  7 days, rest of season, owed) · Website & Google (GA4 + Search Console for the same window) · Emails · Guides (ride date) · Every booking.
  Our own CSR/REA FareHarbor "affiliate" shows as "Booked by staff". The Season tab is the day-by-day calendar with a link to Season numbers.
- 2026-12-19 — Numbers: **company switch** Both · CSR · Rabbit Ears (FareHarbor `company` = rabbitearsadventures → REA; everything else incl.
  Polaris rentals = CSR). "Both" adds a By company card (each company + its change vs last year + the grand total); every booking carries a
  CSR/REA tag (blue/orange). Google search shows both sites (coloradosledrentals.com + rabbitearsadventures.com from Search Console);
  Google Analytics only covers coloradosledrentals.com (no REA property on the account). Morning text: booked line splits CSR/REA, and
  managers' app link opens Numbers (`📊 Numbers + today's rides: …&tab=numbers`).
- 2026-12-19 — Numbers, from Sean's FareHarbor reports (Overview / Customers / Daily Bookings): **Money in** = payments by the day they were
  paid (+ refunds, net, card/cash) from `payments` in the FH payload — CSR last 7 days $25,203.36, the same as FareHarbor's "Gross transaction
  collected"; **new vs returning customers** (a customer with a booking made before the period); sources renamed to FareHarbor's
  online / offline split ("Online (website)" = a website reference, "Staff (phone / in person)" = none / our own affiliate / Polaris walk-in);
  **This year** range; ride-date **day-by-item table** (subtotal / tax / total, like Daily Bookings); **CSV download** of the bookings.
  Reads only the payload keys the numbers use (`slimRow`) in 400-row pages with retries; long ranges cached 30 min (a year takes ~25 s cold).
- 2026-12-19 — Numbers UX (Sean: "improve the top filtering, best in class"): the three rows of chips became one row of three filter
  buttons (Dates · Company · Count by), each opening a bottom sheet with plain-language choices (custom dates live in the Dates sheet);
  a 2×2 headline card (Booked, Bookings, Money in, Still owed, each ▲▼ vs last year) sits above Act on; a scrollable "jump to" row
  (Act on · Sales · Sources · On the books · Website · Emails · Bookings); tappable Act-on rows show a ›; "turn on FareHarbor's GA
  setting" only shows when a busy period (300+ visits) has no purchase events at all (it was firing on quiet days).
- 2026-12-19 — Numbers speed (Sean: "improve performance and response times"; cold opens took 3–9 s): three server caches — date-independent
  data (next 14 days, next 7 days' tours, rest of season, Google connection) 5 min; one entry per date range + count-by holding BOTH
  companies (bookings, last year, payments, Google, returning customers) 10 min / 30 min for long ranges, so switching Both / CSR / REA
  needs no read; finished answers per view. All reads in a step run at once (REA Search Console no longer waits for the rest).
  `warmNumbers` refills 7 days / yesterday / season / 28 days every 8 min, 6 am – 10 pm MT (web process, not in TEST_MODE). The phone keeps
  the last answer for its 6 most recent views and opens them instantly with "Updating…" while it refreshes. Local: cold 2 s, other
  ranges ~1 s, company switch < 0.1 s.
