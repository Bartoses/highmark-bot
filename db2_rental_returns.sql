-- DB2: when a rented sled is actually back in the shop (Sean, 2027-01-02: "Yes" to a Returned button). NOT YET APPLIED.
-- FareHarbor has no "returned", and winter rentals aren't in Polaris, so the shop taps it in the ride app. One row per booking and due date
-- (a booking can hold sleds for 1 day and for 3). source leaves room for Polaris to fill it in later. Additive; the app works without it.
CREATE TABLE IF NOT EXISTS public.rental_returns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   text NOT NULL DEFAULT 'csr_rea',
  booking_pk  text NOT NULL,                         -- FareHarbor booking, e.g. '#123456789'
  back_date   date NOT NULL,                         -- the day it was due
  sleds       integer NOT NULL DEFAULT 1,
  returned_at timestamptz NOT NULL DEFAULT now(),
  returned_by text,                                  -- staff name
  source      text NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'mpwr')),
  CONSTRAINT rental_returns_key UNIQUE (booking_pk, back_date)
);
CREATE INDEX IF NOT EXISTS rental_returns_date_idx ON public.rental_returns (client_id, back_date);
ALTER TABLE public.rental_returns ENABLE ROW LEVEL SECURITY;  -- only the server (service key) reads or writes it
