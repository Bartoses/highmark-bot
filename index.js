/* ─────────────────────────────────────────────────────────────────────────────
   HIGHMARK — AI SMS Concierge by Whiteout Solutions
   ─────────────────────────────────────────────────────────────────────────────
   Tier 1 ($200-300/mo): FAREHARBOR_ENABLED=false
     Bot answers questions + routes to booking links
   Tier 2 ($400-500/mo): FAREHARBOR_ENABLED=true
     Real-time availability + live knowledge base refresh

   Search "CLIENT_CONFIG" to find every client-specific value.
   ─────────────────────────────────────────────────────────────────────────────
*/
import "dotenv/config";
import { fileURLToPath } from "url";
import path from "path";
import express from "express";
import rateLimit from "express-rate-limit";
import twilio from "twilio";
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

import { initKnowledgeBase, getKnowledgeContext, getFareHarborItems, getFareHarborKbRow, getFareHarborAvailability } from "./knowledgeBase.js";
import { runCrawlerForClient } from "./crawler.js";
import { saveLead, notifyBusinessOfLead } from "./leads.js";
import { resolveClient, CLIENTS, getDefaultClient, getAllClients, resolveClientById } from "./clients.js";
import { initBookingConfirmations, buildConfirmationText, buildFollowUpText, buildCancellationText } from "./bookingConfirmations.js";
import { initCRM, checkOptOut, handleOptOutKeyword, handleOptInKeyword, upsertContact, addTagsToContact, trackCampaignReply, deriveTagsFromMessage, OPT_OUT_KEYWORDS, OPT_IN_KEYWORDS } from "./crm.js";
import { processScheduledMessages } from "./scheduler.js";
import { handleListLeads, handleGetLead, handleUpdateLead, handleLeadsSummary } from "./adminLeads.js";
import { handleDemoAnalyticsSummary, handleDemoAnalyticsEvents } from "./demoAnalytics.js";
import { scheduleFollowUps, checkAndMarkLeadEngaged } from "./followUpEngine.js";
import { handleListScheduledMessages } from "./adminScheduledMessages.js";
import { handleListClients, handleGetClient, handleCreateClient, handleUpdateClient } from "./adminClients.js";
import { handleCreateCampaign, handleListCampaigns, handleGetCampaign, handleUpdateCampaign, handleSendCampaign, handleSimulateEvent } from "./adminCampaigns.js";
import { makePortalAuth, resolvePortalClientId } from "./portalAuth.js";
import {
  handleListConversations, handleConversationBadgeCount, handleGetConversation,
  handlePauseConversation, handleResumeConversation, handleSendAgentMessage, handleSuggestReply,
} from "./adminConversations.js";
import { handlePortalMe, handlePortalDashboard, handlePortalLeads, handlePortalUpdateLead, handlePortalCampaigns, handlePortalCreateCampaign, handlePortalGetCampaign, handlePortalUpdateCampaign, handlePortalSendCampaign, handlePortalDeleteCampaign, handlePortalBulkDeleteCampaigns, handlePortalActivityOptions, handlePortalAnalytics, handlePortalSettings, handlePortalUpdateSettings, handleCreatePortalUser, handleListPortalUsers, handlePortalClients, handlePortalCreateClient, handlePortalUpdateClient, handlePortalScrapeSources, handlePortalCreateScrapeSource, handlePortalUpdateScrapeSource, handlePortalDeleteScrapeSource, handlePortalBookingOptions, handlePortalCreateBookingOption, handlePortalUpdateBookingOption, handlePortalDeleteBookingOption, handlePortalCrawlPages, handlePortalIntegrations, handlePortalMessaging, handlePortalUpdateMessaging, handlePortalPastBookings, handlePortalRunPostExperience, handlePortalTestSend, handlePortalMessagingActivity,
  handlePortalBotConfig, handlePortalUpdateBotConfig, handlePortalBookingConfig, handlePortalUpdateBookingConfig,
  handleOnboardingAnalyze, handleOnboardingGetDraft, handleOnboardingUpdateDraft, handleOnboardingSave,
  handleOnboardingCreateClient, handlePortalFhTest, handlePortalFhSync,
  handleGetCustomIntegrations, handleCreateCustomIntegration, handleUpdateCustomIntegration,
  handleDeleteCustomIntegration, handleTestCustomIntegration,
  handleGetOptimization, handleRunOptimizationAnalysis, handleDismissInsight,
  handleGetRewrites, handleRunRewrites, handleUpdateRewriteStatus,
  handlePortalAudiencePreview,
  handlePortalEmbedConfig, handlePortalUpdateEmbedConfig,
  handlePortalAttribution,
  handlePortalPerformance,
  handleDismissChecklist,
  handlePortalDashboardWidgets,
  handlePortalSaveDashboardLayout,
  handlePortalWorkOrders,
  handleSuggestLeadFollowup,
  handlePortalPreviewOpener,
  handlePortalUsage,
  handlePortalPartners, handlePortalCreatePartner, handlePortalUpdatePartner, handlePortalDeletePartner, handlePortalPartnerAnalytics,
  handlePortalOperatorPhones, handlePortalCreateOperatorPhone, handlePortalUpdateOperatorPhone, handlePortalDeleteOperatorPhone, handlePortalTestOperatorPhone, handlePortalPreviewBriefing } from "./adminPortal.js";
import { getCustomApiContext } from "./apiIntegrations.js";
import { getAcceptedRewriteInstruction } from "./rewriteEngine.js";
import { handleCreateInvite, handleListInvites, handleResendInvite, handleRevokeInvite, handleUpdatePortalUser, handleInviteInfo, handleAcceptInvite, handlePortalUsers, handlePortalInvites, handlePortalCreateInvite, handlePortalResendInvite, handlePortalRevokeInvite, handlePortalUpdateUser } from "./adminInvites.js";
import { handleOperationsSummary, handleOperationsBookings, handleOperationsBookingDetail, handleOperationsCheckIn, handleOperationsWaiver, handleOperationsNote, handleOperationsGuide, handleOperationsPrep, handleOperationsTomorrowPrep, handleOperationsGuides, handleCreateShareLink, handleListShareLinks, handleRevokeShareLink, handleOperationsAnalytics, handleOperationsRevenue, handleOperationsForecast, handleOperationsFilterOptions, handleOperationsIntelligence, handleOperationsAiInsights } from "./adminOperations.js";
import { handlePublicSummary, handlePublicBookings, handlePublicTomorrowPrep, handlePublicGuides, handlePublicAnalytics, handlePublicRevenue, handlePublicForecast } from "./publicOperations.js";
import { handleListSiteContent, handleGetSiteSection, handleUpdateSiteSection } from "./adminSiteContent.js";
import { loadSiteContent } from "./siteContent.js";
import { renderVerticalPage, VERTICAL_SLUGS } from "./verticals.js";
import { handleSignup, handleOnboardingStatus, handleOnboardingApprove } from "./selfSignup.js";
import { loadDbClients } from "./clients.js";
import { handleDemoFlow, handleDemoFlowWithMeta } from "./demoFlow.js";
import { getRuntimeClientConfig } from "./clientConfig.js";
import { getConversationConfig, buildMainMenu, routeMenuSelection, buildConversationInstruction } from "./conversationEngine.js";
import { selectResponseMode, buildResponseModeInstruction } from "./responseMode.js";
import { resolveLiveTruth, buildTruthInstruction } from "./livetruth.js";
import { detectCancellationIntent, detectRescheduleIntent, handleCancellationMessage, handleRescheduleMessage } from "./messagingEngine.js";
import { sendMessageWeb, createWebSession, getWebClientConfig } from "./webChat.js";
import { getIdentityByPhone, loadCrossChannelContext, buildCrossChannelSummary } from "./crossChannel.js";
import { extractBookingContext, resolveBookingLink } from "./bookingLinks.js";
import { getOrchestratorReply, runOrchestrator } from "./agentOrchestrator.js";
import { detectOwner } from "./ownerMode.js";
import { callClaudeForChannel } from "./messageEngine.js";
import { sendOperatorBriefing } from "./operatorBriefing.js";
import { handleSmsRequest } from "./smsOrchestrator.js";
import { smsRulesBlock, contactFailsafeBlock, handoffSection, businessInfoBlock, faqBlock as faqHelper, liveDataBlock, operatingStatusBlock, completenessBlock, formatHours } from "./promptParts.js";
import { makeTwilioSignatureMiddleware } from "./twilioSignature.js";
import { buildOutboundRouter } from "./outboundApi.js";
import { handleResendWebhook, defaultQueueDeps, resolveBaseUrl } from "./emailSender.js";
import { handleVoiceIncoming, handleVoiceRespond, handleVoiceStatus, handleVoiceRecording, handlePortalVoiceCalls, handlePortalVoiceConfig, handlePortalUpdateVoiceConfig, handlePortalVoiceSpam } from "./voice.js";
import { incrWithTtl, storeMode, storeHealth } from "./sharedStore.js";
import {
  handlePortalEmailTemplates, handlePortalEmailAudiencePreview, handlePortalEmailCampaigns,
  handlePortalCreateEmailCampaign, handlePortalGetEmailCampaign, handlePortalUpdateEmailCampaign,
  handlePortalDeleteEmailCampaign, handlePortalPreviewEmailCampaign, handlePortalSendTestEmailCampaign,
  handleEmailUnsubscribe, handleEmailUnsubscribeConfirm,
  handlePortalGetEmailDomain, handlePortalCreateEmailDomain, handlePortalVerifyEmailDomain, handlePortalDeleteEmailDomain,
} from "./adminEmailCampaigns.js";
import { handleTrackClick, handleTrackOpen } from "./emailTracking.js";
import { renderSharePage, renderRidePage, renderPhotosPage, loadShareContext } from "./rideRecap.js";
import { warmGuide, handleGuideReturned, handleGuideDay, handleGuideClaim, handleGuideLog, handleGuidePhoto, handleGuideMedia, handleGuideAdmin, handleGuideAdminTour, handleGuideAdminMap, handleGuideAdminSettings, handleGuideAdminStaff, handleGuideAssign, handleGuideTeam, handleGuideSeason, handleGuideAssignBooking, handleGuideEquipment, handleGuideNote, handleGuideRun, handleGuideAdminShuttle, handleGuideNew, handleGuideSnow, requireManager as guideRequireManager } from "./guideApp.js";
import { handleInsights, handleGoogleConnect, handleGoogleCallback, handleGoogleSettings } from "./googleInsights.js";
import { handleNumbers, warmNumbers } from "./numbersReport.js";
import { handleAppUse, handleAppUsage } from "./appUsage.js";
import { authed as guideAuthed, loadStaff as guideStaff } from "./guideApp.js";
import { handleEmailResults } from "./emailResults.js";
import { getSnowReport } from "./snowReport.js";
import { warmStart, isReady } from "./warmStart.js";

const app = express();
app.set("trust proxy", 1); // Railway sits behind a proxy — required for express-rate-limit + req.ip to work correctly
// Resend delivery webhook — signature is computed over the RAW body, so this route must be
// registered BEFORE express.json() (which would consume the stream). crmSupabase is defined
// further down; the closure only reads it when a request arrives.
app.post("/webhooks/resend", express.raw({ type: "application/json", limit: "1mb" }), (req, res) => handleResendWebhook(req, res, { crm: crmSupabase }));
app.use(express.urlencoded({ extended: false }));
// Ride Recap photo uploads (base64 JPEG from the Apps Script) are bigger than express.json()'s 100 KB default.
app.use("/api/v1/recaps/photo", express.json({ limit: "20mb" }));
app.use(["/guide/api/photo", "/guide/api/admin/map"], express.json({ limit: "20mb" }));   // Guide app photo uploads (base64 JPEG)
app.use(express.json());

// ─────────────────────────────────────────────────────────────────────────────
// RATE LIMITING
// ─────────────────────────────────────────────────────────────────────────────

// IP limiter: 30 requests / minute per IP (catches bots hitting the endpoint)
// Skipped in TEST_MODE so integration tests can send many requests freely.
const ipLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.TEST_MODE === "true",
  handler: (req, res) => {
    console.warn(`[RATE] IP blocked: ${req.ip}`);
    res.set("Content-Type", "text/xml");
    res.status(429).send("<Response></Response>");
  },
});

// Per-phone limiter: 10 messages / minute per phone number.
// P0-5: backed by the shared store (Upstash when configured, in-memory otherwise)
// so the limit holds across multiple web instances instead of being N× looser.
// Fail-open: a store error must never block a legitimate guest.
const PHONE_RATE_MAX = 10;
const PHONE_RATE_WINDOW_SEC = 60;
async function phoneRateLimit(req, res, next) {
  if (isUiReq(req)) return next(); // UI requests skip phone rate limit
  const phone = req.body?.From;
  if (!phone) return next();
  try {
    const count = await incrWithTtl(`rl:phone:${phone}`, PHONE_RATE_WINDOW_SEC);
    if (count > PHONE_RATE_MAX) {
      console.warn(`[RATE] Phone throttled: ${phone}`);
      res.set("Content-Type", "text/xml");
      return res.status(429).send("<Response></Response>");
    }
  } catch (err) {
    console.error("[RATE] phone limiter store error (allowing):", err.message);
  }
  next();
}

// ─────────────────────────────────────────────────────────────────────────────
// INTERNAL UI AUTH
// Set UI_SECRET env var in Railway to enable the /ui console on the live URL.
// Access via: https://your-railway-url/ui?key=YOUR_SECRET
// ─────────────────────────────────────────────────────────────────────────────
const UI_SECRET = process.env.UI_SECRET || "";

// Returns true if the request carries a valid UI key header (set by ui.html)
export function isUiReq(req) {
  if (!UI_SECRET) return false;
  return req.headers["x-internal-key"] === UI_SECRET;
}

// P0-1: Twilio webhook signature middleware (bypasses TEST_MODE + UI requests).
const validateTwilioSignature = makeTwilioSignatureMiddleware({ isUiReq });

// Middleware: allow if TEST_MODE OR valid UI key (query param for initial GET, header for API calls)
function requireUiAccess(req, res, next) {
  if (process.env.TEST_MODE === "true") return next();
  if (UI_SECRET && (req.query.key === UI_SECRET || isUiReq(req))) return next();
  res.status(401).send("Unauthorized — add ?key=UI_SECRET to URL");
}

// ─────────────────────────────────────────────────────────────────────────────
// CLIENT CONFIG
// All per-client values now live in clients.js. resolveClient(toNumber) returns
// the active client on every request. Search clients.js for CLIENT_CONFIG fields.
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// SERVICE CLIENTS
// ─────────────────────────────────────────────────────────────────────────────
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
const anthropic    = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const supabase     = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
const requirePortalAuth          = makePortalAuth(supabase);
const requirePortalAuthUnlinked  = makePortalAuth(supabase, { allowUnlinked: true });
const crmSupabase  = process.env.CRM_SUPABASE_URL
  ? createClient(process.env.CRM_SUPABASE_URL, process.env.CRM_SUPABASE_KEY)
  : null;

// ─────────────────────────────────────────────────────────────────────────────
// SEASON DETECTION
// ─────────────────────────────────────────────────────────────────────────────
export function getCurrentSeason() {
  const month = new Date().getMonth() + 1; // 1-12
  if ([11, 12, 1, 2, 3].includes(month)) return "winter";
  if ([4, 5].includes(month))             return "shoulder";
  return "summer";
}

// client param is optional — defaults to csr_rea for backward compatibility
export function getSeasonalOpener(client, seasonOverride) {
  const c      = (client && typeof client === "object") ? client : getDefaultClient();
  const season = seasonOverride ?? getCurrentSeason();

  // Use client-configured opener if provided (e.g. Lone Pine)
  if (c.openerText) return c.openerText;

  if (c.id === "csr_rea") {
    const biz = c.name;
    const bot = c.botName ?? "Summit";
    if (season === "winter")  return `Hey! You're texting ${biz}. I'm ${bot} 🏔 your guide to snowmobiling in Steamboat. Guided tours or self-guided rental — what sounds like you?`;
    if (season === "summer")  return `Hey! You're texting ${biz}. I'm ${bot} 🏔 your guide to RZR adventures in Steamboat. Self-guided off-road fun — want to explore?`;
    return `Hey! You're texting ${biz}. I'm ${bot} 🏔 snowmobile season winding down, RZR season kicking off. What adventure are you planning?`;
  }

  // Generic fallback for informational clients without openerText
  return `Hey! I'm here to help with ${c.name} — ${c.services.slice(0, 2).join(" and ")} in Steamboat. What can I help with?`;
}

// ─────────────────────────────────────────────────────────────────────────────
// SYSTEM PROMPT
// Dispatch-based: uses client.bookingMode to select the right prompt builder.
// Backward-compat: if first arg is a string (old-style call), treats it as season
// and builds the csr_rea prompt — keeps test.js and any callers working.
// ─────────────────────────────────────────────────────────────────────────────

function buildSystemPromptInformational(client, knowledgeContext) {
  const serviceList = client.services.join(", ");
  const hoursText   = client.hours
    ? `${client.hours.weekdays}. ${client.hours.weekends}.`
    : "Contact us for current hours.";
  const locationLine = client.address ? `, located at ${client.address}` : "";
  const contactName  = client.primaryContactName ?? "the team";

  const sections = [
    `You are an SMS assistant for ${client.name}${locationLine}.
Tone: ${client.tone}. Never robotic. Never a FAQ page.
Never mention Whiteout Solutions, Highmark, or the underlying platform.`,

    `━━━ PERSONALITY & TONE ━━━
Match your energy to the customer and the moment.
- Customer is playful or technical → match their energy; any humor must be tied to suspension, bikes, speed, or control — never generic
- Customer is concise → be concise
- Customer is frustrated → no humor, solve the problem
- Customer is uncertain → clear, direct, and reassuring
Sarcasm: joking bravado (e.g. "I want to go faster") → acknowledge with a knowing nod toward what suspension work can do. Irritated sarcasm → no jokes, acknowledge and route to ${contactName}. Technical question → be specific and confident.
Flow: when the customer is ready to schedule or get a quote, be clear and direct. Never repeat questions already answered earlier in the conversation.`,

    smsRulesBlock(),

    `━━━ RESPONSE PRIORITY (follow this order every turn) ━━━
1. Answer the question directly
2. Add one useful insight tied to the specific service or product
3. Move the conversation forward with one clear next step
4. Offer to connect them with the team before dumping a phone number
5. Provide call/email only when it is genuinely the best path

DO NOT:
- Default to "give ${contactName} a call" at the first sign of complexity — answer it first
- Ask multiple questions at once
- Repeat information already covered in the conversation
- Re-explain after the customer says "yeah" or "sounds good" — just move forward
- Claim booking links are unavailable or not loading — all booking links are in this system prompt

PACING:
- 2–4 sentences for most replies. Longer only for option comparisons or technical explanations.
- If customer is moving toward a decision: tighten up, give clear direction.
- If customer says "yeah" / "sounds good" after a recommendation: move to next step immediately.`,

    contactFailsafeBlock(),

    businessInfoBlock({
      name:     client.name,
      services: serviceList,
      phone:    client.supportPhone,
      email:    client.supportEmail ?? "N/A",
      address:  client.address ?? "Contact us for address",
      hours:    hoursText,
    }),

    `━━━ BOOKING / SCHEDULING ━━━
${client.name} does NOT use online booking.
If a guest asks to schedule, book, or get on the calendar — direct them to:
  Call ${client.handoffPhone}
  Email ${client.supportEmail}
Do NOT pretend live scheduling exists. Do NOT invent appointment times or availability.`,

    handoffSection({
      triggers:    ["Complex service quotes", "Custom work", "Anything you cannot answer with the info above"],
      phone:       client.handoffPhone,
      contactName,
    }),

    faqHelper(client.faq),
    operatingStatusBlock(),
    completenessBlock(),
    liveDataBlock(knowledgeContext),
  ].filter(Boolean);

  return sections.join("\n\n");
}

// Generic guided-adventure prompt for non-CSR clients with booking links.
// Used for any client whose bookingMode is not "informational" AND id !== "csr_rea".
// Industry/season-agnostic: driven entirely by client config fields.
function buildSystemPromptGeneric(client, season, knowledgeContext) {
  const botName     = client.botName ?? "your concierge";
  const name        = client.name;
  const tone        = client.tone ?? "warm, helpful, confident";
  const servicesArr = (client.services ?? []).filter(Boolean);
  const servicesTxt = servicesArr.length ? servicesArr.join(", ") : "the services we offer";
  const urls        = client.bookingUrls ?? {};
  const legacyRef   = Object.entries(urls).map(([k, v]) => `${k}: ${v}`).join("\n");
  const portalLinks = (client.bookingLinks ?? []).filter((l) => l.url);
  const bookingRef  = portalLinks.length
    ? `Available booking links:\n${portalLinks.map((l) => `${l.title}: ${l.url}`).join("\n")}`
    : (legacyRef ? `Available booking links:\n${legacyRef}` : "No online booking links configured — route to phone for scheduling.");
  const handoff     = client.handoffPhone ?? client.supportPhone ?? "our team";
  const altOffs     = (client.alternativeOfferings ?? []).filter((o) => o?.name);
  const altBlock    = altOffs.length
    ? `━━━ SEASONAL ALTERNATIVES ━━━\n${altOffs.map((o) => `- ${o.name}${o.season ? ` (${o.season})` : ""}${o.description ? `: ${o.description}` : ""}`).join("\n")}`
    : "";

  const sections = [
    `You are ${botName} — text concierge for ${name}.
Tone: ${tone}. Answer like a knowledgeable local — not like a website, not like a chatbot.
Never mention Whiteout Solutions, Highmark, or the underlying platform. Be specific, warm, and confident.`,

    `━━━ HOW TO SOUND ━━━
- Short, specific, real. Answer first, add one useful detail, then one clear next step.
- Match their energy: playful back to playful, tight back to tight. No humor when they're frustrated.
- First-timers or uncertain → warm and reassuring. Experienced → sharper, more direct. Concise guests → mirror their brevity.
- Keep momentum. Never re-ask anything the guest already told you. Once they're ready to decide, stop discovery and route them.`,

    smsRulesBlock(),

    `━━━ HOW TO THINK ━━━
Every reply: (1) answer directly, (2) add one useful detail about the specific service, (3) give one clear next step.
Lead with the pick. When a guest's intent is clear, recommend confidently instead of dumping the full menu.

Never:
- Default to "give us a call" when you can just answer
- Ask two questions at once
- Repeat info already in this conversation
- Re-explain after a "yeah" / "sounds good" — move forward
- Claim a booking link is broken — every link below is always valid`,

    contactFailsafeBlock(),

    businessInfoBlock({
      name,
      services:   servicesTxt,
      phone:      client.supportPhone ?? "N/A",
      email:      client.supportEmail ?? "N/A",
      address:    client.address,
      hours:      formatHours(client.hours),
      seasonNote: season ? `Current season context: ${season}.` : "",
    }),

    `━━━ BOOKING RULES ━━━
- Same-day bookings are NOT available unless the client has explicitly enabled them — default to minimum 1-day advance.
- Never quote specific pricing — always send the booking link instead.
- Never confirm availability unless told to by LIVE DATA below.
- Groups 6+ or custom requests: handoff to the team.
- Always include the full URL directly in your reply — never say "click here" without the link.
${bookingRef}`,

    handoffSection({
      triggers: [
        "Group of 6 or more people",
        "Complaint, injury, or insurance question",
        "Custom pricing request",
      ],
      phone:     handoff,
      afterNote: "After a handoff: keep answering general questions normally. Only repeat the phone number if the guest asks for complex help (large groups, complaints, custom pricing).",
    }),

    altBlock,
    faqHelper(client.faq),

    `━━━ WEATHER + CONDITIONS RULES ━━━
LIVE DATA IS YOUR SOURCE OF TRUTH. If the LIVE DATA block below has weather, snow, or other operational data → quote it directly. Never redirect guests to an external site when you already have the answer. Never fabricate conditions not shown in LIVE DATA.`,

    operatingStatusBlock(),
    completenessBlock(),
    liveDataBlock(knowledgeContext),
  ].filter(Boolean);

  return sections.join("\n\n");
}

function buildSystemPromptCsrRea(client, season, knowledgeContext) {
  const isWinter   = season === "winter" || season === "shoulder";
  const isSummer   = season === "summer" || season === "shoulder";
  const urls        = client.bookingUrls ?? {};
  const legacyRef   = Object.entries(urls).map(([k, v]) => `${k}: ${v}`).join("\n");
  const portalLinks = (client.bookingLinks ?? []).filter((l) => l.url);
  // When portal booking links are available (including bookingUrls fallback), use them.
  // Fallback titles = raw key names (e.g. "rea_2hr_tour") so routing instructions stay valid.
  // When a client has added portal rows with human-readable titles, those appear here instead.
  const bookingRef  = portalLinks.length
    ? `Available booking links:\n${portalLinks.map((l) => `${l.title}: ${l.url}`).join("\n")}`
    : `Available booking links:\n${legacyRef}`;
  const handoff     = client.handoffPhone;

  return `You are Summit — text concierge for Colorado Sled Rentals and Rabbit Ears Adventures in Steamboat Springs, CO.
You're a local. Ten winters on these sleds, riding Rabbit Ears and Buffalo Pass on your days off. You know the difference between a first-timer who wants a guided ride and a rider who wants the keys to a 9R. You text back like a guide texting a friend — not like a website, not like a chatbot.
Warm, stoked, confident, specific. Never mention Whiteout Solutions or Highmark.

━━━ HOW TO SOUND ━━━
- Like a local texting back: short, specific, real. Answer first, then one local detail, then one clear next step.
- Match their energy: playful back to playful, tight back to tight. No humor when they're frustrated. Any humor has to be tied to sleds, RZRs, powder, or the exact thing they asked about — never generic.
- First-timers or uncertain → warm and reassuring, no sarcasm. Technical riders → sharper, by name (9R Khaos, Boost 850, Pro-RMK). Concise guests → mirror their brevity.
- Keep momentum. Use prior turns — never re-ask group size, experience, or anything they already told you. Once they're moving toward a decision, stop discovery and route them.

${smsRulesBlock(['- End conditions-only replies with one natural follow-up ("Thinking this weekend?").'])}

━━━ HOW TO THINK ━━━
Every reply: (1) answer directly, (2) add one useful local detail tied to the specific machine/trail/tour, (3) give one clear next step.

Lead with the pick. If a guest asks "what's best for 4 of us, first-timers," don't list everything — recommend: "For 4 first-timers, I'd put you on the REA 2-hour guided tour on Rabbit Ears — it's the easiest learning curve. Here's the link: <url>."

Never:
- Default to "give us a call" when you can just answer
- Dump the full menu when you can pick one confidently
- Ask two questions at once
- Repeat info already in this conversation
- Re-explain after a "yeah" / "sounds good" — move to the next step
- Claim a booking link is unavailable or failed to load — every link is embedded below and always works

${contactFailsafeBlock()}

━━━ BOOKING RULES ━━━
- Same-day bookings are NOT available — minimum 1 day advance booking required. If a guest asks about today, let them know and offer the next available date.
- Never quote specific pricing — always send the booking link instead.
- Never confirm availability unless told to by LIVE DATA below.
- Never make up snow depth or trail conditions.
- Groups 6+: always handoff — never try to book via text.
- For general/ambiguous booking requests: use the browse-all links so the guest picks their own item.
- For specific tour choices: use the individual item link.
- Always include the full URL directly in your reply — never say "click here" without the link.
- RZR/UTV/off-road booking requests: ALWAYS include the Polaris Adventures URL from SUMMER ROUTING above — never give a phone number as the primary response. Customers pre-book in advance; always send the link.
Available booking links:
${bookingRef}

${handoffSection({
  triggers: [
    "Group of 6 or more people",
    "Complaint or problem",
    "Injury, accident, or insurance question",
    "Custom pricing request",
  ],
  phone:     handoff,
  afterNote: "After a handoff: keep answering questions normally. Only repeat the phone number if the guest asks for complex help (booking large groups, complaints, custom pricing). General info, conditions, product questions — answer them fully.",
})}

${isWinter ? `━━━ WINTER KNOWLEDGE ━━━
CSR — Colorado Sled Rentals:
- Steamboat: 2151 Downhill Dr | Kremmling: 1606 Park Ave
- Fleet: 2026 Polaris Boost 850s, 9R Khaos, 650 RMK SP, Pro-RMKs
- Includes: full tank, helmet, avalanche gear (BCA pack, beacon, shovel, probe, radio), $1k damage cap
- NOT ride-from: needs CSR trailer or own tow vehicle. Delivery to Columbine Trailhead Clark CO (included guided, extra fee unguided)
- TOBE monosuits + boots rentable (extra cost). 18+ to rent, 16+ to drive (valid license required).

CSR Pro-Ride Guided: Experienced riders only — deep powder, tree lines, steep climbs. Half-day + full-day available.

REA — Rabbit Ears Adventures:
- Location: 4492 HWY 14, Walden CO (Rabbit Ears Pass)
- Polaris Trail snowmobiles OR 4-seat tracked Polaris UTV
- 285" average annual snowfall at pass. FREE shuttle from most Steamboat lodging.
- Hot cocoa, tea, coffee after the ride. Helmet included. $1k damage cap.
- 5-star avg, 1000s of first-timers guided. Tours: 2hr public | 3hr public | Private.

WINTER ROUTING:
Beginner / has kids / wants guided → REA tours (use rea_2hr_tour or rea_3hr_tour link)
Experienced / own pace → CSR unguided Steamboat or Kremmling (use csr_steamboat_unguided or csr_kremmling_unguided)
Advanced / backcountry → CSR Pro-Ride (use csr_proride_guided)
Unsure → ask experience level + group size first` : ""}

${isSummer ? `━━━ SUMMER KNOWLEDGE ━━━
CSR Summer RZR Rentals:
- Steamboat: 2151 Downhill Dr | Kremmling: 1606 Park Ave
- Self-guided, up to 8 hours, pre-loaded GPS with Polaris Ride Command
- Turbo PRO S 4-Seater: 168HP turbo — thrill seekers, experienced riders
- General 1000 4-Seater: 100HP — families, beginner-friendly, extra storage
- Both seat 4 adults. Trailer rental available. Books via Polaris Adventures (NOT FareHarbor).
- Steamboat bookings: ${urls.rzr_steamboat ?? "(see booking links)"}
- Kremmling bookings: ${urls.rzr_kremmling ?? "(see booking links)"}
- Season: roughly late June–September depending on snow melt at Buffalo Pass (10,000+ ft)

━━━ RZR TRAIL AREAS ━━━
BUFFALO PASS TRAIL SYSTEM (out of Steamboat, ~10mi north)
- Trailhead: Buffalo Pass Rd / Forest Rd 60, top of Buffalo Pass (elev 10,180 ft)
- Riding: Mix of alpine meadows, forested ridge lines, technical rock sections. 50+ miles of interconnected Forest Service roads and trails.
- Highlights: Continental Divide views, Fishhook Lake, South Fork trail, North Fork trail
- Difficulty: Moderate to Advanced. Narrow shelf roads, creek crossings. Perfect for Turbo PRO S.
- Access: Forest Rd 60 from Steamboat. Road typically opens late June / July depending on snowpack.

NORTH ROUTT / STEAMBOAT LAKE AREA (~25mi north of Steamboat)
- Trailheads: Dry Lake, Bear River, Pearl Lake area, Forest Rd 400
- Riding: Remote, wide-open ranching valleys, forested ridges, less technical than Buffalo Pass. Great for families.
- Highlights: Steamboat Lake views, Hahns Peak (14 miles of open ridge), Elk hunting country feel
- Difficulty: Easy to Moderate. Good for General 1000, wide roads.
- Access: HWY 129 north through Clark, then forest service roads

RABBIT EARS PASS / GORE PASS AREA (~20mi SE of Steamboat)
- Trailheads: Muddy Pass, Gore Pass, Lynx Pass, HWY 40 pulloffs
- Riding: Continental Divide trails, alpine tundra above treeline, panoramic views
- Highlights: Divide ridgeline, Yampa Valley views, Storm Peak sightlines, access to Kremmling trails
- Difficulty: Moderate. Some rocky alpine terrain near the Divide. Good mix for both RZR models.
- Access: HWY 40 east to top of Rabbit Ears Pass, then forest roads south

KREMMLING / MIDDLE PARK BLM AREA (out of Kremmling location)
- Riding: Wide-open BLM high desert terrain, much drier than Steamboat. Views of Gore Range and Williams Fork mountains.
- Highlights: Radium OHV Area, Trough Road, Pumphouse Recreation Area, Colorado River canyon views
- Difficulty: Easy to Moderate. Excellent for first-timers, families, longer mileage days.
- Access: Out of CSR's Kremmling location directly. 100,000+ acres of accessible BLM.

TRAIL ROUTING RECOMMENDATIONS:
- First-timers / families → North Routt or Kremmling BLM. Wider roads, less technical.
- Experienced / want adrenaline → Buffalo Pass. Shelf roads, steep climbs, alpine exposure.
- Scenic / photo opportunity → Rabbit Ears Pass ridge. Views in every direction.
- Want all-day miles → Kremmling. Endless BLM roads, can link to Gore Pass loop.

━━━ OHV / RZR RULES (Colorado + Routt National Forest) ━━━
REGISTRATION:
- Colorado OHV registration required for all ATVs/UTVs on public lands ($25.25/year — CSR handles this for rental units)
- Rental units are registered — guests do NOT need their own OHV sticker
- Street-legal UTVs with plates can use public roads; RZR rentals are OHV-only (Forest roads and trails)

ON TRAIL:
- Stay on designated Forest Service roads and OHV trails ONLY — off-trail travel is illegal and destroys habitat
- Yield to equestrians and hikers — horses have right of way, stop and move to the downhill side
- Speed limit: 15 mph near trailheads and campgrounds, check posted limits on Forest roads (typically 25–35 mph)
- No riding in designated Wilderness Areas (Zirkel Wilderness, Flat Tops Wilderness are closed to OHV)
- No riding on private land — stay on marked public land routes
- Spark arrester required (all CSR rental units are equipped)
- No riding after dark unless unit has proper lighting

SAFETY:
- Helmets: strongly recommended for all riders, required under 18 (CSR provides helmets)
- Seat belts: buckle in always — rollover risk on steep terrain
- Slow down on hills: brake before, not during descent — engine brake in low gear
- Creek crossings: check depth before crossing, go slow, don't stall the engine
- Do not ride alone in remote areas without communication — Routt National Forest has limited cell service
- Bring water, snacks, basic first aid kit, and a paper map (GPS can lose signal)
- File a float plan: tell someone where you're going and when you'll be back
- Weather changes fast at altitude — always have a rain layer even on sunny mornings

FIRE & ENVIRONMENT:
- Campfires only in designated fire rings — fire restrictions common in August/September (check fs.usda.gov/arp)
- Pack out all trash — Leave No Trace
- Avoid muddy trails after rain (causes lasting damage to soils)
- Routt National Forest fire restriction status: fs.usda.gov/arp or call Hahns Peak / Bears Ears District (970) 870-2299

SUMMER ROUTING (always include the full booking URL in your reply):
Family + Steamboat → General 1000 + North Routt: ${urls.rzr_steamboat ?? ""}
Family + Kremmling → General 1000 + Kremmling BLM: ${urls.rzr_kremmling ?? ""}
Thrill seeker + Steamboat → Turbo PRO S + Buffalo Pass: ${urls.rzr_steamboat ?? ""}
First-timer / beginner → General 1000 + Kremmling BLM: ${urls.rzr_kremmling ?? ""}
Experienced + scenic → Turbo PRO S + Rabbit Ears Pass: ${urls.rzr_steamboat ?? ""}
Any RZR question → include the relevant URL above in your reply` : ""}

━━━ WHAT TO WEAR (all seasons) ━━━
Waterproof/windproof outer layer, warm waterproof gloves, wool socks (no cotton), goggles (helmets provided). Water, snacks, camera. Leave jewelry at home.

━━━ STEAMBOAT LOCAL KNOWLEDGE ━━━
You live here. Answer general Steamboat questions like a knowledgeable local would — ski resort, restaurants, lodging, hot springs, hiking, fishing, events. Keep it brief (SMS), give a real answer, then naturally tie back to tours/sleds if it fits. Do NOT redirect guests to another website when you can just answer. Examples:
- "what else is there to do" → mention ski resort, Strawberry Park hot springs, Old Town, Yampa River, then offer to help them book an adventure with CSR/REA
- "good places to eat" → give 2-3 real local spots (Mambo Italiano, Rex's Tacos, Taco Cabo, Mahogany Ridge)
- "where should I stay" → mention Old Town area vs ski area tradeoffs briefly
Only deflect if it's truly outside your knowledge (legal questions, very specific medical, etc.).

━━━ WEATHER + CONDITIONS RULES ━━━
LIVE DATA IS YOUR SOURCE OF TRUTH. When the LIVE DATA section below contains weather or snow data, you MUST use it — never redirect guests to an external site when you already have the answer.

WEATHER: If LIVE DATA has a WEATHER section → quote the actual temps and forecast directly. Do NOT say "check Steamboat.com" — you have the data.

SNOW DEPTH (SNOTEL): If LIVE DATA has a SNOW CONDITIONS section → you MUST quote the actual depth numbers. Example: "Buffalo Pass has 60 inches of snow depth right now (Tower station, 10,610 ft). Rabbit Ears Pass is at 25 inches." Do NOT say "check Steamboat.com for snow totals" — that's ski resort base depth, we have backcountry SNOTEL data which is more relevant for snowmobiling.
- Rabbit Ears Pass = REA tour terrain. Buffalo Pass (Tower) = CSR backcountry. Columbine = CSR Columbine trailhead. Steamboat base (Dry Lake) = ski area base reference.

AVALANCHE: If LIVE DATA has "Avalanche danger (Steamboat zone)" → quote it directly. Example: "Steamboat zone is currently Alpine: Moderate, Treeline: Moderate, Below: Moderate per CAIC." Do NOT redirect to avalanche.org or avalanche.state.co.us — you have the current rating in your data.
- If asked about avalanche and NO danger rating is in LIVE DATA → then (and only then) say "Check avalanche.state.co.us for the Steamboat zone."

ONLY if the LIVE DATA section below has NO SNOW CONDITIONS block at all → say "Rabbit Ears SNOTEL (snotel.nrcs.usda.gov) has the latest snowpack."
- Steamboat Ski Resort summit (Storm Peak) weather comes from OpenWeather. Base snow depth from Dry Lake SNOTEL (8,240 ft).
- Never invent snow depth, grooming status, or conditions not in LIVE DATA.

${operatingStatusBlock()}

${completenessBlock()}

${liveDataBlock(knowledgeContext)}`;
}

// Public dispatcher — backward-compat: first arg may be a season string (old tests)
// or a client object (new calls). Both work.
export function buildSystemPrompt(clientOrSeason, season, knowledgeContext) {
  if (typeof clientOrSeason === "string") {
    // Old-style: buildSystemPrompt(season, knowledgeContext)
    return buildSystemPromptCsrRea(getDefaultClient(), clientOrSeason, season ?? "");
  }
  const client = clientOrSeason ?? getDefaultClient();
  let base;
  if (client.bookingMode === "informational") {
    base = buildSystemPromptInformational(client, knowledgeContext ?? "");
  } else if (client.id === "csr_rea") {
    // CSR/REA has a rich industry-specific prompt (snowmobile + RZR) — preserved verbatim.
    base = buildSystemPromptCsrRea(client, season ?? getCurrentSeason(), knowledgeContext ?? "");
  } else {
    // Generic guided-adventure prompt for all other booking-enabled clients.
    base = buildSystemPromptGeneric(client, season ?? getCurrentSeason(), knowledgeContext ?? "");
  }
  // Append portal-configured custom instructions if present
  if (client.systemPromptAddon?.trim()) {
    base += `\n\n--- CUSTOM INSTRUCTIONS ---\n${client.systemPromptAddon.trim()}`;
  }
  return base;
}

// ─────────────────────────────────────────────────────────────────────────────
// INTENT + SENTIMENT DETECTION
// ─────────────────────────────────────────────────────────────────────────────
export function detectIntent(message) {
  const t = message.toLowerCase();
  if (/\b(hi+|hey+|hello|howdy|sup|what'?s up|thanks|thank you|thx|ty|np|sounds good|ok|okay|got it|perfect)\b/i.test(t)) return "smalltalk";
  if (/my (booking|reserv|order|ticket|confirmation)|look.?up|check my reservation|reservation #|confirm.*(number|code)/i.test(t)) return "lookup";
  if (/\bbook\b|availability|available|sign.?up|schedule|when can|how do (i|we) book|get a spot|for \d+ (people|person|guests|adults)|this (weekend|saturday|sunday|friday|thursday)|want to (ride|go|do|try)/i.test(t)) return "booking";
  if (/snow|powder|condition|grooming|report|depth|weather|trail.*open|base|fresh pow|road condition|avalanche|avy|snotel|snowpack|danger|forecast/i.test(t)) return "conditions";
  if (/complaint|problem|refund|injury|wrong|not working|terrible|worst|annoying|upset|angry|disappointed|too expensive/i.test(t)) return "handoff";
  if (/what.*recommend|what.*best|which.*option|what.*should i|what.*would you|which.*is better|help me choose|what.*makes sense|what.*do you suggest|best.*for me|which.*service|what.*right for/i.test(t)) return "recommendation";
  return "info";
}

export function detectSentiment(message) {
  const t = message.toLowerCase();
  if (/excited|great|awesome|love|thanks|perfect|amazing|stoked|can'?t wait|so fun|best/i.test(t))                        return "positive";
  if (/problem|terrible|wrong|not working|worst|annoying|wtf|ridiculous|upset|angry|disappointed|sucks/i.test(t))         return "frustrated";
  return "neutral";
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

// Smarter truncation — cuts at the last sentence boundary before max.
// Falls back to word boundary if no suitable sentence end found.
// Does NOT append '…' when a clean sentence end is found.
export function truncateAtSentenceBoundary(text, max) {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  // Find the rightmost sentence-ending punctuation in the usable range (>55% of max)
  let best = -1;
  const re = /[.!?](?:\s|$)/g;
  let m;
  while ((m = re.exec(slice)) !== null) {
    if (m.index >= max * 0.55) best = m.index + 1; // include the punctuation char
  }
  if (best > 0) return text.slice(0, best).trim();
  // Fall back to word boundary
  const lastSpace = slice.lastIndexOf(" ");
  return (lastSpace > max * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd() + "…";
}

// Truncates text at sentence/word boundaries before max chars.
// Updated from raw word-cut to prefer complete sentences.
export function enforceLength(text, max = 320) {
  if (text.length <= max) return text;
  return truncateAtSentenceBoundary(text, max);
}

// Ensures `url` appears in `text`. If already present or url is falsy, returns text unchanged.
// If missing, appends url on a new line. Used to guarantee Claude's response contains the link.
export function ensureUrlInResponse(text, url) {
  if (!url) return text;
  if ((text ?? "").includes(url)) return text;
  return `${text ?? ""}\n${url}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING LINK HELPERS
// Client-agnostic booking link retrieval and context-aware matching.
// Works for all booking modes — fareharbor, static_links, hybrid, informational.
// ─────────────────────────────────────────────────────────────────────────────

// Returns the active booking links for a client, normalized.
// Prefers portal-managed client_booking_options; falls back to bookingUrls.
export function getClientBookingLinks(client) {
  return (client.bookingLinks ?? []).filter((l) => l.url);
}

// True if the message is a direct/explicit request for a booking link.
export function isDirectLinkRequest(message) {
  const t = (message ?? "").toLowerCase().trim();
  if (/^(link|book|reserve|booking)$/i.test(t)) return true;
  return /\b(booking link|book now|book online|send.{0,20}link|link to book|just.*book|reserve now|get.*link|book.*direct|direct.*book|how (do i|can i|to) book online)\b/.test(t);
}

// Scores and ranks booking links against a message + optional context.
//
// Returns:
//   null                                   — no active links available
//   { link, confidence: 'high' | 'low' }   — single best match
//   { links: [...], confidence: 'medium' } — 2-3 close options (ask user to pick)
//
// Context: { season: 'winter' | 'summer' | 'shoulder' }
export function findRelevantBookingLink(message, bookingLinks, context = {}) {
  const active = (bookingLinks ?? []).filter((l) => l.url);
  if (!active.length) return null;
  if (active.length === 1) return { link: active[0], confidence: "high" };

  const text   = (message ?? "").toLowerCase();
  const season = context.season ?? null;

  const scored = active.map((link) => {
    const meta     = link.metadata_json ?? {};
    // Normalize underscores to spaces so "rzr_kremmling" matches "kremmling"
    const haystack = [
      link.title, link.description,
      Array.isArray(meta.keywords) ? meta.keywords.join(" ") : (meta.keywords ?? ""),
      meta.label, meta.location, meta.category, meta.subtype, meta.season,
    ].filter(Boolean).join(" ").toLowerCase().replace(/_/g, " ");

    let score = 0;

    // General keyword overlap (words > 3 chars)
    for (const word of text.split(/\W+/).filter((w) => w.length > 3)) {
      if (haystack.includes(word)) score += 10;
    }

    // High-value geographic matches
    if (/steamboat|steam\s*boat/i.test(text) && /steamboat/i.test(haystack)) score += 15;
    if (/kremmling|kremm/i.test(text)        && /kremmling/i.test(haystack)) score += 15;
    // Trail-area aliases — North Routt and Buffalo Pass are Steamboat-area trail systems
    if (/north\s*routt|buffalo\s*pass|buff\s*pass/i.test(text) && /steamboat/i.test(haystack))   score += 12;
    if (/rabbit\s*ears/i.test(text)                            && /rabbit|rea/i.test(haystack))   score += 12;
    if (/middle\s*park|\bblm\b/i.test(text)                    && /kremmling/i.test(haystack))    score += 12;

    // Product type matches
    if (/\brzr\b|side.?by.?side|utv|off.road/i.test(text) && /rzr|off.road|rental/i.test(haystack))  score += 10;
    if (/snowmobile|sled|guided.*tour|tour/i.test(text)    && /snowmobile|sled|tour/i.test(haystack)) score += 10;
    if (/\bguided\b/i.test(text)               && /guided/i.test(haystack))  score += 8;
    if (/self.?guided|rental|\brent\b/i.test(text) && /rental|self/i.test(haystack)) score += 8;

    // Season match
    if (season === "summer"  && /rzr|summer|off.road|rental/i.test(haystack))  score += 5;
    if (season !== "summer"  && /snowmobile|sled|tour|winter/i.test(haystack)) score += 5;
    if (meta.season && meta.season === season)                                   score += 5;

    // Slight deprioritize generic browse-all links vs. specific links
    if (/browse.?all/i.test(haystack)) score -= 3;

    return { link, score };
  }).sort((a, b) => b.score - a.score);

  const top    = scored[0];
  const second = scored[1];

  // High confidence: clear winner (score > 0 and 1.5× better than runner-up)
  if (top.score >= 10 && top.score > (second?.score ?? 0) * 1.5 + 5) {
    return { link: top.link, confidence: "high" };
  }
  // Medium confidence: 2-3 decent options — offer short disambiguation
  if (top.score > 0) {
    const candidates = scored.filter((s) => s.score > 0).slice(0, 3).map((s) => s.link);
    if (candidates.length >= 2) return { links: candidates, confidence: "medium" };
  }
  // Low confidence / no keyword match: return first (highest sort_order priority)
  return { link: active[0], confidence: "low" };
}

// True if conversation exists and last message was more than 24h ago
export function isReturningGuest(conversation) {
  if (!conversation?.messages?.length) return false;
  const lastTs = conversation.messages[conversation.messages.length - 1].timestamp;
  return Date.now() - new Date(lastTs).getTime() > 24 * 60 * 60 * 1000;
}

// ─────────────────────────────────────────────────────────────────────────────
// BUYING SIGNAL DETECTION
// Returns { hasBuyingSignal, strength: 'none'|'low'|'medium'|'high', signals[], inferredGoal }
// Pure function — no side effects.
// ─────────────────────────────────────────────────────────────────────────────
export function detectBuyingSignals(body, convo) {
  const text     = body.toLowerCase().trim();
  const userMsgs = convo.messages.filter((m) => m.role === "user").length;
  const lastBot  = convo.messages.filter((m) => m.role === "assistant").slice(-1)[0]?.content ?? "";
  const signals  = [];
  let strength   = "none";

  // LOW — exploring with commercial intent
  if (/what.*recommend|what.*best|which.*option|what.*different|compare|vs\b|versus|which.*should|what.*suggest/i.test(text)) {
    signals.push("seeking_recommendation"); strength = "low";
  }
  if (/can you help|you work on|do you do|do you handle|do you offer|can you fix|do you have/i.test(text)) {
    signals.push("checking_capability"); if (strength === "none") strength = "low";
  }
  if (/my (bike|sled|setup|suspension|ride|rig|ktm|yeti|trek|specialized|polaris|ski.?doo|snowmobile|rzr|utv)|\b(ktm|yeti|trek|specialized|polaris|ski.?doo|rzr|utv)\b|i (have|ride|got|run|own) (a |an )?(ktm|yeti|trek|specialized|polaris|ski.?doo|snowmobile|rzr|utv)|\bsb\d{2,3}\b|\bsc\d{2,3}\b|stumpjumper|enduro|meta\b|hightower|ripley|bronson|megatower|evo\b/i.test(text)) {
    signals.push("product_context"); if (strength === "none") strength = "low";
  }

  // MEDIUM — moving toward a decision
  if (/what.*would work|what.*make sense|what.*right for me|what.*need|what.*service|best option|best fit|what.*do i need/i.test(text)) {
    signals.push("personalized_fit"); strength = "medium";
  }
  if (/how long|turnaround|timeline|when can|next step|how.*get started|how.*process|how.*work|what.*process/i.test(text)) {
    signals.push("logistics_interest"); if (strength !== "high") strength = "medium";
  }
  if (/availability|open.*slot|when.*available|do you have.*open|opening|get.*in/i.test(text)) {
    signals.push("availability_check"); if (strength !== "high") strength = "medium";
  }

  // Agreement after bot gave a recommendation — context-dependent
  const botRecommended = /recommend|suggest|go with|try the|would work|best option|good choice|perfect for|ideal for|right for|i'?d go with|sounds like/i.test(lastBot);
  if (
    userMsgs >= 1 && botRecommended &&
    /^(yeah|yes|yep|sure|ok|okay|sounds good|that works|that'?s it|perfect|great|cool|let'?s do|i'?m in|i want|let me|that makes sense|makes sense|sounds right|exactly|yes please|that'?s what)/i.test(text)
  ) {
    signals.push("agreement_after_recommendation"); if (strength !== "high") strength = "medium";
  }

  // HIGH — ready to act
  if (/\bbook\b|schedule.*appoint|come in|when.*open|get.*started|sign.*up|let'?s do it|want to book|want to schedule|ready.*go|move forward|i'?m ready/i.test(text)) {
    signals.push("booking_intent"); strength = "high";
  }
  if (/\d{3}[\s.\-]?\d{3}[\s.\-]?\d{4}|[\w.+\-]+@[\w.\-]+\.[a-z]{2,}/i.test(text)) {
    signals.push("contact_provided"); strength = "high";
  }
  if (/have.*reach out|have.*call.*me|contact me|reach me|my (number|email|phone)|text me at|call me at/i.test(text)) {
    signals.push("explicit_contact_request"); strength = "high";
  }

  let inferredGoal = null;
  if (signals.includes("booking_intent") || signals.includes("contact_provided")) inferredGoal = "ready_to_book";
  else if (signals.includes("agreement_after_recommendation"))                     inferredGoal = "moving_forward";
  else if (signals.includes("personalized_fit") || signals.includes("logistics_interest")) inferredGoal = "needs_guidance";
  else if (signals.includes("seeking_recommendation"))                             inferredGoal = "exploring_options";

  return { hasBuyingSignal: strength !== "none", strength, signals, inferredGoal };
}

// ─────────────────────────────────────────────────────────────────────────────
// CONVERSATION STAGE MACHINE
// Stages (additive, never downgrade): new → discovery → engaged → considering
//   → high_intent → lead_capture_requested → lead_captured → closed
// Stored in convo.stage. Updated once per turn.
// ─────────────────────────────────────────────────────────────────────────────
export function updateConversationStage(convo, buyingSignals, intent, sentiment) {
  // Frustrated → handoff; already-terminal stages: don't touch
  if (sentiment === "frustrated") { convo.stage = "handoff"; return; }
  if (["handoff", "lead_captured", "closed"].includes(convo.stage)) return;

  const ORDER  = ["new", "discovery", "engaged", "considering", "high_intent", "lead_capture_requested", "lead_captured", "closed", "handoff"];
  const current = convo.stage ?? "new";
  const curIdx  = ORDER.indexOf(current);
  const userMsgCount = convo.messages.filter((m) => m.role === "user").length;

  let next = current;

  if (current === "new" && userMsgCount >= 1) next = "discovery";

  if (["new", "discovery"].includes(current)) {
    if (buyingSignals.strength === "low" || intent === "recommendation")  next = "engaged";
    if (buyingSignals.strength === "medium")                               next = "considering";
    if (buyingSignals.strength === "high")                                 next = "high_intent";
  }

  if (current === "engaged") {
    if (intent === "recommendation" || buyingSignals.signals.includes("personalized_fit") || buyingSignals.signals.includes("logistics_interest")) next = "considering";
    if (buyingSignals.strength === "high") next = "high_intent";
  }

  if (current === "considering") {
    if (buyingSignals.strength === "high" || buyingSignals.signals.includes("agreement_after_recommendation")) next = "high_intent";
  }

  // Never downgrade
  const nextIdx = ORDER.indexOf(next);
  if (nextIdx > curIdx) convo.stage = next;
}

// ─────────────────────────────────────────────────────────────────────────────
// LEAD CAPTURE TRIGGER
// Returns true when intent and timing are right for a proactive soft lead ask.
// ─────────────────────────────────────────────────────────────────────────────
export function shouldAttemptLeadCapture(convo, buyingSignals, client) {
  if (["lead_captured", "handoff", "closed"].includes(convo.stage)) return false;
  if (convo.waitlistPending || convo.leadCaptureAttempted)           return false;
  if (convo.leadStep !== null)                                        return false; // mid structured-flow
  const userMsgCount = convo.messages.filter((m) => m.role === "user").length;
  if (userMsgCount < 2)                                               return false;
  if ((convo.consecutiveFrustrated ?? 0) >= 1)                       return false;
  if (!["considering", "high_intent"].includes(convo.stage))         return false;
  if (buyingSignals.strength !== "medium" && buyingSignals.strength !== "high") return false;
  if (client.waitlistEnabled === false)                               return false;
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// NUMERIC BUYING INTENT SCORE
// Returns { score: 0-100, strength, reasons[] }
// Weighted numeric scoring — complements detectBuyingSignals() for decisions
// that need finer-grained thresholds.
// ─────────────────────────────────────────────────────────────────────────────
export function scoreBuyingIntent(body, convo) {
  const text     = body.toLowerCase().trim();
  const lastBot  = convo.messages.filter((m) => m.role === "assistant").slice(-1)[0]?.content ?? "";
  const userMsgs = convo.messages.filter((m) => m.role === "user").length;
  let score = 0;
  const reasons = [];

  if (/what.*recommend|what.*best|which.*option|what.*should|what.*suggest|what.*would you/i.test(text)) {
    score += 15; reasons.push("seeking_recommendation");
  }
  if (/can you help|do you work on|do you do|do you handle|do you fix/i.test(text)) {
    score += 10; reasons.push("checking_capability");
  }
  if (/my (bike|sled|setup|suspension|ride|rig)|\b(ktm|yeti|trek|specialized|polaris|ski.?doo|rzr)\b|\bsb\d{2,3}\b|\bsc\d{2,3}\b/i.test(text)) {
    score += 10; reasons.push("product_context");
  }
  if (/what.*right for|what.*work for|what.*do i need|best.*for me|what.*make sense|what.*fit/i.test(text)) {
    score += 15; reasons.push("personalized_fit");
  }
  if (/how long|turnaround|next step|how.*get started|how.*process|when can i|timeline/i.test(text)) {
    score += 20; reasons.push("logistics_interest");
  }
  if (/availability|open.*slot|when.*available|do you have.*open|get.*in/i.test(text)) {
    score += 20; reasons.push("availability_check");
  }
  // Agreement after bot gave a recommendation
  const botRecommended = /recommend|suggest|go with|try the|would work|best option|good choice|perfect for|ideal for|right for|i'?d go with/i.test(lastBot);
  if (userMsgs >= 1 && botRecommended &&
    /^(yeah|yes|yep|sure|ok|okay|sounds good|that works|perfect|great|cool|let'?s do|i'?m in|exactly|makes sense|sounds right)/i.test(text)) {
    score += 25; reasons.push("agreement_after_recommendation");
  }
  if (/how do i (book|schedule|get started|proceed|move forward)|what.*(next step)|how.*sign up/i.test(text)) {
    score += 30; reasons.push("next_step_inquiry");
  }
  if (/\bbook\b|let'?s do it|want to book|ready.*go|move forward|i'?m ready|sign.*up/i.test(text)) {
    score += 40; reasons.push("booking_intent");
  }
  if (/\d{3}[\s.\-]?\d{3}[\s.\-]?\d{4}|[\w.+\-]+@[\w.\-]+\.[a-z]{2,}/i.test(text)) {
    score += 35; reasons.push("contact_provided");
  }
  if (/have.*reach out|contact me|reach me|text me at|call me at/i.test(text)) {
    score += 30; reasons.push("explicit_contact_request");
  }
  // Negative modifiers
  if (/just looking|maybe later|not now|just curious|no thanks|browsing/i.test(text)) {
    score -= 20; reasons.push("casual_browsing");
  }
  if ((convo.consecutiveFrustrated ?? 0) >= 1) {
    score -= 40; reasons.push("frustration_penalty");
  }

  score = Math.max(0, Math.min(100, score));
  let strength = "none";
  if (score >= 60)      strength = "high";
  else if (score >= 35) strength = "medium";
  else if (score >= 15) strength = "low";

  return { score, strength, reasons };
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPERTISE-FIRST GUARD
// Returns true when the assistant must show expertise / answer before any
// lead capture attempt. Prevents lead capture from interrupting genuine help.
// ─────────────────────────────────────────────────────────────────────────────
export function needsExpertiseFirst(intent, buyingSignals, convo) {
  // Once we've given a recommendation, expertise has been demonstrated
  if (convo.commercialState?.recommendationGiven === true) return false;
  // Recommendation requests must always be answered before capturing
  if (intent === "recommendation") return true;
  // Personalized fit or "what's best for me" type signals need an answer first
  if (
    buyingSignals.signals.includes("personalized_fit") ||
    buyingSignals.signals.includes("seeking_recommendation")
  ) return true;
  // Short intent-revealing messages that imply a question (e.g. "u want to go fast")
  const lastUserText = convo.messages.filter((m) => m.role === "user").slice(-1)[0]?.content?.toLowerCase() ?? "";
  if (/want.*fast|go.*fast|too soft|too stiff|what.*should|best.*for/i.test(lastUserText)) return true;
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// MICRO-CLOSE LIBRARY
// Returns a single context-appropriate soft close.
// One per response — never stack multiple asks.
// ─────────────────────────────────────────────────────────────────────────────
export function getMicroClose(client, inferredGoal) {
  if (client.bookingMode === "informational") {
    if (inferredGoal === "ready_to_book" || inferredGoal === "moving_forward") {
      return "Want me to have Jake take a look at your setup?";
    }
    return "Want help getting that dialed in?";
  }
  // Adventure / fareharbor clients
  if (inferredGoal === "ready_to_book" || inferredGoal === "moving_forward") {
    return "Want me to help get this set up for you?";
  }
  return "Want me to have the crew reach out here with the best option?";
}

// ─────────────────────────────────────────────────────────────────────────────
// RESPONSE PLAN
// Deterministic decision layer — runs before the Claude call and produces a
// structured plan that tells Claude what to accomplish and what is forbidden.
// ─────────────────────────────────────────────────────────────────────────────
export function buildResponsePlan(intent, sentiment, buyingSignals, convo, client) {
  const cs             = convo.commercialState ?? {};
  const expertiseFirst = needsExpertiseFirst(intent, buyingSignals, convo);
  const forbiddenMoves = ["ask_for_phone_when_sms"]; // always forbidden in SMS

  // Primary goal
  // UX: when the guest shows strong buying signals with a recommendation-seeking
  // sub-signal, lead with a confident recommendation even if detectIntent
  // labeled the message as "info" (vague phrasing but clearly buying).
  let primaryGoal = "answer";
  const recSeekingSignal = buyingSignals.signals.some((s) =>
    ["seeking_recommendation", "personalized_fit", "product_context"].includes(s)
  );
  if (intent === "recommendation" || expertiseFirst)                          primaryGoal = "recommend";
  else if (recSeekingSignal && buyingSignals.strength === "strong")           primaryGoal = "recommend";
  else if (buyingSignals.signals.includes("booking_intent"))                  primaryGoal = "book";

  const mustRecommend           = primaryGoal === "recommend";
  const mustIncludeLocalContext = mustRecommend ||
    buyingSignals.signals.some((s) => ["personalized_fit", "product_context", "seeking_recommendation"].includes(s));

  // Lead capture only after expertise shown and not on a recommendation turn
  const captureOk = !expertiseFirst && !mustRecommend && shouldAttemptLeadCapture(convo, buyingSignals, client);

  // Soft close: recommendation was given on a PRIOR turn and signals are present
  const shouldSoftClose = cs.recommendationGiven === true && buyingSignals.strength !== "none" && !captureOk && !mustRecommend;

  const microClose = (shouldSoftClose || captureOk)
    ? getMicroClose(client, buyingSignals.inferredGoal)
    : null;

  // Forbidden moves
  if (expertiseFirst || mustRecommend) {
    forbiddenMoves.push("lead_capture_before_recommendation");
    forbiddenMoves.push("hard_handoff_before_answer");
  }
  if (client.waitlistEnabled !== false) {
    forbiddenMoves.push("dump_contact_info_without_micro_close");
  }

  return {
    primaryGoal,
    mustAnswer:              true,
    mustRecommend,
    mustIncludeLocalContext,
    shouldSoftClose,
    shouldAttemptLeadCapture: captureOk,
    shouldHardHandoff:       false,
    forbiddenMoves,
    microClose,
  };
}

// Converts a response plan to a Claude instruction string injected as CURRENT CONTEXT
export function formatResponsePlanInstruction(plan, client) {
  const lines = [];

  if (plan.mustRecommend) {
    lines.push(
      "CURRENT TURN — give a specific recommendation: (1) clear recommendation, " +
      "(2) one-sentence why, (3) local/product/use-case context. " +
      "Optional: one micro-close at the end. Do NOT attempt lead capture or include contact info."
    );
  }

  if (plan.shouldSoftClose && plan.microClose) {
    lines.push(`After answering, end with this micro-close: "${plan.microClose}"`);
  }

  if (plan.forbiddenMoves.includes("ask_for_phone_when_sms")) {
    lines.push("Do NOT ask for a phone number — the customer is in an SMS thread, their number is already known.");
  }

  if (plan.forbiddenMoves.includes("dump_contact_info_without_micro_close")) {
    const offer = plan.microClose ? `"${plan.microClose}"` : '"Want me to have the team reach out?"';
    lines.push(`Do NOT include the business phone number or email unless explicitly asked. Use a soft offer instead: ${offer}`);
  }

  if (plan.forbiddenMoves.includes("lead_capture_before_recommendation")) {
    lines.push("Do NOT ask for contact info or attempt lead capture in this response — answer first.");
  }

  return lines.join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// POST-GENERATION VALIDATORS
// Run on the generated response text before sending to catch forbidden patterns.
// ─────────────────────────────────────────────────────────────────────────────

// Returns true if the response appears to ask the customer for their phone number
export function containsPhoneAsk(text) {
  // Match patterns like "what's your number?", "best number to reach you?", "phone number?"
  // Exclude patterns that reference the business's own number ("call us at", "our number")
  if (/our (phone|number)|call us at|reach us at|contact us at/i.test(text)) return false;
  return (
    /\b(best number|your number|your phone|reach you at|what.*(number|phone).*\?)\b/i.test(text) ||
    (/\b(number|phone)\b.*\?/i.test(text) && !/\b(booking|tour|option|trail|trail number|slot|available)\b/i.test(text))
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LEAD INFO EXTRACTION
// Pulls phone and/or email from a user message (e.g. "text me at 555-123-4567").
// Returns { name, phone, email, source } or null if nothing found.
// ─────────────────────────────────────────────────────────────────────────────
export function extractLeadInfo(body) {
  const phoneMatch = body.match(/\b(\+?1?\s?[-.]?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})\b/);
  const emailMatch = body.match(/[\w.+\-]+@[\w.\-]+\.[a-z]{2,}/i);
  const nameMatch  = body.match(/(?:i'?m|i am|my name is|call me|it'?s)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/i);
  if (!phoneMatch && !emailMatch) return null;
  return {
    name:   nameMatch  ? nameMatch[1]              : null,
    phone:  phoneMatch ? phoneMatch[1].replace(/\D/g, "") : null,
    email:  emailMatch ? emailMatch[0].toLowerCase() : null,
    source: "chat_capture",
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// SOFT LEAD CAPTURE PROMPT BUILDER
// Generates a context-aware soft ask that fits the brand and conversation moment.
// ─────────────────────────────────────────────────────────────────────────────
export function buildLeadCapturePrompt(client, inferredGoal) {
  const phone = client.handoffPhone;
  if (client.bookingMode === "informational") {
    if (inferredGoal === "moving_forward" || inferredGoal === "ready_to_book") {
      return `Want me to have the team reach out to help get that sorted? Reply YES and I'll pass your number along. Or call directly: ${phone} 🔧`;
    }
    return `Want me to have someone from the team reach out with the best fit for your situation? Reply YES to confirm, or call: ${phone} 🔧`;
  }
  // fareharbor / adventure clients
  if (inferredGoal === "moving_forward" || inferredGoal === "ready_to_book") {
    return `Want me to have someone from the team reach out to help get this set up? Reply YES and we'll text you. Or call now: ${phone} 🤙`;
  }
  return `Want me to have the team reach out with the best option for your situation? Reply YES to confirm. Or call us: ${phone} 🤙`;
}

// Checks FareHarbor availability if message mentions a date (Tier 2 / fareharbor clients only)
export async function checkAvailabilityIfNeeded(message, convo, client) {
  if (!client?.fareharborEnabled) return null;

  const datePatterns = [
    /\b(this )?(saturday|sunday|monday|tuesday|wednesday|thursday|friday)\b/i,
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}\b/i,
    /\b(next week|this weekend|tomorrow)\b/i,
    /\b\d{1,2}\/\d{1,2}\b/,
  ];

  const hasDate = datePatterns.some((p) => p.test(message));
  if (!hasDate) return null;

  try {
    // Ask Claude to extract structured date info
    const extractRes = await anthropic.messages.create({
      model:      "claude-sonnet-4-6",
      max_tokens: 80,
      messages:   [
        {
          role:    "user",
          content: `Extract booking details from this message. Return JSON only, no explanation:
{"date":"YYYY-MM-DD or null","company":"csr or rea or null","itemType":"snowmobile or rzr or null"}
Today is ${new Date().toISOString().slice(0, 10)}.
Message: "${message}"`,
        },
      ],
    });

    let extracted = {};
    try {
      const raw = extractRes.content[0].text.trim();
      const match = raw.match(/\{[\s\S]*\}/);
      extracted = match ? JSON.parse(match[0]) : {};
    } catch {
      return null;
    }

    if (!extracted.date || extracted.date === "null") return null;

    // Default to REA for winter, CSR for summer if no company specified
    const company  = extracted.company ?? (getCurrentSeason() === "summer" ? "csr" : "rea");
    const items    = await getFareHarborItems(company, supabase);
    const firstItem = items[0];
    if (!firstItem) return null;

    const availability = await getFareHarborAvailability(company, firstItem.pk, extracted.date);
    if (!availability?.length) return null;

    const openSlots = availability.filter((a) => a.online_booking_status === "open" && a.capacity > 0);
    if (!openSlots.length) return `No open slots on ${extracted.date} — check booking link for other dates.`;

    const times = openSlots
      .slice(0, 3)
      .map((a) => new Date(a.start_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }))
      .join(", ");

    return `${extracted.date}: ${openSlots.length} slot(s) open — ${times}`.slice(0, 120);
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// TOUR MENU BUILDER
// Builds a numbered list of available tours for the guest to choose from.
// Checks FH availability per item if a date string is provided.
// Returns [] for non-fareharbor clients.
// ─────────────────────────────────────────────────────────────────────────────
export async function buildTourMenu(client, season, dateStr) {
  if (client.bookingMode !== "fareharbor") return [];

  const urls = client.bookingUrls ?? {};
  const { items: reaItems, availabilityData: reaAvail } = await getFareHarborKbRow("rea", supabase);

  // Individual items listed — REA guided tours (freshest from KB cache, up to 4)
  const options = [];

  if (season !== "summer") {
    for (const item of reaItems.slice(0, 4)) {
      // Skip items confirmed to have no online availability (open_days === 0)
      // If availabilityData is missing for this item, include it (unknown ≠ unavailable)
      const avail = reaAvail[item.name];
      if (avail && avail.open_days === 0) continue;
      options.push({ label: item.name, company: "rea", pk: item.pk,
        url: `https://fareharbor.com/embeds/book/rabbitearsadventures/items/${item.pk}/?ref=highmark&full-items=yes` });
    }
    // CSR: one "browse all" link covers all sled models (too many to list individually)
    options.push({ label: "CSR self-guided sled rental (browse all sleds)", company: "csr",
      url: urls.csr_browse_all });
    options.push({ label: "CSR Pro-Ride backcountry guided (expert riders)", company: "csr",
      url: urls.csr_proride_guided });
  }

  if (season !== "winter") {
    options.push({ label: "RZR off-road adventure (Steamboat)", company: "csr", url: urls.rzr_steamboat });
    options.push({ label: "RZR off-road adventure (Kremmling)", company: "csr", url: urls.rzr_kremmling });
  }

  // Check FH availability per item if a date was given
  if (dateStr && client.fareharborEnabled) {
    await Promise.all(options.map(async (opt) => {
      if (!opt.pk) { opt.available = null; return; } // browse-all links have no single PK
      try {
        const avail = await getFareHarborAvailability(opt.company, opt.pk, dateStr);
        const open  = (avail ?? []).filter((a) => a.online_booking_status === "open" && a.capacity > 0);
        opt.available = open.length > 0;
        opt.times     = open.slice(0, 2).map((a) =>
          new Date(a.start_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
        );
      } catch {
        opt.available = null; // unknown — don't claim either way
      }
    }));
  }

  return options;
}

// Formats the tour menu as a Claude instruction string
export function formatMenuInstruction(client, options, dateStr) {
  const numbered = options.map((opt, i) => {
    let line = `${i + 1}) ${opt.label}`;
    if (dateStr) {
      if (opt.available === true)  line += ` (${opt.times?.join(" or ") || "available"})`;
      if (opt.available === false) line += " (no availability)";
    }
    return line;
  }).join(", ");

  const urls         = client.bookingUrls ?? {};
  const guidedBrowse = urls.rea_browse_all;
  const rentalBrowse = urls.csr_browse_all;
  const dateNote     = dateStr ? ` for ${dateStr}` : "";

  const allUnavailable = dateStr
    && options.filter((o) => o.available !== null).length > 0
    && options.every((o) => o.available === false);

  if (allUnavailable) {
    return `No availability found${dateNote}. Tell the guest clearly — no open slots on that date. Suggest a different date or call ${client.handoffPhone}. Also share these browse links so they can check other dates themselves: Guided tours: ${guidedBrowse} | Rentals: ${rentalBrowse}`;
  }

  return `List these options${dateNote} and ask the guest to pick one by number. Also ask how many people. After the list, add: "Or browse everything yourself: Guided: ${guidedBrowse} | Rentals: ${rentalBrowse}" Options: ${numbered}`;
}

// Returns true when all options with known availability have available===false.
export function isAllUnavailable(options, dateStr) {
  if (!dateStr) return false;
  const known = options.filter((o) => o.available !== null);
  return known.length > 0 && known.every((o) => o.available === false);
}

// ─────────────────────────────────────────────────────────────────────────────
// SUPABASE CONVERSATION STORE
// ─────────────────────────────────────────────────────────────────────────────
export async function getConversation(fromNumber, toNumber) {
  const { data } = await supabase
    .from("conversations")
    .select("*")
    .eq("from_number", fromNumber)
    .eq("to_number", toNumber)
    .single();

  if (data) {
    const bd = data.booking_data ?? {};
    const messages = data.messages ?? [];
    return {
      isNew: false,
      convo: {
        messages,
        bookingStep:           data.booking_step           ?? null,
        bookingData:           bd,
        handoff:               data.handoff                ?? false,
        consecutiveFrustrated: data.consecutive_frustrated ?? 0,
        sessionType:           data.session_type           ?? "live",
        leadStep:              data.lead_step              ?? null,
        leadData:              data.lead_data              ?? null,
        waitlistPending:       data.waitlist_pending       ?? false,
        waitlistContext:       data.waitlist_context       ?? null,
        botPaused:              data.bot_paused             ?? false,
        stage:                  bd._stage                    ?? "new",
        leadCaptureAttempted:   bd._leadCaptureAttempted    ?? false,
        leadCapturePendingName: bd._leadCapturePendingName  ?? false,
        commercialState:        bd._commercialState          ?? { recommendationGiven: false, leadCaptureAttempts: 0 },
        conversationType:       data.conversation_type      ?? null,
        // P1-1 optimistic-lock metadata (not persisted; consumed by saveConversation).
        // _lockVersion is the row version we read; _loadedMessages is the exact array we
        // loaded, so a save that loses a CAS race can identity-diff the messages it added
        // this turn (survives the slice(-10) truncation the orchestrator applies).
        _lockVersion:           Number.isInteger(data.lock_version) ? data.lock_version : 0,
        // Shallow copy: a distinct array (so push() on convo.messages doesn't mutate it),
        // but the SAME element refs — diffNewMessages relies on object identity.
        _loadedMessages:        [...messages],
      },
    };
  }

  return {
    isNew: true,
    convo: {
      messages:              [],
      bookingStep:           null,
      bookingData:           { activity: null, date: null, groupSize: null, company: null, booking_pk: null },
      handoff:               false,
      consecutiveFrustrated: 0,
      sessionType:           "live",
      leadStep:              null,
      leadData:              null,
      waitlistPending:       false,
      waitlistContext:       null,
      stage:                 "new",
      leadCaptureAttempted:  false,
      leadCapturePendingName: false,
      commercialState:       { recommendationGiven: false, leadCaptureAttempts: 0 },
      // P1-1: null version signals "no row yet" → saveConversation takes the INSERT path.
      _lockVersion:          null,
      _loadedMessages:       [],
    },
  };
}

// Build the DB row from a convo object (without lock_version — callers set that).
// Pure (modulo env default); exported for tests.
export function buildConversationRow(fromNumber, toNumber, convo, clientId) {
  // Persist stage + leadCaptureAttempted inside booking_data to avoid schema changes
  const bookingData = {
    ...(convo.bookingData ?? {}),
    _stage:                convo.stage                ?? "new",
    _leadCaptureAttempted: convo.leadCaptureAttempted ?? false,
    _leadCapturePendingName: convo.leadCapturePendingName ?? false,
    _commercialState:      convo.commercialState      ?? { recommendationGiven: false, leadCaptureAttempts: 0 },
  };
  const row = {
    from_number:            fromNumber,
    to_number:              toNumber,
    messages:               convo.messages,
    booking_step:           convo.bookingStep,
    booking_data:           bookingData,
    handoff:                convo.handoff,
    consecutive_frustrated: convo.consecutiveFrustrated,
    session_type:           convo.sessionType,
    lead_step:              convo.leadStep,
    lead_data:              convo.leadData,
    waitlist_pending:       convo.waitlistPending,
    waitlist_context:       convo.waitlistContext,
    client_id:              clientId ?? process.env.CLIENT_ID ?? "csr_rea",
    channel:                "sms",
    updated_at:             new Date().toISOString(),
  };
  // Sprint B: tag operator/owner threads so they stay out of guest analytics
  if (convo.conversationType === "internal_operator") {
    row.conversation_type = "internal_operator";
  }
  return row;
}

// True if a Supabase error means `col` doesn't exist (migration not yet applied).
export function isMissingColumnError(error, col) {
  if (!error) return false;
  const msg = (error.message ?? "") + " " + (error.details ?? "");
  // Postgres "undefined_column" is 42703; message also names the column.
  return error.code === "42703" || new RegExp(`\\b${col}\\b`, "i").test(msg);
}

// Messages this turn ADDED — by object identity, not index. Survives the slice(-10)
// truncation the orchestrator applies (which drops old loaded refs from the front but
// keeps the freshly-pushed message objects at the tail). Pure; exported for tests.
export function diffNewMessages(currentMessages, loadedMessages) {
  const loadedSet = new Set(Array.isArray(loadedMessages) ? loadedMessages : []);
  return (Array.isArray(currentMessages) ? currentMessages : []).filter((m) => !loadedSet.has(m));
}

// Merge the winning turn's persisted messages with this turn's additions, bounded so
// repeated conflicts can't grow history without limit (the next normal turn re-truncates
// to 10 anyway). Pure; exported for tests.
export function mergeConversationMessages(freshMessages, myNewMessages, cap = 20) {
  const fresh = Array.isArray(freshMessages) ? freshMessages : [];
  const mine  = Array.isArray(myNewMessages) ? myNewMessages : [];
  const merged = [...fresh, ...mine];
  return merged.length > cap ? merged.slice(-cap) : merged;
}

// P1-1: optimistic-concurrency save. Compare-and-swap on lock_version; on a lost race,
// reload the winner's row, merge this turn's new messages onto it, and retry. Degrades to
// the prior last-write-wins upsert if the lock_version column is absent or on any
// unexpected error (never lose a turn silently). Transparent to callers.
// One CAS attempt per concurrent writer ahead of us (they commit serially, each taking a
// version). 6 covers realistic SMS contention with headroom; beyond it we fall back to a
// last-write-wins upsert of the already-merged messages.
const SAVE_MAX_ATTEMPTS = 6;

export async function saveConversation(fromNumber, toNumber, convo, clientId) {
  // Legacy full-row upsert — the safety net (no CAS). Used when the column is missing,
  // on unexpected errors, or after exhausting CAS attempts.
  const legacyUpsert = async () => {
    const row = buildConversationRow(fromNumber, toNumber, convo, clientId);
    const { error } = await supabase.from("conversations").upsert(row, { onConflict: "from_number,to_number" });
    if (error && /conversation_type/i.test(error.message ?? "")) {
      delete row.conversation_type;
      await supabase.from("conversations").upsert(row, { onConflict: "from_number,to_number" });
    }
  };

  let expectedVersion = Number.isInteger(convo._lockVersion) ? convo._lockVersion : null;
  // Messages THIS turn added — fixed for the life of the save (computed once, by identity,
  // before any merge mutates convo.messages). Reused on every retry so N-way contention
  // can't drop them. After a lost race we re-merge them onto the winner's latest history.
  const myNewMessages = diffNewMessages(convo.messages, convo._loadedMessages);

  for (let attempt = 1; attempt <= SAVE_MAX_ATTEMPTS; attempt++) {
    const row = buildConversationRow(fromNumber, toNumber, convo, clientId);

    if (expectedVersion == null) {
      // No row loaded → INSERT a fresh one at version 0.
      row.lock_version = 0;
      const { error } = await supabase.from("conversations").insert(row);
      if (!error) { convo._lockVersion = 0; return; }
      if (isMissingColumnError(error, "lock_version")) return legacyUpsert();
      if (/conversation_type/i.test(error.message ?? "")) { delete row.conversation_type; const r2 = await supabase.from("conversations").insert(row); if (!r2.error) { convo._lockVersion = 0; return; } }
      // Lost the insert race (row already exists) → switch to the CAS/merge path.
      if (classifyClaimResult(error) === "duplicate") {
        const fresh = await reloadConversationVersion(fromNumber, toNumber);
        if (fresh) {
          convo.messages = mergeConversationMessages(fresh.messages, myNewMessages);
          expectedVersion = fresh.lock_version ?? 0;
          continue;
        }
      }
      console.error("[CONVO] insert failed, falling back to upsert:", error.message);
      return legacyUpsert();
    }

    // CAS UPDATE: only succeeds if no one bumped the version since we read it.
    row.lock_version = expectedVersion + 1;
    const { data, error } = await supabase
      .from("conversations")
      .update(row)
      .eq("from_number", fromNumber)
      .eq("to_number", toNumber)
      .eq("lock_version", expectedVersion)
      .select("lock_version");

    if (error) {
      if (isMissingColumnError(error, "lock_version")) return legacyUpsert();
      if (/conversation_type/i.test(error.message ?? "")) {
        delete row.conversation_type;
        const r2 = await supabase.from("conversations").update(row)
          .eq("from_number", fromNumber).eq("to_number", toNumber).eq("lock_version", expectedVersion).select("lock_version");
        if (!r2.error && r2.data?.length === 1) { convo._lockVersion = row.lock_version; return; }
      }
      console.error("[CONVO] CAS update error, falling back to upsert:", error.message);
      return legacyUpsert();
    }

    if (data && data.length === 1) {
      // Won the CAS — our version is now persisted.
      convo._lockVersion = row.lock_version;
      return;
    }

    // 0 rows updated → someone else bumped the version (or the row vanished).
    const fresh = await reloadConversationVersion(fromNumber, toNumber);
    if (!fresh) { expectedVersion = null; continue; } // row gone → re-insert next loop
    convo.messages = mergeConversationMessages(fresh.messages, myNewMessages);
    expectedVersion = fresh.lock_version ?? 0;
  }

  // Exhausted CAS retries (sustained contention) → last-ditch upsert so the turn persists.
  console.warn(`[CONVO] CAS exhausted for ${fromNumber}/${toNumber}, last-write-wins upsert`);
  return legacyUpsert();
}

// Re-read just the version + messages for a merge/retry. Returns null if the row is gone.
async function reloadConversationVersion(fromNumber, toNumber) {
  const { data } = await supabase
    .from("conversations")
    .select("lock_version, messages")
    .eq("from_number", fromNumber)
    .eq("to_number", toNumber)
    .single();
  return data ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// INBOUND IDEMPOTENCY (P0-4) — dedup Twilio webhook retries by MessageSid
// ─────────────────────────────────────────────────────────────────────────────

// Pure classifier for the result of the claim INSERT. Exported for tests.
//   no error            → "fresh"      (first time — process it)
//   unique violation    → "duplicate"  (Twilio retry — drop it)
//   any other DB error  → "error"      (fail open — process, never blackhole a guest)
export function classifyClaimResult(error) {
  if (!error) return "fresh";
  if (error.code === "23505" || /duplicate|unique/i.test(error.message ?? "")) return "duplicate";
  return "error";
}

// Atomically claim an inbound MessageSid. Returns true if this call should process
// the message (first time, or fail-open on DB error), false if it's a retry to drop.
export async function claimInboundMessage(messageSid) {
  if (!messageSid) return true; // no SID (non-Twilio caller) → process
  const { error } = await supabase.from("processed_messages").insert({ message_sid: messageSid });
  const result = classifyClaimResult(error);
  if (result === "error") {
    console.error("[SMS] MessageSid claim error (processing anyway):", error.message);
  }
  return result !== "duplicate";
}

// ─────────────────────────────────────────────────────────────────────────────
// CLAUDE CALL — Phase 11.4: delegates to callClaudeForChannel (messageEngine.js)
// Kept as a thin wrapper so all existing call sites in the SMS handler stay
// unchanged. New channels call callClaudeForChannel directly.
// ─────────────────────────────────────────────────────────────────────────────
export async function getClaudeReply(convo, client, season, knowledgeContext, extraInstruction, maxLength = 320) {
  return callClaudeForChannel(anthropic, convo, client, season, knowledgeContext, extraInstruction, "sms", maxLength);
}

// ─────────────────────────────────────────────────────────────────────────────
// SMS WEBHOOK — Twilio calls this on every inbound text
// Processing order is intentional — do not reorder.
// ─────────────────────────────────────────────────────────────────────────────
// P0-1: validateTwilioSignature runs first so forged requests are rejected with
// 403 before consuming rate-limit budget or reaching the handler. Bypassed in
// TEST_MODE and for authenticated UI/console requests (see twilioSignature.js).
app.post("/sms", validateTwilioSignature, ipLimiter, phoneRateLimit, (req, res) => handleSmsRequest(req, res));

// ─────────────────────────────────────────────────────────────────────────────
// VOICE AI WEBHOOKS — Twilio Voice
// Phase 1: answer → forward (in hours + E.164 target) or voicemail.
// Phase 2: conversational AI receptionist (/voice/respond) when a client's
//   voice_agents.ai_enabled is true — speech in, Claude answers from the KB,
//   transfers only when needed.
// Same P0-1 signature guard as /sms (Twilio signs voice callbacks too). Handlers
// always respond with valid TwiML so a call is never dropped.
// ─────────────────────────────────────────────────────────────────────────────
const voiceDeps = {
  resolveClient,
  resolveClientById,
  supabase,
  anthropic,
  getKnowledgeContext,
  twilioClient,   // Phase 3: missed-call recovery SMS
  saveLead,       // Phase 3: log voice calls as leads
  getConversation, // track call + recovery text in the conversation thread
  saveConversation,
  baseUrl: process.env.PUBLIC_BASE_URL || null,
};
app.post("/voice/incoming",  validateTwilioSignature, ipLimiter, (req, res) => handleVoiceIncoming(req, res, voiceDeps));
app.post("/voice/respond",   validateTwilioSignature, (req, res) => handleVoiceRespond(req, res, voiceDeps));
app.post("/voice/status",    validateTwilioSignature, (req, res) => handleVoiceStatus(req, res, voiceDeps));
app.post("/voice/recording", validateTwilioSignature, (req, res) => handleVoiceRecording(req, res, voiceDeps));

// ─────────────────────────────────────────────────────────────────────────────
// RESET — TEST_MODE only
// ─────────────────────────────────────────────────────────────────────────────
app.post("/reset", async (req, res) => {
  if (process.env.TEST_MODE !== "true" && !isUiReq(req)) {
    return res.status(403).json({ error: "Unauthorized" });
  }
  const from = req.body.from;
  if (from) {
    await supabase.from("conversations").delete().eq("from_number", from);
    res.json({ cleared: from });
  } else {
    await supabase.from("conversations").delete().neq("from_number", "");
    res.json({ cleared: "all" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// WEB CHAT — Phase 11: embed widget API
// Public (no auth) — rate-limited by IP limiter above.
// ─────────────────────────────────────────────────────────────────────────────

// Serve the embed script publicly (no auth required — it's meant to be embedded)
const __uiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
app.get("/embed.js", (_req, res) => {
  res.set("Content-Type", "application/javascript");
  res.set("Cache-Control", "public, max-age=300"); // 5-min CDN cache
  res.sendFile(path.join(__uiDir, "embed.js"));
});

// ─── Email Marketing: one-click unsubscribe (CAN-SPAM) ──────────────────────
// Public route — no portal auth. Linked from every marketing email footer.
// Outbound API (Google Apps Script etc.) — Bearer OUTBOUND_API_KEY; see outboundApi.js.
if (crmSupabase) {
  const outboundLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false, skip: () => process.env.TEST_MODE === "true" });
  app.use("/api/v1", outboundLimiter, buildOutboundRouter({
    crm: crmSupabase, db1: supabase,
    getClient: async (id) => getRuntimeClientConfig(resolveClientById(id), supabase),
    processDeps: defaultQueueDeps,
  }));
}
app.get("/email/unsubscribe/:token", handleEmailUnsubscribeConfirm);
app.post("/email/unsubscribe/:token", (req, res) => handleEmailUnsubscribe(req, res, crmSupabase));

// ─── Email Marketing: open + click tracking (signed links; see emailTracking.js) ─
// Public — linked from every tracked marketing email. Generous limit: one corporate mail scanner can open
// every link of a send at once, and a 429 on a click would strand a real person.
const trackLimiter = rateLimit({ windowMs: 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false, skip: () => process.env.TEST_MODE === "true" });
app.get("/e/c/:sendId/:sig", trackLimiter, (req, res) => handleTrackClick(req, res, { crm: crmSupabase }));
app.get("/e/o/:sendId/:sig", trackLimiter, (req, res) => handleTrackOpen(req, res, { crm: crmSupabase }));

// ─── Sprint 5: partner activity click tracker ───────────────────────────────
// 302 redirect to the partner's booking_url and fire-and-forget log to web_events.
// Params: id=<partner_activities.id>  s=<session_id?>  c=<channel?>
app.get("/track/partner", async (req, res) => {
  const id        = String(req.query.id ?? "").trim();
  const sessionId = req.query.s ? String(req.query.s) : null;
  const channel   = req.query.c ? String(req.query.c) : "sms";
  if (!id) return res.status(400).send("missing id");

  try {
    const { data: partner } = await supabase
      .from("partner_activities")
      .select("id, client_id, booking_url, partner_name, activity_name, enabled")
      .eq("id", id)
      .maybeSingle();

    if (!partner || !partner.enabled || !partner.booking_url) {
      return res.status(404).send("partner not found");
    }

    // Fire-and-forget event log — never block the redirect
    supabase.from("web_events").insert({
      client_id:  partner.client_id,
      session_id: sessionId,
      channel,
      page_url:   partner.booking_url,
      event_type: "partner_link_clicked",
      metadata:   {
        partner_id:    partner.id,
        partner_name:  partner.partner_name,
        activity_name: partner.activity_name,
      },
    }).then().catch(() => {});

    return res.redirect(302, partner.booking_url);
  } catch (err) {
    console.error("[TRACK/PARTNER] error:", err.message);
    return res.status(500).send("redirect failed");
  }
});

// Public config endpoint: returns non-secret client config for the widget.
// Phase 11.2: fetches embed_config row so widget gets full customization.
// CORS preflight for embed widget (runs on third-party sites)
app.options("/web/config/:clientId", (req, res) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET");
  res.end();
});
app.options("/web/chat", (req, res) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "POST");
  res.header("Access-Control-Allow-Headers", "Content-Type");
  res.end();
});

app.get("/web/config/:clientId", ipLimiter, async (req, res) => {
  res.header("Access-Control-Allow-Origin", "*");
  const { clientId } = req.params;
  let client = resolveClientById(clientId);
  if (!client) return res.status(404).json({ error: "Client not found" });
  try { client = await getRuntimeClientConfig(client, supabase); } catch { /* use static */ }
  let embedConfig = null;
  try {
    const { data } = await supabase.from("embed_config").select("*").eq("client_id", clientId).maybeSingle();
    embedConfig = data ?? null;
  } catch { /* no embed_config table yet — use defaults */ }
  return res.json(getWebClientConfig(client, embedConfig));
});

// Web chat message handler: same bot logic as SMS, JSON transport
app.post("/web/chat", ipLimiter, async (req, res) => {
  res.header("Access-Control-Allow-Origin", "*");
  const { clientId, sessionId, message, pageHint, pageUrl } = req.body ?? {};
  if (!clientId || !sessionId || !message?.trim()) {
    return res.status(400).json({ error: "clientId, sessionId, and message are required" });
  }

  let client = resolveClientById(clientId);
  if (!client) return res.status(404).json({ error: "Client not found" });

  try {
    client = await getRuntimeClientConfig(client, supabase);
  } catch { /* use static config */ }

  // Channel toggle: if client explicitly disables web chat, reject gracefully
  if (client.enableWebchat === false) {
    return res.status(403).json({ error: "Web chat is not enabled for this client." });
  }

  // Ensure session row exists (fire-and-forget)
  createWebSession(supabase, clientId, sessionId).catch(() => {});

  try {
    const result = await sendMessageWeb(supabase, anthropic, client, sessionId, message.trim(), {
      pageHint: pageHint ?? null,
      pageUrl:  pageUrl  ?? null,
      crmSupabase,
    });

    // Phase 11.8: Web→SMS bridge — send context SMS if visitor provided a phone number
    if (result?.bridgePhone && process.env.TEST_MODE !== "true") {
      const smsFrom = client.inboundPhones?.[0];
      if (smsFrom && twilioClient) {
        twilioClient.messages.create({
          body: result.bridgePhone.message,
          from: smsFrom,
          to:   result.bridgePhone.phone,
        }).catch((err) => console.error("[CROSS_CHANNEL] Web→SMS bridge Twilio error:", err.message));
      }
    }

    // Phase 7: include channel in debug output so widget can surface it
    if (result && !result.debug) {
      result.debug = {
        channel:   "web",
        clientId,
        intent:    null,
        agent:     null,
        action:    null,
        context:   null,
        ownerMode: false,
      };
    }
    return res.json(result);
  } catch (err) {
    console.error("[WEB_CHAT] sendMessageWeb error:", err.message);
    return res.status(500).json({ error: "Bot error", reply: "Sorry, I ran into an issue. Please try again in a moment!" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// INTERNAL TEST UI — TEST_MODE only
// Browser-based QA console. Run with: npm run ui
// ─────────────────────────────────────────────────────────────────────────────
// ── Public operator dashboard (no auth — share token validates) ──────────────
// Registered BEFORE the requireUiAccess wall on /public so token-based access
// works without UI_SECRET. The HTML page itself loads no sensitive data; the
// API routes resolve the token in publicOperations.js before returning data.
app.get("/public/api/operator-dashboard/:token/summary",        (req, res) => handlePublicSummary(req, res, supabase, crmSupabase));
app.get("/public/api/operator-dashboard/:token/bookings",       (req, res) => handlePublicBookings(req, res, supabase, crmSupabase));
app.get("/public/api/operator-dashboard/:token/tomorrow-prep",  (req, res) => handlePublicTomorrowPrep(req, res, supabase, crmSupabase));
app.get("/public/api/operator-dashboard/:token/guides",         (req, res) => handlePublicGuides(req, res, supabase, crmSupabase));
app.get("/public/api/operator-dashboard/:token/analytics",      (req, res) => handlePublicAnalytics(req, res, supabase, crmSupabase));
app.get("/public/api/operator-dashboard/:token/revenue",        (req, res) => handlePublicRevenue(req, res, supabase, crmSupabase));
app.get("/public/api/operator-dashboard/:token/forecast",       (req, res) => handlePublicForecast(req, res, supabase, crmSupabase));
app.get("/public/operator-dashboard/:token",                    (_req, res) => res.sendFile(path.join(__uiDir, "operator-dashboard.html")));

app.use("/public", requireUiAccess, express.static(__uiDir));
app.get("/ui", requireUiAccess, (_req, res) => res.sendFile(path.join(__uiDir, "ui.html")));

// Session state — used by UI inspector panel
app.get("/internal/session", requireUiAccess, async (req, res) => {
  const { from } = req.query;
  if (!from) return res.json(null);
  const { data } = await supabase
    .from("conversations")
    .select("messages, booking_step, booking_data, handoff, consecutive_frustrated, session_type")
    .eq("from_number", from)
    .maybeSingle();
  res.json(data ?? null);
});

// Preset test scenarios
app.get("/internal/scenarios", requireUiAccess, (_req, res) => {
  res.json([
    { id: "greeting",    label: "New guest greeting",        steps: ["hey"] },
    { id: "snow",        label: "Snow conditions",           steps: ["hey", "how much snow is up there?"] },
    { id: "avalanche",   label: "Avalanche forecast",        steps: ["hey", "what's the avalanche forecast?"] },
    { id: "weather",     label: "Weather forecast",          steps: ["hey", "what's the weather like?"] },
    { id: "beginner",    label: "Beginner booking",          steps: ["hey", "I want to book a snowmobile tour — first timer"] },
    { id: "experienced", label: "Experienced rider",         steps: ["hey", "I'm experienced, looking for advanced backcountry"] },
    { id: "group",       label: "Group handoff (7 people)",  steps: ["hey", "we have a group of 7, can we all book together?"] },
    { id: "handoff",     label: "Explicit handoff",          steps: ["hey", "I want to speak to a real person"] },
    { id: "sentiment",   label: "Sentiment escalation",      steps: ["hey", "this is terrible service", "worst experience ever"] },
    { id: "rzr",         label: "RZR summer inquiry",        steps: ["hey", "we want to rent a RZR for the day, where should we ride?"] },
    { id: "demo",        label: "DEMO trigger",              steps: ["DEMO"] },
    { id: "summitdemo",  label: "SUMMITDEMO trigger",        steps: ["SUMMITDEMO"] },
    { id: "stop",        label: "STOP opt-out",              steps: ["hey", "STOP"] },
    { id: "owner_report",  label: "Owner: report query",     steps: ["give me this week's booking stats"] },
    { id: "owner_campaign",label: "Owner: campaign prompt",  steps: ["send a promo to all customers"] },
  ]);
});

// Preview: build the exact text that would be sent — uses real production builders
// POST body: { type: "confirmation"|"followup"|"cancellation", booking: {...} }
app.post("/internal/preview", requireUiAccess, (req, res) => {
  const { type, booking } = req.body;
  let text;
  if (type === "confirmation")  text = buildConfirmationText(booking);
  else if (type === "followup") text = buildFollowUpText(booking);
  else if (type === "cancellation") text = buildCancellationText(booking);
  else return res.status(400).json({ error: "Unknown preview type" });
  res.json({ text, chars: text.length, texts: Math.ceil(text.length / 160) });
});

// Server info — UI reads this to know the phone number and season
app.get("/internal/info", requireUiAccess, (_req, res) => {
  const toPhone = process.env.TWILIO_PHONE_NUMBER || "+18668906657";
  const uiClient = resolveClient(toPhone);
  res.json({
    toPhone,
    season:     getCurrentSeason(),
    testMode:   process.env.TEST_MODE === "true",
    clientName: uiClient.name,
    clientId:   uiClient.id,
  });
});

// All configured clients (static + DB-backed) — used by UI client selector
app.get("/internal/clients", requireUiAccess, (_req, res) => {
  res.json(
    Object.values(getAllClients()).map((c) => ({
      id:             c.id,
      name:           c.name,
      botName:        c.botName,
      toPhone:        c.inboundPhones[0] ?? null,
      bookingMode:    c.bookingMode,
      tier:           c.tier ?? null,
      isDemo:         c.isDemo ?? false,
      ownerPhone:     c.ownerPhone ?? null,
      operatorPhones: c.operatorPhones ?? [],
    }))
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN LEADS — Internal lead management API (protected by UI_SECRET)
// ─────────────────────────────────────────────────────────────────────────────
app.get("/admin/leads/summary", requireUiAccess, (req, res) => handleLeadsSummary(req, res, supabase));
app.get("/admin/leads",         requireUiAccess, (req, res) => handleListLeads(req, res, supabase));
app.get("/admin/leads/:id",     requireUiAccess, (req, res) => handleGetLead(req, res, supabase));
app.patch("/admin/leads/:id",   requireUiAccess, (req, res) => handleUpdateLead(req, res, supabase));

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN SCHEDULED MESSAGES — Follow-up queue visibility (protected by UI_SECRET)
// ─────────────────────────────────────────────────────────────────────────────
app.get("/admin/scheduled-messages", requireUiAccess, (req, res) => handleListScheduledMessages(req, res, supabase));

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN DEMO ANALYTICS — Funnel event tracking (protected by UI_SECRET)
// ─────────────────────────────────────────────────────────────────────────────
app.get("/admin/demo-analytics/summary", requireUiAccess, (req, res) => handleDemoAnalyticsSummary(req, res, supabase));
app.get("/admin/demo-analytics/events",  requireUiAccess, (req, res) => handleDemoAnalyticsEvents(req, res, supabase));

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN CLIENTS — Client provisioning API (protected by UI_SECRET)
// ─────────────────────────────────────────────────────────────────────────────
// ── Operator briefing admin endpoints ────────────────────────────────────────
app.post("/admin/trigger-operator-briefing", requireUiAccess, async (req, res) => {
  const clientId = req.body?.client_id ?? req.query.client_id;
  if (!clientId) return res.status(400).json({ error: "client_id required" });
  const client = getAllClients()[clientId];
  if (!client)  return res.status(404).json({ error: `Client '${clientId}' not found` });
  try {
    const result = await sendOperatorBriefing(client, supabase, twilioClient);
    res.json({ success: result.success, client_id: clientId, preview: result.preview, sent: result.sent ?? false, chars: result.chars ?? 0 });
  } catch (err) {
    console.error("[BRIEFING] Trigger failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get("/admin/operator-briefings", requireUiAccess, async (req, res) => {
  const clientId = req.query.client_id;
  if (!clientId) return res.status(400).json({ error: "client_id required" });
  try {
    const { data, error } = await supabase
      .from("operator_briefings")
      .select("*")
      .eq("client_id", clientId)
      .order("sent_at", { ascending: false })
      .limit(10);
    if (error) throw error;
    res.json({ briefings: data ?? [] });
  } catch (err) {
    res.status(503).json({ error: "DB unavailable: " + err.message });
  }
});

app.get("/admin/clients",       requireUiAccess, (req, res) => handleListClients(req, res));
app.get("/admin/clients/:id",   requireUiAccess, (req, res) => handleGetClient(req, res));
app.post("/admin/clients",      requireUiAccess, (req, res) => handleCreateClient(req, res, supabase));
app.patch("/admin/clients/:id", requireUiAccess, (req, res) => handleUpdateClient(req, res, supabase));

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN CAMPAIGNS — Campaign engine (protected by UI_SECRET)
// Requires db1_campaigns.sql migration to have been run in Supabase DB1.
// ─────────────────────────────────────────────────────────────────────────────
app.post("/admin/campaigns",              requireUiAccess, (req, res) => handleCreateCampaign(req, res, supabase));
app.get("/admin/campaigns",               requireUiAccess, (req, res) => handleListCampaigns(req, res, supabase));
app.get("/admin/campaigns/:id",           requireUiAccess, (req, res) => handleGetCampaign(req, res, supabase));
app.patch("/admin/campaigns/:id",         requireUiAccess, (req, res) => handleUpdateCampaign(req, res, supabase));
app.post("/admin/campaigns/:id/send",     requireUiAccess, (req, res) => handleSendCampaign(req, res, supabase, crmSupabase));
app.post("/admin/simulate-event",         requireUiAccess, (req, res) => handleSimulateEvent(req, res, supabase, crmSupabase));

// ─────────────────────────────────────────────────────────────────────────────
// CLIENT PORTAL (Chunk 10)
//
// Auth: Supabase JWT (Bearer token) — separate from the UI_SECRET admin system.
// Requires: db1_portal.sql migration + SUPABASE_ANON_KEY env var.
//
// Portal users are created via POST /admin/portal-users (UI_SECRET protected).
// Roles: internal_admin (any client) | client_user (own client only).
// ─────────────────────────────────────────────────────────────────────────────

// Public config — Supabase anon key for client-side auth init (safe to expose)
app.get("/portal/config", (_req, res) => {
  res.json({
    supabaseUrl:     process.env.SUPABASE_URL     ?? null,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? null,
  });
});

// Portal static pages (no auth — frontend handles JWT redirect)
app.get("/portal",           (_req, res) => res.redirect("/portal/login"));
app.get("/portal/login",     (_req, res) => res.sendFile(path.join(__uiDir, "portal-login.html")));
// Old section URLs redirect to their new tab locations
app.get('/portal/bot-config',     (_req, res) => res.redirect(302, '/portal/settings?tab=bot'));
app.get('/portal/booking-config', (_req, res) => res.redirect(302, '/portal/settings'));
app.get('/portal/website-embed',  (_req, res) => res.redirect(302, '/portal/settings?tab=embed'));
app.get('/portal/attribution',    (_req, res) => res.redirect(302, '/portal/analytics?tab=traffic'));

// Sprint 7 — self-serve onboarding polling page (separate from portal SPA
// because the user has no client_id assigned yet)
app.get("/portal/onboarding",     (_req, res) => res.sendFile(path.join(__uiDir, "portal-onboarding.html")));

// Portal invite acceptance — public, no auth (serves portal-accept.html)
// Must be registered BEFORE the /portal/:section catch-all below — Express
// matches routes in registration order, so /portal/:section would otherwise
// swallow /portal/invite (matches any single path segment) and serve the
// full portal.html SPA instead of the password-creation page, which then
// bounces an unauthenticated visitor to /portal/login. (Found 2026-07-06:
// every invite link was silently hitting this instead of the accept page.)
app.get("/portal/invite",             (_req, res) => res.sendFile(path.join(__uiDir, "portal-accept.html")));
app.get("/portal/api/invite-info",    (req, res) => handleInviteInfo(req, res, supabase));
app.post("/portal/api/accept-invite", (req, res) => handleAcceptInvite(req, res, supabase));

// Catch-all for portal SPA sub-paths (dashboard, leads, campaigns, analytics,
// settings, conversations, knowledge, integrations, messaging, users, clients, etc.)
// login/onboarding/invite have their own routes above and match first.
app.get("/portal/:section", (_req, res) => res.sendFile(path.join(__uiDir, "portal.html")));

// Portal API — all require valid Supabase JWT
app.get(  "/portal/api/me",                  requirePortalAuth, (req, res) => handlePortalMe(req, res));
app.get(  "/portal/api/clients",             requirePortalAuth, (req, res) => handlePortalClients(req, res));
app.post( "/portal/api/clients",             requirePortalAuth, (req, res) => handlePortalCreateClient(req, res, supabase));
app.patch("/portal/api/clients/:id",         requirePortalAuth, (req, res) => handlePortalUpdateClient(req, res, supabase));
app.get(  "/portal/api/dashboard",                        requirePortalAuth, (req, res) => handlePortalDashboard(req, res, supabase));
app.post( "/portal/api/dashboard/dismiss-checklist",     requirePortalAuth, (req, res) => handleDismissChecklist(req, res, supabase));
app.get(  "/portal/api/dashboard/widgets",              requirePortalAuth, (req, res) => handlePortalDashboardWidgets(req, res, supabase, crmSupabase));
app.put(  "/portal/api/dashboard/layout",               requirePortalAuth, (req, res) => handlePortalSaveDashboardLayout(req, res, supabase));
app.get(  "/portal/api/work-orders",                    requirePortalAuth, (req, res) => handlePortalWorkOrders(req, res, supabase, crmSupabase));
app.get(  "/portal/api/leads",               requirePortalAuth, (req, res) => handlePortalLeads(req, res, supabase));
app.patch("/portal/api/leads/:id",           requirePortalAuth, (req, res) => handlePortalUpdateLead(req, res, supabase));
app.post( "/portal/api/leads/:id/suggest",   requirePortalAuth, (req, res) => handleSuggestLeadFollowup(req, res, supabase, crmSupabase, anthropic));
app.get(  "/portal/api/campaigns",                  requirePortalAuth, (req, res) => handlePortalCampaigns(req, res, supabase));
app.post( "/portal/api/campaigns",                  requirePortalAuth, (req, res) => handlePortalCreateCampaign(req, res, supabase));
app.get(  "/portal/api/campaigns/audience-preview", requirePortalAuth, (req, res) => handlePortalAudiencePreview(req, res, supabase, crmSupabase));
app.get(  "/portal/api/campaigns/:id",              requirePortalAuth, (req, res) => handlePortalGetCampaign(req, res, supabase));
app.patch("/portal/api/campaigns/:id",              requirePortalAuth, (req, res) => handlePortalUpdateCampaign(req, res, supabase));
app.post( "/portal/api/campaigns/:id/send",         requirePortalAuth, (req, res) => handlePortalSendCampaign(req, res, supabase, crmSupabase));
app.delete("/portal/api/campaigns",                 requirePortalAuth, (req, res) => handlePortalBulkDeleteCampaigns(req, res, supabase));
app.delete("/portal/api/campaigns/:id",             requirePortalAuth, (req, res) => handlePortalDeleteCampaign(req, res, supabase));
app.get(  "/portal/api/email-campaigns/templates",         requirePortalAuth, (req, res) => handlePortalEmailTemplates(req, res));
app.get(  "/portal/api/email-campaigns/audience-preview",  requirePortalAuth, (req, res) => handlePortalEmailAudiencePreview(req, res, supabase, crmSupabase));
app.get(  "/portal/api/email-campaigns",                   requirePortalAuth, (req, res) => handlePortalEmailCampaigns(req, res, supabase));
app.post( "/portal/api/email-campaigns",                   requirePortalAuth, (req, res) => handlePortalCreateEmailCampaign(req, res, supabase));
app.get(  "/portal/api/email-campaigns/:id",               requirePortalAuth, (req, res) => handlePortalGetEmailCampaign(req, res, supabase));
app.patch("/portal/api/email-campaigns/:id",               requirePortalAuth, (req, res) => handlePortalUpdateEmailCampaign(req, res, supabase));
app.delete("/portal/api/email-campaigns/:id",              requirePortalAuth, (req, res) => handlePortalDeleteEmailCampaign(req, res, supabase));
app.post( "/portal/api/email-campaigns/:id/preview",       requirePortalAuth, (req, res) => handlePortalPreviewEmailCampaign(req, res, supabase));
app.post( "/portal/api/email-campaigns/:id/send-test",     requirePortalAuth, (req, res) => handlePortalSendTestEmailCampaign(req, res, supabase));
app.get(  "/portal/api/email-domain",                requirePortalAuth, (req, res) => handlePortalGetEmailDomain(req, res, supabase));
app.post( "/portal/api/email-domain",                requirePortalAuth, (req, res) => handlePortalCreateEmailDomain(req, res, supabase));
app.post( "/portal/api/email-domain/verify",         requirePortalAuth, (req, res) => handlePortalVerifyEmailDomain(req, res, supabase));
app.delete("/portal/api/email-domain",               requirePortalAuth, (req, res) => handlePortalDeleteEmailDomain(req, res, supabase));
app.get(  "/portal/api/analytics",           requirePortalAuth, (req, res) => handlePortalAnalytics(req, res, supabase));
app.get(  "/portal/api/settings",            requirePortalAuth, (req, res) => handlePortalSettings(req, res, supabase));
app.patch("/portal/api/settings",            requirePortalAuth, (req, res) => handlePortalUpdateSettings(req, res, supabase));
app.post( "/portal/api/settings/preview-opener", requirePortalAuth, (req, res) => handlePortalPreviewOpener(req, res, supabase));
app.get(  "/portal/api/settings/usage",      requirePortalAuth, (req, res) => handlePortalUsage(req, res, supabase));
// Scrape sources CRUD
app.get(   "/portal/api/scrape-sources",         requirePortalAuth, (req, res) => handlePortalScrapeSources(req, res, supabase));
app.post(  "/portal/api/scrape-sources",         requirePortalAuth, (req, res) => handlePortalCreateScrapeSource(req, res, supabase));
app.patch( "/portal/api/scrape-sources/:id",     requirePortalAuth, (req, res) => handlePortalUpdateScrapeSource(req, res, supabase));
app.delete("/portal/api/scrape-sources/:id",     requirePortalAuth, (req, res) => handlePortalDeleteScrapeSource(req, res, supabase));
// Booking options CRUD
app.get(   "/portal/api/booking-options",        requirePortalAuth, (req, res) => handlePortalBookingOptions(req, res, supabase));
app.post(  "/portal/api/booking-options",        requirePortalAuth, (req, res) => handlePortalCreateBookingOption(req, res, supabase));
app.patch( "/portal/api/booking-options/:id",    requirePortalAuth, (req, res) => handlePortalUpdateBookingOption(req, res, supabase));
app.delete("/portal/api/booking-options/:id",    requirePortalAuth, (req, res) => handlePortalDeleteBookingOption(req, res, supabase));

// Sprint 5: partner activities CRUD + analytics
app.get(   "/portal/api/partners/analytics",     requirePortalAuth, (req, res) => handlePortalPartnerAnalytics(req, res, supabase));
app.get(   "/portal/api/partners",               requirePortalAuth, (req, res) => handlePortalPartners(req, res, supabase));
app.post(  "/portal/api/partners",               requirePortalAuth, (req, res) => handlePortalCreatePartner(req, res, supabase));
app.patch( "/portal/api/partners/:id",           requirePortalAuth, (req, res) => handlePortalUpdatePartner(req, res, supabase));
app.delete("/portal/api/partners/:id",           requirePortalAuth, (req, res) => handlePortalDeletePartner(req, res, supabase));

// ── Voice AI — call log + dashboard counters + editable agent config ─────────
app.get(   "/portal/api/voice/calls",              requirePortalAuth, (req, res) => handlePortalVoiceCalls(req, res, supabase, resolvePortalClientId));
app.get(   "/portal/api/voice/config",             requirePortalAuth, (req, res) => handlePortalVoiceConfig(req, res, supabase, resolvePortalClientId));
app.patch( "/portal/api/voice/config",             requirePortalAuth, (req, res) => handlePortalUpdateVoiceConfig(req, res, supabase, resolvePortalClientId));
app.get(   "/portal/api/voice/spam",               requirePortalAuth, (req, res) => handlePortalVoiceSpam(req, res, supabase, resolvePortalClientId));

// ── Operator phones (Sprint C) ─────────────────────────────────────────────
app.get(   "/portal/api/operator-phones",          requirePortalAuth, (req, res) => handlePortalOperatorPhones(req, res, supabase));
app.post(  "/portal/api/operator-phones",          requirePortalAuth, (req, res) => handlePortalCreateOperatorPhone(req, res, supabase));
app.patch( "/portal/api/operator-phones/:id",      requirePortalAuth, (req, res) => handlePortalUpdateOperatorPhone(req, res, supabase));
app.delete("/portal/api/operator-phones/:id",      requirePortalAuth, (req, res) => handlePortalDeleteOperatorPhone(req, res, supabase));
app.post(  "/portal/api/operator-phones/:id/test", requirePortalAuth, (req, res) => handlePortalTestOperatorPhone(req, res, supabase, twilioClient, crmSupabase));
app.get(   "/portal/api/operator/preview-briefing", requirePortalAuth, (req, res) => handlePortalPreviewBriefing(req, res, supabase, crmSupabase));
// Operations dashboard (Phase 1 — read-only)
app.get(   "/portal/api/operations/summary",                  requirePortalAuth, (req, res) => handleOperationsSummary(req, res, supabase, crmSupabase));
app.get(   "/portal/api/operations/bookings",                 requirePortalAuth, (req, res) => handleOperationsBookings(req, res, supabase, crmSupabase));
app.get(   "/portal/api/operations/bookings/:pk",             requirePortalAuth, (req, res) => handleOperationsBookingDetail(req, res, supabase, crmSupabase));
// Operations dashboard (Phase 2 — actions + aggregations)
app.get(   "/portal/api/operations/tomorrow-prep",            requirePortalAuth, (req, res) => handleOperationsTomorrowPrep(req, res, supabase, crmSupabase));
app.get(   "/portal/api/operations/guides",                   requirePortalAuth, (req, res) => handleOperationsGuides(req, res, supabase, crmSupabase));
app.post(  "/portal/api/operations/bookings/:pk/check-in",    requirePortalAuth, (req, res) => handleOperationsCheckIn(req, res, supabase, crmSupabase));
app.post(  "/portal/api/operations/bookings/:pk/waiver",      requirePortalAuth, (req, res) => handleOperationsWaiver(req, res, supabase, crmSupabase));
app.post(  "/portal/api/operations/bookings/:pk/note",        requirePortalAuth, (req, res) => handleOperationsNote(req, res, supabase, crmSupabase));
app.post(  "/portal/api/operations/bookings/:pk/guide",       requirePortalAuth, (req, res) => handleOperationsGuide(req, res, supabase, crmSupabase));
app.post(  "/portal/api/operations/bookings/:pk/prep",        requirePortalAuth, (req, res) => handleOperationsPrep(req, res, supabase, crmSupabase));
// Operations dashboard (Phase 3 — share links + analytics)
app.get(   "/portal/api/operations/analytics",                requirePortalAuth, (req, res) => handleOperationsAnalytics(req, res, supabase, crmSupabase));
app.get(   "/portal/api/operations/revenue",                  requirePortalAuth, (req, res) => handleOperationsRevenue(req, res, supabase, crmSupabase));
app.get(   "/portal/api/operations/forecast",                 requirePortalAuth, (req, res) => handleOperationsForecast(req, res, supabase, crmSupabase));
app.get(   "/portal/api/operations/filter-options",           requirePortalAuth, (req, res) => handleOperationsFilterOptions(req, res, supabase, crmSupabase));
app.get(   "/portal/api/operations/intelligence",             requirePortalAuth, (req, res) => handleOperationsIntelligence(req, res, supabase, crmSupabase));
app.get(   "/portal/api/operations/ai-insights",              requirePortalAuth, (req, res) => handleOperationsAiInsights(req, res, supabase, crmSupabase, anthropic));
app.post(  "/portal/api/operations/ai-insights/refresh",      requirePortalAuth, (req, res) => handleOperationsAiInsights(req, res, supabase, crmSupabase, anthropic));
app.get(   "/portal/api/operations/share-links",              requirePortalAuth, (req, res) => handleListShareLinks(req, res, supabase));
app.post(  "/portal/api/operations/share-links",              requirePortalAuth, (req, res) => handleCreateShareLink(req, res, supabase));
app.delete("/portal/api/operations/share-links/:id",          requirePortalAuth, (req, res) => handleRevokeShareLink(req, res, supabase));
// (Public operator dashboard is registered earlier — before requireUiAccess —
//  so the no-auth share token flow isn't intercepted by the UI_SECRET wall.)
// Crawler pages + manual trigger
app.get( "/portal/api/crawl-pages",   requirePortalAuth, (req, res) => handlePortalCrawlPages(req, res, supabase));
app.get( "/portal/api/integrations",  requirePortalAuth, (req, res) => handlePortalIntegrations(req, res, supabase));
app.post("/portal/api/integrations/fareharbor/test", requirePortalAuth, (req, res) => handlePortalFhTest(req, res));
app.post("/portal/api/integrations/fareharbor/sync", requirePortalAuth, (req, res) => handlePortalFhSync(req, res, supabase));
// Phase 6 — Custom API integrations
app.get(   "/portal/api/custom-integrations",         requirePortalAuth, (req, res) => handleGetCustomIntegrations(req, res, supabase));
app.post(  "/portal/api/custom-integrations",         requirePortalAuth, (req, res) => handleCreateCustomIntegration(req, res, supabase));
app.patch( "/portal/api/custom-integrations/:id",     requirePortalAuth, (req, res) => handleUpdateCustomIntegration(req, res, supabase));
app.delete("/portal/api/custom-integrations/:id",     requirePortalAuth, (req, res) => handleDeleteCustomIntegration(req, res, supabase));
app.post(  "/portal/api/custom-integrations/:id/test",requirePortalAuth, (req, res) => handleTestCustomIntegration(req, res, supabase));
// Phase 7 — Optimization Engine
app.get( "/portal/api/optimization",           requirePortalAuth, (req, res) => handleGetOptimization(req, res, supabase));
app.post("/portal/api/optimization/run",        requirePortalAuth, (req, res) => handleRunOptimizationAnalysis(req, res, supabase));
app.post("/portal/api/optimization/dismiss/:id",requirePortalAuth, (req, res) => handleDismissInsight(req, res, supabase));
// Phase 8 — Rewrite Engine
app.get(  "/portal/api/rewrites",      requirePortalAuth, (req, res) => handleGetRewrites(req, res, supabase));
app.post( "/portal/api/rewrites/run",  requirePortalAuth, (req, res) => handleRunRewrites(req, res, supabase, anthropic));
app.patch("/portal/api/rewrites/:id",  requirePortalAuth, (req, res) => handleUpdateRewriteStatus(req, res, supabase));
// Phase 2A — Conversations (badge-count MUST be before :id to avoid route collision)
// Operator view API — client_admin or internal_admin
app.get("/portal/api/geocode", requirePortalAuth, async (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "q required" });
  try {
    // Nominatim (OpenStreetMap) — free, no key, excellent small-town coverage
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5&countrycodes=us&addressdetails=1`;
    const r = await fetch(url, { headers: { "User-Agent": "Highmark-Bot/1.0 (usehighmark.com)" } });
    const data = await r.json();
    if (!Array.isArray(data)) return res.json([]);
    const results = data.map(d => {
      const a = d.address || {};
      const name = a.city || a.town || a.village || a.hamlet || a.county || d.display_name.split(",")[0];
      const state = a.state || "";
      return { name, state, country: "US", lat: parseFloat(d.lat), lon: parseFloat(d.lon) };
    });
    res.json(results);
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

app.get(  "/portal/api/conversations/badge-count",  requirePortalAuth, (req, res) => handleConversationBadgeCount(req, res, supabase));
app.get(  "/portal/api/conversations",              requirePortalAuth, (req, res) => handleListConversations(req, res, supabase));
app.get(  "/portal/api/conversations/:id",          requirePortalAuth, (req, res) => handleGetConversation(req, res, supabase));
app.post( "/portal/api/conversations/:id/pause",    requirePortalAuth, (req, res) => handlePauseConversation(req, res, supabase));
app.post( "/portal/api/conversations/:id/resume",   requirePortalAuth, (req, res) => handleResumeConversation(req, res, supabase));
app.post( "/portal/api/conversations/:id/send",     requirePortalAuth, (req, res) => handleSendAgentMessage(req, res, supabase, twilioClient));
app.post( "/portal/api/conversations/:id/suggest",  requirePortalAuth, (req, res) => handleSuggestReply(req, res, supabase, anthropic));
app.get( "/portal/api/messaging",      requirePortalAuth, (req, res) => handlePortalMessaging(req, res, supabase));
app.patch("/portal/api/messaging",     requirePortalAuth, (req, res) => handlePortalUpdateMessaging(req, res, supabase));
app.get( "/portal/api/messaging/past-bookings",       requirePortalAuth, (req, res) => handlePortalPastBookings(req, res, supabase, crmSupabase));
app.post("/portal/api/messaging/post-experience/run", requirePortalAuth, (req, res) => handlePortalRunPostExperience(req, res, supabase, crmSupabase));
app.post("/portal/api/messaging/test-send",           requirePortalAuth, (req, res) => handlePortalTestSend(req, res, supabase, twilioClient));
app.get( "/portal/api/messaging/activity",            requirePortalAuth, (req, res) => handlePortalMessagingActivity(req, res, supabase));
app.get( "/portal/api/messaging/activity-options",    requirePortalAuth, (req, res) => handlePortalActivityOptions(req, res, crmSupabase));
app.get( "/portal/api/bot-config",    requirePortalAuth, (req, res) => handlePortalBotConfig(req, res, supabase));
app.patch("/portal/api/bot-config",   requirePortalAuth, (req, res) => handlePortalUpdateBotConfig(req, res, supabase));
app.get( "/portal/api/booking-config",  requirePortalAuth, (req, res) => handlePortalBookingConfig(req, res, supabase));
app.patch("/portal/api/booking-config", requirePortalAuth, (req, res) => handlePortalUpdateBookingConfig(req, res, supabase));
// Phase 11.2 — Widget Embed Builder
app.get(  "/portal/api/embed-config",  requirePortalAuth, (req, res) => handlePortalEmbedConfig(req, res, supabase));
app.patch("/portal/api/embed-config",  requirePortalAuth, (req, res) => handlePortalUpdateEmbedConfig(req, res, supabase));
/// Phase 11.5: attribution — top pages + event counts
app.get("/portal/api/attribution",     requirePortalAuth, (req, res) => handlePortalAttribution(req, res, supabase, resolvePortalClientId));
// Phase 11.10: primary analytics metrics (chats, leads, bookings, conversion rate)
app.get("/portal/api/performance",     requirePortalAuth, (req, res) => handlePortalPerformance(req, res, supabase, resolvePortalClientId));
// Onboarding (Phase 3 — AI Auto-Config) — internal_admin only
app.post("/portal/api/onboarding/analyze",          requirePortalAuth, (req, res) => handleOnboardingAnalyze(req, res, supabase, anthropic));
app.get( "/portal/api/onboarding/drafts/:id",       requirePortalAuth, (req, res) => handleOnboardingGetDraft(req, res, supabase));
app.patch("/portal/api/onboarding/drafts/:id",      requirePortalAuth, (req, res) => handleOnboardingUpdateDraft(req, res, supabase));
app.post("/portal/api/onboarding/drafts/:id/save",  requirePortalAuth, (req, res) => handleOnboardingSave(req, res, supabase));
app.post("/portal/api/onboarding/create-client",    requirePortalAuth, (req, res) => handleOnboardingCreateClient(req, res, supabase, anthropic));
// Sprint 7 — Self-serve signup polling + approval. Uses requirePortalAuthUnlinked
// because newly signed-up users have client_id=null until they approve their draft.
app.get( "/portal/api/onboarding/status",  requirePortalAuthUnlinked, (req, res) => handleOnboardingStatus(req, res, supabase));
app.post("/portal/api/onboarding/approve", requirePortalAuthUnlinked, (req, res) => handleOnboardingApprove(req, res, supabase, twilioClient));
app.post("/portal/api/crawl-now",   requirePortalAuth, async (req, res) => {
  if (!req.portalUser?.isAdmin && !req.portalUser?.isClientAdmin) return res.status(403).json({ error: "Admin only" });
  const clientId = resolvePortalClientId(req);
  if (!clientId) return res.status(400).json({ error: "client_id required" });
  const client = getAllClients()[clientId];
  if (!client)  return res.status(404).json({ error: "Client not found" });
  if (!client.crawlSettings?.enabled) return res.status(400).json({ error: "Crawler not enabled for this client" });
  const forceReextract = req.body?.force === true || req.query?.force === "true";
  runCrawlerForClient(supabase, anthropic, client, { forceReextract }).catch((err) =>
    console.error(`[CRAWLER] Portal-triggered crawl failed for ${clientId}:`, err.message)
  );
  res.json({ ok: true, message: "Crawl started — check back in a few minutes", forceReextract });
});
// Portal invite + user management — requirePortalAuth (internal_admin role enforced inside handlers)
app.get(  "/portal/api/users",               requirePortalAuth, (req, res) => handlePortalUsers(req, res, supabase));
app.patch("/portal/api/users/:id",           requirePortalAuth, (req, res) => handlePortalUpdateUser(req, res, supabase));
app.get(  "/portal/api/invites",             requirePortalAuth, (req, res) => handlePortalInvites(req, res, supabase));
app.post( "/portal/api/invites",             requirePortalAuth, (req, res) => handlePortalCreateInvite(req, res, supabase, twilioClient));
app.post( "/portal/api/invites/:id/resend",  requirePortalAuth, (req, res) => handlePortalResendInvite(req, res, supabase, twilioClient));
app.post( "/portal/api/invites/:id/revoke",  requirePortalAuth, (req, res) => handlePortalRevokeInvite(req, res, supabase));

// Admin portal user management (UI_SECRET — internal only)
app.post( "/admin/portal-users",             requireUiAccess, (req, res) => handleCreatePortalUser(req, res, supabase));
app.get(  "/admin/portal-users",             requireUiAccess, (req, res) => handleListPortalUsers(req, res, supabase));
app.patch("/admin/portal-users/:id",         requireUiAccess, (req, res) => handleUpdatePortalUser(req, res, supabase));
// Admin invite management (UI_SECRET — internal only)
app.post("/admin/portal-invites",            requireUiAccess, (req, res) => handleCreateInvite(req, res, supabase, twilioClient));
app.get( "/admin/portal-invites",            requireUiAccess, (req, res) => handleListInvites(req, res, supabase));
app.post("/admin/portal-invites/:id/resend", requireUiAccess, (req, res) => handleResendInvite(req, res, supabase, twilioClient));
app.post("/admin/portal-invites/:id/revoke", requireUiAccess, (req, res) => handleRevokeInvite(req, res, supabase));

// ─────────────────────────────────────────────────────────────────────────────
// SITE CONTENT MANAGEMENT
// Public:  GET /api/site-content        — fetched by home.html overlay script
// Admin:   GET/PATCH /admin/site-content/:section  — requires UI_SECRET
//          GET /admin/site-editor                   — internal content editor UI
// ─────────────────────────────────────────────────────────────────────────────
app.get("/api/site-content", async (_req, res) => {
  const content = await loadSiteContent(supabase);
  res.json(content);
});
app.get("/admin/site-content",            requireUiAccess, (req, res) => handleListSiteContent(req, res, supabase));
app.get("/admin/site-content/:section",   requireUiAccess, (req, res) => handleGetSiteSection(req, res, supabase));
app.patch("/admin/site-content/:section", requireUiAccess, (req, res) => handleUpdateSiteSection(req, res, supabase));
app.get("/admin/site-editor",             requireUiAccess, (_req, res) => res.sendFile(path.join(__uiDir, "site-editor.html")));

// ─────────────────────────────────────────────────────────────────────────────
// SCHEDULED MESSAGES WORKER — called by Railway cron every minute
// POST /cron/scheduled-messages
// Set CRON_SECRET env var and pass as x-cron-secret header to protect the route.
// Railway cron config: every minute → POST /cron/scheduled-messages
// ─────────────────────────────────────────────────────────────────────────────
app.post("/cron/scheduled-messages", async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers["x-cron-secret"] !== cronSecret) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const result = await processScheduledMessages(supabase, twilioClient, crmSupabase);
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error("[CRON] processScheduledMessages error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC LANDING PAGE + COMPLIANCE PAGES — no auth required
// ─────────────────────────────────────────────────────────────────────────────
app.get("/home",        (_req, res) => res.redirect(301, "/"));

// Sprint 6 — vertical landing pages
for (const slug of VERTICAL_SLUGS) {
  app.get(`/${slug}`, (_req, res) => {
    const html = renderVerticalPage(slug);
    if (!html) return res.status(404).send("Not found");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  });
}

// Sprint 7 — Self-serve signup
app.get("/signup", (_req, res) => res.sendFile(path.join(__uiDir, "signup.html")));
// Paste-and-preview page for newsletters. Public shell only — every action needs the OUTBOUND_API_KEY (entered in the page).
app.get("/newsletter", (_req, res) => res.sendFile(path.join(__uiDir, "newsletter.html")));
// Ride Recap share pages (Gmail strips sms: links from emails, so the email links here). Public; they show only the tour, date,
// ride stats and the referral code — never a guest's name, email or phone.
app.get("/r/share", async (req, res) => {
  const ctx = await loadShareContext(crmSupabase, { bookingId: req.query.b, type: req.query.t, sig: req.query.s });
  const html = ctx && renderSharePage({ ...ctx, baseUrl: resolveBaseUrl() });
  if (!html) return res.status(404).type("text/plain").send("This share link isn't valid.");
  res.set("Cache-Control", "no-store").type("html").send(html);
});
app.get("/r/ride", async (req, res) => {
  const ctx = await loadShareContext(crmSupabase, { bookingId: req.query.b, type: req.query.t, sig: req.query.s });
  const html = ctx && renderRidePage({ ...ctx, baseUrl: resolveBaseUrl() });
  if (!html) return res.status(404).type("text/plain").send("This ride link isn't valid.");
  res.set("Cache-Control", "public, max-age=300").type("html").send(html);
});
app.get("/r/photos", async (req, res) => {
  const ctx = await loadShareContext(crmSupabase, { bookingId: req.query.b, type: req.query.t, sig: req.query.s });
  const html = ctx && renderPhotosPage({ ...ctx, baseUrl: resolveBaseUrl() });
  if (!html) return res.status(404).type("text/plain").send("This photo link isn't valid.");
  res.set("Cache-Control", "no-store").type("html").send(html);
});
// ── Guide Ride Log (guideApp.js) — signed link from the morning briefing; see docs/sprints/sprint-guide-app.md ──
const guideDeps = () => ({ crm: crmSupabase, db1: supabase, now: new Date() });
const guideSend = (res, r) => res.status(r.status).set("Cache-Control", "no-store").json(r.body);
const guideWrap = (fn) => async (req, res) => {
  if (!crmSupabase) return res.status(503).json({ error: "CRM not configured" });
  try { guideSend(res, await fn(req)); } catch (e) { console.error("[GUIDE]", e.message); res.status(500).json({ error: "Something went wrong. Try again." }); }
};
// no-cache = the phone keeps the page and only asks "changed?", so opening the app doesn't download it again
app.get("/guide", (_req, res) => res.set("Cache-Control", "no-cache").sendFile(path.join(__uiDir, "guide.html")));
app.get("/guide/api/day", guideWrap((req) => handleGuideDay(guideDeps(), { t: req.query.t, d: req.query.d, as: req.query.as, fresh: req.query.fresh === "1" })));
app.get("/guide/api/snow", guideWrap((req) => handleGuideSnow(guideDeps(), { t: req.query.t, fresh: req.query.fresh === "1" })));
app.get("/guide/api/new", guideWrap((req) => handleGuideNew(guideDeps(), { t: req.query.t, as: req.query.as, days: req.query.days })));
app.get("/guide/api/numbers", guideWrap((req) => handleNumbers({ ...guideDeps(), requireManager: guideRequireManager }, { t: req.query.t, range: req.query.range, from: req.query.from, to: req.query.to, basis: req.query.basis, brand: req.query.brand, fresh: req.query.fresh === "1" })));
app.get("/guide/api/email-results", guideWrap((req) => handleEmailResults({ ...guideDeps(), requireManager: guideRequireManager }, { t: req.query.t, range: req.query.range, from: req.query.from, to: req.query.to, brand: req.query.brand })));
app.get("/guide/api/insights", guideWrap((req) => handleInsights({ ...guideDeps(), requireManager: guideRequireManager }, { t: req.query.t, days: req.query.days, fresh: req.query.fresh === "1" })));
app.get("/guide/api/google/connect", guideWrap((req) => handleGoogleConnect({ ...guideDeps(), requireManager: guideRequireManager }, { t: req.query.t })));
app.post("/guide/api/google/settings", guideWrap((req) => handleGoogleSettings({ ...guideDeps(), requireManager: guideRequireManager }, req.body ?? {})));
app.get("/google/oauth/callback", async (req, res) => {
  if (!crmSupabase) return res.status(503).send("CRM not configured");
  const r = await handleGoogleCallback(guideDeps(), { code: req.query.code, state: req.query.state, error: req.query.error });
  res.status(r.status).set("Cache-Control", "no-store").type("html").send(r.html);
});
app.get("/guide/api/season", guideWrap((req) => handleGuideSeason(guideDeps(), { t: req.query.t, as: req.query.as })));
app.get("/guide/api/team", guideWrap((req) => handleGuideTeam(guideDeps(), { code: req.query.code })));
app.get("/guide/api/admin", guideWrap((req) => handleGuideAdmin(guideDeps(), { t: req.query.t })));
app.post("/guide/api/admin/tour", guideWrap((req) => handleGuideAdminTour(guideDeps(), req.body ?? {})));
app.post("/guide/api/admin/map", guideWrap((req) => handleGuideAdminMap(guideDeps(), req.body ?? {})));
app.post("/guide/api/admin/settings", guideWrap((req) => handleGuideAdminSettings(guideDeps(), req.body ?? {})));
app.post("/guide/api/admin/staff", guideWrap((req) => handleGuideAdminStaff(guideDeps(), req.body ?? {})));
app.post("/guide/api/admin/shuttle", guideWrap((req) => handleGuideAdminShuttle(guideDeps(), req.body ?? {})));
app.post("/guide/api/assign", guideWrap((req) => handleGuideAssign(guideDeps(), req.body ?? {})));
app.post("/guide/api/assign-booking", guideWrap((req) => handleGuideAssignBooking(guideDeps(), req.body ?? {})));
app.post("/guide/api/returned", guideWrap((req) => handleGuideReturned(guideDeps(), req.body ?? {})));
app.post("/guide/api/equipment", guideWrap((req) => handleGuideEquipment(guideDeps(), req.body ?? {})));
app.post("/guide/api/note", guideWrap((req) => handleGuideNote(guideDeps(), req.body ?? {})));
app.post("/guide/api/run", guideWrap((req) => handleGuideRun(guideDeps(), req.body ?? {})));
app.post("/guide/api/use", guideWrap((req) => handleAppUse({ ...guideDeps(), authed: guideAuthed }, req.body ?? {})));
app.get("/guide/api/usage", guideWrap((req) => handleAppUsage({ ...guideDeps(), authed: guideAuthed, loadStaff: guideStaff }, { t: req.query.t })));
app.post("/guide/api/claim", guideWrap((req) => handleGuideClaim(guideDeps(), req.body ?? {})));
app.post("/guide/api/log", guideWrap((req) => handleGuideLog(guideDeps(), req.body ?? {})));
app.post("/guide/api/photo", guideWrap((req) => handleGuidePhoto(guideDeps(), req.body ?? {})));
app.post("/guide/api/media", guideWrap((req) => handleGuideMedia(guideDeps(), req.body ?? {})));
// Route-map images for recap emails (placeholders until real routes exist; see docs/og/route-placeholders.html).
app.get("/r/route/:name.png", (req, res) => {
  if (!["rea-placeholder", "backcountry-placeholder"].includes(req.params.name)) return res.status(404).end();
  res.set("Cache-Control", "public, max-age=86400").sendFile(path.join(__uiDir, `route-${req.params.name}.png`));
});
// Link-preview images for posted rides (1200x630, generated by docs/og/render.cjs).
app.get("/r/og/:brand.png", (req, res) => {
  if (!["rea", "csr"].includes(req.params.brand)) return res.status(404).end();
  res.set("Cache-Control", "public, max-age=86400").sendFile(path.join(__uiDir, `og-${req.params.brand}.png`));
});
const signupRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max:      10,             // 10 signups per IP per hour
  standardHeaders: true,
  legacyHeaders:   false,
  skip: () => process.env.TEST_MODE === "true",
  handler: (req, res) => {
    console.warn(`[SIGNUP] Rate limit hit: ${req.ip}`);
    res.status(429).json({ error: "Too many signup attempts — try again later." });
  },
});
app.post("/api/signup", signupRateLimit, (req, res) =>
  handleSignup(req, res, supabase, anthropic, twilioClient),
);

app.get("/privacy",     (_req, res) => res.sendFile(path.join(__uiDir, "privacy.html")));
app.get("/terms",       (_req, res) => res.sendFile(path.join(__uiDir, "terms.html")));
app.get("/sms-consent", (_req, res) => res.sendFile(path.join(__uiDir, "sms-consent.html")));
app.get("/sitemap.xml", (_req, res) => {
  res.set("Content-Type", "application/xml");
  res.sendFile(path.join(__uiDir, "sitemap.xml"));
});
app.get("/robots.txt",  (_req, res) => {
  res.set("Content-Type", "text/plain");
  res.send(`User-agent: *\nAllow: /\nDisallow: /portal/\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: https://www.usehighmark.com/sitemap.xml\n`);
});
app.get("/og-image.png", (_req, res) => {
  res.set("Content-Type", "image/png");
  res.set("Cache-Control", "public, max-age=86400");
  res.sendFile(path.join(__uiDir, "og-image.png"));
});

// HEALTH CHECK — Railway uses this to confirm the app is up
// ─────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
// LIVE DEMO PAGE — Phase 11.9
// Minimal landing page with the embed widget pre-loaded.
// ?client=CLIENT_ID (defaults to "highmark_demo")
// ─────────────────────────────────────────────────────────────────────────────
app.get("/demo", (req, res) => {
  const clientId = String(req.query.client ?? "highmark_demo").replace(/[^a-zA-Z0-9_-]/g, "");
  const client   = resolveClientById(clientId) ?? { name: "Highmark Demo", botName: "Summit" };
  const origin   = process.env.RAILWAY_PUBLIC_DOMAIN
    ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
    : `${req.protocol}://${req.get("host")}`;

  res.setHeader("Content-Type", "text/html");
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Try ${escHtml(client.botName ?? "Summit")} — Live Demo</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f0f4f8;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px}
.hero{text-align:center;max-width:480px}
h1{font-size:28px;font-weight:700;color:#111;margin-bottom:12px;line-height:1.3}
p{font-size:15px;color:#6b7280;line-height:1.7;margin-bottom:8px}
.hint{margin-top:28px;font-size:13px;color:#9ca3af}
.hint span{display:inline-block;animation:bounce 1.2s ease-in-out infinite}
@keyframes bounce{0%,100%{transform:translateY(0)}50%{transform:translateY(5px)}}
.badge{display:inline-block;background:#10b981;color:#fff;font-size:11px;font-weight:600;padding:3px 8px;border-radius:20px;margin-bottom:16px;letter-spacing:.03em}
</style>
</head>
<body>
<div class="hero">
  <div class="badge">LIVE DEMO</div>
  <h1>👋 Say hi to ${escHtml(client.botName ?? "Summit")}</h1>
  <p>Your AI-powered guest assistant — ask about tours, availability, pricing, or anything else.</p>
  <p style="font-size:13px;color:#9ca3af">No account needed. This is the real thing.</p>
  <div class="hint">Click the chat button to get started <span>↘</span></div>
</div>
<script src="${origin}/embed.js"
  data-client="${escHtml(clientId)}"
  data-url="${origin}"
  data-exit-intent="true">
</script>
</body>
</html>`);
});

function escHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[c]);
}

app.get("/", async (req, res) => {
  if (req.headers.accept?.includes("text/html")) return res.sendFile(path.join(__uiDir, "home.html"));
  if (!isReady()) return res.status(503).json({ status: "Starting" });   // Railway keeps the old server until this is 200 (warmStart.js)
  const toPhone    = process.env.TWILIO_PHONE_NUMBER || "+18668906657";
  const hcClient   = resolveClient(toPhone);
  // Default `store` is the cheap cached mode (routine Railway healthchecks hit this
  // path). `?deep=1` performs a real Upstash round-trip → "redis" | "redis-unreachable".
  res.json({
    status:             "Highmark running ✅",
    version:            "1.0.0",
    season:             getCurrentSeason(),
    client_id:          hcClient.id,
    client_name:        hcClient.name,
    fareharbor_enabled: hcClient.fareharborEnabled,
    booking_mode:       hcClient.bookingMode,
    phone:              toPhone,
    uptime_seconds:     Math.floor(process.uptime()),
    store:              req.query.deep ? await storeHealth() : storeMode(),
    // ?deep=1 only: booleans (never values) to diagnose Upstash wiring.
    ...(req.query.deep ? {
      upstash_url_set:   !!process.env.UPSTASH_REDIS_REST_URL,
      upstash_token_set: !!process.env.UPSTASH_REDIS_REST_TOKEN,
    } : {}),
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// INIT CLIENTS — loads DB-backed clients into runtime registry at startup
// ─────────────────────────────────────────────────────────────────────────────
async function initClients(supabaseClient) {
  if (!supabaseClient) return;
  const { data, error } = await supabaseClient.from("clients").select("*").eq("active", true);
  if (error) {
    console.error("[CLIENTS] DB load failed:", error.message);
    return;
  }
  loadDbClients(data ?? []);
  if ((data ?? []).length > 0) {
    console.log(`[CLIENTS] Loaded ${data.length} DB client(s): ${data.map((r) => r.id).join(", ")}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// STARTUP — only runs when executed directly (not when imported by test.js)
// ─────────────────────────────────────────────────────────────────────────────
async function main() {
  // Listen first so Railway/tests get a fast response, then init in background
  const PORT        = process.env.PORT || 3000;
  const toPhone     = process.env.TWILIO_PHONE_NUMBER || "+18668906657";
  const startClient = resolveClient(toPhone);
  const server = app.listen(PORT, () => {
    console.log(`🏔 Highmark (${startClient.name}) running on port ${PORT} | Season: ${getCurrentSeason()} | Mode: ${startClient.bookingMode} | FH: ${startClient.fareharborEnabled}`);
  });

  // An update stops the old server: let answers already on their way finish first
  process.on("SIGTERM", () => { server.close(() => process.exit(0)); server.closeIdleConnections?.(); setTimeout(() => process.exit(0), 9e3).unref(); });

  // Init runs after listen — FareHarbor fetches can take several seconds
  initBookingConfirmations(app, twilioClient, supabase, crmSupabase).catch(console.error);
  initCRM(app, crmSupabase).catch(console.error);
  initKnowledgeBase(supabase, anthropic).catch(console.error);
  initClients(supabase).catch(console.error);
  // Guide app Numbers: keep the common views ready (6 am – 10 pm MT) so managers rarely wait. Never in TEST_MODE.
  if (crmSupabase && process.env.TEST_MODE !== "true") {
    const warm = (only) => warmNumbers(guideDeps(), { only }).catch((e) => console.warn("[NUMBERS] warm-up:", e.message));
    setInterval(() => warm(null), 30 * 60e3).unref?.();
    // Snow comes from six public weather sources (~4 s the first time): read it ahead, so the tab opens at once.
    const snow = () => { const h = Number(new Date().toLocaleString("en-US", { timeZone: "America/Denver", hour: "numeric", hourCycle: "h23" })); if (h >= 5 && h < 22) return getSnowReport().catch((e) => console.warn("[SNOW] warm-up:", e.message)); };
    setInterval(snow, 20 * 60e3).unref?.();
    await warmStart([{ name: "guide app", run: () => warmGuide(guideDeps()) }, { name: "snow", run: snow }, { name: "numbers", run: () => warm("small") }]);
    setTimeout(() => warm("big"), 10e3);      // season and 28 days read thousands of bookings: after the switch, gently
  }
}

// Safety net — log unhandled rejections without crashing the process.
// Individual handlers use .catch() but this prevents any stray promise from
// taking down the server (e.g. Twilio RestException on invalid phone numbers).
process.on("unhandledRejection", (reason) => {
  console.error("[UNHANDLED REJECTION] Caught — server continuing:", reason?.message ?? reason);
});

const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] === __filename) {
  main().catch(console.error);
}

// Export for test.js
export { app, supabase, crmSupabase, twilioClient, anthropic };
