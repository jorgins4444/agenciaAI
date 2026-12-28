# SaaS Site & Catalog Publisher — Integration Plan

Status: first backend integration slice implemented on an isolated branch. The additive Supabase migration is committed but has NOT been applied; no production data, DNS, or production deployment has been changed.

## Objective

Build a standalone subscription SaaS for small businesses that delegates site/catalog generation to AgenciaIA while keeping subscriber-facing UX and billing independent from the agency CRM.

## Existing assets confirmed

- GitHub repository: `jorgins4444/agenciaAI`, default branch `main`.
- Vercel project: `agencia-ai`, linked to the repository; latest production deployment reports READY.
- Supabase project: `AgenciaDigital` (`ttifthatzvdknoymooaa`), ACTIVE_HEALTHY.
- Existing AgenciaIA capabilities: templates, demo generation/update, media library, media attachment, hosting registry.
- Existing data tables include `companies`, `clients`, `templates`, `demonstrations`, `demonstration_assets`, `domains`, `hosting_sites`, and `media_assets`.
- Existing `demos_generate` is lead-centric and should not be exposed directly to SaaS subscribers.

## Target architecture

1. Standalone SaaS frontend/API owns signup, authentication, plans, subscriptions, onboarding, tenant dashboard, product/service catalog, and customer support entry points.
2. AgenciaIA remains the internal content-generation engine. It receives authenticated, validated jobs through a dedicated server-to-server API.
3. AgenciaIA selects a template, generates copy/layout/catalog data, stores assets in the existing media library, and returns a structured site package.
4. A dedicated publishing service deploys versioned site packages and maps hostnames to tenant/site records.
5. Subscriber data must not be represented as a sales lead unless a genuine lead relationship exists.

## Required integration API (server-to-server only)

- `POST /api/saas/v1/site-jobs`: create an idempotent generation job.
- `GET /api/saas/v1/site-jobs/:jobId`: retrieve status and output.
- `POST /api/saas/v1/sites/:siteId/revisions`: request a revision.
- `POST /api/saas/v1/sites/:siteId/publish`: publish an approved revision.
- `GET /api/saas/v1/templates`: return only active templates and supported niches.

Security requirements:
- Separate integration credential stored only as a server-side secret; never expose it to browser code.
- HMAC or short-lived signed service tokens, timestamp/nonce validation, and request replay protection.
- Zod validation, strict payload size limits, rate limits, idempotency keys, audit logs, and per-tenant quotas.
- Never accept a caller-supplied `company_id` as proof of authorization.
- Resolve tenant/site ownership on the server for every operation.
- Keep the existing MCP tools and prospecting workflows unchanged.

## Data model proposal

Create additive tables (names subject to final migration review):
- `saas_tenants`: SaaS owner/user, business identity, slug, niche, onboarding state.
- `saas_subscriptions`: plan, provider customer/subscription IDs, billing status, quotas.
- `saas_sites`: tenant, current published revision, template, status, primary hostname.
- `saas_site_revisions`: immutable generated content, revision number, approval and publication metadata.
- `saas_generation_jobs`: queued/running/succeeded/failed jobs, idempotency key, safe error details, usage.
- `saas_site_domains`: hostname, verification status, DNS/SSL state, tenant/site association.
- `saas_usage_events`: AI/image/storage/publication usage for cost controls.

Enable RLS on all exposed tables. Policies must enforce tenant ownership using trusted membership data, not editable user metadata. Service-role operations must still explicitly scope every query by tenant/site ID.

## Publishing strategy

- Start with one multi-tenant web renderer and hostname-based tenant resolution.
- Use a dedicated SaaS apex domain and wildcard subdomain only after the domain is selected and DNS/SSL behavior is verified.
- Prefer a stable runtime renderer backed by published immutable revisions over creating a new Vercel deployment for every subscriber.
- Keep custom domains as a later optional feature.
- Preserve preview/noindex behavior for drafts; only approved revisions become indexable/public.

## First MVP scope

1. Guided business onboarding.
2. Automatic site generation using existing AgenciaIA templates.
3. Catalog of products/services with categories, descriptions, prices, and images.
4. Preview, approval, and publish flow.
5. Tenant dashboard for editing business details and requesting revisions.
6. Usage quotas and subscription state checks.

Out of scope for first release: full ERP, fiscal documents, inventory synchronization, marketplace integrations, unlimited AI, and arbitrary custom code.

## Current risks and checks

- Existing demo generation is lead-bound; a new subscriber flow is required.
- Existing hosting registry includes Hostinger/manual deployment modes; it is not yet proof of automated SaaS publishing.
- Existing API and MCP handlers frequently use a global default company context. New SaaS endpoints must not inherit that global context for tenant authorization.
- RLS is enabled on inspected core tables, but policies need a complete review before any subscriber data is added. Some inspected policies had no explicit `WITH CHECK`.
- Vercel project currently reports Hobby plan and SSO protection enabled; production custom-domain and public-access behavior must be validated before launch.
- No domain has been purchased or attached. Do not purchase a domain or change production DNS without explicit approval.

## Acceptance criteria

- A new subscriber can onboard without creating a sales lead.
- AgenciaIA can generate a site/catalog from a tenant payload through an authenticated API.
- Each tenant can only read or change its own site, catalog, media, and usage.
- A draft can be previewed, approved, published, revised, and rolled back to a prior immutable revision.
- A wildcard subdomain resolves to the correct published tenant without a per-customer deployment.
- Billing state and quotas are enforced server-side.
- Automated tests cover tenant isolation, replay/idempotency, generation failure, publishing, and hostname routing.
- Existing AgenciaIA production workflows remain unchanged until preview tests pass and a separate deployment is explicitly approved.


## Implemented on the development branch

- Added `server/saasIntegration.ts` and registered it in the Express server.
- Added HMAC-SHA256 service authentication using `x-mnd-timestamp`, `x-mnd-nonce`, and `x-mnd-signature`. The signature covers `timestamp.nonce.rawBody`; timestamps older than five minutes and reused nonces are rejected.
- Added `GET /api/saas/v1/templates` for active template metadata.
- Added `POST /api/saas/v1/site-jobs`. It accepts an external tenant reference, business profile, catalog items, style preset, and idempotency key. It creates a tenant/trial record as needed, calls the existing AI catalog generator with a synthetic in-memory Lead (no CRM lead is created), stores an immutable draft revision, and records usage.
- Added `GET /api/saas/v1/site-jobs/:jobId`.
- Added `supabase/migrations/012_meunegocio_digital_saas.sql` with tenant, subscription, site, revision, job, domain, usage, and nonce tables. RLS is enabled and direct anon/authenticated grants are revoked.
- Added request-signature tests and included all `tests/*.test.ts` files in the test script.

### Server configuration

Set `MEUNEGOCIO_SAAS_SHARED_SECRET` as a server-only environment variable (minimum 32 characters). Never use a `VITE_` or `NEXT_PUBLIC_` prefix. The secret has not been created or added to Vercel yet; configure it only when the separate SaaS backend is ready to sign requests.

### Current API behavior and release gates

- Generated site revisions remain `draft` and `noindex`; this slice does not expose a public site renderer or publish endpoint yet.
- The subscription defaults to an Essential trial only when no subscription row exists. Existing suspended tenants and inactive subscriptions are not silently reactivated.
- The migration must be reviewed and applied to the intended Supabase environment before live API testing. It has not been run against the connected project.
- Vercel Preview builds are automatic from the feature branch. Production aliases and production deployments are untouched.
- Before launch, add atomic monthly quota reservation, site revision editing/approval/publish/rollback endpoints, public hostname routing, integration-secret provisioning, and tenant-isolation tests against a disposable Supabase environment.


## Portal inicial do assinante — primeira fatia de interface

- Criada a rota pública de preview `/meu-negocio`, independente do login administrativo da AgenciaIA.
- Inclui apresentação do produto, seleção dos três planos, onboarding em três etapas e resumo de dados.
- Esta etapa é deliberadamente apenas visual: o botão final mostra uma confirmação de prévia local e não envia nem persiste dados.
- O acesso do assinante, recuperação de senha, persistência do onboarding, billing e chamada HMAC server-to-server ainda não estão conectados.
- A tela informa explicitamente esse estado para evitar coleta de dados sem autenticação e consentimento adequados.
- Próxima etapa técnica: identidade SaaS baseada em Supabase Auth, vínculo seguro `auth_user_id` ↔ tenant, políticas RLS com ownership e API backend autenticada; depois ligar o formulário ao job de geração.
