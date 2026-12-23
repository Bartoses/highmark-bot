-- db2_mpwr_waivers.sql — signed rider waivers from Polaris (MPWR), kept in the existing `waivers` table (provider = 'mpwr').
-- Additive only. Run once in DB2. NOT stored: address, birthdate, licence, names of additional participants, the waiver PDF.
ALTER TABLE public.waivers
  ADD COLUMN IF NOT EXISTS phone                text,
  ADD COLUMN IF NOT EXISTS ride_date            date,
  ADD COLUMN IF NOT EXISTS participants         integer NOT NULL DEFAULT 0,   -- people signed for besides the signer
  ADD COLUMN IF NOT EXISTS provider_customer_id text;                         -- MPWR customer id, so known signers aren't read again
CREATE INDEX IF NOT EXISTS waivers_ride_date_idx ON public.waivers (ride_date);
CREATE INDEX IF NOT EXISTS waivers_provider_customer_idx ON public.waivers (provider, provider_customer_id);
