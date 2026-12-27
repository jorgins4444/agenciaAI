import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  DEFAULT_COMPANY_ID,
  computeOpportunityScore,
  createSlug,
  isSupabaseMode,
  getSupabaseAdmin,
  loadDb,
  logActivity,
  persistDb,
} from './store.ts';
import { getProviderEnvStatus } from './aiProvider.ts';
import { toUuid } from './supabaseSync.ts';
import { getWhatsAppEnvStatus, isPhoneSuppressed, sendWhatsAppMessage } from './whatsappService.ts';
import {
  getBridgeIntegrationPublicSummary,
  listUnifiedWhatsAppContacts,
  sendMessageViaBridge,
  startOrFindConversation,
} from './whatsappBridgeService.ts';
import {
  WHATSAPP_TEMPLATE_STAGES,
  WHATSAPP_TEMPLATE_STAGE_IDS,
  buildDefaultCommercialPlaybook,
  extractTemplateVariables,
  normalizeTemplate,
  slugifyTemplateName,
  sortWhatsAppTemplates,
} from './whatsappTemplates.ts';
import { normalizeBrazilianPhone } from './tavilyService.ts';
import { buildDemoPublicUrl } from './demoUrl.ts';
import { getZaiPublicStatus, runZaiJob, testZaiConnection } from './zaiService.ts';
import {
  getProspectingEnginesPublicStatus,
  testProspectingEngine,
} from './prospectingEngines.ts';
import {
  cleanCompanyNameForCity,
  findDuplicateLeadConflict,
  formatDuplicateConflictMessage,
  groupDuplicateLeadsByPhone,
  isExampleOrFictitiousLead,
  isValidPublicSourceUrl,
} from './leadVerifier.ts';
import {
  REGISTERED_CITY_STATES,
  getCitiesForState,
  pickRandomCityForState,
} from '../src/data/brazilianCities.ts';
import { ensureRuntimeConfigLoaded } from './runtimeConfig.ts';
import {
  getBaseOrigin,
  getMcpOAuthPublicStatus,
  verifyMcpOAuthAccessToken,
} from './mcpOAuth.ts';
import {
  deleteAllLeadsFromSupabase,
  findLeadById,
  loadLeadsFromSupabase,
  upsertLeadToSupabase,
  upsertLeadsBatchToSupabase,
} from './supabaseLeads.ts';
import {
  callMercadoPagoMcpTool,
  createMercadoPagoCheckout,
  exchangeOrRefreshMercadoPagoToken,
  formatPixCustomerMessage,
  getMercadoPagoPublicStatus,
  getPixSettings,
  listMercadoPagoMcpTools,
  updatePixSettings,
  verifyMercadoPagoPayment,
} from './mercadoPagoService.ts';
import {
  discoverBusinessDigitalPresence,
  generateAiCatalogContent,
  sanitizePublicImageUrl,
  signMediaProxyUrl,
} from './brandEnrichmentService.ts';
import { getBlueprintForNiche, getRichPresetForNiche } from '../src/data/nicheBlueprints.ts';
import type { DemoStylePreset, LeadStatus, SiteTemplate } from '../src/types/domain.ts';

interface JsonRpcRequest {
  jsonrpc: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<unknown> | unknown;
}

const MCP_SERVER_INFO = {
  name: 'agencia-digital-ia-erp',
  version: '1.0.0',
};

const SUPPORTED_PROTOCOLS = ['2025-03-26', '2024-11-05'];

const RATE_LIMIT_MAP = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;

function isMcpEnabled(): boolean {
  const raw = (process.env.MCP_ENABLED ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'no';
}

function getMcpRateLimitMax(): number {
  const parsed = Number(process.env.MCP_RATE_LIMIT_MAX);
  if (!Number.isFinite(parsed)) return 120;
  return Math.min(1000, Math.max(10, Math.round(parsed)));
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getAllowedMcpTokens(): string[] {
  const candidates = [
    process.env.ERP_API_KEY?.trim() || '',
    process.env.MCP_AUTH_API_KEY?.trim() || '',
    ...(process.env.MCP_API_KEYS || '').split(',').map((s) => s.trim()),
  ].filter((k) => k.length >= 16);
  return Array.from(new Set(candidates));
}

let lastForceRefreshAt = 0;
const FORCE_REFRESH_COOLDOWN_MS = 5_000;

function extractProvidedToken(req: Request): string {
  const authHeader = req.headers.authorization || '';
  const apiKeyHeader = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
  const bearer = /^Bearer\s+/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
  return bearer || apiKeyHeader;
}

function sendUnauthorized(req: Request, res: Response, message: string): void {
  const oauth = getMcpOAuthPublicStatus();
  if (oauth.enabled && oauth.configured) {
    const origin = getBaseOrigin(req);
    res.setHeader(
      'WWW-Authenticate',
      `Bearer realm="mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    );
  }
  res.status(401).json({
    jsonrpc: '2.0',
    error: { code: -32001, message },
    id: null,
  });
}

function requireMcpToken(req: Request, res: Response, next: NextFunction): void {
  void (async () => {
    try {
      if (!isMcpEnabled()) {
        res.status(503).json({
          jsonrpc: '2.0',
          error: {
            code: -32003,
            message: 'O servidor MCP está desativado nas configurações do painel.',
          },
          id: null,
        });
        return;
      }

      const provided = extractProvidedToken(req);

      // 1. Verifica token OAuth 2.0 (mcp_at.*) emitido pelo servidor OAuth integrado
      if (provided && provided.startsWith('mcp_at.')) {
        let oauthValid = Boolean(verifyMcpOAuthAccessToken(provided));
        if (!oauthValid && Date.now() - lastForceRefreshAt >= FORCE_REFRESH_COOLDOWN_MS) {
          lastForceRefreshAt = Date.now();
          await ensureRuntimeConfigLoaded(true);
          oauthValid = Boolean(verifyMcpOAuthAccessToken(provided));
        }
        if (!oauthValid) {
          sendUnauthorized(req, res, 'Token OAuth inválido ou expirado. Reautentique ou renove o token em /oauth/token.');
          return;
        }
      } else {
        // 2. Verifica chave estática ERP_API_KEY / MCP_AUTH_API_KEY
        let allowed = getAllowedMcpTokens();
        const matchesInitial =
          Boolean(provided) && allowed.some((expected) => timingSafeEqualStr(provided, expected));
        if (!matchesInitial && Date.now() - lastForceRefreshAt >= FORCE_REFRESH_COOLDOWN_MS) {
          lastForceRefreshAt = Date.now();
          await ensureRuntimeConfigLoaded(true);
          allowed = getAllowedMcpTokens();
        }

        const oauth = getMcpOAuthPublicStatus();
        if (allowed.length === 0 && !(oauth.enabled && oauth.configured)) {
          sendUnauthorized(
            req,
            res,
            'Configure ERP_API_KEY ou OAuth 2.0 (Client ID e Secret) em Configurações → Servidor MCP.',
          );
          return;
        }

        if (!provided) {
          sendUnauthorized(
            req,
            res,
            req.method === 'GET'
              ? 'Nenhum cabeçalho Authorization foi enviado. Para checar status use /api/mcp/health; para conectar uma IA use POST /api/mcp com Authorization: Bearer <TOKEN> ou OAuth 2.0.'
              : 'Token ausente. Envie Authorization: Bearer <ERP_API_KEY> ou um access_token OAuth 2.0.',
          );
          return;
        }

        if (!allowed.some((expected) => timingSafeEqualStr(provided, expected))) {
          sendUnauthorized(
            req,
            res,
            'O token enviado não confere com ERP_API_KEY nem com um token OAuth 2.0 válido. Confira as credenciais em Configurações → Servidor MCP.',
          );
          return;
        }
      }

      const keyHash = crypto.createHash('sha256').update(provided).digest('hex').slice(0, 12);
      const now = Date.now();
      const bucket = RATE_LIMIT_MAP.get(keyHash);
      const rateLimitMax = getMcpRateLimitMax();
      if (!bucket || now >= bucket.resetAt) {
        RATE_LIMIT_MAP.set(keyHash, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
      } else if (bucket.count >= rateLimitMax) {
        res.status(429).json({
          jsonrpc: '2.0',
          error: { code: -32002, message: 'Limite de requisições MCP excedido. Aguarde alguns segundos.' },
          id: null,
        });
        return;
      } else {
        bucket.count += 1;
      }

      next();
    } catch (err) {
      next(err);
    }
  })();
}

function buildTools(): ToolDefinition[] {
  return [
    // Saúde, Dashboard, Relatórios, IA & Automações
    {
      name: 'erp_health',
      description: 'Verifica se o backend principal do ERP está saudável e acessível.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({
        status: 'ok',
        timestamp: new Date().toISOString(),
        timezone: 'America/Sao_Paulo',
        supabase_configured: isSupabaseMode(),
        providers: getProviderEnvStatus(),
        whatsapp: getWhatsAppEnvStatus(),
      }),
    },
    {
      name: 'dashboard_overview',
      description: 'Retorna KPIs executivos e resumo geral da operação da Agência Digital IA.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        const activeLeads = db.leads.filter((l) => !l.deleted_at);
        return {
          total_leads: activeLeads.length,
          qualified_leads: activeLeads.filter((l) => l.status === 'qualificado').length,
          authorized_contacts: activeLeads.filter((l) => l.consent_status === 'autorizado').length,
          demos_count: db.demonstrations.length,
          active_conversations: db.conversations.filter((c) => c.status === 'ia_ativa' || c.status === 'humano').length,
          proposals_count: db.proposals.length,
          orders_paid_count: db.orders.filter((o) => o.status === 'pago').length,
          paid_revenue_brl: db.orders.filter((o) => o.status === 'pago').reduce((a, o) => a + o.amount, 0),
          pending_revenue_brl: db.orders
            .filter((o) => o.status === 'aguardando_pagamento')
            .reduce((a, o) => a + o.amount, 0),
          clients_count: db.clients.length,
          hosting_sites_count: db.hosting_sites.length,
          open_tickets_count: db.tickets.filter((t) => t.status !== 'resolvido').length,
        };
      },
    },
    {
      name: 'reports_summary',
      description: 'Retorna relatórios consolidados de prospecção, vendas, demos e receita.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        const activeLeads = db.leads.filter((l) => !l.deleted_at);
        const byNicheMap = new Map<string, number>();
        const byCityMap = new Map<string, number>();
        activeLeads.forEach((l) => {
          byNicheMap.set(l.niche, (byNicheMap.get(l.niche) || 0) + 1);
          byCityMap.set(`${l.city}/${l.state}`, (byCityMap.get(`${l.city}/${l.state}`) || 0) + 1);
        });
        return {
          by_niche: Array.from(byNicheMap.entries()).map(([name, total]) => ({ name, total })),
          by_city: Array.from(byCityMap.entries()).map(([name, total]) => ({ name, total })),
          ai_cost_total_brl: Number(db.ai_usage_logs.reduce((acc, l) => acc + l.estimated_cost_brl, 0).toFixed(4)),
          ai_calls_count: db.ai_usage_logs.length,
          total_revenue_brl: db.orders.filter((o) => o.status === 'pago').reduce((a, o) => a + o.amount, 0),
          pending_revenue_brl: db.orders
            .filter((o) => o.status === 'aguardando_pagamento')
            .reduce((a, o) => a + o.amount, 0),
          consent_rate_pct:
            activeLeads.length > 0
              ? Number(
                  ((activeLeads.filter((l) => l.consent_status === 'autorizado').length / activeLeads.length) * 100).toFixed(1),
                )
              : 0,
        };
      },
    },
    {
      name: 'reports_get_revenue',
      description: 'Obtém indicadores de receita, conversão e desempenho financeiro do ERP.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        return {
          total_revenue_brl: db.orders.filter((o) => o.status === 'pago').reduce((a, o) => a + o.amount, 0),
          pending_revenue_brl: db.orders
            .filter((o) => o.status === 'aguardando_pagamento')
            .reduce((a, o) => a + o.amount, 0),
          orders_paid: db.orders.filter((o) => o.status === 'pago').length,
          orders_pending: db.orders.filter((o) => o.status === 'aguardando_pagamento').length,
          mrr_brl: db.clients.filter((c) => c.status === 'ativo').reduce((a, c) => a + (c.monthly_fee || 0), 0),
        };
      },
    },
    {
      name: 'commerce_summary',
      description: 'Retorna o resumo comercial consolidado (propostas, pedidos, pagamentos e clientes).',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        return {
          proposals: db.proposals,
          orders: db.orders,
          payments: db.payments,
          clients: db.clients,
        };
      },
    },
    {
      name: 'ai_dashboard',
      description: 'Consulta o painel da central de IA (configuração do agente, provedores e execuções recentes).',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        return {
          providers: getProviderEnvStatus(),
          agent: db.ai_agent,
          usage_logs_recent: db.ai_usage_logs.slice(0, 20),
          executions_recent: (db.ai_agent_executions || []).slice(0, 20),
          schedules: db.ai_agent_schedules || [],
        };
      },
    },
    {
      name: 'ai_agent_update',
      description: 'Atualiza pelo MCP a identidade, personalidade, regras comerciais, gatilhos de transferência e parâmetros do agente comercial principal no ERP. Use sempre que o administrador solicitar mudanças nas regras do agente.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 80 },
          personality: { type: 'string', minLength: 10, maxLength: 600 },
          rules: { type: 'array', items: { type: 'string', minLength: 3, maxLength: 500 }, maxItems: 30 },
          handoff_triggers: { type: 'array', items: { type: 'string', minLength: 3, maxLength: 300 }, maxItems: 20 },
          initial_price: { type: 'number', minimum: 0, maximum: 100000 },
          hosting_price: { type: 'number', minimum: 0, maximum: 10000 },
          domain_price: { type: 'number', minimum: 0, maximum: 10000 },
          maintenance_price: { type: 'number', minimum: 0, maximum: 10000 },
          max_discount_pct: { type: 'number', minimum: 0, maximum: 50 },
          is_active: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z.object({
          name: z.string().trim().min(2).max(80).optional(),
          personality: z.string().trim().min(10).max(600).optional(),
          rules: z.array(z.string().trim().min(3).max(500)).max(30).optional(),
          handoff_triggers: z.array(z.string().trim().min(3).max(300)).max(20).optional(),
          initial_price: z.number().min(0).max(100000).optional(),
          hosting_price: z.number().min(0).max(10000).optional(),
          domain_price: z.number().min(0).max(10000).optional(),
          maintenance_price: z.number().min(0).max(10000).optional(),
          max_discount_pct: z.number().min(0).max(50).optional(),
          is_active: z.boolean().optional(),
        }).strict().refine((value) => Object.keys(value).length > 0, 'Informe ao menos um campo para atualizar.');
        const parsed = input.parse(args);
        const db = loadDb();
        Object.assign(db.ai_agent, parsed);
        persistDb();
        logActivity('ai_agent', db.ai_agent.id, 'atualizacao_mcp', 'Configuração e regras do agente comercial atualizadas via MCP.', 'Integração MCP');
        return { agent: db.ai_agent, updated_fields: Object.keys(parsed) };
      },
    },
    {
      name: 'ai_team_agent_update',
      description: 'Atualiza instruções operacionais e permissões de um agente especializado da equipe pelo MCP, sem ativá-lo automaticamente.',
      inputSchema: {
        type: 'object',
        required: ['slug'],
        properties: {
          slug: { type: 'string', minLength: 2, maxLength: 80 },
          system_instructions: { type: 'string', minLength: 20, maxLength: 6000 },
          description: { type: 'string', minLength: 5, maxLength: 500 },
          role: { type: 'string', minLength: 3, maxLength: 160 },
          enabled: { type: 'boolean' },
          autonomy_mode: { type: 'string', enum: ['assistido', 'aprovacao_obrigatoria', 'manual'] },
          allowed_tools: { type: 'array', items: { type: 'string', minLength: 2, maxLength: 120 }, maxItems: 50 },
          denied_actions: { type: 'array', items: { type: 'string', minLength: 2, maxLength: 120 }, maxItems: 50 },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z.object({
          slug: z.string().trim().min(2).max(80),
          system_instructions: z.string().trim().min(20).max(6000).optional(),
          description: z.string().trim().min(5).max(500).optional(),
          role: z.string().trim().min(3).max(160).optional(),
          enabled: z.boolean().optional(),
          autonomy_mode: z.enum(['assistido', 'aprovacao_obrigatoria', 'manual']).optional(),
          allowed_tools: z.array(z.string().trim().min(2).max(120)).max(50).optional(),
          denied_actions: z.array(z.string().trim().min(2).max(120)).max(50).optional(),
        }).strict().refine((value) => Object.keys(value).length > 1, 'Informe ao menos um campo além de slug.');
        const parsed = input.parse(args);
        const db = loadDb();
        const agent = (db.ai_team_agents || []).find((item) => item.company_id === DEFAULT_COMPANY_ID && item.slug === parsed.slug);
        if (!agent) throw new Error('Agente especializado não encontrado para esta empresa.');
        const { slug: _slug, ...updates } = parsed;
        Object.assign(agent, updates, { updated_at: new Date().toISOString() });
        persistDb();
        logActivity('ai_team_agent', agent.id, 'atualizacao_mcp', `${agent.display_name} atualizado via MCP.`, 'Integração MCP');
        return { agent, updated_fields: Object.keys(updates) };
      },
    },
    {
      name: 'automation_status',
      description: 'Retorna o estado do agendador e tarefas de automação do ERP.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        return { scheduler: db.scheduler, tasks: db.tasks };
      },
    },
    {
      name: 'automation_run_task',
      description: 'Dispara manualmente a execução de uma tarefa de automação pelo ID.',
      inputSchema: {
        type: 'object',
        required: ['task_id'],
        properties: { task_id: { type: 'string' } },
      },
      execute: (args) => {
        const { task_id } = z.object({ task_id: z.string().min(1) }).parse(args);
        const db = loadDb();
        const task = db.tasks.find((t) => t.id === task_id);
        if (!task) throw new Error('Tarefa de automação não encontrada.');
        task.status = 'concluida';
        task.next_run_at = new Date().toISOString();
        task.attempts += 1;
        persistDb();
        logActivity('automation', task.id, 'execucao_manual', `Tarefa executada via MCP: ${task.label}`, 'Integração MCP');
        return { task };
      },
    },

    // Leads CRM & Prospecção
    {
      name: 'leads_list',
      description: 'Lista leads do CRM com filtros opcionais por busca, status, estado (UF), nicho ou cidade.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          status: { type: 'string' },
          state: { type: 'string' },
          niche: { type: 'string' },
          city: { type: 'string' },
        },
      },
      execute: async (args) => {
        const filters = z
          .object({
            search: z.string().optional(),
            status: z.string().optional(),
            state: z.string().optional(),
            niche: z.string().optional(),
            city: z.string().optional(),
          })
          .parse(args);
        const norm = (v: string) =>
          v
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim();
        await loadLeadsFromSupabase();
        const db = loadDb();
        let leads = db.leads.filter((l) => !l.deleted_at);
        const exampleLeadsCount = leads.filter((l) => isExampleOrFictitiousLead(l)).length;
        if (filters.status) leads = leads.filter((l) => l.status === filters.status);
        if (filters.state) {
          const uf = filters.state.trim().toUpperCase();
          leads = leads.filter((l) => (l.state || '').trim().toUpperCase() === uf);
        }
        if (filters.niche) {
          const n = norm(filters.niche);
          leads = leads.filter((l) => norm(l.niche).includes(n));
        }
        if (filters.city) {
          const c = norm(filters.city);
          leads = leads.filter((l) => norm(l.city).includes(c));
        }
        if (filters.search) {
          const q = norm(filters.search);
          leads = leads.filter(
            (l) =>
              norm(l.company_name).includes(q) ||
              norm(l.contact_name).includes(q) ||
              norm(l.city).includes(q) ||
              norm(l.state).includes(q) ||
              norm(l.niche).includes(q) ||
              norm(l.neighborhood || '').includes(q) ||
              l.phone.includes(q) ||
              l.whatsapp.includes(q),
          );
        }
        return { leads, total: leads.length, example_leads_count: exampleLeadsCount };
      },
    },
    {
      name: 'leads_create',
      description: 'Cria um novo lead empresarial no CRM (com opção de já pesquisar site e Instagram públicos automaticamente).',
      inputSchema: {
        type: 'object',
        required: ['company_name', 'city', 'state', 'niche'],
        properties: {
          company_name: { type: 'string' },
          contact_name: { type: 'string' },
          phone: { type: 'string' },
          whatsapp: { type: 'string' },
          email: { type: 'string' },
          city: { type: 'string' },
          state: { type: 'string' },
          niche: { type: 'string' },
          segment: { type: 'string', enum: ['food', 'servicos'] },
          current_website: { type: 'string' },
          instagram: { type: 'string' },
          notes: { type: 'string' },
          auto_enrich_brand: {
            type: 'boolean',
            description: 'Se true, pesquisa anonimamente site e Instagram públicos após cadastrar o lead.',
          },
        },
      },
      execute: async (args) => {
        const input = z
          .object({
            company_name: z.string().trim().min(2).max(160),
            contact_name: z.string().trim().optional().default(''),
            phone: z.string().trim().optional().default(''),
            whatsapp: z.string().trim().optional().default(''),
            email: z.string().trim().email().optional().or(z.literal('')).default(''),
            city: z.string().trim().min(2).max(100),
            state: z.string().trim().length(2),
            niche: z.string().trim().min(2).max(80),
            segment: z.enum(['food', 'servicos']).default('servicos'),
            current_website: z.string().trim().optional().default(''),
            instagram: z.string().trim().optional().default(''),
            notes: z.string().trim().max(1000).optional().default(''),
            auto_enrich_brand: z.boolean().optional().default(false),
          })
          .parse(args);
        await loadLeadsFromSupabase();
        const db = loadDb();
        const normPhone = normalizeBrazilianPhone(input.phone || '');
        const normWa = normalizeBrazilianPhone(input.whatsapp || input.phone || '');
        const normEmail = (input.email || '').trim().toLowerCase();
        const conflict = findDuplicateLeadConflict(
          {
            company_name: input.company_name,
            phone: normPhone,
            whatsapp: normWa,
            email: normEmail,
          },
          db.leads,
        );
        if (conflict) {
          throw new Error(formatDuplicateConflictMessage(conflict));
        }
        const now = new Date().toISOString();
        const { score, explanation } = computeOpportunityScore({
          current_website: input.current_website,
          website_status: input.current_website ? 'nao_verificado' : 'confirmado_inexistente',
          whatsapp: normWa,
          phone: normPhone,
          email: normEmail,
          instagram: input.instagram,
          segment: input.segment,
          niche: input.niche,
        });
        const lead: (typeof db.leads)[number] = {
          id: `lead-${crypto.randomUUID().slice(0, 8)}`,
          company_id: DEFAULT_COMPANY_ID,
          company_name: input.company_name,
          contact_name: input.contact_name,
          phone: normalizeBrazilianPhone(input.phone || ''),
          whatsapp: normalizeBrazilianPhone(input.whatsapp || input.phone || ''),
          email: input.email || '',
          address: '',
          neighborhood: '',
          city: input.city,
          state: input.state.toUpperCase(),
          niche: input.niche,
          category: input.niche,
          segment: input.segment,
          current_website: input.current_website,
          website_status: (input.current_website ? 'nao_verificado' : 'confirmado_inexistente') as
            | 'nao_verificado'
            | 'confirmado_inexistente'
            | 'confirmado_ativo'
            | 'em_analise',
          has_digital_menu: input.segment === 'food' ? false : null,
          instagram: input.instagram,
          source_name: 'Integração MCP',
          source_external_id: '',
          status: 'novo' as LeadStatus,
          opportunity_score: score,
          score_explanation: explanation,
          estimated_value: 250,
          notes: input.notes,
          consent_status: 'pendente' as const,
          consent_origin: '',
          consent_date: null,
          brand_profile: null,
          history: [{ at: now, event: 'Lead criado via MCP', actor: 'Integração MCP' }],
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        if (input.auto_enrich_brand) {
          const brand = await discoverBusinessDigitalPresence({
            companyName: lead.company_name,
            city: lead.city,
            state: lead.state,
            niche: lead.niche,
            segment: lead.segment,
            websiteUrl: lead.current_website,
            instagramUrl: lead.instagram,
          });
          lead.brand_profile = brand;
          if (!lead.current_website && brand.website_url) {
            lead.current_website = brand.website_url;
            lead.website_status = 'confirmado_ativo';
          }
          if (!lead.instagram && brand.instagram_url) {
            lead.instagram = brand.instagram_url;
          }
          const rescored = computeOpportunityScore(lead);
          lead.opportunity_score = rescored.score;
          lead.score_explanation = rescored.explanation;
        }
        db.leads.unshift(lead);
        persistDb();
        await upsertLeadToSupabase(lead);
        logActivity('leads', lead.id, 'criacao', `Lead criado via MCP: ${lead.company_name}`, 'Integração MCP');
        return { lead };
      },
    },
    {
      name: 'leads_update',
      description: 'Atualiza dados, site, Instagram ou status de um lead existente no CRM.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
          company_name: { type: 'string' },
          contact_name: { type: 'string' },
          phone: { type: 'string' },
          whatsapp: { type: 'string' },
          email: { type: 'string' },
          current_website: { type: 'string' },
          website_status: {
            type: 'string',
            enum: ['confirmado_ativo', 'confirmado_inexistente', 'nao_verificado', 'em_analise'],
          },
          instagram: { type: 'string' },
          status: { type: 'string' },
          notes: { type: 'string' },
        },
      },
      execute: async (args) => {
        const input = z
          .object({
            id: z.string().min(1),
            company_name: z.string().trim().min(2).optional(),
            contact_name: z.string().trim().optional(),
            phone: z.string().trim().optional(),
            whatsapp: z.string().trim().optional(),
            email: z.string().trim().optional(),
            current_website: z.string().trim().optional(),
            website_status: z
              .enum(['confirmado_ativo', 'confirmado_inexistente', 'nao_verificado', 'em_analise'])
              .optional(),
            instagram: z.string().trim().optional(),
            status: z.string().trim().optional(),
            notes: z.string().trim().optional(),
          })
          .parse(args);
        await loadLeadsFromSupabase();
        const db = loadDb();
        const found = findLeadById(db.leads, input.id);
        const lead = found && !found.deleted_at ? found : undefined;
        if (!lead) throw new Error('Lead não encontrado.');
        const nextPhone = input.phone !== undefined ? normalizeBrazilianPhone(input.phone) : lead.phone;
        const nextWa = input.whatsapp !== undefined ? normalizeBrazilianPhone(input.whatsapp) : lead.whatsapp;
        const nextEmail = input.email !== undefined ? input.email.trim().toLowerCase() : (lead.email || '').trim().toLowerCase();
        const nextName = input.company_name !== undefined ? input.company_name : lead.company_name;
        if (
          nextName !== lead.company_name ||
          nextPhone !== lead.phone ||
          nextWa !== lead.whatsapp ||
          nextEmail !== (lead.email || '').trim().toLowerCase()
        ) {
          const conflict = findDuplicateLeadConflict(
            { company_name: nextName, phone: nextPhone, whatsapp: nextWa, email: nextEmail },
            db.leads,
            lead.id,
          );
          if (conflict) {
            throw new Error(formatDuplicateConflictMessage(conflict, 'Atualização bloqueada por duplicidade'));
          }
        }
        if (input.company_name !== undefined) lead.company_name = nextName;
        if (input.contact_name !== undefined) lead.contact_name = input.contact_name;
        if (input.phone !== undefined) lead.phone = nextPhone;
        if (input.whatsapp !== undefined) lead.whatsapp = nextWa;
        if (input.email !== undefined) lead.email = nextEmail;
        if (input.current_website !== undefined) lead.current_website = input.current_website;
        if (input.website_status !== undefined) lead.website_status = input.website_status;
        if (input.instagram !== undefined) lead.instagram = input.instagram;
        if (input.status !== undefined) lead.status = input.status as LeadStatus;
        if (input.notes !== undefined) lead.notes = input.notes;
        const rescored = computeOpportunityScore(lead);
        lead.opportunity_score = rescored.score;
        lead.score_explanation = rescored.explanation;
        lead.updated_at = new Date().toISOString();
        lead.history.unshift({ at: lead.updated_at, event: 'Lead atualizado via MCP', actor: 'Integração MCP' });
        persistDb();
        await upsertLeadToSupabase(lead);
        return { lead };
      },
    },
    {
      name: 'leads_find_duplicates',
      description: 'Identifica grupos de leads ativos que compartilham o mesmo telefone ou WhatsApp (com recomendação de qual registro manter).',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      execute: async () => {
        await loadLeadsFromSupabase();
        const db = loadDb();
        return groupDuplicateLeadsByPhone(db.leads);
      },
    },
    {
      name: 'leads_delete_duplicates',
      description: 'Remove (exclusão lógica) leads duplicados informados por ID após identificação de contatos com o mesmo número de telefone.',
      inputSchema: {
        type: 'object',
        required: ['lead_ids'],
        properties: {
          lead_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'IDs dos leads duplicados que devem ser apagados.',
          },
        },
      },
      execute: async (args) => {
        const input = z
          .object({
            lead_ids: z.array(z.string().trim().min(1)).min(1).max(1000),
          })
          .parse(args);
        await loadLeadsFromSupabase(true);
        const db = loadDb();
        const targetIds = new Set(input.lead_ids);
        const now = new Date().toISOString();
        const removed: typeof db.leads = [];
        for (const lead of db.leads) {
          if (lead.deleted_at || !targetIds.has(lead.id)) continue;
          lead.deleted_at = now;
          lead.updated_at = now;
          lead.history.unshift({
            at: now,
            event: 'Removido via MCP na limpeza de contatos duplicados',
            actor: 'Integração MCP',
          });
          removed.push(lead);
        }
        if (removed.length > 0) {
          persistDb();
          await upsertLeadsBatchToSupabase(removed);
          logActivity(
            'leads',
            null,
            'limpeza_duplicados_mcp',
            `${removed.length} lead(s) duplicado(s) removido(s) via MCP.`,
            'Integração MCP',
          );
        }
        return {
          deleted_count: removed.length,
          deleted_ids: removed.map((l) => l.id),
          duplicates: groupDuplicateLeadsByPhone(db.leads),
        };
      },
    },
    {
      name: 'leads_record_consent',
      description: 'Registra autorização ou revogação (opt-out) de contato comercial para um lead.',
      inputSchema: {
        type: 'object',
        required: ['id', 'channel', 'status', 'origin'],
        properties: {
          id: { type: 'string' },
          channel: { type: 'string', enum: ['whatsapp', 'email', 'telefone'] },
          status: { type: 'string', enum: ['autorizado', 'revogado'] },
          origin: { type: 'string' },
          evidence_note: { type: 'string' },
        },
      },
      execute: async (args) => {
        const input = z
          .object({
            id: z.string().min(1),
            channel: z.enum(['whatsapp', 'email', 'telefone']),
            status: z.enum(['autorizado', 'revogado']),
            origin: z.string().min(2),
            evidence_note: z.string().optional().default(''),
          })
          .parse(args);
        await loadLeadsFromSupabase();
        const db = loadDb();
        const found = findLeadById(db.leads, input.id);
        const lead = found && !found.deleted_at ? found : undefined;
        if (!lead) throw new Error('Lead não encontrado.');
        const now = new Date().toISOString();
        const consent = {
          id: `cons-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: lead.id,
          channel: input.channel,
          status: input.status,
          origin: input.origin,
          evidence_note: input.evidence_note,
          recorded_at: now,
          recorded_by: 'Integração MCP',
        };
        db.consents.unshift(consent);
        lead.consent_status = input.status;
        lead.consent_origin = input.origin;
        lead.consent_date = now;
        lead.updated_at = now;
        persistDb();
        await upsertLeadToSupabase(lead, consent);
        return { consent, lead };
      },
    },
    {
      name: 'leads_delete',
      description: 'Arquiva (exclusão lógica) um lead específico do CRM pelo ID, sincronizando com o Supabase.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
        },
      },
      execute: async (args) => {
        const { id } = z.object({ id: z.string().min(1) }).parse(args);
        await loadLeadsFromSupabase(true);
        const db = loadDb();
        const found = findLeadById(db.leads, id);
        const lead = found && !found.deleted_at ? found : undefined;
        if (!lead) throw new Error('Lead não encontrado.');
        const now = new Date().toISOString();
        lead.deleted_at = now;
        lead.updated_at = now;
        lead.history.unshift({
          at: now,
          event: 'Lead arquivado (exclusão lógica) via MCP',
          actor: 'Integração MCP',
        });
        persistDb();
        const sbSave = await upsertLeadToSupabase(lead);
        if (!sbSave.ok && isSupabaseMode()) {
          throw new Error(`Falha ao excluir lead no Supabase: ${sbSave.error}`);
        }
        logActivity('leads', lead.id, 'exclusao_logica', `Lead arquivado via MCP: ${lead.company_name}`, 'Integração MCP');
        return { deleted: true, id: lead.id, company_name: lead.company_name };
      },
    },
    {
      name: 'leads_cleanup_examples',
      description: 'Identifica e remove todos os leads de exemplo/fictícios da base (sincronizando com o Supabase).',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: async () => {
        await loadLeadsFromSupabase(true);
        const db = loadDb();
        const now = new Date().toISOString();
        const removed: typeof db.leads = [];
        for (const lead of db.leads) {
          if (lead.deleted_at) continue;
          if (isExampleOrFictitiousLead(lead)) {
            lead.deleted_at = now;
            lead.updated_at = now;
            lead.history.unshift({
              at: now,
              event: 'Removido na limpeza de leads de exemplo fictícios via MCP',
              actor: 'Integração MCP',
            });
            removed.push(lead);
          }
        }
        if (removed.length > 0) {
          persistDb();
          const sbSave = await upsertLeadsBatchToSupabase(removed);
          if (!sbSave.ok && isSupabaseMode()) {
            throw new Error(`Falha ao remover leads de exemplo no Supabase: ${sbSave.error}`);
          }
          logActivity(
            'leads',
            null,
            'limpeza_exemplos',
            `${removed.length} lead(s) de exemplo fictício removido(s) via MCP.`,
            'Integração MCP',
          );
        }
        return {
          removed_count: removed.length,
          removed_names: removed.map((l) => l.company_name),
        };
      },
    },
    {
      name: 'leads_delete_all',
      description: 'Apaga PERMANENTEMENTE todos os leads e registros de consentimento do sistema (Supabase e base local). Exige confirm_text igual a "APAGAR".',
      inputSchema: {
        type: 'object',
        required: ['confirm_text'],
        properties: {
          confirm_text: { type: 'string', description: 'Confirmação obrigatória: envie exatamente "APAGAR".' },
        },
      },
      execute: async (args) => {
        const { confirm_text } = z.object({ confirm_text: z.string().trim() }).parse(args);
        if (confirm_text.toUpperCase() !== 'APAGAR') {
          throw new Error('Confirmação inválida. Envie confirm_text: "APAGAR" para apagar todos os leads.');
        }
        await loadLeadsFromSupabase(true);
        const db = loadDb();
        const previousCount = db.leads.filter((l) => !l.deleted_at).length;
        const totalStored = db.leads.length;

        const sbDel = await deleteAllLeadsFromSupabase(DEFAULT_COMPANY_ID);
        if (!sbDel.ok && isSupabaseMode()) {
          throw new Error(`Falha ao apagar leads no Supabase: ${sbDel.error}`);
        }

        db.leads = [];
        db.consents = [];
        persistDb();

        logActivity(
          'leads',
          null,
          'exclusao_total_leads',
          `Exclusão total via MCP: ${previousCount} lead(s) ativo(s) (${totalStored} registro(s) no total) removido(s) permanentemente.`,
          'Integração MCP',
        );
        return { deleted_count: previousCount, total_removed: totalStored };
      },
    },
    {
      name: 'prospecting_start_job',
      description: `Inicia uma prospecção real usando fontes gratuitas (OpenStreetMap Overpass, Nominatim e Photon), leitura de sites/listas públicas e enriquecimento de CNPJ ativo em cascata gratuita (BrasilAPI, Minha Receita, OpenCNPJ e CNPJ.ws), além de Keenable Search, Parallel MCP, GLM Z.AI ou modo combinado. Aceita max_results = 0 (ilimitado) ou >= 30. Quando city for omitida nos estados cadastrados (${REGISTERED_CITY_STATES.join(', ')}), sorteia automaticamente um município oficial do IBGE.`,
      inputSchema: {
        type: 'object',
        required: ['state', 'niche'],
        properties: {
          state: { type: 'string' },
          city: { type: 'string' },
          niche: { type: 'string' },
          subcategory: { type: 'string' },
          keywords: { type: 'string' },
          segment: { type: 'string', enum: ['food', 'servicos'] },
          max_results: { type: 'number', description: 'Mínimo 30 ou 0 para ilimitado (padrão 30).' },
          search_depth: { type: 'string', enum: ['basic', 'advanced'] },
          engine: { type: 'string', enum: ['keenable', 'parallel', 'openstreetmap', 'hybrid', 'zai'] },
          require_phone: { type: 'boolean' },
          require_website: { type: 'boolean' },
          require_instagram: { type: 'boolean' },
          enrich_digital_presence: {
            type: 'boolean',
            description: 'Se true, analisa site e Instagram públicos dos primeiros resultados para extrair fotos, banners e estilo visual.',
          },
        },
      },
      execute: async (args) => {
        const input = z
          .object({
            state: z.string().trim().min(2),
            city: z.string().trim().max(100).optional().default(''),
            niche: z.string().trim().min(2),
            subcategory: z.string().optional().default(''),
            keywords: z.string().optional().default(''),
            segment: z.enum(['food', 'servicos']).default('servicos'),
            max_results: z
              .number()
              .int()
              .refine((v) => v === 0 || v >= 30, 'Use no mínimo 30 ou 0 para ilimitado.')
              .default(30),
            search_depth: z.enum(['basic', 'advanced']).default('advanced'),
            engine: z.enum(['keenable', 'parallel', 'openstreetmap', 'hybrid', 'zai']).optional(),
            require_phone: z.boolean().optional().default(false),
            require_website: z.boolean().optional().default(false),
            require_instagram: z.boolean().optional().default(false),
            enrich_digital_presence: z.boolean().optional().default(false),
          })
          .parse(args);
        const stateUf = input.state.toUpperCase();
        let city = input.city;
        if (!city) {
          const stateCities = getCitiesForState(stateUf);
          if (stateCities.length === 0) {
            throw new Error(
              `Informe a cidade para ${stateUf} ou use um estado cadastrado (${REGISTERED_CITY_STATES.join(', ')}) para sorteio automático.`,
            );
          }
          const lastCity = (loadDb().prospect_searches.find((s) => s.state.toUpperCase() === stateUf)?.city || '').toLowerCase();
          const pool = stateCities.length > 1 ? stateCities.filter((c) => c.toLowerCase() !== lastCity) : stateCities;
          city = pool[Math.floor(Math.random() * pool.length)] || pickRandomCityForState(stateUf) || stateCities[0];
        }
        const job = await runZaiJob(
          {
            ...input,
            state: stateUf,
            city,
          },
          'Integração MCP',
        );
        return { job };
      },
    },
    {
      name: 'prospecting_import_candidates',
      description: 'Importa candidatos verificados de uma pesquisa de prospecção (job_id) para o CRM e Supabase, aplicando barreira anti-fictícios e deduplicação.',
      inputSchema: {
        type: 'object',
        required: ['job_id'],
        properties: {
          job_id: { type: 'string' },
          candidate_temp_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'Opcional: IDs (temp_id) específicos. Se omitido, importa todos os candidatos válidos não duplicados do job.',
          },
        },
      },
      execute: async (args) => {
        const input = z
          .object({
            job_id: z.string().min(1),
            candidate_temp_ids: z.array(z.string()).optional(),
          })
          .parse(args);
        await loadLeadsFromSupabase(true);
        const db = loadDb();
        const job = (db.tavily_jobs || []).find((j) => j.id === input.job_id);
        if (!job) throw new Error('Pesquisa de prospecção (job_id) não encontrada.');

        const chosenSet = input.candidate_temp_ids && input.candidate_temp_ids.length > 0
          ? new Set(input.candidate_temp_ids)
          : null;
        const selected = job.candidates.filter((c) =>
          chosenSet ? chosenSet.has(c.temp_id) : !c.duplicate_in_crm && !c.duplicate_in_batch,
        );

        let imported = 0;
        let skipped = 0;
        let rejectedUnverified = 0;
        const skippedByReason = { phone: 0, email: 0, name: 0, source_id: 0 };
        const createdLeads: typeof db.leads = [];
        const now = new Date().toISOString();

        for (const item of selected) {
          if (
            isExampleOrFictitiousLead({
              company_name: item.company_name,
              source_external_id: item.source_external_id,
              current_website: item.current_website,
              source_url: item.source_url,
            }) ||
            !isValidPublicSourceUrl(item.source_url || '')
          ) {
            rejectedUnverified += 1;
            continue;
          }
          const cleanedName = cleanCompanyNameForCity(item.company_name, item.city, item.state);
          if (cleanedName.length >= 2) {
            item.company_name = cleanedName;
          }
          const normPhone = normalizeBrazilianPhone(item.phone || '');
          const normWa = normalizeBrazilianPhone(item.whatsapp || '');
          const normEmail = (item.email || '').trim().toLowerCase();
          const conflict = findDuplicateLeadConflict(
            {
              company_name: item.company_name,
              phone: normPhone,
              whatsapp: normWa,
              email: normEmail,
              source_external_id: item.source_external_id,
            },
            db.leads,
          );
          if (conflict) {
            skipped += 1;
            if (conflict.reasons.includes('telefone')) skippedByReason.phone += 1;
            if (conflict.reasons.includes('email')) skippedByReason.email += 1;
            if (conflict.reasons.includes('nome')) skippedByReason.name += 1;
            if (conflict.reasons.includes('source_id')) skippedByReason.source_id += 1;
            item.duplicate_in_crm = true;
            continue;
          }

          const scored = computeOpportunityScore({
            current_website: item.current_website,
            website_status: item.website_status,
            has_digital_menu: item.segment === 'food' ? false : null,
            phone: normPhone,
            whatsapp: normWa,
            instagram: item.instagram,
            segment: item.segment,
            niche: item.niche,
          });
          const sourceLabel = item.source_external_id.startsWith('keenable_')
            ? 'Keenable Search'
            : item.source_external_id.startsWith('parallel_')
              ? 'Parallel MCP'
              : item.source_external_id.startsWith('osm_')
                ? 'OpenStreetMap (Gratuito)'
                : item.source_external_id.startsWith('zai_')
                  ? 'GLM Z.AI Search'
                  : 'Prospecção MCP';

          const lead = {
            id: `lead-${crypto.randomUUID().slice(0, 8)}`,
            company_id: DEFAULT_COMPANY_ID,
            company_name: item.company_name,
            contact_name: '',
            phone: normPhone,
            whatsapp: normWa,
            email: (item.email || '').trim().toLowerCase(),
            address: item.address,
            neighborhood: item.neighborhood,
            city: item.city,
            state: item.state.toUpperCase(),
            cep: item.cep,
            niche: item.niche,
            subcategory: item.subcategory,
            category: item.segment === 'food' ? 'Alimentação' : 'Serviços',
            segment: item.segment,
            current_website: item.current_website,
            website_status: item.website_status,
            has_digital_menu: item.segment === 'food' ? false : null,
            instagram: item.instagram,
            facebook: item.facebook,
            source_name: sourceLabel,
            source_external_id: item.source_external_id,
            source_url: item.source_url,
            collected_at: item.collected_at || now,
            field_sources: item.field_sources,
            brand_profile: item.brand_profile ?? null,
            data_quality: item.data_quality,
            validation_status: 'pendente' as const,
            status: (isPhoneSuppressed(normWa || normPhone) ? 'nao_contatar' : 'novo') as LeadStatus,
            opportunity_score: scored.score,
            score_explanation: scored.explanation,
            estimated_value: 250,
            notes: [
              item.cnpj ? `CNPJ: ${item.cnpj}` : '',
              item.activity_description ? `Atividade identificada: ${item.activity_description}` : '',
              `Fonte: ${item.source_url}`,
            ]
              .filter(Boolean)
              .join('\n'),
            consent_status: 'pendente' as const,
            consent_origin: 'Aguardando autorização (telefone público não autoriza disparo)',
            consent_date: null,
            history: [
              {
                at: now,
                event: `Importado via MCP da pesquisa ${sourceLabel} (fonte verificada · qualidade: ${item.data_quality})`,
                actor: 'Integração MCP',
              },
            ],
            deleted_at: null,
            created_at: now,
            updated_at: now,
          };
          db.leads.unshift(lead);
          createdLeads.push(lead);
          item.duplicate_in_crm = true;
          imported += 1;
        }

        if (createdLeads.length > 0) {
          job.imported_count += imported;
          const srch = db.prospect_searches.find((s) => s.id === job.id);
          if (srch) srch.imported_count = (srch.imported_count || 0) + imported;
          persistDb();
          const sbSave = await upsertLeadsBatchToSupabase(createdLeads);
          if (!sbSave.ok && isSupabaseMode()) {
            throw new Error(`Falha ao salvar leads importados no Supabase: ${sbSave.error}`);
          }
          logActivity(
            'prospecting',
            job.id,
            'importacao_mcp',
            `${imported} lead(s) real(is) importado(s) via MCP do job ${job.id}.`,
            'Integração MCP',
          );
        }

        return {
          imported,
          skipped,
          skipped_by_reason: skippedByReason,
          rejected_unverified: rejectedUnverified,
          imported_lead_ids: createdLeads.map((l) => l.id),
        };
      },
    },
    {
      name: 'prospecting_list_cities',
      description: 'Lista os estados com municípios oficiais do IBGE cadastrados (MA, PI, CE, BA, MG, PB, MT, PE), suas cidades ou sorteia uma cidade aleatória.',
      inputSchema: {
        type: 'object',
        properties: {
          state: { type: 'string', description: 'UF opcional (ex.: MA, PI, CE, BA, MG, PB, MT, PE).' },
          random: { type: 'boolean', description: 'Se true, sorteia uma cidade aleatória do estado informado.' },
        },
      },
      execute: (args) => {
        const input = z
          .object({
            state: z.string().trim().max(2).optional(),
            random: z.boolean().optional().default(false),
          })
          .parse(args);
        if (!input.state) {
          return {
            registered_states: REGISTERED_CITY_STATES.map((uf) => ({
              state: uf,
              cities_count: getCitiesForState(uf).length,
            })),
          };
        }
        const uf = input.state.toUpperCase();
        const cities = getCitiesForState(uf);
        if (cities.length === 0) {
          throw new Error(`Estado ${uf} não possui lista cadastrada. Disponíveis: ${REGISTERED_CITY_STATES.join(', ')}.`);
        }
        if (input.random) {
          return { state: uf, random_city: pickRandomCityForState(uf), total: cities.length };
        }
        return { state: uf, total: cities.length, cities };
      },
    },
    {
      name: 'prospecting_engines_status',
      description: 'Consulta o status (sem expor chaves) dos motores de busca e extração da prospecção, incluindo fontes públicas gratuitas (OSM Overpass, Nominatim, Photon, BrasilAPI, Minha Receita, OpenCNPJ e CNPJ.ws).',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({
        engines: getProspectingEnginesPublicStatus(),
        zai: getZaiPublicStatus(),
      }),
    },
    {
      name: 'prospecting_test_engine',
      description: 'Testa a conectividade real de um motor de prospecção (keenable, parallel, openstreetmap, nvidia, halx ou zai).',
      inputSchema: {
        type: 'object',
        required: ['target'],
        properties: {
          target: { type: 'string', enum: ['keenable', 'parallel', 'openstreetmap', 'nvidia', 'halx', 'zai'] },
        },
      },
      execute: async (args) => {
        const { target } = z
          .object({ target: z.enum(['keenable', 'parallel', 'openstreetmap', 'nvidia', 'halx', 'zai']) })
          .parse(args);
        if (target === 'zai') {
          return testZaiConnection();
        }
        return testProspectingEngine(target);
      },
    },
    {
      name: 'prospecting_get_history',
      description: 'Consulta o histórico e status recente das pesquisas de prospecção.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        return {
          searches: db.prospect_searches.slice(0, 30),
          jobs: (db.tavily_jobs || []).slice(0, 20),
        };
      },
    },

    // Clientes, Hospedagem & Chamados
    {
      name: 'clients_list',
      description: 'Lista clientes ativos da agência.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({ clients: loadDb().clients }),
    },
    {
      name: 'hosting_list',
      description: 'Lista sites hospedados e chamados de suporte.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        return { hosting_sites: db.hosting_sites, tickets: db.tickets };
      },
    },
    {
      name: 'tickets_create',
      description: 'Abre um chamado de suporte para um cliente.',
      inputSchema: {
        type: 'object',
        required: ['client_name', 'subject'],
        properties: {
          client_name: { type: 'string' },
          subject: { type: 'string' },
          priority: { type: 'string', enum: ['baixa', 'media', 'alta', 'urgente'] },
        },
      },
      execute: (args) => {
        const input = z
          .object({
            client_name: z.string().trim().min(2),
            subject: z.string().trim().min(3).max(200),
            priority: z.enum(['baixa', 'media', 'alta', 'urgente']).default('media'),
          })
          .parse(args);
        const db = loadDb();
        const ticket = {
          id: `tkt-${crypto.randomUUID().slice(0, 8)}`,
          client_name: input.client_name,
          subject: input.subject,
          priority: input.priority,
          status: 'aberto' as const,
          created_at: new Date().toISOString(),
        };
        db.tickets.unshift(ticket);
        persistDb();
        return { ticket };
      },
    },

    // Templates & Demonstrações
    {
      name: 'templates_list',
      description: 'Lista os templates multipágina disponíveis por nicho, incluindo estilo visual, ofertas e funções interativas.',
      inputSchema: {
        type: 'object',
        properties: {
          segment: { type: 'string', enum: ['food', 'servicos'] },
          niche: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            segment: z.enum(['food', 'servicos']).optional(),
            niche: z.string().trim().optional(),
          })
          .parse(args || {});
        let templates = loadDb().templates;
        if (input.segment) templates = templates.filter((t) => t.segment === input.segment);
        if (input.niche) {
          const needle = input.niche.toLowerCase();
          templates = templates.filter((t) => t.niche.toLowerCase().includes(needle));
        }
        return { total: templates.length, templates };
      },
    },
    {
      name: 'templates_get',
      description: 'Retorna detalhes completos de um template (incluindo páginas, ofertas e niche_blueprint interativo) por id, slug ou nicho.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          slug: { type: 'string' },
          niche: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            id: z.string().optional(),
            slug: z.string().optional(),
            niche: z.string().optional(),
          })
          .parse(args || {});
        const templates = loadDb().templates;
        const tpl = input.id
          ? templates.find((t) => t.id === input.id)
          : input.slug
            ? templates.find((t) => t.slug === input.slug)
            : input.niche
              ? templates.find((t) => t.niche.toLowerCase() === input.niche!.toLowerCase()) ||
                templates.find((t) => t.niche.toLowerCase().includes(input.niche!.toLowerCase()))
              : undefined;
        if (!tpl) throw new Error('Template não encontrado.');
        return { template: tpl };
      },
    },
    {
      name: 'templates_create',
      description: 'Cria um novo template de site multipágina herdando automaticamente o blueprint interativo e ofertas do nicho caso não sejam informados.',
      inputSchema: {
        type: 'object',
        required: ['name', 'niche', 'segment', 'accent_color', 'headline', 'subheadline'],
        properties: {
          name: { type: 'string' },
          niche: { type: 'string' },
          segment: { type: 'string', enum: ['food', 'servicos'] },
          style_preset: {
            type: 'string',
            enum: ['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'],
          },
          accent_color: { type: 'string' },
          cover_image_url: { type: 'string' },
          headline: { type: 'string' },
          subheadline: { type: 'string' },
          sections: { type: 'array', items: { type: 'string' } },
          offerings: { type: 'array', items: { type: 'object' } },
          niche_blueprint: { type: 'object' },
          is_default: { type: 'boolean' },
          is_active: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            name: z.string().trim().min(2).max(100),
            niche: z.string().trim().min(2).max(80),
            segment: z.enum(['food', 'servicos']),
            style_preset: z
              .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
              .optional(),
            accent_color: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/),
            cover_image_url: z.string().trim().max(500).nullable().optional(),
            headline: z.string().trim().min(4).max(180),
            subheadline: z.string().trim().min(4).max(280),
            sections: z.array(z.string().trim().min(2).max(140)).max(16).optional(),
            offerings: z
              .array(
                z.object({
                  name: z.string().trim().min(1).max(120),
                  description: z.string().trim().max(260).default(''),
                  priceLabel: z.string().trim().max(60).default('Consultar'),
                  category: z.string().trim().max(60).optional(),
                  badge: z.string().trim().max(40).optional(),
                  imageUrl: z.string().trim().max(500).optional(),
                }),
              )
              .max(24)
              .optional(),
            niche_blueprint: z.record(z.string(), z.unknown()).optional(),
            is_default: z.boolean().optional().default(false),
            is_active: z.boolean().optional().default(true),
          })
          .parse(args);
        const db = loadDb();
        if (input.is_default) {
          db.templates.forEach((t) => {
            if (t.niche.toLowerCase() === input.niche.toLowerCase()) t.is_default = false;
          });
        }
        const rich = getRichPresetForNiche(input.niche, input.segment);
        const now = new Date().toISOString();
        const tpl: SiteTemplate = {
          id: `tpl-${crypto.randomUUID().slice(0, 8)}`,
          slug: `${createSlug(input.name)}-${crypto.randomUUID().slice(0, 4)}`,
          name: input.name,
          niche: input.niche,
          segment: input.segment,
          style_preset: input.style_preset || rich.style_preset,
          is_default: input.is_default,
          is_active: input.is_active,
          accent_color: input.accent_color,
          cover_image_url: input.cover_image_url ?? null,
          headline: input.headline,
          subheadline: input.subheadline,
          sections: input.sections && input.sections.length > 0 ? input.sections : rich.sections,
          offerings: input.offerings && input.offerings.length > 0 ? input.offerings : rich.offerings,
          niche_blueprint: (input.niche_blueprint as unknown as SiteTemplate['niche_blueprint']) || rich.blueprint,
          seo_title_pattern: '{empresa} — {nicho} em {cidade}',
          created_at: now,
          updated_at: now,
        };
        db.templates.unshift(tpl);
        persistDb();
        logActivity('templates', tpl.id, 'criacao_mcp', `Template criado via MCP: ${tpl.name} (${tpl.niche})`, 'mcp');
        return { template: tpl };
      },
    },
    {
      name: 'templates_update',
      description: 'Edita um template existente (título, estilo visual, páginas, catálogo base de ofertas e função interativa niche_blueprint).',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          style_preset: {
            type: 'string',
            enum: ['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'],
          },
          accent_color: { type: 'string' },
          cover_image_url: { type: 'string' },
          headline: { type: 'string' },
          subheadline: { type: 'string' },
          sections: { type: 'array', items: { type: 'string' } },
          offerings: { type: 'array', items: { type: 'object' } },
          niche_blueprint: { type: 'object' },
          is_default: { type: 'boolean' },
          is_active: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            id: z.string().min(1),
            name: z.string().trim().min(2).max(100).optional(),
            style_preset: z
              .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
              .optional(),
            accent_color: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
            cover_image_url: z.string().trim().max(500).nullable().optional(),
            headline: z.string().trim().min(4).max(180).optional(),
            subheadline: z.string().trim().min(4).max(280).optional(),
            sections: z.array(z.string().trim().min(2).max(140)).max(16).optional(),
            offerings: z
              .array(
                z.object({
                  name: z.string().trim().min(1).max(120),
                  description: z.string().trim().max(260).default(''),
                  priceLabel: z.string().trim().max(60).default('Consultar'),
                  category: z.string().trim().max(60).optional(),
                  badge: z.string().trim().max(40).optional(),
                  imageUrl: z.string().trim().max(500).optional(),
                }),
              )
              .max(24)
              .optional(),
            niche_blueprint: z.record(z.string(), z.unknown()).optional(),
            is_default: z.boolean().optional(),
            is_active: z.boolean().optional(),
          })
          .parse(args);
        const db = loadDb();
        const tpl = db.templates.find((t) => t.id === input.id || t.slug === input.id);
        if (!tpl) throw new Error('Template não encontrado.');
        if (input.is_default) {
          db.templates.forEach((t) => {
            if (t.niche === tpl.niche) t.is_default = false;
          });
        }
        const { id: _ignored, ...updates } = input;
        Object.assign(tpl, updates, { updated_at: new Date().toISOString() });
        persistDb();
        logActivity('templates', tpl.id, 'edicao_mcp', `Template atualizado via MCP: ${tpl.name}`, 'mcp');
        return { template: tpl };
      },
    },
    {
      name: 'demos_list',
      description: 'Lista os sites demonstrativos criados para leads (com filtros opcionais por lead_id e status).',
      inputSchema: {
        type: 'object',
        properties: {
          lead_id: { type: 'string' },
          status: { type: 'string', enum: ['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada'] },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            lead_id: z.string().optional(),
            status: z.enum(['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada']).optional(),
          })
          .parse(args || {});
        let list = loadDb().demonstrations;
        if (input.lead_id) list = list.filter((d) => d.lead_id === input.lead_id);
        if (input.status) list = list.filter((d) => d.status === input.status);
        return { total: list.length, demonstrations: list };
      },
    },
    {
      name: 'demos_get',
      description: 'Busca uma demonstração específica pelo id, slug ou lead_id.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          slug: { type: 'string' },
          lead_id: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            id: z.string().optional(),
            slug: z.string().optional(),
            lead_id: z.string().optional(),
          })
          .parse(args || {});
        const db = loadDb();
        const demo = input.id
          ? db.demonstrations.find((d) => d.id === input.id)
          : input.slug
            ? db.demonstrations.find((d) => d.slug === input.slug)
            : input.lead_id
              ? db.demonstrations.find((d) => d.lead_id === input.lead_id && d.status !== 'expirada') ||
                db.demonstrations.find((d) => d.lead_id === input.lead_id)
              : undefined;
        if (!demo) throw new Error('Demonstração não encontrada.');
        return { demonstration: demo };
      },
    },
    {
      name: 'demos_generate',
      description:
        'Cria e salva autonomamente no sistema uma demonstração ou catálogo personalizado para um lead existente (suporta direção visual style_preset, tagline, categorias, paleta/logo/banners e itens com foto e destaque).',
      inputSchema: {
        type: 'object',
        required: ['lead_id'],
        properties: {
          lead_id: { type: 'string' },
          template_id: { type: 'string' },
          style_preset: {
            type: 'string',
            enum: ['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'],
          },
          title: { type: 'string' },
          headline: { type: 'string' },
          subheadline: { type: 'string' },
          tagline: { type: 'string' },
          instagram_handle: { type: 'string' },
          instagram_url: { type: 'string' },
          source_website: { type: 'string' },
          about: { type: 'string' },
          hours: { type: 'string' },
          address: { type: 'string' },
          whatsapp: { type: 'string' },
          cta_label: { type: 'string' },
          accent_color: { type: 'string' },
          cover_image_url: { type: 'string' },
          catalog_categories: { type: 'array', items: { type: 'string' } },
          niche_blueprint: { type: 'object', description: 'Estrutura multipágina e função interativa opcional para sobrescrever o padrão do nicho.' },
          brand_assets: {
            type: 'object',
            properties: {
              logo_url: { type: 'string' },
              banner_urls: { type: 'array', items: { type: 'string' } },
              palette: { type: 'array', items: { type: 'string' } },
            },
          },
          valid_days: { type: 'integer', minimum: 1, maximum: 180 },
          status: { type: 'string', enum: ['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada'] },
          force_new: { type: 'boolean', description: 'Se false, reaproveita demo ativa existente para o lead (padrão true).' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                priceLabel: { type: 'string' },
                category: { type: 'string' },
                badge: { type: 'string' },
                imageUrl: { type: 'string' },
              },
            },
          },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            lead_id: z.string().min(1),
            template_id: z.string().optional(),
            style_preset: z
              .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
              .optional(),
            title: z.string().trim().max(140).optional(),
            headline: z.string().trim().max(180).optional(),
            subheadline: z.string().trim().max(280).optional(),
            tagline: z.string().trim().max(120).optional(),
            instagram_handle: z.string().trim().max(80).optional(),
            instagram_url: z.string().trim().max(260).optional(),
            source_website: z.string().trim().max(260).optional(),
            about: z.string().trim().max(600).optional(),
            hours: z.string().trim().max(160).optional(),
            address: z.string().trim().max(200).optional(),
            whatsapp: z.string().trim().max(40).optional(),
            cta_label: z.string().trim().max(60).optional(),
            accent_color: z.string().trim().regex(/^#[0-9a-f]{3,8}$/i).optional(),
            cover_image_url: z.string().trim().max(500).optional(),
            catalog_categories: z.array(z.string().trim().max(60)).max(12).optional(),
            niche_blueprint: z.record(z.string(), z.unknown()).optional(),
            brand_assets: z
              .object({
                logo_url: z.string().trim().max(500).optional(),
                banner_urls: z.array(z.string().trim().max(500)).max(8).optional(),
                palette: z.array(z.string().trim().regex(/^#[0-9a-f]{3,8}$/i)).max(6).optional(),
              })
              .optional(),
            valid_days: z.number().int().min(1).max(180).default(30),
            status: z.enum(['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada']).default('publicada'),
            force_new: z.boolean().default(true),
            items: z
              .array(
                z.object({
                  name: z.string().trim().min(1).max(120),
                  description: z.string().trim().max(260).default(''),
                  priceLabel: z.string().trim().max(60).default('A confirmar'),
                  category: z.string().trim().max(60).optional(),
                  badge: z.string().trim().max(40).optional(),
                  imageUrl: z.string().trim().max(500).optional(),
                }),
              )
              .max(30)
              .optional(),
          })
          .parse(args);
        const toProxyImg = (raw?: string | null) => {
          if (!raw) return undefined;
          const clean = sanitizePublicImageUrl(raw);
          if (!clean) return undefined;
          return clean.startsWith('http') ? signMediaProxyUrl(clean) : clean;
        };
        const db = loadDb();
        const lead = db.leads.find((l) => l.id === input.lead_id && !l.deleted_at);
        if (!lead) throw new Error('Lead não encontrado.');
        if (!input.force_new) {
          const existing = db.demonstrations.find((d) => d.lead_id === lead.id && d.status !== 'expirada');
          if (existing) return { demonstration: existing, reused: true };
        }
        const template =
          db.templates.find((t) => t.id === input.template_id) ||
          db.templates.find((t) => t.niche.toLowerCase() === lead.niche.toLowerCase()) ||
          db.templates.find((t) => t.segment === lead.segment) ||
          db.templates[0];
        if (!template) throw new Error('Nenhum template disponível.');
        const rich = getRichPresetForNiche(lead.niche, lead.segment);
        const resolvedBlueprint =
          (input.niche_blueprint as unknown as SiteTemplate['niche_blueprint']) ||
          template.niche_blueprint ||
          rich.blueprint;
        const now = new Date().toISOString();
        const baseSlug = createSlug(lead.company_name) || 'empresa';
        const slug = db.demonstrations.some((d) => d.slug === baseSlug)
          ? `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`
          : baseSlug;
        const normalizedItems =
          input.items && input.items.length > 0
            ? input.items.map((it) => ({
                ...it,
                ...(it.imageUrl ? { imageUrl: toProxyImg(it.imageUrl) } : {}),
              }))
            : template.offerings.length > 0
              ? template.offerings
              : rich.offerings;
        const derivedCategories =
          input.catalog_categories && input.catalog_categories.length > 0
            ? input.catalog_categories
            : Array.from(
                new Set(normalizedItems.map((it) => (it.category || '').trim()).filter(Boolean)),
              );
        const coverImage =
          toProxyImg(input.cover_image_url) ?? template.cover_image_url ?? null;
        const resolvedStyle =
          input.style_preset || template.style_preset || rich.style_preset;
        const demo = {
          id: `demo-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: lead.id,
          lead_name: lead.company_name,
          template_id: template.id,
          template_name: template.name,
          niche: lead.niche,
          segment: lead.segment,
          style_preset: resolvedStyle,
          slug,
          public_url: buildDemoPublicUrl(db.system_settings.default_demo_domain, slug, process.env.APP_URL || ''),
          title: input.title || `${lead.company_name} — Demonstração`,
          status: input.status,
          noindex: true,
          unofficial_notice: true,
          accent_color: input.accent_color || lead.brand_profile?.dominant_color || template.accent_color,
          cover_image_url: coverImage,
          instagram_url: input.instagram_url || lead.brand_profile?.instagram_url || lead.instagram || '',
          source_website: input.source_website || lead.brand_profile?.website_url || lead.current_website || '',
          niche_blueprint: resolvedBlueprint,
          ...(input.brand_assets
            ? {
                brand_assets: {
                  logo_url: toProxyImg(input.brand_assets.logo_url),
                  banner_urls: (input.brand_assets.banner_urls || [])
                    .map((u) => toProxyImg(u))
                    .filter((u): u is string => Boolean(u)),
                  palette: input.brand_assets.palette || [],
                },
              }
            : {}),
          content: {
            headline: input.headline || lead.company_name,
            subheadline: input.subheadline || template.subheadline,
            tagline: input.tagline || template.headline,
            ...(input.instagram_handle || lead.brand_profile?.instagram_handle
              ? { instagram_handle: input.instagram_handle || lead.brand_profile?.instagram_handle }
              : {}),
            about:
              input.about ||
              `Prévia multipágina desenvolvida para ${lead.company_name} em ${lead.city}/${lead.state}.`,
            hours: input.hours || lead.brand_profile?.opening_hours || 'A confirmar com o responsável',
            address: input.address || lead.address || `${lead.city}/${lead.state}`,
            whatsapp: input.whatsapp || lead.whatsapp || lead.phone || '',
            cta_label: input.cta_label || resolvedBlueprint.builder_config.cta_submit_label || 'Falar no WhatsApp',
            ...(derivedCategories.length > 0 ? { catalog_categories: derivedCategories } : {}),
            items: normalizedItems,
          },
          client_feedback: '',
          expires_at: new Date(Date.now() + input.valid_days * 24 * 60 * 60 * 1000).toISOString(),
          approved_at: input.status === 'aprovada' ? now : null,
          created_at: now,
          updated_at: now,
        };
        db.demonstrations.unshift(demo);
        lead.status = 'demo_criada';
        lead.updated_at = now;
        lead.history.unshift({
          at: now,
          event: `Demonstração criada via MCP (${demo.public_url})`,
          actor: 'mcp',
        });
        persistDb();
        logActivity('demonstrations', demo.id, 'geracao_mcp', `Demonstração criada via MCP para ${lead.company_name}`, 'mcp');
        return { demonstration: demo, reused: false };
      },
    },
    {
      name: 'demos_update',
      description:
        'Edita autonomamente qualquer campo de uma demonstração ou Catálogo IA (estilo visual style_preset, tagline, categorias, itens com fotos e badges, paleta/logo/banners, horários, endereço, WhatsApp, CTA, validade ou status).',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
          style_preset: {
            type: 'string',
            enum: ['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'],
          },
          title: { type: 'string' },
          headline: { type: 'string' },
          subheadline: { type: 'string' },
          tagline: { type: 'string' },
          instagram_handle: { type: 'string' },
          instagram_url: { type: 'string' },
          source_website: { type: 'string' },
          about: { type: 'string' },
          hours: { type: 'string' },
          address: { type: 'string' },
          whatsapp: { type: 'string' },
          cta_label: { type: 'string' },
          accent_color: { type: 'string' },
          cover_image_url: { type: 'string' },
          catalog_categories: { type: 'array', items: { type: 'string' } },
          niche_blueprint: { type: 'object' },
          brand_assets: {
            type: 'object',
            properties: {
              logo_url: { type: 'string' },
              banner_urls: { type: 'array', items: { type: 'string' } },
              palette: { type: 'array', items: { type: 'string' } },
            },
          },
          status: { type: 'string', enum: ['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada'] },
          client_feedback: { type: 'string' },
          valid_days: { type: 'integer', minimum: 1, maximum: 180 },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                priceLabel: { type: 'string' },
                category: { type: 'string' },
                badge: { type: 'string' },
                imageUrl: { type: 'string' },
              },
            },
          },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            id: z.string().min(1),
            style_preset: z
              .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
              .optional(),
            title: z.string().trim().max(140).optional(),
            headline: z.string().trim().max(180).optional(),
            subheadline: z.string().trim().max(280).optional(),
            tagline: z.string().trim().max(120).optional(),
            instagram_handle: z.string().trim().max(80).optional(),
            instagram_url: z.string().trim().max(260).optional(),
            source_website: z.string().trim().max(260).optional(),
            about: z.string().trim().max(600).optional(),
            hours: z.string().trim().max(160).optional(),
            address: z.string().trim().max(200).optional(),
            whatsapp: z.string().trim().max(40).optional(),
            cta_label: z.string().trim().max(60).optional(),
            accent_color: z.string().trim().regex(/^#[0-9a-f]{3,8}$/i).optional(),
            cover_image_url: z.string().trim().max(500).optional(),
            catalog_categories: z.array(z.string().trim().max(60)).max(12).optional(),
            niche_blueprint: z.record(z.string(), z.unknown()).optional(),
            brand_assets: z
              .object({
                logo_url: z.string().trim().max(500).optional(),
                banner_urls: z.array(z.string().trim().max(500)).max(8).optional(),
                palette: z.array(z.string().trim().regex(/^#[0-9a-f]{3,8}$/i)).max(6).optional(),
              })
              .optional(),
            status: z.enum(['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada']).optional(),
            client_feedback: z.string().trim().max(1000).optional(),
            valid_days: z.number().int().min(1).max(180).optional(),
            items: z
              .array(
                z.object({
                  name: z.string().trim().min(1).max(120),
                  description: z.string().trim().max(260).default(''),
                  priceLabel: z.string().trim().max(60).default('A confirmar'),
                  category: z.string().trim().max(60).optional(),
                  badge: z.string().trim().max(40).optional(),
                  imageUrl: z.string().trim().max(500).optional(),
                }),
              )
              .max(30)
              .optional(),
          })
          .parse(args);
        const toProxyImg = (raw?: string | null) => {
          if (!raw) return undefined;
          const clean = sanitizePublicImageUrl(raw);
          if (!clean) return undefined;
          return clean.startsWith('http') ? signMediaProxyUrl(clean) : clean;
        };
        const db = loadDb();
        const demo = db.demonstrations.find((d) => d.id === input.id || d.slug === input.id);
        if (!demo) throw new Error('Demonstração não encontrada.');
        const now = new Date().toISOString();
        if (input.title !== undefined) demo.title = input.title;
        if (input.style_preset !== undefined) demo.style_preset = input.style_preset;
        if (input.status !== undefined) {
          demo.status = input.status;
          if (input.status === 'aprovada') demo.approved_at = now;
        }
        if (input.accent_color !== undefined) demo.accent_color = input.accent_color;
        if (input.cover_image_url !== undefined) {
          demo.cover_image_url = toProxyImg(input.cover_image_url) ?? null;
        }
        if (input.instagram_url !== undefined) demo.instagram_url = input.instagram_url;
        if (input.source_website !== undefined) demo.source_website = input.source_website;
        if (input.niche_blueprint !== undefined) {
          demo.niche_blueprint = input.niche_blueprint as unknown as SiteTemplate['niche_blueprint'];
        }
        if (input.brand_assets !== undefined) {
          demo.brand_assets = {
            logo_url:
              input.brand_assets.logo_url !== undefined
                ? toProxyImg(input.brand_assets.logo_url)
                : demo.brand_assets?.logo_url,
            banner_urls:
              input.brand_assets.banner_urls !== undefined
                ? input.brand_assets.banner_urls
                    .map((u) => toProxyImg(u))
                    .filter((u): u is string => Boolean(u))
                : demo.brand_assets?.banner_urls || [],
            palette:
              input.brand_assets.palette !== undefined
                ? input.brand_assets.palette
                : demo.brand_assets?.palette || [],
          };
        }
        if (input.headline !== undefined) demo.content.headline = input.headline;
        if (input.subheadline !== undefined) demo.content.subheadline = input.subheadline;
        if (input.tagline !== undefined) demo.content.tagline = input.tagline;
        if (input.instagram_handle !== undefined) demo.content.instagram_handle = input.instagram_handle;
        if (input.about !== undefined) demo.content.about = input.about;
        if (input.hours !== undefined) demo.content.hours = input.hours;
        if (input.address !== undefined) demo.content.address = input.address;
        if (input.whatsapp !== undefined) demo.content.whatsapp = input.whatsapp;
        if (input.cta_label !== undefined) demo.content.cta_label = input.cta_label;
        if (input.catalog_categories !== undefined) demo.content.catalog_categories = input.catalog_categories;
        if (input.items !== undefined) {
          demo.content.items = input.items.map((it) => ({
            ...it,
            ...(it.imageUrl ? { imageUrl: toProxyImg(it.imageUrl) } : {}),
          }));
        }
        if (input.client_feedback !== undefined) demo.client_feedback = input.client_feedback;
        if (input.valid_days !== undefined) {
          demo.expires_at = new Date(Date.now() + input.valid_days * 24 * 60 * 60 * 1000).toISOString();
        }
        demo.updated_at = now;
        const lead = db.leads.find((l) => l.id === demo.lead_id);
        if (lead) {
          lead.updated_at = now;
          lead.history.unshift({
            at: now,
            event: `Demonstração atualizada via MCP (${demo.public_url})`,
            actor: 'mcp',
          });
        }
        persistDb();
        logActivity('demonstrations', demo.id, 'edicao_mcp', `Demonstração ${demo.slug} atualizada via MCP`, 'mcp');
        return { demonstration: demo };
      },
    },
    {
      name: 'brand_inspect_site_or_instagram',
      description:
        'Consulta anonimamente dados públicos de uma empresa na web (site oficial e/ou Instagram sem login) sem precisar existir um lead cadastrado ainda, retornando fotos, paleta de cores, bio, tagline, ofertas detectadas e sugestão de estilo.',
      inputSchema: {
        type: 'object',
        required: ['company_name', 'niche'],
        properties: {
          company_name: { type: 'string' },
          city: { type: 'string' },
          state: { type: 'string' },
          niche: { type: 'string' },
          segment: { type: 'string', enum: ['food', 'servicos'] },
          website_url: { type: 'string' },
          instagram_url: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            company_name: z.string().trim().min(2).max(160),
            city: z.string().trim().optional().default(''),
            state: z.string().trim().optional().default(''),
            niche: z.string().trim().min(2).max(80),
            segment: z.enum(['food', 'servicos']).default('servicos'),
            website_url: z.string().trim().optional(),
            instagram_url: z.string().trim().optional(),
          })
          .parse(args);
        const brand = await discoverBusinessDigitalPresence({
          companyName: input.company_name,
          city: input.city,
          state: input.state,
          niche: input.niche,
          segment: input.segment,
          websiteUrl: input.website_url,
          instagramUrl: input.instagram_url,
        });
        return {
          brand_profile: {
            ...brand,
            product_photos: brand.product_photos.map((p) => ({
              ...p,
              proxy_url: p.url.startsWith('http') ? signMediaProxyUrl(p.url) : p.url,
            })),
          },
        };
      },
    },
    {
      name: 'lead_enrich_digital_presence',
      description:
        'Pesquisa anonimamente se um lead possui site oficial ou Instagram público, extraindo fotos de produtos, banners, paleta de cores, bio, tagline e horários para alimentar a criação do catálogo digital.',
      inputSchema: {
        type: 'object',
        required: ['lead_id'],
        properties: {
          lead_id: { type: 'string' },
          website_url: { type: 'string', description: 'URL opcional do site se já conhecida.' },
          instagram_url: { type: 'string', description: 'Perfil ou URL opcional do Instagram.' },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            lead_id: z.string().min(1),
            website_url: z.string().trim().optional(),
            instagram_url: z.string().trim().optional(),
          })
          .parse(args);
        await loadLeadsFromSupabase();
        const db = loadDb();
        const lead = findLeadById(db.leads, input.lead_id);
        if (!lead || lead.deleted_at) throw new Error('Lead não encontrado.');
        const brand = await discoverBusinessDigitalPresence({
          companyName: lead.company_name,
          city: lead.city,
          state: lead.state,
          niche: lead.niche,
          segment: lead.segment,
          websiteUrl: input.website_url || lead.current_website,
          instagramUrl: input.instagram_url || lead.instagram,
        });
        lead.brand_profile = brand;
        if (!lead.current_website && brand.website_url) {
          lead.current_website = brand.website_url;
          lead.website_status = 'confirmado_ativo';
        }
        if (!lead.instagram && brand.instagram_url) {
          lead.instagram = brand.instagram_url;
        }
        const scored = computeOpportunityScore(lead);
        lead.opportunity_score = scored.score;
        lead.score_explanation = scored.explanation;
        lead.updated_at = new Date().toISOString();
        lead.history.unshift({
          at: lead.updated_at,
          event: `Presença digital enriquecida via MCP (${brand.product_photos.length} foto(s), estilo sugerido: ${brand.style_suggestion})`,
          actor: 'Integração MCP',
        });
        persistDb();
        await upsertLeadToSupabase(lead);
        logActivity('leads', lead.id, 'pesquisa_digital_mcp', `Presença digital extraída via MCP para ${lead.company_name}`, 'Integração MCP');
        return { lead, brand_profile: brand };
      },
    },
    {
      name: 'demos_build_ai_catalog',
      description:
        'Constrói automaticamente um catálogo digital exclusivo com estilo visual adaptado à marca, usando os dados e fotos extraídos anonimamente do site/Instagram do cliente e síntese por IA.',
      inputSchema: {
        type: 'object',
        required: ['lead_id'],
        properties: {
          lead_id: { type: 'string' },
          style_preset: {
            type: 'string',
            enum: ['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'],
          },
          refresh_brand: { type: 'boolean', description: 'Se true, refaz a leitura anônima de site e Instagram antes de gerar.' },
          valid_days: { type: 'integer', minimum: 1, maximum: 180 },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            lead_id: z.string().min(1),
            style_preset: z
              .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
              .optional(),
            refresh_brand: z.boolean().optional().default(false),
            valid_days: z.number().int().min(1).max(180).default(30),
          })
          .parse(args);
        await loadLeadsFromSupabase();
        const db = loadDb();
        const lead = findLeadById(db.leads, input.lead_id);
        if (!lead || lead.deleted_at) throw new Error('Lead não encontrado.');

        let brand = lead.brand_profile || null;
        if (!brand || input.refresh_brand) {
          brand = await discoverBusinessDigitalPresence({
            companyName: lead.company_name,
            city: lead.city,
            state: lead.state,
            niche: lead.niche,
            segment: lead.segment,
            websiteUrl: lead.current_website,
            instagramUrl: lead.instagram,
          });
          lead.brand_profile = brand;
          if (!lead.current_website && brand.website_url) {
            lead.current_website = brand.website_url;
            lead.website_status = 'confirmado_ativo';
          }
          if (!lead.instagram && brand.instagram_url) {
            lead.instagram = brand.instagram_url;
          }
        }

        const tpl =
          db.templates.find((t) => t.niche.toLowerCase() === lead.niche.toLowerCase()) ||
          db.templates.find((t) => t.segment === lead.segment) ||
          db.templates[0];
        if (!tpl) throw new Error('Nenhum template disponível.');

        const catalog = await generateAiCatalogContent({
          lead,
          brandProfile: brand,
          stylePresetOverride: input.style_preset as DemoStylePreset | undefined,
          fallbackCoverUrl: tpl.cover_image_url,
        });

        const now = new Date().toISOString();
        const baseSlug = createSlug(lead.company_name) || 'empresa';
        const slug = db.demonstrations.some((d) => d.slug === baseSlug)
          ? `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`
          : baseSlug;

        const safeProxyImg = (u?: string) => {
          if (!u) return undefined;
          const clean = sanitizePublicImageUrl(u);
          if (!clean) return undefined;
          return clean.startsWith('http') ? signMediaProxyUrl(clean) : clean;
        };

        const demo = {
          id: `demo-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: lead.id,
          lead_name: lead.company_name,
          template_id: tpl.id,
          template_name: `${tpl.name} · Catálogo IA`,
          niche: lead.niche,
          segment: lead.segment,
          style_preset: catalog.style_preset,
          slug,
          public_url: buildDemoPublicUrl(db.system_settings.default_demo_domain, slug, process.env.APP_URL || ''),
          title: catalog.title,
          status: 'publicada' as const,
          noindex: true,
          unofficial_notice: true,
          accent_color: catalog.accent_color,
          cover_image_url: catalog.cover_image_url,
          instagram_url: brand.instagram_url || lead.instagram || '',
          source_website: brand.website_url || lead.current_website || '',
          brand_assets: {
            logo_url: safeProxyImg(brand.logo_url),
            banner_urls: catalog.banner_urls,
            palette: catalog.palette,
          },
          niche_blueprint: tpl.niche_blueprint || getBlueprintForNiche(lead.niche, lead.segment),
          content: {
            headline: catalog.headline,
            subheadline: catalog.subheadline,
            tagline: catalog.tagline,
            instagram_handle: brand.instagram_handle,
            about: catalog.about,
            hours: catalog.hours,
            address: lead.address || `${lead.city}/${lead.state}`,
            whatsapp: lead.whatsapp || lead.phone || '',
            cta_label: catalog.cta_label,
            catalog_categories: catalog.catalog_categories,
            items: catalog.items,
          },
          client_feedback: '',
          expires_at: new Date(Date.now() + input.valid_days * 86_400_000).toISOString(),
          approved_at: null,
          created_at: now,
          updated_at: now,
        };

        db.demonstrations.unshift(demo);
        lead.status = 'demo_criada';
        lead.updated_at = now;
        lead.history.unshift({
          at: now,
          event: `Catálogo Digital IA gerado via MCP (${demo.style_preset} · ${demo.public_url})`,
          actor: 'Integração MCP',
        });
        persistDb();
        await upsertLeadToSupabase(lead);
        logActivity('demonstrations', demo.id, 'catalogo_ia_mcp', `Catálogo Digital IA criado via MCP para ${lead.company_name}`, 'Integração MCP');
        return {
          demonstration: demo,
          brand_profile: brand,
          ai_provider_used: catalog.ai_provider_used,
        };
      },
    },
    {
      name: 'demos_delete',
      description: 'Remove uma demonstração salva pelo id ou slug.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string' } },
        additionalProperties: false,
      },
      execute: (args) => {
        const { id } = z.object({ id: z.string().min(1) }).parse(args);
        const db = loadDb();
        const target = db.demonstrations.find((d) => d.id === id || d.slug === id);
        if (!target) throw new Error('Demonstração não encontrada.');
        db.demonstrations = db.demonstrations.filter((d) => d.id !== target.id);
        persistDb();
        logActivity('demonstrations', target.id, 'exclusao_mcp', `Demonstração ${target.slug} excluída via MCP`, 'mcp');
        return { ok: true, deleted_id: target.id, deleted_slug: target.slug };
      },
    },
    {
      name: 'demos_update_status',
      description: 'Atualiza o status ou feedback de uma demonstração.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
          status: { type: 'string', enum: ['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada'] },
          client_feedback: { type: 'string' },
        },
      },
      execute: (args) => {
        const input = z
          .object({
            id: z.string().min(1),
            status: z.enum(['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada']).optional(),
            client_feedback: z.string().optional(),
          })
          .parse(args);
        const db = loadDb();
        const demo = db.demonstrations.find((d) => d.id === input.id);
        if (!demo) throw new Error('Demonstração não encontrada.');
        if (input.status) demo.status = input.status;
        if (input.client_feedback !== undefined) demo.client_feedback = input.client_feedback;
        if (input.status === 'aprovada') demo.approved_at = new Date().toISOString();
        demo.updated_at = new Date().toISOString();
        persistDb();
        return { demonstration: demo };
      },
    },

    // Propostas & Pedidos
    {
      name: 'proposals_list',
      description: 'Lista todas as propostas comerciais registradas.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({ proposals: loadDb().proposals }),
    },
    {
      name: 'proposals_create',
      description: 'Cria uma nova proposta comercial para um lead.',
      inputSchema: {
        type: 'object',
        required: ['lead_id', 'title'],
        properties: {
          lead_id: { type: 'string' },
          demonstration_id: { type: 'string' },
          title: { type: 'string' },
          setup_fee: { type: 'number' },
          hosting_fee: { type: 'number' },
          domain_fee: { type: 'number' },
          maintenance_fee: { type: 'number' },
        },
      },
      execute: (args) => {
        const input = z
          .object({
            lead_id: z.string().min(1),
            demonstration_id: z.string().nullable().optional(),
            title: z.string().trim().min(3).max(160),
            setup_fee: z.number().min(0).default(1200),
            hosting_fee: z.number().min(0).default(99),
            domain_fee: z.number().min(0).default(40),
            maintenance_fee: z.number().min(0).default(150),
          })
          .parse(args);
        const db = loadDb();
        const lead = db.leads.find((l) => l.id === input.lead_id && !l.deleted_at);
        if (!lead) throw new Error('Lead não encontrado.');
        const now = new Date().toISOString();
        const proposal = {
          id: `prop-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: lead.id,
          lead_name: lead.company_name,
          demonstration_id: input.demonstration_id || null,
          title: input.title,
          setup_fee: input.setup_fee,
          hosting_fee: input.hosting_fee,
          domain_fee: input.domain_fee,
          maintenance_fee: input.maintenance_fee,
          total_initial: input.setup_fee + input.hosting_fee + input.domain_fee,
          status: 'rascunho' as const,
          valid_until: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString(),
          created_at: now,
        };
        db.proposals.unshift(proposal);
        lead.status = 'proposta_enviada';
        lead.updated_at = now;
        persistDb();
        return { proposal };
      },
    },
    {
      name: 'orders_create_from_proposal',
      description:
        'Converte uma proposta comercial em pedido de pagamento e, se solicitado ou configurado, gera o link de checkout externo no Mercado Pago.',
      inputSchema: {
        type: 'object',
        required: ['proposal_id'],
        properties: {
          proposal_id: { type: 'string' },
          generate_mercadopago_checkout: {
            type: 'boolean',
            description: 'Quando true (ou se Mercado Pago estiver configurado), gera checkout externo automaticamente.',
          },
        },
      },
      execute: async (args) => {
        const { proposal_id, generate_mercadopago_checkout } = z
          .object({
            proposal_id: z.string().min(1),
            generate_mercadopago_checkout: z.boolean().optional(),
          })
          .parse(args);
        const db = loadDb();
        const proposal = db.proposals.find((p) => p.id === proposal_id);
        if (!proposal) throw new Error('Proposta não encontrada.');
        const now = new Date().toISOString();
        const order = {
          id: `ord-${crypto.randomUUID().slice(0, 8)}`,
          proposal_id: proposal.id,
          lead_id: proposal.lead_id,
          lead_name: proposal.lead_name,
          client_id: null,
          order_number: `PED-${Date.now().toString().slice(-6)}`,
          amount: proposal.total_initial,
          status: 'aguardando_pagamento' as const,
          checkout_url: '',
          provider: 'manual',
          external_preference_id: null,
          contract_accepted_at: null,
          created_at: now,
          updated_at: now,
        };
        proposal.status = 'aceita';
        db.orders.unshift(order);
        persistDb();

        let checkout_warning: string | null = null;
        const mpStatus = getMercadoPagoPublicStatus();
        const shouldGenerateMp =
          generate_mercadopago_checkout === true ||
          (generate_mercadopago_checkout !== false && (mpStatus.api_configured || mpStatus.oauth_configured));

        if (shouldGenerateMp) {
          try {
            await createMercadoPagoCheckout({
              orderIdOrNumber: order.id,
              title: proposal.title,
              appOrigin: process.env.APP_URL || '',
              actor: 'Integração MCP',
            });
          } catch (err: unknown) {
            checkout_warning = err instanceof Error ? err.message : 'Falha ao gerar checkout no Mercado Pago.';
          }
        }

        return { order, checkout_warning };
      },
    },
    {
      name: 'payment_pix_get',
      description:
        'Retorna a Chave Pix configurada (CPF, CNPJ, E-mail, Telefone ou Aleatória), dados do favorecido e uma mensagem pronta para enviar ao cliente no WhatsApp.',
      inputSchema: {
        type: 'object',
        properties: {
          amount: { type: 'number', description: 'Valor opcional em BRL para incluir na mensagem.' },
          order_number: { type: 'string', description: 'Número do pedido opcional.' },
          client_name: { type: 'string', description: 'Nome do cliente/empresa opcional.' },
          checkout_url: { type: 'string', description: 'URL de checkout externo opcional para incluir como alternativa.' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            amount: z.number().positive().optional(),
            order_number: z.string().trim().max(80).optional(),
            client_name: z.string().trim().max(120).optional(),
            checkout_url: z.string().trim().max(500).optional(),
          })
          .parse(args || {});
        const pix = getPixSettings();
        const message = formatPixCustomerMessage(pix, {
          amount: input.amount,
          orderNumber: input.order_number,
          clientName: input.client_name,
          checkoutUrl: input.checkout_url,
        });
        return {
          pix_settings: pix,
          customer_message: message,
        };
      },
    },
    {
      name: 'payment_pix_update',
      description:
        'Cadastra ou atualiza a Chave Pix da agência (E-mail, CPF, CNPJ, Telefone ou Aleatória), nome do favorecido e instruções de envio de comprovante.',
      inputSchema: {
        type: 'object',
        required: ['pix_key'],
        properties: {
          pix_key_type: {
            type: 'string',
            enum: ['', 'cpf', 'cnpj', 'email', 'telefone', 'aleatoria'],
          },
          pix_key: { type: 'string' },
          pix_receiver_name: { type: 'string' },
          pix_instructions: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            pix_key_type: z.enum(['', 'cpf', 'cnpj', 'email', 'telefone', 'aleatoria']).optional(),
            pix_key: z.string().trim().max(140),
            pix_receiver_name: z.string().trim().max(120).optional(),
            pix_instructions: z.string().trim().max(400).optional(),
          })
          .parse(args || {});
        const updated = updatePixSettings(input, 'Integração MCP');
        return {
          ok: true,
          pix_settings: updated,
          customer_message: formatPixCustomerMessage(updated),
        };
      },
    },
    {
      name: 'mercadopago_status',
      description:
        'Consulta o status da integração com Mercado Pago (API, OAuth /oauth/token, modo sandbox/produção e JSON do servidor MCP https://mcp.mercadopago.com/mcp), sem expor segredos.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => getMercadoPagoPublicStatus(),
    },
    {
      name: 'mercadopago_oauth_refresh',
      description:
        'Obtém ou renova o access_token do Mercado Pago via POST https://api.mercadopago.com/oauth/token usando Client ID / Client Secret / Refresh Token configurados.',
      inputSchema: {
        type: 'object',
        properties: {
          grant_type: {
            type: 'string',
            enum: ['refresh_token', 'client_credentials', 'authorization_code'],
          },
          code: { type: 'string' },
          redirect_uri: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            grant_type: z.enum(['refresh_token', 'client_credentials', 'authorization_code']).optional(),
            code: z.string().trim().max(300).optional(),
            redirect_uri: z.string().trim().max(400).optional(),
          })
          .parse(args || {});
        return exchangeOrRefreshMercadoPagoToken({
          grant_type: input.grant_type,
          code: input.code,
          redirect_uri: input.redirect_uri,
          actor: 'Integração MCP',
        });
      },
    },
    {
      name: 'mercadopago_create_checkout',
      description:
        'Gera um link de checkout externo real no Mercado Pago (Checkout Pro / Checkout Externo) vinculado a um pedido, proposta ou valor avulso em BRL.',
      inputSchema: {
        type: 'object',
        properties: {
          order_id: { type: 'string' },
          order_number: { type: 'string' },
          proposal_id: { type: 'string' },
          lead_id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          amount: { type: 'number' },
          payer_email: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            order_id: z.string().trim().max(80).optional(),
            order_number: z.string().trim().max(80).optional(),
            proposal_id: z.string().trim().max(80).optional(),
            lead_id: z.string().trim().max(80).optional(),
            title: z.string().trim().max(180).optional(),
            description: z.string().trim().max(240).optional(),
            amount: z.number().positive().max(500000).optional(),
            payer_email: z.string().trim().max(160).optional(),
          })
          .parse(args || {});
        const res = await createMercadoPagoCheckout({
          orderIdOrNumber: input.order_id || input.order_number,
          proposalId: input.proposal_id,
          leadId: input.lead_id,
          title: input.title,
          description: input.description,
          amount: input.amount,
          payerEmail: input.payer_email,
          appOrigin: process.env.APP_URL || '',
          actor: 'Integração MCP',
        });
        const pix = getPixSettings();
        return {
          ...res,
          pix_configured: pix.configured,
          payment_message_with_pix: pix.configured
            ? formatPixCustomerMessage(pix, {
                amount: res.order.amount,
                orderNumber: res.order.order_number,
                clientName: res.order.lead_name,
                checkoutUrl: res.checkout_url,
              })
            : `Segue o link oficial de pagamento pelo Mercado Pago para o pedido ${res.order.order_number} (${res.order.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}): ${res.checkout_url}`,
        };
      },
    },
    {
      name: 'mercadopago_check_payment',
      description:
        'Consulta o status real de um pagamento na API do Mercado Pago (/v1/payments) por payment_id ou pedido/external_reference e confirma automaticamente o pedido se aprovado.',
      inputSchema: {
        type: 'object',
        properties: {
          payment_id: { type: 'string' },
          order_id: { type: 'string' },
          order_number: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            payment_id: z.string().trim().max(80).optional(),
            order_id: z.string().trim().max(80).optional(),
            order_number: z.string().trim().max(80).optional(),
          })
          .parse(args || {});
        return verifyMercadoPagoPayment({
          paymentId: input.payment_id,
          orderIdOrNumber: input.order_id || input.order_number,
          actor: 'Integração MCP',
        });
      },
    },
    {
      name: 'mercadopago_mcp_list_tools',
      description:
        'Conecta ao servidor MCP oficial do Mercado Pago (https://mcp.mercadopago.com/mcp) e lista todas as ferramentas disponíveis no mercadopago-mcp-server.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: async () => listMercadoPagoMcpTools(),
    },
    {
      name: 'mercadopago_mcp_call',
      description:
        'Executa uma ferramenta remota no servidor MCP do Mercado Pago (https://mcp.mercadopago.com/mcp).',
      inputSchema: {
        type: 'object',
        required: ['tool_name'],
        properties: {
          tool_name: { type: 'string' },
          arguments: { type: 'object' },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            tool_name: z.string().trim().min(1).max(120),
            arguments: z.record(z.string(), z.unknown()).optional(),
          })
          .parse(args || {});
        return callMercadoPagoMcpTool(input.tool_name, input.arguments || {});
      },
    },

    // Conversas, WhatsApp, Follow-ups & Handoffs
    {
      name: 'conversations_start',
      description:
        'Inicia ou abre uma conversa no módulo Conversas a partir de um lead do CRM (lead_id), contato WhatsApp (contact_id) ou número (phone), respeitando bloqueios de opt-out/supressão.',
      inputSchema: {
        type: 'object',
        properties: {
          lead_id: { type: 'string', description: 'ID do lead salvo no CRM.' },
          contact_id: { type: 'string', description: 'ID do contato WhatsApp.' },
          phone: { type: 'string', description: 'Número WhatsApp com DDI + DDD + número (ex.: 5586999443322).' },
          bridge_id: { type: 'string', description: 'ID opcional do Bridge WhatsApp.' },
          authorize_contact: {
            type: 'boolean',
            description: 'Se true, registra autorização de contato caso o lead ainda esteja pendente.',
          },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            lead_id: z.string().trim().min(1).optional(),
            contact_id: z.string().trim().min(1).optional(),
            phone: z.string().trim().min(8).max(32).optional(),
            bridge_id: z.string().trim().max(64).optional(),
            authorize_contact: z.boolean().optional(),
          })
          .parse(args || {});
        if (!input.lead_id && !input.contact_id && !input.phone) {
          throw new Error('Informe lead_id, contact_id ou phone para iniciar a conversa.');
        }
        if (input.lead_id) {
          await loadLeadsFromSupabase();
        }
        const result = await startOrFindConversation({
          companyId: DEFAULT_COMPANY_ID,
          bridgeId: input.bridge_id,
          contactId: input.contact_id,
          leadId: input.lead_id,
          toPhone: input.phone,
          actor: 'Integração MCP',
          authorizeContact: input.authorize_contact,
        });
        if (!result.ok || !result.conversation) {
          throw new Error(result.error || 'Não foi possível iniciar a conversa.');
        }
        if (input.authorize_contact && input.lead_id) {
          const updatedLead = findLeadById(loadDb().leads, input.lead_id);
          if (updatedLead && !updatedLead.deleted_at) {
            await upsertLeadToSupabase(updatedLead);
          }
        }
        return {
          ok: true,
          created: Boolean(result.created),
          conversation: result.conversation,
        };
      },
    },

    // Biblioteca de mídia hospedada no Supabase Storage
    {
      name: 'media_upload',
      description: 'Armazena imagem/documento na Biblioteca de Mídia do ERP e retorna URL HTTPS hospedada. Aceita JPG, PNG, WEBP, GIF, PDF e MP4 até 3 MB.',
      inputSchema: {
        type: 'object',
        required: ['file_name', 'mime_type', 'file_base64'],
        properties: {
          file_name: { type: 'string', minLength: 1, maxLength: 180 },
          mime_type: { type: 'string', enum: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'video/mp4'] },
          file_base64: { type: 'string', minLength: 16, maxLength: 4200000, description: 'Conteúdo Base64 sem prefixo data URI.' },
          title: { type: 'string', maxLength: 180 },
          category: { type: 'string', maxLength: 60 },
          tags: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 20 },
          lead_id: { type: 'string', maxLength: 100 },
          demo_id: { type: 'string', maxLength: 100 },
          template_id: { type: 'string', maxLength: 100 }
        },
        additionalProperties: false
      },
      execute: async (args) => {
        const input = z.object({
          file_name: z.string().trim().min(1).max(180),
          mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'video/mp4']),
          file_base64: z.string().min(16).max(4200000),
          title: z.string().trim().max(180).optional(),
          category: z.string().trim().max(60).default('geral'),
          tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
          lead_id: z.string().max(100).optional(),
          demo_id: z.string().max(100).optional(),
          template_id: z.string().max(100).optional()
        }).parse(args);
        const ext: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'video/mp4': 'mp4' };
        const encoded = input.file_base64.replace(/^data:[^;]+;base64,/, '').replace(/\\s/g, '');
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error('Conteúdo Base64 inválido.');
        const buffer = Buffer.from(encoded, 'base64');
        if (!buffer.length || buffer.length > 3 * 1024 * 1024) throw new Error('O arquivo deve ter até 3 MB.');
        const sb = getSupabaseAdmin();
        const companyUuid = toUuid(DEFAULT_COMPANY_ID);
        if (!sb || !isSupabaseMode() || !companyUuid) throw new Error('Supabase Storage não está configurado.');
        const id = crypto.randomUUID();
        const safeName = input.file_name.normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 120) || `arquivo.${ext[input.mime_type]}`;
        const objectPath = `${companyUuid}/${id}/${safeName}`;
        const bucket = 'media-library';
        const uploaded = await sb.storage.from(bucket).upload(objectPath, buffer, { contentType: input.mime_type, cacheControl: '31536000', upsert: false });
        if (uploaded.error) throw new Error(`Falha no Storage: ${uploaded.error.message}`);
        const publicUrl = sb.storage.from(bucket).getPublicUrl(objectPath).data.publicUrl;
        const row = {
          id, company_id: companyUuid, bucket_id: bucket, object_path: objectPath,
          file_name: safeName, title: input.title || input.file_name, category: input.category,
          mime_type: input.mime_type, size_bytes: buffer.length, public_url: publicUrl,
          tags: input.tags, lead_id: input.lead_id || null, demo_id: input.demo_id || null,
          template_id: input.template_id || null, metadata: {}, created_by: 'mcp'
        };
        const { data, error } = await sb.from('media_assets').insert(row).select('*').single();
        if (error) {
          await sb.storage.from(bucket).remove([objectPath]);
          throw new Error(`Arquivo enviado, mas o cadastro falhou: ${error.message}`);
        }
        logActivity('media', id, 'upload_mcp', `Mídia adicionada à biblioteca: ${safeName}`, 'Integração MCP');
        return { asset: data, public_url: publicUrl };
      }
    },
    {
      name: 'media_list',
      description: 'Pesquisa a Biblioteca de Mídia do ERP por nome ou categoria.',
      inputSchema: { type: 'object', properties: { q: { type: 'string' }, category: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100 } }, additionalProperties: false },
      execute: async (args) => {
        const input = z.object({ q: z.string().optional(), category: z.string().optional(), limit: z.number().int().min(1).max(100).default(50) }).parse(args);
        const sb = getSupabaseAdmin();
        const companyUuid = toUuid(DEFAULT_COMPANY_ID);
        if (!sb || !companyUuid) throw new Error('Biblioteca de mídia indisponível.');
        let query = sb.from('media_assets').select('*').eq('company_id', companyUuid).order('created_at', { ascending: false }).limit(input.limit);
        if (input.category) query = query.eq('category', input.category);
        if (input.q) query = query.or(`file_name.ilike.%${input.q.replace(/[,%()]/g, ' ')}%,title.ilike.%${input.q.replace(/[,%()]/g, ' ')}%`);
        const { data, error } = await query;
        if (error) throw new Error(error.message);
        return { assets: data || [], total: (data || []).length };
      }
    },
    {
      name: 'media_get',
      description: 'Consulta uma mídia da biblioteca pelo ID e retorna sua URL hospedada.',
      inputSchema: { type: 'object', required: ['media_id'], properties: { media_id: { type: 'string', format: 'uuid' } }, additionalProperties: false },
      execute: async (args) => {
        const { media_id } = z.object({ media_id: z.string().uuid() }).parse(args);
        const sb = getSupabaseAdmin();
        const companyUuid = toUuid(DEFAULT_COMPANY_ID);
        if (!sb || !companyUuid) throw new Error('Biblioteca de mídia indisponível.');
        const { data, error } = await sb.from('media_assets').select('*').eq('id', media_id).eq('company_id', companyUuid).maybeSingle();
        if (error || !data) throw new Error('Mídia não encontrada.');
        return { asset: data };
      }
    },
    {
      name: 'media_attach_to_demo',
      description: 'Associa uma mídia existente a um lead, demonstração ou template do ERP.',
      inputSchema: { type: 'object', required: ['media_id'], properties: { media_id: { type: 'string', format: 'uuid' }, lead_id: { type: ['string', 'null'] }, demo_id: { type: ['string', 'null'] }, template_id: { type: ['string', 'null'] } }, additionalProperties: false },
      execute: async (args) => {
        const input = z.object({ media_id: z.string().uuid(), lead_id: z.string().nullable().optional(), demo_id: z.string().nullable().optional(), template_id: z.string().nullable().optional() }).parse(args);
        if ([input.lead_id, input.demo_id, input.template_id].every((v) => v === undefined)) throw new Error('Informe um vínculo para associar a mídia.');
        const sb = getSupabaseAdmin();
        const companyUuid = toUuid(DEFAULT_COMPANY_ID);
        if (!sb || !companyUuid) throw new Error('Biblioteca de mídia indisponível.');
        const { media_id, ...links } = input;
        const { data, error } = await sb.from('media_assets').update({ ...links, updated_at: new Date().toISOString() }).eq('id', media_id).eq('company_id', companyUuid).select('*').maybeSingle();
        if (error || !data) throw new Error('Mídia não encontrada ou vínculo não atualizado.');
        return { asset: data };
      }
    },
    {
      name: 'media_delete',
      description: 'Remove mídia da biblioteca e do Supabase Storage. Restrito ao serviço administrativo MCP.',
      inputSchema: { type: 'object', required: ['media_id'], properties: { media_id: { type: 'string', format: 'uuid' } }, additionalProperties: false },
      execute: async (args) => {
        const { media_id } = z.object({ media_id: z.string().uuid() }).parse(args);
        const sb = getSupabaseAdmin();
        const companyUuid = toUuid(DEFAULT_COMPANY_ID);
        if (!sb || !companyUuid) throw new Error('Biblioteca de mídia indisponível.');
        const { data: asset, error } = await sb.from('media_assets').select('bucket_id,object_path').eq('id', media_id).eq('company_id', companyUuid).maybeSingle();
        if (error || !asset) throw new Error('Mídia não encontrada.');
        const removed = await sb.storage.from(asset.bucket_id).remove([asset.object_path]);
        if (removed.error) throw new Error(removed.error.message);
        const { error: deleteError } = await sb.from('media_assets').delete().eq('id', media_id).eq('company_id', companyUuid);
        if (deleteError) throw new Error(deleteError.message);
        return { ok: true, media_id };
      }
    },
    {
      name: 'whatsapp_send_media',
      description: 'Envia uma imagem ou documento hospedado pela Biblioteca de Mídia para uma conversa WhatsApp. Respeita consentimento, opt-out e janela de atendimento verificados pelo ERP.',
      inputSchema: { type: 'object', required: ['conversation_id', 'media_url'], properties: { conversation_id: { type: 'string' }, media_url: { type: 'string', format: 'uri' }, media_kind: { type: 'string', enum: ['image', 'document'] }, caption: { type: 'string', maxLength: 1000 }, sender_type: { type: 'string', enum: ['human', 'ai_agent'] } }, additionalProperties: false },
      execute: async (args) => {
        const input = z.object({
          conversation_id: z.string().min(1),
          media_url: z.string().url().refine((url) => url.startsWith('https://'), 'A URL precisa usar HTTPS.'),
          media_kind: z.enum(['image', 'document']).default('image'),
          caption: z.string().max(1000).optional(),
          sender_type: z.enum(['human', 'ai_agent']).default('human')
        }).parse(args);
        return sendWhatsAppMessage({
          companyId: DEFAULT_COMPANY_ID,
          conversationId: input.conversation_id,
          senderType: input.sender_type,
          messageType: input.media_kind,
          body: input.caption?.trim() || 'Confira este material.',
          mediaUrl: input.media_url
        });
      }
    },

    {
      name: 'conversations_list',
      description: 'Lista conversas comerciais e atendimentos de WhatsApp.',
      inputSchema: {
        type: 'object',
        properties: { filter: { type: 'string' } },
      },
      execute: (args) => {
        const { filter } = z.object({ filter: z.string().optional() }).parse(args);
        const db = loadDb();
        let list = db.conversations.filter((c) => (c.company_id || DEFAULT_COMPANY_ID) === DEFAULT_COMPANY_ID);
        if (filter) list = list.filter((c) => c.status === filter);
        return { conversations: list };
      },
    },
    {
      name: 'conversations_get_messages',
      description: 'Obtém o histórico de mensagens de uma conversa específica.',
      inputSchema: {
        type: 'object',
        required: ['conversation_id'],
        properties: { conversation_id: { type: 'string' } },
      },
      execute: (args) => {
        const { conversation_id } = z.object({ conversation_id: z.string().min(1) }).parse(args);
        const db = loadDb();
        return { messages: db.messages.filter((m) => m.conversation_id === conversation_id) };
      },
    },
    {
      name: 'conversations_send_message',
      description: 'Envia uma mensagem em uma conversa existente (respeitando bloqueios de consentimento do ERP).',
      inputSchema: {
        type: 'object',
        required: ['conversation_id', 'body'],
        properties: {
          conversation_id: { type: 'string' },
          body: { type: 'string' },
          sender_type: { type: 'string', enum: ['human', 'ai_agent'] },
          message_type: { type: 'string', enum: ['text', 'image', 'document', 'link', 'template'] },
          media_url: { type: 'string' },
          template_name: { type: 'string' },
        },
      },
      execute: async (args) => {
        const input = z
          .object({
            conversation_id: z.string().min(1),
            body: z.string().trim().min(1).max(2000),
            sender_type: z.enum(['human', 'ai_agent']).default('human'),
            message_type: z.enum(['text', 'image', 'document', 'link', 'template']).default('text'),
            media_url: z.string().url().optional(),
            template_name: z.string().max(80).optional(),
          })
          .parse(args);
        return sendWhatsAppMessage({
          companyId: DEFAULT_COMPANY_ID,
          conversationId: input.conversation_id,
          senderType: input.sender_type,
          messageType: input.message_type,
          body: input.body,
          mediaUrl: input.media_url,
          templateName: input.template_name,
        });
      },
    },
    {
      name: 'conversations_update_status',
      description: 'Atualiza o status, estágio comercial ou pausa de automação de uma conversa.',
      inputSchema: {
        type: 'object',
        required: ['conversation_id'],
        properties: {
          conversation_id: { type: 'string' },
          status: {
            type: 'string',
            enum: ['aguardando_autorizacao', 'ia_ativa', 'humano', 'pausada', 'encerrada', 'opt_out'],
          },
          sales_stage: { type: 'string' },
          agent_enabled: { type: 'boolean' },
          auto_messages_paused: { type: 'boolean' },
        },
      },
      execute: (args) => {
        const input = z
          .object({
            conversation_id: z.string().min(1),
            status: z
              .enum(['aguardando_autorizacao', 'ia_ativa', 'humano', 'pausada', 'encerrada', 'opt_out'])
              .optional(),
            sales_stage: z.string().max(80).optional(),
            agent_enabled: z.boolean().optional(),
            auto_messages_paused: z.boolean().optional(),
          })
          .parse(args);
        const db = loadDb();
        const conv = db.conversations.find((c) => c.id === input.conversation_id);
        if (!conv) throw new Error('Conversa não encontrada.');
        if (input.status) conv.status = input.status;
        if (input.sales_stage) conv.sales_stage = input.sales_stage;
        if (input.agent_enabled !== undefined) conv.agent_enabled = input.agent_enabled;
        if (input.auto_messages_paused !== undefined) conv.auto_messages_paused = input.auto_messages_paused;
        if (input.status === 'humano') conv.agent_enabled = false;
        if (input.status === 'ia_ativa') {
          conv.agent_enabled = true;
          conv.auto_messages_paused = false;
        }
        if (input.status === 'opt_out') {
          conv.consent_status = 'revogado';
          conv.agent_enabled = false;
          conv.auto_messages_paused = true;
          if (!isPhoneSuppressed(conv.whatsapp)) {
            db.suppression_list.unshift({
              id: `sup-${crypto.randomUUID().slice(0, 8)}`,
              identifier: conv.whatsapp,
              channel: 'whatsapp',
              reason: 'Opt-out registrado via MCP',
              created_at: new Date().toISOString(),
            });
          }
        }
        conv.updated_at = new Date().toISOString();
        persistDb();
        return { conversation: conv };
      },
    },
    {
      name: 'whatsapp_connections_list',
      description: 'Lista conexões WhatsApp configuradas (Bridge Local, Evolution API e Baileys) e seus status.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({
        connections: loadDb().whatsapp_connections || [],
        bridges: getBridgeIntegrationPublicSummary(DEFAULT_COMPANY_ID),
        env: getWhatsAppEnvStatus(),
      }),
    },
    {
      name: 'whatsapp_bridges_status',
      description:
        'Consulta o status em tempo real dos Bridges Windows locais (online/offline, número conectado, última comunicação e comandos recentes), sem expor chaves Ably/webhook.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => getBridgeIntegrationPublicSummary(DEFAULT_COMPANY_ID),
    },
    {
      name: 'whatsapp_contacts_list',
      description: 'Lista e pesquisa contatos WhatsApp e leads com telefone cadastrados no ERP.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Nome da empresa/contato ou número de telefone.' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const { search } = z.object({ search: z.string().optional() }).parse(args);
        return {
          contacts: listUnifiedWhatsAppContacts(DEFAULT_COMPANY_ID, search || ''),
        };
      },
    },
    {
      name: 'whatsapp_bridge_send',
      description:
        'Envia mensagem via Bridge Local (Ably + Baileys) para uma conversa existente, contato/lead do ERP ou número informado.',
      inputSchema: {
        type: 'object',
        required: ['text'],
        properties: {
          bridge_id: { type: 'string' },
          conversation_id: { type: 'string' },
          contact_id: { type: 'string' },
          lead_id: { type: 'string' },
          phone: { type: 'string' },
          text: { type: 'string' },
          sender_type: { type: 'string', enum: ['human', 'ai_agent'] },
          authorize_contact: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const input = z
          .object({
            bridge_id: z.string().trim().optional(),
            conversation_id: z.string().trim().optional(),
            contact_id: z.string().trim().optional(),
            lead_id: z.string().trim().optional(),
            phone: z.string().trim().optional(),
            text: z.string().trim().min(1).max(2000),
            sender_type: z.enum(['human', 'ai_agent']).default('human'),
            authorize_contact: z.boolean().optional(),
          })
          .parse(args);
        return sendMessageViaBridge({
          companyId: DEFAULT_COMPANY_ID,
          bridgeId: input.bridge_id,
          conversationId: input.conversation_id,
          contactId: input.contact_id,
          leadId: input.lead_id,
          toPhone: input.phone,
          text: input.text,
          senderType: input.sender_type,
          actor: 'MCP',
          authorizeContact: input.authorize_contact,
        });
      },
    },
    {
      name: 'whatsapp_templates_list',
      description:
        'Lista as respostas rápidas do WhatsApp (roteiro comercial padrão do primeiro contato até o fechamento) ordenadas por etapa do funil.',
      inputSchema: {
        type: 'object',
        properties: {
          stage: { type: 'string', enum: WHATSAPP_TEMPLATE_STAGE_IDS },
          category: { type: 'string', enum: ['UTILITY', 'MARKETING', 'AUTHENTICATION'] },
          active_only: { type: 'boolean', description: 'Se true, retorna apenas respostas ativas para o agente comercial.' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            stage: z.enum(WHATSAPP_TEMPLATE_STAGE_IDS).optional(),
            category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']).optional(),
            active_only: z.boolean().optional(),
          })
          .parse(args || {});
        const db = loadDb();
        let list = sortWhatsAppTemplates(
          (db.whatsapp_templates || []).filter((t) => t.company_id === DEFAULT_COMPANY_ID),
        );
        if (input.stage) list = list.filter((t) => t.stage === input.stage);
        if (input.category) list = list.filter((t) => t.category === input.category);
        if (input.active_only) list = list.filter((t) => t.active_for_agent !== false);
        return {
          total: list.length,
          active_for_agent_count: list.filter((t) => t.active_for_agent !== false).length,
          stages: WHATSAPP_TEMPLATE_STAGES,
          templates: list,
        };
      },
    },
    {
      name: 'whatsapp_templates_create',
      description:
        'Cria uma nova resposta rápida no WhatsApp para o roteiro comercial do agente (identificação, qualificação, demonstração, proposta, objeções, follow-up, fechamento ou pós-venda).',
      inputSchema: {
        type: 'object',
        required: ['body_text'],
        properties: {
          label: { type: 'string', description: 'Título legível da etapa.' },
          name: { type: 'string', description: 'Identificador snake_case (gerado automaticamente a partir do label se omitido).' },
          stage: { type: 'string', enum: WHATSAPP_TEMPLATE_STAGE_IDS },
          stage_order: { type: 'integer', minimum: 1, maximum: 99 },
          category: { type: 'string', enum: ['UTILITY', 'MARKETING', 'AUTHENTICATION'] },
          active_for_agent: { type: 'boolean' },
          status: { type: 'string', enum: ['aprovado', 'pendente', 'rejeitado'] },
          body_text: { type: 'string', description: 'Texto padrão com variáveis opcionais ({{nome}}, {{empresa}}, {{cidade}}, {{nicho}}, {{link_demo}}, {{valor_inicial}}, {{valor_mensal}}).' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            label: z.string().trim().min(2).max(120).optional(),
            name: z.string().trim().min(2).max(80).optional(),
            stage: z.enum(WHATSAPP_TEMPLATE_STAGE_IDS).optional(),
            stage_order: z.number().int().min(1).max(99).optional(),
            category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']).default('UTILITY'),
            active_for_agent: z.boolean().default(true),
            status: z.enum(['aprovado', 'pendente', 'rejeitado']).default('aprovado'),
            body_text: z.string().trim().min(10).max(2000),
          })
          .parse(args);
        const slug = slugifyTemplateName(input.name || input.label || '');
        if (slug.length < 3) throw new Error('Informe label ou name com pelo menos 3 caracteres alfanuméricos.');
        const db = loadDb();
        if (!db.whatsapp_templates) db.whatsapp_templates = [];
        const now = new Date().toISOString();
        const tpl = normalizeTemplate({
          id: `tpl-wa-${crypto.randomUUID().slice(0, 6)}`,
          company_id: DEFAULT_COMPANY_ID,
          connection_id: null,
          name: slug,
          label: input.label || slug.replace(/_/g, ' '),
          language: 'pt_BR',
          category: input.category,
          status: input.status,
          stage: input.stage,
          stage_order: input.stage_order,
          active_for_agent: input.active_for_agent,
          body_text: input.body_text,
          variables: extractTemplateVariables(input.body_text),
          created_at: now,
          updated_at: now,
        });
        db.whatsapp_templates.push(tpl);
        persistDb();
        logActivity('whatsapp_template', tpl.id, 'criado', `Resposta rápida "${tpl.label}" (${tpl.name}) criada via MCP.`, 'mcp');
        return { template: tpl };
      },
    },
    {
      name: 'whatsapp_templates_update',
      description:
        'Edita uma resposta rápida existente do WhatsApp pelo ID ou name (permite ajustar o padrão do agente comercial da identificação ao fechamento).',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'ID da resposta rápida (ex.: tpl-wa-identificacao).' },
          label: { type: 'string' },
          name: { type: 'string' },
          stage: { type: 'string', enum: WHATSAPP_TEMPLATE_STAGE_IDS },
          stage_order: { type: 'integer', minimum: 1, maximum: 99 },
          category: { type: 'string', enum: ['UTILITY', 'MARKETING', 'AUTHENTICATION'] },
          active_for_agent: { type: 'boolean' },
          status: { type: 'string', enum: ['aprovado', 'pendente', 'rejeitado'] },
          body_text: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const input = z
          .object({
            id: z.string().trim().min(1),
            label: z.string().trim().min(2).max(120).optional(),
            name: z.string().trim().min(2).max(80).optional(),
            stage: z.enum(WHATSAPP_TEMPLATE_STAGE_IDS).optional(),
            stage_order: z.number().int().min(1).max(99).optional(),
            category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']).optional(),
            active_for_agent: z.boolean().optional(),
            status: z.enum(['aprovado', 'pendente', 'rejeitado']).optional(),
            body_text: z.string().trim().min(10).max(2000).optional(),
          })
          .parse(args);
        const db = loadDb();
        if (!db.whatsapp_templates) db.whatsapp_templates = [];
        const idx = db.whatsapp_templates.findIndex(
          (t) => (t.id === input.id || t.name === input.id) && t.company_id === DEFAULT_COMPANY_ID,
        );
        if (idx === -1) throw new Error('Resposta rápida não encontrada.');
        const existing = db.whatsapp_templates[idx];
        const nextName = input.name ? slugifyTemplateName(input.name) : existing.name;
        if (nextName.length < 3) throw new Error('Identificador (name) inválido.');
        const nextBody = input.body_text ?? existing.body_text;
        const { id: _ignoreId, ...patch } = input;
        const updated = normalizeTemplate({
          ...existing,
          ...patch,
          name: nextName,
          label: input.label ?? existing.label ?? nextName.replace(/_/g, ' '),
          body_text: nextBody,
          variables: extractTemplateVariables(nextBody),
          updated_at: new Date().toISOString(),
        });
        db.whatsapp_templates[idx] = updated;
        persistDb();
        logActivity('whatsapp_template', updated.id, 'editado', `Resposta rápida "${updated.label}" atualizada via MCP.`, 'mcp');
        return { template: updated };
      },
    },
    {
      name: 'whatsapp_templates_delete',
      description: 'Exclui uma resposta rápida do WhatsApp pelo ID.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const { id } = z.object({ id: z.string().trim().min(1) }).parse(args);
        const db = loadDb();
        if (!db.whatsapp_templates) db.whatsapp_templates = [];
        const target = db.whatsapp_templates.find(
          (t) => t.id === id && t.company_id === DEFAULT_COMPANY_ID,
        );
        if (!target) throw new Error('Resposta rápida não encontrada.');
        db.whatsapp_templates = db.whatsapp_templates.filter(
          (t) => !(t.id === id && t.company_id === DEFAULT_COMPANY_ID),
        );
        persistDb();
        logActivity('whatsapp_template', target.id, 'excluido', `Resposta rápida "${target.label || target.name}" excluída via MCP.`, 'mcp');
        return { ok: true, deleted_id: target.id, deleted_name: target.name };
      },
    },
    {
      name: 'whatsapp_templates_seed_playbook',
      description:
        'Adiciona as etapas padrão ausentes do roteiro comercial (da identificação ao pós-venda) sem sobrescrever respostas já editadas pelo usuário.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => {
        const db = loadDb();
        if (!db.whatsapp_templates) db.whatsapp_templates = [];
        const existing = db.whatsapp_templates
          .filter((t) => t.company_id === DEFAULT_COMPANY_ID)
          .map(normalizeTemplate);
        const existingNames = new Set(existing.map((t) => t.name));
        const defaults = buildDefaultCommercialPlaybook(DEFAULT_COMPANY_ID);
        const added = defaults.filter((d) => !existingNames.has(d.name));
        if (added.length > 0) {
          db.whatsapp_templates.push(...added);
          persistDb();
          logActivity('whatsapp_template', 'playbook', 'roteiro_carregado', `${added.length} resposta(s) padrão adicionada(s) via MCP.`, 'mcp');
        }
        const templates = sortWhatsAppTemplates(
          db.whatsapp_templates.filter((t) => t.company_id === DEFAULT_COMPANY_ID),
        );
        return { added_count: added.length, total: templates.length, templates };
      },
    },
    {
      name: 'followups_list',
      description: 'Lista acompanhamentos comerciais (follow-ups) agendados ou bloqueados.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({ follow_ups: loadDb().sales_follow_ups || [] }),
    },
    {
      name: 'followups_create',
      description: 'Agenda um novo follow-up comercial para um lead.',
      inputSchema: {
        type: 'object',
        required: ['lead_id', 'follow_up_type', 'scheduled_for'],
        properties: {
          lead_id: { type: 'string' },
          conversation_id: { type: 'string' },
          follow_up_type: {
            type: 'string',
            enum: [
              'lembrete_retorno',
              'continuacao_negociacao',
              'reenvio_proposta',
              'confirmacao_interesse',
              'encerramento',
            ],
          },
          scheduled_for: { type: 'string' },
          message_hint: { type: 'string' },
          template_name: { type: 'string' },
        },
      },
      execute: (args) => {
        const input = z
          .object({
            lead_id: z.string().min(1),
            conversation_id: z.string().nullable().optional(),
            follow_up_type: z.enum([
              'lembrete_retorno',
              'continuacao_negociacao',
              'reenvio_proposta',
              'confirmacao_interesse',
              'encerramento',
            ]),
            scheduled_for: z.string().min(10),
            message_hint: z.string().max(400).default(''),
            template_name: z.string().max(80).optional(),
          })
          .parse(args);
        const db = loadDb();
        const lead = db.leads.find((l) => l.id === input.lead_id && !l.deleted_at);
        if (!lead) throw new Error('Lead não encontrado.');
        if (!db.sales_follow_ups) db.sales_follow_ups = [];
        const blocked = lead.consent_status !== 'autorizado';
        const fu = {
          id: `fu-${crypto.randomUUID().slice(0, 8)}`,
          company_id: DEFAULT_COMPANY_ID,
          lead_id: lead.id,
          lead_name: lead.company_name,
          conversation_id: input.conversation_id || null,
          follow_up_type: input.follow_up_type,
          scheduled_for: input.scheduled_for,
          message_hint: input.message_hint,
          template_name: input.template_name,
          status: blocked ? ('bloqueado_conformidade' as const) : ('agendado' as const),
          block_reason: blocked ? 'Lead sem consentimento autorizado para envio proativo.' : null,
          created_by: 'Integração MCP',
          created_at: new Date().toISOString(),
          executed_at: null,
        };
        db.sales_follow_ups.unshift(fu);
        persistDb();
        return { follow_up: fu };
      },
    },
    {
      name: 'handoffs_list',
      description: 'Lista transferências de atendimento da IA para equipe humana.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({ handoffs: loadDb().human_handoffs || [] }),
    },
  ];
}

const TOOLS = buildTools();
const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

async function handleRpcMessage(msg: JsonRpcRequest): Promise<Record<string, unknown> | null> {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return {
      jsonrpc: '2.0',
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 Request' },
      id: msg && 'id' in msg ? (msg.id ?? null) : null,
    };
  }

  const isNotification = msg.id === undefined;

  try {
    if (msg.method === 'notifications/initialized' || msg.method.startsWith('notifications/')) {
      return null;
    }

    if (msg.method === 'initialize') {
      const requestedVersion =
        typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '';
      const protocolVersion = SUPPORTED_PROTOCOLS.includes(requestedVersion)
        ? requestedVersion
        : SUPPORTED_PROTOCOLS[0];
      return {
        jsonrpc: '2.0',
        id: msg.id ?? null,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: MCP_SERVER_INFO,
        },
      };
    }

    if (msg.method === 'ping') {
      return { jsonrpc: '2.0', id: msg.id ?? null, result: {} };
    }

    if (msg.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: msg.id ?? null,
        result: {
          tools: TOOLS.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        },
      };
    }

    if (msg.method === 'tools/call') {
      const toolName = typeof msg.params?.name === 'string' ? msg.params.name : '';
      const rawArgs =
        msg.params?.arguments && typeof msg.params.arguments === 'object'
          ? (msg.params.arguments as Record<string, unknown>)
          : {};
      const tool = TOOL_MAP.get(toolName);
      if (!tool) {
        return {
          jsonrpc: '2.0',
          id: msg.id ?? null,
          error: { code: -32602, message: `Ferramenta MCP não encontrada: ${toolName}` },
        };
      }
      try {
        const result = await tool.execute(rawArgs);
        return {
          jsonrpc: '2.0',
          id: msg.id ?? null,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Erro ao executar ferramenta MCP.';
        return {
          jsonrpc: '2.0',
          id: msg.id ?? null,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ error: true, message }, null, 2) }],
          },
        };
      }
    }

    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id: msg.id ?? null,
      error: { code: -32601, message: `Método MCP não suportado: ${msg.method}` },
    };
  } catch (err) {
    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id: msg.id ?? null,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : 'Internal MCP error',
      },
    };
  }
}

export function getMcpToolSummaries(): Array<{ name: string; description: string }> {
  return TOOLS.map(({ name, description }) => ({ name, description }));
}

export function getMcpRuntimeStatus(): {
  enabled: boolean;
  rate_limit_max: number;
  tools_count: number;
  auth_configured: boolean;
  tools: Array<{ name: string; description: string }>;
} {
  return {
    enabled: isMcpEnabled(),
    rate_limit_max: getMcpRateLimitMax(),
    tools_count: TOOLS.length,
    auth_configured: getAllowedMcpTokens().length > 0,
    tools: getMcpToolSummaries(),
  };
}

export function registerMcpRoutes(app: import('express').Express): void {
  const healthHandler = (_req: Request, res: Response) => {
    const oauth = getMcpOAuthPublicStatus();
    res.json({
      status: isMcpEnabled() ? 'ok' : 'disabled',
      protocol: 'mcp-streamable-http',
      server: MCP_SERVER_INFO,
      endpoints: ['/api/mcp', '/mcp'],
      tools_count: TOOLS.length,
      auth_configured: getAllowedMcpTokens().length > 0 || (oauth.enabled && oauth.configured),
      oauth_configured: oauth.enabled && oauth.configured,
      enabled: isMcpEnabled(),
      rate_limit_max: getMcpRateLimitMax(),
    });
  };

  const postHandler = async (req: Request, res: Response) => {
    const body = req.body;
    if (Array.isArray(body)) {
      const responses = (await Promise.all(body.map((item) => handleRpcMessage(item as JsonRpcRequest)))).filter(
        Boolean,
      );
      if (responses.length === 0) {
        res.status(202).end();
        return;
      }
      res.status(200).json(responses);
      return;
    }

    const response = await handleRpcMessage(body as JsonRpcRequest);
    if (response === null) {
      res.status(202).end();
      return;
    }
    res.status(200).json(response);
  };

  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Use POST com JSON-RPC 2.0 e Authorization: Bearer <ERP_API_KEY>.',
      },
      id: null,
    });
  };

  app.get('/api/mcp/health', healthHandler);
  app.get('/mcp/health', healthHandler);

  app.post('/api/mcp', requireMcpToken, postHandler);
  app.post('/mcp', requireMcpToken, postHandler);

  app.get('/api/mcp', requireMcpToken, methodNotAllowed);
  app.delete('/api/mcp', requireMcpToken, methodNotAllowed);
  app.get('/mcp', requireMcpToken, methodNotAllowed);
  app.delete('/mcp', requireMcpToken, methodNotAllowed);
}
