// ─────────────────────────────────────────────────────────────────────────────
// HIGHMARK — Per-Client Configuration Registry
//
// DEVELOPMENT FALLBACK ONLY (Phase 1 Chunk 3)
// The 3 static entries below (csr_rea, lone_pine, highmark_demo) are now seeded
// in the DB via db1_seed_clients.sql. At runtime, DB rows loaded by loadDbClients()
// take precedence over these static entries via getAllClients() / resolveClient().
// Edit client settings in the portal or via DB — not here.
//
// This file remains authoritative for:
//   - Dev/test environments where DB is unavailable (TEST_MODE fallback)
//   - Fields that DB rows don't carry: isDemo, handoffReply functions,
//     fareharborCompanies API key env references
//   - The dbRowToClient() + loadDbClients() + resolveClient() runtime machinery
//
// bookingMode values:
//   "fareharbor"    — real-time availability + booking menu (Tier 2)
//   "informational" — Q&A + handoff to phone, no booking API
//   "lead_capture"  — Q&A + collects name/email/need before routing to phone
//   "call_only"     — phone CTA only, no booking links
//   "static_links"  — numbered list of booking links
//   "hybrid"        — booking links + phone CTA
//   "demo"          — guided sales demo flow (deterministic, no AI/API calls)
//
// To add a NEW client:
//   1. Use POST /admin/clients (portal or API) — no clients.js edit needed
//   2. Set inbound Twilio number via patch + assign in Railway env
// ─────────────────────────────────────────────────────────────────────────────

export const CLIENTS = {
  // ── Colorado Sled Rentals + Rabbit Ears Adventures ────────────────────────
  csr_rea: {
    id:    "csr_rea",
    slug:  "csr_rea",
    name:  "Colorado Sled Rentals + Rabbit Ears Adventures",
    botName: "Summit",
    tone:  "warm, stoked, genuinely local — like a guide who loves their job. Never robotic. Never a FAQ page.",

    // Twilio numbers that route to this client.
    // +18335786496 — primary client number (pending Twilio toll-free verification)
    // Note: +18668906657 (demo number) has moved to the highmark_demo client
    // CSR_REA_TWILIO_NUMBER env var adds an optional override/additional number
    inboundPhones: [
      "+18335786496",
      process.env.CSR_REA_TWILIO_NUMBER,
    ].filter(Boolean),

    supportPhone: process.env.CLIENT_PHONE  || "(970) 439-1707",
    handoffPhone: process.env.HANDOFF_PHONE || process.env.CLIENT_PHONE || "(970) 439-1707",
    supportEmail: process.env.CLIENT_EMAIL  || null,
    address:      null,
    timezone:     "America/Denver",
    hours:        null, // hours are in the scraped KB for CSR/REA

    // Pricing tier (config only — billing not implemented)
    tier: "growth",

    // Capability flags
    bookingMode:   "fareharbor",
    fareharborEnabled:        process.env.FAREHARBOR_ENABLED === "true",
    crmEnabled:               true,
    confirmationTextsEnabled: process.env.CONFIRMATIONS_ENABLED === "true",
    waitlistEnabled:          true,

    // FareHarbor companies operated by this client
    fareharborCompanies: [
      { id: "csr", shortname: "coloradosledrentals", userKeyEnv: "FAREHARBOR_USER_KEY_CSR", name: "Colorado Sled Rentals" },
      { id: "rea", shortname: "rabbitearsadventures", userKeyEnv: "FAREHARBOR_USER_KEY_REA", name: "Rabbit Ears Adventures" },
    ],

    // Website pages to scrape for business knowledge
    scrapeUrls: [
      "https://coloradosledrentals.com/",
      "https://coloradosledrentals.com/faq/",
      "https://coloradosledrentals.com/steamboat-summer/",
      "https://coloradosledrentals.com/kremmling-summer/",
      "https://www.rabbitearsadventures.com/",
      "https://www.rabbitearsadventures.com/faqs",
    ],

    // SNOTEL stations for live snow depth data
    // Verified against the NRCS AWDB stations API 2026-11-29 (713 was Red Mountain Pass in the San Juans; 369 was Brumley
    // near Leadville). The live report (places, forecast, avalanche) is snowReport.js; this list just turns it on.
    snotelStations: [
      { id: "709:CO:SNTL",  name: "Rabbit Ears",    elevation: "9,390 ft",  relevance: "REA tours / Rabbit Ears Pass" },
      { id: "408:CO:SNTL",  name: "Columbine",      elevation: "9,170 ft",  relevance: "Rabbit Ears Pass east summit" },
      { id: "825:CO:SNTL",  name: "Tower",          elevation: "10,610 ft", relevance: "Buffalo Pass summit" },
      { id: "457:CO:SNTL",  name: "Dry Lake",       elevation: "8,240 ft",  relevance: "Buffalo Pass road" },
      { id: "467:CO:SNTL",  name: "Elk River",      elevation: "8,710 ft",  relevance: "Steamboat Lake / Hahns Peak / North Routt" },
      { id: "1252:CO:SNTL", name: "Elkhead Divide", elevation: "8,780 ft",  relevance: "California Park" },
      { id: "607:CO:SNTL",  name: "Lynx Pass",      elevation: "8,910 ft",  relevance: "Gore / Lynx Pass (Kremmling side)" },
    ],

    // Booking URLs keyed by offering type
    bookingUrls: {
      csr_browse_all:         "https://fareharbor.com/embeds/book/coloradosledrentals/items/?flow=1262218&full-items=yes&ref=highmark",
      rea_browse_all:         "https://fareharbor.com/embeds/book/rabbitearsadventures/items/?flow=1491038&full-items=yes&ref=homepage",
      csr_steamboat_unguided: "https://fareharbor.com/embeds/book/coloradosledrentals/?ref=highmark&full-items=yes&flow=1262221",
      csr_kremmling_unguided: "https://fareharbor.com/embeds/book/coloradosledrentals/?ref=highmark&full-items=yes&flow=1262222",
      csr_proride_guided:     "https://fareharbor.com/embeds/book/coloradosledrentals/items/?ref=highmark&flow=1470754&full-items=yes",
      rea_2hr_tour:           "https://fareharbor.com/embeds/book/rabbitearsadventures/?ref=highmark&full-items=yes&flow=1539483",
      rea_3hr_tour:           "https://fareharbor.com/embeds/book/rabbitearsadventures/items/673348/?ref=highmark&full-items=yes&flow=1491038",
      rea_private_tour:       "https://fareharbor.com/embeds/book/rabbitearsadventures/items/673358/?ref=highmark&full-items=yes&flow=1491038",
      all_winter:             "https://fareharbor.com/embeds/book/coloradosledrentals/?ref=highmark&full-items=yes&flow=276228",
      rzr_steamboat:          "https://adventures.polaris.com/w/adventure/off-road-rental-for-pick-up-steamboat-springs-colorado-P-Q98-AZV?ref=highmark",
      rzr_kremmling:          "https://adventures.polaris.com/w/adventure/off-road-rental-for-pick-up-steamboat-springs-colorado-P-Q98-AZV?ref=highmark",
    },

    // Phase 3: industry classification + alternative offerings for unavailable-season routing
    industry: "outdoor",
    alternativeOfferings: [
      {
        name:        "RZR Self-Guided Off-Road Adventures",
        description: "Summer off-road adventures — available May through October when snowmobiling is closed",
        season:      "summer",
      },
    ],

    services: [
      "Guided snowmobile tours",
      "Self-guided snowmobile rentals",
      "RZR off-road adventures",
    ],

    // Text sent when an explicit handoff is triggered (intent="handoff" or 2x frustrated)
    handoffReply: (phone) => `Great question for our team! Give us a call at ${phone} and we'll get you sorted 🤙`,

    // Phase 2: whole-site crawler — seed from both primary domains
    crawlSettings: {
      enabled:      true,
      primaryUrl:   "https://coloradosledrentals.com/",
      seedUrls:     ["https://www.rabbitearsadventures.com/"],
      maxDepth:     2,
      maxPages:     30,
      denyPatterns: [],
    },
  },

  // ── Lone Pine Performance ─────────────────────────────────────────────────
  lone_pine: {
    id:    "lone_pine",
    slug:  "lone_pine",
    name:  "Lone Pine Performance",
    botName: "Lone Pine",
    tone:  "knowledgeable, local, professional, and helpful",

    // +18336489744 — primary client number (pending Twilio toll-free verification)
    // LONE_PINE_TWILIO_NUMBER env var adds an optional override/additional number
    inboundPhones: [
      "+18336489744",
      process.env.LONE_PINE_TWILIO_NUMBER,
    ].filter(Boolean),

    supportPhone: "(970) 761-2124",
    handoffPhone: "(970) 761-2124",
    supportEmail: "jake@lonepineperformance.com",
    primaryContactName: "Jake",
    address:      "1660 Copper Ridge Ct Unit 101, Steamboat Springs, CO 80487",
    timezone:     "America/Denver",
    hours: {
      weekdays: "Mon-Fri 9am-5pm",
      weekends:  "Closed Saturday and Sunday",
    },

    // Pricing tier (config only — billing not implemented)
    tier: "growth",

    // Capability flags — informational + lead capture
    bookingMode:   "informational",
    fareharborEnabled:        false,
    crmEnabled:               false,
    confirmationTextsEnabled: false,
    leadCaptureEnabled:       true,
    leadNotificationPhone:    "(970) 761-2124", // notified by SMS when a lead is captured
    waitlistEnabled:          true,

    fareharborCompanies: [],

    // Website pages to scrape for business knowledge (Chunk 2: per-client KB ingestion)
    scrapeUrls: [
      "https://lonepineperformance.com/",
    ],

    snotelStations: [], // no snow depth data needed for a suspension shop

    bookingUrls: {}, // no online booking — all via phone

    // Phase 3: industry classification
    industry: "automotive",
    alternativeOfferings: [], // single-service shop — no seasonal alternatives

    services: [
      "Suspension Revalve",
      "Factory Rebuild",
      "High Performance Coatings",
      "Telemetry Sessions",
    ],

    segments: [
      "Mountain bike",
      "Motorcycle",
      "Snow-related suspension (snowbike, snowmobile)",
    ],

    faq: [
      { q: "How do I schedule service?",    a: "Call (970) 761-2124 or email jake@lonepineperformance.com to get on the calendar." },
      { q: "What are your hours?",           a: "Monday through Friday, 9am to 5pm. Closed on weekends." },
      { q: "Where are you located?",         a: "1660 Copper Ridge Ct Unit 101, Steamboat Springs, CO 80487." },
      { q: "What suspension work do you do?", a: "Suspension revalve, factory rebuild, high performance coatings, and telemetry sessions for mountain bikes, motorcycles, and snow-related suspension." },
      { q: "Do you work on snowbikes?",      a: "Yes — snow-related suspension including snowbike and snowmobile suspension is part of what we do." },
    ],

    // Opener text sent on first contact (overrides generic getSeasonalOpener fallback)
    openerText: "Hey! Lone Pine Performance here — suspension and performance work for bikes, motos, and snow. What can I help you with?",

    // Text sent when an explicit handoff is triggered (intent="handoff" or 2x frustrated)
    handoffReply: (phone) => `Great question for Jake! Give him a call at ${phone} and he'll get you sorted 🔧`,

    // Phase 2: whole-site crawler
    crawlSettings: {
      enabled:      true,
      primaryUrl:   "https://lonepineperformance.com/",
      seedUrls:     [],
      maxDepth:     2,
      maxPages:     20,
      denyPatterns: [],
    },
  },

  // ── Highmark Demo ─────────────────────────────────────────────────────────
  // Guided sales demo — deterministic flow, no AI/API calls.
  // Routes to demoFlow.js in index.js when bookingMode === "demo".
  highmark_demo: {
    id:      "highmark_demo",
    slug:    "highmark_demo",
    name:    "Highmark Demo",
    botName: "Highmark",
    tone:    "warm, energetic, confident — sales-oriented but not pushy",
    tier:    "demo",

    // +18668906657 is the active demo number used for prospect demos + virtual-test.sh
    // DEMO_TWILIO_NUMBER env var adds an optional additional number
    inboundPhones: [
      "+18668906657",
      process.env.DEMO_TWILIO_NUMBER,
    ].filter(Boolean),

    supportPhone:  "hello@whiteoutsolutions.co",
    handoffPhone:  "hello@whiteoutsolutions.co",
    supportEmail:  "hello@whiteoutsolutions.co",
    address:       null,
    timezone:      "America/Denver",
    hours:         null,

    // Phase 3: industry classification
    industry: "demo",
    alternativeOfferings: [],

    bookingMode:              "demo",
    isDemo:                   true,
    fareharborEnabled:        false,
    crmEnabled:               false,
    confirmationTextsEnabled: false,
    waitlistEnabled:          false,
    leadCaptureEnabled:       false,

    fareharborCompanies: [],
    // Scraped weekly (Monday 3am) via Haiku — keeps product knowledge current
    scrapeUrls:     ["https://www.usehighmark.com/home"],
    crawlSettings: {
      enabled: true,
      primaryUrl: "https://usehighmark.com/",
      seedUrls: [], maxDepth: 2, maxPages: 20, denyPatterns: [],
    },
    snotelStations: [],
    bookingUrls:         {},
    services:            [],
    faq:                 [],

    openerText:   null, // demoFlow.js sends its own opener
    handoffReply: (_phone) => "Questions? Email us at hello@whiteoutsolutions.co 🏔",
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// RUNTIME REGISTRY — DB-backed clients loaded at startup via loadDbClients()
// Clients added here take precedence over static CLIENTS for phone routing.
// ─────────────────────────────────────────────────────────────────────────────
const _runtimeClients = {};

// Normalize crawl_settings JSONB (snake_case from DB or portal) → camelCase client object
// Supports both formats so static clients and DB-backed clients stay consistent.
function normalizeCrawlSettings(cs) {
  if (!cs || typeof cs !== "object") return {};
  return {
    enabled:      cs.enabled      ?? false,
    primaryUrl:   cs.primaryUrl   ?? cs.primary_url   ?? null,
    seedUrls:     cs.seedUrls     ?? cs.seed_urls     ?? [],
    maxDepth:     cs.maxDepth     ?? cs.max_depth     ?? 2,
    maxPages:     cs.maxPages     ?? cs.max_pages     ?? 20,
    denyPatterns: cs.denyPatterns ?? cs.deny_patterns ?? [],
  };
}

// Convert a Supabase clients table row → client config object (same shape as CLIENTS)
function dbRowToClient(row) {
  const template = row.handoff_reply_template;
  return {
    id:            row.id,
    slug:          row.slug,
    name:          row.name,
    botName:       row.bot_name,
    tone:          row.tone,
    inboundPhones: row.inbound_phones       ?? [],
    supportPhone:  row.support_phone        ?? null,
    handoffPhone:  row.handoff_phone        ?? row.support_phone ?? null,
    supportEmail:  row.support_email        ?? null,
    primaryContactName: row.primary_contact_name ?? null,
    address:       row.address              ?? null,
    timezone:      row.timezone,
    hours:         row.hours                ?? null,
    bookingMode:   row.booking_mode,
    fareharborEnabled:        row.fareharbor_enabled          ?? false,
    crmEnabled:               row.crm_enabled                 ?? false,
    confirmationTextsEnabled: row.confirmation_texts_enabled  ?? false,
    waitlistEnabled:          row.waitlist_enabled            ?? true,
    leadCaptureEnabled:       row.lead_capture_enabled        ?? false,
    leadNotificationPhone:    row.lead_notification_phone     ?? null,
    ownerPhone:               row.owner_phone                 ?? null,
    fareharborCompanies:      row.fareharbor_companies        ?? [],
    scrapeUrls:    row.scrape_urls    ?? [],
    snotelStations: row.snotel_stations ?? [],
    bookingUrls:   row.booking_urls   ?? {},
    services:      row.services       ?? [],
    faq:           row.faq            ?? [],
    openerText:    row.opener_text    ?? null,
    handoffReply:  template
      ? (phone) => template.replace(/\{phone\}/g, phone)
      : (phone) => `For questions, give us a call at ${phone} 🤙`,
    active:       row.active          ?? true,
    websiteUrl:   row.website_url     ?? null,
    staticFacts:  row.static_facts    ?? null,
    // Settings columns added in db1_client_settings.sql
    campaignsEnabled:    row.campaigns_enabled    ?? false,
    followupsEnabled:    row.followups_enabled    ?? false,
    humanHandoffEnabled: row.human_handoff_enabled ?? true,
    bookingLink:         row.booking_link          ?? null,
    // Twilio routing columns added in db1_twilio_config.sql
    outboundPhone:         row.outbound_phone         ?? null,
    messagingServiceSid:   row.messaging_service_sid  ?? null,
    twilioAccountSid:      row.twilio_account_sid      ?? null,
    twilioAuthToken:       row.twilio_auth_token       ?? null,
    // Conversation settings added in db1_conversation_settings.sql
    conversationSettings:  row.conversation_settings  ?? {},
    // Season config added in db1_season_config.sql — per-client summer/winter boundaries
    seasonConfig:          row.season_config          ?? null,
    // Crawl settings added in db1_crawl_settings.sql — normalize snake_case → camelCase
    crawlSettings:         normalizeCrawlSettings(row.crawl_settings ?? {}),
    // Phase 3: industry classification + alternative offering routing
    industry:              row.industry              ?? null,
    alternativeOfferings:  row.alternative_offerings ?? [],
    // Sprint 4A: operator config
    operatorPhones:        row.operator_phones       ?? [],
    weatherLocations:      row.weather_locations     ?? [],
    _fromDb:      true,
  };
}

// Called from index.js after DB init — populates _runtimeClients from Supabase rows
export function loadDbClients(rows) {
  // Clear and repopulate (supports reload on create/update)
  for (const key of Object.keys(_runtimeClients)) delete _runtimeClients[key];
  for (const row of rows) {
    _runtimeClients[row.id] = dbRowToClient(row);
  }
}

// Returns merged registry: DB-backed clients merged ON TOP of static defaults.
// This ensures promoted clients keep static-only fields (isDemo, handoffReply
// functions, fareharborCompanies, snotelStations, etc.) while DB values override
// editable fields (botName, tone, supportPhone, feature toggles, etc.).
export function getAllClients() {
  const merged = { ...CLIENTS };
  for (const [id, dbClient] of Object.entries(_runtimeClients)) {
    // If a static entry exists for this ID, spread static first then DB overrides.
    // DB fields take precedence for editable settings; static fields fill the rest.
    merged[id] = { ...(CLIENTS[id] ?? {}), ...dbClient };
  }
  return merged;
}

// ─────────────────────────────────────────────────────────────────────────────
// CLIENT RESOLVER
// Matches inbound Twilio "To" number to a client config.
// Checks DB-loaded clients first, then static CLIENTS.
// Falls back to csr_rea for safety (backward compatibility with existing deploy).
// ─────────────────────────────────────────────────────────────────────────────
export function resolveClient(toNumber) {
  if (toNumber) {
    // Check DB-backed clients first, merging static base so static-only fields survive
    for (const [id, dbClient] of Object.entries(_runtimeClients)) {
      if (dbClient.inboundPhones.includes(toNumber)) {
        return { ...(CLIENTS[id] ?? {}), ...dbClient };
      }
    }
    for (const client of Object.values(CLIENTS)) {
      if (client.inboundPhones.includes(toNumber)) return client;
    }
    if (!toNumber.startsWith("+1555")) {
      console.warn(`[CLIENT] No config match for To: ${toNumber} — falling back to csr_rea`);
    }
  }
  return CLIENTS.csr_rea;
}

// Convenience: get default client (csr_rea) for tests and backward-compat callers
export function getDefaultClient() {
  return CLIENTS.csr_rea;
}

// Resolve a client by id (not phone number). Checks DB-loaded clients first, then static.
export function resolveClientById(id) {
  if (!id) return null;
  if (_runtimeClients[id]) return { ...(CLIENTS[id] ?? {}), ..._runtimeClients[id] };
  return CLIENTS[id] ?? null;
}
