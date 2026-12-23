// ─────────────────────────────────────────────────────────────────────────────
// CRON WORKER — standalone entry point for Railway cron service
//
// This file is the start command for a separate Railway cron service.
// It runs processScheduledMessages, logs the result, and exits.
// The main highmark-bot web server is NOT started.
//
// Railway cron service setup:
//   Start command: node cron-worker.js
//   Schedule:      */5 * * * *   (every 5 minutes)
//   Env vars:      same as main service (share variable group or copy)
// ─────────────────────────────────────────────────────────────────────────────
import "dotenv/config";
import twilio from "twilio";
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { processScheduledMessages } from "./scheduler.js";
import { dispatchOperatorDigests } from "./operatorBriefing.js";
import { evaluateEventCampaigns } from "./campaignTriggers.js";
import { runMpwrSync } from "./mpwrSync.js";
import { runWorkOrderSync } from "./mpwrWorkOrders.js";
import { runScheduledKnowledgeJobs } from "./knowledgeBase.js";
import { pollNewBookings, isFareHarborPollDue } from "./bookingConfirmations.js";
import { runWaiverSync } from "./mpwrWaivers.js";
import { runFareHarborBackup, backupDays } from "./fareharborBackup.js";
import { normalizeFareHarborBookings, buildNewActivityAlert } from "./fareharborNormalizer.js";
import { mirrorFareHarborContacts } from "./fareharborContacts.js";
import { drainEmailQueue, defaultQueueDeps } from "./emailSender.js";
import { runDueRideRecaps } from "./rideRecap.js";
import { loadDbClients } from "./clients.js";

const required = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_PHONE_NUMBER",
  "SUPABASE_URL",
  "SUPABASE_KEY",
];

for (const key of required) {
  if (!process.env[key]) {
    console.error(`[CRON-WORKER] Missing required env var: ${key}`);
    process.exit(1);
  }
}

const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
const supabase     = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
const crmSupabase  = process.env.CRM_SUPABASE_URL
  ? createClient(process.env.CRM_SUPABASE_URL, process.env.CRM_SUPABASE_KEY)
  : null;
const anthropic    = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

console.log(`[CRON-WORKER] Starting at ${new Date().toISOString()}`);

// ─── MPWR sync window — run at :00 and :30 of each hour ─────────────────────
function isMpwrSyncWindow() {
  const min = new Date().getUTCMinutes();
  return min < 5 || (min >= 30 && min < 35);
}

// Per-phone operator digests are dispatched via dispatchOperatorDigests
// on every cron tick. Each operator_phones row owns its own digest_times +
// timezone, so the dispatcher decides who is due. No global "briefing window"
// is needed any more.
async function sendOperatorBriefings() {
  console.log("[CRON-WORKER] Dispatching per-phone operator digests...");
  const result = await dispatchOperatorDigests(supabase, twilioClient, crmSupabase);
  console.log(`[CRON-WORKER] Digests — sent=${result.sent} skipped=${result.skipped} errors=${result.errors}`);
}

try {
  // Hydrate DB-backed clients into the registry so KB jobs cover them too
  // (the web process does this at startup; the worker must do it per invocation).
  try {
    const { data } = await supabase.from("clients").select("*").eq("active", true);
    loadDbClients(data ?? []);
  } catch (err) {
    console.warn(`[CRON-WORKER] DB client load failed (using static config): ${err.message}`);
  }

  // Always process scheduled messages
  const result = await processScheduledMessages(supabase, twilioClient, crmSupabase);
  console.log(`[CRON-WORKER] Done — processed=${result.processed} sent=${result.sent} cancelled=${result.cancelled} failed=${result.failed}`);

  // Smart event campaigns — evaluate on every cron tick
  await evaluateEventCampaigns(supabase, crmSupabase);

  // MPWR booking sync — runs at :00 and :30 of each hour
  // Passes db1 + twilioClient so per-booking confirmation texts can fire
  // (gated by messaging_config.enable_confirmation_texts for csr_rea).
  // Isolated in its own try/catch: an MPWR-side failure (e.g. an expired
  // MPWR_TOKEN — a recurring ~24h expiry, see mpwrSync.js getToken()) must
  // degrade only the MPWR sync, not crash the whole worker and block the
  // unrelated duties below (operator digests, KB refresh, FareHarbor poll)
  // for the rest of this tick.
  if (crmSupabase && isMpwrSyncWindow()) {
    try {
      await runMpwrSync(crmSupabase, { db1: supabase, twilioClient });
      // MPWR fleet work-order sync — same :00/:30 window (open WOs change slowly).
      const wo = await runWorkOrderSync(crmSupabase);
      // Signed rider waivers, for every MPWR account the work-order sync just read (it finds Rabbit Ears).
      await runWaiverSync(crmSupabase, (wo ?? []).map((r) => r.outfitterId)).catch((e) => console.warn(`[mpwrWaivers] ${e.message}`));
    } catch (err) {
      console.error(`[CRON-WORKER] MPWR sync window failed (non-fatal): ${err.message}`);
    }
  }

  // FareHarbor backup sync (:00 / :30): adds bookings the webhook missed and fixes a missed cancellation. Runs before the
  // normalizer so a repaired booking is linked in the same tick. Own try/catch; sends nothing.
  if (crmSupabase && process.env.FAREHARBOR_ENABLED === "true" && isFareHarborPollDue()) {
    try {
      const b = await runFareHarborBackup(crmSupabase, { days: backupDays() });
      console.log(`[CRON-WORKER] FH backup: checked=${b.listed} missing=${b.missing.length} changed=${b.changed.length} repaired=${b.repaired}` +
        `${b.missing.length || b.changed.length ? ` ${[...b.missing, ...b.changed].slice(0, 10).join(" ")}` : ""}${b.errors.length ? ` errors: ${b.errors.slice(0, 3).join("; ")}` : ""}`);
    } catch (err) {
      console.error(`[CRON-WORKER] FH backup failed (non-fatal): ${err.message}`);
    }
  }

  // FareHarbor → DB2 normalizer. The external webhook writer inserts FH bookings
  // with customer_id / activity_id NULL, and daily_manifest INNER JOINs both, so
  // those bookings are invisible until linked. "recent" (rows updated in the last
  // 7 days) runs every tick — cheap, and re-heals a row the writer re-upserts;
  // "full" sweeps everything since 2025 once a day (10:00 UTC tick). Own try/catch:
  // a DB2 hiccup here must never take down the rest of the worker.
  if (crmSupabase) {
    try {
      const fullSweep = new Date().getUTCHours() === 10 && new Date().getUTCMinutes() < 5;
      const r = await normalizeFareHarborBookings(crmSupabase, { mode: fullSweep ? "full" : "recent" });
      // A brand-new FareHarbor item name was auto-added to `activities` (so its
      // bookings stay visible) — text the owner once so the guessed category/location
      // can be reviewed. Created rows exist after this tick, so it can't repeat.
      const alert = buildNewActivityAlert(r.activitiesCreated);
      if (alert) {
        console.log(`[CRON-WORKER] ${alert}`);
        if (process.env.TEST_MODE !== "true") {
          try {
            await twilioClient.messages.create({
              body: alert.slice(0, 480),
              from: process.env.TWILIO_PHONE_NUMBER || "+18668906657",
              to: "+17202892483", // Highmark owner (same as selfSignup TEAM_NOTIFY_PHONE)
            });
          } catch (e) { console.error(`[CRON-WORKER] new-activity alert SMS failed: ${e.message}`); }
        }
      }
      if (r.updated || r.unresolved.length) {
        console.log(`[CRON-WORKER] FH normalize (${r.mode}): ${r.updated} updated ` +
          `(${r.customersLinked} customer links, ${r.customersCreated} new customers, ${r.activitiesLinked} activities), ` +
          `${r.unresolved.length} unresolved${r.unresolved.length ? " e.g. " + JSON.stringify(r.unresolved.slice(0, 3)) : ""}`);
      }
    } catch (err) {
      console.error(`[CRON-WORKER] FH normalize failed (non-fatal): ${err.message}`);
    }
    // FareHarbor guests → CRM contacts. Consent comes ONLY from FareHarbor's own
    // per-guest flags (new contacts opted in only if the guest ticked SMS/email
    // updates; existing contacts' consent is never touched; opt-outs honored; fails
    // closed if DB1 opt_outs is unreadable). See fareharborContacts.js.
    try {
      const fullSweep = new Date().getUTCHours() === 10 && new Date().getUTCMinutes() < 5;
      const c = await mirrorFareHarborContacts(crmSupabase, supabase, { mode: fullSweep ? "full" : "recent" });
      if (c.newContacts || c.existingUpdated) {
        console.log(`[CRON-WORKER] FH contacts (${c.mode}): ${c.newContacts} new ` +
          `(${c.newSmsOptedIn} SMS opted-in, ${c.newEmailConsent} email-consent), ${c.existingUpdated} existing filled` +
          `${c.optOutListKnown === false ? " — OPT-OUT LIST UNREADABLE, all new contacts created opted-out" : ""}`);
      }
    } catch (err) {
      console.error(`[CRON-WORKER] FH contacts mirror failed (non-fatal): ${err.message}`);
    }
  }

  // Ride Recap — once a day per client at recap_settings.send_hour (local time), queue a branded recap for every guest whose
  // tour/rental finished today (transport='gmail': the Apps Script drainQueue sends them). dry_run (default) sends all of them
  // to recap_settings.test_to. No recap_settings table yet = no-op. Own try/catch.
  if (crmSupabase) {
    try {
      const rr = await runDueRideRecaps(crmSupabase, { now: new Date() });
      for (const r of rr.ran) console.log(`[CRON-WORKER] ride recap ${r.clientId}: ` + (r.error ? `FAILED ${r.error}` : `${r.queued} queued${r.dry_run ? " (dry run)" : ""}, ${r.review} to review, ${r.rewards} rewards`));
    } catch (err) {
      console.error(`[CRON-WORKER] ride recap failed (non-fatal): ${err.message}`);
    }
  }

  // Email send queue — finishes any campaign/booking email queued by the outbound API (the API
  // kicks it immediately; this catches restarts, retries and stuck rows). Own try/catch.
  if (crmSupabase) {
    try {
      const q = await drainEmailQueue(crmSupabase, supabase, defaultQueueDeps(), { maxRuns: 20 });
      if (q.claimed) console.log(`[CRON-WORKER] email queue: ${q.sent} sent, ${q.skipped} skipped, ${q.failed} failed, ${q.requeued} retrying${q.blocked ? ` (blocked: ${q.blocked})` : ""}`);
    } catch (err) {
      console.error(`[CRON-WORKER] email queue failed (non-fatal): ${err.message}`);
    }
  }

  // Operator digests — every cron tick, per-phone digest_times decides who's due
  await sendOperatorBriefings();

  // Knowledge-base refresh jobs (P0-3) — moved out of the web process so they
  // fire exactly once per schedule here, not N× across web instances.
  const ranKb = await runScheduledKnowledgeJobs(supabase, anthropic);
  if (ranKb.length) console.log(`[CRON-WORKER] KB jobs ran: ${ranKb.join(", ")}`);

  // FareHarbor fallback poll (P0-3) — :00 and :30 windows, Tier 2 only.
  if (process.env.FAREHARBOR_ENABLED === "true" && isFareHarborPollDue()) {
    await pollNewBookings(twilioClient, supabase, crmSupabase);
    console.log("[CRON-WORKER] FareHarbor poll complete.");
  }

  // P0-4 retention: prune inbound-idempotency keys older than 3 days (only needs
  // to outlive Twilio's retry window). Runs hourly (top-of-hour tick).
  if (new Date().getUTCMinutes() < 5) {
    const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const { error } = await supabase.from("processed_messages").delete().lt("processed_at", cutoff);
    if (error) console.warn(`[CRON-WORKER] processed_messages prune failed: ${error.message}`);
  }

  process.exit(0);
} catch (err) {
  console.error("[CRON-WORKER] Fatal error:", err.message);
  process.exit(1);
}
