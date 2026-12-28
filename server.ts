import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import {
  AI_PROVIDER_PRESET_MODELS,
  executeAiRequest,
  getProviderEnvStatus,
  getResolvedProviderModel,
  isProviderConfigured,
  type AiProviderSelection,
} from './server/aiProvider.ts';
import {
  BRIDGE_RUNTIME_CONFIG_KEYS,
  deleteRuntimeConfigKey,
  ensureAuthUsersLoaded,
  ensureRuntimeConfigLoaded,
  getBridgePublicRuntimeConfig,
  getPublicRuntimeConfig,
  persistAuthUsersToSupabase,
  saveRuntimeConfigValues,
} from './server/runtimeConfig.ts';
import { verifyAblyApiKey } from './server/ablyService.ts';
import { getMcpRuntimeStatus, registerMcpRoutes } from './server/mcpRoute.ts';
import { registerSaasIntegrationRoutes } from './server/saasIntegration.ts';
import { getMcpOAuthPublicStatus, registerMcpOAuthRoutes } from './server/mcpOAuth.ts';
import {
  deleteAllLeadsFromSupabase,
  findLeadById,
  loadLeadsFromSupabase,
  upsertLeadToSupabase,
  upsertLeadsBatchToSupabase,
} from './server/supabaseLeads.ts';
import { ALLOWED_SALES_STAGES, GeminiService } from './server/geminiService.ts';
import { buildDemoPublicUrl, resolveDemoBaseUrl } from './server/demoUrl.ts';
import {
  WHATSAPP_TEMPLATE_STAGES,
  WHATSAPP_TEMPLATE_STAGE_IDS,
  buildDefaultCommercialPlaybook,
  extractTemplateVariables,
  normalizeTemplate,
  slugifyTemplateName,
  sortWhatsAppTemplates,
} from './server/whatsappTemplates.ts';
import { REGISTERED_CITY_STATES, getCitiesForState } from './src/data/brazilianCities.ts';
import { loadProspectingConfigFromSupabase, loadProspectingExecutionHistoryFromSupabase, setProspectingAgentEnabled } from './server/prospectingConfig.ts';
import { enqueuePersistentTask, runWorkerCycle, type WorkerServiceName } from './server/agentWorkers.ts';
import {
  discoverBusinessDigitalPresence,
  fetchSafePublicMediaImage,
  generateAiCatalogContent,
  isImageUrlReferencedInDb,
  sanitizePublicImageUrl,
  signMediaProxyUrl,
  verifyMediaProxySignature,
} from './server/brandEnrichmentService.ts';
import { getBlueprintForNiche, getRichPresetForNiche } from './src/data/nicheBlueprints.ts';
import type { DemoStylePreset, SiteTemplate } from './src/types/domain.ts';
import {
  createOrEnsureEvolutionInstance,
  fetchEvolutionQrCode,
  getEnvBackedConnection,
  getEvolutionEnvConfig,
  getWhatsAppEnvStatus,
  logoutEvolutionInstance,
  processEvolutionWebhookPayload,
  restartEvolutionInstance,
  sendWhatsAppMessage,
  startEvolutionKeepalive,
  syncEvolutionConnectionState,
  verifyEvolutionWebhook,
} from './server/whatsappService.ts';
import {
  getBaileysQrCode,
  logoutBaileysSession,
  registerBaileysInboundHandler,
  removeBaileysSession,
  requestBaileysPairingCode,
  restartBaileysSession,
  startAllBaileysSessions,
  startBaileysSession,
  syncBaileysConnectionState,
} from './server/baileysService.ts';
import {
  deleteBridgeRecord,
  diagnoseBridgeAblyConnection,
  dispatchBridgeCommand,
  getBridgeIntegrationPublicSummary,
  listUnifiedWhatsAppContacts,
  processBridgeWebhookEvent,
  registerOrUpdateBridge,
  retryBridgeCommand,
  sendMessageViaBridge,
  startOrFindConversation,
  syncBridgesWithAbly,
  verifyBridgeWebhookAuth,
} from './server/whatsappBridgeService.ts';
import {
  filterMessagesByConversation,
  findConversationById,
  isSameCompanyId,
  isSameConversationId,
  loadBridgesFromSupabase,
  loadConversationByIdFromSupabase,
  loadWhatsAppInboxFromSupabase,
  persistConversationToSupabase,
} from './server/whatsappBridgeDb.ts';
import { normalizeBrazilianPhone } from './server/tavilyService.ts';
import {
  enqueueZaiJob,
  getZaiPublicStatus,
  isValidZaiBaseUrl,
  runZaiJob,
  testZaiConnection,
} from './server/zaiService.ts';
import {
  cleanCompanyNameForCity,
  findDuplicateLeadConflict,
  formatDuplicateConflictMessage,
  groupDuplicateLeadsByPhone,
  isExampleOrFictitiousLead,
  isValidPublicSourceUrl,
} from './server/leadVerifier.ts';
import {
  getProspectingEnginesPublicStatus,
  isValidHttpsEndpoint,
  testProspectingEngine,
} from './server/prospectingEngines.ts';
import { TavilyKeyManager } from './server/tavilyKeyManager.ts';
import { buildDefaultAiTeamOperation, buildSeedTeamAgents } from './server/seedData.ts';
import { getSupabaseSyncStatus, syncSnapshotToSupabase, toUuid } from './server/supabaseSync.ts';
import {
  DEFAULT_COMPANY_ID,
  SESSION_TTL_SECONDS,
  computeOpportunityScore,
  createSession,
  createSessionForProfile,
  createSlug,
  getSupabaseAdmin,
  getUserBySessionToken,
  hashPassword,
  isSupabaseMode,
  loadDb,
  logActivity,
  persistDb,
  revokeSession,
  sanitizeUser,
  shouldRenewSessionToken,
  verifyPassword,
} from './server/store.ts';
import {
  applyConfirmedOrderPayment,
  callMercadoPagoMcpTool,
  createMercadoPagoCheckout,
  exchangeOrRefreshMercadoPagoToken,
  formatPixCustomerMessage,
  getMercadoPagoPublicStatus,
  getPixSettings,
  listMercadoPagoMcpTools,
  sanitizeMercadoPagoMcpUrl,
  updatePixSettings,
  verifyMercadoPagoPayment,
  verifyMercadoPagoWebhookSignature,
} from './server/mercadoPagoService.ts';
import type { LeadStatus, UserProfile, WhatsAppConnection } from './src/types/domain.ts';

registerBaileysInboundHandler(processEvolutionWebhookPayload);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Preserva corpo bruto para validação HMAC de webhooks
app.use(
  express.json({
    limit: '4.3mb',
    verify: (req: Request & { rawBody?: Buffer }, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

// API privada do MeuNegócio Digital (autenticação HMAC independente do CRM).
registerSaasIntegrationRoutes(app);

// Garante que variáveis salvas no banco estejam carregadas em process.env
app.use(['/api', '/mcp'], async (_req, _res, next) => {
  try {
    await ensureRuntimeConfigLoaded();
  } catch (err) {
    console.error('Erro ao inicializar variáveis do banco:', err);
  }
  next();
});

interface AuthRequest extends Request {
  user?: UserProfile;
  sessionToken?: string;
  authSource?: 'bearer' | 'cookie';
}

const SESSION_COOKIE_NAME = 'agencia_session';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const parseCookies = (cookieHeader?: string): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
};

const setSessionCookie = (res: Response, token: string): void => {
  const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.append('Set-Cookie', cookie);
};

const clearSessionCookie = (res: Response): void => {
  const cookie = `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.append('Set-Cookie', cookie);
};

const isTrustedCookieMutation = (req: Request): boolean => {
  if (SAFE_METHODS.has(req.method.toUpperCase())) return true;
  if (req.headers['x-requested-with'] === 'AgenciaDigitalIA') return true;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!host) return false;
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.length > 0) {
    try {
      return new URL(referer).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  return false;
};

const timingSafeTokenEqual = (provided: string, expected: string): boolean => {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

const requireAuth = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const header = req.headers.authorization;
  let token = '';
  let source: 'bearer' | 'cookie' = 'bearer';

  if (header && header.startsWith('Bearer ')) {
    token = header.slice('Bearer '.length).trim();
    source = 'bearer';
  } else {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[SESSION_COOKIE_NAME]) {
      token = cookies[SESSION_COOKIE_NAME].trim();
      source = 'cookie';
    }
  }

  if (!token) {
    res.status(401).json({ error: 'Sessão não autenticada. Faça login para continuar.' });
    return;
  }

  if (source === 'cookie' && !isTrustedCookieMutation(req)) {
    res.status(403).json({ error: 'Origem da requisição não autorizada.' });
    return;
  }

  // Autenticação serviço-a-serviço (ex.: servidor MCP) via ERP_API_KEY
  if (source === 'bearer') {
    const erpApiKey = process.env.ERP_API_KEY?.trim() || '';
    if (erpApiKey.length >= 16 && timingSafeTokenEqual(token, erpApiKey)) {
      req.user = {
        id: 'mcp-service-account',
        company_id: DEFAULT_COMPANY_ID,
        full_name: 'Integração MCP',
        email: 'mcp@service.local',
        role: 'admin',
        phone: '',
        is_active: true,
        created_at: new Date(0).toISOString(),
      };
      req.sessionToken = 'erp-api-key';
      req.authSource = 'bearer';
      next();
      return;
    }
  }

  const user = getUserBySessionToken(token);
  if (!user) {
    if (source === 'cookie') {
      clearSessionCookie(res);
    }
    res.status(401).json({ error: 'Sessão expirada ou inválida. Entre novamente.' });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  req.authSource = source;
  next();
};

const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.user?.role !== 'super_admin' && req.user?.role !== 'admin') {
    res.status(403).json({ error: 'Apenas administradores podem gerenciar chaves de API.' });
    return;
  }
  next();
};

const safeError = (res: Response, status: number, message: string) => {
  res.status(status).json({ error: message });
};

const normalizePhone = (value: string) => value.replace(/\D/g, '');

const isSuppressed = (identifier: string): boolean => {
  const db = loadDb();
  const normPhone = normalizePhone(identifier);
  const normText = identifier.trim().toLowerCase();
  return db.suppression_list.some((s) => {
    const sNorm = s.identifier.trim().toLowerCase();
    const sPhone = normalizePhone(s.identifier);
    return sNorm === normText || (normPhone.length >= 8 && sPhone === normPhone);
  });
};

// ============================================================================
// SAÚDE & STATUS PÚBLICO (SEM EXPOR SEGREDOS)
// ============================================================================
app.get('/api/health', async (_req, res) => {
  const envStatus = getProviderEnvStatus();
  const db = loadDb();
  let supabaseReachable = false;
  if (isSupabaseMode()) {
    try {
      const sb = getSupabaseAdmin();
      if (sb) {
        const { error } = await sb.from('companies').select('id').limit(1);
        supabaseReachable = !error;
      }
    } catch {
      supabaseReachable = false;
    }
  }
  res.json({
    ok: true,
    timestamp: new Date().toISOString(),
    timezone: 'America/Sao_Paulo',
    database_mode: isSupabaseMode() ? 'supabase' : 'local_persistente',
    supabase_reachable: supabaseReachable,
    supabase_sync: getSupabaseSyncStatus(),
    pending_tasks: db.tasks.filter((t) => t.status === 'pendente').length,
    failed_tasks: db.tasks.filter((t) => t.status === 'falha').length,
    integrations: envStatus,
  });
});

app.post('/api/system/supabase/sync', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  if (!isSupabaseMode()) {
    safeError(
      res,
      400,
      'Configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY em Settings > Secrets antes de sincronizar com o Supabase.',
    );
    return;
  }
  const status = await syncSnapshotToSupabase(loadDb());
  res.status(status.last_error ? 207 : 200).json({ sync: status });
});

// ============================================================================
// AUTENTICAÇÃO (BOOTSTRAP SEGURO + LOGIN + SESSÃO + RECUPERAÇÃO)
// ============================================================================
app.get('/api/auth/status', async (_req, res) => {
  await ensureAuthUsersLoaded();
  const db = loadDb();
  res.json({
    initialized: db.users.length > 0,
    bootstrap_passcode_required: Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE),
    database_mode: isSupabaseMode() ? 'supabase' : 'local_persistente',
  });
});

app.post('/api/auth/bootstrap', async (req, res) => {
  const schema = z.object({
    full_name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(160),
    password: z.string().min(8).max(128),
    passcode: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Preencha nome, e-mail válido e senha com ao menos 8 caracteres.');
    return;
  }

  await ensureAuthUsersLoaded(true);
  const db = loadDb();
  if (db.users.length > 0) {
    safeError(res, 409, 'A conta de administrador já foi configurada. Utilize o login.');
    return;
  }

  const envPass = process.env.ADMIN_BOOTSTRAP_PASSCODE;
  if (envPass && parsed.data.passcode !== envPass) {
    safeError(res, 403, 'Código de inicialização inválido.');
    return;
  }

  const newUser = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    company_id: DEFAULT_COMPANY_ID,
    full_name: parsed.data.full_name,
    email: parsed.data.email.toLowerCase(),
    role: 'super_admin' as const,
    phone: '',
    is_active: true,
    password_hash: hashPassword(parsed.data.password),
    created_at: new Date().toISOString(),
  };

  db.users.push(newUser);
  persistDb();
  await persistAuthUsersToSupabase(db.users);
  logActivity('auth', newUser.id, 'bootstrap_admin', `Administrador inicial criado: ${newUser.email}`, newUser.full_name);

  const token = createSession(newUser.id);
  setSessionCookie(res, token);
  res.status(201).json({ token, user: sanitizeUser(newUser) });
});

app.post('/api/auth/login', async (req, res) => {
  const schema = z.object({
    email: z.string().trim().email(),
    password: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe e-mail e senha válidos.');
    return;
  }

  await ensureAuthUsersLoaded();
  let db = loadDb();
  let user = db.users.find(
    (u) => u.email.toLowerCase() === parsed.data.email.toLowerCase() && u.is_active,
  );
  if (!user && isSupabaseMode()) {
    await ensureAuthUsersLoaded(true);
    db = loadDb();
    user = db.users.find(
      (u) => u.email.toLowerCase() === parsed.data.email.toLowerCase() && u.is_active,
    );
  }
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    safeError(res, 401, 'E-mail ou senha incorretos.');
    return;
  }

  const token = createSession(user.id);
  setSessionCookie(res, token);
  logActivity('auth', user.id, 'login', `Sessão iniciada por ${user.email}`, user.full_name);
  res.json({ token, user: sanitizeUser(user) });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  if (!req.user) {
    safeError(res, 401, 'Sessão não autenticada.');
    return;
  }
  let token = req.sessionToken;
  if (token && token !== 'erp-api-key') {
    if (shouldRenewSessionToken(token)) {
      token = createSessionForProfile(req.user);
    }
    setSessionCookie(res, token);
    res.json({ user: req.user, token });
    return;
  }
  res.json({ user: req.user });
});

app.post('/api/auth/logout', (req: AuthRequest, res) => {
  const header = req.headers.authorization;
  const bearerToken = header && header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME]?.trim() || '';
  if (!bearerToken && cookieToken && !isTrustedCookieMutation(req)) {
    safeError(res, 403, 'Origem da requisição não autorizada.');
    return;
  }
  if (bearerToken && bearerToken !== 'erp-api-key') {
    revokeSession(bearerToken);
  }
  if (cookieToken && cookieToken !== bearerToken) {
    revokeSession(cookieToken);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.post('/api/auth/recover', async (req, res) => {
  const schema = z.object({ email: z.string().trim().email() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe um e-mail válido.');
    return;
  }
  await ensureAuthUsersLoaded();
  const db = loadDb();
  const exists = db.users.some((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase());
  if (exists) {
    const code = crypto.randomInt(100000, 999999).toString();
    db.reset_requests = db.reset_requests.filter(
      (r) => r.email !== parsed.data.email.toLowerCase(),
    );
    db.reset_requests.push({
      email: parsed.data.email.toLowerCase(),
      code,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    });
    persistDb();
    logActivity('auth', null, 'recuperacao_senha', 'Solicitação de recuperação registrada (envio de e-mail requer SMTP/Supabase Auth).', 'Sistema');
  }
  res.json({
    ok: true,
    message:
      'Se o e-mail estiver cadastrado, a solicitação foi registrada. Em produção, configure o envio via Supabase Auth.',
  });
});

app.get('/api/users', requireAuth, async (req: AuthRequest, res) => {
  await ensureAuthUsersLoaded();
  const db = loadDb();
  res.json({ users: db.users.map(sanitizeUser) });
});

app.post('/api/users', requireAuth, async (req: AuthRequest, res) => {
  if (req.user?.role !== 'super_admin' && req.user?.role !== 'admin') {
    safeError(res, 403, 'Apenas administradores podem adicionar membros da equipe.');
    return;
  }
  const schema = z.object({
    full_name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(160),
    role: z.enum(['admin', 'manager', 'sales', 'operator', 'viewer']),
    password: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Dados inválidos para novo usuário.');
    return;
  }
  await ensureAuthUsersLoaded(true);
  const db = loadDb();
  if (db.users.some((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase())) {
    safeError(res, 409, 'Já existe um usuário com este e-mail.');
    return;
  }
  const created = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    company_id: req.user.company_id,
    full_name: parsed.data.full_name,
    email: parsed.data.email.toLowerCase(),
    role: parsed.data.role,
    phone: '',
    is_active: true,
    password_hash: hashPassword(parsed.data.password),
    created_at: new Date().toISOString(),
  };
  db.users.push(created);
  persistDb();
  await persistAuthUsersToSupabase(db.users);
  logActivity('users', created.id, 'criacao', `Usuário adicionado: ${created.email} (${created.role})`, req.user.full_name);
  res.status(201).json({ user: sanitizeUser(created) });
});

// ============================================================================
// DEMONSTRAÇÃO PÚBLICA (/api/public/demos/:slug) — Somente prévia não indexada
// ============================================================================
app.get('/api/public/demos/:slug', (req, res) => {
  const db = loadDb();
  const demo = db.demonstrations.find((d) => d.slug === req.params.slug);
  if (!demo) {
    safeError(res, 404, 'Demonstração não encontrada ou expirada.');
    return;
  }
  res.json({ demo });
});

app.post('/api/public/demos/:slug/feedback', (req, res) => {
  const schema = z.object({
    action: z.enum(['aprovar', 'ajustes']),
    feedback: z.string().trim().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe uma ação válida.');
    return;
  }
  const db = loadDb();
  const demo = db.demonstrations.find((d) => d.slug === req.params.slug);
  if (!demo) {
    safeError(res, 404, 'Demonstração não encontrada.');
    return;
  }
  if (parsed.data.action === 'aprovar') {
    demo.status = 'aprovada';
    demo.approved_at = new Date().toISOString();
    demo.client_feedback = parsed.data.feedback || 'Aprovado pela página demonstrativa.';
  } else {
    demo.status = 'ajustes_solicitados';
    demo.client_feedback = parsed.data.feedback || 'Solicitado ajuste visual ou de informações.';
  }
  demo.updated_at = new Date().toISOString();
  persistDb();
  logActivity('demonstrations', demo.id, parsed.data.action, `Feedback externo recebido para ${demo.lead_name}`, 'Cliente (link demo)');
  res.json({ demo });
});

app.get('/api/public/media-proxy', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const sig = typeof req.query.sig === 'string' ? req.query.sig.trim() : '';
  if (!rawUrl || !rawUrl.startsWith('http')) {
    safeError(res, 400, 'Parâmetro url ausente ou inválido.');
    return;
  }
  const allowedBySig = sig ? verifyMediaProxySignature(rawUrl, sig) : false;
  const allowedByDb = !allowedBySig && isImageUrlReferencedInDb(rawUrl);
  if (!allowedBySig && !allowedByDb) {
    safeError(res, 403, 'Imagem não autorizada para proxy público.');
    return;
  }
  const media = await fetchSafePublicMediaImage(rawUrl);
  if (media.ok === false) {
    safeError(res, media.status, media.error);
    return;
  }
  res.setHeader('Content-Type', media.contentType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(media.buffer);
});

// ============================================================================
// DASHBOARD OVERVIEW
// ============================================================================
app.get('/api/dashboard', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const forceFresh = req.query.fresh === '1';
  await loadLeadsFromSupabase(forceFresh);
  const db = loadDb();
  const activeLeads = db.leads.filter((l) => !l.deleted_at);
  const qualifiedStatuses = new Set<LeadStatus>([
    'qualificado',
    'demo_pendente',
    'demo_criada',
    'aguardando_autorizacao',
    'autorizado_contato',
    'em_atendimento',
    'proposta_enviada',
    'em_negociacao',
    'venda_concluida',
  ]);
  const negotiationStatuses = new Set<LeadStatus>([
    'em_atendimento',
    'proposta_enviada',
    'em_negociacao',
  ]);

  const paidOrders = db.orders.filter((o) => o.status === 'pago');
  const revenue = paidOrders.reduce((acc, o) => acc + o.amount, 0);
  const completedSales = Math.max(
    paidOrders.length,
    activeLeads.filter((l) => l.status === 'venda_concluida').length,
  );
  const totalLeads = activeLeads.length;

  const salesSeries = [
    { label: 'Jul', faturamento: 250, vendas: 1 },
    { label: 'Ago', faturamento: 500, vendas: 2 },
    { label: 'Set', faturamento: 580, vendas: 2 },
    { label: 'Out', faturamento: 840, vendas: 3 },
    { label: 'Nov', faturamento: 750, vendas: 3 },
    { label: 'Dez', faturamento: Math.round(revenue * 100) / 100, vendas: completedSales },
  ];

  const funnel = [
    { stage: 'Novos / Análise', count: activeLeads.filter((l) => l.status === 'novo' || l.status === 'em_analise').length },
    { stage: 'Qualificados', count: activeLeads.filter((l) => qualifiedStatuses.has(l.status)).length },
    { stage: 'Com demonstração', count: db.demonstrations.length },
    { stage: 'Autorizados', count: activeLeads.filter((l) => l.consent_status === 'autorizado').length },
    { stage: 'Em negociação', count: activeLeads.filter((l) => negotiationStatuses.has(l.status)).length },
    { stage: 'Vendas concluídas', count: completedSales },
  ];

  res.json({
    metrics: {
      total_leads: totalLeads,
      qualified_leads: activeLeads.filter((l) => qualifiedStatuses.has(l.status)).length,
      demos_created: db.demonstrations.length,
      authorized_conversations: db.conversations.filter((c) => c.consent_status === 'autorizado').length,
      active_negotiations: activeLeads.filter((l) => negotiationStatuses.has(l.status)).length,
      completed_sales: completedSales,
      revenue_brl: revenue,
      conversion_rate_pct: totalLeads > 0 ? Number(((completedSales / totalLeads) * 100).toFixed(1)) : 0,
    },
    sales_series: salesSeries,
    funnel,
    recent_activities: db.activity_logs.slice(0, 8),
    latest_leads: [...activeLeads].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6),
    integrations: {
      database_mode: isSupabaseMode() ? 'supabase' : 'local_persistente',
      ...getProviderEnvStatus(),
    },
  });
});

// ============================================================================
// CRM — LEADS, CONSENTIMENTOS, SUPRESSÃO, IMPORTAÇÃO
// ============================================================================
const leadInputSchema = z.object({
  company_name: z.string().trim().min(2).max(160),
  contact_name: z.string().trim().max(120).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  whatsapp: z.string().trim().max(40).optional().default(''),
  email: z.string().trim().max(160).optional().default(''),
  address: z.string().trim().max(240).optional().default(''),
  neighborhood: z.string().trim().max(120).optional().default(''),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(2),
  niche: z.string().trim().min(2).max(80),
  category: z.string().trim().max(80).optional().default(''),
  segment: z.enum(['food', 'servicos']).default('food'),
  current_website: z.string().trim().max(240).optional().default(''),
  website_status: z.enum(['confirmado_ativo', 'confirmado_inexistente', 'nao_verificado', 'em_analise']).optional().default('nao_verificado'),
  has_digital_menu: z.boolean().nullable().optional().default(null),
  instagram: z.string().trim().max(120).optional().default(''),
  source_name: z.string().trim().max(120).optional().default('Cadastro manual'),
  source_external_id: z.string().trim().max(160).optional().default(''),
  estimated_value: z.number().min(0).max(100000).optional().default(250),
  notes: z.string().trim().max(2000).optional().default(''),
});

app.get('/api/leads', requireAuth, async (req, res) => {
  await loadLeadsFromSupabase();
  const db = loadDb();
  const normalizeText = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const q = normalizeText(String(req.query.q || ''));
  const state = String(req.query.state || '').trim().toUpperCase();
  const niche = normalizeText(String(req.query.niche || ''));
  const city = normalizeText(String(req.query.city || ''));
  const status = String(req.query.status || '').trim();
  const includeDeleted = req.query.includeDeleted === 'true';

  let rows = db.leads.filter((l) => (includeDeleted ? true : !l.deleted_at));
  if (q) {
    rows = rows.filter(
      (l) =>
        normalizeText(l.company_name).includes(q) ||
        normalizeText(l.contact_name).includes(q) ||
        normalizeText(l.city).includes(q) ||
        normalizeText(l.state).includes(q) ||
        normalizeText(l.niche).includes(q) ||
        normalizeText(l.neighborhood || '').includes(q) ||
        l.whatsapp.includes(q) ||
        l.phone.includes(q),
    );
  }
  if (state) rows = rows.filter((l) => (l.state || '').trim().toUpperCase() === state);
  if (niche) rows = rows.filter((l) => normalizeText(l.niche) === niche);
  if (city) rows = rows.filter((l) => normalizeText(l.city) === city);
  if (status) rows = rows.filter((l) => l.status === status);

  rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const exampleLeadsCount = db.leads.filter((l) => !l.deleted_at && isExampleOrFictitiousLead(l)).length;
  res.json({
    leads: rows,
    example_leads_count: exampleLeadsCount,
    suppression_list: db.suppression_list,
    consents: db.consents,
  });
});

app.post('/api/leads/cleanup-examples', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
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
        event: 'Removido na limpeza de leads de exemplo fictícios',
        actor: req.user?.full_name || 'Administrador',
      });
      removed.push(lead);
    }
  }

  if (removed.length > 0) {
    persistDb();
    const sbSave = await upsertLeadsBatchToSupabase(removed);
    if (!sbSave.ok && isSupabaseMode()) {
      safeError(res, 502, `Falha ao remover leads de exemplo no Supabase: ${sbSave.error}`);
      return;
    }
    logActivity(
      'leads',
      null,
      'limpeza_exemplos',
      `${removed.length} lead(s) de exemplo fictício removido(s) da base.`,
      req.user?.full_name || 'Administrador',
    );
  }

  res.json({
    removed_count: removed.length,
    removed_names: removed.map((l) => l.company_name),
  });
});

app.post('/api/leads/delete-all', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    confirm_text: z.string().trim(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || parsed.data.confirm_text.toUpperCase() !== 'APAGAR') {
    safeError(res, 400, 'Confirmação inválida. Digite APAGAR para remover todos os leads.');
    return;
  }

  await loadLeadsFromSupabase(true);
  const db = loadDb();
  const previousCount = db.leads.filter((l) => !l.deleted_at).length;
  const totalStored = db.leads.length;

  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const sbDel = await deleteAllLeadsFromSupabase(companyId);
  if (!sbDel.ok && isSupabaseMode()) {
    safeError(res, 502, `Falha ao apagar leads no Supabase: ${sbDel.error}`);
    return;
  }

  db.leads = [];
  db.consents = [];
  persistDb();

  logActivity(
    'leads',
    null,
    'exclusao_total_leads',
    `Exclusão total executada: ${previousCount} lead(s) ativo(s) (${totalStored} registro(s) no total) removido(s) permanentemente.`,
    req.user?.full_name || 'Administrador',
  );

  res.json({
    deleted_count: previousCount,
    total_removed: totalStored,
  });
});

app.get('/api/leads/duplicates', requireAuth, async (_req: AuthRequest, res) => {
  await loadLeadsFromSupabase();
  const db = loadDb();
  const report = groupDuplicateLeadsByPhone(db.leads);
  res.json(report);
});

app.post('/api/leads/duplicates/delete', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    lead_ids: z.array(z.string().trim().min(1)).min(1).max(1000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Selecione ao menos um contato duplicado para apagar.');
    return;
  }

  await loadLeadsFromSupabase(true);
  const db = loadDb();
  const targetIds = new Set(parsed.data.lead_ids);
  const now = new Date().toISOString();
  const removed: typeof db.leads = [];

  for (const lead of db.leads) {
    if (lead.deleted_at) continue;
    if (!targetIds.has(lead.id)) continue;
    lead.deleted_at = now;
    lead.updated_at = now;
    lead.history.unshift({
      at: now,
      event: 'Removido na limpeza de contatos com telefone duplicado',
      actor: req.user?.full_name || 'Usuário',
    });
    removed.push(lead);
  }

  if (removed.length > 0) {
    persistDb();
    const sbSave = await upsertLeadsBatchToSupabase(removed);
    if (!sbSave.ok && isSupabaseMode()) {
      safeError(res, 502, `Falha ao remover leads duplicados no Supabase: ${sbSave.error}`);
      return;
    }
    logActivity(
      'leads',
      null,
      'limpeza_duplicados',
      `${removed.length} contato(s) duplicado(s) removido(s) pelo mesmo telefone.`,
      req.user?.full_name || 'Usuário',
    );
  }

  const remainingReport = groupDuplicateLeadsByPhone(db.leads);
  res.json({
    deleted_count: removed.length,
    deleted_ids: removed.map((l) => l.id),
    duplicates: remainingReport,
  });
});

app.post('/api/leads', requireAuth, async (req: AuthRequest, res) => {
  const parsed = leadInputSchema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Verifique os campos obrigatórios do lead (nome da empresa, cidade, UF e nicho).');
    return;
  }
  await loadLeadsFromSupabase();
  const db = loadDb();
  const rawData = parsed.data;
  const data = {
    ...rawData,
    phone: normalizeBrazilianPhone(rawData.phone || '') || rawData.phone.trim(),
    whatsapp: normalizeBrazilianPhone(rawData.whatsapp || '') || rawData.whatsapp.trim(),
    email: (rawData.email || '').trim().toLowerCase(),
  };
  const conflict = findDuplicateLeadConflict(data, db.leads);
  if (conflict) {
    safeError(res, 409, formatDuplicateConflictMessage(conflict));
    return;
  }

  const scored = computeOpportunityScore(data);
  const now = new Date().toISOString();
  const lead = {
    id: `lead-${crypto.randomUUID().slice(0, 8)}`,
    company_id: req.user?.company_id || DEFAULT_COMPANY_ID,
    ...data,
    state: data.state.toUpperCase(),
    status: (isSuppressed(data.whatsapp || data.email) ? 'nao_contatar' : 'novo') as LeadStatus,
    opportunity_score: scored.score,
    score_explanation: scored.explanation,
    consent_status: 'pendente' as const,
    consent_origin: 'Aguardando autorização',
    consent_date: null,
    history: [{ at: now, event: 'Lead cadastrado no CRM', actor: req.user?.full_name || 'Usuário' }],
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  db.leads.unshift(lead);
  persistDb();
  const sbSave = await upsertLeadToSupabase(lead);
  if (!sbSave.ok && isSupabaseMode()) {
    safeError(res, 502, `Falha ao salvar lead no Supabase: ${sbSave.error}`);
    return;
  }
  logActivity('leads', lead.id, 'criacao', `Lead cadastrado: ${lead.company_name} (${lead.city}/${lead.state})`, req.user?.full_name || 'Usuário');
  res.status(201).json({ lead });
});

app.patch('/api/leads/:id', requireAuth, async (req: AuthRequest, res) => {
  await loadLeadsFromSupabase();
  const db = loadDb();
  const found = findLeadById(db.leads, req.params.id);
  const lead = found && !found.deleted_at ? found : undefined;
  if (!lead) {
    safeError(res, 404, 'Lead não encontrado.');
    return;
  }
  const patchSchema = leadInputSchema.partial().extend({
    status: z
      .enum([
        'novo',
        'em_analise',
        'qualificado',
        'demo_pendente',
        'demo_criada',
        'aguardando_autorizacao',
        'autorizado_contato',
        'em_atendimento',
        'proposta_enviada',
        'em_negociacao',
        'venda_concluida',
        'perdido',
        'nao_contatar',
      ])
      .optional(),
    note_to_add: z.string().trim().max(1000).optional(),
  });
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Dados inválidos para atualização do lead.');
    return;
  }

  const prevStatus = lead.status;
  const { note_to_add, ...rawUpdates } = parsed.data;
  const updates = { ...rawUpdates };
  if (updates.phone !== undefined) {
    updates.phone = normalizeBrazilianPhone(updates.phone || '') || updates.phone.trim();
  }
  if (updates.whatsapp !== undefined) {
    updates.whatsapp = normalizeBrazilianPhone(updates.whatsapp || '') || updates.whatsapp.trim();
  }
  if (updates.email !== undefined) {
    updates.email = (updates.email || '').trim().toLowerCase();
  }

  const checkingIdentity =
    (updates.company_name !== undefined && updates.company_name !== lead.company_name) ||
    (updates.phone !== undefined && updates.phone !== lead.phone) ||
    (updates.whatsapp !== undefined && updates.whatsapp !== lead.whatsapp) ||
    (updates.email !== undefined && updates.email !== (lead.email || '').trim().toLowerCase());

  if (checkingIdentity) {
    const conflict = findDuplicateLeadConflict(
      {
        company_name: updates.company_name ?? lead.company_name,
        phone: updates.phone ?? lead.phone,
        whatsapp: updates.whatsapp ?? lead.whatsapp,
        email: updates.email ?? lead.email,
      },
      db.leads,
      lead.id,
    );
    if (conflict) {
      safeError(res, 409, formatDuplicateConflictMessage(conflict, 'Atualização bloqueada por duplicidade'));
      return;
    }
  }

  Object.assign(lead, updates);
  if (updates.state) lead.state = updates.state.toUpperCase();
  const scored = computeOpportunityScore(lead);
  lead.opportunity_score = scored.score;
  lead.score_explanation = scored.explanation;
  lead.updated_at = new Date().toISOString();

  if (updates.status && updates.status !== prevStatus) {
    lead.history.unshift({
      at: lead.updated_at,
      event: `Status alterado de "${prevStatus}" para "${updates.status}"`,
      actor: req.user?.full_name || 'Usuário',
    });
    logActivity('leads', lead.id, 'movimentacao', `${lead.company_name}: ${prevStatus} → ${updates.status}`, req.user?.full_name || 'Usuário');
  }
  if (note_to_add) {
    lead.notes = lead.notes ? `${lead.notes}\n[${new Date().toLocaleDateString('pt-BR')}] ${note_to_add}` : note_to_add;
    lead.history.unshift({
      at: lead.updated_at,
      event: `Anotação adicionada`,
      actor: req.user?.full_name || 'Usuário',
    });
  }
  persistDb();
  const sbSave = await upsertLeadToSupabase(lead);
  if (!sbSave.ok && isSupabaseMode()) {
    safeError(res, 502, `Falha ao atualizar lead no Supabase: ${sbSave.error}`);
    return;
  }
  res.json({ lead });
});

app.delete('/api/leads/:id', requireAuth, async (req: AuthRequest, res) => {
  await loadLeadsFromSupabase();
  const db = loadDb();
  const found = findLeadById(db.leads, req.params.id);
  const lead = found && !found.deleted_at ? found : undefined;
  if (!lead) {
    safeError(res, 404, 'Lead não encontrado.');
    return;
  }
  lead.deleted_at = new Date().toISOString();
  lead.updated_at = lead.deleted_at;
  lead.history.unshift({
    at: lead.deleted_at,
    event: 'Exclusão lógica realizada',
    actor: req.user?.full_name || 'Usuário',
  });
  persistDb();
  const sbSave = await upsertLeadToSupabase(lead);
  if (!sbSave.ok && isSupabaseMode()) {
    safeError(res, 502, `Falha ao excluir lead no Supabase: ${sbSave.error}`);
    return;
  }
  logActivity('leads', lead.id, 'exclusao_logica', `Lead arquivado: ${lead.company_name}`, req.user?.full_name || 'Usuário');
  res.json({ ok: true });
});

app.post('/api/leads/:id/consent', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    channel: z.enum(['whatsapp', 'email', 'telefone']),
    status: z.enum(['autorizado', 'revogado']),
    origin: z.string().trim().min(3).max(200),
    evidence_note: z.string().trim().max(500).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe canal, status e origem da autorização.');
    return;
  }
  await loadLeadsFromSupabase();
  const db = loadDb();
  const found = findLeadById(db.leads, req.params.id);
  const lead = found && !found.deleted_at ? found : undefined;
  if (!lead) {
    safeError(res, 404, 'Lead não encontrado.');
    return;
  }
  const now = new Date().toISOString();
  const consent = {
    id: `cons-${crypto.randomUUID().slice(0, 8)}`,
    lead_id: lead.id,
    channel: parsed.data.channel,
    status: parsed.data.status,
    origin: parsed.data.origin,
    evidence_note: parsed.data.evidence_note,
    recorded_at: now,
    recorded_by: req.user?.full_name || 'Usuário',
  };
  db.consents.unshift(consent);
  lead.consent_status = parsed.data.status;
  lead.consent_origin = parsed.data.origin;
  lead.consent_date = now;
  lead.updated_at = now;
  if (parsed.data.status === 'autorizado' && lead.status === 'aguardando_autorizacao') {
    lead.status = 'autorizado_contato';
  }
  if (parsed.data.status === 'revogado') {
    lead.status = 'nao_contatar';
    const idf = lead.whatsapp || lead.email;
    if (idf && !isSuppressed(idf)) {
      db.suppression_list.unshift({
        id: `sup-${crypto.randomUUID().slice(0, 8)}`,
        identifier: idf,
        channel: parsed.data.channel,
        reason: `Revogação de consentimento: ${parsed.data.origin}`,
        created_at: now,
      });
    }
  }
  lead.history.unshift({
    at: now,
    event: `Consentimento (${parsed.data.channel}): ${parsed.data.status} — ${parsed.data.origin}`,
    actor: req.user?.full_name || 'Usuário',
  });
  // Sincroniza conversa existente
  db.conversations
    .filter((c) => c.lead_id === lead.id)
    .forEach((c) => {
      c.consent_status = parsed.data.status;
      if (parsed.data.status === 'revogado') c.status = 'opt_out';
      else if (c.status === 'aguardando_autorizacao') c.status = 'ia_ativa';
    });
  persistDb();
  const sbSave = await upsertLeadToSupabase(lead, consent);
  if (!sbSave.ok && isSupabaseMode()) {
    safeError(res, 502, `Falha ao salvar consentimento no Supabase: ${sbSave.error}`);
    return;
  }
  logActivity('consent', lead.id, parsed.data.status, `Consentimento ${parsed.data.status} para ${lead.company_name}`, req.user?.full_name || 'Usuário');
  res.json({ lead, consent });
});

app.post('/api/leads/:id/enrich-brand', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    website_url: z.string().trim().max(260).optional(),
    instagram_url: z.string().trim().max(260).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros inválidos para pesquisa digital.');
    return;
  }

  await loadLeadsFromSupabase();
  const db = loadDb();
  const found = findLeadById(db.leads, String(req.params.id));
  const lead = found && !found.deleted_at ? found : undefined;
  if (!lead) {
    safeError(res, 404, 'Lead não encontrado.');
    return;
  }

  const brand = await discoverBusinessDigitalPresence({
    companyName: lead.company_name,
    city: lead.city,
    state: lead.state,
    niche: lead.niche,
    segment: lead.segment,
    websiteUrl: parsed.data.website_url || lead.current_website,
    instagramUrl: parsed.data.instagram_url || lead.instagram,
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
    event: `Pesquisa digital anônima concluída (${brand.product_photos.length} foto(s), Instagram ${brand.has_instagram ? `@${brand.instagram_handle}` : 'não detectado'})`,
    actor: req.user?.full_name || 'Usuário',
  });
  persistDb();
  await upsertLeadToSupabase(lead);
  logActivity('leads', lead.id, 'pesquisa_digital', `Site e Instagram pesquisados anonimamente para ${lead.company_name}`, req.user?.full_name || 'Usuário');
  res.json({ lead, brand_profile: brand });
});

app.post('/api/prospecting/inspect-brand', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    company_name: z.string().trim().min(2).max(160),
    city: z.string().trim().max(100).optional().default(''),
    state: z.string().trim().max(2).optional().default(''),
    niche: z.string().trim().min(2).max(80),
    segment: z.enum(['food', 'servicos']).optional().default('servicos'),
    website_url: z.string().trim().max(260).optional(),
    instagram_url: z.string().trim().max(260).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros inválidos para inspeção digital.');
    return;
  }
  const brand = await discoverBusinessDigitalPresence({
    companyName: parsed.data.company_name,
    city: parsed.data.city,
    state: parsed.data.state,
    niche: parsed.data.niche,
    segment: parsed.data.segment,
    websiteUrl: parsed.data.website_url,
    instagramUrl: parsed.data.instagram_url,
  });
  res.json({
    brand_profile: {
      ...brand,
      product_photos: brand.product_photos.map((p) => ({
        ...p,
        proxy_url: p.url.startsWith('http') ? signMediaProxyUrl(p.url) : p.url,
      })),
    },
  });
});

app.post('/api/suppression', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    identifier: z.string().trim().min(4).max(160),
    channel: z.enum(['whatsapp', 'email', 'telefone', 'todos']),
    reason: z.string().trim().min(3).max(300),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe identificador, canal e motivo.');
    return;
  }
  const db = loadDb();
  const entry = {
    id: `sup-${crypto.randomUUID().slice(0, 8)}`,
    ...parsed.data,
    created_at: new Date().toISOString(),
  };
  db.suppression_list.unshift(entry);
  persistDb();
  logActivity('suppression', entry.id, 'bloqueio', `Contato adicionado à lista de supressão: ${entry.identifier}`, req.user?.full_name || 'Usuário');
  res.status(201).json({ entry });
});

app.delete('/api/suppression/:id', requireAuth, (req, res) => {
  const db = loadDb();
  db.suppression_list = db.suppression_list.filter((s) => s.id !== req.params.id);
  persistDb();
  res.json({ ok: true });
});

// ============================================================================
// PROSPECÇÃO DE CLIENTES (GLM Z.AI Web Search + extração estruturada)
// ============================================================================
app.get('/api/prospecting/history', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const searchLogs = db.prospect_searches.filter((s) =>
    /Keenable|Parallel|Z\.AI|Combinado|Tavily/i.test(s.provider_used || ''),
  );
  const today = new Date().toISOString().slice(0, 10);
  const month = new Date().toISOString().slice(0, 7);

  const byCityMap = new Map<string, { city: string; searches: number; results: number; imported: number }>();
  const byNicheMap = new Map<string, { niche: string; searches: number; results: number; imported: number }>();
  let totalCreditsReported: number | null = null;

  for (const s of searchLogs) {
    if (typeof s.credits_reported === 'number') {
      totalCreditsReported = (totalCreditsReported ?? 0) + s.credits_reported;
    }
    const cityKey = `${s.city}/${s.state}`;
    const cEntry = byCityMap.get(cityKey) || { city: cityKey, searches: 0, results: 0, imported: 0 };
    cEntry.searches += 1;
    cEntry.results += s.results_count || 0;
    cEntry.imported += s.imported_count || 0;
    byCityMap.set(cityKey, cEntry);

    const nEntry = byNicheMap.get(s.niche) || { niche: s.niche, searches: 0, results: 0, imported: 0 };
    nEntry.searches += 1;
    nEntry.results += s.results_count || 0;
    nEntry.imported += s.imported_count || 0;
    byNicheMap.set(s.niche, nEntry);
  }

  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const tavilyDashboard = TavilyKeyManager.getDashboard(companyId);
  const zaiStatus = getZaiPublicStatus();
  const enginesStatus = getProspectingEnginesPublicStatus();

  res.json({
    searches: db.prospect_searches,
    jobs: (db.tavily_jobs || []).slice(0, 10),
    active_engine: 'keenable',
    engines_status: enginesStatus,
    zai_configured: zaiStatus.configured,
    zai_status: zaiStatus,
    tavily_configured: TavilyKeyManager.hasAnyConfiguredKey(companyId),
    tavily_summary: tavilyDashboard.summary,
    settings: db.tavily_settings || {
      max_searches_per_day: 30,
      max_searches_per_month: 400,
      cache_ttl_minutes: 15,
      max_concurrent_jobs: 2,
      stop_on_limit_error: true,
    },
    analytics: {
      total_searches: searchLogs.length,
      searches_today: searchLogs.filter((s) => s.created_at.slice(0, 10) === today).length,
      searches_month: searchLogs.filter((s) => s.created_at.slice(0, 7) === month).length,
      total_results_found: searchLogs.reduce((acc, s) => acc + (s.results_count || 0), 0),
      total_leads_imported: searchLogs.reduce((acc, s) => acc + (s.imported_count || 0), 0),
      total_errors: searchLogs.filter((s) => s.status === 'erro' || s.status === 'limite_atingido').length,
      credits_reported_total: totalCreditsReported,
      by_city: Array.from(byCityMap.values()).sort((a, b) => b.searches - a.searches),
      by_niche: Array.from(byNicheMap.values()).sort((a, b) => b.searches - a.searches),
    },
  });
});

app.put('/api/prospecting/engines/config', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    keenable_base_url: z.string().trim().max(240).optional(),
    keenable_api_key: z.string().trim().max(260).optional(),
    parallel_mcp_url: z.string().trim().max(240).optional(),
    parallel_api_key: z.string().trim().max(260).optional(),
    nvidia_base_url: z.string().trim().max(240).optional(),
    nvidia_model: z.string().trim().max(120).optional(),
    nvidia_api_key: z.string().trim().max(260).optional(),
    halx_base_url: z.string().trim().max(240).optional(),
    halx_api_key: z.string().trim().max(260).optional(),
    aisense_mcp_url: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros inválidos para configuração dos motores.');
    return;
  }
  const d = parsed.data;
  const urlChecks: Array<[string, string | undefined]> = [
    ['KEENABLE_BASE_URL', d.keenable_base_url],
    ['PARALLEL_MCP_URL', d.parallel_mcp_url],
    ['NVIDIA_BASE_URL', d.nvidia_base_url],
    ['HALX_BASE_URL', d.halx_base_url],
    ['AISENSE_MCP_URL', d.aisense_mcp_url],
  ];
  for (const [label, val] of urlChecks) {
    if (val && !isValidHttpsEndpoint(val)) {
      safeError(res, 400, `A URL informada para ${label} deve usar HTTPS e apontar para um host público válido.`);
      return;
    }
  }

  const updates: Record<string, string> = {};
  if (d.keenable_base_url) updates.KEENABLE_BASE_URL = d.keenable_base_url.replace(/\/+$/, '');
  if (d.keenable_api_key) updates.KEENABLE_API_KEY = d.keenable_api_key;
  if (d.parallel_mcp_url) updates.PARALLEL_MCP_URL = d.parallel_mcp_url.replace(/\/+$/, '');
  if (d.parallel_api_key) updates.PARALLEL_API_KEY = d.parallel_api_key;
  if (d.nvidia_base_url) updates.NVIDIA_BASE_URL = d.nvidia_base_url.replace(/\/+$/, '');
  if (d.nvidia_model) updates.NVIDIA_MODEL = d.nvidia_model;
  if (d.nvidia_api_key) updates.NVIDIA_API_KEY = d.nvidia_api_key;
  if (d.halx_base_url) updates.HALX_BASE_URL = d.halx_base_url.replace(/\/+$/, '');
  if (d.halx_api_key) updates.HALX_API_KEY = d.halx_api_key;
  if (d.aisense_mcp_url) updates.AISENSE_MCP_URL = d.aisense_mcp_url.replace(/\/+$/, '');

  if (Object.keys(updates).length > 0) {
    const saved = await saveRuntimeConfigValues(updates, req.user?.full_name || 'Administrador');
    if (!saved.ok) {
      safeError(res, 500, saved.error);
      return;
    }
    logActivity(
      'prospecting',
      null,
      'motores_config',
      `Configuração de motores atualizada: ${Object.keys(updates).join(', ')}`,
      req.user?.full_name || 'Administrador',
    );
  }

  res.json({ ok: true, engines_status: getProspectingEnginesPublicStatus() });
});

app.post('/api/prospecting/engines/test', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const parsed = z.object({ engine: z.enum(['keenable', 'parallel', 'openstreetmap', 'nvidia', 'halx']) }).safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Selecione um motor válido para testar.');
    return;
  }
  const result = await testProspectingEngine(parsed.data.engine);
  res.json(result);
});

app.put('/api/prospecting/zai/config', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    api_key: z.string().trim().max(260).optional(),
    base_url: z.string().trim().max(240).optional(),
    model: z.string().trim().max(80).optional(),
    search_engine: z.enum(['search-prime', 'search-pro', 'search-std']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros inválidos para configuração do GLM Z.AI.');
    return;
  }

  const values: Record<string, string> = {};
  if (parsed.data.api_key && parsed.data.api_key.length > 0) {
    if (parsed.data.api_key.length < 10) {
      safeError(res, 400, 'A chave ZAI_API_KEY deve ter ao menos 10 caracteres.');
      return;
    }
    values.ZAI_API_KEY = parsed.data.api_key;
  }
  if (parsed.data.base_url && parsed.data.base_url.length > 0) {
    if (!isValidZaiBaseUrl(parsed.data.base_url)) {
      safeError(res, 400, 'Informe uma URL base HTTPS pública válida para a API Z.AI.');
      return;
    }
    values.ZAI_BASE_URL = parsed.data.base_url.replace(/\/+$/, '');
  }
  if (parsed.data.model && parsed.data.model.length > 0) {
    values.ZAI_MODEL = parsed.data.model;
  }
  if (parsed.data.search_engine) {
    values.ZAI_SEARCH_ENGINE = parsed.data.search_engine;
  }

  if (Object.keys(values).length === 0) {
    safeError(res, 400, 'Informe ao menos um campo para salvar.');
    return;
  }

  try {
    const saved = await saveRuntimeConfigValues(values, req.user?.full_name || 'Admin');
    if (!saved.ok) {
      safeError(res, 400, saved.error);
      return;
    }
    logActivity('prospecting', 'zai_config', 'config_zai', 'Configurações do motor GLM Z.AI atualizadas.', req.user?.full_name || 'Admin');
    res.json({
      zai_status: getZaiPublicStatus(),
      updated_keys: saved.updatedKeys,
      warning: saved.warning || null,
    });
  } catch (err) {
    safeError(res, 400, err instanceof Error ? err.message : 'Erro ao salvar configuração Z.AI.');
  }
});

app.post('/api/prospecting/zai/test', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded();
  const result = await testZaiConnection();
  res.status(result.ok ? 200 : 400).json(result);
});

app.patch('/api/prospecting/settings', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    max_searches_per_day: z.number().int().min(1).max(500).optional(),
    max_searches_per_month: z.number().int().min(1).max(10000).optional(),
    cache_ttl_minutes: z.number().int().min(0).max(1440).optional(),
    max_concurrent_jobs: z.number().int().min(1).max(5).optional(),
    stop_on_limit_error: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros de limite inválidos.');
    return;
  }
  const db = loadDb();
  db.tavily_settings = {
    max_searches_per_day: 30,
    max_searches_per_month: 400,
    cache_ttl_minutes: 15,
    max_concurrent_jobs: 2,
    stop_on_limit_error: true,
    ...db.tavily_settings,
    ...parsed.data,
  };
  persistDb();
  logActivity('prospecting', 'settings', 'limites_tavily', 'Limites da Tavily atualizados.', req.user?.full_name || 'Usuário');
  res.json({ settings: db.tavily_settings });
});

// ============================================================================
// GERENCIADOR DE MÚLTIPLAS API KEYS TAVILY (admin-only, mascaramento estrito)
// ============================================================================
app.get('/api/tavily/keys', requireAuth, requireAdmin, (req: AuthRequest, res) => {
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  res.json(TavilyKeyManager.getDashboard(companyId));
});

app.post('/api/tavily/keys', requireAuth, requireAdmin, (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(100),
    api_key: z.string().trim().min(10).max(260),
    account_reference: z.string().trim().max(160).optional().default(''),
    priority: z.number().int().min(1).max(999).optional(),
    monthly_limit: z.number().int().min(1).max(10_000_000).nullable().optional(),
    known_credits_available: z.number().int().min(0).max(10_000_000).nullable().optional(),
    notes: z.string().trim().max(500).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe nome identificador e uma API Key Tavily válida (mínimo 10 caracteres).');
    return;
  }
  try {
    const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
    const created = TavilyKeyManager.addKey(companyId, parsed.data, req.user?.full_name || 'Admin');
    res.status(201).json({ key: created });
  } catch (err: unknown) {
    safeError(res, 400, err instanceof Error ? err.message : 'Erro ao cadastrar API Key Tavily.');
  }
});

app.patch('/api/tavily/keys/:id', requireAuth, requireAdmin, (req: AuthRequest, res) => {
  if (req.params.id === 'env-tavily-default') {
    safeError(res, 400, 'A chave de ambiente é gerenciada via Settings > Secrets ou Secret Manager.');
    return;
  }
  const schema = z.object({
    name: z.string().trim().min(2).max(100).optional(),
    api_key: z.string().trim().min(10).max(260).optional(),
    account_reference: z.string().trim().max(160).optional(),
    priority: z.number().int().min(1).max(999).optional(),
    is_active: z.boolean().optional(),
    monthly_limit: z.number().int().min(1).max(10_000_000).nullable().optional(),
    known_credits_available: z.number().int().min(0).max(10_000_000).nullable().optional(),
    notes: z.string().trim().max(500).optional(),
    reset_status: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros inválidos para atualização da API Key Tavily.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const updated = TavilyKeyManager.updateKey(companyId, String(req.params.id), parsed.data, req.user?.full_name || 'Admin');
  if (!updated) {
    safeError(res, 404, 'API Key Tavily não encontrada.');
    return;
  }
  res.json({ key: updated });
});

app.post('/api/tavily/keys/:id/test', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const result = await TavilyKeyManager.testKeyConnection(companyId, String(req.params.id), req.user?.full_name || 'Admin');
  res.status(result.ok ? 200 : 400).json(result);
});

app.delete('/api/tavily/keys/:id', requireAuth, requireAdmin, (req: AuthRequest, res) => {
  if (req.params.id === 'env-tavily-default') {
    safeError(res, 400, 'Remova TAVILY_API_KEY diretamente nas variáveis de ambiente do servidor.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const ok = TavilyKeyManager.removeKey(companyId, String(req.params.id), req.user?.full_name || 'Admin');
  if (!ok) {
    safeError(res, 404, 'API Key Tavily não encontrada.');
    return;
  }
  res.json({ removed: true });
});

app.post('/api/prospecting/jobs', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    state: z.string().trim().min(2).max(2),
    city: z.string().trim().max(100).optional().default(''),
    niche: z.string().trim().min(2).max(80),
    subcategory: z.string().trim().max(80).optional().default(''),
    keywords: z.string().trim().max(200).optional().default(''),
    segment: z.enum(['food', 'servicos']),
    max_results: z
      .number()
      .int()
      .refine((v) => v === 0 || v >= 30, 'Informe no mínimo 30 empresas ou 0 para ilimitado.')
      .default(30),
    search_depth: z.enum(['basic', 'advanced']).default('advanced'),
    require_phone: z.boolean().optional().default(false),
    require_website: z.boolean().optional().default(false),
    require_instagram: z.boolean().optional().default(false),
    enrich_digital_presence: z.boolean().optional().default(false),
    engine: z.enum(['keenable', 'parallel', 'openstreetmap', 'hybrid', 'zai']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Preencha estado, nicho e parâmetros válidos.');
    return;
  }

  let resolvedCity = parsed.data.city.trim();
  const stateUf = parsed.data.state.trim().toUpperCase();
  if (!resolvedCity) {
    const stateCities = getCitiesForState(stateUf);
    if (stateCities.length === 0) {
      safeError(
        res,
        400,
        `Informe a cidade para ${stateUf} ou selecione um estado com lista cadastrada (${REGISTERED_CITY_STATES.join(', ')}) para sorteio automático.`,
      );
      return;
    }
    const dbSnap = loadDb();
    const lastCity = (dbSnap.prospect_searches.find((s) => s.state.toUpperCase() === stateUf)?.city || '').toLowerCase();
    const pool = stateCities.length > 1 ? stateCities.filter((c) => c.toLowerCase() !== lastCity) : stateCities;
    resolvedCity = pool[Math.floor(Math.random() * pool.length)] || stateCities[0];
  } else if (resolvedCity.length < 2) {
    safeError(res, 400, 'Informe um nome de cidade válido ou deixe em Aleatória.');
    return;
  }

  const jobParams = { ...parsed.data, state: stateUf, city: resolvedCity };
  const actorName = req.user?.full_name || 'Usuário';
  // Em ambiente serverless (Vercel), aguarda a conclusão antes de responder
  // para evitar que a função seja congelada antes do término da busca.
  const job = process.env.VERCEL
    ? await runZaiJob(jobParams, actorName)
    : enqueueZaiJob(jobParams, actorName);
  const statusCode =
    job.status === 'erro' || job.status === 'limite_atingido'
      ? 400
      : job.status === 'concluido'
        ? 200
        : 202;
  if (statusCode >= 400) {
    res.status(statusCode).json({
      error: job.error_message || job.progress_message || 'Falha ao executar a prospecção.',
      job,
    });
    return;
  }
  res.status(statusCode).json({ job });
});

app.get('/api/prospecting/jobs/:id', requireAuth, (req, res) => {
  const db = loadDb();
  const job = (db.tavily_jobs || []).find((j) => j.id === req.params.id);
  if (!job) {
    safeError(res, 404, 'Pesquisa não encontrada.');
    return;
  }
  res.json({ job });
});

app.post('/api/prospecting/import', requireAuth, async (req: AuthRequest, res) => {
  const candidateSchema = z.object({
    source_external_id: z.string().min(1),
    company_name: z.string().trim().min(2).max(160),
    phone: z.string().optional().default(''),
    whatsapp: z.string().optional().default(''),
    email: z.string().optional().default(''),
    cnpj: z.string().optional().default(''),
    address: z.string().optional().default(''),
    neighborhood: z.string().optional().default(''),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(2),
    cep: z.string().optional().default(''),
    current_website: z.string().optional().default(''),
    website_status: z.enum(['confirmado_ativo', 'confirmado_inexistente', 'nao_verificado', 'em_analise']).default('nao_verificado'),
    instagram: z.string().optional().default(''),
    facebook: z.string().optional().default(''),
    niche: z.string().trim().min(2).max(80),
    subcategory: z.string().optional().default(''),
    segment: z.enum(['food', 'servicos']),
    activity_description: z.string().optional().default(''),
    source_url: z.string().optional().default(''),
    collected_at: z.string().optional().default(''),
    field_sources: z.record(z.string(), z.string()).optional().default({}),
    data_quality: z.enum(['excelente', 'bom', 'regular', 'incompleto']).optional().default('regular'),
  });

  const schema = z.object({
    job_id: z.string().optional(),
    candidates: z.array(candidateSchema).min(1).max(2000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Selecione ao menos uma empresa válida para importação.');
    return;
  }

  await loadLeadsFromSupabase();
  const db = loadDb();
  let imported = 0;
  let skipped = 0;
  let rejectedUnverified = 0;
  const skippedByReason = { phone: 0, email: 0, name: 0, source_id: 0 };
  const skippedDetails: Array<{ company_name: string; reasons: string[]; existing_company: string }> = [];
  const importedIds: string[] = [];
  const createdLeads: typeof db.leads = [];
  const now = new Date().toISOString();

  for (const item of parsed.data.candidates) {
    // Barreira anti-fictícios: bloqueia exemplos ou candidatos sem URL pública verificada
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

    // Remove cidade/UF anexados ao nome comercial antes de deduplicar e gravar no CRM
    const cleanedCompanyName = cleanCompanyNameForCity(item.company_name, item.city, item.state);
    if (cleanedCompanyName.length >= 2) {
      item.company_name = cleanedCompanyName;
    }

    const normPhone = normalizeBrazilianPhone(item.phone);
    const normWa = normalizeBrazilianPhone(item.whatsapp);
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
      if (skippedDetails.length < 30) {
        skippedDetails.push({
          company_name: item.company_name,
          reasons: conflict.reasons,
          existing_company: conflict.lead.company_name || '',
        });
      }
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
            : 'Tavily Search API';

    const lead = {
      id: `lead-${crypto.randomUUID().slice(0, 8)}`,
      company_id: req.user?.company_id || DEFAULT_COMPANY_ID,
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
      brand_profile: (() => {
        if (!parsed.data.job_id) return null;
        const srcJob = (db.tavily_jobs || []).find((j) => j.id === parsed.data.job_id);
        const matchedCand = srcJob?.candidates.find((c) => c.source_external_id === item.source_external_id);
        return matchedCand?.brand_profile ?? null;
      })(),
      data_quality: item.data_quality,
      validation_status: 'pendente' as const,
      status: (isSuppressed(normWa || normPhone) ? 'nao_contatar' : 'novo') as LeadStatus,
      opportunity_score: scored.score,
      score_explanation: scored.explanation,
      estimated_value: 250,
      notes: [
        item.cnpj ? `CNPJ: ${item.cnpj}` : '',
        item.activity_description ? `Atividade identificada: ${item.activity_description}` : '',
        `Fonte: ${item.source_url}`,
      ].filter(Boolean).join('\n'),
      consent_status: 'pendente' as const,
      consent_origin: 'Aguardando autorização (telefone público não autoriza disparo)',
      consent_date: null,
      history: [
        {
          at: now,
          event: `Importado após revisão da pesquisa ${sourceLabel} (fonte verificada · qualidade: ${item.data_quality})`,
          actor: req.user?.full_name || 'Usuário',
        },
      ],
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };

    db.leads.unshift(lead);
    createdLeads.push(lead);
    imported += 1;
    importedIds.push(item.source_external_id);
  }

  if (parsed.data.job_id) {
    const job = (db.tavily_jobs || []).find((j) => j.id === parsed.data.job_id);
    if (job) job.imported_count += imported;
    const log = db.prospect_searches.find((s) => s.id === parsed.data.job_id);
    if (log) log.imported_count = (log.imported_count || 0) + imported;
  }

  persistDb();
  if (createdLeads.length > 0) {
    const sbSave = await upsertLeadsBatchToSupabase(createdLeads);
    if (!sbSave.ok) {
      safeError(res, 502, `Falha ao persistir leads importados no Supabase: ${sbSave.error || 'erro desconhecido'}`);
      return;
    }
  }
  logActivity(
    'leads',
    parsed.data.job_id || null,
    'importacao_prospeccao',
    `Importação de prospecção real para o CRM: ${imported} adicionados, ${skipped} duplicados, ${rejectedUnverified} bloqueados sem fonte verificada.`,
    req.user?.full_name || 'Usuário',
  );
  res.json({
    imported,
    skipped,
    skipped_by_reason: skippedByReason,
    skipped_details: skippedDetails,
    rejected_unverified: rejectedUnverified,
    imported_external_ids: importedIds,
  });
});

// ============================================================================
// TEMPLATES
// ============================================================================
app.get('/api/templates', requireAuth, (_req, res) => {
  res.json({ templates: loadDb().templates });
});

const nicheBlueprintSchema = z.object({
  interactive_kind: z.enum([
    'food_builder',
    'reservation',
    'scheduler',
    'quote_estimator',
    'membership_plans',
    'fashion_fitting',
  ]),
  catalog_nav_label: z.string().trim().min(1).max(40),
  interactive_nav_label: z.string().trim().min(1).max(40),
  interactive_title: z.string().trim().min(2).max(160),
  interactive_subtitle: z.string().trim().max(320).default(''),
  highlights: z
    .array(z.object({ title: z.string().trim().min(1).max(80), detail: z.string().trim().max(220) }))
    .max(8),
  process_steps: z
    .array(
      z.object({
        step: z.string().trim().min(1).max(10),
        title: z.string().trim().min(1).max(80),
        desc: z.string().trim().max(220),
      }),
    )
    .max(6),
  faqs: z
    .array(z.object({ q: z.string().trim().min(2).max(200), a: z.string().trim().min(2).max(400) }))
    .max(12),
  builder_config: z.object({
    primary_step_label: z.string().trim().min(1).max(80),
    primary_options: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(40),
          label: z.string().trim().min(1).max(80),
          meta: z.string().trim().max(60).optional(),
        }),
      )
      .min(1)
      .max(10),
    secondary_step_label: z.string().trim().min(1).max(80),
    secondary_options: z.array(z.string().trim().min(1).max(80)).max(16),
    slots_or_modes: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
    extra_field_label: z.string().trim().max(120).optional(),
    extra_field_placeholder: z.string().trim().max(160).optional(),
    cta_submit_label: z.string().trim().min(1).max(80),
  }),
});

app.post('/api/templates', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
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
    niche_blueprint: nicheBlueprintSchema.optional(),
    is_default: z.boolean().optional().default(false),
    is_active: z.boolean().optional().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Verifique os campos do template (cor hexadecimal válida obrigatória).');
    return;
  }
  const db = loadDb();
  if (parsed.data.is_default) {
    db.templates.forEach((t) => {
      if (t.niche === parsed.data.niche) t.is_default = false;
    });
  }
  const rich = getRichPresetForNiche(parsed.data.niche, parsed.data.segment);
  const now = new Date().toISOString();
  const tpl: SiteTemplate = {
    id: `tpl-${crypto.randomUUID().slice(0, 8)}`,
    slug: `${createSlug(parsed.data.name)}-${crypto.randomUUID().slice(0, 4)}`,
    name: parsed.data.name,
    niche: parsed.data.niche,
    segment: parsed.data.segment,
    style_preset: parsed.data.style_preset || rich.style_preset,
    is_default: parsed.data.is_default,
    is_active: parsed.data.is_active,
    accent_color: parsed.data.accent_color,
    cover_image_url: parsed.data.cover_image_url ?? null,
    headline: parsed.data.headline,
    subheadline: parsed.data.subheadline,
    sections: parsed.data.sections && parsed.data.sections.length > 0 ? parsed.data.sections : rich.sections,
    offerings: parsed.data.offerings && parsed.data.offerings.length > 0 ? parsed.data.offerings : rich.offerings,
    niche_blueprint: parsed.data.niche_blueprint || rich.blueprint,
    seo_title_pattern: '{empresa} — {nicho} em {cidade}',
    created_at: now,
    updated_at: now,
  };
  db.templates.unshift(tpl);
  persistDb();
  logActivity('templates', tpl.id, 'criacao', `Template criado: ${tpl.name} (${tpl.niche})`, req.user?.full_name || 'Usuário');
  res.status(201).json({ template: tpl });
});

app.patch('/api/templates/:id', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const tpl = db.templates.find((t) => t.id === req.params.id);
  if (!tpl) {
    safeError(res, 404, 'Template não encontrado.');
    return;
  }
  const schema = z.object({
    name: z.string().trim().min(2).max(100).optional(),
    headline: z.string().trim().min(4).max(180).optional(),
    subheadline: z.string().trim().min(4).max(280).optional(),
    style_preset: z
      .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
      .optional(),
    accent_color: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    cover_image_url: z.string().trim().max(500).nullable().optional(),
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
    niche_blueprint: nicheBlueprintSchema.optional(),
    is_active: z.boolean().optional(),
    is_default: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Dados inválidos para atualizar template.');
    return;
  }
  if (parsed.data.is_default) {
    db.templates.forEach((t) => {
      if (t.niche === tpl.niche) t.is_default = false;
    });
  }
  Object.assign(tpl, parsed.data, { updated_at: new Date().toISOString() });
  persistDb();
  res.json({ template: tpl });
});

app.post('/api/templates/:id/duplicate', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const original = db.templates.find((t) => t.id === req.params.id);
  if (!original) {
    safeError(res, 404, 'Template não encontrado.');
    return;
  }
  const now = new Date().toISOString();
  const copy = {
    ...original,
    id: `tpl-${crypto.randomUUID().slice(0, 8)}`,
    name: `${original.name} (Cópia)`,
    slug: `${original.slug}-copia-${crypto.randomUUID().slice(0, 4)}`,
    is_default: false,
    created_at: now,
    updated_at: now,
  };
  db.templates.unshift(copy);
  persistDb();
  res.status(201).json({ template: copy });
});

app.delete('/api/templates/:id', requireAuth, (req, res) => {
  const db = loadDb();
  db.templates = db.templates.filter((t) => t.id !== req.params.id);
  persistDb();
  res.json({ ok: true });
});


// ============================================================================
// BIBLIOTECA DE MÍDIA (Supabase Storage + metadados por empresa)
// ============================================================================
const MEDIA_BUCKET = 'media-library';
const MEDIA_MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
};

app.get('/api/media', requireAuth, async (req: AuthRequest, res) => {
  const sb = getSupabaseAdmin();
  if (!sb || !isSupabaseMode()) {
    safeError(res, 503, 'Biblioteca de mídia indisponível: configure o Supabase Storage.');
    return;
  }
  const companyUuid = toUuid(req.user?.company_id || DEFAULT_COMPANY_ID);
  if (!companyUuid) {
    safeError(res, 400, 'Empresa inválida para consultar a biblioteca.');
    return;
  }
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  let query = sb.from('media_assets').select('*').eq('company_id', companyUuid).order('created_at', { ascending: false }).limit(limit);
  if (typeof req.query.category === 'string' && req.query.category.trim()) query = query.eq('category', req.query.category.trim());
  if (typeof req.query.q === 'string' && req.query.q.trim()) {
    const term = req.query.q.trim().replace(/[,%()]/g, ' ');
    query = query.or(`file_name.ilike.%${term}%,title.ilike.%${term}%`);
  }
  const { data, error } = await query;
  if (error) {
    safeError(res, 500, 'Não foi possível consultar a biblioteca de mídia.');
    return;
  }
  res.json({ assets: data || [], bucket: MEDIA_BUCKET });
});

app.post('/api/media/upload', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    file_name: z.string().trim().min(1).max(180),
    mime_type: z.string().trim().min(3).max(100),
    file_base64: z.string().min(16).max(4_200_000),
    title: z.string().trim().max(180).optional(),
    category: z.string().trim().max(60).optional().default('geral'),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    lead_id: z.string().max(100).optional(),
    demo_id: z.string().max(100).optional(),
    template_id: z.string().max(100).optional(),
    metadata: z.record(z.string(), z.unknown()).optional().default({}),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Arquivo inválido ou acima do limite permitido (3 MB).');
    return;
  }
  const extension = MEDIA_MIME_EXTENSIONS[parsed.data.mime_type.toLowerCase()];
  if (!extension) {
    safeError(res, 415, 'Formato não permitido. Use JPG, PNG, WEBP, GIF, PDF ou MP4.');
    return;
  }
  const base64 = parsed.data.file_base64.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    safeError(res, 400, 'Conteúdo Base64 inválido.');
    return;
  }
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length || buffer.length > 3 * 1024 * 1024) {
    safeError(res, 413, 'O arquivo deve ter até 3 MB.');
    return;
  }
  const sb = getSupabaseAdmin();
  if (!sb || !isSupabaseMode()) {
    safeError(res, 503, 'Configure o Supabase Storage antes de enviar arquivos.');
    return;
  }
  const companyUuid = toUuid(req.user?.company_id || DEFAULT_COMPANY_ID);
  if (!companyUuid) {
    safeError(res, 400, 'Empresa inválida para armazenar o arquivo.');
    return;
  }
  const id = crypto.randomUUID();
  const safeName = parsed.data.file_name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || `arquivo.${extension}`;
  const objectPath = `${companyUuid}/${id}/${safeName}`;
  const { error: uploadError } = await sb.storage.from(MEDIA_BUCKET).upload(objectPath, buffer, {
    contentType: parsed.data.mime_type.toLowerCase(),
    cacheControl: '31536000',
    upsert: false,
  });
  if (uploadError) {
    safeError(res, 502, `Falha ao armazenar arquivo: ${uploadError.message.slice(0, 180)}`);
    return;
  }
  const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(objectPath).data.publicUrl;
  const row = {
    id,
    company_id: companyUuid,
    bucket_id: MEDIA_BUCKET,
    object_path: objectPath,
    file_name: safeName,
    title: parsed.data.title || parsed.data.file_name,
    category: parsed.data.category,
    mime_type: parsed.data.mime_type.toLowerCase(),
    size_bytes: buffer.length,
    public_url: publicUrl,
    tags: parsed.data.tags,
    lead_id: parsed.data.lead_id || null,
    demo_id: parsed.data.demo_id || null,
    template_id: parsed.data.template_id || null,
    metadata: parsed.data.metadata,
    created_by: req.user?.id || null,
  };
  const { data, error: insertError } = await sb.from('media_assets').insert(row).select('*').single();
  if (insertError) {
    await sb.storage.from(MEDIA_BUCKET).remove([objectPath]);
    safeError(res, 500, 'Arquivo enviado, mas não foi possível registrar seus metadados.');
    return;
  }
  logActivity('media', id, 'upload', `Arquivo adicionado à biblioteca: ${safeName}`, req.user?.full_name || 'Integração MCP');
  res.status(201).json({ asset: data, public_url: publicUrl });
});

app.get('/api/media/:id', requireAuth, async (req: AuthRequest, res) => {
  const sb = getSupabaseAdmin();
  const companyUuid = toUuid(req.user?.company_id || DEFAULT_COMPANY_ID);
  if (!sb || !companyUuid) {
    safeError(res, 503, 'Biblioteca de mídia indisponível.');
    return;
  }
  const { data, error } = await sb.from('media_assets').select('*').eq('id', req.params.id).eq('company_id', companyUuid).maybeSingle();
  if (error || !data) {
    safeError(res, 404, 'Mídia não encontrada.');
    return;
  }
  res.json({ asset: data });
});

app.patch('/api/media/:id/attach', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    lead_id: z.string().max(100).nullable().optional(),
    demo_id: z.string().max(100).nullable().optional(),
    template_id: z.string().max(100).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || Object.values(parsed.data || {}).every((value) => value === undefined)) {
    safeError(res, 400, 'Informe ao menos um vínculo válido para a mídia.');
    return;
  }
  const sb = getSupabaseAdmin();
  const companyUuid = toUuid(req.user?.company_id || DEFAULT_COMPANY_ID);
  if (!sb || !companyUuid) {
    safeError(res, 503, 'Biblioteca de mídia indisponível.');
    return;
  }
  const { data, error } = await sb.from('media_assets').update({ ...parsed.data, updated_at: new Date().toISOString() })
    .eq('id', req.params.id).eq('company_id', companyUuid).select('*').maybeSingle();
  if (error || !data) {
    safeError(res, 404, 'Mídia não encontrada ou vínculo não atualizado.');
    return;
  }
  res.json({ asset: data });
});

app.delete('/api/media/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const sb = getSupabaseAdmin();
  const companyUuid = toUuid(req.user?.company_id || DEFAULT_COMPANY_ID);
  if (!sb || !companyUuid) {
    safeError(res, 503, 'Biblioteca de mídia indisponível.');
    return;
  }
  const { data: asset, error: readError } = await sb.from('media_assets').select('object_path,bucket_id')
    .eq('id', req.params.id).eq('company_id', companyUuid).maybeSingle();
  if (readError || !asset) {
    safeError(res, 404, 'Mídia não encontrada.');
    return;
  }
  const { error: storageError } = await sb.storage.from(asset.bucket_id).remove([asset.object_path]);
  if (storageError) {
    safeError(res, 502, 'Não foi possível remover o arquivo do Storage.');
    return;
  }
  const { error: deleteError } = await sb.from('media_assets').delete().eq('id', req.params.id).eq('company_id', companyUuid);
  if (deleteError) {
    safeError(res, 500, 'Arquivo removido do Storage, mas o registro não foi excluído.');
    return;
  }
  res.json({ ok: true, id: req.params.id });
});

// ============================================================================
// GERADOR AUTOMÁTICO DE DEMONSTRAÇÕES
// ============================================================================
app.get('/api/demos', requireAuth, (_req, res) => {
  res.json({ demos: loadDb().demonstrations });
});

app.post('/api/demos/generate', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    lead_id: z.string().min(1),
    template_id: z.string().min(1),
    valid_days: z.number().min(1).max(60).optional().default(14),
    custom_headline: z.string().trim().max(180).optional(),
    custom_subheadline: z.string().trim().max(280).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Selecione um lead e um template válidos.');
    return;
  }
  const db = loadDb();
  const lead = db.leads.find((l) => l.id === parsed.data.lead_id && !l.deleted_at);
  const template = db.templates.find((t) => t.id === parsed.data.template_id);
  if (!lead || !template) {
    safeError(res, 404, 'Lead ou template não encontrado.');
    return;
  }
  const baseSlug = createSlug(lead.company_name) || 'empresa';
  const uniqueSlug = db.demonstrations.some((d) => d.slug === baseSlug)
    ? `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`
    : baseSlug;
  const rich = getRichPresetForNiche(lead.niche, lead.segment);
  const resolvedBlueprint = template.niche_blueprint || rich.blueprint;
  const resolvedItems =
    template.offerings && template.offerings.length > 0 ? template.offerings : rich.offerings;
  const derivedCategories = Array.from(
    new Set(resolvedItems.map((o) => (o.category || '').trim()).filter(Boolean)),
  );
  const now = new Date().toISOString();
  const demo = {
    id: `demo-${crypto.randomUUID().slice(0, 8)}`,
    lead_id: lead.id,
    lead_name: lead.company_name,
    template_id: template.id,
    template_name: template.name,
    niche: lead.niche,
    segment: lead.segment,
    style_preset: template.style_preset || rich.style_preset,
    slug: uniqueSlug,
    public_url: buildDemoPublicUrl(
      db.system_settings.default_demo_domain,
      uniqueSlug,
      (() => {
        const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
        const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
        return host ? `${proto}://${host}` : process.env.APP_URL || '';
      })(),
    ),
    title: `${lead.company_name} — Prévia Demonstrativa`,
    status: 'publicada' as const,
    noindex: true,
    unofficial_notice: true,
    accent_color: template.accent_color,
    cover_image_url: template.cover_image_url,
    instagram_url: lead.instagram || '',
    source_website: lead.current_website || '',
    niche_blueprint: resolvedBlueprint,
    content: {
      headline: parsed.data.custom_headline || lead.company_name,
      subheadline: parsed.data.custom_subheadline || template.subheadline,
      tagline: template.headline,
      about:
        'Demonstração multipágina criada com os dados comerciais do cadastro e estrutura completa do nicho. Valores, fotos finais e horários serão confirmados com o responsável antes da publicação.',
      hours: 'A confirmar com o responsável',
      address: `${lead.address || lead.neighborhood || ''}${lead.address || lead.neighborhood ? ' — ' : ''}${lead.city}/${lead.state}`,
      whatsapp: lead.whatsapp || lead.phone,
      cta_label: resolvedBlueprint.builder_config.cta_submit_label || (lead.segment === 'food' ? 'Falar no WhatsApp' : 'Solicitar atendimento'),
      catalog_categories: derivedCategories,
      items: resolvedItems.map((o) => ({
        name: o.name,
        description: o.description,
        priceLabel: o.priceLabel || 'A confirmar',
        ...(o.category ? { category: o.category } : {}),
        ...(o.badge ? { badge: o.badge } : {}),
        ...(o.imageUrl ? { imageUrl: o.imageUrl } : {}),
      })),
    },
    client_feedback: '',
    expires_at: new Date(Date.now() + parsed.data.valid_days * 86_400_000).toISOString(),
    approved_at: null,
    created_at: now,
    updated_at: now,
  };
  db.demonstrations.unshift(demo);
  lead.status = 'demo_criada';
  lead.updated_at = now;
  lead.history.unshift({
    at: now,
    event: `Demonstração gerada (${demo.public_url})`,
    actor: req.user?.full_name || 'Usuário',
  });
  persistDb();
  logActivity('demonstrations', demo.id, 'geracao', `Site demonstrativo criado para ${lead.company_name}`, req.user?.full_name || 'Usuário');
  res.status(201).json({ demo });
});

app.post('/api/demos/generate-ai-catalog', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    lead_id: z.string().min(1),
    style_preset: z
      .enum(['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'])
      .optional(),
    refresh_brand: z.boolean().optional().default(false),
    valid_days: z.number().int().min(1).max(90).optional().default(14),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Selecione um lead válido para gerar o Catálogo Digital com IA.');
    return;
  }

  await loadLeadsFromSupabase();
  const db = loadDb();
  const lead = findLeadById(db.leads, parsed.data.lead_id);
  if (!lead || lead.deleted_at) {
    safeError(res, 404, 'Lead não encontrado.');
    return;
  }

  let brand = lead.brand_profile || null;
  if (!brand || parsed.data.refresh_brand) {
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
    const rescored = computeOpportunityScore(lead);
    lead.opportunity_score = rescored.score;
    lead.score_explanation = rescored.explanation;
  }

  const template =
    db.templates.find((t) => t.niche.toLowerCase() === lead.niche.toLowerCase()) ||
    db.templates.find((t) => t.segment === lead.segment) ||
    db.templates[0];
  if (!template) {
    safeError(res, 404, 'Nenhum template base encontrado.');
    return;
  }

  const catalog = await generateAiCatalogContent({
    lead,
    brandProfile: brand,
    stylePresetOverride: parsed.data.style_preset as DemoStylePreset | undefined,
    fallbackCoverUrl: template.cover_image_url,
  });

  const baseSlug = createSlug(lead.company_name) || 'empresa';
  const uniqueSlug = db.demonstrations.some((d) => d.slug === baseSlug)
    ? `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`
    : baseSlug;
  const now = new Date().toISOString();

  const toSafeProxyImg = (u?: string) => {
    if (!u) return undefined;
    const clean = sanitizePublicImageUrl(u);
    if (!clean) return undefined;
    return clean.startsWith('http') ? signMediaProxyUrl(clean) : clean;
  };

  const demo = {
    id: `demo-${crypto.randomUUID().slice(0, 8)}`,
    lead_id: lead.id,
    lead_name: lead.company_name,
    template_id: template.id,
    template_name: `${template.name} · Catálogo IA`,
    niche: lead.niche,
    segment: lead.segment,
    style_preset: catalog.style_preset,
    slug: uniqueSlug,
    public_url: buildDemoPublicUrl(
      db.system_settings.default_demo_domain,
      uniqueSlug,
      (() => {
        const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
        const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
        return host ? `${proto}://${host}` : process.env.APP_URL || '';
      })(),
    ),
    title: catalog.title,
    status: 'publicada' as const,
    noindex: true,
    unofficial_notice: true,
    accent_color: catalog.accent_color,
    cover_image_url: catalog.cover_image_url,
    instagram_url: brand.instagram_url || lead.instagram || '',
    source_website: brand.website_url || lead.current_website || '',
    brand_assets: {
      logo_url: toSafeProxyImg(brand.logo_url),
      banner_urls: catalog.banner_urls,
      palette: catalog.palette,
    },
    niche_blueprint: template.niche_blueprint || getBlueprintForNiche(lead.niche, lead.segment),
    content: {
      headline: catalog.headline,
      subheadline: catalog.subheadline,
      tagline: catalog.tagline,
      instagram_handle: brand.instagram_handle,
      about: catalog.about,
      hours: catalog.hours,
      address: `${lead.address || lead.neighborhood || ''}${lead.address || lead.neighborhood ? ' — ' : ''}${lead.city}/${lead.state}`,
      whatsapp: lead.whatsapp || lead.phone,
      cta_label: catalog.cta_label,
      catalog_categories: catalog.catalog_categories,
      items: catalog.items,
    },
    client_feedback: '',
    expires_at: new Date(Date.now() + parsed.data.valid_days * 86_400_000).toISOString(),
    approved_at: null,
    created_at: now,
    updated_at: now,
  };

  db.demonstrations.unshift(demo);
  lead.status = 'demo_criada';
  lead.updated_at = now;
  lead.history.unshift({
    at: now,
    event: `Catálogo Digital IA gerado (${demo.style_preset} · ${demo.public_url})`,
    actor: req.user?.full_name || 'Usuário',
  });
  persistDb();
  await upsertLeadToSupabase(lead);
  logActivity(
    'demonstrations',
    demo.id,
    'geracao_catalogo_ia',
    `Catálogo Digital IA criado para ${lead.company_name} (${demo.style_preset})`,
    req.user?.full_name || 'Usuário',
  );
  res.status(201).json({
    demo,
    brand_profile: brand,
    ai_provider_used: catalog.ai_provider_used,
  });
});

app.patch('/api/demos/:id', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const demo = db.demonstrations.find((d) => d.id === req.params.id);
  if (!demo) {
    safeError(res, 404, 'Demonstração não encontrada.');
    return;
  }
  const schema = z.object({
    status: z.enum(['rascunho', 'publicada', 'aprovada', 'ajustes_solicitados', 'expirada']).optional(),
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
    brand_assets: z
      .object({
        logo_url: z.string().trim().max(500).optional(),
        banner_urls: z.array(z.string().trim().max(500)).max(8).optional(),
        palette: z.array(z.string().trim().regex(/^#[0-9a-f]{3,8}$/i)).max(6).optional(),
      })
      .optional(),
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
    niche_blueprint: nicheBlueprintSchema.optional(),
    client_feedback: z.string().trim().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Dados inválidos.');
    return;
  }
  const toProxyImg = (raw?: string | null) => {
    if (!raw) return undefined;
    const clean = sanitizePublicImageUrl(raw);
    if (!clean) return undefined;
    return clean.startsWith('http') ? signMediaProxyUrl(clean) : clean;
  };
  const d = parsed.data;
  if (d.status) demo.status = d.status;
  if (d.style_preset) demo.style_preset = d.style_preset;
  if (d.title) demo.title = d.title;
  if (d.headline) demo.content.headline = d.headline;
  if (d.subheadline) demo.content.subheadline = d.subheadline;
  if (d.tagline !== undefined) demo.content.tagline = d.tagline;
  if (d.instagram_handle !== undefined) demo.content.instagram_handle = d.instagram_handle;
  if (d.instagram_url !== undefined) demo.instagram_url = d.instagram_url;
  if (d.source_website !== undefined) demo.source_website = d.source_website;
  if (d.about !== undefined) demo.content.about = d.about;
  if (d.hours) demo.content.hours = d.hours;
  if (d.address !== undefined) demo.content.address = d.address;
  if (d.whatsapp !== undefined) demo.content.whatsapp = d.whatsapp;
  if (d.cta_label !== undefined) demo.content.cta_label = d.cta_label;
  if (d.accent_color !== undefined) demo.accent_color = d.accent_color;
  if (d.cover_image_url !== undefined) demo.cover_image_url = toProxyImg(d.cover_image_url) ?? null;
  if (d.catalog_categories !== undefined) demo.content.catalog_categories = d.catalog_categories;
  if (d.brand_assets !== undefined) {
    demo.brand_assets = {
      logo_url: d.brand_assets.logo_url !== undefined ? toProxyImg(d.brand_assets.logo_url) : demo.brand_assets?.logo_url,
      banner_urls:
        d.brand_assets.banner_urls !== undefined
          ? d.brand_assets.banner_urls.map((u) => toProxyImg(u)).filter((u): u is string => Boolean(u))
          : demo.brand_assets?.banner_urls || [],
      palette: d.brand_assets.palette !== undefined ? d.brand_assets.palette : demo.brand_assets?.palette || [],
    };
  }
  if (d.items !== undefined) {
    demo.content.items = d.items.map((it) => ({
      ...it,
      ...(it.imageUrl ? { imageUrl: toProxyImg(it.imageUrl) } : {}),
    }));
  }
  if (d.niche_blueprint !== undefined) demo.niche_blueprint = d.niche_blueprint;
  if (d.client_feedback !== undefined) demo.client_feedback = d.client_feedback;
  if (d.status === 'aprovada') demo.approved_at = new Date().toISOString();
  demo.updated_at = new Date().toISOString();
  persistDb();
  res.json({ demo });
});

// ============================================================================
// CENTRAL DE IA — EXCLUSIVAMENTE GOOGLE GEMINI (ANTHROPIC REMOVIDA)
// ============================================================================
const requireWorkerOrAuth = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const workerSecret = process.env.WORKER_AUTH_SECRET;
  const provided = String(req.headers['x-worker-token'] || '');
  if (workerSecret && provided) {
    const a = Buffer.from(workerSecret);
    const b = Buffer.from(provided);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      next();
      return;
    }
    res.status(401).json({ error: 'Credencial de worker inválida.' });
    return;
  }
  requireAuth(req, res, next);
};

app.get('/api/ai/config', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const envStatus = getProviderEnvStatus();
  let companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  if (isSupabaseMode()) {
    try {
      const persistedConfig = await loadProspectingConfigFromSupabase(companyId);
      companyId = persistedConfig.companyId;
      await loadProspectingExecutionHistoryFromSupabase(companyId, 40);
    } catch (err: unknown) {
      safeError(res, 503, err instanceof Error ? err.message : 'Não foi possível carregar a configuração persistida da Central de IA.');
      return;
    }
  }
  let teamChanged = false;
  if (!db.ai_team_agents) db.ai_team_agents = [];
  for (const seededAgent of buildSeedTeamAgents(companyId)) {
    if (!db.ai_team_agents.some((agent) => agent.company_id === companyId && agent.slug === seededAgent.slug)) {
      db.ai_team_agents.push(seededAgent);
      teamChanged = true;
    }
  }
  if (!db.ai_team_operations) db.ai_team_operations = [];
  if (!db.ai_team_operations.some((operation) => operation.company_id === companyId)) {
    db.ai_team_operations.push(buildDefaultAiTeamOperation(companyId));
    teamChanged = true;
  }
  if (teamChanged) persistDb();
  const providers = db.ai_providers
    .filter((p) => p.provider === 'gemini' || p.provider === 'nvidia' || p.provider === 'zai')
    .map((p) => ({
      ...p,
      model: getResolvedProviderModel(p.provider, p.model),
      configured_on_server: isProviderConfigured(p.provider),
      model_presets: AI_PROVIDER_PRESET_MODELS[p.provider],
    }));
  res.json({
    providers,
    agent: db.ai_agent,
    team_agents: (db.ai_team_agents || []).filter((agent) => agent.company_id === companyId),
    team_operation: (db.ai_team_operations || []).find((operation) => operation.company_id === companyId) || null,
    logs: db.ai_usage_logs.slice(0, 50),
    executions: (db.ai_agent_executions || []).filter((e) => e.company_id === companyId).slice(0, 40),
    schedules: (db.ai_agent_schedules || []).filter((s) => s.company_id === companyId),
    agent_logs: (db.ai_agent_logs || []).filter((l) => l.company_id === companyId).slice(0, 60),
    handoffs: (db.human_handoffs || []).filter((h) => h.company_id === companyId).slice(0, 30),
    env_status: {
      gemini_configured: envStatus.gemini_configured,
      nvidia_configured: envStatus.nvidia_configured,
      zai_configured: envStatus.zai_configured,
    },
  });
});

app.get('/api/ai/dashboard', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const envStatus = getProviderEnvStatus();
  let companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  if (isSupabaseMode()) {
    try {
      const persistedConfig = await loadProspectingConfigFromSupabase(companyId);
      companyId = persistedConfig.companyId;
      await loadProspectingExecutionHistoryFromSupabase(companyId, 40);
    } catch (err: unknown) {
      safeError(res, 503, err instanceof Error ? err.message : 'Não foi possível carregar o painel persistido da Central de IA.');
      return;
    }
  }
  const geminiCfg = db.ai_providers.find((p) => p.provider === 'gemini');
  const providersStatus = db.ai_providers
    .filter((p) => p.provider === 'gemini' || p.provider === 'nvidia' || p.provider === 'zai')
    .map((p) => ({
      id: p.id,
      provider: p.provider,
      label: p.label,
      model: getResolvedProviderModel(p.provider, p.model),
      is_active: p.is_active,
      configured: isProviderConfigured(p.provider),
    }));
  const executions = (db.ai_agent_executions || []).filter((e) => e.company_id === companyId);
  const schedules = (db.ai_agent_schedules || []).filter((s) => s.company_id === companyId);
  const enabledSchedules = schedules.filter((s) => s.enabled && s.run_hour);
  const totalPromptTokens = executions.reduce((s, e) => s + e.prompt_tokens_est, 0);
  const totalOutputTokens = executions.reduce((s, e) => s + e.output_tokens_est, 0);
  const totalCostBrl = Number(executions.reduce((s, e) => s + e.estimated_cost_brl, 0).toFixed(4));
  const lastExec = executions[0]?.created_at || null;
  const nextSchedule = enabledSchedules.map((s) => `${s.run_hour} (${s.timezone})`).sort()[0] || null;

  res.json({
    agent_active: db.ai_agent.is_active,
    scheduler_enabled: db.scheduler.enabled,
    model: GeminiService.resolveModel(geminiCfg?.model),
    gemini_configured: envStatus.gemini_configured,
    nvidia_configured: envStatus.nvidia_configured,
    zai_configured: envStatus.zai_configured,
    providers_status: providersStatus,
    worker_auth_configured: envStatus.worker_auth_configured,
    last_execution_at: lastExec,
    next_execution_label: nextSchedule,
    daily_token_limit: geminiCfg?.daily_token_limit || 500000,
    monthly_budget_brl: geminiCfg?.monthly_budget_brl || 300,
    metrics: {
      tasks_in_progress: db.tasks.filter((t) => t.status === 'processando').length,
      tasks_pending: db.tasks.filter((t) => t.status === 'pendente').length,
      tasks_done: db.tasks.filter((t) => t.status === 'concluida').length,
      tasks_error: db.tasks.filter((t) => t.status === 'falha').length + executions.filter((e) => e.status === 'erro').length,
      leads_researched: db.leads.filter((l) => {
        if (l.deleted_at) return false;
        const s = (l.source_name || '').toLowerCase();
        return s.includes('keenable') || s.includes('parallel') || s.includes('z.ai') || s.includes('tavily');
      }).length,
      conversations_handled: db.conversations.filter((c) => (c.company_id || DEFAULT_COMPANY_ID) === companyId).length,
      messages_sent: db.messages.filter((m) => m.direction === 'outbound' && m.delivery_status !== 'bloqueada').length,
      proposals_generated: db.proposals.length,
      completed_sales: db.orders.filter((o) => o.status === 'pago').length,
      tokens_estimated_total: totalPromptTokens + totalOutputTokens,
      estimated_cost_brl: totalCostBrl,
    },
    schedules,
    executions: executions.slice(0, 30),
    agent_logs: (db.ai_agent_logs || []).filter((l) => l.company_id === companyId).slice(0, 50),
    open_handoffs: (db.human_handoffs || []).filter((h) => h.company_id === companyId && h.status === 'aberto').length,
  });
});

app.patch('/api/ai/providers/:id', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const provider = db.ai_providers.find(
    (p) =>
      p.id === req.params.id &&
      (p.provider === 'gemini' || p.provider === 'nvidia' || p.provider === 'zai'),
  );
  if (!provider) {
    safeError(res, 404, 'Provedor de IA não encontrado.');
    return;
  }
  const schema = z.object({
    model: z.string().trim().min(2).max(120).optional(),
    is_active: z.boolean().optional(),
    daily_token_limit: z.number().min(1000).max(10000000).optional(),
    monthly_budget_brl: z.number().min(10).max(100000).optional(),
    max_tokens: z.number().min(128).max(8192).optional(),
    thinking_level: z.enum(['minimal', 'low', 'medium', 'high']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Configurações do provedor de IA inválidas.');
    return;
  }
  if (parsed.data.model) {
    provider.model =
      provider.provider === 'gemini'
        ? GeminiService.resolveModel(parsed.data.model)
        : parsed.data.model.trim();
  }
  if (parsed.data.is_active !== undefined) provider.is_active = parsed.data.is_active;
  if (parsed.data.daily_token_limit !== undefined) provider.daily_token_limit = parsed.data.daily_token_limit;
  if (parsed.data.monthly_budget_brl !== undefined) provider.monthly_budget_brl = parsed.data.monthly_budget_brl;
  if (parsed.data.max_tokens !== undefined) provider.max_tokens = parsed.data.max_tokens;
  if (parsed.data.thinking_level !== undefined) provider.thinking_level = parsed.data.thinking_level;
  persistDb();
  logActivity('ai', provider.id, 'configuracao', `Configuração ${provider.label} atualizada: ${provider.model}`, req.user?.full_name || 'Usuário');
  res.json({
    provider: {
      ...provider,
      configured_on_server: isProviderConfigured(provider.provider),
      model_presets: AI_PROVIDER_PRESET_MODELS[provider.provider],
    },
  });
});

app.patch('/api/ai/team/agents/:slug', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    enabled: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  const slug = String(req.params.slug);
  if (!parsed.success || !['jorge-prospeccao', 'jorge-silva-comercial', 'jorge-cardoso-programador'].includes(slug)) {
    safeError(res, 400, 'Agente ou estado de ativação inválido.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const db = loadDb();

  if (slug === 'jorge-prospeccao') {
    try {
      const config = await setProspectingAgentEnabled(companyId, parsed.data.enabled);
      logActivity('ai_team_agent', config.agent.id, parsed.data.enabled ? 'ativacao' : 'pausa',
        `${config.agent.display_name} ${parsed.data.enabled ? 'ativado' : 'pausado'} no Supabase.`,
        req.user?.full_name || 'Administrador');
      res.json({ agent: config.agent, schedule: config.schedule, persisted: true });
    } catch (err: unknown) {
      safeError(res, 503, err instanceof Error ? err.message : 'Não foi possível persistir a configuração do Jorge Prospecção.');
    }
    return;
  }

  const teamAgent = (db.ai_team_agents || []).find((item) => item.company_id === companyId && item.slug === slug);
  if (!teamAgent) {
    safeError(res, 404, 'Agente especializado não encontrado.');
    return;
  }
  teamAgent.enabled = parsed.data.enabled;
  teamAgent.updated_at = new Date().toISOString();
  persistDb();
  logActivity('ai_team_agent', teamAgent.id, parsed.data.enabled ? 'ativacao' : 'pausa',
    `${teamAgent.display_name} ${parsed.data.enabled ? 'ativado' : 'pausado'}.`,
    req.user?.full_name || 'Administrador');
  res.json({ agent: teamAgent });
});

app.patch('/api/ai/agent', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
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
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Valores inválidos na configuração do agente.');
    return;
  }
  const db = loadDb();
  Object.assign(db.ai_agent, parsed.data);
  persistDb();
  logActivity(
    'ai_agent',
    db.ai_agent.id,
    parsed.data.is_active === false ? 'pausa' : 'atualizacao',
    `Agente Gemini ${db.ai_agent.is_active ? 'ativo' : 'pausado'} / regras comerciais atualizadas`,
    req.user?.full_name || 'Usuário',
  );
  res.json({ agent: db.ai_agent });
});

app.patch('/api/ai/schedules/:id', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    enabled: z.boolean().optional(),
    run_hour: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    days_of_week: z.array(z.enum(['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'])).min(1).optional(),
    cities: z.array(z.string().trim().min(2).max(80)).optional(),
    niches: z.array(z.string().trim().min(2).max(80)).optional(),
    lead_limit: z.number().int().min(1).max(200).optional(),
    max_daily_runs: z.number().int().min(1).max(24).optional(),
    allowed_contact_start: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    allowed_contact_end: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    auto_pause_on_error: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { safeError(res, 400, 'Parâmetros de agendamento inválidos.'); return; }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const sched = (db.ai_agent_schedules || []).find((item) => item.id === req.params.id && item.company_id === companyId);
  if (!sched) { safeError(res, 404, 'Agendamento não encontrado.'); return; }
  const nextSchedule = { ...sched, ...parsed.data };
  const dayNumbers: Record<string, string> = { dom: '0', seg: '1', ter: '2', qua: '3', qui: '4', sex: '5', sab: '6' };
  const selectedDays = (nextSchedule.days_of_week || []).map((day) => dayNumbers[day]).filter(Boolean);
  if (selectedDays.length === 0) { safeError(res, 400, 'Selecione ao menos um dia de execução.'); return; }
  const [hour, minute] = nextSchedule.run_hour.split(':');
  nextSchedule.cron_expression = `${Number(minute)} ${Number(hour)} * * ${selectedDays.join(',')}`;
  try {
    if (isSupabaseMode()) {
      const persisted = await loadProspectingConfigFromSupabase(companyId);
      const sb = getSupabaseAdmin();
      if (!sb) throw new Error('Cliente administrativo do Supabase indisponível.');
      const { data, error } = await sb.from('ai_agent_schedules')
        .update({ ...parsed.data, cron_expression: nextSchedule.cron_expression, updated_at: new Date().toISOString() })
        .eq('company_id', persisted.companyId)
        .eq('worker_service', sched.worker_service)
        .select('*')
        .single();
      if (error || !data) throw new Error(`Falha ao salvar a programação no Supabase: ${error?.message || 'agendamento não encontrado'}`);
      Object.assign(sched, data);
    } else {
      Object.assign(sched, nextSchedule);
    }
    persistDb();
    res.json({ schedule: sched });
  } catch (err: unknown) {
    safeError(res, 503, err instanceof Error ? err.message : 'Não foi possível salvar a programação.');
  }
});

app.post('/api/ai/execute', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    task_type: z.enum([
      'analisar_empresa',
      'qualificar_lead',
      'texto_comercial',
      'conteudo_demo',
      'tratar_objecao',
      'elaborar_proposta',
      'relatorio_executivo',
      'resposta_agente',
      'teste_ferramentas',
    ]),
    prompt: z.string().trim().min(5).max(6000),
    lead_id: z.string().optional(),
    enable_tools: z.boolean().optional(),
    provider: z.enum(['auto', 'gemini', 'nvidia', 'zai']).optional(),
    model: z.string().trim().min(2).max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe o tipo de tarefa e um prompt válido.');
    return;
  }

  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const selectedProvider: AiProviderSelection = parsed.data.provider || 'auto';
  const geminiCfg = db.ai_providers.find((p) => p.provider === 'gemini');
  const lead = parsed.data.lead_id
    ? db.leads.find((l) => l.id === parsed.data.lead_id && !l.deleted_at)
    : null;

  const leadContext = lead
    ? `\n\nContexto confirmado do lead (ID: ${lead.id}):\nEmpresa: ${lead.company_name}\nNicho: ${lead.niche}\nCidade: ${lead.city}/${lead.state}\nSituação do site: ${lead.website_status}\nInstagram: ${lead.instagram || 'não informado'}`
    : '';

  try {
    const result = await executeAiRequest({
      companyId,
      provider: selectedProvider,
      model: parsed.data.model,
      workerName: 'api_principal',
      taskType: parsed.data.task_type,
      prompt: `${parsed.data.prompt}${leadContext}`,
      leadId: lead?.id || null,
      thinkingLevel: geminiCfg?.thinking_level,
      enableTools: parsed.data.enable_tools ?? (parsed.data.task_type === 'teste_ferramentas' || parsed.data.task_type === 'elaborar_proposta'),
      enableFallback: selectedProvider === 'auto',
      actor: req.user?.full_name || 'Usuário',
    });

    logActivity(
      'ai',
      result.execution.id,
      parsed.data.task_type,
      `Execução IA concluída (${result.provider} · ${result.model} · ${result.toolsCalled.length} ferramentas)`,
      req.user?.full_name || 'Usuário',
    );
    res.json({
      text: result.text,
      provider: result.provider,
      model: result.model,
      fallback_used: Boolean(result.fallbackUsed),
      tools_called: result.toolsCalled,
      usage: db.ai_usage_logs[0],
      execution: result.execution,
    });
  } catch (err: unknown) {
    safeError(res, 502, err instanceof Error ? err.message : 'Erro ao executar IA.');
  }
});

// Endpoints dos 6 workers Cloud Run / Cloud Scheduler (autenticados)
const VALID_WORKERS = new Set<WorkerServiceName>([
  'prospecting',
  'qualification',
  'demos',
  'sales_whatsapp',
  'follow_ups',
  'reports',
]);

app.get('/api/cron/prospecting', async (req: AuthRequest, res) => {
  const cronSecret = process.env.CRON_SECRET || '';
  const authorization = String(req.headers.authorization || '');
  const provided = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!cronSecret || !provided) {
    res.status(401).json({ error: 'CRON_SECRET não configurado ou ausente.' });
    return;
  }
  const expected = Buffer.from(cronSecret);
  const actual = Buffer.from(provided);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    res.status(401).json({ error: 'Credencial do cron inválida.' });
    return;
  }

  try {
    // O cron sempre consulta o estado persistido; não confia no snapshot efêmero da instância.
    const config = await loadProspectingConfigFromSupabase(DEFAULT_COMPANY_ID);
    if (!config.agent.enabled || !config.schedule.enabled) {
      res.json({ worker: 'prospecting', status: 'pausado', summary: 'Jorge — Prospecção está pausado na configuração persistida do Supabase.', details: { agent_enabled: config.agent.enabled, schedule_enabled: config.schedule.enabled } });
      return;
    }
    const schedule = config.schedule;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: schedule.timezone || 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const local = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const weekdayMap: Record<string, string> = { Mon: 'seg', Tue: 'ter', Wed: 'qua', Thu: 'qui', Fri: 'sex', Sat: 'sab', Sun: 'dom' };
    const localDay = weekdayMap[local.weekday] || '';
    const scheduledHour = String(schedule.run_hour || '09:00').slice(0, 2);
    const scheduledMinute = String(schedule.run_hour || '09:00').slice(3, 5);
    if (!localDay || !(schedule.days_of_week || []).includes(localDay) || local.hour !== scheduledHour || local.minute !== scheduledMinute) {
      res.json({ worker: 'prospecting', status: 'fora_do_horario', summary: `Sem execução: programação definida para ${(schedule.days_of_week || []).join(', ')} às ${schedule.run_hour} (${schedule.timezone}).`, details: { local_day: localDay, local_hour: local.hour, local_minute: local.minute } });
      return;
    }
    const result = await runWorkerCycle('prospecting', config.companyId, 'Vercel Cron', 'auto');
    res.json({ ...result, config_source: isSupabaseMode() ? 'supabase' : 'local' });
  } catch (err: unknown) {
    safeError(res, 503, err instanceof Error ? err.message : 'Falha ao carregar a configuração persistida da prospecção.');
  }
});

app.post('/api/workers/:worker/run', requireWorkerOrAuth, async (req: AuthRequest, res) => {
  const worker = req.params.worker as WorkerServiceName;
  if (!VALID_WORKERS.has(worker)) {
    safeError(res, 400, 'Worker inválido.');
    return;
  }
  const providerRaw = String(req.body?.provider || 'auto');
  const provider: AiProviderSelection =
    providerRaw === 'gemini' || providerRaw === 'nvidia' || providerRaw === 'zai' ? providerRaw : 'auto';
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const actor = req.user?.full_name || 'Cloud Scheduler';
  const result = await runWorkerCycle(worker, companyId, actor, provider);
  res.json(result);
});

app.post('/api/ai/run-now', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    worker: z.enum(['prospecting', 'qualification', 'demos', 'sales_whatsapp', 'follow_ups', 'reports']),
    provider: z.enum(['auto', 'gemini', 'nvidia', 'zai']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Worker inválido.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const selectedProvider: AiProviderSelection = parsed.data.provider || 'auto';
  const result = await runWorkerCycle(
    parsed.data.worker,
    companyId,
    req.user?.full_name || 'Administrador',
    selectedProvider,
  );
  enqueuePersistentTask({
    companyId,
    worker: parsed.data.worker,
    taskType: parsed.data.worker,
    label: `Execução manual: ${parsed.data.worker} (${selectedProvider})`,
    idempotencyKey: `manual:${parsed.data.worker}:${Date.now()}`,
  });
  res.json(result);
});

// ============================================================================
// CENTRAL DE WHATSAPP (BAILEYS DIRETO + EVOLUTION API — QR CODE PERSISTENTE)
// ============================================================================
app.get('/api/whatsapp/connections', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  await syncBridgesWithAbly(companyId);
  const stored = (db.whatsapp_connections || []).filter((c) => c.company_id === companyId);
  const envConn = getEnvBackedConnection(companyId);
  const list = envConn && !stored.some((c) => c.instance_name === envConn.instance_name)
    ? [envConn, ...stored]
    : stored;
  res.json({
    connections: list,
    env_status: getWhatsAppEnvStatus(),
    webhook_url: `${process.env.APP_URL || ''}/api/webhooks/evolution`,
  });
});

app.post('/api/whatsapp/connections', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    business_name: z.string().trim().min(2).max(120),
    instance_name: z.string().trim().min(2).max(64).regex(/^[a-zA-Z0-9_-]+$/, 'Use apenas letras, números, hífen ou underline.'),
    phone_number: z.string().trim().max(30).optional().default(''),
    connection_mode: z.enum(['evolution_api', 'baileys']).optional().default('baileys'),
    evolution_api_url: z.string().trim().max(240).optional().default(''),
    auto_reconnect: z.boolean().optional().default(true),
    always_online: z.boolean().optional().default(true),
    keepalive_interval_sec: z.number().int().min(20).max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe nome da empresa e um nome de instância válido (apenas letras, números, - ou _).');
    return;
  }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  if (!db.whatsapp_connections) db.whatsapp_connections = [];
  const exists = db.whatsapp_connections.find(
    (c) => c.company_id === companyId && c.instance_name === parsed.data.instance_name,
  );
  if (exists) {
    safeError(res, 409, 'Este nome de instância já está cadastrado nesta empresa.');
    return;
  }

  const mode = parsed.data.connection_mode;
  const envCfg = getEvolutionEnvConfig();
  const baseUrl = mode === 'evolution_api'
    ? (parsed.data.evolution_api_url || envCfg.baseUrl || '').replace(/\/+$/, '')
    : '';
  const now = new Date().toISOString();
  const conn: WhatsAppConnection = {
    id: `waconn-${crypto.randomUUID().slice(0, 8)}`,
    company_id: companyId,
    business_name: parsed.data.business_name,
    phone_number: normalizeBrazilianPhone(parsed.data.phone_number) || parsed.data.phone_number || 'Aguardando leitura QR',
    instance_name: parsed.data.instance_name,
    evolution_api_url: baseUrl,
    connection_mode: mode,
    status: 'aguardando_qr',
    session_state: 'desconhecido',
    webhook_status: mode === 'baileys' || envCfg.webhookSecret || envCfg.apiKey ? 'ativo' : 'pendente',
    qr_code_base64: null,
    pairing_code: null,
    auto_reconnect: parsed.data.auto_reconnect,
    always_online: parsed.data.always_online,
    keepalive_interval_sec: parsed.data.keepalive_interval_sec ?? envCfg.keepaliveIntervalSec,
    reconnect_attempts: 0,
    last_qr_at: null,
    last_ping_at: null,
    last_error: null,
    connected_at: null,
    last_webhook_at: null,
    created_at: now,
  };

  db.whatsapp_connections.unshift(conn);
  persistDb();

  let initResult = {
    ok: false,
    qrCode: null as string | null,
    pairingCode: null as string | null,
    message: 'Salva localmente. Configure EVOLUTION_API_URL e EVOLUTION_API_KEY para gerar o QR Code.',
  };

  if (mode === 'baileys') {
    initResult = await startBaileysSession(conn);
  } else if (baseUrl && envCfg.apiKey) {
    initResult = await createOrEnsureEvolutionInstance(conn);
  }

  const providerLabel = mode === 'baileys' ? 'Baileys' : 'Evolution API';
  logActivity('whatsapp', conn.id, `conexao_${mode}`, `Instância ${providerLabel} criada: ${conn.instance_name}`, req.user?.full_name || 'Usuário');
  res.status(201).json({ connection: conn, init: initResult });
});

app.get('/api/whatsapp/connections/:id/qrcode', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const conn = (db.whatsapp_connections || []).find((c) => c.id === req.params.id && c.company_id === companyId);
  if (!conn) {
    safeError(res, 404, 'Instância não encontrada.');
    return;
  }
  const qrRes = conn.connection_mode === 'baileys'
    ? await getBaileysQrCode(conn)
    : await fetchEvolutionQrCode(conn);
  res.status(qrRes.ok ? 200 : 400).json({ ...qrRes, connection: conn });
});

app.post('/api/whatsapp/connections/:id/pairing-code', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    phone_number: z.string().trim().min(10).max(30),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe um número válido com DDI + DDD (ex.: 5599981234567).');
    return;
  }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const conn = (db.whatsapp_connections || []).find((c) => c.id === req.params.id && c.company_id === companyId);
  if (!conn) {
    safeError(res, 404, 'Instância não encontrada.');
    return;
  }
  if (conn.connection_mode !== 'baileys') {
    safeError(res, 400, 'O código de pareamento direto está disponível apenas para instâncias Baileys.');
    return;
  }
  const pairRes = await requestBaileysPairingCode(conn, parsed.data.phone_number);
  res.status(pairRes.ok ? 200 : 400).json({ ...pairRes, connection: conn });
});

app.get('/api/whatsapp/connections/:id/status', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const conn = (db.whatsapp_connections || []).find((c) => c.id === req.params.id && c.company_id === companyId);
  if (!conn) {
    safeError(res, 404, 'Instância não encontrada.');
    return;
  }
  const stRes = conn.connection_mode === 'baileys'
    ? syncBaileysConnectionState(conn)
    : await syncEvolutionConnectionState(conn);
  res.json({ ...stRes, connection: conn });
});

app.post('/api/whatsapp/connections/:id/reconnect', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const conn = (db.whatsapp_connections || []).find((c) => c.id === req.params.id && c.company_id === companyId);
  if (!conn) {
    safeError(res, 404, 'Instância não encontrada.');
    return;
  }
  const recRes = conn.connection_mode === 'baileys'
    ? await restartBaileysSession(conn)
    : await restartEvolutionInstance(conn);
  res.status(recRes.ok ? 200 : 400).json({ ...recRes, connection: conn });
});

app.post('/api/whatsapp/connections/:id/logout', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const conn = (db.whatsapp_connections || []).find((c) => c.id === req.params.id && c.company_id === companyId);
  if (!conn) {
    safeError(res, 404, 'Instância não encontrada.');
    return;
  }
  const outRes = conn.connection_mode === 'baileys'
    ? await logoutBaileysSession(conn)
    : await logoutEvolutionInstance(conn);
  res.json({ ...outRes, connection: conn });
});

app.patch('/api/whatsapp/connections/:id', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    auto_reconnect: z.boolean().optional(),
    always_online: z.boolean().optional(),
    keepalive_interval_sec: z.number().int().min(20).max(300).optional(),
    business_name: z.string().trim().min(2).max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros de persistência inválidos.');
    return;
  }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const conn = (db.whatsapp_connections || []).find((c) => c.id === req.params.id && c.company_id === companyId);
  if (!conn) {
    safeError(res, 404, 'Instância não encontrada.');
    return;
  }
  if (parsed.data.auto_reconnect !== undefined) conn.auto_reconnect = parsed.data.auto_reconnect;
  if (parsed.data.always_online !== undefined) conn.always_online = parsed.data.always_online;
  if (parsed.data.keepalive_interval_sec !== undefined) conn.keepalive_interval_sec = parsed.data.keepalive_interval_sec;
  if (parsed.data.business_name !== undefined) conn.business_name = parsed.data.business_name;
  persistDb();
  res.json({ connection: conn });
});

app.delete('/api/whatsapp/connections/:id', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const target = (db.whatsapp_connections || []).find(
    (c) => c.id === req.params.id && c.company_id === companyId,
  );
  if (target && target.connection_mode === 'baileys') {
    await removeBaileysSession(target);
  }
  db.whatsapp_connections = (db.whatsapp_connections || []).filter(
    (c) => !(c.id === req.params.id && c.company_id === companyId),
  );
  persistDb();
  res.json({ ok: true });
});

app.get('/api/whatsapp/templates', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const templates = sortWhatsAppTemplates(
    (db.whatsapp_templates || []).filter((t) => t.company_id === companyId),
  );
  res.json({
    templates,
    stages: WHATSAPP_TEMPLATE_STAGES,
  });
});

app.post('/api/whatsapp/templates', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    label: z.string().trim().min(2).max(120).optional(),
    category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']).default('UTILITY'),
    stage: z.enum(WHATSAPP_TEMPLATE_STAGE_IDS).optional(),
    stage_order: z.number().int().min(1).max(99).optional(),
    active_for_agent: z.boolean().optional(),
    status: z.enum(['aprovado', 'pendente', 'rejeitado']).optional(),
    body_text: z.string().trim().min(10).max(2000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe um título/nome válido e o texto da resposta (mínimo 10 caracteres).');
    return;
  }
  const slug = slugifyTemplateName(parsed.data.name || parsed.data.label || '');
  if (slug.length < 3) {
    safeError(res, 400, 'Informe um identificador válido (mínimo 3 caracteres alfanuméricos).');
    return;
  }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  if (!db.whatsapp_templates) db.whatsapp_templates = [];
  const now = new Date().toISOString();
  const tpl = normalizeTemplate({
    id: `tpl-wa-${crypto.randomUUID().slice(0, 6)}`,
    company_id: companyId,
    connection_id: null,
    name: slug,
    label: parsed.data.label || slug.replace(/_/g, ' '),
    language: 'pt_BR',
    category: parsed.data.category,
    status: parsed.data.status || 'aprovado',
    stage: parsed.data.stage,
    stage_order: parsed.data.stage_order,
    active_for_agent: parsed.data.active_for_agent ?? true,
    body_text: parsed.data.body_text,
    variables: extractTemplateVariables(parsed.data.body_text),
    created_at: now,
    updated_at: now,
  });
  db.whatsapp_templates.push(tpl);
  persistDb();
  logActivity('whatsapp_template', tpl.id, 'criado', `Resposta rápida "${tpl.label}" (${tpl.name}) criada.`, req.user?.email || 'sistema');
  res.status(201).json({ template: tpl });
});

app.patch('/api/whatsapp/templates/:id', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    label: z.string().trim().min(2).max(120).optional(),
    category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']).optional(),
    stage: z.enum(WHATSAPP_TEMPLATE_STAGE_IDS).optional(),
    stage_order: z.number().int().min(1).max(99).optional(),
    active_for_agent: z.boolean().optional(),
    status: z.enum(['aprovado', 'pendente', 'rejeitado']).optional(),
    body_text: z.string().trim().min(10).max(2000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Dados inválidos para atualizar a resposta rápida (texto mínimo 10 caracteres).');
    return;
  }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  if (!db.whatsapp_templates) db.whatsapp_templates = [];
  const idx = db.whatsapp_templates.findIndex(
    (t) => t.id === req.params.id && t.company_id === companyId,
  );
  if (idx === -1) {
    safeError(res, 404, 'Resposta rápida não encontrada.');
    return;
  }
  const existing = db.whatsapp_templates[idx];
  const nextName = parsed.data.name ? slugifyTemplateName(parsed.data.name) : existing.name;
  if (nextName.length < 3) {
    safeError(res, 400, 'Identificador inválido (mínimo 3 caracteres alfanuméricos).');
    return;
  }
  const nextBody = parsed.data.body_text ?? existing.body_text;
  const updated = normalizeTemplate({
    ...existing,
    ...parsed.data,
    name: nextName,
    label: parsed.data.label ?? existing.label ?? nextName.replace(/_/g, ' '),
    body_text: nextBody,
    variables: extractTemplateVariables(nextBody),
    updated_at: new Date().toISOString(),
  });
  db.whatsapp_templates[idx] = updated;
  persistDb();
  logActivity('whatsapp_template', updated.id, 'editado', `Resposta rápida "${updated.label}" (${updated.name}) atualizada.`, req.user?.email || 'sistema');
  res.json({ template: updated });
});

app.delete('/api/whatsapp/templates/:id', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  if (!db.whatsapp_templates) db.whatsapp_templates = [];
  const target = db.whatsapp_templates.find(
    (t) => t.id === req.params.id && t.company_id === companyId,
  );
  if (!target) {
    safeError(res, 404, 'Resposta rápida não encontrada.');
    return;
  }
  db.whatsapp_templates = db.whatsapp_templates.filter(
    (t) => !(t.id === req.params.id && t.company_id === companyId),
  );
  persistDb();
  logActivity('whatsapp_template', target.id, 'excluido', `Resposta rápida "${target.label || target.name}" excluída.`, req.user?.email || 'sistema');
  res.json({ ok: true, deleted_id: target.id });
});

app.post('/api/whatsapp/templates/seed-playbook', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  if (!db.whatsapp_templates) db.whatsapp_templates = [];
  const existing = db.whatsapp_templates.filter((t) => t.company_id === companyId).map(normalizeTemplate);
  const existingNames = new Set(existing.map((t) => t.name));
  const defaults = buildDefaultCommercialPlaybook(companyId);
  const added = defaults.filter((d) => !existingNames.has(d.name));
  if (added.length > 0) {
    db.whatsapp_templates.push(...added);
    persistDb();
    logActivity('whatsapp_template', 'playbook', 'roteiro_carregado', `${added.length} resposta(s) padrão adicionada(s) ao roteiro comercial.`, req.user?.email || 'sistema');
  }
  const templates = sortWhatsAppTemplates(
    db.whatsapp_templates.filter((t) => t.company_id === companyId),
  );
  res.json({ added_count: added.length, templates, stages: WHATSAPP_TEMPLATE_STAGES });
});

app.get('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  await Promise.all([loadWhatsAppInboxFromSupabase(companyId), syncBridgesWithAbly(companyId)]);
  const filter = String(req.query.filter || '');
  const search = String(req.query.search || '').trim().toLowerCase();
  const searchDigits = search.replace(/\D/g, '');
  let list = db.conversations.filter((c) => isSameCompanyId(c.company_id, companyId));
  if (filter === 'nao_lidas') list = list.filter((c) => c.unread_count > 0);
  else if (filter === 'em_atendimento') list = list.filter((c) => c.status === 'ia_ativa' || c.status === 'humano');
  else if (filter === 'aguardando_resposta') list = list.filter((c) => c.sales_stage === 'Aguardando resposta' || c.status === 'aguardando_autorizacao');
  else if (filter === 'finalizadas') list = list.filter((c) => c.status === 'encerrada' || c.status === 'opt_out');
  if (search) {
    list = list.filter(
      (c) =>
        c.lead_name.toLowerCase().includes(search) ||
        c.whatsapp.toLowerCase().includes(search) ||
        (searchDigits.length >= 3 && c.whatsapp.replace(/\D/g, '').includes(searchDigits)),
    );
  }
  const aiProviders = db.ai_providers
    .filter((p) => p.provider === 'gemini' || p.provider === 'nvidia' || p.provider === 'zai')
    .map((p) => ({
      provider: p.provider,
      label: p.label,
      model: getResolvedProviderModel(p.provider, p.model),
      is_active: p.is_active,
      configured: isProviderConfigured(p.provider),
      model_presets: AI_PROVIDER_PRESET_MODELS[p.provider],
    }));
  res.json({
    conversations: [...list].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    whatsapp_configured: getWhatsAppEnvStatus().whatsapp_configured,
    sales_stages: ALLOWED_SALES_STAGES,
    env_status: getWhatsAppEnvStatus(),
    bridge_summary: getBridgeIntegrationPublicSummary(companyId),
    ai_providers: aiProviders,
  });
});

app.post('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded();
  const schema = z.object({
    bridge_id: z.string().trim().max(64).optional(),
    contact_id: z.string().trim().max(80).optional(),
    lead_id: z.string().trim().max(80).optional(),
    to_phone: z.string().trim().max(32).optional(),
    authorize_contact: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.contact_id && !parsed.data.lead_id && !parsed.data.to_phone)) {
    safeError(res, 400, 'Informe um contato, lead ou número WhatsApp válido para iniciar a conversa.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const result = await startOrFindConversation({
    companyId,
    bridgeId: parsed.data.bridge_id,
    contactId: parsed.data.contact_id,
    leadId: parsed.data.lead_id,
    toPhone: parsed.data.to_phone,
    actor: req.user?.full_name || 'Usuário',
    authorizeContact: parsed.data.authorize_contact,
  });
  if (!result.ok || !result.conversation) {
    safeError(res, result.statusCode || 400, result.error || 'Não foi possível iniciar a conversa.');
    return;
  }
  res.status(result.created ? 201 : 200).json({
    ok: true,
    created: Boolean(result.created),
    conversation: result.conversation,
  });
});

app.get('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  let conv = findConversationById(db.conversations, companyId, req.params.id);
  await loadWhatsAppInboxFromSupabase(companyId, !conv);
  conv = findConversationById(db.conversations, companyId, req.params.id);
  if (!conv) {
    conv = await loadConversationByIdFromSupabase(companyId, req.params.id);
  }
  if (!conv) {
    await syncBridgesWithAbly(companyId, { forceAbly: true });
    conv = findConversationById(db.conversations, companyId, req.params.id);
  }
  if (!conv) {
    safeError(res, 404, 'Conversa não encontrada.');
    return;
  }
  if (conv.unread_count > 0) {
    conv.unread_count = 0;
    persistDb();
    await persistConversationToSupabase(conv);
  }
  const lead = conv.lead_id
    ? findLeadById(db.leads, conv.lead_id) ||
      db.leads.find((l) => isSameConversationId(l.id, conv.lead_id)) ||
      null
    : null;
  const demo = conv.lead_id
    ? db.demonstrations.find((d) => isSameConversationId(d.lead_id, conv.lead_id)) || null
    : null;
  const proposal = conv.lead_id
    ? db.proposals.find((p) => isSameConversationId(p.lead_id, conv.lead_id)) || null
    : null;
  const rawMessages = filterMessagesByConversation(db.messages, conv.id).sort((a, b) =>
    a.created_at.localeCompare(b.created_at),
  );
  const deliveryRank: Record<string, number> = {
    pendente: 1,
    enviada: 2,
    entregue: 3,
    lida: 4,
    bloqueada: 5,
    falha: 5,
  };
  const messages: typeof rawMessages = [];
  for (const m of rawMessages) {
    const dupIdx = messages.findIndex((existing) => {
      if (isSameConversationId(existing.id, m.id)) return true;
      if (existing.command_id && m.command_id && existing.command_id === m.command_id) return true;
      if (
        existing.external_message_id &&
        m.external_message_id &&
        existing.external_message_id === m.external_message_id
      ) {
        return true;
      }
      if (
        existing.direction === 'outbound' &&
        m.direction === 'outbound' &&
        existing.sender_type === m.sender_type &&
        existing.body.trim() === m.body.trim() &&
        (existing.media_url || null) === (m.media_url || null)
      ) {
        const te = Date.parse(existing.created_at);
        const tm = Date.parse(m.created_at);
        if (Number.isFinite(te) && Number.isFinite(tm) && Math.abs(te - tm) <= 20_000) {
          return true;
        }
      }
      return false;
    });
    if (dupIdx === -1) {
      messages.push(m);
    } else {
      const existing = messages[dupIdx];
      const existingRank = deliveryRank[existing.delivery_status] || 0;
      const incomingRank = deliveryRank[m.delivery_status] || 0;
      const preferred = incomingRank >= existingRank ? m : existing;
      const secondary = preferred === m ? existing : m;
      messages[dupIdx] = {
        ...secondary,
        ...preferred,
        command_id: preferred.command_id || secondary.command_id || null,
        external_message_id: preferred.external_message_id || secondary.external_message_id || null,
      };
    }
  }
  const followUps = (db.sales_follow_ups || []).filter(
    (f) =>
      isSameCompanyId(f.company_id, companyId) &&
      (isSameConversationId(f.conversation_id, conv.id) ||
        (conv.lead_id && isSameConversationId(f.lead_id, conv.lead_id))),
  );
  res.json({ conversation: conv, lead, demo, proposal, messages, follow_ups: followUps });
});

app.post('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    body: z.string().trim().min(1).max(2000),
    sender_type: z.enum(['human', 'ai_agent']).default('human'),
    message_type: z.enum(['text', 'image', 'document', 'link', 'template']).default('text'),
    media_url: z.string().trim().url().optional(),
    template_name: z.string().trim().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Mensagem ou anexo inválido.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const db = loadDb();
  if (!findConversationById(db.conversations, companyId, req.params.id)) {
    await loadWhatsAppInboxFromSupabase(companyId, true);
    if (!findConversationById(loadDb().conversations, companyId, req.params.id)) {
      await loadConversationByIdFromSupabase(companyId, req.params.id);
    }
  }
  const result = await sendWhatsAppMessage({
    companyId,
    conversationId: req.params.id,
    senderType: parsed.data.sender_type,
    messageType: parsed.data.message_type,
    body: parsed.data.body,
    mediaUrl: parsed.data.media_url,
    templateName: parsed.data.template_name,
  });
  if (!result.ok && result.statusCode) {
    safeError(res, result.statusCode, result.error || 'Envio bloqueado.');
    return;
  }
  res.status(result.ok ? 201 : 502).json({
    message: result.message,
    conversation: result.conversation,
    delivery_status: result.delivery_status,
    external_api_sent: result.external_api_sent,
    warning: result.error || null,
  });
});

app.patch('/api/conversations/:id/status', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    status: z.enum(['aguardando_autorizacao', 'ia_ativa', 'humano', 'pausada', 'encerrada', 'opt_out']).optional(),
    sales_stage: z.string().trim().max(80).optional(),
    agent_enabled: z.boolean().optional(),
    auto_messages_paused: z.boolean().optional(),
    ai_provider: z.enum(['auto', 'gemini', 'nvidia', 'zai']).optional(),
    ai_model: z.string().trim().max(120).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Status inválido.');
    return;
  }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  let conv = findConversationById(db.conversations, companyId, req.params.id);
  if (!conv) {
    await loadWhatsAppInboxFromSupabase(companyId, true);
    conv = findConversationById(loadDb().conversations, companyId, req.params.id);
  }
  if (!conv) {
    conv = await loadConversationByIdFromSupabase(companyId, req.params.id);
  }
  if (!conv) {
    safeError(res, 404, 'Conversa não encontrada.');
    return;
  }
  if (parsed.data.status) conv.status = parsed.data.status;
  if (parsed.data.sales_stage) conv.sales_stage = parsed.data.sales_stage;
  if (parsed.data.agent_enabled !== undefined) conv.agent_enabled = parsed.data.agent_enabled;
  if (parsed.data.auto_messages_paused !== undefined) conv.auto_messages_paused = parsed.data.auto_messages_paused;
  if (parsed.data.ai_provider !== undefined) {
    conv.ai_provider = parsed.data.ai_provider;
    if (parsed.data.ai_provider === 'auto' && parsed.data.ai_model === undefined) {
      conv.ai_model = null;
    }
  }
  if (parsed.data.ai_model !== undefined) {
    conv.ai_model = parsed.data.ai_model || null;
  }

  if (parsed.data.status === 'humano') {
    conv.agent_enabled = false;
  } else if (parsed.data.status === 'ia_ativa') {
    conv.agent_enabled = true;
    conv.auto_messages_paused = false;
  } else if (parsed.data.status === 'opt_out') {
    conv.consent_status = 'revogado';
    conv.agent_enabled = false;
    conv.auto_messages_paused = true;
    if (!isSuppressed(conv.whatsapp)) {
      db.suppression_list.unshift({
        id: `sup-${crypto.randomUUID().slice(0, 8)}`,
        identifier: conv.whatsapp,
        channel: 'whatsapp',
        reason: 'Opt-out registrado na Central de WhatsApp',
        created_at: new Date().toISOString(),
      });
    }
  }
  conv.updated_at = new Date().toISOString();
  persistDb();
  await persistConversationToSupabase(conv);
  logActivity('conversations', conv.id, 'status', `Atendimento de ${conv.lead_name} alterado para "${conv.status}"`, req.user?.full_name || 'Usuário');
  res.json({ conversation: conv });
});

app.get('/api/follow-ups', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  res.json({ follow_ups: (db.sales_follow_ups || []).filter((f) => isSameCompanyId(f.company_id, companyId)) });
});

app.post('/api/follow-ups', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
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
    message_hint: z.string().trim().max(400).default(''),
    template_name: z.string().trim().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Dados do acompanhamento inválidos.');
    return;
  }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const lead = db.leads.find((l) => l.id === parsed.data.lead_id && !l.deleted_at);
  if (!lead) {
    safeError(res, 404, 'Lead não encontrado.');
    return;
  }
  if (!db.sales_follow_ups) db.sales_follow_ups = [];
  const blocked = lead.consent_status !== 'autorizado';
  const fu = {
    id: `fu-${crypto.randomUUID().slice(0, 8)}`,
    company_id: companyId,
    lead_id: lead.id,
    lead_name: lead.company_name,
    conversation_id: parsed.data.conversation_id || null,
    follow_up_type: parsed.data.follow_up_type,
    scheduled_for: parsed.data.scheduled_for,
    message_hint: parsed.data.message_hint,
    template_name: parsed.data.template_name,
    status: blocked ? ('bloqueado_conformidade' as const) : ('agendado' as const),
    block_reason: blocked ? 'Lead sem consentimento autorizado para envio proativo.' : null,
    created_by: req.user?.full_name || 'Usuário',
    created_at: new Date().toISOString(),
    executed_at: null,
  };
  db.sales_follow_ups.unshift(fu);
  persistDb();
  res.status(201).json({ follow_up: fu });
});

app.get('/api/handoffs', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  res.json({ handoffs: (db.human_handoffs || []).filter((h) => h.company_id === companyId) });
});

app.patch('/api/handoffs/:id', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({ status: z.enum(['aberto', 'assumido', 'resolvido']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Status inválido.');
    return;
  }
  const db = loadDb();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const h = (db.human_handoffs || []).find((x) => x.id === req.params.id && x.company_id === companyId);
  if (!h) {
    safeError(res, 404, 'Solicitação não encontrada.');
    return;
  }
  h.status = parsed.data.status;
  if (parsed.data.status === 'assumido') h.assigned_to = req.user?.full_name || 'Equipe';
  if (parsed.data.status === 'resolvido') h.resolved_at = new Date().toISOString();
  persistDb();
  res.json({ handoff: h });
});

// Webhook Evolution API (QR Code, status de conexão persistente, mensagens e opt-out)
app.post('/api/webhooks/evolution', async (req, res) => {
  const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;
  if (!verifyEvolutionWebhook(req.headers, queryToken)) {
    res.sendStatus(401);
    return;
  }
  try {
    const stats = await processEvolutionWebhookPayload(req.body);
    res.status(200).json({ ok: true, ...stats });
  } catch (err) {
    console.error('Erro ao processar webhook Evolution API:', err);
    res.sendStatus(500);
  }
});

// ============================================================================
// INTEGRAÇÃO WHATSAPP BRIDGE LOCAL (BAILEYS WINDOWS + ABLY REALTIME)
// ============================================================================
app.get('/api/integrations/whatsapp/bridges', requireAuth, async (req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded();
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  await syncBridgesWithAbly(companyId, { forceAbly: req.query.sync === '1' });
  const summary = getBridgeIntegrationPublicSummary(companyId);
  res.json({
    ...summary,
    events_webhook_url: `${process.env.APP_URL ? process.env.APP_URL.replace(/\/+$/, '') : ''}/api/integrations/whatsapp/events`,
  });
});

app.get('/api/integrations/whatsapp/bridge-config', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded(true);
  res.json(getBridgePublicRuntimeConfig());
});

app.put('/api/integrations/whatsapp/bridge-config', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const allowedSet = new Set<string>(BRIDGE_RUNTIME_CONFIG_KEYS);
  const schema = z.object({
    values: z.record(z.string(), z.string()),
    test_after_save: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Envie um objeto "values" com as credenciais Ably/Bridge em texto.');
    return;
  }

  const filteredValues: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.data.values)) {
    if (!allowedSet.has(k)) {
      safeError(res, 400, `Chave não permitida neste endpoint: ${k}.`);
      return;
    }
    filteredValues[k] = v;
  }

  const actor = req.user?.full_name || 'Administrador';
  const result = await saveRuntimeConfigValues(filteredValues, actor);
  if (!result.ok) {
    safeError(res, 400, result.error);
    return;
  }

  // Sincroniza identificador/canais no registro do Bridge caso informados
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const nextBridgeId = (filteredValues.WHATSAPP_BRIDGE_ID || process.env.WHATSAPP_BRIDGE_ID || 'empresa-principal').trim();
  const nextCmdChannel = filteredValues.WHATSAPP_COMMAND_CHANNEL?.trim();
  const nextEvtChannel = filteredValues.WHATSAPP_EVENT_CHANNEL?.trim();
  if (nextBridgeId && (filteredValues.WHATSAPP_BRIDGE_ID || nextCmdChannel || nextEvtChannel)) {
    registerOrUpdateBridge({
      companyId,
      bridge_id: nextBridgeId,
      ...(nextCmdChannel ? { command_channel: nextCmdChannel } : {}),
      ...(nextEvtChannel ? { event_channel: nextEvtChannel } : {}),
    });
  }

  if (result.updatedKeys.length > 0) {
    logActivity(
      'whatsapp_bridge',
      'ably_runtime_config',
      'atualizacao_ably_banco',
      `Configuração Ably/Bridge salva no banco: ${result.updatedKeys.join(', ')}`,
      actor,
    );
  }

  let ablyTest: { ok: boolean; app_id?: string; statusCode?: number; message: string } | null = null;
  if (parsed.data.test_after_save && (process.env.ABLY_API_KEY || '').trim()) {
    ablyTest = await verifyAblyApiKey();
  }

  res.json({
    ok: true,
    updated_keys: result.updatedKeys,
    supabase_saved: result.supabaseSaved,
    warning: result.warning || null,
    config: getBridgePublicRuntimeConfig(),
    summary: getBridgeIntegrationPublicSummary(companyId),
    ably_test: ablyTest,
  });
});

app.delete('/api/integrations/whatsapp/bridge-config/:key', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const key = String(req.params.key || '').trim();
  if (!new Set<string>(BRIDGE_RUNTIME_CONFIG_KEYS).has(key)) {
    safeError(res, 400, 'Chave inválida para configuração Ably/Bridge.');
    return;
  }
  const result = await deleteRuntimeConfigKey(key);
  if (!result.ok) {
    safeError(res, 400, result.error);
    return;
  }
  logActivity(
    'whatsapp_bridge',
    'ably_runtime_config',
    'remocao_ably_banco',
    `Credencial Ably/Bridge removida do banco: ${key}`,
    req.user?.full_name || 'Administrador',
  );
  res.json({
    ok: true,
    supabase_deleted: result.supabaseDeleted,
    warning: result.warning || null,
    config: getBridgePublicRuntimeConfig(),
  });
});

app.post('/api/integrations/whatsapp/ably-test', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded(true);
  const testResult = await verifyAblyApiKey();
  res.status(testResult.ok ? 200 : 400).json(testResult);
});

app.post('/api/integrations/whatsapp/bridges', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    bridge_id: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/, 'Use apenas letras, números, hífen ou underline.'),
    name: z.string().trim().min(2).max(120).optional(),
    command_channel: z.string().trim().max(160).optional(),
    event_channel: z.string().trim().max(160).optional(),
    heartbeat_ttl_sec: z.number().int().min(30).max(86_400).optional(),
    phone_number: z.string().trim().max(30).optional(),
    persistent_external: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, parsed.error.issues[0]?.message || 'Dados inválidos para cadastrar Bridge.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  await loadBridgesFromSupabase(companyId);
  const bridge = registerOrUpdateBridge({ companyId, ...parsed.data });
  logActivity(
    'whatsapp_bridge',
    bridge.bridge_id,
    'bridge_salvo',
    `Bridge "${bridge.bridge_id}" configurado no ERP.`,
    req.user?.full_name || 'Usuário',
  );
  res.status(201).json({ bridge });
});

app.patch('/api/integrations/whatsapp/bridges/:bridgeId', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(120).optional(),
    command_channel: z.string().trim().max(160).optional(),
    event_channel: z.string().trim().max(160).optional(),
    heartbeat_ttl_sec: z.number().int().min(30).max(86_400).optional(),
    phone_number: z.string().trim().max(30).optional(),
    persistent_external: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros inválidos para atualização do Bridge.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  await loadBridgesFromSupabase(companyId);
  const bridge = registerOrUpdateBridge({
    companyId,
    bridge_id: req.params.bridgeId,
    ...parsed.data,
  });
  res.json({ bridge });
});

app.delete('/api/integrations/whatsapp/bridges/:bridgeId', requireAuth, (req: AuthRequest, res) => {
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const removed = deleteBridgeRecord(companyId, req.params.bridgeId);
  if (!removed) {
    safeError(res, 404, 'Bridge não encontrado.');
    return;
  }
  logActivity(
    'whatsapp_bridge',
    req.params.bridgeId,
    'bridge_removido',
    `Bridge "${req.params.bridgeId}" removido do ERP.`,
    req.user?.full_name || 'Usuário',
  );
  res.json({ ok: true });
});

app.post('/api/integrations/whatsapp/bridges/:bridgeId/command', requireAuth, async (req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded();
  const schema = z.object({
    action: z.enum(['ping', 'get_status', 'reconnect', 'request_qr']).default('ping'),
    payload: z.record(z.string(), z.unknown()).optional().default({}),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Ação de comando inválida.');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  await loadBridgesFromSupabase(companyId);
  const result = await dispatchBridgeCommand({
    companyId,
    bridgeId: req.params.bridgeId,
    action: parsed.data.action,
    payload: parsed.data.payload,
    allowWhenOffline: true,
    actor: req.user?.full_name || 'Usuário',
  });
  res.status(result.ok ? 200 : 502).json(result);
});

app.post('/api/integrations/whatsapp/bridges/:bridgeId/diagnose', requireAuth, async (req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded(true);
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const diag = await diagnoseBridgeAblyConnection(companyId, req.params.bridgeId);
  const summary = getBridgeIntegrationPublicSummary(companyId);
  res.json({
    ok: diag.diagnostic.ok,
    diagnostic: diag.diagnostic,
    bridge: diag.bridge,
    summary,
  });
});

app.get('/api/integrations/whatsapp/commands', requireAuth, async (req: AuthRequest, res) => {
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  await syncBridgesWithAbly(companyId);
  const db = loadDb();
  const bridgeId = String(req.query.bridge_id || '').trim();
  const commands = (db.whatsapp_commands || [])
    .filter((c) => c.company_id === companyId && (!bridgeId || c.bridge_id === bridgeId))
    .slice(0, 60);
  res.json({ commands });
});

app.post('/api/integrations/whatsapp/commands/:commandId/retry', requireAuth, async (req: AuthRequest, res) => {
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const result = await retryBridgeCommand(
    companyId,
    req.params.commandId,
    req.user?.full_name || 'Usuário',
  );
  res.status(result.ok ? 200 : 400).json(result);
});

app.get('/api/integrations/whatsapp/contacts', requireAuth, async (req: AuthRequest, res) => {
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  await loadWhatsAppInboxFromSupabase(companyId);
  const search = String(req.query.search || '');
  res.json({ contacts: listUnifiedWhatsAppContacts(companyId, search) });
});

app.post('/api/integrations/whatsapp/send', requireAuth, async (req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded();
  const schema = z.object({
    bridge_id: z.string().trim().max(64).optional(),
    conversation_id: z.string().trim().max(80).optional(),
    contact_id: z.string().trim().max(80).optional(),
    lead_id: z.string().trim().max(80).optional(),
    to_phone: z.string().trim().max(32).optional(),
    text: z.string().trim().min(1).max(2000),
    message_type: z.enum(['text', 'image', 'document', 'link', 'template']).default('text'),
    media_url: z.string().trim().url().optional(),
    template_name: z.string().trim().max(80).optional(),
    sender_type: z.enum(['human', 'ai_agent']).default('human'),
    idempotency_key: z.string().trim().max(80).optional(),
    authorize_contact: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe o destinatário (conversa, contato, lead ou telefone) e o texto da mensagem.');
    return;
  }
  if (!parsed.data.conversation_id && !parsed.data.contact_id && !parsed.data.lead_id && !parsed.data.to_phone) {
    safeError(res, 400, 'Informe ao menos um destinatário (conversation_id, contact_id, lead_id ou to_phone).');
    return;
  }
  const companyId = req.user?.company_id || DEFAULT_COMPANY_ID;
  const result = await sendMessageViaBridge({
    companyId,
    bridgeId: parsed.data.bridge_id,
    conversationId: parsed.data.conversation_id,
    contactId: parsed.data.contact_id,
    leadId: parsed.data.lead_id,
    toPhone: parsed.data.to_phone,
    text: parsed.data.text,
    messageType: parsed.data.message_type,
    mediaUrl: parsed.data.media_url,
    templateName: parsed.data.template_name,
    senderType: parsed.data.sender_type,
    actor: req.user?.full_name || 'Usuário',
    idempotencyKey: parsed.data.idempotency_key,
    authorizeContact: parsed.data.authorize_contact,
  });

  if (!result.ok && result.statusCode && result.statusCode < 500) {
    safeError(res, result.statusCode, result.error || 'Envio não autorizado ou inválido.');
    return;
  }

  res.status(result.ok ? 201 : 502).json({
    ok: result.ok,
    message: result.message,
    conversation: result.conversation,
    command: result.command,
    delivery_status: result.delivery_status,
    error: result.error || null,
  });
});

// Endpoint HTTPS autenticado para recebimento de eventos do Bridge local (compatível com Vercel Serverless)
app.post('/api/integrations/whatsapp/events', async (req: Request & { rawBody?: Buffer }, res) => {
  await ensureRuntimeConfigLoaded();
  const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body || {});
  const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const auth = verifyBridgeWebhookAuth({
    rawBody,
    headers: req.headers,
    bodyTimestamp: bodyObj.timestamp ?? bodyObj.createdAt,
  });

  if (!auth.valid) {
    safeError(res, auth.statusCode || 401, auth.error || 'Autenticação do Bridge inválida.');
    return;
  }

  const result = await (async () => {
    await loadBridgesFromSupabase(DEFAULT_COMPANY_ID);
    return processBridgeWebhookEvent(req.body, req.headers);
  })();
  res.status(result.statusCode).json(result);
});

// ============================================================================
// VENDAS, PROPOSTAS, PEDIDOS, PAGAMENTOS (Pix + Mercado Pago + MCP) E CLIENTES
// ============================================================================
function resolveRequestOrigin(req: Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  if (!host || !/^[a-zA-Z0-9._:-]+$/.test(host)) return '';
  return `${proto === 'http' ? 'http' : 'https'}://${host}`;
}

app.get('/api/commerce', requireAuth, (_req, res) => {
  const db = loadDb();
  const pixSettings = getPixSettings();
  res.json({
    proposals: db.proposals,
    orders: db.orders,
    payments: db.payments,
    clients: db.clients,
    pix_settings: pixSettings,
    pix_message_preview: formatPixCustomerMessage(pixSettings),
    mercadopago: getMercadoPagoPublicStatus(),
  });
});

app.get('/api/payments/settings', requireAuth, (_req, res) => {
  const pixSettings = getPixSettings();
  res.json({
    pix_settings: pixSettings,
    pix_message_preview: formatPixCustomerMessage(pixSettings),
    mercadopago: getMercadoPagoPublicStatus(),
  });
});

app.put('/api/payments/pix', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    pix_key_type: z.enum(['', 'cpf', 'cnpj', 'email', 'telefone', 'aleatoria']).optional(),
    pix_key: z.string().trim().max(140),
    pix_receiver_name: z.string().trim().max(120).optional(),
    pix_instructions: z.string().trim().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Verifique os dados da Chave Pix informada.');
    return;
  }
  const updated = updatePixSettings(
    {
      pix_key_type: parsed.data.pix_key_type,
      pix_key: parsed.data.pix_key,
      pix_receiver_name: parsed.data.pix_receiver_name,
      pix_instructions: parsed.data.pix_instructions,
    },
    req.user?.full_name || 'Usuário',
  );
  res.json({
    ok: true,
    pix_settings: updated,
    pix_message_preview: formatPixCustomerMessage(updated),
  });
});

app.put('/api/payments/mercadopago/config', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    access_token: z.string().trim().max(300).optional(),
    client_id: z.string().trim().max(120).optional(),
    client_secret: z.string().trim().max(240).optional(),
    refresh_token: z.string().trim().max(300).optional(),
    webhook_secret: z.string().trim().max(240).optional(),
    mcp_url: z.string().trim().max(240).optional(),
    sandbox: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros de configuração do Mercado Pago inválidos.');
    return;
  }

  const values: Record<string, string> = {};
  if (parsed.data.access_token) values.MERCADOPAGO_ACCESS_TOKEN = parsed.data.access_token;
  if (parsed.data.client_id) values.MERCADOPAGO_CLIENT_ID = parsed.data.client_id;
  if (parsed.data.client_secret) values.MERCADOPAGO_CLIENT_SECRET = parsed.data.client_secret;
  if (parsed.data.refresh_token) values.MERCADOPAGO_REFRESH_TOKEN = parsed.data.refresh_token;
  if (parsed.data.webhook_secret) values.MERCADOPAGO_WEBHOOK_SECRET = parsed.data.webhook_secret;
  if (parsed.data.mcp_url !== undefined) {
    values.MERCADOPAGO_MCP_URL = sanitizeMercadoPagoMcpUrl(parsed.data.mcp_url);
  }
  if (parsed.data.sandbox !== undefined) {
    values.MERCADOPAGO_SANDBOX = parsed.data.sandbox ? 'true' : 'false';
  }

  if (Object.keys(values).length === 0) {
    res.json({ ok: true, mercadopago: getMercadoPagoPublicStatus() });
    return;
  }

  const saveRes = await saveRuntimeConfigValues(values, req.user?.full_name || 'Administrador');
  if (!saveRes.ok) {
    safeError(res, 400, saveRes.error || 'Falha ao salvar configuração do Mercado Pago.');
    return;
  }

  logActivity(
    'payments',
    'mercadopago',
    'config_mp',
    `Configurações do Mercado Pago atualizadas (${saveRes.updatedKeys.join(', ')})`,
    req.user?.full_name || 'Administrador',
  );

  res.json({
    ok: true,
    supabase_saved: saveRes.supabaseSaved,
    warning: saveRes.warning || null,
    mercadopago: getMercadoPagoPublicStatus(),
  });
});

app.post('/api/payments/mercadopago/oauth-token', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    grant_type: z.enum(['refresh_token', 'client_credentials', 'authorization_code']).optional(),
    code: z.string().trim().max(300).optional(),
    redirect_uri: z.string().trim().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    safeError(res, 400, 'Parâmetros OAuth inválidos.');
    return;
  }
  try {
    const result = await exchangeOrRefreshMercadoPagoToken({
      grant_type: parsed.data.grant_type,
      code: parsed.data.code,
      redirect_uri: parsed.data.redirect_uri,
      actor: req.user?.full_name || 'Administrador',
    });
    res.json({
      ...result,
      mercadopago: getMercadoPagoPublicStatus(),
    });
  } catch (err: unknown) {
    safeError(res, 400, err instanceof Error ? err.message : 'Erro ao obter token OAuth no Mercado Pago.');
  }
});

app.post('/api/payments/mercadopago/checkout', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    order_id: z.string().trim().max(80).optional(),
    order_number: z.string().trim().max(80).optional(),
    proposal_id: z.string().trim().max(80).optional(),
    lead_id: z.string().trim().max(80).optional(),
    title: z.string().trim().max(180).optional(),
    description: z.string().trim().max(240).optional(),
    amount: z.number().positive().max(500000).optional(),
    payer_email: z.string().trim().max(160).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    safeError(res, 400, 'Dados inválidos para gerar checkout externo no Mercado Pago.');
    return;
  }
  try {
    const result = await createMercadoPagoCheckout({
      orderIdOrNumber: parsed.data.order_id || parsed.data.order_number,
      proposalId: parsed.data.proposal_id,
      leadId: parsed.data.lead_id,
      title: parsed.data.title,
      description: parsed.data.description,
      amount: parsed.data.amount,
      payerEmail: parsed.data.payer_email,
      appOrigin: resolveRequestOrigin(req),
      actor: req.user?.full_name || 'Usuário',
    });
    res.status(201).json(result);
  } catch (err: unknown) {
    safeError(res, 400, err instanceof Error ? err.message : 'Falha ao criar checkout no Mercado Pago.');
  }
});

app.post('/api/payments/mercadopago/check', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    payment_id: z.string().trim().max(80).optional(),
    order_id: z.string().trim().max(80).optional(),
    order_number: z.string().trim().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    safeError(res, 400, 'Informe payment_id ou pedido para consulta no Mercado Pago.');
    return;
  }
  try {
    const result = await verifyMercadoPagoPayment({
      paymentId: parsed.data.payment_id,
      orderIdOrNumber: parsed.data.order_id || parsed.data.order_number,
      actor: req.user?.full_name || 'Consulta Mercado Pago',
    });
    res.json(result);
  } catch (err: unknown) {
    safeError(res, 400, err instanceof Error ? err.message : 'Erro ao consultar pagamento no Mercado Pago.');
  }
});

app.get('/api/payments/mercadopago/mcp/tools', requireAuth, async (_req, res) => {
  try {
    const result = await listMercadoPagoMcpTools();
    res.json(result);
  } catch (err: unknown) {
    safeError(res, 400, err instanceof Error ? err.message : 'Erro ao conectar no MCP do Mercado Pago.');
  }
});

app.post('/api/payments/mercadopago/mcp/call', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    tool_name: z.string().trim().min(1).max(120),
    arguments: z.record(z.string(), z.unknown()).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    safeError(res, 400, 'Informe tool_name e arguments válidos para o MCP do Mercado Pago.');
    return;
  }
  try {
    const result = await callMercadoPagoMcpTool(parsed.data.tool_name, parsed.data.arguments || {});
    logActivity(
      'payments',
      'mercadopago_mcp',
      'mcp_call',
      `Ferramenta MCP Mercado Pago executada: ${parsed.data.tool_name}`,
      req.user?.full_name || 'Usuário',
    );
    res.json(result);
  } catch (err: unknown) {
    safeError(res, 400, err instanceof Error ? err.message : 'Erro ao executar ferramenta no MCP do Mercado Pago.');
  }
});

app.post('/api/proposals', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    lead_id: z.string().min(1),
    demonstration_id: z.string().nullable().optional(),
    title: z.string().trim().min(4).max(160),
    setup_fee: z.number().min(0).max(100000),
    hosting_fee: z.number().min(0).max(10000),
    domain_fee: z.number().min(0).max(10000),
    maintenance_fee: z.number().min(0).max(10000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Verifique os valores e título da proposta.');
    return;
  }
  const db = loadDb();
  const lead = db.leads.find((l) => l.id === parsed.data.lead_id && !l.deleted_at);
  if (!lead) {
    safeError(res, 404, 'Lead não encontrado.');
    return;
  }
  const total_initial = Number(
    (
      parsed.data.setup_fee +
      parsed.data.hosting_fee +
      parsed.data.domain_fee +
      parsed.data.maintenance_fee
    ).toFixed(2),
  );
  const prop = {
    id: `prop-${crypto.randomUUID().slice(0, 8)}`,
    lead_id: lead.id,
    lead_name: lead.company_name,
    demonstration_id: parsed.data.demonstration_id || null,
    title: parsed.data.title,
    setup_fee: parsed.data.setup_fee,
    hosting_fee: parsed.data.hosting_fee,
    domain_fee: parsed.data.domain_fee,
    maintenance_fee: parsed.data.maintenance_fee,
    total_initial,
    status: 'enviada' as const,
    valid_until: new Date(Date.now() + 10 * 86_400_000).toISOString(),
    created_at: new Date().toISOString(),
  };
  db.proposals.unshift(prop);
  lead.status = 'proposta_enviada';
  lead.updated_at = prop.created_at;
  persistDb();
  logActivity('proposals', prop.id, 'criacao', `Proposta criada para ${lead.company_name} (R$ ${total_initial.toFixed(2)})`, req.user?.full_name || 'Usuário');
  res.status(201).json({ proposal: prop });
});

app.post('/api/orders/from-proposal', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    proposal_id: z.string().min(1),
    generate_mercadopago_checkout: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Proposta inválida.');
    return;
  }
  const db = loadDb();
  const prop = db.proposals.find((p) => p.id === parsed.data.proposal_id);
  if (!prop) {
    safeError(res, 404, 'Proposta não encontrada.');
    return;
  }
  const num = `PED-${new Date().getFullYear()}-${String(db.orders.length + 1).padStart(3, '0')}`;
  const order = {
    id: `ord-${crypto.randomUUID().slice(0, 8)}`,
    order_number: num,
    proposal_id: prop.id,
    lead_id: prop.lead_id,
    lead_name: prop.lead_name,
    client_id: null,
    amount: prop.total_initial,
    status: 'aguardando_pagamento' as const,
    checkout_url: '',
    provider: 'manual',
    external_preference_id: null,
    contract_accepted_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  db.orders.unshift(order);
  prop.status = 'aceita';
  persistDb();
  logActivity('orders', order.id, 'criacao', `Pedido ${order.order_number} gerado (aguardando pagamento)`, req.user?.full_name || 'Usuário');

  let checkoutWarning: string | null = null;
  const mpStatus = getMercadoPagoPublicStatus();
  const shouldCreateMpCheckout =
    parsed.data.generate_mercadopago_checkout === true ||
    (parsed.data.generate_mercadopago_checkout !== false && (mpStatus.api_configured || mpStatus.oauth_configured));

  if (shouldCreateMpCheckout) {
    try {
      await createMercadoPagoCheckout({
        orderIdOrNumber: order.id,
        title: prop.title,
        appOrigin: resolveRequestOrigin(req),
        actor: req.user?.full_name || 'Usuário',
      });
    } catch (err: unknown) {
      checkoutWarning = err instanceof Error ? err.message : 'Checkout Mercado Pago não gerado automaticamente.';
    }
  }

  res.status(201).json({ order, checkout_warning: checkoutWarning });
});

// Webhook oficial do Mercado Pago (verifica assinatura opcional + confirma diretamente na API /v1/payments/{id})
app.post('/api/webhooks/mercadopago', async (req: Request & { rawBody?: Buffer }, res) => {
  if (!verifyMercadoPagoWebhookSignature(req)) {
    safeError(res, 401, 'Assinatura x-signature do Mercado Pago inválida.');
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const dataObj = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : {};
  const topic = String(body.type || body.topic || req.query?.topic || req.query?.type || '').toLowerCase();
  const paymentId = String(req.query?.['data.id'] || dataObj.id || req.query?.id || '').trim();

  if (!paymentId || (topic && !topic.includes('payment'))) {
    res.json({ ok: true, ignored: true });
    return;
  }

  try {
    const result = await verifyMercadoPagoPayment({
      paymentId,
      actor: 'Webhook Mercado Pago',
    });
    res.json({
      ok: true,
      found: result.found,
      confirmed: result.confirmed,
      duplicate: result.duplicate,
      mp_status: result.mp_status,
    });
  } catch (err: unknown) {
    safeError(res, 502, err instanceof Error ? err.message : 'Erro ao consultar pagamento no Mercado Pago.');
  }
});

// Webhook seguro de pagamentos (NÃO marca pedido pago por simples retorno do navegador)
app.post('/api/webhooks/payments', (req: Request & { rawBody?: Buffer }, res) => {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) {
    safeError(res, 503, 'PAYMENT_WEBHOOK_SECRET não configurado no servidor.');
    return;
  }
  const sigHeader = String(req.headers['x-webhook-signature'] || '');
  const expected = crypto
    .createHmac('sha256', secret)
    .update(req.rawBody || Buffer.from(''))
    .digest('hex');
  const sigBuf = Buffer.from(sigHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    safeError(res, 401, 'Assinatura de webhook inválida.');
    return;
  }

  const schema = z.object({
    order_number: z.string().min(1),
    external_payment_id: z.string().min(1),
    idempotency_key: z.string().min(1),
    method: z.enum(['pix', 'cartao', 'boleto']),
    amount: z.number().positive(),
    event: z.enum(['payment.confirmed', 'payment.failed', 'payment.refunded']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Payload de pagamento inválido.');
    return;
  }
  const db = loadDb();
  const order = db.orders.find((o) => o.order_number === parsed.data.order_number);
  if (!order) {
    safeError(res, 404, 'Pedido não encontrado.');
    return;
  }
  const applied = applyConfirmedOrderPayment({
    order,
    provider: 'webhook_gateway',
    externalPaymentId: parsed.data.external_payment_id,
    idempotencyKey: parsed.data.idempotency_key,
    method: parsed.data.method,
    amount: parsed.data.amount,
    status: parsed.data.event === 'payment.confirmed' ? 'confirmado' : 'falha',
    actor: 'Webhook HMAC',
  });
  res.json({ ok: true, duplicate: applied.duplicate, payment: applied.payment });
});

// ============================================================================
// HOSPEDAGEM, HOSTINGER & SUPORTE
// ============================================================================
app.get('/api/hosting', requireAuth, (_req, res) => {
  const db = loadDb();
  res.json({
    sites: db.hosting_sites,
    tickets: db.tickets,
    sftp_configured: Boolean(process.env.HOSTINGER_SFTP_HOST && process.env.HOSTINGER_SFTP_USER),
  });
});

app.post('/api/hosting', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    site_name: z.string().trim().min(2).max(120),
    client_name: z.string().trim().min(2).max(120),
    hostname: z.string().trim().min(4).max(180),
    domain_type: z.enum(['principal', 'subdominio', 'demonstracao']),
    deploy_mode: z.enum(['sftp', 'ftp', 'manual']),
    remote_path: z.string().trim().max(200).optional().default('/public_html/'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe os dados do domínio e hospedagem corretamente.');
    return;
  }
  const db = loadDb();
  const site = {
    id: `host-${crypto.randomUUID().slice(0, 8)}`,
    client_id: null,
    ...parsed.data,
    provider: 'Hostinger',
    status: 'preparando' as const,
    dns_verified: false,
    ssl_status: 'pendente' as const,
    last_deploy_at: null,
    last_backup_at: null,
    created_at: new Date().toISOString(),
  };
  db.hosting_sites.unshift(site);
  persistDb();
  logActivity('hosting', site.id, 'criacao', `Site registrado na Hostinger: ${site.hostname}`, req.user?.full_name || 'Usuário');
  res.status(201).json({ site });
});

app.patch('/api/hosting/:id', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const site = db.hosting_sites.find((s) => s.id === req.params.id);
  if (!site) {
    safeError(res, 404, 'Site não encontrado.');
    return;
  }
  const schema = z.object({
    status: z.enum(['preparando', 'publicado', 'manutencao', 'expirado', 'erro']).optional(),
    dns_verified: z.boolean().optional(),
    ssl_status: z.enum(['pendente', 'ativo', 'expirando', 'erro']).optional(),
    action: z.enum(['registrar_backup', 'registrar_deploy']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Atualização inválida.');
    return;
  }
  const now = new Date().toISOString();
  if (parsed.data.status) site.status = parsed.data.status;
  if (parsed.data.dns_verified !== undefined) site.dns_verified = parsed.data.dns_verified;
  if (parsed.data.ssl_status) site.ssl_status = parsed.data.ssl_status;
  if (parsed.data.action === 'registrar_backup') site.last_backup_at = now;
  if (parsed.data.action === 'registrar_deploy') {
    site.last_deploy_at = now;
    site.status = 'publicado';
  }
  persistDb();
  res.json({ site });
});

app.post('/api/tickets', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    client_name: z.string().trim().min(2).max(120),
    subject: z.string().trim().min(4).max(200),
    priority: z.enum(['baixa', 'media', 'alta', 'urgente']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Dados inválidos para chamado.');
    return;
  }
  const db = loadDb();
  const ticket = {
    id: `tkt-${crypto.randomUUID().slice(0, 8)}`,
    ...parsed.data,
    status: 'aberto' as const,
    created_at: new Date().toISOString(),
  };
  db.tickets.unshift(ticket);
  persistDb();
  res.status(201).json({ ticket });
});

// ============================================================================
// AUTOMAÇÃO 24H, FILAS, AGENDADOR E CONFIGURAÇÕES
// ============================================================================
app.get('/api/automation', requireAuth, (req, res) => {
  const db = loadDb();
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  const origin = host ? `${proto}://${host}` : process.env.APP_URL || '';
  const resolvedDemoDomain = resolveDemoBaseUrl(db.system_settings.default_demo_domain, origin);
  res.json({
    tasks: db.tasks,
    scheduler: db.scheduler,
    activity_logs: db.activity_logs.slice(0, 50),
    system_settings: {
      ...db.system_settings,
      default_demo_domain: resolvedDemoDomain,
    },
    integrations: {
      database_mode: isSupabaseMode() ? 'supabase' : 'local_persistente',
      ...getProviderEnvStatus(),
    },
  });
});

app.patch('/api/automation/scheduler', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    enabled: z.boolean().optional(),
    days: z.array(z.string()).optional(),
    start_hour: z.string().optional(),
    end_hour: z.string().optional(),
    daily_limit: z.number().min(1).max(500).optional(),
    max_concurrent_tasks: z.number().min(1).max(10).optional(),
    service_hours_note: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Configurações de agendador inválidas.');
    return;
  }
  const db = loadDb();
  Object.assign(db.scheduler, parsed.data);
  persistDb();
  logActivity('automation', 'scheduler', 'atualizacao', `Agendador ${db.scheduler.enabled ? 'ativado' : 'pausado'}`, req.user?.full_name || 'Usuário');
  res.json({ scheduler: db.scheduler });
});

app.post('/api/automation/tasks', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    task_type: z.enum(['qualificacao', 'expiracao_demos', 'relatorio', 'atualizacao_leads']),
    label: z.string().trim().min(4).max(160),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Informe tipo e descrição da tarefa.');
    return;
  }
  const db = loadDb();
  const task = {
    id: `task-${crypto.randomUUID().slice(0, 8)}`,
    task_type: parsed.data.task_type,
    label: parsed.data.label,
    status: 'pendente' as const,
    attempts: 0,
    max_attempts: 3,
    next_run_at: new Date().toISOString(),
    last_error: null,
    created_at: new Date().toISOString(),
  };
  db.tasks.unshift(task);
  persistDb();
  res.status(201).json({ task });
});

app.post('/api/automation/tasks/:id/run', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const task = db.tasks.find((t) => t.id === req.params.id);
  if (!task) {
    safeError(res, 404, 'Tarefa não encontrada.');
    return;
  }
  task.attempts += 1;
  if (task.task_type === 'qualificacao') {
    db.leads
      .filter((l) => !l.deleted_at)
      .forEach((lead) => {
        const s = computeOpportunityScore(lead);
        lead.opportunity_score = s.score;
        lead.score_explanation = s.explanation;
      });
  } else if (task.task_type === 'expiracao_demos') {
    const now = Date.now();
    db.demonstrations.forEach((d) => {
      if (d.status !== 'aprovada' && new Date(d.expires_at).getTime() < now) {
        d.status = 'expirada';
      }
    });
  }
  task.status = 'concluida';
  task.last_error = null;
  persistDb();
  logActivity('automation', task.id, 'execucao', `Tarefa concluída: ${task.label}`, req.user?.full_name || 'Usuário');
  res.json({ task });
});

app.patch('/api/settings', requireAuth, (req: AuthRequest, res) => {
  const schema = z.object({
    agency_name: z.string().trim().min(2).max(120).optional(),
    default_demo_domain: z.string().trim().max(240).optional(),
    whatsapp_business_number: z.string().trim().max(30).optional(),
    payment_provider_name: z.string().trim().max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Configurações inválidas.');
    return;
  }
  const db = loadDb();
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  const origin = host ? `${proto}://${host}` : process.env.APP_URL || '';
  const patch = { ...parsed.data };
  if (patch.default_demo_domain !== undefined) {
    patch.default_demo_domain = resolveDemoBaseUrl(patch.default_demo_domain, origin);
  }
  Object.assign(db.system_settings, patch);
  persistDb();
  logActivity('settings', 'system', 'atualizacao', 'Configurações gerais atualizadas', req.user?.full_name || 'Usuário');
  res.json({ system_settings: db.system_settings });
});

// ============================================================================
// VARIÁVEIS DE AMBIENTE ARMAZENADAS NO BANCO (COMPATÍVEL COM VERCEL)
// ============================================================================
app.get('/api/settings/env', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded(true);
  res.json(getPublicRuntimeConfig());
});

app.put('/api/settings/env', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    values: z.record(z.string(), z.string()),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Envie um objeto "values" com pares chave/valor em texto.');
    return;
  }
  const actor = req.user?.full_name || 'Administrador';
  const result = await saveRuntimeConfigValues(parsed.data.values, actor);
  if (!result.ok) {
    safeError(res, 400, result.error);
    return;
  }
  if (result.updatedKeys.length > 0) {
    logActivity(
      'settings',
      'runtime_env',
      'atualizacao_env',
      `Variáveis atualizadas no banco: ${result.updatedKeys.join(', ')}`,
      actor,
    );
  }
  res.json({
    ok: true,
    updated_keys: result.updatedKeys,
    supabase_saved: result.supabaseSaved,
    warning: result.warning || null,
    config: getPublicRuntimeConfig(),
  });
});

app.delete('/api/settings/env/:key', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const key = String(req.params.key || '').trim();
  const result = await deleteRuntimeConfigKey(key);
  if (!result.ok) {
    safeError(res, 400, result.error);
    return;
  }
  logActivity(
    'settings',
    'runtime_env',
    'remocao_env',
    `Variável removida do banco: ${key}`,
    req.user?.full_name || 'Administrador',
  );
  res.json({
    ok: true,
    supabase_deleted: result.supabaseDeleted,
    warning: result.warning || null,
    config: getPublicRuntimeConfig(),
  });
});

// ============================================================================
// RELATÓRIOS
// ============================================================================
app.get('/api/reports', requireAuth, (_req, res) => {
  const db = loadDb();
  const activeLeads = db.leads.filter((l) => !l.deleted_at);
  const byNicheMap = new Map<string, number>();
  const byCityMap = new Map<string, number>();
  activeLeads.forEach((l) => {
    byNicheMap.set(l.niche, (byNicheMap.get(l.niche) || 0) + 1);
    byCityMap.set(`${l.city}/${l.state}`, (byCityMap.get(`${l.city}/${l.state}`) || 0) + 1);
  });
  res.json({
    by_niche: Array.from(byNicheMap.entries()).map(([name, total]) => ({ name, total })),
    by_city: Array.from(byCityMap.entries()).map(([name, total]) => ({ name, total })),
    ai_cost_total_brl: Number(
      db.ai_usage_logs.reduce((acc, l) => acc + l.estimated_cost_brl, 0).toFixed(4),
    ),
    ai_calls_count: db.ai_usage_logs.length,
    total_revenue_brl: db.orders.filter((o) => o.status === 'pago').reduce((a, o) => a + o.amount, 0),
    pending_revenue_brl: db.orders.filter((o) => o.status === 'aguardando_pagamento').reduce((a, o) => a + o.amount, 0),
    consent_rate_pct:
      activeLeads.length > 0
        ? Number(((activeLeads.filter((l) => l.consent_status === 'autorizado').length / activeLeads.length) * 100).toFixed(1))
        : 0,
  });
});

// Configuração do servidor MCP salva criptografada no Supabase (app_runtime_config)
const buildMcpConfigResponse = () => {
  const pub = getPublicRuntimeConfig();
  const status = getMcpRuntimeStatus();
  const primary = pub.items.find((i) => i.key === 'ERP_API_KEY');
  const secondary = pub.items.find((i) => i.key === 'MCP_AUTH_API_KEY');
  return {
    enabled: status.enabled,
    rate_limit_max: status.rate_limit_max,
    has_api_key: Boolean(primary?.has_value),
    masked_api_key: primary?.masked_value || '',
    api_key_source: primary?.source || 'empty',
    has_secondary_key: Boolean(secondary?.has_value),
    masked_secondary_key: secondary?.masked_value || '',
    updated_at: primary?.updated_at || null,
    updated_by: primary?.updated_by || null,
    storage_mode: pub.storage_mode,
    supabase_configured: pub.supabase_bootstrap_configured,
    persistent_encryption_ready: pub.persistent_encryption_ready,
    tools_count: status.tools_count,
    auth_configured: status.auth_configured,
    tools: status.tools,
    endpoints: ['/api/mcp', '/mcp', '/api/mcp/health'],
    oauth: getMcpOAuthPublicStatus(),
  };
};

app.get('/api/mcp/config', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded(true);
  res.json(buildMcpConfigResponse());
});

app.put('/api/mcp/config', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    enabled: z.boolean().optional(),
    rate_limit_max: z.number().int().min(10).max(1000).optional(),
    api_key: z.string().trim().optional(),
    secondary_api_key: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Configurações MCP inválidas.');
    return;
  }

  const values: Record<string, string> = {};
  if (parsed.data.enabled !== undefined) {
    values.MCP_ENABLED = parsed.data.enabled ? 'true' : 'false';
  }
  if (parsed.data.rate_limit_max !== undefined) {
    values.MCP_RATE_LIMIT_MAX = String(parsed.data.rate_limit_max);
  }
  if (parsed.data.api_key && parsed.data.api_key.length > 0) {
    if (parsed.data.api_key.length < 16) {
      safeError(res, 400, 'A chave principal MCP (ERP_API_KEY) precisa ter pelo menos 16 caracteres.');
      return;
    }
    values.ERP_API_KEY = parsed.data.api_key;
  }
  if (parsed.data.secondary_api_key && parsed.data.secondary_api_key.length > 0) {
    if (parsed.data.secondary_api_key.length < 16) {
      safeError(res, 400, 'A chave secundária MCP precisa ter pelo menos 16 caracteres.');
      return;
    }
    values.MCP_AUTH_API_KEY = parsed.data.secondary_api_key;
  }

  if (Object.keys(values).length === 0) {
    res.json({ ok: true, supabase_saved: isSupabaseMode(), warning: null, config: buildMcpConfigResponse() });
    return;
  }

  const result = await saveRuntimeConfigValues(values, req.user?.full_name || 'Administrador');
  if (!result.ok) {
    safeError(res, 400, result.error);
    return;
  }

  logActivity(
    'mcp_config',
    'mcp',
    'atualizacao',
    `Configuração MCP atualizada: ${result.updatedKeys.join(', ')}`,
    req.user?.full_name || 'Administrador',
  );

  res.json({
    ok: true,
    updated_keys: result.updatedKeys,
    supabase_saved: result.supabaseSaved,
    warning: result.warning || null,
    config: buildMcpConfigResponse(),
  });
});

app.post('/api/mcp/config/generate-key', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const target = req.body?.target === 'secondary' ? 'secondary' : 'primary';
  const envKey = target === 'secondary' ? 'MCP_AUTH_API_KEY' : 'ERP_API_KEY';
  const generatedKey = `mcp_${crypto.randomBytes(24).toString('base64url')}`;

  const result = await saveRuntimeConfigValues(
    {
      [envKey]: generatedKey,
      MCP_ENABLED: 'true',
    },
    req.user?.full_name || 'Administrador',
  );

  if (!result.ok) {
    safeError(res, 400, result.error);
    return;
  }

  logActivity(
    'mcp_config',
    envKey,
    'rotacao_chave',
    `Nova chave MCP gerada e salva (${target === 'secondary' ? 'secundária' : 'principal'}).`,
    req.user?.full_name || 'Administrador',
  );

  res.json({
    ok: true,
    target,
    generated_key: generatedKey,
    supabase_saved: result.supabaseSaved,
    warning: result.warning || null,
    config: buildMcpConfigResponse(),
  });
});

app.post('/api/mcp/config/test', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  await ensureRuntimeConfigLoaded(true);
  const status = getMcpRuntimeStatus();
  const ready = status.enabled && status.auth_configured;
  res.json({
    ok: ready,
    enabled: status.enabled,
    auth_configured: status.auth_configured,
    tools_count: status.tools_count,
    supabase_configured: isSupabaseMode(),
    message: !status.enabled
      ? 'O servidor MCP está desativado. Ative o botão acima e salve.'
      : !status.auth_configured
        ? 'Nenhuma chave válida configurada. Clique em "Gerar nova chave e salvar".'
        : `Servidor MCP pronto para conexões com ${status.tools_count} ferramentas disponíveis.`,
  });
});

app.put('/api/mcp/oauth/config', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const schema = z.object({
    enabled: z.boolean().optional(),
    client_id: z.string().trim().optional(),
    client_secret: z.string().trim().optional(),
    allowed_redirect_uris: z.string().trim().optional(),
    issuer_urls: z.union([z.string(), z.array(z.string())]).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    safeError(res, 400, 'Configurações OAuth inválidas.');
    return;
  }

  const values: Record<string, string> = {};
  if (parsed.data.enabled !== undefined) {
    values.MCP_OAUTH_ENABLED = parsed.data.enabled ? 'true' : 'false';
  }
  if (parsed.data.client_id && parsed.data.client_id.length > 0) {
    if (parsed.data.client_id.length < 8) {
      safeError(res, 400, 'O Client ID precisa ter pelo menos 8 caracteres.');
      return;
    }
    values.MCP_OAUTH_CLIENT_ID = parsed.data.client_id;
  }
  if (parsed.data.client_secret && parsed.data.client_secret.length > 0) {
    if (parsed.data.client_secret.length < 16) {
      safeError(res, 400, 'O Client Secret precisa ter pelo menos 16 caracteres.');
      return;
    }
    values.MCP_OAUTH_CLIENT_SECRET = parsed.data.client_secret;
  }
  if (parsed.data.allowed_redirect_uris !== undefined) {
    const cleaned = parsed.data.allowed_redirect_uris
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const uri of cleaned) {
      try {
        const u = new URL(uri);
        const isLoopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
        if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback)) {
          safeError(res, 400, `Redirect URI inválida (use HTTPS ou localhost): ${uri}`);
          return;
        }
      } catch {
        safeError(res, 400, `Redirect URI inválida: ${uri}`);
        return;
      }
    }
    if (cleaned.length > 0) {
      values.MCP_OAUTH_ALLOWED_REDIRECT_URIS = cleaned.join(', ');
    } else {
      await deleteRuntimeConfigKey('MCP_OAUTH_ALLOWED_REDIRECT_URIS');
    }
  }
  if (parsed.data.issuer_urls !== undefined) {
    let list: string[] = [];
    if (Array.isArray(parsed.data.issuer_urls)) {
      list = parsed.data.issuer_urls;
    } else {
      const rawIssuer = parsed.data.issuer_urls.trim();
      if (rawIssuer) {
        try {
          const decoded = JSON.parse(rawIssuer) as unknown;
          if (!Array.isArray(decoded) || !decoded.every((x) => typeof x === 'string')) {
            safeError(res, 400, 'URLs do emissor devem estar no formato de array JSON, ex.: ["https://seu-projeto.vercel.app"].');
            return;
          }
          list = decoded;
        } catch {
          safeError(res, 400, 'JSON inválido em URLs do emissor. Use o formato ["https://seu-projeto.vercel.app"].');
          return;
        }
      }
    }
    const validIssuers: string[] = [];
    for (const item of list) {
      const clean = item.trim().replace(/\/+$/, '');
      if (!clean) continue;
      try {
        const u = new URL(clean);
        const isLoopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
        if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback)) || u.hash || u.search) {
          safeError(res, 400, `URL do emissor inválida (use HTTPS ou localhost, sem query/hash): ${clean}`);
          return;
        }
        if (!validIssuers.includes(clean)) validIssuers.push(clean);
      } catch {
        safeError(res, 400, `URL do emissor inválida: ${clean}`);
        return;
      }
    }
    if (validIssuers.length > 0) {
      values.MCP_OAUTH_ISSUER_URLS = JSON.stringify(validIssuers);
    } else {
      await deleteRuntimeConfigKey('MCP_OAUTH_ISSUER_URLS');
    }
  }

  if (Object.keys(values).length === 0) {
    res.json({ ok: true, supabase_saved: isSupabaseMode(), warning: null, config: buildMcpConfigResponse() });
    return;
  }

  const result = await saveRuntimeConfigValues(values, req.user?.full_name || 'Administrador');
  if (!result.ok) {
    safeError(res, 400, result.error);
    return;
  }

  logActivity(
    'mcp_oauth',
    'oauth',
    'atualizacao',
    `Configurações OAuth MCP atualizadas: ${result.updatedKeys.join(', ')}`,
    req.user?.full_name || 'Administrador',
  );

  res.json({
    ok: true,
    supabase_saved: result.supabaseSaved,
    warning: result.warning || null,
    config: buildMcpConfigResponse(),
  });
});

app.post('/api/mcp/oauth/generate', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const clientId = `mcp_cli_${crypto.randomBytes(12).toString('hex')}`;
  const clientSecret = `mcp_sec_${crypto.randomBytes(24).toString('base64url')}`;

  const result = await saveRuntimeConfigValues(
    {
      MCP_OAUTH_ENABLED: 'true',
      MCP_OAUTH_CLIENT_ID: clientId,
      MCP_OAUTH_CLIENT_SECRET: clientSecret,
      MCP_ENABLED: 'true',
    },
    req.user?.full_name || 'Administrador',
  );

  if (!result.ok) {
    safeError(res, 400, result.error);
    return;
  }

  logActivity(
    'mcp_oauth',
    clientId,
    'rotacao_oauth',
    'Novas credenciais OAuth 2.0 (Client ID e Client Secret) geradas para o MCP.',
    req.user?.full_name || 'Administrador',
  );

  res.json({
    ok: true,
    client_id: clientId,
    client_secret: clientSecret,
    supabase_saved: result.supabaseSaved,
    warning: result.warning || null,
    config: buildMcpConfigResponse(),
  });
});

// OAuth 2.0 integrado para clientes MCP (discovery, /oauth/authorize, /oauth/token)
registerMcpOAuthRoutes(app);

// Servidor MCP integrado (Streamable HTTP em /api/mcp e /mcp)
registerMcpRoutes(app);

// Fallback JSON para rotas /api desconhecidas
app.use('/api', (_req, res) => {
  safeError(res, 404, 'Rota de API não encontrada.');
});

// ============================================================================
// SERVIDOR VITE (DEV) OU ESTÁTICO (PRODUÇÃO)
// ============================================================================
async function startServer() {
  loadDb();
  await ensureRuntimeConfigLoaded(true);
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT || 3000);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Agência Digital IA ativa em http://localhost:${port}`);
    startEvolutionKeepalive();
    startAllBaileysSessions();
    if (isSupabaseMode()) {
      void syncSnapshotToSupabase(loadDb()).then((st) => {
        if (st.last_error) {
          console.error('Supabase sync inicial com alertas:', st.last_error, st.table_errors);
        } else {
          console.log(`Supabase sync inicial concluído: ${st.tables_synced} tabelas, ${st.rows_upserted} registros.`);
        }
      });
    }
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Falha ao iniciar servidor:', err);
    process.exit(1);
  });
}

export default app;
