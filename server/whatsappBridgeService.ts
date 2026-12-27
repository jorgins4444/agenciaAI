import crypto from 'node:crypto';
import { z } from 'zod';
import {
  DEFAULT_COMPANY_ID,
  isSupabaseMode,
  loadDb,
  logActivity,
  persistDb,
} from './store.ts';
import {
  diagnoseAblyBridgeChannels,
  fetchAblyChannelMessages,
  fetchAblyChannelPresence,
  getAblyBridgeEnvConfig,
  publishToAblyChannel,
  resolveCommandChannel,
  resolveEventChannel,
  type AblyBridgeDiagnosticResult,
  type BridgeCommandEnvelope,
} from './ablyService.ts';
import {
  deleteBridgeFromSupabase,
  findConversationById,
  hasSupabaseEventId,
  invalidateWhatsAppInboxCache,
  isSameCompanyId,
  isSameConversationId,
  isSameWhatsAppPhone,
  loadBridgesFromSupabase,
  loadCommandsFromSupabase,
  loadConversationByIdFromSupabase,
  loadWhatsAppInboxFromSupabase,
  persistBridgeRecordToSupabase,
  persistCommandToSupabase,
  persistContactToSupabase,
  persistConversationToSupabase,
  persistMessageToSupabase,
  persistWebhookEventToSupabase,
} from './whatsappBridgeDb.ts';
import { normalizeBrazilianPhone } from './tavilyService.ts';
import type {
  Conversation,
  Lead,
  Message,
  WhatsAppBridge,
  WhatsAppCommand,
  WhatsAppContact,
} from '../src/types/domain.ts';

const OPT_OUT_REGEX = /\b(sair|parar|cancelar|nao quero|não quero|opt[\s-]?out|stop|descadastrar)\b/i;
const DEFAULT_HEARTBEAT_TTL_SEC = 120;
const WEBHOOK_MAX_AGE_MS = 5 * 60 * 1000;
const MAX_COMMANDS_PER_MIN_PER_BRIDGE = 60;
const COMMAND_DEDUP_WINDOW_MS = 30 * 1000;
const ABLY_SYNC_THROTTLE_MS = 5_000;

const bridgeBurstBuckets = new Map<string, { count: number; resetAt: number }>();
const bridgeConversationLocks = new Set<string>();
const bridgeOutboundSendLocks = new Set<string>();
const lastAblySyncByCompany = new Map<string, number>();

export type BridgeInboundAiCallback = (params: {
  companyId: string;
  bridgeId: string;
  conversation: Conversation;
  messageBody: string;
  fetchImpl?: typeof fetch;
}) => Promise<void>;

let inboundAiCallback: BridgeInboundAiCallback | null = null;

export function registerBridgeInboundAiHandler(handler: BridgeInboundAiCallback): void {
  inboundAiCallback = handler;
}

export function normalizePhoneDigits(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/:\d+(?=@|$)/g, '')
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@c\.us$/i, '')
    .replace(/@lid$/i, '')
    .trim();
  const normalizedBr = normalizeBrazilianPhone(cleaned);
  if (normalizedBr) return normalizedBr;
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length >= 10 && digits.length <= 15) return digits;
  return '';
}

export function isValidWhatsAppPhone(raw: string): boolean {
  const digits = normalizePhoneDigits(raw);
  return digits.length >= 10 && digits.length <= 15;
}

export function isBridgePhoneSuppressed(phone: string): boolean {
  const db = loadDb();
  const normalized = normalizePhoneDigits(phone);
  if (!normalized) return false;
  return db.suppression_list.some((s) => normalizePhoneDigits(s.identifier) === normalized);
}

export function isBridgePersistentExternal(bridge: WhatsAppBridge): boolean {
  return bridge.metadata?.persistent_external === true;
}

export function evaluateBridgeExpiration(
  bridge: WhatsAppBridge,
  nowMs = Date.now(),
): WhatsAppBridge {
  // Se o servidor externo está em modo conexão persistente, não derruba status/sessão
  // apenas por navegar entre telas ou intervalos silenciosos sem mensagens;
  // apenas eventos explícitos de desconexão/erro alteram o estado.
  if (isBridgePersistentExternal(bridge)) {
    return bridge;
  }
  const ttlSec = Math.max(30, Math.min(86_400, Number(bridge.heartbeat_ttl_sec) || DEFAULT_HEARTBEAT_TTL_SEC));
  if (bridge.status === 'online') {
    const lastSeenMs = bridge.last_seen_at ? Date.parse(bridge.last_seen_at) : NaN;
    if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs > ttlSec * 1000) {
      bridge.status = 'offline';
      if (bridge.whatsapp_status === 'conectado') {
        bridge.whatsapp_status = 'desconectado';
      }
      bridge.updated_at = new Date(nowMs).toISOString();
    }
  }
  return bridge;
}

export function ensureDefaultBridge(companyId: string): WhatsAppBridge {
  const db = loadDb();
  if (!db.whatsapp_bridges) db.whatsapp_bridges = [];
  const env = getAblyBridgeEnvConfig();
  const bridgeId = env.defaultBridgeId || 'empresa-principal';

  let existing = db.whatsapp_bridges.find(
    (b) => isSameCompanyId(b.company_id, companyId) && b.bridge_id === bridgeId,
  );
  if (!existing) {
    const now = new Date().toISOString();
    existing = {
      id: `wabridge-${crypto.randomUUID().slice(0, 8)}`,
      company_id: companyId,
      bridge_id: bridgeId,
      name: 'Bridge Principal (Windows Baileys)',
      status: 'offline',
      whatsapp_status: 'desconectado',
      phone_number: '',
      command_channel: env.defaultCommandChannel,
      event_channel: env.defaultEventChannel,
      heartbeat_ttl_sec: 1800,
      last_seen_at: null,
      last_inbound_at: null,
      last_outbound_at: null,
      last_error: null,
      metadata: { persistent_external: true },
      created_at: now,
      updated_at: now,
    };
    db.whatsapp_bridges.unshift(existing);
    persistDb();
    void persistBridgeRecordToSupabase(existing);
  }
  return evaluateBridgeExpiration(existing);
}

export function listBridges(companyId: string, nowMs = Date.now()): WhatsAppBridge[] {
  const db = loadDb();
  if (!db.whatsapp_bridges) db.whatsapp_bridges = [];
  const scoped = db.whatsapp_bridges.filter((b) => isSameCompanyId(b.company_id, companyId));
  if (scoped.length === 0) {
    ensureDefaultBridge(companyId);
  }
  let changed = false;
  const list = db.whatsapp_bridges
    .filter((b) => isSameCompanyId(b.company_id, companyId))
    .map((b) => {
      const before = b.status;
      evaluateBridgeExpiration(b, nowMs);
      if (b.status !== before) changed = true;
      return b;
    });
  if (changed) {
    persistDb();
  }
  return list;
}

export function getActiveOnlineBridge(companyId: string, preferredBridgeId?: string, nowMs = Date.now()): WhatsAppBridge | null {
  const list = listBridges(companyId, nowMs);
  if (preferredBridgeId) {
    const exact = list.find((b) => b.bridge_id === preferredBridgeId);
    if (exact) return exact;
  }
  return (
    list.find((b) => b.status === 'online' && b.whatsapp_status === 'conectado') ||
    list.find((b) => b.status === 'online') ||
    null
  );
}

export function registerOrUpdateBridge(params: {
  companyId: string;
  bridge_id: string;
  name?: string;
  command_channel?: string;
  event_channel?: string;
  heartbeat_ttl_sec?: number;
  phone_number?: string;
  persistent_external?: boolean;
}): WhatsAppBridge {
  const db = loadDb();
  if (!db.whatsapp_bridges) db.whatsapp_bridges = [];
  const now = new Date().toISOString();
  const env = getAblyBridgeEnvConfig();
  const cleanId = params.bridge_id.trim();

  const existing = db.whatsapp_bridges.find(
    (b) => isSameCompanyId(b.company_id, params.companyId) && b.bridge_id === cleanId,
  );
  if (existing) {
    if (params.name !== undefined) existing.name = params.name.trim() || existing.name;
    if (params.command_channel !== undefined) existing.command_channel = params.command_channel.trim();
    if (params.event_channel !== undefined) existing.event_channel = params.event_channel.trim();
    if (params.heartbeat_ttl_sec !== undefined) {
      existing.heartbeat_ttl_sec = Math.max(30, Math.min(86_400, Math.round(params.heartbeat_ttl_sec)));
    }
    if (params.phone_number !== undefined) existing.phone_number = normalizePhoneDigits(params.phone_number) || params.phone_number.trim();
    if (params.persistent_external !== undefined) {
      existing.metadata = {
        ...(existing.metadata || {}),
        persistent_external: params.persistent_external,
      };
    }
    existing.updated_at = now;
    persistDb();
    void persistBridgeRecordToSupabase(existing);
    return evaluateBridgeExpiration(existing);
  }

  const created: WhatsAppBridge = {
    id: `wabridge-${crypto.randomUUID().slice(0, 8)}`,
    company_id: params.companyId,
    bridge_id: cleanId,
    name: params.name?.trim() || `Bridge ${cleanId}`,
    status: 'offline',
    whatsapp_status: 'desconectado',
    phone_number: params.phone_number ? normalizePhoneDigits(params.phone_number) || params.phone_number.trim() : '',
    command_channel: params.command_channel?.trim() ?? env.defaultCommandChannel,
    event_channel: params.event_channel?.trim() ?? env.defaultEventChannel,
    heartbeat_ttl_sec: params.heartbeat_ttl_sec
      ? Math.max(30, Math.min(86_400, Math.round(params.heartbeat_ttl_sec)))
      : DEFAULT_HEARTBEAT_TTL_SEC,
    last_seen_at: null,
    last_inbound_at: null,
    last_outbound_at: null,
    last_error: null,
    metadata: params.persistent_external !== undefined ? { persistent_external: params.persistent_external } : {},
    created_at: now,
    updated_at: now,
  };
  db.whatsapp_bridges.unshift(created);
  persistDb();
  void persistBridgeRecordToSupabase(created);
  return created;
}

export function deleteBridgeRecord(companyId: string, bridgeId: string): boolean {
  const db = loadDb();
  if (!db.whatsapp_bridges) return false;
  const before = db.whatsapp_bridges.length;
  db.whatsapp_bridges = db.whatsapp_bridges.filter(
    (b) => !(isSameCompanyId(b.company_id, companyId) && b.bridge_id === bridgeId),
  );
  if (db.whatsapp_bridges.length === before) return false;
  persistDb();
  void deleteBridgeFromSupabase(companyId, bridgeId);
  return true;
}

export function findOrCreateWhatsAppContact(params: {
  companyId: string;
  phone: string;
  displayName?: string;
  profileName?: string;
  leadId?: string | null;
  connectionId?: string | null;
}): { contact: WhatsAppContact; lead: Lead | null; created: boolean } {
  const db = loadDb();
  if (!db.whatsapp_contacts) db.whatsapp_contacts = [];
  const phoneE164 = normalizePhoneDigits(params.phone);
  const waId = `${phoneE164}@s.whatsapp.net`;
  const now = new Date().toISOString();

  const matchedLead =
    (params.leadId
      ? db.leads.find(
          (l) => !l.deleted_at && isSameCompanyId(l.company_id, params.companyId) && isSameConversationId(l.id, params.leadId),
        )
      : null) ||
    db.leads.find(
      (l) =>
        !l.deleted_at &&
        isSameCompanyId(l.company_id, params.companyId) &&
        (isSameWhatsAppPhone(l.whatsapp, phoneE164) || isSameWhatsAppPhone(l.phone, phoneE164)),
    ) ||
    null;

  let contact = db.whatsapp_contacts.find(
    (c) =>
      isSameCompanyId(c.company_id, params.companyId) &&
      (normalizePhoneDigits(c.phone_e164) === phoneE164 || c.wa_id === waId),
  ) || db.whatsapp_contacts.find(
    (c) =>
      isSameCompanyId(c.company_id, params.companyId) &&
      isSameWhatsAppPhone(c.phone_e164, phoneE164),
  );

  if (contact) {
    let changed = false;
    if (!contact.lead_id && matchedLead) {
      contact.lead_id = matchedLead.id;
      changed = true;
    }
    if (params.displayName && !contact.display_name) {
      contact.display_name = params.displayName.trim();
      changed = true;
    }
    if (params.profileName && contact.profile_name !== params.profileName.trim()) {
      contact.profile_name = params.profileName.trim();
      changed = true;
    }
    if (changed) {
      contact.updated_at = now;
      persistDb();
      void persistContactToSupabase(contact);
    }
    return { contact, lead: matchedLead, created: false };
  }

  contact = {
    id: `wacontact-${crypto.randomUUID().slice(0, 8)}`,
    company_id: params.companyId,
    connection_id: params.connectionId || null,
    lead_id: matchedLead?.id || null,
    wa_id: waId,
    phone_e164: phoneE164,
    display_name:
      params.displayName?.trim() ||
      matchedLead?.contact_name ||
      matchedLead?.company_name ||
      `+${phoneE164}`,
    profile_name: params.profileName?.trim() || '',
    created_at: now,
    updated_at: now,
  };
  db.whatsapp_contacts.unshift(contact);
  persistDb();
  void persistContactToSupabase(contact);
  return { contact, lead: matchedLead, created: true };
}

export function listUnifiedWhatsAppContacts(companyId: string, searchQuery = '') {
  const db = loadDb();
  const q = searchQuery.trim().toLowerCase();
  const contacts = (db.whatsapp_contacts || []).filter((c) => isSameCompanyId(c.company_id, companyId));
  const leads = db.leads.filter(
    (l) => !l.deleted_at && isSameCompanyId(l.company_id, companyId) && (l.whatsapp || l.phone),
  );

  const byPhone = new Map<
    string,
    {
      contact_id: string | null;
      lead_id: string | null;
      name: string;
      company_name: string;
      phone: string;
      consent_status: 'pendente' | 'autorizado' | 'revogado';
      conversation_id: string | null;
      suppressed: boolean;
    }
  >();

  for (const c of contacts) {
    const phone = normalizePhoneDigits(c.phone_e164);
    if (!phone) continue;
    const conv = db.conversations.find(
      (x) => isSameCompanyId(x.company_id, companyId) && isSameWhatsAppPhone(x.whatsapp, phone),
    );
    const lead = c.lead_id ? leads.find((l) => isSameConversationId(l.id, c.lead_id)) : undefined;
    byPhone.set(phone, {
      contact_id: c.id,
      lead_id: lead?.id || c.lead_id || null,
      name: c.display_name || c.profile_name || lead?.company_name || `+${phone}`,
      company_name: lead?.company_name || c.display_name || `+${phone}`,
      phone,
      consent_status: conv?.consent_status || lead?.consent_status || 'pendente',
      conversation_id: conv?.id || null,
      suppressed: isBridgePhoneSuppressed(phone),
    });
  }

  for (const l of leads) {
    const phone = normalizePhoneDigits(l.whatsapp || l.phone);
    if (!phone) continue;
    const existing = byPhone.get(phone);
    const conv = db.conversations.find(
      (x) => isSameCompanyId(x.company_id, companyId) && isSameWhatsAppPhone(x.whatsapp, phone),
    );
    if (!existing) {
      byPhone.set(phone, {
        contact_id: null,
        lead_id: l.id,
        name: l.contact_name || l.company_name,
        company_name: l.company_name,
        phone,
        consent_status: conv?.consent_status || l.consent_status,
        conversation_id: conv?.id || null,
        suppressed: isBridgePhoneSuppressed(phone),
      });
    } else if (!existing.lead_id) {
      existing.lead_id = l.id;
      existing.company_name = l.company_name;
    }
  }

  const all = Array.from(byPhone.values());
  if (!q) return all.slice(0, 100);
  const qDigits = q.replace(/\D/g, '');
  return all
    .filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.company_name.toLowerCase().includes(q) ||
        (qDigits ? item.phone.includes(qDigits) : item.phone.includes(q)),
    )
    .slice(0, 100);
}

export async function dispatchBridgeCommand(
  params: {
    companyId: string;
    bridgeId?: string;
    action: WhatsAppCommand['action'];
    payload: Record<string, unknown>;
    conversationId?: string | null;
    messageId?: string | null;
    idempotencyKey?: string;
    actor?: string;
    allowWhenOffline?: boolean;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  duplicate?: boolean;
  command: WhatsAppCommand;
  bridge: WhatsAppBridge;
  error?: string;
}> {
  const db = loadDb();
  if (!db.whatsapp_commands) db.whatsapp_commands = [];

  const env = getAblyBridgeEnvConfig();
  const targetBridgeId = (params.bridgeId || env.defaultBridgeId || 'empresa-principal').trim();
  const bridge =
    listBridges(params.companyId).find((b) => b.bridge_id === targetBridgeId) ||
    registerOrUpdateBridge({ companyId: params.companyId, bridge_id: targetBridgeId });

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // Proteção contra duplicidade de comando via chave de idempotência + janela móvel para send_message
  const computedIdemKey =
    params.idempotencyKey ||
    crypto
      .createHash('sha256')
      .update(
        `${params.companyId}:${bridge.bridge_id}:${params.action}:${JSON.stringify(params.payload)}:${Math.floor(nowMs / COMMAND_DEDUP_WINDOW_MS)}`,
      )
      .digest('hex')
      .slice(0, 32);

  const payloadText =
    params.action === 'send_message' && typeof params.payload?.text === 'string'
      ? params.payload.text.trim()
      : '';
  const payloadPhone =
    params.action === 'send_message'
      ? normalizePhoneDigits(String(params.payload?.phone || params.payload?.number || params.payload?.to || ''))
      : '';

  const duplicateCmd = db.whatsapp_commands.find((c) => {
    if (!isSameCompanyId(c.company_id, params.companyId)) return false;
    if (c.status === 'falha' || c.status === 'duplicado') return false;
    if (c.idempotency_key === computedIdemKey) return true;
    if (params.action === 'send_message' && c.action === 'send_message' && payloadText && payloadPhone) {
      const ageMs = nowMs - (Date.parse(c.created_at) || 0);
      if (ageMs >= 0 && ageMs < COMMAND_DEDUP_WINDOW_MS) {
        const cPayload = (c.payload && typeof c.payload === 'object' ? c.payload : {}) as Record<string, unknown>;
        const cText = typeof cPayload.text === 'string' ? cPayload.text.trim() : '';
        const cPhone = normalizePhoneDigits(String(cPayload.phone || cPayload.number || cPayload.to || ''));
        if (cText === payloadText && cPhone === payloadPhone) {
          return true;
        }
      }
    }
    return false;
  });
  if (duplicateCmd) {
    return {
      ok: false,
      duplicate: true,
      command: duplicateCmd,
      bridge,
      error: 'Comando duplicado bloqueado por idempotência.',
    };
  }

  // Controle de limite de envio para evitar abuso (por bridge/minuto)
  const bucket = bridgeBurstBuckets.get(bridge.bridge_id);
  if (!bucket || nowMs >= bucket.resetAt) {
    bridgeBurstBuckets.set(bridge.bridge_id, { count: 1, resetAt: nowMs + 60_000 });
  } else if (bucket.count >= MAX_COMMANDS_PER_MIN_PER_BRIDGE) {
    const failedCmd: WhatsAppCommand = {
      id: `wacmd-${crypto.randomUUID().slice(0, 8)}`,
      company_id: params.companyId,
      command_id: crypto.randomUUID(),
      bridge_id: bridge.bridge_id,
      conversation_id: params.conversationId || null,
      message_id: params.messageId || null,
      action: params.action,
      payload: params.payload,
      status: 'falha',
      attempts: 0,
      idempotency_key: computedIdemKey,
      error_message: 'Limite de segurança por minuto do Bridge atingido.',
      created_at: nowIso,
      published_at: null,
      processed_at: nowIso,
    };
    db.whatsapp_commands.unshift(failedCmd);
    persistDb();
    void persistCommandToSupabase(failedCmd);
    return {
      ok: false,
      command: failedCmd,
      bridge,
      error: failedCmd.error_message || undefined,
    };
  } else {
    bucket.count += 1;
  }

  const commandId = crypto.randomUUID();
  const command: WhatsAppCommand = {
    id: `wacmd-${crypto.randomUUID().slice(0, 8)}`,
    company_id: params.companyId,
    command_id: commandId,
    bridge_id: bridge.bridge_id,
    conversation_id: params.conversationId || null,
    message_id: params.messageId || null,
    action: params.action,
    payload: params.payload,
    status: 'pendente',
    attempts: 1,
    idempotency_key: computedIdemKey,
    error_message: null,
    created_at: nowIso,
    published_at: null,
    processed_at: null,
  };

  if (bridge.status !== 'online' && !params.allowWhenOffline && params.action === 'send_message') {
    command.status = 'falha';
    command.error_message = `Bridge "${bridge.bridge_id}" está offline no momento. Verifique se o serviço local Windows está ativo no Ably com o mesmo canal e chave.`;
    command.processed_at = nowIso;
    db.whatsapp_commands.unshift(command);
    if (db.whatsapp_commands.length > 300) db.whatsapp_commands = db.whatsapp_commands.slice(0, 300);
    persistDb();
    void persistCommandToSupabase(command);
    return {
      ok: false,
      command,
      bridge,
      error: command.error_message,
    };
  }

  const channel = resolveCommandChannel(bridge.command_channel);
  const envelope: BridgeCommandEnvelope = {
    commandId,
    bridgeId: bridge.bridge_id,
    action: params.action,
    payload: params.payload,
    createdAt: nowIso,
  };

  db.whatsapp_commands.unshift(command);
  if (db.whatsapp_commands.length > 300) {
    db.whatsapp_commands = db.whatsapp_commands.slice(0, 300);
  }

  const pubRes = await publishToAblyChannel(channel, envelope, fetchImpl);
  if (pubRes.ok) {
    command.status = 'publicado';
    command.published_at = new Date().toISOString();
    bridge.last_outbound_at = command.published_at;
    bridge.last_error = null;
    if (params.action === 'reconnect' && bridge.whatsapp_status === 'desconectado') {
      bridge.whatsapp_status = 'reconectando';
    }
    bridge.updated_at = command.published_at;
  } else {
    command.status = 'falha';
    command.error_message = pubRes.error || 'Erro ao publicar comando no Ably.';
    command.processed_at = new Date().toISOString();
    bridge.last_error = command.error_message;
    bridge.updated_at = command.processed_at;
  }

  persistDb();
  await Promise.all([persistCommandToSupabase(command), persistBridgeRecordToSupabase(bridge)]);

  logActivity(
    'whatsapp_bridge',
    bridge.bridge_id,
    `cmd_${params.action}`,
    pubRes.ok
      ? `Comando ${params.action} publicado no canal Ably (${bridge.bridge_id}).`
      : `Falha ao publicar comando ${params.action}: ${command.error_message}`,
    params.actor || 'Sistema',
  );

  return {
    ok: pubRes.ok,
    command,
    bridge,
    error: pubRes.ok ? undefined : command.error_message || undefined,
  };
}

export async function retryBridgeCommand(
  companyId: string,
  commandId: string,
  actor = 'Usuário',
  fetchImpl: typeof fetch = fetch,
) {
  const db = loadDb();
  const cmd = (db.whatsapp_commands || []).find(
    (c) => isSameCompanyId(c.company_id, companyId) && c.command_id === commandId,
  );
  if (!cmd) return { ok: false, error: 'Comando não encontrado.' };

  const bridge =
    listBridges(companyId).find((b) => b.bridge_id === cmd.bridge_id) ||
    registerOrUpdateBridge({ companyId, bridge_id: cmd.bridge_id });
  const channel = resolveCommandChannel(bridge.command_channel);

  cmd.attempts += 1;
  const now = new Date().toISOString();
  const pubRes = await publishToAblyChannel(
    channel,
    {
      commandId: cmd.command_id,
      bridgeId: cmd.bridge_id,
      action: cmd.action,
      payload: cmd.payload,
      createdAt: cmd.created_at,
    },
    fetchImpl,
  );

  if (pubRes.ok) {
    cmd.status = 'publicado';
    cmd.published_at = now;
    cmd.error_message = null;
    bridge.last_outbound_at = now;
    bridge.last_error = null;
    if (cmd.message_id) {
      const msg = db.messages.find((m) => isSameConversationId(m.id, cmd.message_id));
      if (msg && msg.delivery_status === 'falha') {
        msg.delivery_status = 'pendente';
        msg.error_reason = null;
        await persistMessageToSupabase(msg);
      }
    }
  } else {
    cmd.status = 'falha';
    cmd.error_message = pubRes.error || 'Falha na nova tentativa via Ably.';
  }

  persistDb();
  await Promise.all([persistCommandToSupabase(cmd), persistBridgeRecordToSupabase(bridge)]);
  logActivity('whatsapp_bridge', bridge.bridge_id, 'retry_command', `Reenvio #${cmd.attempts} do comando ${cmd.action}`, actor);
  return { ok: pubRes.ok, command: cmd, error: pubRes.error };
}

export async function startOrFindConversation(params: {
  companyId: string;
  bridgeId?: string;
  contactId?: string;
  leadId?: string;
  toPhone?: string;
  actor?: string;
  authorizeContact?: boolean;
}): Promise<{
  ok: boolean;
  statusCode?: number;
  created?: boolean;
  conversation?: Conversation;
  error?: string;
}> {
  const db = loadDb();

  let contactRecord: WhatsAppContact | undefined;
  if (params.contactId) {
    contactRecord = (db.whatsapp_contacts || []).find(
      (c) =>
        isSameCompanyId(c.company_id, params.companyId) &&
        isSameConversationId(c.id, params.contactId),
    );
    if (!contactRecord) {
      await loadWhatsAppInboxFromSupabase(params.companyId, true);
      contactRecord = (db.whatsapp_contacts || []).find(
        (c) =>
          isSameCompanyId(c.company_id, params.companyId) &&
          isSameConversationId(c.id, params.contactId),
      );
    }
    if (!contactRecord) {
      return { ok: false, statusCode: 404, error: 'Contato não encontrado.' };
    }
  }

  let leadRecord: Lead | undefined;
  const targetLeadId = params.leadId || contactRecord?.lead_id || '';
  if (targetLeadId) {
    leadRecord = db.leads.find(
      (l) =>
        isSameConversationId(l.id, targetLeadId) &&
        !l.deleted_at &&
        isSameCompanyId(l.company_id, params.companyId),
    );
  }

  const rawPhone =
    contactRecord?.phone_e164 ||
    params.toPhone ||
    leadRecord?.whatsapp ||
    leadRecord?.phone ||
    '';

  const normalizedPhone = normalizePhoneDigits(rawPhone);
  if (!normalizedPhone || !isValidWhatsAppPhone(normalizedPhone)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Número de telefone WhatsApp inválido. Informe DDI + DDD + número (ex.: 5599981234567).',
    };
  }

  if (isBridgePhoneSuppressed(normalizedPhone)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Não é permitido iniciar conversa: número presente na lista de supressão (opt-out).',
    };
  }

  if (leadRecord?.consent_status === 'revogado') {
    return {
      ok: false,
      statusCode: 403,
      error: 'Não é permitido iniciar conversa: consentimento revogado para este lead.',
    };
  }

  let existing =
    db.conversations.find(
      (c) =>
        isSameCompanyId(c.company_id, params.companyId) &&
        normalizePhoneDigits(c.whatsapp) === normalizedPhone,
    ) ||
    db.conversations.find(
      (c) =>
        isSameCompanyId(c.company_id, params.companyId) &&
        isSameWhatsAppPhone(c.whatsapp, normalizedPhone),
    );

  if (!existing) {
    await loadWhatsAppInboxFromSupabase(params.companyId, true);
    existing =
      db.conversations.find(
        (c) =>
          isSameCompanyId(c.company_id, params.companyId) &&
          normalizePhoneDigits(c.whatsapp) === normalizedPhone,
      ) ||
      db.conversations.find(
        (c) =>
          isSameCompanyId(c.company_id, params.companyId) &&
          isSameWhatsAppPhone(c.whatsapp, normalizedPhone),
      );
  }

  if (existing) {
    if (existing.status === 'opt_out' || existing.consent_status === 'revogado') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Não é permitido reabrir conversa: contato em opt-out ou consentimento revogado.',
      };
    }
    let updatedExisting = false;
    if (leadRecord && !existing.lead_id) {
      existing.lead_id = leadRecord.id;
      if (!existing.lead_name || existing.lead_name.startsWith('+')) {
        existing.lead_name = leadRecord.company_name;
      }
      if (!existing.niche || existing.niche === 'Atendimento WhatsApp' || existing.niche === 'Atendimento direto') {
        existing.niche = leadRecord.niche || existing.niche;
      }
      if (!existing.city && leadRecord.city) existing.city = leadRecord.city;
      updatedExisting = true;
    }
    if (params.authorizeContact && existing.consent_status !== 'autorizado') {
      const nowAuth = new Date().toISOString();
      existing.consent_status = 'autorizado';
      if (existing.status === 'aguardando_autorizacao') {
        existing.status = 'humano';
      }
      existing.updated_at = nowAuth;
      updatedExisting = true;
      if (leadRecord && leadRecord.consent_status !== 'autorizado') {
        leadRecord.consent_status = 'autorizado';
        leadRecord.consent_origin = 'Autorização confirmada ao abrir conversa';
        leadRecord.consent_date = nowAuth;
        leadRecord.updated_at = nowAuth;
        db.consents.unshift({
          id: `cns-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: leadRecord.id,
          channel: 'whatsapp',
          status: 'autorizado',
          origin: 'Painel Conversas / WhatsApp',
          evidence_note: `Autorizado por ${params.actor || 'Operador'} ao abrir conversa existente`,
          recorded_at: nowAuth,
          recorded_by: params.actor || 'Operador',
        });
      }
    }
    if (updatedExisting) {
      persistDb();
      let savedExisting = await persistConversationToSupabase(existing);
      if (!savedExisting) {
        savedExisting = await persistConversationToSupabase(existing);
      }
      if (isSupabaseMode() && !savedExisting) {
        return {
          ok: false,
          statusCode: 503,
          error: 'Não foi possível atualizar a conversa no banco de dados. Tente novamente.',
        };
      }
      invalidateWhatsAppInboxCache(params.companyId);
    }
    return { ok: true, statusCode: 200, created: false, conversation: existing };
  }

  const now = new Date().toISOString();
  const resolvedContact = findOrCreateWhatsAppContact({
    companyId: params.companyId,
    phone: normalizedPhone,
    displayName: contactRecord?.display_name || leadRecord?.company_name,
    leadId: leadRecord?.id || null,
  });

  const initialConsent: Conversation['consent_status'] =
    params.authorizeContact
      ? 'autorizado'
      : leadRecord?.consent_status || (!leadRecord ? 'autorizado' : 'pendente');

  if (params.authorizeContact && leadRecord && leadRecord.consent_status !== 'autorizado') {
    leadRecord.consent_status = 'autorizado';
    leadRecord.consent_origin = 'Autorização confirmada ao iniciar conversa';
    leadRecord.consent_date = now;
    leadRecord.updated_at = now;
    db.consents.unshift({
      id: `cns-${crypto.randomUUID().slice(0, 8)}`,
      lead_id: leadRecord.id,
      channel: 'whatsapp',
      status: 'autorizado',
      origin: 'Painel Conversas / WhatsApp',
      evidence_note: `Autorizado por ${params.actor || 'Operador'} ao iniciar nova conversa`,
      recorded_at: now,
      recorded_by: params.actor || 'Operador',
    });
  }

  const conv: Conversation = {
    id: `conv-${crypto.randomUUID().slice(0, 8)}`,
    company_id: params.companyId,
    connection_id: null,
    contact_id: resolvedContact.contact.id,
    bridge_id: params.bridgeId || getAblyBridgeEnvConfig().defaultBridgeId,
    lead_id: leadRecord?.id || '',
    lead_name: leadRecord?.company_name || resolvedContact.contact.display_name || `+${normalizedPhone}`,
    niche: leadRecord?.niche || 'Atendimento direto',
    city: leadRecord?.city || '',
    whatsapp: normalizedPhone,
    status: initialConsent === 'autorizado' ? 'humano' : 'aguardando_autorizacao',
    consent_status: initialConsent,
    agent_enabled: false,
    auto_messages_paused: false,
    sales_stage: 'Primeiro atendimento',
    window_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    last_message_preview: '',
    last_message_at: null,
    unread_count: 0,
    updated_at: now,
  };

  db.conversations.unshift(conv);
  persistDb();
  await persistContactToSupabase(resolvedContact.contact);
  let persisted = await persistConversationToSupabase(conv);
  if (!persisted) {
    persisted = await persistConversationToSupabase(conv);
  }
  if (isSupabaseMode() && !persisted) {
    db.conversations = db.conversations.filter((c) => c.id !== conv.id);
    persistDb();
    return {
      ok: false,
      statusCode: 503,
      error: 'Não foi possível salvar a nova conversa no banco de dados. Tente novamente.',
    };
  }
  invalidateWhatsAppInboxCache(params.companyId);

  logActivity(
    'conversations',
    conv.id,
    'nova_conversa',
    `Nova conversa iniciada com ${conv.lead_name} (${normalizedPhone})`,
    params.actor || 'Operador',
  );

  return { ok: true, statusCode: 201, created: true, conversation: conv };
}

export async function sendMessageViaBridge(
  params: {
    companyId: string;
    bridgeId?: string;
    conversationId?: string;
    contactId?: string;
    leadId?: string;
    toPhone?: string;
    text: string;
    messageType?: 'text' | 'image' | 'document' | 'link' | 'template';
    mediaUrl?: string;
    templateName?: string;
    senderType: 'human' | 'ai_agent';
    actor?: string;
    idempotencyKey?: string;
    authorizeContact?: boolean;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  statusCode?: number;
  message?: Message;
  conversation?: Conversation;
  command?: WhatsAppCommand;
  delivery_status: Message['delivery_status'];
  error?: string;
}> {
  const db = loadDb();
  const cleanText = params.text.trim();
  if (!cleanText) {
    return { ok: false, statusCode: 400, delivery_status: 'falha', error: 'Texto da mensagem é obrigatório.' };
  }

  let conv: Conversation | undefined;
  if (params.conversationId) {
    conv = findConversationById(db.conversations, params.companyId, params.conversationId);
    if (!conv) {
      await loadWhatsAppInboxFromSupabase(params.companyId, true);
      conv = findConversationById(loadDb().conversations, params.companyId, params.conversationId);
    }
    if (!conv) {
      conv = await loadConversationByIdFromSupabase(params.companyId, params.conversationId);
    }
    if (!conv) {
      return { ok: false, statusCode: 404, delivery_status: 'bloqueada', error: 'Conversa não encontrada.' };
    }
  }

  let contactRecord: WhatsAppContact | undefined;
  if (!conv && params.contactId) {
    contactRecord = (db.whatsapp_contacts || []).find(
      (c) =>
        isSameCompanyId(c.company_id, params.companyId) &&
        isSameConversationId(c.id, params.contactId),
    );
    if (!contactRecord) {
      await loadWhatsAppInboxFromSupabase(params.companyId, true);
      contactRecord = (db.whatsapp_contacts || []).find(
        (c) =>
          isSameCompanyId(c.company_id, params.companyId) &&
          isSameConversationId(c.id, params.contactId),
      );
    }
    if (!contactRecord) {
      return { ok: false, statusCode: 404, delivery_status: 'bloqueada', error: 'Contato não encontrado.' };
    }
  }

  let leadRecord: Lead | undefined;
  const targetLeadId = params.leadId || contactRecord?.lead_id || conv?.lead_id || '';
  if (targetLeadId) {
    leadRecord = db.leads.find(
      (l) =>
        isSameConversationId(l.id, targetLeadId) &&
        !l.deleted_at &&
        isSameCompanyId(l.company_id, params.companyId),
    );
  }

  const rawPhone =
    conv?.whatsapp ||
    contactRecord?.phone_e164 ||
    params.toPhone ||
    leadRecord?.whatsapp ||
    leadRecord?.phone ||
    '';

  const normalizedPhone = normalizePhoneDigits(rawPhone);
  if (!normalizedPhone || !isValidWhatsAppPhone(normalizedPhone)) {
    return {
      ok: false,
      statusCode: 400,
      delivery_status: 'falha',
      error: 'Número de telefone WhatsApp inválido. Informe DDI + DDD + número (ex.: 5599981234567).',
    };
  }

  if (isBridgePhoneSuppressed(normalizedPhone)) {
    return {
      ok: false,
      statusCode: 403,
      delivery_status: 'bloqueada',
      error: 'Envio bloqueado: número presente na lista de supressão (opt-out).',
    };
  }

  if (!conv) {
    conv =
      db.conversations.find(
        (c) =>
          isSameCompanyId(c.company_id, params.companyId) &&
          normalizePhoneDigits(c.whatsapp) === normalizedPhone,
      ) ||
      db.conversations.find(
        (c) =>
          isSameCompanyId(c.company_id, params.companyId) &&
          isSameWhatsAppPhone(c.whatsapp, normalizedPhone),
      );
    if (!conv) {
      await loadWhatsAppInboxFromSupabase(params.companyId, true);
      conv =
        db.conversations.find(
          (c) =>
            isSameCompanyId(c.company_id, params.companyId) &&
            normalizePhoneDigits(c.whatsapp) === normalizedPhone,
        ) ||
        db.conversations.find(
          (c) =>
            isSameCompanyId(c.company_id, params.companyId) &&
            isSameWhatsAppPhone(c.whatsapp, normalizedPhone),
        );
    }
  }

  const now = new Date().toISOString();

  // Valida TODAS as regras de permissão ANTES de criar/persistir conversa ou contato
  const candidateConsent: Conversation['consent_status'] = conv
    ? conv.consent_status
    : leadRecord?.consent_status === 'revogado'
    ? 'revogado'
    : params.authorizeContact && params.senderType === 'human'
    ? 'autorizado'
    : leadRecord?.consent_status || (params.senderType === 'human' && !leadRecord ? 'autorizado' : 'pendente');

  if (conv?.status === 'opt_out' || candidateConsent === 'revogado') {
    return {
      ok: false,
      statusCode: 403,
      delivery_status: 'bloqueada',
      error: 'Envio bloqueado: contato em opt-out ou consentimento revogado.',
    };
  }

  if (params.senderType === 'ai_agent' && conv?.auto_messages_paused) {
    return {
      ok: false,
      statusCode: 403,
      delivery_status: 'bloqueada',
      error: 'Mensagens automáticas estão pausadas para esta conversa.',
    };
  }

  const willAuthorizeNow = candidateConsent !== 'autorizado' && Boolean(params.authorizeContact && params.senderType === 'human');
  if (candidateConsent !== 'autorizado' && !willAuthorizeNow) {
    return {
      ok: false,
      statusCode: 403,
      delivery_status: 'bloqueada',
      error: 'Telefone público não equivale a autorização comercial. Marque a autorização ou registre consentimento antes de enviar.',
    };
  }

  if (conv) {
    // Limite diário de segurança (25 mensagens/conversa)
    const today = now.slice(0, 10);
    const sentToday = db.messages.filter(
      (m) =>
        isSameConversationId(m.conversation_id, conv!.id) &&
        m.direction === 'outbound' &&
        m.created_at.slice(0, 10) === today &&
        m.delivery_status !== 'bloqueada',
    ).length;
    if (sentToday >= 25) {
      return {
        ok: false,
        statusCode: 429,
        delivery_status: 'bloqueada',
        error: 'Limite diário de segurança (25 mensagens/conversa) atingido.',
      };
    }
  }

  const targetBridgeId =
    params.bridgeId ||
    conv?.bridge_id ||
    getActiveOnlineBridge(params.companyId)?.bridge_id ||
    getAblyBridgeEnvConfig().defaultBridgeId;

  let preCheckBridge = listBridges(params.companyId).find((b) => b.bridge_id === targetBridgeId);
  if ((!preCheckBridge || preCheckBridge.status !== 'online') && getAblyBridgeEnvConfig().ablyConfigured) {
    await syncBridgesWithAbly(params.companyId, { forceAbly: true, fetchImpl });
    preCheckBridge = listBridges(params.companyId).find((b) => b.bridge_id === targetBridgeId);
  }

  const targetConvId = conv?.id || `conv-${crypto.randomUUID().slice(0, 8)}`;
  const msgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
  const msgType = params.messageType || 'text';
  const normalizedMsgType = msgType === 'template' ? 'text' : msgType;
  const dedupLockKey = `${params.companyId}:${normalizedPhone}:${normalizedMsgType}:${cleanText}`;

  if (bridgeOutboundSendLocks.has(dedupLockKey)) {
    return {
      ok: false,
      statusCode: 409,
      conversation: conv,
      delivery_status: 'bloqueada',
      error: 'Envio duplicado evitado: esta mesma mensagem já está sendo enviada.',
    };
  }

  if (conv) {
    const nowMs = Date.now();
    const recentSameMsg = db.messages.find(
      (m) =>
        isSameConversationId(m.conversation_id, conv!.id) &&
        m.direction === 'outbound' &&
        m.delivery_status !== 'bloqueada' &&
        m.delivery_status !== 'falha' &&
        m.message_type === normalizedMsgType &&
        m.body.trim() === cleanText &&
        Math.abs(nowMs - (Date.parse(m.created_at) || 0)) < 15_000,
    );
    if (recentSameMsg) {
      return {
        ok: false,
        statusCode: 409,
        conversation: conv,
        delivery_status: 'bloqueada',
        error: 'Envio duplicado evitado: aguarde alguns segundos antes de reenviar exatamente o mesmo texto.',
      };
    }
  }

  bridgeOutboundSendLocks.add(dedupLockKey);
  try {
    const defaultSendIdemKey = crypto
      .createHash('sha256')
      .update(
        `${params.companyId}:${targetBridgeId}:${normalizedPhone}:${msgType}:${cleanText}:${Math.floor(Date.now() / COMMAND_DEDUP_WINDOW_MS)}`,
      )
      .digest('hex')
      .slice(0, 32);

    const cmdRes = await dispatchBridgeCommand(
      {
        companyId: params.companyId,
        bridgeId: targetBridgeId,
        action: 'send_message',
        conversationId: targetConvId,
        messageId: msgId,
        idempotencyKey: params.idempotencyKey || defaultSendIdemKey,
        actor: params.actor || (params.senderType === 'ai_agent' ? 'Agente IA' : 'Operador'),
        payload: {
          to: normalizedPhone.includes('@') ? normalizedPhone : `${normalizedPhone}@s.whatsapp.net`,
          jid: normalizedPhone.includes('@') ? normalizedPhone : `${normalizedPhone}@s.whatsapp.net`,
          number: normalizedPhone,
          phone: normalizedPhone,
          text: cleanText,
          messageType: msgType,
          sendImmediate: true,
          markOnline: true,
          resolveJid: true,
          keepAlive: true,
          ...(params.mediaUrl ? { mediaUrl: params.mediaUrl } : {}),
          ...(params.templateName ? { templateName: params.templateName } : {}),
          conversationId: targetConvId,
          localMessageId: msgId,
        },
      },
      fetchImpl,
    );

    if (cmdRes.duplicate) {
      return {
        ok: false,
        statusCode: 409,
        command: cmdRes.command,
        conversation: conv,
        delivery_status: 'bloqueada',
        error: cmdRes.error || 'Envio duplicado evitado.',
      };
    }

    // Só agora persiste contato, autorização e nova conversa (zero conversas fantasma)
    const resolvedContact = findOrCreateWhatsAppContact({
      companyId: params.companyId,
      phone: normalizedPhone,
      displayName: contactRecord?.display_name || leadRecord?.company_name,
      leadId: leadRecord?.id || null,
    });

    if (willAuthorizeNow && leadRecord && leadRecord.consent_status !== 'autorizado') {
      leadRecord.consent_status = 'autorizado';
      leadRecord.consent_origin = 'Autorização confirmada no envio direto WhatsApp';
      leadRecord.consent_date = now;
      leadRecord.updated_at = now;
      db.consents.unshift({
        id: `cns-${crypto.randomUUID().slice(0, 8)}`,
        lead_id: leadRecord.id,
        channel: 'whatsapp',
        status: 'autorizado',
        origin: 'Painel WhatsApp (Bridge)',
        evidence_note: `Autorizado por ${params.actor || 'Operador'} antes do disparo via Bridge`,
        recorded_at: now,
        recorded_by: params.actor || 'Operador',
      });
    }

    if (!conv) {
      conv = {
        id: targetConvId,
        company_id: params.companyId,
        connection_id: null,
        contact_id: resolvedContact.contact.id,
        bridge_id: targetBridgeId,
        lead_id: leadRecord?.id || '',
        lead_name: leadRecord?.company_name || resolvedContact.contact.display_name || `+${normalizedPhone}`,
        niche: leadRecord?.niche || 'Atendimento direto',
        city: leadRecord?.city || '',
        whatsapp: normalizedPhone,
        status: params.senderType === 'human' ? 'humano' : 'ia_ativa',
        consent_status: 'autorizado',
        agent_enabled: params.senderType === 'ai_agent',
        auto_messages_paused: false,
        sales_stage: 'Primeiro atendimento',
        window_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        last_message_preview: '',
        last_message_at: null,
        unread_count: 0,
        updated_at: now,
      };
      db.conversations.unshift(conv);
    } else if (willAuthorizeNow) {
      conv.consent_status = 'autorizado';
      if (conv.status === 'aguardando_autorizacao') {
        conv.status = params.senderType === 'human' ? 'humano' : 'ia_ativa';
      }
    }

    const deliveryStatus: Message['delivery_status'] = cmdRes.ok ? 'pendente' : 'falha';
    const msg: Message = {
      id: msgId,
      conversation_id: conv.id,
      company_id: params.companyId,
      external_message_id: null,
      command_id: cmdRes.command.command_id,
      direction: 'outbound',
      sender_type: params.senderType,
      sender: targetBridgeId,
      recipient: normalizedPhone,
      message_type: normalizedMsgType,
      media_url: params.mediaUrl || null,
      body: cleanText,
      template_name: params.templateName,
      delivery_status: deliveryStatus,
      error_reason: cmdRes.ok ? null : cmdRes.error || 'Falha ao despachar para o Bridge.',
      sent_at: null,
      created_at: now,
    };

    db.messages.push(msg);
    if (leadRecord && !conv.lead_id) {
      conv.lead_id = leadRecord.id;
      if (!conv.lead_name || conv.lead_name.startsWith('+')) {
        conv.lead_name = leadRecord.company_name;
      }
      if (!conv.niche || conv.niche === 'Atendimento WhatsApp' || conv.niche === 'Atendimento direto') {
        conv.niche = leadRecord.niche || conv.niche;
      }
      if (!conv.city && leadRecord.city) conv.city = leadRecord.city;
    }
    conv.bridge_id = targetBridgeId;
    conv.contact_id = conv.contact_id || resolvedContact.contact.id;
    conv.last_message_preview = cleanText;
    conv.last_message_at = now;
    conv.updated_at = now;
    persistDb();

    await persistContactToSupabase(resolvedContact.contact);
    const convSaved = await persistConversationToSupabase(conv);
    if (!convSaved) {
      await persistConversationToSupabase(conv);
    }
    await persistMessageToSupabase(msg);
    await persistCommandToSupabase(cmdRes.command);
    invalidateWhatsAppInboxCache(params.companyId);

    return {
      ok: cmdRes.ok,
      statusCode: cmdRes.ok ? 201 : 502,
      message: msg,
      conversation: conv,
      command: cmdRes.command,
      delivery_status: deliveryStatus,
      error: cmdRes.ok ? undefined : cmdRes.error,
    };
  } finally {
    bridgeOutboundSendLocks.delete(dedupLockKey);
  }
}

export interface BridgeWebhookAuthResult {
  valid: boolean;
  statusCode?: number;
  error?: string;
}

export function verifyBridgeWebhookAuth(params: {
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
  bodyTimestamp?: unknown;
  nowMs?: number;
}): BridgeWebhookAuthResult {
  const secret = (process.env.WHATSAPP_BRIDGE_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    return {
      valid: false,
      statusCode: 503,
      error: 'WHATSAPP_BRIDGE_WEBHOOK_SECRET não configurado no servidor.',
    };
  }

  const pickHeader = (names: string[]): string => {
    for (const key of names) {
      const val = params.headers[key] ?? params.headers[key.toLowerCase()];
      if (typeof val === 'string' && val.trim()) return val.trim();
      if (Array.isArray(val) && val[0]?.trim()) return val[0].trim();
    }
    return '';
  };

  const rawSig = pickHeader(['x-bridge-signature', 'x-webhook-signature', 'x-hub-signature-256', 'x-signature']);
  if (!rawSig) {
    return { valid: false, statusCode: 401, error: 'Assinatura HMAC ausente.' };
  }
  const cleanSig = rawSig.replace(/^sha256=/i, '').trim().toLowerCase();

  const rawTs = pickHeader(['x-bridge-timestamp', 'x-timestamp']) || (params.bodyTimestamp ? String(params.bodyTimestamp).trim() : '');
  if (!rawTs) {
    return { valid: false, statusCode: 401, error: 'Timestamp da requisição ausente (proteção contra replay).' };
  }

  let tsMs = NaN;
  if (/^\d{10}$/.test(rawTs)) {
    tsMs = Number(rawTs) * 1000;
  } else if (/^\d{13}$/.test(rawTs)) {
    tsMs = Number(rawTs);
  } else {
    tsMs = Date.parse(rawTs);
  }

  const now = params.nowMs ?? Date.now();
  if (!Number.isFinite(tsMs) || Math.abs(now - tsMs) > WEBHOOK_MAX_AGE_MS) {
    return { valid: false, statusCode: 401, error: 'Timestamp expirado ou inválido (proteção contra replay).' };
  }

  // Aceita HMAC sobre `${timestamp}.${rawBody}` (recomendado) ou `rawBody`
  const candidates = [
    crypto.createHmac('sha256', secret).update(`${rawTs}.${params.rawBody}`).digest('hex'),
    crypto.createHmac('sha256', secret).update(params.rawBody).digest('hex'),
  ];

  const sigBuf = Buffer.from(cleanSig, 'utf8');
  const matched = candidates.some((expectedHex) => {
    const expBuf = Buffer.from(expectedHex.toLowerCase(), 'utf8');
    return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  });

  if (!matched) {
    return { valid: false, statusCode: 401, error: 'Assinatura HMAC inválida.' };
  }

  return { valid: true };
}

const BridgeEventEnvelopeSchema = z.object({
  eventId: z.string().trim().min(2).max(160).optional(),
  id: z.string().trim().min(2).max(160).optional(),
  event_id: z.string().trim().min(2).max(160).optional(),
  bridgeId: z.string().trim().min(2).max(80).optional(),
  bridge_id: z.string().trim().min(2).max(80).optional(),
  eventType: z.string().trim().min(2).max(80).optional(),
  event: z.string().trim().min(2).max(80).optional(),
  type: z.string().trim().min(2).max(80).optional(),
  timestamp: z.union([z.string(), z.number()]).optional(),
  createdAt: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export interface BridgeWebhookProcessResult {
  ok: boolean;
  statusCode: number;
  duplicate?: boolean;
  eventId?: string;
  eventType?: string;
  bridgeId?: string;
  processedMessages?: number;
  updatedCommands?: number;
  error?: string;
}

const STATUS_BRIDGE_EVENTS = new Set([
  'heartbeat',
  'pong',
  'ping.ack',
  'bridge.heartbeat',
  'bridge.status',
  'status',
  'status.result',
  'bridge.online',
  'bridge.offline',
  'connection.update',
  'whatsapp.connection',
  'whatsapp.status',
  'session.update',
  'qrcode.updated',
  'qr.updated',
  'qr',
]);

const OUTBOUND_STATUS_BRIDGE_EVENTS = new Set([
  'command.ack',
  'command.result',
  'command.status',
  'command.executed',
  'command.completed',
  'command.failed',
  'command.error',
  'command.ignored',
  'command.rejected',
  'message.ack',
  'message.sent',
  'message.delivered',
  'message.read',
  'message.status',
  'message.result',
  'message.failed',
  'message.error',
]);

const INBOUND_MESSAGE_BRIDGE_EVENTS = new Set([
  'message.received',
  'messages.received',
  'messages.upsert',
  'message.upsert',
  'inbound.message',
  'inbound',
  'whatsapp.message',
  'whatsapp.message.received',
  'message',
]);

const bridgeLidToPhoneMap = new Map<string, string>();

function normalizeEventTimestamp(raw: unknown, fallbackIso: string): string {
  if (raw === null || raw === undefined) return fallbackIso;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : fallbackIso;
  }
  const str = String(raw).trim();
  if (!str) return fallbackIso;
  if (/^\d{10}$/.test(str)) return new Date(Number(str) * 1000).toISOString();
  if (/^\d{13}$/.test(str)) return new Date(Number(str)).toISOString();
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallbackIso;
}

function unwrapInboundMessageObject(rawMsg: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!rawMsg) return null;
  let current: Record<string, unknown> = rawMsg;
  for (let i = 0; i < 4; i += 1) {
    const eph = current.ephemeralMessage as Record<string, unknown> | undefined;
    const vo = current.viewOnceMessage as Record<string, unknown> | undefined;
    const vo2 = current.viewOnceMessageV2 as Record<string, unknown> | undefined;
    const vo2e = current.viewOnceMessageV2Extension as Record<string, unknown> | undefined;
    const dwc = current.documentWithCaptionMessage as Record<string, unknown> | undefined;
    const next =
      (eph?.message && typeof eph.message === 'object' ? (eph.message as Record<string, unknown>) : null) ||
      (vo?.message && typeof vo.message === 'object' ? (vo.message as Record<string, unknown>) : null) ||
      (vo2?.message && typeof vo2.message === 'object' ? (vo2.message as Record<string, unknown>) : null) ||
      (vo2e?.message && typeof vo2e.message === 'object' ? (vo2e.message as Record<string, unknown>) : null) ||
      (dwc?.message && typeof dwc.message === 'object' ? (dwc.message as Record<string, unknown>) : null);
    if (!next) break;
    current = next;
  }
  return current;
}

function extractInboundTextBody(data: Record<string, unknown>, msgObj: Record<string, unknown> | null): string {
  const getObj = (val: unknown): Record<string, unknown> | null =>
    val && typeof val === 'object' ? (val as Record<string, unknown>) : null;
  const extTextObj = getObj(msgObj?.extendedTextMessage);
  const imgObj = getObj(msgObj?.imageMessage);
  const vidObj = getObj(msgObj?.videoMessage);
  const docObj = getObj(msgObj?.documentMessage);
  const btnResp = getObj(msgObj?.buttonsResponseMessage);
  const listResp = getObj(msgObj?.listResponseMessage);
  const tplBtnResp = getObj(msgObj?.templateButtonReplyMessage);
  const text = String(
    data.text ||
      data.body ||
      (typeof data.message === 'string' ? data.message : '') ||
      msgObj?.conversation ||
      extTextObj?.text ||
      imgObj?.caption ||
      vidObj?.caption ||
      docObj?.caption ||
      btnResp?.selectedDisplayText ||
      listResp?.title ||
      tplBtnResp?.selectedDisplayText ||
      '',
  ).trim();
  if (text) return text;
  if (msgObj?.audioMessage) return '[áudio recebido]';
  if (msgObj?.imageMessage || data.messageType === 'image') return '[imagem recebida]';
  if (msgObj?.videoMessage || data.messageType === 'video') return '[vídeo recebido]';
  if (msgObj?.documentMessage || data.messageType === 'document') return '[documento recebido]';
  if (msgObj?.stickerMessage) return '[figurinha recebida]';
  return '[mídia recebida]';
}

function resolveInboundSender(
  data: Record<string, unknown>,
  keyObj: Record<string, unknown> | null,
  msgObj: Record<string, unknown> | null,
): {
  isGroupOrBroadcast: boolean;
  fromPhone: string;
  senderLid: string;
  isLidOnly: boolean;
  quotedMessageId: string;
} {
  const candidates = [
    data.remoteJidAlt,
    keyObj?.remoteJidAlt,
    data.senderPn,
    keyObj?.senderPn,
    data.sender_pn,
    data.participantAlt,
    keyObj?.participantAlt,
    data.phoneNumber,
    data.phone_number,
    data.from,
    data.sender,
    data.remoteJid,
    keyObj?.remoteJid,
    data.phone,
    data.participant,
    keyObj?.participant,
  ]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);

  const isGroupOrBroadcast =
    candidates.length > 0 &&
    candidates.every((c) => c.includes('@g.us') || c.includes('status@broadcast'));

  const directJidOrPhone = candidates.filter(
    (c) => !c.includes('@g.us') && !c.includes('status@broadcast'),
  );
  const lidCandidate = directJidOrPhone.find((c) => c.toLowerCase().includes('@lid')) || '';
  const nonLidCandidate =
    directJidOrPhone.find((c) => !c.toLowerCase().includes('@lid')) || '';

  const senderLid = lidCandidate ? normalizePhoneDigits(lidCandidate) : '';
  const phoneDigits = nonLidCandidate ? normalizePhoneDigits(nonLidCandidate) : '';

  const getCtxStanzaId = (node: unknown): string => {
    if (!node || typeof node !== 'object') return '';
    const ctx = (node as Record<string, unknown>).contextInfo;
    if (!ctx || typeof ctx !== 'object') return '';
    const stanza = (ctx as Record<string, unknown>).stanzaId;
    return typeof stanza === 'string' ? stanza.trim() : '';
  };

  const quotedMessageId = String(
    data.quotedMessageId ||
      data.replyToMessageId ||
      data.stanzaId ||
      getCtxStanzaId(msgObj?.extendedTextMessage) ||
      getCtxStanzaId(msgObj?.imageMessage) ||
      getCtxStanzaId(msgObj?.videoMessage) ||
      getCtxStanzaId(msgObj?.documentMessage) ||
      getCtxStanzaId(msgObj?.audioMessage) ||
      '',
  ).trim();

  return {
    isGroupOrBroadcast,
    fromPhone: phoneDigits || senderLid,
    senderLid,
    isLidOnly: Boolean(!phoneDigits && senderLid),
    quotedMessageId,
  };
}

function mapWhatsappStatus(raw: string): WhatsAppBridge['whatsapp_status'] {
  const s = raw.trim().toLowerCase();
  if (s === 'open' || s === 'conectado' || s === 'connected' || s === 'authenticated' || s === 'ready' || s === 'online') {
    return 'conectado';
  }
  if (s === 'qr' || s === 'aguardando_qr' || s === 'scan_qr' || s === 'waiting_qr') {
    return 'aguardando_qr';
  }
  if (s === 'connecting' || s === 'reconectando' || s === 'reconnecting' || s === 'starting') {
    return 'reconectando';
  }
  if (s === 'error' || s === 'erro' || s === 'failed') {
    return 'erro';
  }
  return 'desconectado';
}

function applyBridgeConnectionFields(
  bridge: WhatsAppBridge,
  rawBodyObj: Record<string, unknown>,
  data: Record<string, unknown>,
  canonicalEventType: string,
  observedAtIso = new Date().toISOString(),
): void {
  const existingSeenMs = bridge.last_seen_at ? Date.parse(bridge.last_seen_at) : 0;
  const observedMs = Date.parse(observedAtIso);
  if (!bridge.last_seen_at || (Number.isFinite(observedMs) && observedMs >= existingSeenMs)) {
    bridge.last_seen_at = observedAtIso;
  }
  bridge.updated_at = new Date().toISOString();

  const bridgeStatusRaw = String(data.bridgeStatus || rawBodyObj.bridgeStatus || '').trim().toLowerCase();
  if (canonicalEventType === 'bridge.offline' || bridgeStatusRaw === 'offline') {
    bridge.status = 'offline';
    bridge.whatsapp_status = 'desconectado';
  } else {
    bridge.status = 'online';
  }

  // Atualiza o número próprio do Bridge apenas em eventos de status/conexão (nunca em mensagens de clientes)
  if (STATUS_BRIDGE_EVENTS.has(canonicalEventType)) {
    const userObj = (data.user && typeof data.user === 'object' ? data.user : null) as Record<string, unknown> | null;
    const meObj = (data.me && typeof data.me === 'object' ? data.me : null) as Record<string, unknown> | null;
    const phoneCandidate =
      (typeof data.phoneNumber === 'string' && data.phoneNumber) ||
      (typeof data.phone_number === 'string' && data.phone_number) ||
      (typeof data.connectedNumber === 'string' && data.connectedNumber) ||
      (typeof data.phone === 'string' && data.phone) ||
      (typeof data.number === 'string' && data.number) ||
      (typeof data.jid === 'string' && data.jid) ||
      (typeof userObj?.id === 'string' && userObj.id) ||
      (typeof meObj?.id === 'string' && meObj.id) ||
      (typeof rawBodyObj.phoneNumber === 'string' && rawBodyObj.phoneNumber) ||
      (typeof rawBodyObj.phone === 'string' && rawBodyObj.phone) ||
      '';
    if (phoneCandidate && !phoneCandidate.toLowerCase().includes('@lid')) {
      bridge.phone_number = normalizePhoneDigits(phoneCandidate) || phoneCandidate;
    }
  }

  const qrCandidate =
    (typeof data.qrCodeBase64 === 'string' && data.qrCodeBase64.trim()) ||
    (typeof data.qrCode === 'string' && data.qrCode.trim()) ||
    (typeof data.qr_code === 'string' && data.qr_code.trim()) ||
    (typeof data.qrcode === 'string' && data.qrcode.trim()) ||
    (typeof data.qr === 'string' && data.qr.trim()) ||
    (typeof rawBodyObj.qrCodeBase64 === 'string' && rawBodyObj.qrCodeBase64.trim()) ||
    (typeof rawBodyObj.qrCode === 'string' && rawBodyObj.qrCode.trim()) ||
    (typeof rawBodyObj.qr === 'string' && rawBodyObj.qr.trim()) ||
    '';

  if (qrCandidate) {
    bridge.metadata = {
      ...(bridge.metadata || {}),
      qr_code: qrCandidate,
      qr_updated_at: observedAtIso,
    };
  }

  if (STATUS_BRIDGE_EVENTS.has(canonicalEventType)) {
    const waRaw = String(
      data.whatsappStatus ||
        data.connectionStatus ||
        data.whatsapp_status ||
        data.connection_status ||
        data.state ||
        data.connection ||
        data.status ||
        rawBodyObj.whatsappStatus ||
        rawBodyObj.connectionStatus ||
        rawBodyObj.state ||
        rawBodyObj.connection ||
        rawBodyObj.status ||
        '',
    ).trim();

    if (waRaw) {
      bridge.whatsapp_status = mapWhatsappStatus(waRaw);
    } else if (qrCandidate || canonicalEventType === 'qrcode.updated' || canonicalEventType === 'qr.updated' || canonicalEventType === 'qr') {
      bridge.whatsapp_status = 'aguardando_qr';
    } else if (data.connected === true || rawBodyObj.connected === true) {
      bridge.whatsapp_status = 'conectado';
    } else if (data.connected === false || rawBodyObj.connected === false) {
      bridge.whatsapp_status = 'desconectado';
    } else if (canonicalEventType === 'bridge.online') {
      bridge.whatsapp_status = 'conectado';
    }

    if (typeof data.error === 'string' && data.error.trim()) {
      bridge.last_error = data.error.trim().slice(0, 300);
    } else if (bridge.whatsapp_status === 'conectado') {
      bridge.last_error = null;
      if (bridge.metadata && 'qr_code' in bridge.metadata) {
        const nextMeta = { ...bridge.metadata };
        delete nextMeta.qr_code;
        bridge.metadata = nextMeta;
      }
    }
    if (data.commandChannel && typeof data.commandChannel === 'string') {
      bridge.command_channel = data.commandChannel.trim();
    }
    if (data.eventChannel && typeof data.eventChannel === 'string') {
      bridge.event_channel = data.eventChannel.trim();
    }
  }
}

export async function processBridgeWebhookEvent(
  rawPayload: unknown,
  headers: Record<string, string | string[] | undefined> = {},
  fetchImpl: typeof fetch = fetch,
): Promise<BridgeWebhookProcessResult> {
  const safeKeys =
    rawPayload && typeof rawPayload === 'object' ? Object.keys(rawPayload as Record<string, unknown>).slice(0, 12).join(', ') : typeof rawPayload;
  const parsed = BridgeEventEnvelopeSchema.safeParse(rawPayload);
  if (!parsed.success) {
    logActivity(
      'whatsapp_bridge',
      'webhook_event',
      'evento_invalido',
      `Evento do Bridge rejeitado (estrutura inválida). Campos recebidos: [${safeKeys || 'vazio'}]`,
      'Bridge Local',
    );
    return { ok: false, statusCode: 400, error: 'Estrutura do evento do Bridge inválida.' };
  }

  const envelope = parsed.data;
  const rawBodyObj = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<string, unknown>;
  const data = (envelope.data || envelope.payload || rawBodyObj) as Record<string, unknown>;

  const eventType = String(envelope.eventType || envelope.event || envelope.type || '')
    .trim()
    .toLowerCase();
  if (!eventType) {
    logActivity(
      'whatsapp_bridge',
      envelope.bridgeId || envelope.bridge_id || 'webhook_event',
      'evento_sem_tipo',
      `Evento do Bridge ignorado: campo eventType ausente. Campos: [${safeKeys}]`,
      'Bridge Local',
    );
    return { ok: false, statusCode: 400, error: 'Campo eventType ausente no evento do Bridge.' };
  }
  const canonicalEventType = eventType.replace(/[_-]+/g, '.');

  const headerBridgeId =
    typeof headers['x-bridge-id'] === 'string' ? headers['x-bridge-id'].trim() : '';
  const bridgeId =
    envelope.bridgeId ||
    envelope.bridge_id ||
    headerBridgeId ||
    getAblyBridgeEnvConfig().defaultBridgeId;

  const rawEventId =
    envelope.eventId ||
    envelope.event_id ||
    envelope.id ||
    (typeof data.eventId === 'string' ? data.eventId : '');
  if (!rawEventId) {
    logActivity(
      'whatsapp_bridge',
      bridgeId,
      'evento_sem_id',
      `Evento "${canonicalEventType}" ignorado: eventId ausente.`,
      'Bridge Local',
    );
    return { ok: false, statusCode: 400, error: 'Campo eventId obrigatório para garantia de idempotência.' };
  }

  const companyId = DEFAULT_COMPANY_ID;
  const eventKey = `bridge:${bridgeId}:${rawEventId}`;
  const db = loadDb();
  if (!db.whatsapp_webhook_events) db.whatsapp_webhook_events = [];

  const existingLocalEvent = db.whatsapp_webhook_events.find((e) => e.event_key === eventKey);
  if (existingLocalEvent?.processed || (await hasSupabaseEventId(eventKey))) {
    return {
      ok: true,
      statusCode: 200,
      duplicate: true,
      eventId: rawEventId,
      eventType: canonicalEventType,
      bridgeId,
    };
  }

  const now = new Date().toISOString();
  const bridge = registerOrUpdateBridge({ companyId, bridge_id: bridgeId });

  // Retoma eventos que falharam anteriormente. Só eventos já processados são duplicatas;
  // eventos pendentes/fracassados precisam poder ser reexecutados com o mesmo eventId.
  const eventRecord = existingLocalEvent || {
    event_key: eventKey,
    event_type: eventType,
    bridge_id: bridgeId,
    error_message: null as string | null,
    received_at: now,
    processed_at: null as string | null,
    processed: false,
  };
  eventRecord.event_type = eventType;
  eventRecord.error_message = null;
  eventRecord.processed = false;
  eventRecord.processed_at = null;
  if (!existingLocalEvent) {
    db.whatsapp_webhook_events.unshift(eventRecord);
    if (db.whatsapp_webhook_events.length > 500) {
      db.whatsapp_webhook_events = db.whatsapp_webhook_events.slice(0, 500);
    }
  }

  let processedMessages = 0;
  let updatedCommands = 0;
  let deferredForMessage = false;

  try {
    // Qualquer evento autenticado renova last_seen_at e coloca bridge online (exceto offline explícito)
    applyBridgeConnectionFields(bridge, rawBodyObj, data, canonicalEventType, now);

    if (
      OUTBOUND_STATUS_BRIDGE_EVENTS.has(canonicalEventType) ||
      INBOUND_MESSAGE_BRIDGE_EVENTS.has(canonicalEventType)
    ) {
      await loadWhatsAppInboxFromSupabase(companyId);
    }

    if (STATUS_BRIDGE_EVENTS.has(canonicalEventType)) {
      const statusCmdId = String(data.commandId || data.command_id || rawBodyObj.commandId || '').trim();
      if (statusCmdId) {
        const cmd = (db.whatsapp_commands || []).find((c) => c.command_id === statusCmdId);
        if (cmd) {
          cmd.status = 'confirmado';
          cmd.processed_at = now;
          cmd.error_message = null;
          updatedCommands += 1;
          await persistCommandToSupabase(cmd);
        }
      }
    } else if (OUTBOUND_STATUS_BRIDGE_EVENTS.has(canonicalEventType)) {
      const cmdId = String(
        data.commandId ||
          data.command_id ||
          rawBodyObj.commandId ||
          rawBodyObj.command_id ||
          (canonicalEventType.startsWith('command.') ? data.id || '' : '') ||
          '',
      ).trim();
      const dataKeyObj = (data.key && typeof data.key === 'object' ? data.key : null) as Record<string, unknown> | null;
      const extMsgId = String(data.messageId || data.externalMessageId || dataKeyObj?.id || data.id || '').trim();
      const statusRaw = String(data.status || rawBodyObj.status || '').trim().toLowerCase();
      const errMsg =
        typeof data.error === 'string'
          ? data.error.trim()
          : typeof data.errorMessage === 'string'
          ? data.errorMessage.trim()
          : typeof data.reason === 'string'
          ? data.reason.trim()
          : '';
      const isFailure =
        canonicalEventType === 'command.failed' ||
        canonicalEventType === 'command.error' ||
        canonicalEventType === 'command.ignored' ||
        canonicalEventType === 'command.rejected' ||
        canonicalEventType === 'message.failed' ||
        canonicalEventType === 'message.error' ||
        data.ok === false ||
        ['failed', 'error', 'falha', 'ignored', 'ignorado', 'rejected', 'rejeitado', 'invalid'].includes(statusRaw);

      if (cmdId) {
        const cmd = (db.whatsapp_commands || []).find((c) => c.command_id === cmdId);
        if (cmd) {
          cmd.status = isFailure
            ? 'falha'
            : canonicalEventType === 'message.sent' ||
              canonicalEventType === 'command.ack' ||
              canonicalEventType === 'command.completed' ||
              canonicalEventType === 'command.executed' ||
              canonicalEventType === 'command.result' ||
              ['sent', 'enviado', 'enviada', 'delivered', 'entregue', 'read', 'lida', 'ok', 'success', 'sucesso', 'confirmed', 'confirmado'].includes(statusRaw)
            ? 'confirmado'
            : 'enviado';
          cmd.processed_at = now;
          if (isFailure) {
            cmd.error_message = (errMsg || (statusRaw ? `Retorno do Bridge: ${statusRaw}` : 'Falha reportada pelo Bridge.')).slice(0, 300);
          } else if (errMsg) {
            cmd.error_message = errMsg.slice(0, 300);
          } else {
            cmd.error_message = null;
          }
          updatedCommands += 1;
          await persistCommandToSupabase(cmd);
          logActivity(
            'whatsapp_bridge',
            bridgeId,
            isFailure ? 'cmd_falha_retorno' : 'cmd_confirmado',
            isFailure
              ? `Comando ${cmdId} marcado como falha (${cmd.error_message})`
              : `Comando ${cmdId} confirmado pelo Bridge (${canonicalEventType}${statusRaw ? `:${statusRaw}` : ''})`,
            'Bridge Local',
          );
        }
      }

      const targetMsg =
        (cmdId && db.messages.find((m) => m.command_id === cmdId)) ||
        (extMsgId && db.messages.find((m) => m.external_message_id === extMsgId)) ||
        undefined;

      if (targetMsg) {
        if (extMsgId) targetMsg.external_message_id = extMsgId;
        if (isFailure) {
          targetMsg.delivery_status = 'falha';
          targetMsg.error_reason = errMsg || (statusRaw ? `Bridge retornou "${statusRaw}".` : 'Falha reportada pelo Bridge ao enviar mensagem.');
          bridge.last_error = targetMsg.error_reason;
        } else {
          if (canonicalEventType === 'message.read' || statusRaw === 'read' || statusRaw === 'lida') {
            targetMsg.delivery_status = 'lida';
          } else if (canonicalEventType === 'message.delivered' || statusRaw === 'delivered' || statusRaw === 'entregue') {
            targetMsg.delivery_status = 'entregue';
          } else {
            targetMsg.delivery_status = 'enviada';
          }
          targetMsg.sent_at = targetMsg.sent_at || String(data.sentAt || now);
          targetMsg.error_reason = null;
          bridge.last_outbound_at = now;
        }
        await persistMessageToSupabase(targetMsg);
      } else if (!isFailure) {
        bridge.last_outbound_at = now;
        // O Bridge pode responder antes de sendMessageViaBridge terminar de
        // persistir a mensagem. Não confirme o evento ainda: a outbox local
        // repetirá o mesmo eventId até a mensagem existir no banco.
        if (canonicalEventType.startsWith('message.') && cmdId) {
          deferredForMessage = true;
        }
      } else if (errMsg) {
        bridge.last_error = errMsg.slice(0, 300);
      }
    } else if (INBOUND_MESSAGE_BRIDGE_EVENTS.has(canonicalEventType)) {
      const keyObj = (data.key && typeof data.key === 'object' ? data.key : null) as Record<string, unknown> | null;
      const rawMsgObj = (data.message && typeof data.message === 'object' ? data.message : null) as Record<string, unknown> | null;
      const msgObj = unwrapInboundMessageObject(rawMsgObj);
      const fromMe = Boolean(data.fromMe ?? keyObj?.fromMe);
      const senderInfo = resolveInboundSender(data, keyObj, msgObj);

      if (!fromMe && !senderInfo.isGroupOrBroadcast && senderInfo.fromPhone) {
        let fromPhone = senderInfo.fromPhone;
        const { senderLid, quotedMessageId } = senderInfo;

        if (senderLid && !senderInfo.isLidOnly) {
          bridgeLidToPhoneMap.set(`${companyId}:${senderLid}`, fromPhone);
        } else if (senderInfo.isLidOnly && senderLid) {
          const mappedPhone = bridgeLidToPhoneMap.get(`${companyId}:${senderLid}`);
          if (mappedPhone) {
            fromPhone = mappedPhone;
          }
        }

        const messageId = String(data.messageId || data.externalMessageId || keyObj?.id || data.id || rawEventId).trim();
        const textBody = extractInboundTextBody(data, msgObj);
        const senderName = String(data.senderName || data.pushName || data.contactName || '').trim();
        const receivedAt = normalizeEventTimestamp(data.receivedAt ?? data.timestamp ?? envelope.timestamp, now);

        const quotedConvId = quotedMessageId
          ? db.messages.find(
              (m) =>
                m.external_message_id === quotedMessageId &&
                isSameCompanyId(m.company_id, companyId),
            )?.conversation_id
          : undefined;

        let conv =
          (quotedConvId
            ? db.conversations.find(
                (c) =>
                  isSameCompanyId(c.company_id, companyId) &&
                  isSameConversationId(c.id, quotedConvId),
              )
            : undefined) ||
          db.conversations.find(
            (c) =>
              isSameCompanyId(c.company_id, companyId) &&
              normalizePhoneDigits(c.whatsapp) === fromPhone,
          ) ||
          db.conversations.find(
            (c) =>
              isSameCompanyId(c.company_id, companyId) &&
              isSameWhatsAppPhone(c.whatsapp, fromPhone),
          );

        if (conv && senderLid && normalizePhoneDigits(conv.whatsapp) !== senderLid) {
          bridgeLidToPhoneMap.set(`${companyId}:${senderLid}`, normalizePhoneDigits(conv.whatsapp));
        }

        const resolved = findOrCreateWhatsAppContact({
          companyId,
          phone: conv ? normalizePhoneDigits(conv.whatsapp) || fromPhone : fromPhone,
          displayName: senderName || undefined,
          profileName: senderName || undefined,
        });

        if (!conv) {
          conv = {
            id: `conv-${crypto.randomUUID().slice(0, 8)}`,
            company_id: companyId,
            connection_id: null,
            contact_id: resolved.contact.id,
            bridge_id: bridgeId,
            lead_id: resolved.lead?.id || '',
            lead_name: resolved.lead?.company_name || resolved.contact.display_name || `+${fromPhone}`,
            niche: resolved.lead?.niche || 'Atendimento receptivo',
            city: resolved.lead?.city || '',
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
          conv.bridge_id = bridgeId;
          conv.contact_id = conv.contact_id || resolved.contact.id;
          conv.last_message_preview = textBody;
          conv.last_message_at = now;
          conv.unread_count += 1;
          conv.window_expires_at = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
          conv.updated_at = now;
        }

        const alreadyStored = messageId && db.messages.some((m) => m.external_message_id === messageId);
        let storedInboundMsg: Message | null = null;
        if (!alreadyStored) {
          storedInboundMsg = {
            id: `msg-${crypto.randomUUID().slice(0, 8)}`,
            conversation_id: conv.id,
            company_id: companyId,
            external_message_id: messageId || null,
            direction: 'inbound',
            sender_type: 'lead',
            sender: fromPhone,
            recipient: bridge.phone_number && bridge.phone_number !== senderLid ? bridge.phone_number : bridgeId,
            message_type:
              data.messageType === 'image' || data.messageType === 'document'
                ? data.messageType
                : 'text',
            media_url: typeof data.mediaUrl === 'string' ? data.mediaUrl : null,
            body: textBody,
            delivery_status: 'lida',
            received_at: receivedAt,
            created_at: now,
          };
          db.messages.push(storedInboundMsg);
          processedMessages += 1;
        }

        bridge.last_inbound_at = now;
        bridge.whatsapp_status = 'conectado';

        if (OPT_OUT_REGEX.test(textBody)) {
          conv.status = 'opt_out';
          conv.consent_status = 'revogado';
          conv.agent_enabled = false;
          conv.auto_messages_paused = true;
          if (!isBridgePhoneSuppressed(conv.whatsapp)) {
            db.suppression_list.unshift({
              id: `sup-${crypto.randomUUID().slice(0, 8)}`,
              identifier: conv.whatsapp,
              channel: 'whatsapp',
              reason: `Opt-out automático detectado (Bridge): "${textBody.slice(0, 80)}"`,
              created_at: now,
            });
          }
          logActivity('whatsapp_bridge', conv.id, 'opt_out', `Opt-out registrado para ${conv.lead_name}`, 'Bridge Local');
          await persistContactToSupabase(resolved.contact);
          await persistConversationToSupabase(conv);
          if (storedInboundMsg) await persistMessageToSupabase(storedInboundMsg);
          invalidateWhatsAppInboxCache(companyId);
        } else {
          await persistContactToSupabase(resolved.contact);
          await persistConversationToSupabase(conv);
          if (storedInboundMsg) await persistMessageToSupabase(storedInboundMsg);
          invalidateWhatsAppInboxCache(companyId);
          if (
            inboundAiCallback &&
            db.ai_agent.is_active &&
            conv.status === 'ia_ativa' &&
            conv.agent_enabled !== false &&
            !conv.auto_messages_paused &&
            !textBody.startsWith('[') &&
            !bridgeConversationLocks.has(conv.id)
          ) {
            bridgeConversationLocks.add(conv.id);
            try {
              await inboundAiCallback({
                companyId,
                bridgeId,
                conversation: conv,
                messageBody: textBody,
                fetchImpl,
              });
            } finally {
              bridgeConversationLocks.delete(conv.id);
            }
          }
        }
        await persistConversationToSupabase(conv);
      }
    }

    if (deferredForMessage) {
      throw new Error('Confirmação recebida antes da persistência da mensagem no ERP; aguardando nova tentativa idempotente.');
    }

    eventRecord.processed = true;
    eventRecord.processed_at = new Date().toISOString();
    persistDb();

    await Promise.all([
      persistBridgeRecordToSupabase(bridge),
      persistWebhookEventToSupabase({
        company_id: companyId,
        bridge_id: bridgeId,
        event_key: eventKey,
        event_type: eventType,
        payload: data,
        processed: true,
        received_at: eventRecord.received_at,
        processed_at: eventRecord.processed_at,
      }),
    ]);

    return {
      ok: true,
      statusCode: 200,
      eventId: rawEventId,
      eventType,
      bridgeId,
      processedMessages,
      updatedCommands,
    };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : 'Erro ao processar evento do Bridge.';
    eventRecord.processed = false;
    eventRecord.error_message = errMsg.slice(0, 300);
    eventRecord.processed_at = new Date().toISOString();
    bridge.last_error = eventRecord.error_message;
    persistDb();

    await Promise.all([
      persistBridgeRecordToSupabase(bridge),
      persistWebhookEventToSupabase({
        company_id: companyId,
        bridge_id: bridgeId,
        event_key: eventKey,
        event_type: eventType,
        payload: data,
        processed: false,
        error_message: eventRecord.error_message,
        received_at: eventRecord.received_at,
        processed_at: eventRecord.processed_at,
      }),
    ]);

    return {
      ok: false,
      statusCode: 500,
      eventId: rawEventId,
      eventType,
      bridgeId,
      error: eventRecord.error_message,
    };
  }
}

export async function syncBridgesWithAbly(
  companyId: string,
  opts?: { forceAbly?: boolean; fetchImpl?: typeof fetch },
): Promise<WhatsAppBridge[]> {
  await Promise.all([loadBridgesFromSupabase(companyId), loadCommandsFromSupabase(companyId)]);
  const bridges = listBridges(companyId);
  const env = getAblyBridgeEnvConfig();
  if (!env.ablyConfigured) {
    return bridges;
  }

  const nowMs = Date.now();
  const lastSync = lastAblySyncByCompany.get(companyId) || 0;
  if (!opts?.forceAbly && nowMs - lastSync < ABLY_SYNC_THROTTLE_MS) {
    return bridges;
  }
  lastAblySyncByCompany.set(companyId, nowMs);

  const fetchImpl = opts?.fetchImpl || fetch;
  const checkedChannels = new Set<string>();

  for (const bridge of bridges) {
    const evtChannel = resolveEventChannel(bridge.event_channel);
    const cmdChannel = resolveCommandChannel(bridge.command_channel);

    // 1. Consulta histórico recente do canal de eventos no Ably REST (idempotente por eventId)
    if (evtChannel && !checkedChannels.has(`msg:${evtChannel}`)) {
      checkedChannels.add(`msg:${evtChannel}`);
      const hist = await fetchAblyChannelMessages(evtChannel, 60, fetchImpl);
      if (hist.ok && hist.messages.length > 0) {
        const ordered = [...hist.messages].reverse();
        for (const msg of ordered) {
          const rawObj =
            msg.data && typeof msg.data === 'object' ? (msg.data as Record<string, unknown>) : null;
          const eventType = String(
            rawObj?.eventType || rawObj?.event || msg.name || rawObj?.type || '',
          ).trim();
          if (!eventType || !msg.id) continue;

          const msgBridgeId = String(
            rawObj?.bridgeId || rawObj?.bridge_id || bridge.bridge_id,
          ).trim();
          if (msgBridgeId !== bridge.bridge_id) continue;

          const normalizedEnvelope: Record<string, unknown> = {
            ...(rawObj || {}),
            eventId: String(rawObj?.eventId || rawObj?.event_id || rawObj?.id || `ably:${msg.id}`),
            bridgeId: msgBridgeId,
            eventType,
            timestamp: rawObj?.timestamp || msg.timestamp || nowMs,
            data: (rawObj?.data || rawObj?.payload || rawObj || {}) as Record<string, unknown>,
          };
          const evtRes = await processBridgeWebhookEvent(normalizedEnvelope, {}, fetchImpl);
          if (evtRes.duplicate) {
            const canon = eventType.trim().toLowerCase().replace(/[_-]+/g, '.');
            if (STATUS_BRIDGE_EVENTS.has(canon) || INBOUND_MESSAGE_BRIDGE_EVENTS.has(canon)) {
              const msgTimeMs = typeof msg.timestamp === 'number' ? msg.timestamp : 0;
              const prevSeenMs = bridge.last_seen_at ? Date.parse(bridge.last_seen_at) : 0;
              if (bridge.status !== 'online' || bridge.whatsapp_status !== 'conectado' || msgTimeMs > prevSeenMs) {
                const observedIso = msgTimeMs ? new Date(msgTimeMs).toISOString() : new Date().toISOString();
                applyBridgeConnectionFields(
                  bridge,
                  rawObj || {},
                  normalizedEnvelope.data as Record<string, unknown>,
                  canon,
                  observedIso,
                );
                persistDb();
                void persistBridgeRecordToSupabase(bridge);
              }
            }
          }
        }
      }
    }

    // 2. Verifica presença ativa do serviço externo nos canais Ably (Presence REST)
    const presenceChannels = [evtChannel, cmdChannel].filter(Boolean);
    for (const ch of presenceChannels) {
      const pres = await fetchAblyChannelPresence(ch, fetchImpl);
      if (pres.ok && pres.members.length > 0) {
        const matchingMember =
          pres.members.find(
            (m) =>
              String(m.clientId || '') === bridge.bridge_id ||
              String(m.clientId || '').includes(bridge.bridge_id),
          ) || (bridges.length === 1 ? pres.members[0] : undefined);
        if (matchingMember) {
          const updatedAt = new Date().toISOString();
          const memberData =
            matchingMember.data && typeof matchingMember.data === 'object'
              ? (matchingMember.data as Record<string, unknown>)
              : {};
          applyBridgeConnectionFields(bridge, memberData, memberData, 'connection.update', updatedAt);
          if (bridge.last_error && /offline/i.test(bridge.last_error)) {
            bridge.last_error = null;
          }
          persistDb();
          void persistBridgeRecordToSupabase(bridge);
          break;
        }
      }
    }
  }

  return listBridges(companyId);
}

export async function diagnoseBridgeAblyConnection(
  companyId: string,
  bridgeId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ diagnostic: AblyBridgeDiagnosticResult; bridge: WhatsAppBridge }> {
  await Promise.all([loadBridgesFromSupabase(companyId), loadCommandsFromSupabase(companyId)]);
  const bridges = await syncBridgesWithAbly(companyId, { forceAbly: true, fetchImpl });
  const bridge =
    bridges.find((b) => b.bridge_id === bridgeId) ||
    ensureDefaultBridge(companyId);
  const diagnostic = await diagnoseAblyBridgeChannels(
    {
      bridgeId: bridge.bridge_id,
      commandChannel: bridge.command_channel,
      eventChannel: bridge.event_channel,
    },
    fetchImpl,
  );
  return { diagnostic, bridge };
}

export function getBridgeIntegrationPublicSummary(companyId: string) {
  const env = getAblyBridgeEnvConfig();
  const bridges = listBridges(companyId).map((b) => ({
    ...b,
    command_channel: resolveCommandChannel(b.command_channel),
    event_channel: resolveEventChannel(b.event_channel),
  }));
  const db = loadDb();
  const commands = (db.whatsapp_commands || [])
    .filter((c) => isSameCompanyId(c.company_id, companyId))
    .slice(0, 40);

  return {
    ably_configured: env.ablyConfigured,
    webhook_secret_configured: env.webhookSecretConfigured,
    default_bridge_id: env.defaultBridgeId,
    default_command_channel: env.defaultCommandChannel,
    default_event_channel: env.defaultEventChannel,
    bridges,
    recent_commands: commands,
    online_count: bridges.filter((b) => b.status === 'online').length,
    connected_whatsapp_count: bridges.filter(
      (b) => b.status === 'online' && b.whatsapp_status === 'conectado',
    ).length,
  };
}
