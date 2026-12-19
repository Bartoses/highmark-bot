-- db2_google_analytics.sql — Guide app Insights tab: the one Google sign-in (Analytics, Search Console; later Ads +
-- Business Profile). One row per client. Only the REFRESH token is stored, AES-256-GCM encrypted by the app
-- (googleInsights.js encryptToken, key from GUIDE_LINK_SECRET) — a database read alone can't use it.
-- Additive; RLS on with no policies (only the service-role key used by the server can read it).

CREATE TABLE IF NOT EXISTS google_connections (
  client_id          TEXT PRIMARY KEY,
  google_email       TEXT,
  scopes             TEXT,
  refresh_token_enc  TEXT NOT NULL,
  ga_property        TEXT,          -- GA4 property id (digits)
  ga_name            TEXT,
  gsc_site           TEXT,          -- Search Console site, e.g. "sc-domain:coloradosledrentals.com"
  ads_customer_id    TEXT,          -- Phase 2 (Google Ads)
  connected_by       TEXT,          -- staff phone that signed in
  connected_at       TIMESTAMPTZ DEFAULT now(),
  updated_at         TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE google_connections ENABLE ROW LEVEL SECURITY;
