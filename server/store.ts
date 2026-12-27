import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ActivityLog,
  AiAgentConfig,
  AiTeamAgent,
  AiTeamOperationConfig,
  AiAgentExecution,
  AiAgentLog,
  AiAgentSchedule,
  AiProviderConfig,
  AiUsageLog,
  AutomationTask,
  Client,
  Conversation,
  Demonstration,
  HostingSite,
  HumanHandoff,
  Lead,
  LeadConsent,
  Message,
  Order,
  Payment,
  Proposal,
  ProspectSearchLog,
  SalesFollowUp,
  SchedulerSettings,
  SiteTemplate,
  SuppressionEntry,
  SupportTicket,
  TavilyApiErrorLog,
  TavilyApiKeyRecord,
  TavilyRotationLog,
  TavilySearchJob,
  TavilySettings,
  TavilyUsageLog,
  UserProfile,
  WhatsAppBridge,
  WhatsAppCommand,
  WhatsAppConnection,
  WhatsAppContact,
  WhatsAppTemplate,
} from '../src/types/domain.ts';
import {
  DEFAULT_COMPANY_ID,
  buildSeedAgent,
  buildSeedTeamAgents,
  buildDefaultAiTeamOperation,
  buildSeedAutomation,
  buildSeedCommerce,
  buildSeedConversations,
  buildSeedDemos,
  buildSeedProviders,
  buildSeedTemplates,
} from './seedData.ts';
import { getBlueprintForNiche, getRichPresetForNiche } from '../src/data/nicheBlueprints.ts';
import { scheduleSupabaseSync } from './supabaseSync.ts';
import { buildDefaultCommercialPlaybook } from './whatsappTemplates.ts';

export interface StoredUser extends UserProfile {
  password_hash: string;
}

interface StoredSession {
  token_hash: string;
  user_id: string;
  created_at: string;
  expires_at: string;
}

interface RevokedSession {
  token_hash: string;
  expires_at: string;
}

export interface AgencyDatabase {
  users: StoredUser[];
  sessions: StoredSession[];
  revoked_sessions?: RevokedSession[];
  leads: Lead[];
  consents: LeadConsent[];
  suppression_list: SuppressionEntry[];
  templates: SiteTemplate[];
  demonstrations: Demonstration[];
  conversations: Conversation[];
  messages: Message[];
  whatsapp_connections?: WhatsAppConnection[];
  whatsapp_bridges?: WhatsAppBridge[];
  whatsapp_contacts?: WhatsAppContact[];
  whatsapp_commands?: WhatsAppCommand[];
  whatsapp_templates?: WhatsAppTemplate[];
  whatsapp_webhook_events?: Array<{
    event_key: string;
    event_type: string;
    bridge_id?: string;
    error_message?: string | null;
    received_at: string;
    processed_at?: string | null;
    processed: boolean;
  }>;
  human_handoffs?: HumanHandoff[];
  sales_follow_ups?: SalesFollowUp[];
  ai_providers: AiProviderConfig[];
  ai_agent: AiAgentConfig;
  ai_team_agents?: AiTeamAgent[];
  ai_team_operations?: AiTeamOperationConfig[];
  ai_usage_logs: AiUsageLog[];
  ai_agent_executions?: AiAgentExecution[];
  ai_agent_schedules?: AiAgentSchedule[];
  ai_agent_logs?: AiAgentLog[];
  proposals: Proposal[];
  orders: Order[];
  payments: Payment[];
  clients: Client[];
  hosting_sites: HostingSite[];
  tickets: SupportTicket[];
  prospect_searches: ProspectSearchLog[];
  tavily_jobs?: TavilySearchJob[];
  tavily_settings?: TavilySettings;
  tavily_cache?: Record<string, { created_at: string; response: unknown }>;
  tavily_api_keys?: TavilyApiKeyRecord[];
  tavily_usage_logs?: TavilyUsageLog[];
  tavily_rotation_logs?: TavilyRotationLog[];
  tavily_api_errors?: TavilyApiErrorLog[];
  tasks: AutomationTask[];
  scheduler: SchedulerSettings;
  activity_logs: ActivityLog[];
  reset_requests: Array<{ email: string; code: string; expires_at: string }>;
  system_settings: {
    agency_name: string;
    timezone: string;
    currency: string;
    default_demo_domain: string;
    whatsapp_business_number: string;
    payment_provider_name: string;
    pix_key_type?: 'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria' | '';
    pix_key?: string;
    pix_receiver_name?: string;
    pix_instructions?: string;
  };
  runtime_env?: Record<
    string,
    {
      value_encrypted: string;
      is_secret: boolean;
      category: string;
      updated_by: string;
      updated_at: string;
    }
  >;
}

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), '.data')
  : path.resolve(process.cwd(), '.data');
const DATA_FILE = path.join(DATA_DIR, 'agency_db.json');

let memoryDb: AgencyDatabase | null = null;
let supabaseClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (supabaseClient) return supabaseClient;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  supabaseClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return supabaseClient;
}

export function isSupabaseMode(): boolean {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function buildDefaultSchedules(): AiAgentSchedule[] {
  return [
    {
      id: 'sched-prospecting',
      company_id: DEFAULT_COMPANY_ID,
      worker_service: 'prospecting',
      label: 'Pesquisa de novos leads (Tavily)',
      cron_expression: '0 12 * * 1-5',
      timezone: 'America/Sao_Paulo',
      days_of_week: ['seg', 'ter', 'qua', 'qui', 'sex'],
      run_hour: '09:00',
      cities: ['Bacabal', 'Teresina', 'São Luís'],
      niches: ['Pizzaria', 'Restaurante', 'Barbearia'],
      lead_limit: 100,
      max_daily_runs: 1,
      allowed_contact_start: '09:00',
      allowed_contact_end: '18:00',
      auto_pause_on_error: true,
      enabled: true,
      last_run_at: null,
      next_run_at: null,
    },
    {
      id: 'sched-qualification',
      company_id: DEFAULT_COMPANY_ID,
      worker_service: 'qualification',
      label: 'Validação e análise de oportunidades',
      cron_expression: '0 10 * * 1-5',
      timezone: 'America/Sao_Paulo',
      days_of_week: ['seg', 'ter', 'qua', 'qui', 'sex'],
      run_hour: '10:00',
      cities: [],
      niches: [],
      lead_limit: 30,
      max_daily_runs: 2,
      allowed_contact_start: '09:00',
      allowed_contact_end: '18:00',
      auto_pause_on_error: true,
      enabled: true,
      last_run_at: null,
      next_run_at: null,
    },
    {
      id: 'sched-demos',
      company_id: DEFAULT_COMPANY_ID,
      worker_service: 'demos',
      label: 'Geração de sites demonstrativos',
      cron_expression: '0 13 * * 1-5',
      timezone: 'America/Sao_Paulo',
      days_of_week: ['seg', 'ter', 'qua', 'qui', 'sex'],
      run_hour: '13:00',
      cities: [],
      niches: [],
      lead_limit: 10,
      max_daily_runs: 2,
      allowed_contact_start: '09:00',
      allowed_contact_end: '18:00',
      auto_pause_on_error: true,
      enabled: true,
      last_run_at: null,
      next_run_at: null,
    },
    {
      id: 'sched-followups',
      company_id: DEFAULT_COMPANY_ID,
      worker_service: 'follow_ups',
      label: 'Acompanhamento de negociações (Follow-up)',
      cron_expression: '0 15 * * 1-5',
      timezone: 'America/Sao_Paulo',
      days_of_week: ['seg', 'ter', 'qua', 'qui', 'sex'],
      run_hour: '15:00',
      cities: [],
      niches: [],
      lead_limit: 20,
      max_daily_runs: 2,
      allowed_contact_start: '09:00',
      allowed_contact_end: '18:00',
      auto_pause_on_error: true,
      enabled: true,
      last_run_at: null,
      next_run_at: null,
    },
    {
      id: 'sched-reports',
      company_id: DEFAULT_COMPANY_ID,
      worker_service: 'reports',
      label: 'Relatório de desempenho diário',
      cron_expression: '0 18 * * 1-5',
      timezone: 'America/Sao_Paulo',
      days_of_week: ['seg', 'ter', 'qua', 'qui', 'sex'],
      run_hour: '18:00',
      cities: [],
      niches: [],
      lead_limit: 100,
      max_daily_runs: 1,
      allowed_contact_start: '09:00',
      allowed_contact_end: '18:00',
      auto_pause_on_error: true,
      enabled: true,
      last_run_at: null,
      next_run_at: null,
    },
  ];
}

function buildInitialDb(): AgencyDatabase {
  const convSeed = buildSeedConversations();
  const commerce = buildSeedCommerce();
  const automation = buildSeedAutomation();
  return {
    users: [],
    sessions: [],
    revoked_sessions: [],
    leads: [],
    consents: [],
    suppression_list: [],
    templates: buildSeedTemplates(),
    demonstrations: buildSeedDemos(),
    conversations: convSeed.conversations,
    messages: convSeed.messages,
    whatsapp_connections: [],
    whatsapp_bridges: [],
    whatsapp_contacts: [],
    whatsapp_commands: [],
    whatsapp_templates: buildDefaultCommercialPlaybook(DEFAULT_COMPANY_ID),
    whatsapp_webhook_events: [],
    human_handoffs: [],
    sales_follow_ups: [],
    ai_providers: buildSeedProviders(),
    ai_agent: buildSeedAgent(),
    ai_team_agents: buildSeedTeamAgents(DEFAULT_COMPANY_ID),
    ai_team_operations: [buildDefaultAiTeamOperation(DEFAULT_COMPANY_ID)],
    ai_usage_logs: [],
    ai_agent_executions: [],
    ai_agent_schedules: buildDefaultSchedules(),
    ai_agent_logs: [],
    proposals: commerce.proposals,
    orders: commerce.orders,
    payments: commerce.payments,
    clients: commerce.clients,
    hosting_sites: commerce.hosting_sites,
    tickets: commerce.tickets,
    prospect_searches: automation.searches,
    tavily_jobs: [],
    tavily_settings: {
      max_searches_per_day: 30,
      max_searches_per_month: 400,
      cache_ttl_minutes: 15,
      max_concurrent_jobs: 2,
      stop_on_limit_error: true,
    },
    tavily_cache: {},
    tavily_api_keys: [],
    tavily_usage_logs: [],
    tavily_rotation_logs: [],
    tavily_api_errors: [],
    tasks: automation.tasks,
    scheduler: automation.scheduler,
    activity_logs: [
      {
        id: 'act-1',
        entity_type: 'system',
        entity_id: null,
        action: 'inicializacao',
        description: 'Plataforma Agência Digital IA pronta para uso com catálogo de 17 nichos e migrations Supabase geradas.',
        actor: 'Sistema',
        created_at: new Date().toISOString(),
      },
    ],
    reset_requests: [],
    system_settings: {
      agency_name: 'Agência Digital IA',
      timezone: 'America/Sao_Paulo',
      currency: 'BRL',
      default_demo_domain: '',
      whatsapp_business_number: '',
      payment_provider_name: 'Mercado Pago / Pix direto',
      pix_key_type: '',
      pix_key: '',
      pix_receiver_name: 'Agência Digital IA',
      pix_instructions: 'Após o pagamento via Pix, envie o comprovante por aqui para liberarmos seu pedido.',
    },
    runtime_env: {},
  };
}

export function loadDb(): AgencyDatabase {
  if (memoryDb) return memoryDb;
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as AgencyDatabase;
      if (!parsed.tavily_jobs) parsed.tavily_jobs = [];
      if (!parsed.tavily_settings) {
        parsed.tavily_settings = {
          max_searches_per_day: 30,
          max_searches_per_month: 400,
          cache_ttl_minutes: 15,
          max_concurrent_jobs: 2,
          stop_on_limit_error: true,
        };
      }
      if (!parsed.tavily_cache) parsed.tavily_cache = {};
      if (!parsed.tavily_api_keys) parsed.tavily_api_keys = [];
      if (!parsed.tavily_usage_logs) parsed.tavily_usage_logs = [];
      if (!parsed.tavily_rotation_logs) parsed.tavily_rotation_logs = [];
      if (!parsed.tavily_api_errors) parsed.tavily_api_errors = [];
      if (!parsed.whatsapp_connections) parsed.whatsapp_connections = [];
      if (!parsed.whatsapp_bridges) parsed.whatsapp_bridges = [];
      if (!parsed.whatsapp_contacts) parsed.whatsapp_contacts = [];
      if (!parsed.whatsapp_commands) parsed.whatsapp_commands = [];
      if (!parsed.whatsapp_templates) parsed.whatsapp_templates = [];
      if (!parsed.whatsapp_webhook_events) parsed.whatsapp_webhook_events = [];
      if (!parsed.human_handoffs) parsed.human_handoffs = [];
      if (!parsed.sales_follow_ups) parsed.sales_follow_ups = [];
      if (!parsed.ai_agent_executions) parsed.ai_agent_executions = [];
      // Migração idempotente da identidade comercial: corrige instalações já existentes sem alterar preços ou preferências comerciais.
      if (parsed.ai_agent) {
        if (parsed.ai_agent.name === 'Assistente Comercial') parsed.ai_agent.name = 'Jorge Silva — Comercial';
        if ((parsed.ai_agent.personality || '').toLowerCase().includes('assistente virtual')) {
          parsed.ai_agent.personality = 'Amigável, educado, profissional, objetivo e consultivo. Representa o atendimento digital da equipe comercial da 3I Soluções Tecnológicas Comercial, sob responsabilidade de Jorge Silva, Analista Comercial. Não se apresenta como assistente comercial nem afirma ser Jorge pessoalmente.';
        }
        parsed.ai_agent.rules = (parsed.ai_agent.rules || []).filter((rule) => !rule.toLowerCase().includes('assistente virtual') && !rule.toLowerCase().includes('assistente comercial'));
        const identityRule = 'Identificar-se como atendimento digital da equipe comercial da 3I Soluções Tecnológicas Comercial, sob responsabilidade de Jorge Silva, Analista Comercial; não usar a expressão assistente comercial nem fingir ser uma pessoa humana.';
        if (!parsed.ai_agent.rules.includes(identityRule)) parsed.ai_agent.rules.unshift(identityRule);
      }
      // Atualiza apenas a instrução legada do agente comercial; preserva ajustes personalizados posteriores.
      const commercialTeamAgent = (parsed.ai_team_agents || []).find((agent) => agent.slug === 'jorge-silva-comercial');
      if (commercialTeamAgent && !(commercialTeamAgent.system_instructions || '').includes('3I Soluções Tecnológicas Comercial')) {
        commercialTeamAgent.system_instructions = 'Atue como atendimento digital da equipe comercial da 3I Soluções Tecnológicas Comercial, sob responsabilidade de Jorge Silva, Analista Comercial. Na identificação, apresente a equipe e o responsável; não use “assistente comercial”, não afirme ser Jorge pessoalmente nem finja ser humano. Se perguntarem, informe com transparência que o atendimento tem apoio de IA. Trabalhe somente leads elegíveis no CRM. Apresente sites institucionais, catálogos digitais, lojas virtuais e sistemas personalizados. Registre necessidades, objeções e próximos passos. Não contate sem consentimento/base legal e sem respeitar opt-out, supressão e janela permitida. Prepare mensagens e propostas como rascunho. Exija aprovação humana antes de enviar proposta vinculante, conceder desconto, aceitar condições ou fechar venda. Nunca confirme pagamento sem webhook verificado.';
        commercialTeamAgent.updated_at = new Date().toISOString();
      }
      // Seed idempotente: adiciona somente agentes ausentes e preserva ajustes existentes.
      if (!parsed.ai_team_agents) parsed.ai_team_agents = [];
      const seededTeamAgents = buildSeedTeamAgents(DEFAULT_COMPANY_ID);
      for (const seededAgent of seededTeamAgents) {
        if (!parsed.ai_team_agents.some((agent) => agent.company_id === seededAgent.company_id && agent.slug === seededAgent.slug)) {
          parsed.ai_team_agents.push(seededAgent);
        }
      }
      if (!parsed.ai_team_operations) parsed.ai_team_operations = [];
      if (!parsed.ai_team_operations.some((operation) => operation.company_id === DEFAULT_COMPANY_ID)) {
        parsed.ai_team_operations.push(buildDefaultAiTeamOperation(DEFAULT_COMPANY_ID));
      }
      if (!parsed.ai_agent_schedules || parsed.ai_agent_schedules.length === 0) {
        parsed.ai_agent_schedules = buildDefaultSchedules();
      }
      if (!parsed.ai_agent_logs) parsed.ai_agent_logs = [];
      if (!parsed.runtime_env) parsed.runtime_env = {};
      if (!parsed.revoked_sessions) parsed.revoked_sessions = [];
      if (!parsed.system_settings) {
        parsed.system_settings = buildInitialDb().system_settings;
      } else {
        parsed.system_settings.pix_key_type = parsed.system_settings.pix_key_type ?? '';
        parsed.system_settings.pix_key = parsed.system_settings.pix_key ?? '';
        parsed.system_settings.pix_receiver_name =
          parsed.system_settings.pix_receiver_name ?? parsed.system_settings.agency_name ?? 'Agência Digital IA';
        parsed.system_settings.pix_instructions =
          parsed.system_settings.pix_instructions ??
          'Após o pagamento via Pix, envie o comprovante por aqui para liberarmos seu pedido.';
      }
      // Garante presença de todos os provedores de IA integrados (Gemini, NVIDIA NIM e GLM Z.AI)
      const seedProviders = buildSeedProviders();
      const allowedProviderIds = new Set(['gemini', 'nvidia', 'zai']);
      const existingProviders = (parsed.ai_providers || []).filter((p) => allowedProviderIds.has(p.provider));
      for (const sp of seedProviders) {
        if (!existingProviders.some((p) => p.provider === sp.provider)) {
          existingProviders.push(sp);
        }
      }
      parsed.ai_providers = existingProviders;
      // Garante presença e atualização não destrutiva dos 17 templates padrão (multipágina + funções por nicho)
      const seedTemplates = buildSeedTemplates();
      const seedById = new Map(seedTemplates.map((st) => [st.id, st]));
      const existingTemplates = parsed.templates || [];
      const existingTemplateIds = new Set(existingTemplates.map((t) => t.id));
      for (const tpl of existingTemplates) {
        const seedTpl = seedById.get(tpl.id);
        const rich = getRichPresetForNiche(tpl.niche, tpl.segment);
        if (!tpl.style_preset) tpl.style_preset = seedTpl?.style_preset || rich.style_preset;
        if (!tpl.niche_blueprint) tpl.niche_blueprint = seedTpl?.niche_blueprint || rich.blueprint;
        if (seedTpl && !tpl.cover_image_url && seedTpl.cover_image_url) {
          tpl.cover_image_url = seedTpl.cover_image_url;
        }
        const hasLegacySections =
          !Array.isArray(tpl.sections) ||
          tpl.sections.length === 0 ||
          !tpl.sections.some((s) => s.includes('Página '));
        if (seedTpl && hasLegacySections) {
          tpl.sections = seedTpl.sections;
        }
        const hasLegacyGenericOfferings =
          seedTpl &&
          (!Array.isArray(tpl.offerings) ||
            tpl.offerings.length <= 3 ||
            tpl.offerings.every((o) => !o.category));
        if (seedTpl && hasLegacyGenericOfferings) {
          tpl.offerings = seedTpl.offerings;
        }
      }
      for (const seedTpl of seedTemplates) {
        if (!existingTemplateIds.has(seedTpl.id)) {
          existingTemplates.push(seedTpl);
        }
      }
      parsed.templates = existingTemplates;
      // Backfill não destrutivo de blueprint/estilo nas demonstrações existentes
      parsed.demonstrations = (parsed.demonstrations || []).map((demo) => {
        const rich = getRichPresetForNiche(demo.niche, demo.segment);
        const nextBlueprint = demo.niche_blueprint || getBlueprintForNiche(demo.niche, demo.segment);
        const nextItems =
          demo.content.items && demo.content.items.length > 0
            ? demo.content.items
            : rich.offerings;
        return {
          ...demo,
          style_preset: demo.style_preset || rich.style_preset,
          niche_blueprint: nextBlueprint,
          content: {
            ...demo.content,
            items: nextItems,
          },
        };
      });
      // Garante inclusão única das respostas rápidas padrão para negativas, agradecimento e retorno em 30 dias
      const newOutcomeNames = new Set([
        'negativa_reabordagem_consultiva',
        'retorno_30_dias_pensar_melhor',
        'agradecimento_encerramento_cordial',
      ]);
      const hasAnyOutcomeTemplate = parsed.whatsapp_templates.some((t) => newOutcomeNames.has(t.name));
      if (!hasAnyOutcomeTemplate) {
        const defaults = buildDefaultCommercialPlaybook(DEFAULT_COMPANY_ID);
        const existingNames = new Set(parsed.whatsapp_templates.map((t) => t.name));
        for (const tpl of defaults) {
          if (newOutcomeNames.has(tpl.name) && !existingNames.has(tpl.name)) {
            parsed.whatsapp_templates.push(tpl);
          }
        }
      }
      // Remove apenas conversas/mensagens de exemplo legadas (sem tocar em registros reais)
      const seedConvIds = new Set(['conv-301', 'conv-302', 'conv-303']);
      const seedMsgIds = new Set(['msg-1', 'msg-2', 'msg-3']);
      // Normaliza company_id nas conversas existentes
      parsed.conversations = (parsed.conversations || [])
        .filter((c) => !seedConvIds.has(c.id))
        .map((c) => ({
          ...c,
          company_id: c.company_id || DEFAULT_COMPANY_ID,
          agent_enabled: c.agent_enabled ?? (c.status === 'ia_ativa'),
          auto_messages_paused: c.auto_messages_paused ?? false,
        }));
      parsed.messages = (parsed.messages || []).filter(
        (m) => !seedMsgIds.has(m.id) && !seedConvIds.has(m.conversation_id),
      );
      memoryDb = parsed;
      return memoryDb;
    }
  } catch (err) {
    console.error('Erro ao ler banco local, inicializando estado limpo:', err);
  }
  memoryDb = buildInitialDb();
  persistDb();
  return memoryDb;
}

export function persistDb(): void {
  if (!memoryDb) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(memoryDb, null, 2), 'utf-8');
    fs.renameSync(tmp, DATA_FILE);
    scheduleSupabaseSync(memoryDb);
  } catch (err) {
    console.error('Erro ao persistir banco local:', err);
  }
}

export function logActivity(
  entity_type: string,
  entity_id: string | null,
  action: string,
  description: string,
  actor: string,
): void {
  const db = loadDb();
  db.activity_logs.unshift({
    id: `act-${crypto.randomUUID().slice(0, 8)}`,
    entity_type,
    entity_id,
    action,
    description,
    actor,
    created_at: new Date().toISOString(),
  });
  if (db.activity_logs.length > 200) {
    db.activity_logs = db.activity_logs.slice(0, 200);
  }
  persistDb();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32);
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 dias
export const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;
const SESSION_RENEW_THRESHOLD_MS = SESSION_TTL_MS / 2;

interface SignedSessionPayload {
  uid: string;
  cid: string;
  name: string;
  email: string;
  role: UserProfile['role'];
  phone?: string;
  iat: number;
  exp: number;
  jti: string;
}

function getSessionSigningKey(): Buffer {
  // Prioriza chaves de infraestrutura (imutáveis pelo painel) para que
  // salvar SESSION_SECRET na tela de variáveis não derrube a sessão ativa.
  const secret =
    process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    '';
  if (secret.length >= 8) {
    return crypto.createHash('sha256').update(`agencia-session-v1:${secret}`).digest();
  }
  return EPHEMERAL_SESSION_SECRET;
}

function signSessionPayload(payloadB64: string): string {
  return crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payloadB64)
    .digest('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string): string {
  const db = loadDb();
  const user = db.users.find((u) => u.id === userId && u.is_active);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  if (
    process.env.VERCEL &&
    !process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() &&
    !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() &&
    !process.env.SESSION_SECRET?.trim()
  ) {
    console.warn(
      'Aviso: nenhum segredo persistente definido na Vercel (SUPABASE_SERVICE_ROLE_KEY ou APP_CONFIG_ENCRYPTION_KEY). Sessões podem expirar entre instâncias.',
    );
  }

  let token: string;
  if (user) {
    const payload: SignedSessionPayload = {
      uid: user.id,
      cid: user.company_id || DEFAULT_COMPANY_ID,
      name: user.full_name,
      email: user.email,
      role: user.role,
      phone: user.phone || '',
      iat: now,
      exp: expiresAt,
      jti: crypto.randomBytes(12).toString('hex'),
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sigB64 = signSessionPayload(payloadB64);
    token = `sid.${payloadB64}.${sigB64}`;
  } else {
    token = crypto.randomBytes(32).toString('hex');
  }

  db.sessions = db.sessions.filter((s) => new Date(s.expires_at).getTime() > now);
  db.sessions.push({
    token_hash: hashSessionToken(token),
    user_id: userId,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(expiresAt).toISOString(),
  });
  persistDb();
  return token;
}

export function getUserBySessionToken(token: string): UserProfile | null {
  const db = loadDb();
  const tokenHash = hashSessionToken(token);
  const now = Date.now();

  if ((db.revoked_sessions || []).some((r) => r.token_hash === tokenHash && new Date(r.expires_at).getTime() > now)) {
    return null;
  }

  // Tokens stateless assinados (compatíveis com múltiplas instâncias e cold starts na Vercel)
  if (token.startsWith('sid.')) {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, payloadB64, sigB64] = parts;
    if (!payloadB64 || !sigB64) return null;

    const expectedSig = signSessionPayload(payloadB64);
    const providedBuf = Buffer.from(sigB64, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (providedBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

    let payload: SignedSessionPayload;
    try {
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as SignedSessionPayload;
    } catch {
      return null;
    }
    if (!payload.uid || !payload.email || typeof payload.exp !== 'number' || payload.exp <= now) {
      return null;
    }

    const localUser = db.users.find((u) => u.id === payload.uid);
    if (localUser) {
      if (!localUser.is_active) return null;
      return sanitizeUser(localUser);
    }

    return {
      id: payload.uid,
      company_id: payload.cid || DEFAULT_COMPANY_ID,
      full_name: payload.name || payload.email,
      email: payload.email,
      role: payload.role,
      phone: payload.phone || '',
      is_active: true,
      created_at: new Date(payload.iat || now).toISOString(),
    };
  }

  // Compatibilidade retroativa com tokens legados em memória/arquivo
  const session = db.sessions.find(
    (s) => s.token_hash === tokenHash && new Date(s.expires_at).getTime() > now,
  );
  if (!session) return null;
  const user = db.users.find((u) => u.id === session.user_id && u.is_active);
  if (!user) return null;
  return sanitizeUser(user);
}

export function createSessionForProfile(user: UserProfile): string {
  const db = loadDb();
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const payload: SignedSessionPayload = {
    uid: user.id,
    cid: user.company_id || DEFAULT_COMPANY_ID,
    name: user.full_name,
    email: user.email,
    role: user.role,
    phone: user.phone || '',
    iat: now,
    exp: expiresAt,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = signSessionPayload(payloadB64);
  const token = `sid.${payloadB64}.${sigB64}`;

  db.sessions = db.sessions.filter((s) => new Date(s.expires_at).getTime() > now);
  db.sessions.push({
    token_hash: hashSessionToken(token),
    user_id: user.id,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(expiresAt).toISOString(),
  });
  persistDb();
  return token;
}

export function shouldRenewSessionToken(token: string): boolean {
  if (!token.startsWith('sid.')) return true;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as SignedSessionPayload;
    if (typeof payload.exp !== 'number') return false;
    return payload.exp - Date.now() < SESSION_RENEW_THRESHOLD_MS;
  } catch {
    return false;
  }
}

export function revokeSession(token: string): void {
  const db = loadDb();
  const tokenHash = hashSessionToken(token);
  const now = Date.now();
  db.sessions = db.sessions.filter((s) => s.token_hash !== tokenHash);
  db.revoked_sessions = (db.revoked_sessions || []).filter((r) => new Date(r.expires_at).getTime() > now);
  db.revoked_sessions.push({
    token_hash: tokenHash,
    expires_at: new Date(now + SESSION_TTL_MS).toISOString(),
  });
  persistDb();
}

export function mergeUsersFromRemote(remoteUsers: StoredUser[]): void {
  if (!Array.isArray(remoteUsers) || remoteUsers.length === 0) return;
  const db = loadDb();
  let changed = false;
  for (const remote of remoteUsers) {
    if (!remote?.id || !remote?.email || !remote?.password_hash) continue;
    const exists = db.users.some(
      (u) => u.id === remote.id || u.email.toLowerCase() === remote.email.toLowerCase(),
    );
    if (!exists) {
      db.users.push(remote);
      changed = true;
    }
  }
  if (changed) {
    persistDb();
  }
}

export function sanitizeUser(u: StoredUser): UserProfile {
  return {
    id: u.id,
    company_id: u.company_id,
    full_name: u.full_name,
    email: u.email,
    role: u.role,
    phone: u.phone,
    is_active: u.is_active,
    created_at: u.created_at,
  };
}

export function createSlug(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function computeOpportunityScore(lead: {
  current_website?: string;
  website_status?: string;
  has_digital_menu?: boolean | null;
  whatsapp?: string;
  phone?: string;
  email?: string;
  instagram?: string;
  segment?: 'food' | 'servicos';
  niche?: string;
}): { score: number; explanation: Array<{ criterion: string; points: number; note: string }> } {
  const factors: Array<{ criterion: string; points: number; note: string }> = [];
  if (lead.website_status === 'confirmado_inexistente') {
    factors.push({
      criterion: 'Ausência de site confirmada',
      points: 35,
      note: 'Confirmado no registro que a empresa ainda não possui site próprio.',
    });
  } else if (lead.website_status === 'nao_verificado' || !lead.current_website) {
    factors.push({
      criterion: 'Situação de site em aberto',
      points: 22,
      note: 'Site não informado na base; não afirmamos inexistência antes da confirmação.',
    });
  } else {
    factors.push({
      criterion: 'Presença web existente',
      points: 12,
      note: 'Empresa possui site/link; oportunidade voltada para modernização ou velocidade mobile.',
    });
  }

  if (lead.segment === 'food' && lead.has_digital_menu === false) {
    factors.push({
      criterion: 'Cardápio digital',
      points: 25,
      note: 'Oportunidade clara para cardápio web próprio integrado ao WhatsApp.',
    });
  } else if (lead.segment === 'servicos') {
    factors.push({
      criterion: 'Conversão de agendamentos',
      points: 20,
      note: 'Página otimizada para orçamento ou agendamento direto no celular.',
    });
  } else {
    factors.push({
      criterion: 'Experiência digital',
      points: 10,
      note: 'Revisão de apresentação comercial e SEO local.',
    });
  }

  const contactPoints =
    (lead.whatsapp ? 10 : 0) +
    (lead.phone ? 5 : 0) +
    (lead.email ? 5 : 0) +
    (lead.instagram ? 5 : 0);
  factors.push({
    criterion: 'Completude dos dados comerciais',
    points: contactPoints,
    note: 'Canais comerciais válidos para contato autorizado e personalização.',
  });

  factors.push({
    criterion: 'Compatibilidade com template',
    points: 15,
    note: `Template dedicado disponível para o nicho ${lead.niche || 'selecionado'}.`,
  });

  const score = Math.min(100, factors.reduce((sum, f) => sum + f.points, 0));
  return { score, explanation: factors };
}

export { DEFAULT_COMPANY_ID };
