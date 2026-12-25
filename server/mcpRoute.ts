import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  DEFAULT_COMPANY_ID,
  computeOpportunityScore,
  createSlug,
  isSupabaseMode,
  loadDb,
  logActivity,
  persistDb,
} from './store.ts';
import { getProviderEnvStatus } from './aiProvider.ts';
import { getWhatsAppEnvStatus, isPhoneSuppressed, sendWhatsAppMessage } from './whatsappService.ts';
import { normalizeBrazilianPhone } from './tavilyService.ts';
import { runZaiJob } from './zaiService.ts';
import { REGISTERED_CITY_STATES, pickRandomCityForState } from '../src/data/brazilianCities.ts';
import { ensureRuntimeConfigLoaded } from './runtimeConfig.ts';
import {
  getBaseOrigin,
  getMcpOAuthPublicStatus,
  verifyMcpOAuthAccessToken,
} from './mcpOAuth.ts';
import {
  findLeadById,
  loadLeadsFromSupabase,
  upsertLeadToSupabase,
} from './supabaseLeads.ts';
import type { LeadStatus } from '../src/types/domain.ts';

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
      description: 'Lista leads do CRM com filtros opcionais por busca, status, nicho ou cidade.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          status: { type: 'string' },
          niche: { type: 'string' },
          city: { type: 'string' },
        },
      },
      execute: async (args) => {
        const filters = z
          .object({
            search: z.string().optional(),
            status: z.string().optional(),
            niche: z.string().optional(),
            city: z.string().optional(),
          })
          .parse(args);
        await loadLeadsFromSupabase();
        const db = loadDb();
        let leads = db.leads.filter((l) => !l.deleted_at);
        if (filters.status) leads = leads.filter((l) => l.status === filters.status);
        if (filters.niche) {
          const n = filters.niche.toLowerCase();
          leads = leads.filter((l) => l.niche.toLowerCase().includes(n));
        }
        if (filters.city) {
          const c = filters.city.toLowerCase();
          leads = leads.filter((l) => l.city.toLowerCase().includes(c));
        }
        if (filters.search) {
          const q = filters.search.toLowerCase();
          leads = leads.filter(
            (l) =>
              l.company_name.toLowerCase().includes(q) ||
              l.contact_name.toLowerCase().includes(q) ||
              l.city.toLowerCase().includes(q) ||
              l.niche.toLowerCase().includes(q),
          );
        }
        return { leads, total: leads.length };
      },
    },
    {
      name: 'leads_create',
      description: 'Cria um novo lead empresarial no CRM.',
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
          notes: { type: 'string' },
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
            notes: z.string().trim().max(1000).optional().default(''),
          })
          .parse(args);
        await loadLeadsFromSupabase();
        const db = loadDb();
        const now = new Date().toISOString();
        const { score, explanation } = computeOpportunityScore({
          current_website: input.current_website,
          website_status: input.current_website ? 'nao_verificado' : 'confirmado_inexistente',
          whatsapp: input.whatsapp,
          phone: input.phone,
          email: input.email,
          segment: input.segment,
          niche: input.niche,
        });
        const lead = {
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
            | 'confirmado_inexistente',
          has_digital_menu: input.segment === 'food' ? false : null,
          instagram: '',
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
          history: [{ at: now, event: 'Lead criado via MCP', actor: 'Integração MCP' }],
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        db.leads.unshift(lead);
        persistDb();
        await upsertLeadToSupabase(lead);
        logActivity('leads', lead.id, 'criacao', `Lead criado via MCP: ${lead.company_name}`, 'Integração MCP');
        return { lead };
      },
    },
    {
      name: 'leads_update',
      description: 'Atualiza dados ou status de um lead existente no CRM.',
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
            status: z.string().trim().optional(),
            notes: z.string().trim().optional(),
          })
          .parse(args);
        await loadLeadsFromSupabase();
        const db = loadDb();
        const found = findLeadById(db.leads, input.id);
        const lead = found && !found.deleted_at ? found : undefined;
        if (!lead) throw new Error('Lead não encontrado.');
        if (input.company_name !== undefined) lead.company_name = input.company_name;
        if (input.contact_name !== undefined) lead.contact_name = input.contact_name;
        if (input.phone !== undefined) lead.phone = normalizeBrazilianPhone(input.phone);
        if (input.whatsapp !== undefined) lead.whatsapp = normalizeBrazilianPhone(input.whatsapp);
        if (input.email !== undefined) lead.email = input.email;
        if (input.status !== undefined) lead.status = input.status as LeadStatus;
        if (input.notes !== undefined) lead.notes = input.notes;
        lead.updated_at = new Date().toISOString();
        lead.history.unshift({ at: lead.updated_at, event: 'Lead atualizado via MCP', actor: 'Integração MCP' });
        persistDb();
        await upsertLeadToSupabase(lead);
        return { lead };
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
      name: 'prospecting_start_job',
      description: 'Inicia uma pesquisa de prospecção de empresas reais verificadas via Keenable Search, Parallel MCP, GLM Z.AI ou modo combinado.',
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
          max_results: { type: 'number' },
          search_depth: { type: 'string', enum: ['basic', 'advanced'] },
          engine: { type: 'string', enum: ['keenable', 'parallel', 'hybrid', 'zai'] },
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
            search_depth: z.enum(['basic', 'advanced']).default('basic'),
            engine: z.enum(['keenable', 'parallel', 'hybrid', 'zai']).optional(),
          })
          .parse(args);
        const stateUf = input.state.toUpperCase();
        const city = input.city || pickRandomCityForState(stateUf) || '';
        if (!city) {
          throw new Error(
            `Informe a cidade para ${stateUf} ou use um estado cadastrado (${REGISTERED_CITY_STATES.join(', ')}) para sorteio automático.`,
          );
        }
        const job = await runZaiJob(
          {
            ...input,
            state: stateUf,
            city,
            require_phone: false,
            require_website: false,
            require_instagram: false,
          },
          'Integração MCP',
        );
        return { job };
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
      description: 'Lista os templates de sites disponíveis por nicho.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({ templates: loadDb().templates }),
    },
    {
      name: 'demos_list',
      description: 'Lista os sites demonstrativos criados para leads.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({ demonstrations: loadDb().demonstrations }),
    },
    {
      name: 'demos_generate',
      description: 'Gera uma demonstração personalizada de site para um lead existente.',
      inputSchema: {
        type: 'object',
        required: ['lead_id'],
        properties: {
          lead_id: { type: 'string' },
          template_id: { type: 'string' },
        },
      },
      execute: (args) => {
        const input = z
          .object({ lead_id: z.string().min(1), template_id: z.string().optional() })
          .parse(args);
        const db = loadDb();
        const lead = db.leads.find((l) => l.id === input.lead_id && !l.deleted_at);
        if (!lead) throw new Error('Lead não encontrado.');
        const template =
          db.templates.find((t) => t.id === input.template_id) ||
          db.templates.find((t) => t.niche.toLowerCase() === lead.niche.toLowerCase()) ||
          db.templates[0];
        if (!template) throw new Error('Nenhum template disponível.');
        const now = new Date().toISOString();
        const slug = `${createSlug(lead.company_name)}-${crypto.randomUUID().slice(0, 4)}`;
        const demo = {
          id: `demo-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: lead.id,
          lead_name: lead.company_name,
          template_id: template.id,
          template_name: template.name,
          niche: lead.niche,
          segment: lead.segment,
          slug,
          public_url: `/demo/${slug}`,
          title: `${lead.company_name} — Demonstração`,
          status: 'publicada' as const,
          noindex: true,
          unofficial_notice: true,
          accent_color: template.accent_color,
          cover_image_url: template.cover_image_url || null,
          content: {
            headline: template.headline.replace('{empresa}', lead.company_name),
            subheadline: template.subheadline,
            about: `Prévia demonstrativa desenvolvida para ${lead.company_name} em ${lead.city}/${lead.state}.`,
            hours: 'Seg a Sáb • 09h às 20h',
            address: lead.address || `${lead.city}/${lead.state}`,
            whatsapp: lead.whatsapp || lead.phone || '',
            cta_label: 'Falar no WhatsApp',
            items: template.offerings,
          },
          client_feedback: '',
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          approved_at: null,
          created_at: now,
          updated_at: now,
        };
        db.demonstrations.unshift(demo);
        lead.status = 'demo_criada';
        lead.updated_at = now;
        persistDb();
        return { demonstration: demo };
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
      description: 'Converte uma proposta comercial em pedido de pagamento.',
      inputSchema: {
        type: 'object',
        required: ['proposal_id'],
        properties: { proposal_id: { type: 'string' } },
      },
      execute: (args) => {
        const { proposal_id } = z.object({ proposal_id: z.string().min(1) }).parse(args);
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
          contract_accepted_at: null,
          created_at: now,
          updated_at: now,
        };
        proposal.status = 'aceita';
        db.orders.unshift(order);
        persistDb();
        return { order };
      },
    },

    // Conversas, WhatsApp, Follow-ups & Handoffs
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
      description: 'Lista conexões WhatsApp configuradas (Evolution API e Baileys) e seus status.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({
        connections: loadDb().whatsapp_connections || [],
        env: getWhatsAppEnvStatus(),
      }),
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
