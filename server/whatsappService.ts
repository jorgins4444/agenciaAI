import crypto from 'node:crypto';
import type { Conversation, Message, WhatsAppConnection } from '../src/types/domain.ts';
import { DEFAULT_COMPANY_ID, loadDb, logActivity, persistDb } from './store.ts';
import { normalizeBrazilianPhone } from './tavilyService.ts';
import { GeminiService } from './geminiService.ts';
import { isBaileysSocketConnected, sendBaileysMessage } from './baileysService.ts';
import { getAblyBridgeEnvConfig } from './ablyService.ts';
import {
  findConversationById,
  invalidateWhatsAppInboxCache,
  isSameCompanyId,
  isSameConversationId,
  isSameWhatsAppPhone,
  loadConversationByIdFromSupabase,
  loadWhatsAppInboxFromSupabase,
  persistConversationToSupabase,
  persistMessageToSupabase,
} from './whatsappBridgeDb.ts';
import {
  getActiveOnlineBridge,
  listBridges,
  registerBridgeInboundAiHandler,
  sendMessageViaBridge,
} from './whatsappBridgeService.ts';

const OPT_OUT_REGEX = /\b(sair|parar|cancelar|nao quero|não quero|opt[\s-]?out|stop|descadastrar)\b/i;

// Controle de concorrência por conversa para evitar respostas simultâneas duplicadas
const conversationLocks = new Set<string>();
const outboundSendLocks = new Set<string>();
const reconnectBackoffUntil = new Map<string, number>();
let keepaliveTimer: NodeJS.Timeout | null = null;

function cleanBaseUrl(raw: string | undefined): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

function isSafeMediaUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getEvolutionEnvConfig() {
  const baseUrl = cleanBaseUrl(process.env.EVOLUTION_API_URL);
  const apiKey = (process.env.EVOLUTION_API_KEY || '').trim();
  const defaultInstance = (process.env.EVOLUTION_INSTANCE_NAME || '').trim();
  const webhookSecret = (process.env.EVOLUTION_WEBHOOK_SECRET || '').trim();
  const keepaliveSecRaw = Number(process.env.EVOLUTION_KEEPALIVE_INTERVAL_SEC || 45);
  const keepaliveIntervalSec = Number.isFinite(keepaliveSecRaw)
    ? Math.max(20, Math.min(300, Math.round(keepaliveSecRaw)))
    : 45;
  return { baseUrl, apiKey, defaultInstance, webhookSecret, keepaliveIntervalSec };
}

export function getWhatsAppEnvStatus() {
  const cfg = getEvolutionEnvConfig();
  const bridgeEnv = getAblyBridgeEnvConfig();
  const db = loadDb();
  const connections = db.whatsapp_connections || [];
  const bridges = listBridges(DEFAULT_COMPANY_ID);
  const baileysConnectedCount = connections.filter(
    (c) => c.connection_mode === 'baileys' && isBaileysSocketConnected(c.id),
  ).length;
  const bridgeOnlineCount = bridges.filter((b) => b.status === 'online').length;
  const bridgeConnectedCount = bridges.filter(
    (b) => b.status === 'online' && b.whatsapp_status === 'conectado',
  ).length;
  const evolutionConfigured = Boolean(cfg.baseUrl && cfg.apiKey);
  const bridgeConfigured = bridgeEnv.ablyConfigured && bridgeEnv.webhookSecretConfigured;
  return {
    provider: 'multi' as const,
    whatsapp_configured:
      evolutionConfigured || baileysConnectedCount > 0 || bridgeOnlineCount > 0 || bridgeConfigured,
    evolution_configured: evolutionConfigured,
    evolution_url_configured: Boolean(cfg.baseUrl),
    evolution_api_key_configured: Boolean(cfg.apiKey),
    baileys_available: true,
    baileys_connected_count: baileysConnectedCount,
    bridge_configured: bridgeConfigured,
    ably_configured: bridgeEnv.ablyConfigured,
    bridge_webhook_configured: bridgeEnv.webhookSecretConfigured,
    bridge_online_count: bridgeOnlineCount,
    bridge_connected_count: bridgeConnectedCount,
    default_bridge_id: bridgeEnv.defaultBridgeId,
    webhook_secret_configured: Boolean(cfg.webhookSecret || bridgeEnv.webhookSecretConfigured),
    default_instance_name: cfg.defaultInstance || null,
    keepalive_interval_sec: cfg.keepaliveIntervalSec,
    auto_reconnect_enabled: true,
  };
}

export function verifyEvolutionWebhook(
  headers: Record<string, string | string[] | undefined>,
  queryToken?: string,
): boolean {
  const { webhookSecret, apiKey } = getEvolutionEnvConfig();
  const expected = webhookSecret || apiKey;
  if (!expected) return true; // Ambiente local sem segredo definido ainda

  const candidateRaw =
    headers['x-webhook-secret'] ||
    headers['apikey'] ||
    headers['x-evolution-secret'] ||
    queryToken ||
    '';
  const candidate = Array.isArray(candidateRaw) ? candidateRaw[0] || '' : String(candidateRaw || '');
  if (!candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isPhoneSuppressed(phone: string): boolean {
  const db = loadDb();
  const normalized = normalizeBrazilianPhone(phone);
  if (!normalized) return false;
  return db.suppression_list.some((s) => normalizeBrazilianPhone(s.identifier) === normalized);
}

function normalizeQrDataUri(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('data:image/')) return trimmed;
  return `data:image/png;base64,${trimmed}`;
}

function buildEvolutionHeaders(apiKey: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    apikey: apiKey,
  };
}

function getEffectiveConnConfig(conn?: WhatsAppConnection | null) {
  const env = getEvolutionEnvConfig();
  const baseUrl = cleanBaseUrl(conn?.evolution_api_url || env.baseUrl);
  const apiKey = env.apiKey;
  const instanceName = conn?.instance_name || env.defaultInstance || '';
  return { baseUrl, apiKey, instanceName, webhookSecret: env.webhookSecret };
}

function getPrimaryConnection(companyId: string): WhatsAppConnection | null {
  const db = loadDb();
  const list = (db.whatsapp_connections || []).filter((c) => isSameCompanyId(c.company_id, companyId));
  return list.find((c) => c.status === 'conectado') || list[0] || null;
}

export function getEnvBackedConnection(companyId: string): WhatsAppConnection | null {
  const cfg = getEvolutionEnvConfig();
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.defaultInstance) return null;
  const db = loadDb();
  const existing = (db.whatsapp_connections || []).find(
    (c) => isSameCompanyId(c.company_id, companyId) && c.instance_name === cfg.defaultInstance,
  );
  if (existing) return existing;
  return {
    id: 'conn-env-evolution',
    company_id: companyId,
    business_name: db.system_settings.agency_name || 'Agência Digital IA',
    phone_number: db.system_settings.whatsapp_business_number || 'Aguardando leitura QR',
    instance_name: cfg.defaultInstance,
    evolution_api_url: cfg.baseUrl,
    connection_mode: 'evolution_api',
    status: 'aguardando_qr',
    session_state: 'desconhecido',
    webhook_status: cfg.webhookSecret ? 'ativo' : 'pendente',
    qr_code_base64: null,
    pairing_code: null,
    auto_reconnect: true,
    always_online: true,
    keepalive_interval_sec: cfg.keepaliveIntervalSec,
    reconnect_attempts: 0,
    last_qr_at: null,
    last_ping_at: null,
    last_error: null,
    connected_at: null,
    last_webhook_at: null,
    created_at: new Date().toISOString(),
  };
}

function buildWebhookUrl(): string {
  const appUrl = cleanBaseUrl(process.env.APP_URL);
  if (!appUrl) return '';
  return `${appUrl}/api/webhooks/evolution`;
}

export async function createOrEnsureEvolutionInstance(
  conn: WhatsAppConnection,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; qrCode: string | null; pairingCode: string | null; message: string }> {
  const { baseUrl, apiKey, instanceName, webhookSecret } = getEffectiveConnConfig(conn);
  if (!baseUrl || !apiKey) {
    conn.last_error = 'Configure EVOLUTION_API_URL e EVOLUTION_API_KEY em Settings > Secrets.';
    persistDb();
    return {
      ok: false,
      qrCode: null,
      pairingCode: null,
      message: conn.last_error,
    };
  }

  const webhookUrl = buildWebhookUrl();
  const payload: Record<string, unknown> = {
    instanceName,
    qrcode: true,
    integration: 'WHATSAPP-BAILEYS',
    alwaysOnline: conn.always_online,
    rejectCall: false,
    groupsIgnore: true,
    readMessages: false,
    readStatus: false,
    syncFullHistory: false,
    ...(webhookUrl
      ? {
          webhook: {
            url: webhookUrl,
            byEvents: false,
            base64: false,
            ...(webhookSecret ? { headers: { 'x-webhook-secret': webhookSecret } } : {}),
            events: ['CONNECTION_UPDATE', 'QRCODE_UPDATED', 'MESSAGES_UPSERT', 'MESSAGES_UPDATE'],
          },
        }
      : {}),
  };

  try {
    const resp = await fetchImpl(`${baseUrl}/instance/create`, {
      method: 'POST',
      headers: buildEvolutionHeaders(apiKey),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });

    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (resp.ok) {
      const qrObj = (data.qrcode || {}) as Record<string, unknown>;
      const qrBase64 = normalizeQrDataUri(qrObj.base64 ?? data.base64);
      const pairingCode = typeof (qrObj.pairingCode ?? data.pairingCode) === 'string'
        ? String(qrObj.pairingCode ?? data.pairingCode)
        : null;
      conn.qr_code_base64 = qrBase64;
      conn.pairing_code = pairingCode;
      conn.last_qr_at = qrBase64 ? new Date().toISOString() : conn.last_qr_at;
      conn.status = qrBase64 ? 'aguardando_qr' : 'reconectando';
      conn.session_state = 'connecting';
      conn.webhook_status = webhookUrl ? 'ativo' : 'pendente';
      conn.last_error = null;
      persistDb();
      return {
        ok: true,
        qrCode: qrBase64,
        pairingCode,
        message: 'Instância Evolution API criada. Escaneie o QR Code com seu WhatsApp.',
      };
    }

    // Se a instância já existe na Evolution API, preserva a sessão e busca status/QR
    const errText = JSON.stringify(data).toLowerCase();
    if (resp.status === 403 || resp.status === 409 || /already|exist|in use/i.test(errText)) {
      const stateRes = await syncEvolutionConnectionState(conn, fetchImpl);
      if (stateRes.state === 'open') {
        return {
          ok: true,
          qrCode: null,
          pairingCode: null,
          message: 'Instância já existe e está conectada (sessão persistente preservada).',
        };
      }
      const qrRes = await fetchEvolutionQrCode(conn, fetchImpl);
      return {
        ok: qrRes.ok,
        qrCode: qrRes.qrCode,
        pairingCode: qrRes.pairingCode,
        message: qrRes.message,
      };
    }

    conn.status = 'erro';
    conn.last_error = `Evolution API HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 180)}`;
    persistDb();
    return { ok: false, qrCode: null, pairingCode: null, message: conn.last_error };
  } catch (err: unknown) {
    conn.status = 'erro';
    conn.last_error = err instanceof Error ? err.message : 'Falha de comunicação com a Evolution API.';
    persistDb();
    return { ok: false, qrCode: null, pairingCode: null, message: conn.last_error };
  }
}

export async function fetchEvolutionQrCode(
  conn: WhatsAppConnection,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; qrCode: string | null; pairingCode: string | null; state?: string; message: string }> {
  const { baseUrl, apiKey, instanceName } = getEffectiveConnConfig(conn);
  if (!baseUrl || !apiKey) {
    return {
      ok: false,
      qrCode: null,
      pairingCode: null,
      message: 'Configure EVOLUTION_API_URL e EVOLUTION_API_KEY em Settings > Secrets.',
    };
  }

  try {
    const resp = await fetchImpl(`${baseUrl}/instance/connect/${encodeURIComponent(instanceName)}`, {
      method: 'GET',
      headers: buildEvolutionHeaders(apiKey),
      signal: AbortSignal.timeout(20_000),
    });

    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      conn.last_error = `Evolution API HTTP ${resp.status} ao obter QR Code: ${JSON.stringify(data).slice(0, 160)}`;
      persistDb();
      return { ok: false, qrCode: null, pairingCode: null, message: conn.last_error };
    }

    const instanceObj = (data.instance || {}) as Record<string, unknown>;
    const state = typeof instanceObj.state === 'string' ? instanceObj.state : undefined;
    if (state === 'open') {
      conn.status = 'conectado';
      conn.session_state = 'open';
      conn.qr_code_base64 = null;
      conn.pairing_code = null;
      conn.reconnect_attempts = 0;
      conn.last_error = null;
      conn.connected_at = conn.connected_at || new Date().toISOString();
      conn.last_ping_at = new Date().toISOString();
      persistDb();
      return {
        ok: true,
        qrCode: null,
        pairingCode: null,
        state: 'open',
        message: 'WhatsApp já está conectado nesta instância.',
      };
    }

    const qrBase64 = normalizeQrDataUri(data.base64 ?? (data.qrcode as Record<string, unknown> | undefined)?.base64);
    const pairingCode = typeof data.pairingCode === 'string' ? data.pairingCode : null;

    conn.qr_code_base64 = qrBase64;
    conn.pairing_code = pairingCode;
    conn.last_qr_at = qrBase64 ? new Date().toISOString() : conn.last_qr_at;
    conn.status = qrBase64 ? 'aguardando_qr' : 'reconectando';
    conn.session_state = 'connecting';
    conn.last_error = null;
    persistDb();
    return {
      ok: true,
      qrCode: qrBase64,
      pairingCode,
      state: 'connecting',
      message: qrBase64
        ? 'QR Code atualizado. Abra o WhatsApp > Aparelhos conectados > Conectar aparelho.'
        : 'Instância inicializando conexão. Aguarde alguns segundos e atualize o QR Code.',
    };
  } catch (err: unknown) {
    conn.last_error = err instanceof Error ? err.message : 'Erro ao solicitar QR Code da Evolution API.';
    persistDb();
    return { ok: false, qrCode: null, pairingCode: null, message: conn.last_error };
  }
}

export async function syncEvolutionConnectionState(
  conn: WhatsAppConnection,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; state: WhatsAppConnection['session_state']; message: string }> {
  const { baseUrl, apiKey, instanceName } = getEffectiveConnConfig(conn);
  if (!baseUrl || !apiKey) {
    return { ok: false, state: 'desconhecido', message: 'Evolution API não configurada no servidor.' };
  }

  try {
    const resp = await fetchImpl(`${baseUrl}/instance/connectionState/${encodeURIComponent(instanceName)}`, {
      method: 'GET',
      headers: buildEvolutionHeaders(apiKey),
      signal: AbortSignal.timeout(12_000),
    });

    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    const now = new Date().toISOString();
    conn.last_ping_at = now;

    if (!resp.ok) {
      conn.last_error = `HTTP ${resp.status} ao verificar estado da instância.`;
      persistDb();
      return { ok: false, state: 'desconhecido', message: conn.last_error };
    }

    const rawState = String(((data.instance as Record<string, unknown> | undefined)?.state) ?? data.state ?? '').toLowerCase();
    const mapped: WhatsAppConnection['session_state'] =
      rawState === 'open' ? 'open' : rawState === 'connecting' ? 'connecting' : rawState === 'close' ? 'close' : 'desconhecido';

    conn.session_state = mapped;
    if (mapped === 'open') {
      conn.status = 'conectado';
      conn.qr_code_base64 = null;
      conn.pairing_code = null;
      conn.reconnect_attempts = 0;
      conn.last_error = null;
      conn.connected_at = conn.connected_at || now;
      reconnectBackoffUntil.delete(conn.id);
    } else if (mapped === 'connecting') {
      if (conn.status !== 'aguardando_qr') conn.status = 'reconectando';
    } else if (mapped === 'close' && conn.status !== 'desconectado') {
      conn.status = conn.auto_reconnect ? 'reconectando' : 'desconectado';
    }

    persistDb();
    return {
      ok: true,
      state: mapped,
      message: mapped === 'open' ? 'Conexão ativa e persistente.' : `Estado atual da sessão: ${mapped}.`,
    };
  } catch (err: unknown) {
    conn.last_error = err instanceof Error ? err.message : 'Falha ao consultar estado na Evolution API.';
    persistDb();
    return { ok: false, state: 'desconhecido', message: conn.last_error };
  }
}

export async function restartEvolutionInstance(
  conn: WhatsAppConnection,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  const { baseUrl, apiKey, instanceName } = getEffectiveConnConfig(conn);
  if (!baseUrl || !apiKey) {
    return { ok: false, message: 'Evolution API não configurada no servidor.' };
  }

  try {
    // Reinício suave mantém credenciais de sessão salvas no volume/banco da Evolution API (não desloga!)
    const resp = await fetchImpl(`${baseUrl}/instance/restart/${encodeURIComponent(instanceName)}`, {
      method: 'PUT',
      headers: buildEvolutionHeaders(apiKey),
      signal: AbortSignal.timeout(15_000),
    });

    if (resp.ok) {
      conn.status = 'reconectando';
      conn.reconnect_attempts += 1;
      conn.last_error = null;
      conn.last_ping_at = new Date().toISOString();
      persistDb();
      return { ok: true, message: 'Reconexão suave solicitada mantendo a sessão persistente.' };
    }

    // Fallback para /instance/connect caso a versão da Evolution não aceite PUT restart
    const fallback = await fetchEvolutionQrCode(conn, fetchImpl);
    return { ok: fallback.ok, message: fallback.message };
  } catch (err: unknown) {
    conn.last_error = err instanceof Error ? err.message : 'Erro ao reiniciar instância.';
    persistDb();
    return { ok: false, message: conn.last_error };
  }
}

export async function logoutEvolutionInstance(
  conn: WhatsAppConnection,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  const { baseUrl, apiKey, instanceName } = getEffectiveConnConfig(conn);
  conn.status = 'desconectado';
  conn.session_state = 'close';
  conn.qr_code_base64 = null;
  conn.pairing_code = null;
  conn.reconnect_attempts = 0;
  reconnectBackoffUntil.delete(conn.id);

  if (!baseUrl || !apiKey) {
    persistDb();
    return { ok: true, message: 'Instância marcada como desconectada localmente.' };
  }

  try {
    const resp = await fetchImpl(`${baseUrl}/instance/logout/${encodeURIComponent(instanceName)}`, {
      method: 'DELETE',
      headers: buildEvolutionHeaders(apiKey),
      signal: AbortSignal.timeout(15_000),
    });
    persistDb();
    if (resp.ok) {
      return { ok: true, message: 'Sessão desconectada explicitamente na Evolution API.' };
    }
    return { ok: false, message: `Evolution API retornou HTTP ${resp.status} ao desconectar.` };
  } catch (err: unknown) {
    persistDb();
    return { ok: false, message: err instanceof Error ? err.message : 'Falha ao desconectar na Evolution API.' };
  }
}

/**
 * Watchdog de conexão persistente: monitora instâncias ativas periodicamente e executa
 * reconexão suave com backoff exponencial se a sessão cair, sem apagar credenciais salvas.
 */
export async function runEvolutionKeepaliveCycle(fetchImpl: typeof fetch = fetch): Promise<number> {
  const env = getEvolutionEnvConfig();
  if (!env.baseUrl || !env.apiKey) return 0;

  const db = loadDb();
  const candidates = (db.whatsapp_connections || []).filter(
    (c) => c.connection_mode === 'evolution_api' && c.auto_reconnect && c.status !== 'desconectado',
  );
  let checked = 0;

  for (const conn of candidates) {
    const backoffUntil = reconnectBackoffUntil.get(conn.id) || 0;
    if (Date.now() < backoffUntil) continue;

    checked += 1;
    const stateRes = await syncEvolutionConnectionState(conn, fetchImpl);
    if (stateRes.state === 'close') {
      const waitMs = Math.min(10 * 60_000, 30_000 * Math.pow(2, Math.min(conn.reconnect_attempts, 5)));
      reconnectBackoffUntil.set(conn.id, Date.now() + waitMs);
      await restartEvolutionInstance(conn, fetchImpl);
      logActivity(
        'whatsapp',
        conn.id,
        'auto_reconnect',
        `Tentativa automática de reconexão persistente #${conn.reconnect_attempts} para instância ${conn.instance_name}`,
        'Keepalive Evolution',
      );
    }
  }

  return checked;
}

export function startEvolutionKeepalive(): void {
  if (keepaliveTimer) return;
  const { keepaliveIntervalSec } = getEvolutionEnvConfig();
  keepaliveTimer = setInterval(() => {
    void runEvolutionKeepaliveCycle();
  }, keepaliveIntervalSec * 1000);
  if (typeof keepaliveTimer.unref === 'function') {
    keepaliveTimer.unref();
  }
}

export interface SendMessageParams {
  companyId: string;
  conversationId: string;
  senderType: 'human' | 'ai_agent';
  messageType?: 'text' | 'image' | 'document' | 'link' | 'template';
  body: string;
  mediaUrl?: string;
  templateName?: string;
}

export interface SendMessageResult {
  ok: boolean;
  message?: Message;
  conversation?: Conversation;
  delivery_status: Message['delivery_status'];
  external_api_sent: boolean;
  error?: string;
  statusCode?: number;
}

export async function sendWhatsAppMessage(
  params: SendMessageParams,
  fetchImpl: typeof fetch = fetch,
): Promise<SendMessageResult> {
  const db = loadDb();
  let conv = findConversationById(db.conversations, params.companyId, params.conversationId);
  if (!conv) {
    await loadWhatsAppInboxFromSupabase(params.companyId, true);
    conv = findConversationById(loadDb().conversations, params.companyId, params.conversationId);
  }
  if (!conv) {
    conv = await loadConversationByIdFromSupabase(params.companyId, params.conversationId);
  }
  if (!conv) {
    return {
      ok: false,
      delivery_status: 'bloqueada',
      external_api_sent: false,
      error: 'Conversa não encontrada para esta empresa.',
      statusCode: 404,
    };
  }

  // Regras obrigatórias de conformidade LGPD / opt-out
  if (conv.status === 'opt_out' || conv.consent_status === 'revogado' || isPhoneSuppressed(conv.whatsapp)) {
    return {
      ok: false,
      delivery_status: 'bloqueada',
      external_api_sent: false,
      error: 'Envio bloqueado: contato em lista de supressão ou com consentimento revogado (opt-out).',
      statusCode: 403,
    };
  }

  if (params.senderType === 'ai_agent' && conv.auto_messages_paused) {
    return {
      ok: false,
      delivery_status: 'bloqueada',
      external_api_sent: false,
      error: 'Mensagens automáticas estão pausadas para esta conversa.',
      statusCode: 403,
    };
  }

  if (conv.consent_status !== 'autorizado') {
    return {
      ok: false,
      delivery_status: 'bloqueada',
      external_api_sent: false,
      error: 'Telefone público não equivale a autorização comercial. Registre consentimento antes de iniciar envio.',
      statusCode: 403,
    };
  }

  const msgType = params.messageType || 'text';
  if ((msgType === 'image' || msgType === 'document') && (!params.mediaUrl || !isSafeMediaUrl(params.mediaUrl))) {
    return {
      ok: false,
      delivery_status: 'falha',
      external_api_sent: false,
      error: 'Informe uma URL HTTPS pública válida para o anexo.',
      statusCode: 400,
    };
  }

  // Limite diário anti-spam por conversa
  const today = new Date().toISOString().slice(0, 10);
  const sentToday = db.messages.filter(
    (m) =>
      isSameConversationId(m.conversation_id, conv.id) &&
      m.direction === 'outbound' &&
      m.created_at.slice(0, 10) === today &&
      m.delivery_status !== 'bloqueada',
  ).length;
  if (sentToday >= 25) {
    return {
      ok: false,
      delivery_status: 'bloqueada',
      external_api_sent: false,
      error: 'Limite diário de segurança (25 mensagens/conversa) atingido.',
      statusCode: 429,
    };
  }

  const matchedConn =
    (conv.connection_id && (db.whatsapp_connections || []).find((c) => c.id === conv.connection_id)) ||
    getPrimaryConnection(params.companyId) ||
    getEnvBackedConnection(params.companyId);

  const onlineBridge = getActiveOnlineBridge(params.companyId, conv.bridge_id || undefined);
  const { baseUrl, apiKey, instanceName } = getEffectiveConnConfig(matchedConn);
  const localBaileysReady = Boolean(
    matchedConn?.connection_mode === 'baileys' && isBaileysSocketConnected(matchedConn.id),
  );
  const evolutionReady = Boolean(
    matchedConn?.connection_mode === 'evolution_api' && baseUrl && apiKey && instanceName,
  );
  const preferBridge =
    !localBaileysReady &&
    ((onlineBridge && onlineBridge.status === 'online') ||
      (!evolutionReady && Boolean(conv.bridge_id) && getAblyBridgeEnvConfig().ablyConfigured));

  if (preferBridge) {
    const bridgeRes = await sendMessageViaBridge(
      {
        companyId: params.companyId,
        bridgeId: conv.bridge_id || onlineBridge?.bridge_id,
        conversationId: conv.id,
        text: params.body,
        messageType: msgType,
        mediaUrl: params.mediaUrl,
        templateName: params.templateName,
        senderType: params.senderType,
      },
      fetchImpl,
    );
    return {
      ok: bridgeRes.ok,
      message: bridgeRes.message,
      conversation: bridgeRes.conversation || conv,
      delivery_status: bridgeRes.delivery_status,
      external_api_sent: bridgeRes.ok,
      error: bridgeRes.error,
      statusCode: bridgeRes.ok ? undefined : bridgeRes.statusCode,
    };
  }

  const normalizedMsgType = msgType === 'template' ? 'text' : msgType;
  const cleanBody = params.body.trim();
  const outboundLockKey = `${params.companyId}:${conv.id}:${normalizedMsgType}:${cleanBody}`;

  if (outboundSendLocks.has(outboundLockKey)) {
    return {
      ok: false,
      delivery_status: 'bloqueada',
      external_api_sent: false,
      error: 'Envio duplicado evitado: esta mensagem já está sendo enviada.',
      statusCode: 409,
    };
  }

  const recentDupMsg = db.messages.find(
    (m) =>
      isSameConversationId(m.conversation_id, conv.id) &&
      m.direction === 'outbound' &&
      m.delivery_status !== 'bloqueada' &&
      m.delivery_status !== 'falha' &&
      m.message_type === normalizedMsgType &&
      m.body.trim() === cleanBody &&
      Math.abs(Date.now() - (Date.parse(m.created_at) || 0)) < 15_000,
  );
  if (recentDupMsg) {
    return {
      ok: false,
      delivery_status: 'bloqueada',
      external_api_sent: false,
      error: 'Envio duplicado evitado: aguarde alguns segundos antes de reenviar exatamente o mesmo texto.',
      statusCode: 409,
    };
  }

  outboundSendLocks.add(outboundLockKey);
  try {
    const toPhone = normalizeBrazilianPhone(conv.whatsapp);

    let deliveryStatus: Message['delivery_status'] = 'pendente';
    let externalId: string | null = null;
    let errorReason: string | null = null;

    if (matchedConn?.connection_mode === 'baileys' && toPhone) {
      const baileysRes = await sendBaileysMessage(
        matchedConn,
        toPhone,
        msgType,
        params.body,
        params.mediaUrl,
      );
      externalId = baileysRes.externalId;
      deliveryStatus = baileysRes.deliveryStatus;
      errorReason = baileysRes.error || null;
    } else if (baseUrl && apiKey && instanceName && toPhone) {
      try {
        const endpoint =
          msgType === 'image' || msgType === 'document'
            ? `${baseUrl}/message/sendMedia/${encodeURIComponent(instanceName)}`
            : `${baseUrl}/message/sendText/${encodeURIComponent(instanceName)}`;

        const payload =
          msgType === 'image' || msgType === 'document'
            ? {
                number: toPhone,
                mediatype: msgType,
                media: params.mediaUrl,
                caption: params.body.slice(0, 1024),
              }
            : {
                number: toPhone,
                text: params.body,
                delay: 0,
                linkPreview: msgType === 'link',
              };

        const resp = await fetchImpl(endpoint, {
          method: 'POST',
          headers: buildEvolutionHeaders(apiKey),
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15_000),
        });

        if (resp.ok) {
          const data = (await resp.json().catch(() => ({}))) as { key?: { id?: string }; id?: string };
          externalId = data.key?.id || data.id || null;
          deliveryStatus = 'enviada';
        } else {
          const errText = await resp.text().catch(() => '');
          deliveryStatus = 'falha';
          errorReason = `Evolution API HTTP ${resp.status}: ${errText.slice(0, 200)}`;
        }
      } catch (err: unknown) {
        deliveryStatus = 'falha';
        errorReason = err instanceof Error ? err.message : 'Falha de conexão com a Evolution API.';
      }
    } else {
      deliveryStatus = 'pendente';
      errorReason =
        'Conecte uma instância WhatsApp (Baileys ou Evolution API) via QR Code; mensagem registrada internamente.';
    }

    const now = new Date().toISOString();
    const msg: Message = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      conversation_id: conv.id,
      company_id: params.companyId,
      external_message_id: externalId,
      direction: 'outbound',
      sender_type: params.senderType,
      message_type: normalizedMsgType,
      media_url: params.mediaUrl || null,
      body: params.body,
      template_name: params.templateName,
      delivery_status: deliveryStatus,
      error_reason: errorReason,
      created_at: now,
    };

    db.messages.push(msg);
    conv.last_message_preview = params.body;
    conv.last_message_at = now;
    conv.updated_at = now;
    persistDb();
    await persistConversationToSupabase(conv);
    await persistMessageToSupabase(msg);
    invalidateWhatsAppInboxCache(params.companyId);

    return {
      ok: deliveryStatus !== 'falha',
      message: msg,
      conversation: conv,
      delivery_status: deliveryStatus,
      external_api_sent: deliveryStatus === 'enviada',
      error: errorReason || undefined,
    };
  } finally {
    outboundSendLocks.delete(outboundLockKey);
  }
}

interface EvolutionWebhookPayload {
  event?: string;
  instance?: string;
  data?: Record<string, unknown>;
}

export async function processEvolutionWebhookPayload(rawPayload: unknown): Promise<{
  event: string;
  processedMessages: number;
  updatedStatuses: number;
  duplicatesSkipped: number;
  optOutsDetected: number;
  aiRepliesTriggered: number;
  connectionUpdated: boolean;
}> {
  const db = loadDb();
  if (!db.whatsapp_webhook_events) db.whatsapp_webhook_events = [];
  if (!db.whatsapp_connections) db.whatsapp_connections = [];

  const body = (rawPayload || {}) as EvolutionWebhookPayload;
  const event = String(body.event || '').toLowerCase().replace(/_/g, '.');
  const instanceName = String(body.instance || '').trim();
  const data = (body.data || {}) as Record<string, unknown>;
  const now = new Date().toISOString();

  let processedMessages = 0;
  let updatedStatuses = 0;
  let duplicatesSkipped = 0;
  let optOutsDetected = 0;
  let aiRepliesTriggered = 0;
  let connectionUpdated = false;

  const matchedConn = db.whatsapp_connections.find((c) => c.instance_name === instanceName);
  if (matchedConn) {
    matchedConn.last_webhook_at = now;
    matchedConn.webhook_status = 'ativo';
  }
  const companyId = matchedConn?.company_id || DEFAULT_COMPANY_ID;

  // 1. Atualização de QR Code em tempo real
  if (event === 'qrcode.updated' && matchedConn) {
    const qrObj = (data.qrcode || data) as Record<string, unknown>;
    const qrBase64 = normalizeQrDataUri(qrObj.base64);
    const pairingCode = typeof qrObj.pairingCode === 'string' ? qrObj.pairingCode : null;
    if (qrBase64) {
      matchedConn.qr_code_base64 = qrBase64;
      matchedConn.pairing_code = pairingCode;
      matchedConn.last_qr_at = now;
      matchedConn.status = 'aguardando_qr';
      matchedConn.session_state = 'connecting';
      connectionUpdated = true;
    }
    persistDb();
    return { event, processedMessages, updatedStatuses, duplicatesSkipped, optOutsDetected, aiRepliesTriggered, connectionUpdated };
  }

  // 2. Atualização de estado de conexão + gatilho de reconexão persistente
  if (event === 'connection.update' && matchedConn) {
    const state = String(data.state || '').toLowerCase();
    matchedConn.last_ping_at = now;
    if (state === 'open') {
      matchedConn.status = 'conectado';
      matchedConn.session_state = 'open';
      matchedConn.qr_code_base64 = null;
      matchedConn.pairing_code = null;
      matchedConn.reconnect_attempts = 0;
      matchedConn.last_error = null;
      matchedConn.connected_at = matchedConn.connected_at || now;
      reconnectBackoffUntil.delete(matchedConn.id);
      logActivity('whatsapp', matchedConn.id, 'conectado', `WhatsApp conectado via Evolution API (${matchedConn.instance_name})`, 'Webhook Evolution');
    } else if (state === 'connecting') {
      matchedConn.session_state = 'connecting';
      if (matchedConn.status !== 'aguardando_qr') matchedConn.status = 'reconectando';
    } else if (state === 'close') {
      matchedConn.session_state = 'close';
      if (matchedConn.connection_mode === 'evolution_api' && matchedConn.auto_reconnect && matchedConn.status !== 'desconectado') {
        matchedConn.status = 'reconectando';
        void restartEvolutionInstance(matchedConn);
      } else {
        matchedConn.status = 'desconectado';
      }
    }
    connectionUpdated = true;
    persistDb();
    return { event, processedMessages, updatedStatuses, duplicatesSkipped, optOutsDetected, aiRepliesTriggered, connectionUpdated };
  }

  // 3. Atualização de status de entrega/leitura
  if (event === 'messages.update') {
    const updates = Array.isArray(data) ? data : [data];
    for (const item of updates) {
      const rec = (item || {}) as Record<string, unknown>;
      const msgKey = (rec.key as Record<string, unknown> | undefined)?.id || rec.keyId;
      const rawStatus = String(rec.status || '').toUpperCase();
      if (!msgKey) continue;
      const msg = db.messages.find((m) => m.external_message_id === String(msgKey));
      if (!msg) continue;
      const map: Record<string, Message['delivery_status']> = {
        SERVER_ACK: 'enviada',
        DELIVERY_ACK: 'entregue',
        READ: 'lida',
        PLAYED: 'lida',
        ERROR: 'falha',
      };
      if (map[rawStatus]) {
        msg.delivery_status = map[rawStatus];
        updatedStatuses += 1;
      }
    }
    persistDb();
    return { event, processedMessages, updatedStatuses, duplicatesSkipped, optOutsDetected, aiRepliesTriggered, connectionUpdated };
  }

  // 4. Recebimento de mensagem (messages.upsert)
  if (event === 'messages.upsert') {
    const keyObj = (data.key || {}) as Record<string, unknown>;
    const msgId = String(keyObj.id || '');
    const fromMe = Boolean(keyObj.fromMe);
    const remoteJid = String(keyObj.remoteJid || '');
    const senderCandidates = [
      keyObj.remoteJidAlt,
      keyObj.senderPn,
      keyObj.participantAlt,
      data.remoteJidAlt,
      data.senderPn,
      data.sender_pn,
      keyObj.remoteJid,
      keyObj.participant,
      data.from,
      data.sender,
      data.phone,
    ]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
    const preferredSender =
      senderCandidates.find((c) => !c.toLowerCase().includes('@lid') && !c.includes('@g.us') && !c.includes('status@broadcast')) ||
      senderCandidates.find((c) => !c.includes('@g.us') && !c.includes('status@broadcast')) ||
      remoteJid;

    // Ignora mensagens enviadas por nós mesmos e chats de grupo (@g.us)
    if (fromMe || !preferredSender || preferredSender.includes('@g.us') || preferredSender.includes('status@broadcast')) {
      return { event, processedMessages, updatedStatuses, duplicatesSkipped, optOutsDetected, aiRepliesTriggered, connectionUpdated };
    }

    const eventKey = `evo:${msgId}`;
    if (
      msgId &&
      (db.whatsapp_webhook_events.some((e) => e.event_key === eventKey) ||
        db.messages.some((m) => m.external_message_id === msgId))
    ) {
      duplicatesSkipped += 1;
      return { event, processedMessages, updatedStatuses, duplicatesSkipped, optOutsDetected, aiRepliesTriggered, connectionUpdated };
    }

    const rawMsgContent = (data.message || {}) as Record<string, unknown>;
    const msgContent =
      ((rawMsgContent.ephemeralMessage as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined) ||
      ((rawMsgContent.viewOnceMessage as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined) ||
      ((rawMsgContent.viewOnceMessageV2 as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined) ||
      rawMsgContent;
    const textBody = String(
      msgContent.conversation ||
        (msgContent.extendedTextMessage as Record<string, unknown> | undefined)?.text ||
        (msgContent.imageMessage as Record<string, unknown> | undefined)?.caption ||
        (msgContent.videoMessage as Record<string, unknown> | undefined)?.caption ||
        (msgContent.documentMessage as Record<string, unknown> | undefined)?.caption ||
        (msgContent.buttonsResponseMessage as Record<string, unknown> | undefined)?.selectedDisplayText ||
        (msgContent.listResponseMessage as Record<string, unknown> | undefined)?.title ||
        (msgContent.templateButtonReplyMessage as Record<string, unknown> | undefined)?.selectedDisplayText ||
        '',
    ).trim();

    const quotedStanzaId = String(
      data.quotedMessageId ||
        ((msgContent.extendedTextMessage as Record<string, unknown> | undefined)?.contextInfo as Record<string, unknown> | undefined)?.stanzaId ||
        ((msgContent.imageMessage as Record<string, unknown> | undefined)?.contextInfo as Record<string, unknown> | undefined)?.stanzaId ||
        ((msgContent.videoMessage as Record<string, unknown> | undefined)?.contextInfo as Record<string, unknown> | undefined)?.stanzaId ||
        '',
    ).trim();

    const phoneRaw = preferredSender
      .replace(/@s\.whatsapp\.net$/i, '')
      .replace(/@c\.us$/i, '')
      .replace(/@lid$/i, '')
      .split(':')[0];
    const fromPhone = normalizeBrazilianPhone(phoneRaw) || phoneRaw.replace(/\D/g, '') || phoneRaw;
    const contactName = String(data.pushName || '');

    if (msgId) {
      db.whatsapp_webhook_events.unshift({
        event_key: eventKey,
        event_type: event,
        received_at: now,
        processed: true,
      });
      if (db.whatsapp_webhook_events.length > 500) {
        db.whatsapp_webhook_events = db.whatsapp_webhook_events.slice(0, 500);
      }
    }

    const quotedConvId = quotedStanzaId
      ? db.messages.find((m) => m.external_message_id === quotedStanzaId && isSameCompanyId(m.company_id, companyId))?.conversation_id
      : undefined;

    let conv =
      (quotedConvId ? db.conversations.find((c) => isSameCompanyId(c.company_id, companyId) && isSameConversationId(c.id, quotedConvId)) : undefined) ||
      db.conversations.find(
        (c) =>
          isSameCompanyId(c.company_id, companyId) &&
          (normalizeBrazilianPhone(c.whatsapp) === fromPhone || isSameWhatsAppPhone(c.whatsapp, fromPhone)),
      );

    if (!conv) {
      const lead = db.leads.find(
        (l) =>
          !l.deleted_at &&
          isSameCompanyId(l.company_id, companyId) &&
          (normalizeBrazilianPhone(l.whatsapp) === fromPhone ||
            normalizeBrazilianPhone(l.phone) === fromPhone ||
            isSameWhatsAppPhone(l.whatsapp, fromPhone) ||
            isSameWhatsAppPhone(l.phone, fromPhone)),
      );
      conv = {
        id: `conv-${crypto.randomUUID().slice(0, 8)}`,
        company_id: companyId,
        connection_id: matchedConn?.id || null,
        lead_id: lead?.id || '',
        lead_name: lead?.company_name || contactName || `+${fromPhone}`,
        niche: lead?.niche || 'Atendimento receptivo',
        city: lead?.city || '',
        whatsapp: fromPhone,
        status: 'ia_ativa',
        consent_status: 'autorizado',
        agent_enabled: db.ai_agent.is_active,
        auto_messages_paused: false,
        sales_stage: 'Primeiro atendimento',
        window_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        last_message_preview: textBody,
        last_message_at: now,
        unread_count: 1,
        updated_at: now,
      };
      db.conversations.unshift(conv);
    } else {
      conv.last_message_preview = textBody;
      conv.last_message_at = now;
      conv.unread_count += 1;
      conv.window_expires_at = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      conv.updated_at = now;
    }

    const inboundMsg: Message = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      conversation_id: conv.id,
      company_id: companyId,
      external_message_id: msgId || null,
      direction: 'inbound',
      sender_type: 'lead',
      message_type: 'text',
      body: textBody || '[mídia recebida]',
      delivery_status: 'lida',
      created_at: now,
    };
    db.messages.push(inboundMsg);
    processedMessages += 1;

    // Opt-out imediato obrigatório (SAIR / PARAR / CANCELAR)
    if (OPT_OUT_REGEX.test(textBody)) {
      conv.status = 'opt_out';
      conv.consent_status = 'revogado';
      conv.agent_enabled = false;
      conv.auto_messages_paused = true;
      if (!isPhoneSuppressed(conv.whatsapp)) {
        db.suppression_list.unshift({
          id: `sup-${crypto.randomUUID().slice(0, 8)}`,
          identifier: conv.whatsapp,
          channel: 'whatsapp',
          reason: `Opt-out automático detectado: "${textBody.slice(0, 80)}"`,
          created_at: now,
        });
      }
      optOutsDetected += 1;
      persistDb();
      await persistConversationToSupabase(conv);
      await persistMessageToSupabase(inboundMsg);
      logActivity('whatsapp', conv.id, 'opt_out', `Opt-out imediato registrado para ${conv.lead_name}`, 'Webhook Evolution');
      return { event, processedMessages, updatedStatuses, duplicatesSkipped, optOutsDetected, aiRepliesTriggered, connectionUpdated };
    }

    persistDb();
    await persistConversationToSupabase(conv);
    await persistMessageToSupabase(inboundMsg);

    // Resposta autônoma pelo agente Gemini (com trava contra concorrência na mesma conversa)
    const shouldAutoReply =
      db.ai_agent.is_active &&
      conv.status === 'ia_ativa' &&
      conv.agent_enabled !== false &&
      !conv.auto_messages_paused &&
      GeminiService.isConfigured() &&
      Boolean(textBody);

    if (shouldAutoReply && !conversationLocks.has(conv.id)) {
      conversationLocks.add(conv.id);
      try {
        const recentMsgs = db.messages
          .filter((m) => isSameConversationId(m.conversation_id, conv.id))
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
          .slice(-10)
          .map((m) => `${m.direction === 'inbound' ? 'Cliente' : 'Agência'}: ${m.body}`)
          .join('\n');

        const leadInfo = conv.lead_id ? `ID do lead no CRM: ${conv.lead_id}` : 'Lead ainda não vinculado no CRM.';
        const prompt = [
          `Você recebeu uma mensagem real no WhatsApp da conversa ${conv.id}.`,
          `Empresa/Contato: ${conv.lead_name} | Nicho: ${conv.niche} | Estágio atual: ${conv.sales_stage}`,
          leadInfo,
          `Histórico recente:\n${recentMsgs}`,
          `Nova mensagem do cliente: "${textBody}"`,
          'Responda de forma natural, educada, consultiva e objetiva em português brasileiro. Se necessário, use as ferramentas (get_product_pricing, get_demonstration_url, create_demonstration, update_demonstration, update_sales_stage, request_human_handoff). Você tem autonomia total para criar, personalizar e salvar uma demonstração real para a empresa quando fizer sentido na venda. Retorne apenas o texto final a enviar ao cliente.',
        ].join('\n\n');

        const aiRes = await GeminiService.run({
          companyId,
          workerName: 'sales_whatsapp',
          taskType: 'resposta_whatsapp_autonoma',
          prompt,
          leadId: conv.lead_id || null,
          conversationId: conv.id,
          enableTools: true,
          maxToolTurns: 4,
          sendWhatsApp: async (cId, t, s) => {
            const r = await sendWhatsAppMessage({ companyId, conversationId: cId, senderType: s, body: t });
            return { ok: r.ok, error: r.error, delivery_status: r.delivery_status };
          },
        });

        const alreadySentViaTool = aiRes.toolsCalled.some((t) => t.name === 'send_whatsapp_message' && t.ok);
        if (!alreadySentViaTool && aiRes.text) {
          await sendWhatsAppMessage({
            companyId,
            conversationId: conv.id,
            senderType: 'ai_agent',
            body: aiRes.text,
          });
        }
        aiRepliesTriggered += 1;
      } catch (err) {
        console.error('Erro na resposta automática Gemini/Evolution:', err);
      } finally {
        conversationLocks.delete(conv.id);
      }
    }
  }

  persistDb();
  return { event, processedMessages, updatedStatuses, duplicatesSkipped, optOutsDetected, aiRepliesTriggered, connectionUpdated };
}

registerBridgeInboundAiHandler(async ({ companyId, conversation, messageBody, fetchImpl }) => {
  if (!GeminiService.isConfigured()) return;
  const db = loadDb();
  try {
    const recentMsgs = db.messages
      .filter((m) => isSameConversationId(m.conversation_id, conversation.id))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .slice(-10)
      .map((m) => `${m.direction === 'inbound' ? 'Cliente' : 'Agência'}: ${m.body}`)
      .join('\n');

    const leadInfo = conversation.lead_id
      ? `ID do lead no CRM: ${conversation.lead_id}`
      : 'Lead ainda não vinculado no CRM.';
    const prompt = [
      `Você recebeu uma mensagem real no WhatsApp (via Bridge Local) da conversa ${conversation.id}.`,
      `Empresa/Contato: ${conversation.lead_name} | Nicho: ${conversation.niche} | Estágio atual: ${conversation.sales_stage}`,
      leadInfo,
      `Histórico recente:\n${recentMsgs}`,
      `Nova mensagem do cliente: "${messageBody}"`,
      'Responda de forma natural, educada, consultiva e objetiva em português brasileiro. Se necessário, use as ferramentas internas disponíveis (get_whatsapp_connection_status, find_whatsapp_contacts, get_product_pricing, get_demonstration_url, create_demonstration, update_demonstration, update_sales_stage, request_human_handoff). Retorne apenas o texto final a enviar ao cliente.',
    ].join('\n\n');

    const aiRes = await GeminiService.run({
      companyId,
      workerName: 'sales_whatsapp',
      taskType: 'resposta_whatsapp_autonoma',
      prompt,
      leadId: conversation.lead_id || null,
      conversationId: conversation.id,
      enableTools: true,
      maxToolTurns: 4,
      sendWhatsApp: async (cId, t, s) => {
        const r = await sendWhatsAppMessage(
          { companyId, conversationId: cId, senderType: s, body: t },
          fetchImpl || fetch,
        );
        return { ok: r.ok, error: r.error, delivery_status: r.delivery_status };
      },
    });

    const alreadySentViaTool = aiRes.toolsCalled.some(
      (t) => (t.name === 'send_whatsapp_message' || t.name === 'send_whatsapp_to_target') && t.ok,
    );
    if (!alreadySentViaTool && aiRes.text) {
      await sendWhatsAppMessage(
        {
          companyId,
          conversationId: conversation.id,
          senderType: 'ai_agent',
          body: aiRes.text,
        },
        fetchImpl || fetch,
      );
    }
  } catch (err) {
    console.error('Erro na resposta automática Gemini/Bridge:', err);
  }
});
