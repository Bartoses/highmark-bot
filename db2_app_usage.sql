-- App use (Sean, 2027-01-02: "track who and how often the app is being used"). DB2 (CSR CRM).
-- One small row each time somebody puts the ride app away: how many times it was opened and which screens they used. No guest data.
-- Owners see it in the Guide app, Settings → App use. The app works without this table (nothing is counted until it exists).
create table if not exists public.app_usage (
  id         bigint generated always as identity primary key,
  client_id  text        not null default 'csr_rea',
  phone      text        not null,                       -- the staff member who picked their name on that phone
  view       text,                                       -- manager | guide | shop
  events     jsonb       not null default '{}'::jsonb,   -- {"open":1,"today":2,"snow":1}
  at         timestamptz not null default now()
);
create index if not exists app_usage_at on public.app_usage (client_id, at desc);
alter table public.app_usage enable row level security;  -- only the server (service key) reads or writes it
