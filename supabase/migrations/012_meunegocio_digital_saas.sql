-- MeuNegócio Digital: isolated SaaS data model.
-- Apply only after review; this file is committed to the development branch and is NOT executed here.

create table if not exists public.saas_tenants (
  id uuid primary key default gen_random_uuid(),
  external_tenant_ref text not null unique,
  business_name text not null,
  slug text not null,
  status text not null default 'trialing' check (status in ('trialing','active','suspended','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.saas_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.saas_tenants(id) on delete cascade,
  plan_key text not null default 'essencial' check (plan_key in ('essencial','profissional','premium')),
  status text not null default 'trialing' check (status in ('trialing','active','past_due','cancelled','paused')),
  provider text,
  provider_customer_id text,
  provider_subscription_id text,
  catalog_item_limit integer not null default 50 check (catalog_item_limit between 1 and 1000),
  monthly_generation_limit integer not null default 3 check (monthly_generation_limit between 1 and 100),
  current_period_start timestamptz,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.saas_sites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.saas_tenants(id) on delete cascade,
  slug text not null unique,
  business_name text not null,
  template_id text,
  status text not null default 'draft' check (status in ('draft','published','suspended','archived')),
  current_revision_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id)
);

create table if not exists public.saas_site_revisions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.saas_tenants(id) on delete cascade,
  site_id uuid not null references public.saas_sites(id) on delete cascade,
  revision_number integer not null check (revision_number > 0),
  status text not null default 'draft' check (status in ('draft','approved','published','archived')),
  payload jsonb not null,
  approved_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (site_id, revision_number)
);

alter table public.saas_sites
  drop constraint if exists saas_sites_current_revision_id_fkey;
alter table public.saas_sites
  add constraint saas_sites_current_revision_id_fkey
  foreign key (current_revision_id) references public.saas_site_revisions(id) on delete set null;

alter table public.saas_sites
  add column if not exists published_revision_id uuid;
alter table public.saas_sites
  drop constraint if exists saas_sites_published_revision_id_fkey;
alter table public.saas_sites
  add constraint saas_sites_published_revision_id_fkey
  foreign key (published_revision_id) references public.saas_site_revisions(id) on delete set null;

create table if not exists public.saas_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.saas_tenants(id) on delete cascade,
  site_id uuid references public.saas_sites(id) on delete set null,
  idempotency_key text not null,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed')),
  input_payload jsonb not null,
  output_revision_id uuid references public.saas_site_revisions(id) on delete set null,
  error_code text,
  error_message text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (tenant_id, idempotency_key)
);

create table if not exists public.saas_site_domains (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.saas_tenants(id) on delete cascade,
  site_id uuid not null references public.saas_sites(id) on delete cascade,
  hostname text not null unique,
  verification_status text not null default 'pending' check (verification_status in ('pending','verified','failed')),
  ssl_status text not null default 'pending' check (ssl_status in ('pending','active','failed')),
  created_at timestamptz not null default now()
);

create table if not exists public.saas_usage_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.saas_tenants(id) on delete cascade,
  site_id uuid references public.saas_sites(id) on delete set null,
  event_type text not null,
  quantity numeric(14,3) not null default 1,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.saas_service_nonces (
  nonce text primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists saas_generation_jobs_tenant_created_idx
  on public.saas_generation_jobs (tenant_id, created_at desc);
create index if not exists saas_usage_events_tenant_created_idx
  on public.saas_usage_events (tenant_id, event_type, created_at desc);
create index if not exists saas_site_revisions_site_number_idx
  on public.saas_site_revisions (site_id, revision_number desc);

alter table public.saas_tenants enable row level security;
alter table public.saas_subscriptions enable row level security;
alter table public.saas_sites enable row level security;
alter table public.saas_site_revisions enable row level security;
alter table public.saas_generation_jobs enable row level security;
alter table public.saas_site_domains enable row level security;
alter table public.saas_usage_events enable row level security;
alter table public.saas_service_nonces enable row level security;

revoke all on public.saas_tenants, public.saas_subscriptions, public.saas_sites,
  public.saas_site_revisions, public.saas_generation_jobs, public.saas_site_domains,
  public.saas_usage_events, public.saas_service_nonces from anon, authenticated;

grant all on public.saas_tenants, public.saas_subscriptions, public.saas_sites,
  public.saas_site_revisions, public.saas_generation_jobs, public.saas_site_domains,
  public.saas_usage_events, public.saas_service_nonces to service_role;
