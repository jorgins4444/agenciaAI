-- Biblioteca de mídia para catálogos, demonstrações e envio WhatsApp.
create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  bucket_id text not null default 'media-library',
  object_path text not null,
  file_name text not null,
  title text not null default '',
  category text not null default 'geral',
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  public_url text not null,
  tags text[] not null default '{}',
  lead_id text,
  demo_id text,
  template_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket_id, object_path)
);
create index if not exists idx_media_assets_company_created
  on public.media_assets(company_id, created_at desc);
create index if not exists idx_media_assets_company_category
  on public.media_assets(company_id, category);
create index if not exists idx_media_assets_tags
  on public.media_assets using gin(tags);

alter table public.media_assets enable row level security;
drop policy if exists media_assets_company_isolation on public.media_assets;
create policy media_assets_company_isolation on public.media_assets
  for all using (company_id = public.current_user_company_id())
  with check (company_id = public.current_user_company_id());
revoke all on public.media_assets from anon, authenticated;
grant all on public.media_assets to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'media-library',
  'media-library',
  true,
  10485760,
  array['image/jpeg','image/png','image/webp','image/gif','application/pdf','video/mp4']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists media_library_public_read on storage.objects;
create policy media_library_public_read on storage.objects
  for select using (bucket_id = 'media-library');

notify pgrst, 'reload schema';
