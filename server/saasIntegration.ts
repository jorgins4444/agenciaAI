import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { getSupabaseAdmin, loadDb } from './store.ts';
import { generateAiCatalogContent } from './brandEnrichmentService.ts';
import type { BrandEnrichmentProfile, DemoStylePreset, Lead } from '../src/types/domain.ts';

type RawRequest = Request & { rawBody?: Buffer };

const STYLE_PRESETS = ['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'] as const;
const PLAN_LIMITS = {
  essencial: { catalogItems: 50, monthlyGenerations: 3 },
  profissional: { catalogItems: 300, monthlyGenerations: 10 },
  premium: { catalogItems: 1000, monthlyGenerations: 30 },
} as const;

const siteJobSchema = z.object({
  tenant_ref: z.string().trim().min(3).max(120),
  business: z.object({
    name: z.string().trim().min(2).max(120),
    niche: z.string().trim().min(2).max(80),
    city: z.string().trim().min(2).max(80),
    state: z.string().trim().length(2).transform((v) => v.toUpperCase()),
    phone: z.string().trim().max(30).default(''),
    whatsapp: z.string().trim().max(30).default(''),
    email: z.string().trim().email().max(160).optional().or(z.literal('')),
    address: z.string().trim().max(180).default(''),
    website_url: z.string().trim().url().max(500).optional().or(z.literal('')),
    instagram_url: z.string().trim().max(300).optional().or(z.literal('')),
    description: z.string().trim().max(1200).default(''),
    opening_hours: z.string().trim().max(180).default(''),
  }),
  catalog: z.object({
    items: z.array(z.object({
      name: z.string().trim().min(1).max(120),
      description: z.string().trim().max(500).default(''),
      price: z.string().trim().max(50).default('Consultar'),
      category: z.string().trim().max(80).default('Geral'),
      image_url: z.string().trim().url().max(1000).optional(),
    })).max(1000).default([]),
  }).default({ items: [] }),
  style_preset: z.enum(STYLE_PRESETS).optional(),
  idempotency_key: z.string().trim().min(8).max(160),
});

function safeEqualHex(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function buildSaasSignature(secret: string, timestamp: string, nonce: string, rawBody: string): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${nonce}.${rawBody}`).digest('hex');
}

export function verifySaasSignature(input: {
  secret: string;
  timestamp: string;
  nonce: string;
  signature: string;
  rawBody: string;
  nowMs?: number;
}): boolean {
  const timestampMs = Number(input.timestamp) * 1000;
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(timestampMs) || Math.abs(nowMs - timestampMs) > 5 * 60 * 1000) return false;
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(input.nonce)) return false;
  const expected = buildSaasSignature(input.secret, input.timestamp, input.nonce, input.rawBody);
  return safeEqualHex(expected, input.signature);
}

function slugify(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 55) || 'empresa';
}

function sendError(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ ok: false, error: { code, message } });
}

async function authenticateService(req: RawRequest, res: Response): Promise<boolean> {
  const secret = process.env.MEUNEGOCIO_SAAS_SHARED_SECRET;
  if (!secret || secret.length < 32) {
    sendError(res, 503, 'SAAS_INTEGRATION_NOT_CONFIGURED', 'Integração SaaS não configurada no servidor.');
    return false;
  }
  const timestamp = String(req.header('x-mnd-timestamp') || '');
  const nonce = String(req.header('x-mnd-nonce') || '');
  const signature = String(req.header('x-mnd-signature') || '');
  const rawBody = (req.rawBody || Buffer.from('')).toString('utf8');
  if (!verifySaasSignature({ secret, timestamp, nonce, signature, rawBody })) {
    sendError(res, 401, 'INVALID_SERVICE_SIGNATURE', 'Assinatura de serviço inválida ou expirada.');
    return false;
  }

  const sb = getSupabaseAdmin();
  if (!sb) {
    sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Banco de dados indisponível para a integração SaaS.');
    return false;
  }
  await sb.from('saas_service_nonces').delete().lt('expires_at', new Date().toISOString());
  const { error } = await sb.from('saas_service_nonces').insert({
    nonce,
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  if (error) {
    if (error.code === '23505') sendError(res, 409, 'REPLAY_DETECTED', 'Esta requisição já foi processada.');
    else sendError(res, 503, 'REPLAY_GUARD_UNAVAILABLE', 'Não foi possível validar a proteção contra repetição.');
    return false;
  }
  return true;
}

function buildBrandProfile(input: z.infer<typeof siteJobSchema>['business'], offerings: z.infer<typeof siteJobSchema>['catalog']['items'], style: DemoStylePreset): BrandEnrichmentProfile {
  return {
    has_website: Boolean(input.website_url),
    has_instagram: Boolean(input.instagram_url),
    website_url: input.website_url || '',
    instagram_handle: (input.instagram_url || '').split('/').filter(Boolean).pop() || '',
    instagram_url: input.instagram_url || '',
    instagram_bio: '',
    tagline: '',
    bio: input.description,
    logo_url: '',
    banner_urls: [],
    product_photos: offerings.filter((item) => item.image_url).map((item) => ({
      url: item.image_url!,
      caption: item.name,
      category: item.category,
      source: 'website' as const,
    })),
    palette_colors: [],
    dominant_color: '',
    opening_hours: input.opening_hours,
    detected_offerings: offerings.map((item) => ({
      name: item.name,
      description: item.description,
      priceLabel: item.price,
      category: item.category,
      ...(item.image_url ? { imageUrl: item.image_url } : {}),
    })),
    style_suggestion: style,
    sources_checked: ['saas_onboarding'],
    extraction_notes: ['Dados informados pelo próprio assinante.'],
    enriched_at: new Date().toISOString(),
  };
}

function buildSyntheticLead(input: z.infer<typeof siteJobSchema>['business'], tenantId: string): Lead {
  const food = /pizz|restaur|hamburg|lanch|padar|açaí|acai|cafeter|confeit|churrasc|food/i.test(input.niche);
  const now = new Date().toISOString();
  return {
    id: `saas-${crypto.randomUUID()}`,
    company_id: tenantId,
    company_name: input.name,
    contact_name: '',
    phone: input.phone,
    whatsapp: input.whatsapp || input.phone,
    email: input.email || '',
    address: input.address,
    neighborhood: '',
    city: input.city,
    state: input.state,
    niche: input.niche,
    category: input.niche,
    segment: food ? 'food' : 'servicos',
    current_website: input.website_url || '',
    website_status: input.website_url ? 'confirmado_ativo' : 'nao_verificado',
    has_digital_menu: null,
    instagram: input.instagram_url || '',
    source_name: 'MeuNegócio Digital',
    source_external_id: '',
    status: 'novo',
    opportunity_score: 0,
    score_explanation: [],
    estimated_value: 0,
    notes: '',
    consent_status: 'pendente',
    consent_origin: '',
    consent_date: null,
    history: [],
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
}

export function registerSaasIntegrationRoutes(app: Express): void {
  app.get('/api/saas/v1/templates', async (req: RawRequest, res) => {
    if (!(await authenticateService(req, res))) return;
    const templates = loadDb().templates.filter((template) => template.is_active).map((template) => ({
      id: template.id,
      name: template.name,
      niche: template.niche,
      segment: template.segment,
      style_preset: template.style_preset,
      accent_color: template.accent_color,
      cover_image_url: template.cover_image_url,
    }));
    res.json({ ok: true, templates });
  });

  app.post('/api/saas/v1/site-jobs', async (req: RawRequest, res) => {
    if (!(await authenticateService(req, res))) return;
    const parsed = siteJobSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'INVALID_SITE_JOB', 'Revise os dados da empresa e do catálogo enviados.');
      return;
    }

    const sb = getSupabaseAdmin();
    if (!sb) {
      sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Banco de dados indisponível.');
      return;
    }

    const input = parsed.data;
    const { data: foundTenant, error: tenantLookupError } = await sb.from('saas_tenants')
      .select('id,status').eq('external_tenant_ref', input.tenant_ref).maybeSingle();
    if (tenantLookupError) {
      sendError(res, 502, 'TENANT_LOOKUP_FAILED', 'Não foi possível consultar a conta do assinante.');
      return;
    }
    let tenant = foundTenant;
    if (tenant) {
      const { error: tenantUpdateError } = await sb.from('saas_tenants').update({
        business_name: input.business.name,
        slug: slugify(input.business.name),
        updated_at: new Date().toISOString(),
      }).eq('id', tenant.id);
      if (tenantUpdateError) {
        sendError(res, 502, 'TENANT_UPDATE_FAILED', 'Não foi possível atualizar os dados da conta.');
        return;
      }
    } else {
      const { data: createdTenant, error: tenantInsertError } = await sb.from('saas_tenants').insert({
        external_tenant_ref: input.tenant_ref,
        business_name: input.business.name,
        slug: slugify(input.business.name),
        status: 'trialing',
      }).select('id,status').single();
      if (tenantInsertError || !createdTenant) {
        sendError(res, 502, 'TENANT_PERSIST_FAILED', 'Não foi possível registrar a conta do assinante.');
        return;
      }
      tenant = createdTenant;
    }
    if (!['active', 'trialing'].includes(tenant.status)) {
      sendError(res, 403, 'TENANT_SUSPENDED', 'A conta não está habilitada para gerar sites.');
      return;
    }

    let { data: subscription, error: subscriptionError } = await sb.from('saas_subscriptions')
      .select('plan_key,status,catalog_item_limit,monthly_generation_limit')
      .eq('tenant_id', tenant.id).maybeSingle();
    if (subscriptionError) {
      sendError(res, 502, 'SUBSCRIPTION_LOOKUP_FAILED', 'Não foi possível validar o plano da conta.');
      return;
    }
    if (!subscription) {
      const { data: trialSubscription, error: trialError } = await sb.from('saas_subscriptions')
        .insert({ tenant_id: tenant.id, plan_key: 'essencial', status: 'trialing' })
        .select('plan_key,status,catalog_item_limit,monthly_generation_limit').single();
      if (trialError || !trialSubscription) {
        sendError(res, 502, 'TRIAL_SETUP_FAILED', 'Não foi possível inicializar o plano de avaliação.');
        return;
      }
      subscription = trialSubscription;
    }
    if (subscription && !['active', 'trialing'].includes(subscription.status)) {
      sendError(res, 403, 'SUBSCRIPTION_INACTIVE', 'A assinatura não está ativa.');
      return;
    }
    const planKey = (subscription?.plan_key || 'essencial') as keyof typeof PLAN_LIMITS;
    const limits = PLAN_LIMITS[planKey] || PLAN_LIMITS.essencial;
    const catalogLimit = subscription?.catalog_item_limit || limits.catalogItems;
    const monthlyLimit = subscription?.monthly_generation_limit || limits.monthlyGenerations;
    if (input.catalog.items.length > catalogLimit) {
      sendError(res, 422, 'CATALOG_LIMIT_EXCEEDED', `O plano permite até ${catalogLimit} itens no catálogo.`);
      return;
    }

    const { data: existingJob } = await sb.from('saas_generation_jobs')
      .select('id,status,site_id,output_revision_id,error_code')
      .eq('tenant_id', tenant.id).eq('idempotency_key', input.idempotency_key).maybeSingle();
    if (existingJob) {
      res.status(200).json({ ok: true, job: existingJob, reused: true });
      return;
    }

    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const { count: generationCount, error: countError } = await sb.from('saas_usage_events')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenant.id).eq('event_type', 'site_generation')
      .gte('created_at', monthStart.toISOString());
    if (countError) {
      sendError(res, 502, 'USAGE_LOOKUP_FAILED', 'Não foi possível validar o limite mensal de gerações.');
      return;
    }
    if ((generationCount || 0) >= monthlyLimit) {
      sendError(res, 429, 'MONTHLY_GENERATION_LIMIT', 'O limite mensal de gerações deste plano foi atingido.');
      return;
    }

    const now = new Date().toISOString();
    const jobId = crypto.randomUUID();
    const { error: jobError } = await sb.from('saas_generation_jobs').insert({
      id: jobId,
      tenant_id: tenant.id,
      idempotency_key: input.idempotency_key,
      status: 'running',
      input_payload: input,
    });
    if (jobError) {
      if (jobError.code === '23505') {
        const { data: racedJob } = await sb.from('saas_generation_jobs')
          .select('id,status,site_id,output_revision_id,error_code')
          .eq('tenant_id', tenant.id).eq('idempotency_key', input.idempotency_key).maybeSingle();
        res.status(200).json({ ok: true, job: racedJob, reused: true });
        return;
      }
      sendError(res, 502, 'JOB_CREATE_FAILED', 'Não foi possível iniciar a geração do site.');
      return;
    }

    try {
      const db = loadDb();
      const segment = /pizz|restaur|hamburg|lanch|padar|açaí|acai|cafeter|confeit|churrasc|food/i.test(input.business.niche) ? 'food' : 'servicos';
      const template = db.templates.find((item) => item.is_active && item.niche.toLowerCase() === input.business.niche.toLowerCase())
        || db.templates.find((item) => item.is_active && item.segment === segment)
        || db.templates.find((item) => item.is_active);
      if (!template) throw new Error('Nenhum modelo ativo disponível para geração.');

      const style = input.style_preset || template.style_preset || 'modern_catalog';
      const lead = buildSyntheticLead(input.business, tenant.id);
      const brand = buildBrandProfile(input.business, input.catalog.items, style);
      const generated = await generateAiCatalogContent({
        lead,
        brandProfile: brand,
        stylePresetOverride: style,
        fallbackCoverUrl: template.cover_image_url,
      });

      const baseSlug = slugify(input.business.name);
      const { data: slugOwner } = await sb.from('saas_sites').select('id')
        .eq('slug', baseSlug).neq('tenant_id', tenant.id).maybeSingle();
      const siteSlug = slugOwner ? `${baseSlug}-${tenant.id.slice(0, 6)}` : baseSlug;
      const { data: existingSite, error: existingSiteError } = await sb.from('saas_sites')
        .select('id,slug,status').eq('tenant_id', tenant.id).maybeSingle();
      if (existingSiteError) throw new Error('Não foi possível consultar o site atual do assinante.');
      const siteWrite = existingSite
        ? await sb.from('saas_sites').update({
            slug: siteSlug,
            business_name: input.business.name,
            template_id: template.id,
            updated_at: new Date().toISOString(),
          }).eq('id', existingSite.id).eq('tenant_id', tenant.id).select('id,slug,status').single()
        : await sb.from('saas_sites').insert({
            tenant_id: tenant.id,
            slug: siteSlug,
            business_name: input.business.name,
            template_id: template.id,
            status: 'draft',
          }).select('id,slug,status').single();
      const site = siteWrite.data;
      const siteError = siteWrite.error;
      if (siteError || !site) throw new Error('Não foi possível salvar o site do assinante.');

      const { data: revisions, error: revisionsError } = await sb.from('saas_site_revisions')
        .select('revision_number').eq('site_id', site.id).order('revision_number', { ascending: false }).limit(1);
      if (revisionsError) throw new Error('Não foi possível consultar o histórico de versões.');
      const revisionNumber = (revisions?.[0]?.revision_number || 0) + 1;
      const payload = {
        brand: input.business,
        theme: { style_preset: generated.style_preset, accent_color: generated.accent_color, palette: generated.palette },
        title: generated.title,
        headline: generated.headline,
        subheadline: generated.subheadline,
        tagline: generated.tagline,
        about: generated.about,
        hours: generated.hours,
        cover_image_url: generated.cover_image_url,
        banner_urls: generated.banner_urls,
        categories: generated.catalog_categories,
        items: generated.items,
        template: { id: template.id, name: template.name, niche_blueprint: template.niche_blueprint },
        seo: { noindex: true, title: generated.title },
      };
      const { data: revision, error: revisionError } = await sb.from('saas_site_revisions').insert({
        tenant_id: tenant.id,
        site_id: site.id,
        revision_number: revisionNumber,
        status: 'draft',
        payload,
      }).select('id,revision_number,status').single();
      if (revisionError || !revision) throw new Error('Não foi possível salvar a versão gerada.');

      const { error: updateSiteError } = await sb.from('saas_sites').update({ current_revision_id: revision.id }).eq('id', site.id).eq('tenant_id', tenant.id);
      if (updateSiteError) throw new Error('A versão foi criada, mas não foi possível atualizar o site.');

      await sb.from('saas_usage_events').insert({
        tenant_id: tenant.id,
        site_id: site.id,
        event_type: 'site_generation',
        quantity: 1,
        metadata: { job_id: jobId, revision_id: revision.id, ai_provider_used: generated.ai_provider_used },
      });
      const { error: finishError } = await sb.from('saas_generation_jobs').update({
        status: 'succeeded',
        site_id: site.id,
        output_revision_id: revision.id,
        finished_at: new Date().toISOString(),
      }).eq('id', jobId).eq('tenant_id', tenant.id);
      if (finishError) throw new Error('A geração foi salva, mas o estado do trabalho não foi atualizado.');

      res.status(201).json({
        ok: true,
        job: { id: jobId, status: 'succeeded', site_id: site.id, revision_id: revision.id },
        site: { id: site.id, slug: site.slug, status: site.status },
        revision: { id: revision.id, number: revision.revision_number, status: revision.status },
        ai_provider_used: generated.ai_provider_used,
        next_step: 'A versão está em rascunho e precisa ser revisada e aprovada antes da publicação.',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha inesperada na geração.';
      await sb.from('saas_generation_jobs').update({
        status: 'failed',
        error_code: 'GENERATION_FAILED',
        error_message: message.slice(0, 500),
        finished_at: new Date().toISOString(),
      }).eq('id', jobId).eq('tenant_id', tenant.id);
      sendError(res, 500, 'GENERATION_FAILED', message);
    }
  });

  app.get('/api/saas/v1/site-jobs/:jobId', async (req: RawRequest, res) => {
    if (!(await authenticateService(req, res))) return;
    if (!z.string().uuid().safeParse(req.params.jobId).success) {
      sendError(res, 400, 'INVALID_JOB_ID', 'Identificador de geração inválido.');
      return;
    }
    const sb = getSupabaseAdmin();
    if (!sb) {
      sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Banco de dados indisponível.');
      return;
    }
    const { data, error } = await sb.from('saas_generation_jobs')
      .select('id,status,site_id,output_revision_id,error_code,error_message,created_at,finished_at')
      .eq('id', req.params.jobId).maybeSingle();
    if (error) {
      sendError(res, 502, 'JOB_LOOKUP_FAILED', 'Não foi possível consultar a geração.');
      return;
    }
    if (!data) {
      sendError(res, 404, 'JOB_NOT_FOUND', 'Geração não encontrada.');
      return;
    }
    res.json({ ok: true, job: data });
  });
}
