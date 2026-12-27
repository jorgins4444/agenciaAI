import { DEFAULT_COMPANY_ID, getSupabaseAdmin, isSupabaseMode, loadDb, persistDb } from './store.ts';
import { loadLeadsFromSupabase } from './supabaseLeads.ts';
import { toUuid } from './supabaseSync.ts';
import type {
  Conversation,
  Lead,
  Message,
  WhatsAppBridge,
  WhatsAppCommand,
  WhatsAppContact,
} from '../src/types/domain.ts';

/**
 * Persistência direta e parametrizada no PostgreSQL (Supabase) para a integração WhatsApp Bridge.
 * Garante gravação síncrona em ambiente serverless (Vercel), além do snapshot local,
 * e hidratação consistente entre instâncias/cold starts.
 */

const ensuredCompanyUuids = new Set<string>();
const cleanedSeedCompanies = new Set<string>();
const lastInboxLoadedAt = new Map<string, number>();
const inboxLoadPromises = new Map<string, Promise<void>>();
const INBOX_CACHE_TTL_MS = 2_000;

export const SEED_TEST_CONVERSATION_IDS = ['conv-301', 'conv-302', 'conv-303'] as const;
export const SEED_TEST_MESSAGE_IDS = ['msg-1', 'msg-2', 'msg-3'] as const;

const SEED_CONV_UUIDS = new Set(
  SEED_TEST_CONVERSATION_IDS.flatMap((id) => [id, toUuid(id)].filter((x): x is string => Boolean(x))),
);
const SEED_MSG_UUIDS = new Set(
  SEED_TEST_MESSAGE_IDS.flatMap((id) => [id, toUuid(id)].filter((x): x is string => Boolean(x))),
);

export function isSeedTestConversationId(id?: string | null): boolean {
  if (!id) return false;
  if (SEED_CONV_UUIDS.has(id)) return true;
  const u = toUuid(id);
  return Boolean(u && SEED_CONV_UUIDS.has(u));
}

export function isSeedTestMessageId(id?: string | null): boolean {
  if (!id) return false;
  if (SEED_MSG_UUIDS.has(id)) return true;
  const u = toUuid(id);
  return Boolean(u && SEED_MSG_UUIDS.has(u));
}

export function invalidateWhatsAppInboxCache(companyId?: string): void {
  if (companyId) {
    lastInboxLoadedAt.delete(companyId);
    const u = toUuid(companyId);
    if (u) lastInboxLoadedAt.delete(u);
  } else {
    lastInboxLoadedAt.clear();
  }
}

export function isSameCompanyId(a?: string | null, b?: string | null): boolean {
  const na = a || DEFAULT_COMPANY_ID;
  const nb = b || DEFAULT_COMPANY_ID;
  if (na === nb) return true;
  const ua = toUuid(na);
  const ub = toUuid(nb);
  return Boolean(ua && ub && ua === ub);
}

export function isSameConversationId(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const ua = toUuid(a);
  const ub = toUuid(b);
  return Boolean(ua && ub && ua === ub);
}

function digitsOnly(raw?: string | null): string {
  return String(raw || '').replace(/\D/g, '');
}

/**
 * Compara telefones WhatsApp tolerando apenas o 9º dígito móvel brasileiro
 * (ex.: 5586988744768 vs 558688744768) para manter todo o histórico na mesma conversa.
 */
export function isSameWhatsAppPhone(a?: string | null, b?: string | null): boolean {
  const da = digitsOnly(a);
  const db = digitsOnly(b);
  if (!da || !db) return false;
  if (da === db) return true;
  const canonicalBr = (d: string): string | null => {
    if (d.startsWith('55') && d.length === 13 && d[4] === '9' && /[6-9]/.test(d[5])) {
      return d.slice(0, 4) + d.slice(5);
    }
    if (d.startsWith('55') && d.length === 12 && /[6-9]/.test(d[4])) {
      return d;
    }
    return null;
  };
  const ca = canonicalBr(da);
  const cb = canonicalBr(db);
  return Boolean(ca && cb && ca === cb);
}

export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === 'PGRST204' || error.code === '42703') return true;
  const msg = String(error.message || '').toLowerCase();
  return (
    msg.includes('does not exist') && msg.includes('column')
  ) || msg.includes('could not find the') && msg.includes('column');
}

export function findConversationById(
  conversations: Conversation[],
  companyId: string,
  convId: string,
): Conversation | undefined {
  return conversations.find(
    (c) => isSameCompanyId(c.company_id, companyId) && isSameConversationId(c.id, convId),
  );
}

export function filterMessagesByConversation(messages: Message[], convId: string): Message[] {
  return messages.filter((m) => isSameConversationId(m.conversation_id, convId));
}

export async function persistBridgeRecordToSupabase(bridge: WhatsAppBridge): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(bridge.company_id || DEFAULT_COMPANY_ID)!;
    await ensureCompanyRow(companyUuid);
    const { error } = await sb.from('whatsapp_bridges').upsert(
      [
        {
          id: toUuid(bridge.id),
          company_id: companyUuid,
          bridge_id: bridge.bridge_id,
          name: bridge.name,
          status: bridge.status,
          whatsapp_status: bridge.whatsapp_status,
          phone_number: bridge.phone_number || '',
          command_channel: bridge.command_channel || '',
          event_channel: bridge.event_channel || '',
          heartbeat_ttl_sec: bridge.heartbeat_ttl_sec || 120,
          last_seen_at: bridge.last_seen_at || null,
          last_inbound_at: bridge.last_inbound_at || null,
          last_outbound_at: bridge.last_outbound_at || null,
          last_error: bridge.last_error || null,
          metadata: bridge.metadata || {},
          created_at: bridge.created_at,
          updated_at: bridge.updated_at,
        },
      ],
      { onConflict: 'company_id,bridge_id' },
    );
    if (error) {
      console.error('Erro ao gravar whatsapp_bridges no Supabase:', error.message);
    }
  } catch (err) {
    console.error('Erro ao gravar whatsapp_bridges no Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function persistCommandToSupabase(cmd: WhatsAppCommand): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(cmd.company_id || DEFAULT_COMPANY_ID)!;
    await ensureCompanyRow(companyUuid);
    const row = {
      id: toUuid(cmd.id),
      company_id: companyUuid,
      command_id: cmd.command_id,
      bridge_id: cmd.bridge_id,
      conversation_id: cmd.conversation_id ? toUuid(cmd.conversation_id) : null,
      message_id: cmd.message_id ? toUuid(cmd.message_id) : null,
      action: cmd.action,
      payload: cmd.payload || {},
      status: cmd.status,
      attempts: cmd.attempts || 0,
      idempotency_key: cmd.idempotency_key,
      error_message: cmd.error_message || null,
      created_at: cmd.created_at,
      published_at: cmd.published_at || null,
      processed_at: cmd.processed_at || null,
    };
    const { error } = await sb.from('whatsapp_commands').upsert([row], { onConflict: 'command_id' });
    if (error && error.code === '23503') {
      // Caso conversation_id/message_id ainda não existam remotamente, grava o comando sem FKs opcionais
      const { error: retryErr } = await sb
        .from('whatsapp_commands')
        .upsert([{ ...row, conversation_id: null, message_id: null }], { onConflict: 'command_id' });
      if (retryErr) {
        console.error('Erro ao gravar whatsapp_commands no Supabase (retry):', retryErr.message);
      }
    } else if (error) {
      console.error('Erro ao gravar whatsapp_commands no Supabase:', error.message);
    }
  } catch (err) {
    console.error('Erro ao gravar whatsapp_commands no Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function persistContactToSupabase(contact: WhatsAppContact): Promise<string | null> {
  if (!isSupabaseMode()) return toUuid(contact.id);
  const sb = getSupabaseAdmin();
  if (!sb) return toUuid(contact.id);
  try {
    const companyUuid = toUuid(contact.company_id || DEFAULT_COMPANY_ID)!;
    await ensureCompanyRow(companyUuid);
    const localUuid = toUuid(contact.id);
    const row = {
      id: localUuid,
      company_id: companyUuid,
      connection_id: contact.connection_id ? toUuid(contact.connection_id) : null,
      lead_id: contact.lead_id ? toUuid(contact.lead_id) : null,
      wa_id: contact.wa_id,
      phone_e164: contact.phone_e164,
      display_name: contact.display_name || '',
      profile_name: contact.profile_name || '',
      created_at: contact.created_at,
      updated_at: contact.updated_at,
    };

    const resolveExistingId = async (): Promise<string | null> => {
      const { data: existing } = await sb
        .from('whatsapp_contacts')
        .select('id')
        .eq('company_id', companyUuid)
        .eq('wa_id', contact.wa_id)
        .maybeSingle();
      return existing?.id ? String(existing.id) : localUuid;
    };

    const { data, error } = await sb
      .from('whatsapp_contacts')
      .upsert([row], { onConflict: 'company_id,wa_id' })
      .select('id')
      .maybeSingle();

    if (error && error.code === '23503') {
      // Fallback caso lead_id ou connection_id ainda não esteja presente no Supabase
      const { data: retryData, error: retryErr } = await sb
        .from('whatsapp_contacts')
        .upsert([{ ...row, lead_id: null, connection_id: null }], { onConflict: 'company_id,wa_id' })
        .select('id')
        .maybeSingle();
      if (retryErr) {
        console.error('Erro ao gravar whatsapp_contacts no Supabase (retry):', retryErr.message);
        return await resolveExistingId();
      }
      return retryData?.id ? String(retryData.id) : await resolveExistingId();
    } else if (error) {
      console.error('Erro ao gravar whatsapp_contacts no Supabase:', error.message);
      return await resolveExistingId();
    }
    return data?.id ? String(data.id) : await resolveExistingId();
  } catch (err) {
    console.error('Erro ao gravar whatsapp_contacts no Supabase:', err instanceof Error ? err.message : err);
    return toUuid(contact.id);
  }
}

export async function persistConversationToSupabase(conv: Conversation): Promise<boolean> {
  if (!isSupabaseMode()) return true;
  const sb = getSupabaseAdmin();
  if (!sb) return false;
  if (isSeedTestConversationId(conv.id)) return true;
  try {
    const companyUuid = toUuid(conv.company_id || DEFAULT_COMPANY_ID)!;
    await ensureCompanyRow(companyUuid);

    let resolvedContactUuid: string | null = conv.contact_id ? toUuid(conv.contact_id) : null;
    if (conv.contact_id) {
      const db = loadDb();
      const contact = (db.whatsapp_contacts || []).find(
        (c) => c.id === conv.contact_id || isSameConversationId(c.id, conv.contact_id),
      );
      if (contact) {
        const remoteId = await persistContactToSupabase(contact);
        if (remoteId) resolvedContactUuid = remoteId;
      }
    }

    const fullRow = {
      id: toUuid(conv.id),
      company_id: companyUuid,
      connection_id: conv.connection_id ? toUuid(conv.connection_id) : null,
      contact_id: resolvedContactUuid,
      bridge_id: conv.bridge_id || null,
      lead_id: conv.lead_id ? toUuid(conv.lead_id) : null,
      status: conv.status,
      sales_stage: conv.sales_stage,
      agent_enabled: conv.agent_enabled ?? true,
      auto_messages_paused: conv.auto_messages_paused ?? false,
      consent_status: conv.consent_status,
      window_expires_at: conv.window_expires_at || null,
      unread_count: conv.unread_count || 0,
      last_message_preview: conv.last_message_preview || '',
      last_message_at: conv.last_message_at || null,
      updated_at: conv.updated_at,
    };

    const tryUpsert = async (rowPayload: Record<string, unknown>) => {
      const { error } = await sb.from('whatsapp_conversations').upsert([rowPayload], { onConflict: 'id' });
      return error;
    };

    let candidate: Record<string, unknown> = fullRow;
    let error = await tryUpsert(candidate);

    if (error && isMissingColumnError(error)) {
      // Caso a coluna opcional bridge_id (migration 007) ainda não exista no Supabase
      const { bridge_id: _ignored, ...withoutBridgeId } = candidate;
      candidate = withoutBridgeId;
      error = await tryUpsert(candidate);
    }
    if (error && error.code === '23503') {
      // Fallback removendo FKs opcionais ausentes remotamente (lead_id/connection_id)
      candidate = { ...candidate, lead_id: null, connection_id: null };
      error = await tryUpsert(candidate);
      if (error && error.code === '23503') {
        candidate = { ...candidate, contact_id: null };
        error = await tryUpsert(candidate);
      }
    }
    if (error && isMissingColumnError(error) && 'bridge_id' in candidate) {
      const { bridge_id: _ignored, ...withoutBridgeId } = candidate;
      error = await tryUpsert(withoutBridgeId);
    }
    if (error) {
      console.error('Erro ao gravar whatsapp_conversations no Supabase:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Erro ao gravar whatsapp_conversations no Supabase:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function persistMessageToSupabase(msg: Message): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  if (isSeedTestMessageId(msg.id) || isSeedTestConversationId(msg.conversation_id)) return;
  try {
    const companyUuid = toUuid(msg.company_id || DEFAULT_COMPANY_ID)!;
    await ensureCompanyRow(companyUuid);

    const toIsoTimestamp = (raw?: string | null): string | null => {
      if (!raw) return null;
      const str = String(raw).trim();
      if (!str) return null;
      if (/^\d{10}$/.test(str)) return new Date(Number(str) * 1000).toISOString();
      if (/^\d{13}$/.test(str)) return new Date(Number(str)).toISOString();
      const ms = Date.parse(str);
      return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    };

    const row = {
      id: toUuid(msg.id),
      company_id: companyUuid,
      conversation_id: toUuid(msg.conversation_id),
      external_message_id: msg.external_message_id || null,
      command_id: msg.command_id || null,
      direction: msg.direction,
      sender_type: msg.sender_type,
      sender: msg.sender || null,
      recipient: msg.recipient || null,
      message_type: msg.message_type || 'text',
      body: msg.body,
      media_url: msg.media_url || null,
      template_name: msg.template_name || null,
      delivery_status: msg.delivery_status,
      error_reason: msg.error_reason || null,
      sent_at: toIsoTimestamp(msg.sent_at),
      received_at: toIsoTimestamp(msg.received_at),
      created_at: toIsoTimestamp(msg.created_at) || new Date().toISOString(),
    };

    const coreRow = {
      id: row.id,
      company_id: row.company_id,
      conversation_id: row.conversation_id,
      external_message_id: row.external_message_id,
      direction: row.direction,
      sender_type: row.sender_type,
      message_type: row.message_type,
      body: row.body,
      media_url: row.media_url,
      template_name: row.template_name,
      delivery_status: row.delivery_status,
      error_reason: row.error_reason,
      created_at: row.created_at,
    };

    let { error } = await sb.from('whatsapp_messages').upsert([row], { onConflict: 'id' });
    if (error && error.code === '23503') {
      // Se a conversa ainda não foi gravada no Supabase, grava-a agora e tenta novamente
      const db = loadDb();
      const parentConv = findConversationById(
        db.conversations,
        msg.company_id || DEFAULT_COMPANY_ID,
        msg.conversation_id,
      );
      if (parentConv) {
        await persistConversationToSupabase(parentConv);
        const retry = await sb.from('whatsapp_messages').upsert([row], { onConflict: 'id' });
        error = retry.error;
      }
    }
    if (error && error.code === '23505') {
      // Conflito em command_id ou external_message_id já existente com outro UUID: atualiza o registro existente
      const updateFields = {
        external_message_id: row.external_message_id,
        delivery_status: row.delivery_status,
        error_reason: row.error_reason,
        sent_at: row.sent_at,
        received_at: row.received_at,
      };
      if (row.command_id) {
        await sb.from('whatsapp_messages').update(updateFields).eq('command_id', row.command_id);
      } else if (row.external_message_id) {
        await sb.from('whatsapp_messages').update(updateFields).eq('external_message_id', row.external_message_id);
      }
      return;
    }
    if (error && isMissingColumnError(error)) {
      // Caso alguma coluna opcional da migration 007 ainda não exista, grava o núcleo obrigatório
      const { error: coreErr } = await sb.from('whatsapp_messages').upsert([coreRow], { onConflict: 'id' });
      if (coreErr) {
        console.error('Erro ao gravar whatsapp_messages no Supabase (core):', coreErr.message);
      }
      return;
    }
    if (error) {
      console.error('Erro ao gravar whatsapp_messages no Supabase:', error.message);
    }
  } catch (err) {
    console.error('Erro ao gravar whatsapp_messages no Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function removeSeedTestConversationsFromSupabase(companyId: string): Promise<void> {
  if (!isSupabaseMode()) return;
  const companyUuid = toUuid(companyId || DEFAULT_COMPANY_ID);
  if (!companyUuid || cleanedSeedCompanies.has(companyUuid)) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  cleanedSeedCompanies.add(companyUuid);
  try {
    const convUuids = SEED_TEST_CONVERSATION_IDS.map((id) => toUuid(id)).filter((x): x is string => Boolean(x));
    const msgUuids = SEED_TEST_MESSAGE_IDS.map((id) => toUuid(id)).filter((x): x is string => Boolean(x));
    if (msgUuids.length > 0) {
      await sb.from('whatsapp_messages').delete().eq('company_id', companyUuid).in('id', msgUuids);
    }
    if (convUuids.length > 0) {
      await sb.from('whatsapp_messages').delete().eq('company_id', companyUuid).in('conversation_id', convUuids);
      await sb.from('whatsapp_conversations').delete().eq('company_id', companyUuid).in('id', convUuids);
    }
  } catch (err) {
    console.error('Erro ao remover conversas de teste legadas no Supabase:', err instanceof Error ? err.message : err);
    cleanedSeedCompanies.delete(companyUuid);
  }
}

export async function persistWebhookEventToSupabase(entry: {
  company_id: string;
  bridge_id?: string | null;
  event_key: string;
  event_type: string;
  payload: Record<string, unknown>;
  processed: boolean;
  error_message?: string | null;
  received_at: string;
  processed_at?: string | null;
}): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    await sb.from('whatsapp_webhook_events').upsert(
      [
        {
          id: toUuid(`waevt:${entry.event_key}`),
          company_id: toUuid(entry.company_id || DEFAULT_COMPANY_ID),
          bridge_id: entry.bridge_id || null,
          event_key: entry.event_key,
          event_type: entry.event_type,
          payload: entry.payload,
          processed: entry.processed,
          error_message: entry.error_message || null,
          received_at: entry.received_at,
          processed_at: entry.processed_at || null,
        },
      ],
      { onConflict: 'event_key' },
    );
  } catch (err) {
    console.error('Erro ao gravar whatsapp_webhook_events no Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function hasSupabaseEventId(eventKey: string): Promise<boolean> {
  if (!isSupabaseMode()) return false;
  const sb = getSupabaseAdmin();
  if (!sb) return false;
  try {
    const { data, error } = await sb
      .from('whatsapp_webhook_events')
      .select('event_key')
      .eq('event_key', eventKey)
      .eq('processed', true)
      .maybeSingle();
    return !error && Boolean(data?.event_key);
  } catch {
    return false;
  }
}

async function ensureCompanyRow(companyUuid: string): Promise<void> {
  if (ensuredCompanyUuids.has(companyUuid)) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  const db = loadDb();
  const { error } = await sb.from('companies').upsert(
    [
      {
        id: companyUuid,
        name: db.system_settings?.agency_name || 'Agência Digital IA',
        slug: 'agencia-digital-ia',
        timezone: db.system_settings?.timezone || 'America/Sao_Paulo',
        currency: db.system_settings?.currency || 'BRL',
      },
    ],
    { onConflict: 'id' },
  );
  if (!error) {
    ensuredCompanyUuids.add(companyUuid);
  }
}

export interface RemoteWhatsAppInboxPayload {
  contactsRows: Array<Record<string, unknown>>;
  conversationRows: Array<Record<string, unknown>>;
  messageRows: Array<Record<string, unknown>>;
}

const DELIVERY_RANK: Record<string, number> = {
  pendente: 1,
  enviada: 2,
  entregue: 3,
  lida: 4,
  bloqueada: 5,
  falha: 5,
};

/**
 * Mescla registros remotos (PostgreSQL/Supabase) no snapshot em memória sem perder IDs originais
 * locais nem sobrescrever atualizações mais recentes.
 */
export function mergeWhatsAppInboxRows(
  companyId: string,
  payload: RemoteWhatsAppInboxPayload,
): void {
  const db = loadDb();
  if (!db.whatsapp_contacts) db.whatsapp_contacts = [];
  if (!db.conversations) db.conversations = [];
  if (!db.messages) db.messages = [];

  // 1. Mescla contatos
  for (const row of payload.contactsRows) {
    const rowId = String(row.id || '').trim();
    const waId = String(row.wa_id || '').trim();
    const phone = digitsOnly(String(row.phone_e164 || waId));
    if (!rowId && !waId) continue;

    const existingIdx = db.whatsapp_contacts.findIndex(
      (c) =>
        isSameCompanyId(c.company_id, companyId) &&
        ((rowId && isSameConversationId(c.id, rowId)) ||
          (waId && c.wa_id === waId) ||
          (phone && isSameWhatsAppPhone(c.phone_e164, phone))),
    );
    const remoteUpdated = String(row.updated_at || row.created_at || new Date().toISOString());
    const remoteCreated = String(row.created_at || remoteUpdated);

    if (existingIdx === -1) {
      db.whatsapp_contacts.push({
        id: rowId || `wacontact-${waId || phone}`,
        company_id: companyId,
        connection_id: row.connection_id ? String(row.connection_id) : null,
        lead_id: row.lead_id ? String(row.lead_id) : null,
        wa_id: waId || (phone ? `${phone}@s.whatsapp.net` : ''),
        phone_e164: phone || String(row.phone_e164 || ''),
        display_name: String(row.display_name || ''),
        profile_name: String(row.profile_name || ''),
        created_at: remoteCreated,
        updated_at: remoteUpdated,
      });
    } else {
      const existing = db.whatsapp_contacts[existingIdx];
      const localMs = existing.updated_at ? Date.parse(existing.updated_at) : 0;
      const remoteMs = Date.parse(remoteUpdated) || 0;
      if (!existing.lead_id && row.lead_id) existing.lead_id = String(row.lead_id);
      if (!existing.phone_e164 && phone) existing.phone_e164 = phone;
      if (remoteMs >= localMs) {
        if (row.display_name && (!existing.display_name || existing.display_name.startsWith('+'))) {
          existing.display_name = String(row.display_name);
        }
        if (row.profile_name && !existing.profile_name) {
          existing.profile_name = String(row.profile_name);
        }
        existing.updated_at = remoteUpdated;
      }
    }
  }

  // Índices auxiliares para reconstruir whatsapp/lead_name/niche/city nas conversas
  const contactByAnyId = new Map<string, WhatsAppContact>();
  for (const c of db.whatsapp_contacts) {
    if (!isSameCompanyId(c.company_id, companyId)) continue;
    contactByAnyId.set(c.id, c);
    const u = toUuid(c.id);
    if (u) contactByAnyId.set(u, c);
  }

  const leadByAnyId = new Map<string, Lead>();
  for (const l of db.leads) {
    leadByAnyId.set(l.id, l);
    const u = toUuid(l.id);
    if (u) leadByAnyId.set(u, l);
  }

  const cmdConvIdByUuid = new Map<string, string>();
  const cmdPhoneByConvUuid = new Map<string, string>();
  for (const cmd of db.whatsapp_commands || []) {
    if (!isSameCompanyId(cmd.company_id, companyId)) continue;
    const payloadObj =
      cmd.payload && typeof cmd.payload === 'object' ? (cmd.payload as Record<string, unknown>) : null;
    const origConvId = typeof payloadObj?.conversationId === 'string' ? payloadObj.conversationId.trim() : '';
    const cmdConvUuid = toUuid(origConvId || cmd.conversation_id);
    if (cmdConvUuid) {
      if (origConvId && !cmdConvIdByUuid.has(cmdConvUuid)) {
        cmdConvIdByUuid.set(cmdConvUuid, origConvId);
      }
      const toPhone = digitsOnly(typeof payloadObj?.to === 'string' ? payloadObj.to : '');
      if (toPhone && !cmdPhoneByConvUuid.has(cmdConvUuid)) {
        cmdPhoneByConvUuid.set(cmdConvUuid, toPhone);
      }
    }
  }

  const msgPhoneByConvUuid = new Map<string, string>();
  for (const row of payload.messageRows) {
    const convUuid = toUuid(String(row.conversation_id || ''));
    if (!convUuid || msgPhoneByConvUuid.has(convUuid)) continue;
    const rawCandidate =
      row.direction === 'inbound' ? String(row.sender || '') : String(row.recipient || '');
    const p = digitsOnly(rawCandidate);
    if (p.length >= 8) {
      msgPhoneByConvUuid.set(convUuid, p);
    }
  }

  // 2. Mescla conversas
  for (const row of payload.conversationRows) {
    const rowId = String(row.id || '').trim();
    if (!rowId || isSeedTestConversationId(rowId)) continue;
    const rowUuid = toUuid(rowId) || rowId;

    const contact = row.contact_id ? contactByAnyId.get(String(row.contact_id)) : undefined;
    const lead =
      (row.lead_id ? leadByAnyId.get(String(row.lead_id)) : undefined) ||
      (contact?.lead_id ? leadByAnyId.get(contact.lead_id) : undefined);

    const resolvedPhone =
      digitsOnly(contact?.phone_e164) ||
      digitsOnly(contact?.wa_id) ||
      digitsOnly(lead?.whatsapp) ||
      digitsOnly(lead?.phone) ||
      cmdPhoneByConvUuid.get(rowUuid) ||
      msgPhoneByConvUuid.get(rowUuid) ||
      '';

    const resolvedName =
      lead?.company_name ||
      contact?.display_name ||
      contact?.profile_name ||
      (resolvedPhone ? `+${resolvedPhone}` : 'Contato WhatsApp');

    const remoteUpdated = String(
      row.updated_at || row.last_message_at || row.created_at || new Date().toISOString(),
    );
    const remoteMs = Date.parse(remoteUpdated) || 0;

    let existingIdx = db.conversations.findIndex(
      (c) =>
        isSameCompanyId(c.company_id, companyId) && isSameConversationId(c.id, rowId),
    );
    if (existingIdx === -1 && resolvedPhone.length >= 8) {
      // Se outra instância serverless criou conversa para o mesmo telefone (ou variação do 9º dígito BR), unifica pelo telefone
      existingIdx = db.conversations.findIndex(
        (c) =>
          isSameCompanyId(c.company_id, companyId) &&
          isSameWhatsAppPhone(c.whatsapp, resolvedPhone),
      );
    }

    if (existingIdx === -1) {
      const recoveredId = cmdConvIdByUuid.get(rowUuid) || rowId;
      db.conversations.push({
        id: recoveredId,
        company_id: companyId,
        connection_id: row.connection_id ? String(row.connection_id) : null,
        contact_id: contact?.id || (row.contact_id ? String(row.contact_id) : null),
        bridge_id: row.bridge_id ? String(row.bridge_id) : null,
        lead_id: lead?.id || (row.lead_id ? String(row.lead_id) : ''),
        lead_name: resolvedName,
        niche: lead?.niche || 'Atendimento WhatsApp',
        city: lead?.city || '',
        whatsapp: resolvedPhone,
        status: (row.status as Conversation['status']) || 'ia_ativa',
        consent_status: (row.consent_status as Conversation['consent_status']) || 'autorizado',
        agent_enabled: row.agent_enabled !== undefined ? Boolean(row.agent_enabled) : true,
        auto_messages_paused: Boolean(row.auto_messages_paused),
        sales_stage: String(row.sales_stage || 'Primeiro atendimento'),
        window_expires_at: row.window_expires_at ? String(row.window_expires_at) : null,
        last_message_preview: String(row.last_message_preview || ''),
        last_message_at: row.last_message_at ? String(row.last_message_at) : null,
        unread_count: Number(row.unread_count) || 0,
        updated_at: remoteUpdated,
      });
    } else {
      const existing = db.conversations[existingIdx];
      const localMs = existing.updated_at ? Date.parse(existing.updated_at) : 0;
      if (!existing.whatsapp && resolvedPhone) existing.whatsapp = resolvedPhone;
      if ((!existing.lead_name || existing.lead_name.startsWith('+')) && resolvedName && !resolvedName.startsWith('+')) {
        existing.lead_name = resolvedName;
      }
      if (!existing.contact_id && (contact?.id || row.contact_id)) {
        existing.contact_id = contact?.id || String(row.contact_id);
      }
      if (!existing.lead_id && (lead?.id || row.lead_id)) {
        existing.lead_id = lead?.id || String(row.lead_id);
      }
      if (!existing.bridge_id && row.bridge_id) {
        existing.bridge_id = String(row.bridge_id);
      }

      if (remoteMs >= localMs) {
        existing.status = (row.status as Conversation['status']) || existing.status;
        existing.consent_status = (row.consent_status as Conversation['consent_status']) || existing.consent_status;
        if (row.agent_enabled !== undefined) existing.agent_enabled = Boolean(row.agent_enabled);
        if (row.auto_messages_paused !== undefined) {
          existing.auto_messages_paused = Boolean(row.auto_messages_paused);
        }
        if (row.sales_stage) existing.sales_stage = String(row.sales_stage);
        if (row.window_expires_at) existing.window_expires_at = String(row.window_expires_at);
        if (typeof row.last_message_preview === 'string' && row.last_message_preview) {
          existing.last_message_preview = row.last_message_preview;
        }
        if (row.last_message_at) existing.last_message_at = String(row.last_message_at);
        if (row.unread_count !== undefined && remoteMs > localMs) {
          existing.unread_count = Number(row.unread_count) || 0;
        }
        existing.updated_at = remoteUpdated;
      }
    }
  }

  db.conversations.sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  // Mapa para vincular mensagens remotas ao ID ativo da conversa no array local
  const convIdByUuid = new Map<string, string>();
  for (const conv of db.conversations) {
    if (!isSameCompanyId(conv.company_id, companyId)) continue;
    const u = toUuid(conv.id);
    if (u) convIdByUuid.set(u, conv.id);
    convIdByUuid.set(conv.id, conv.id);
  }

  // 3. Mescla mensagens
  for (const row of payload.messageRows) {
    const rowId = String(row.id || '').trim();
    const rawConvId = String(row.conversation_id || '').trim();
    if (!rowId || !rawConvId || isSeedTestMessageId(rowId) || isSeedTestConversationId(rawConvId)) continue;

    const convUuid = toUuid(rawConvId) || rawConvId;
    const targetConvId = convIdByUuid.get(convUuid) || convIdByUuid.get(rawConvId) || rawConvId;
    const extId = row.external_message_id ? String(row.external_message_id) : null;
    const cmdId = row.command_id ? String(row.command_id) : null;

    const existingIdx = db.messages.findIndex(
      (m) =>
        isSameConversationId(m.id, rowId) ||
        (extId && m.external_message_id === extId) ||
        (cmdId && m.command_id === cmdId),
    );

    const remoteStatus = (row.delivery_status as Message['delivery_status']) || 'pendente';

    if (existingIdx === -1) {
      db.messages.push({
        id: rowId,
        conversation_id: targetConvId,
        company_id: companyId,
        external_message_id: extId,
        command_id: cmdId,
        direction: (row.direction as Message['direction']) || 'outbound',
        sender_type: (row.sender_type as Message['sender_type']) || 'human',
        sender: row.sender ? String(row.sender) : null,
        recipient: row.recipient ? String(row.recipient) : null,
        message_type: (row.message_type as Message['message_type']) || 'text',
        body: String(row.body || ''),
        media_url: row.media_url ? String(row.media_url) : null,
        template_name: row.template_name ? String(row.template_name) : undefined,
        delivery_status: remoteStatus,
        error_reason: row.error_reason ? String(row.error_reason) : null,
        sent_at: row.sent_at ? String(row.sent_at) : null,
        received_at: row.received_at ? String(row.received_at) : null,
        created_at: String(row.created_at || new Date().toISOString()),
      });
    } else {
      const existing = db.messages[existingIdx];
      if (!existing.external_message_id && extId) existing.external_message_id = extId;
      if (!existing.command_id && cmdId) existing.command_id = cmdId;
      if (!existing.sent_at && row.sent_at) existing.sent_at = String(row.sent_at);
      if (!existing.received_at && row.received_at) existing.received_at = String(row.received_at);
      if (!existing.body && row.body) existing.body = String(row.body);
      const localRank = DELIVERY_RANK[existing.delivery_status] || 0;
      const remoteRank = DELIVERY_RANK[remoteStatus] || 0;
      if (remoteRank > localRank) {
        existing.delivery_status = remoteStatus;
        if (row.error_reason !== undefined) {
          existing.error_reason = row.error_reason ? String(row.error_reason) : null;
        }
      }
    }
  }

  db.messages.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * Hidrata `whatsapp_contacts`, `whatsapp_conversations` e `whatsapp_messages` direto do PostgreSQL
 * para eliminar o erro "Conversa não encontrada." e o desaparecimento intermitente entre lambdas Vercel.
 */
export async function loadWhatsAppInboxFromSupabase(companyId: string, force = false): Promise<void> {
  if (!isSupabaseMode()) return;
  const lastAt = lastInboxLoadedAt.get(companyId) || 0;
  if (!force && lastAt > 0 && Date.now() - lastAt < INBOX_CACHE_TTL_MS) {
    return;
  }
  const existingPromise = inboxLoadPromises.get(companyId);
  if (existingPromise && !force) {
    return existingPromise;
  }

  const p = (async () => {
    try {
      const sb = getSupabaseAdmin();
      if (!sb) return;
      const companyUuid = toUuid(companyId || DEFAULT_COMPANY_ID)!;

      const CORE_CONV_SELECT =
        'id, company_id, connection_id, contact_id, lead_id, status, sales_stage, agent_enabled, auto_messages_paused, consent_status, window_expires_at, unread_count, last_message_preview, last_message_at, created_at, updated_at';
      const EXTENDED_CONV_SELECT =
        'id, company_id, connection_id, contact_id, bridge_id, lead_id, status, sales_stage, agent_enabled, auto_messages_paused, consent_status, window_expires_at, unread_count, last_message_preview, last_message_at, created_at, updated_at';
      const CORE_MSG_SELECT =
        'id, company_id, conversation_id, external_message_id, direction, sender_type, message_type, body, media_url, template_name, delivery_status, error_reason, created_at';
      const EXTENDED_MSG_SELECT =
        'id, company_id, conversation_id, external_message_id, command_id, direction, sender_type, sender, recipient, message_type, body, media_url, template_name, delivery_status, error_reason, sent_at, received_at, created_at';

      let [, , contactsRes, convsRes, msgsRes] = await Promise.all([
        loadLeadsFromSupabase(force),
        removeSeedTestConversationsFromSupabase(companyId),
        sb
          .from('whatsapp_contacts')
          .select('id, company_id, connection_id, lead_id, wa_id, phone_e164, display_name, profile_name, created_at, updated_at')
          .eq('company_id', companyUuid)
          .order('updated_at', { ascending: false })
          .limit(300),
        sb
          .from('whatsapp_conversations')
          .select(EXTENDED_CONV_SELECT)
          .eq('company_id', companyUuid)
          .order('updated_at', { ascending: false })
          .limit(200),
        sb
          .from('whatsapp_messages')
          .select(EXTENDED_MSG_SELECT)
          .eq('company_id', companyUuid)
          .order('created_at', { ascending: false })
          .limit(600),
      ]);

      // Fallback para schema anterior à migration 007 (colunas bridge_id / command_id / sender / recipient ausentes)
      if (isMissingColumnError(convsRes.error)) {
        convsRes = (await sb
          .from('whatsapp_conversations')
          .select(CORE_CONV_SELECT)
          .eq('company_id', companyUuid)
          .order('updated_at', { ascending: false })
          .limit(200)) as typeof convsRes;
      }
      if (isMissingColumnError(msgsRes.error)) {
        msgsRes = (await sb
          .from('whatsapp_messages')
          .select(CORE_MSG_SELECT)
          .eq('company_id', companyUuid)
          .order('created_at', { ascending: false })
          .limit(600)) as typeof msgsRes;
      }

      if (contactsRes.error) {
        console.error('Erro ao carregar whatsapp_contacts do Supabase:', contactsRes.error.message);
      }
      if (convsRes.error) {
        console.error('Erro ao carregar whatsapp_conversations do Supabase:', convsRes.error.message);
      }
      if (msgsRes.error) {
        console.error('Erro ao carregar whatsapp_messages do Supabase:', msgsRes.error.message);
      }

      const contactsRows = Array.isArray(contactsRes.data)
        ? (contactsRes.data as Array<Record<string, unknown>>)
        : [];
      const conversationRows = Array.isArray(convsRes.data)
        ? (convsRes.data as Array<Record<string, unknown>>)
        : [];
      const messageRows = Array.isArray(msgsRes.data)
        ? ([...msgsRes.data].reverse() as Array<Record<string, unknown>>)
        : [];

      if (contactsRows.length > 0 || conversationRows.length > 0 || messageRows.length > 0) {
        mergeWhatsAppInboxRows(companyId, {
          contactsRows,
          conversationRows,
          messageRows,
        });
      }

      // Não armazena em cache quando alguma consulta falhou, permitindo nova tentativa imediata
      if (!contactsRes.error && !convsRes.error && !msgsRes.error) {
        lastInboxLoadedAt.set(companyId, Date.now());
      }
    } catch (err) {
      console.error('Exceção ao carregar caixa de entrada WhatsApp do Supabase:', err instanceof Error ? err.message : err);
    } finally {
      inboxLoadPromises.delete(companyId);
    }
  })();

  inboxLoadPromises.set(companyId, p);
  return p;
}

/**
 * Busca diretamente uma conversa específica (por ID local ou UUID) e suas mensagens no Supabase,
 * evitando falso "Conversa não encontrada para esta empresa." quando fora da janela do limit(200)
 * ou quando o cache em memória está defasado entre instâncias serverless.
 */
export async function loadConversationByIdFromSupabase(
  companyId: string,
  conversationId: string,
): Promise<Conversation | undefined> {
  const db = loadDb();
  const localMatch = findConversationById(db.conversations, companyId, conversationId);
  if (localMatch) return localMatch;
  if (!isSupabaseMode()) return undefined;
  const sb = getSupabaseAdmin();
  if (!sb) return undefined;
  const convUuid = toUuid(conversationId);
  if (!convUuid) return undefined;

  try {
    const CORE_CONV_SELECT =
      'id, company_id, connection_id, contact_id, lead_id, status, sales_stage, agent_enabled, auto_messages_paused, consent_status, window_expires_at, unread_count, last_message_preview, last_message_at, created_at, updated_at';
    const EXTENDED_CONV_SELECT =
      'id, company_id, connection_id, contact_id, bridge_id, lead_id, status, sales_stage, agent_enabled, auto_messages_paused, consent_status, window_expires_at, unread_count, last_message_preview, last_message_at, created_at, updated_at';
    const CORE_MSG_SELECT =
      'id, company_id, conversation_id, external_message_id, direction, sender_type, message_type, body, media_url, template_name, delivery_status, error_reason, created_at';
    const EXTENDED_MSG_SELECT =
      'id, company_id, conversation_id, external_message_id, command_id, direction, sender_type, sender, recipient, message_type, body, media_url, template_name, delivery_status, error_reason, sent_at, received_at, created_at';

    let convRes = await sb
      .from('whatsapp_conversations')
      .select(EXTENDED_CONV_SELECT)
      .eq('id', convUuid)
      .maybeSingle();
    if (isMissingColumnError(convRes.error)) {
      convRes = (await sb
        .from('whatsapp_conversations')
        .select(CORE_CONV_SELECT)
        .eq('id', convUuid)
        .maybeSingle()) as typeof convRes;
    }
    if (convRes.error || !convRes.data) return undefined;
    const convRow = convRes.data as Record<string, unknown>;
    // Isolamento multi-tenant obrigatório
    if (!isSameCompanyId(String(convRow.company_id || DEFAULT_COMPANY_ID), companyId)) {
      return undefined;
    }

    const contactsRows: Array<Record<string, unknown>> = [];
    if (convRow.contact_id) {
      const contactRes = await sb
        .from('whatsapp_contacts')
        .select('id, company_id, connection_id, lead_id, wa_id, phone_e164, display_name, profile_name, created_at, updated_at')
        .eq('id', String(convRow.contact_id))
        .maybeSingle();
      if (!contactRes.error && contactRes.data) {
        contactsRows.push(contactRes.data as Record<string, unknown>);
      }
    }

    let msgsRes = await sb
      .from('whatsapp_messages')
      .select(EXTENDED_MSG_SELECT)
      .eq('conversation_id', convUuid)
      .order('created_at', { ascending: true })
      .limit(200);
    if (isMissingColumnError(msgsRes.error)) {
      msgsRes = (await sb
        .from('whatsapp_messages')
        .select(CORE_MSG_SELECT)
        .eq('conversation_id', convUuid)
        .order('created_at', { ascending: true })
        .limit(200)) as typeof msgsRes;
    }

    const messageRows = Array.isArray(msgsRes.data)
      ? (msgsRes.data as Array<Record<string, unknown>>)
      : [];

    mergeWhatsAppInboxRows(companyId, {
      contactsRows,
      conversationRows: [convRow],
      messageRows,
    });
    return findConversationById(loadDb().conversations, companyId, conversationId);
  } catch (err) {
    console.error(
      'Erro ao buscar conversa específica no Supabase:',
      err instanceof Error ? err.message : err,
    );
    return undefined;
  }
}

/**
 * Hidrata o estado persistido de `whatsapp_bridges` direto do PostgreSQL (Supabase)
 * evitando que cold starts na Vercel ou trocas de instância exibam status offline falso.
 */
export async function loadBridgesFromSupabase(companyId: string): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(companyId || DEFAULT_COMPANY_ID)!;
    const { data, error } = await sb
      .from('whatsapp_bridges')
      .select(
        'id, company_id, bridge_id, name, status, whatsapp_status, phone_number, command_channel, event_channel, heartbeat_ttl_sec, last_seen_at, last_inbound_at, last_outbound_at, last_error, metadata, created_at, updated_at',
      )
      .eq('company_id', companyUuid);

    if (error || !Array.isArray(data) || data.length === 0) return;

    const db = loadDb();
    if (!db.whatsapp_bridges) db.whatsapp_bridges = [];

    for (const row of data) {
      const bridgeId = String(row.bridge_id || '').trim();
      if (!bridgeId) continue;
      const remoteUpdatedMs = row.updated_at ? Date.parse(String(row.updated_at)) : 0;
      const remote: WhatsAppBridge = {
        id: String(row.id || `wabridge-${bridgeId}`),
        company_id: companyId,
        bridge_id: bridgeId,
        name: String(row.name || `Bridge ${bridgeId}`),
        status: (row.status as WhatsAppBridge['status']) || 'offline',
        whatsapp_status: (row.whatsapp_status as WhatsAppBridge['whatsapp_status']) || 'desconectado',
        phone_number: String(row.phone_number || ''),
        command_channel: String(row.command_channel || ''),
        event_channel: String(row.event_channel || ''),
        heartbeat_ttl_sec: Number(row.heartbeat_ttl_sec) || 120,
        last_seen_at: row.last_seen_at ? String(row.last_seen_at) : null,
        last_inbound_at: row.last_inbound_at ? String(row.last_inbound_at) : null,
        last_outbound_at: row.last_outbound_at ? String(row.last_outbound_at) : null,
        last_error: row.last_error ? String(row.last_error) : null,
        metadata:
          row.metadata && typeof row.metadata === 'object'
            ? (row.metadata as Record<string, unknown>)
            : {},
        created_at: String(row.created_at || new Date().toISOString()),
        updated_at: String(row.updated_at || new Date().toISOString()),
      };

      const idx = db.whatsapp_bridges.findIndex(
        (b) => isSameCompanyId(b.company_id, companyId) && b.bridge_id === bridgeId,
      );
      if (idx === -1) {
        db.whatsapp_bridges.push(remote);
      } else {
        const localUpdatedMs = db.whatsapp_bridges[idx].updated_at
          ? Date.parse(db.whatsapp_bridges[idx].updated_at)
          : 0;
        const localLastSeenMs = db.whatsapp_bridges[idx].last_seen_at
          ? Date.parse(db.whatsapp_bridges[idx].last_seen_at!)
          : 0;
        const remoteLastSeenMs = remote.last_seen_at ? Date.parse(remote.last_seen_at) : 0;
        if (remoteUpdatedMs >= localUpdatedMs || remoteLastSeenMs > localLastSeenMs) {
          db.whatsapp_bridges[idx] = remote;
        }
      }
    }
  } catch (err) {
    console.error('Erro ao carregar whatsapp_bridges do Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function loadCommandsFromSupabase(companyId: string): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(companyId || DEFAULT_COMPANY_ID)!;
    const { data, error } = await sb
      .from('whatsapp_commands')
      .select(
        'id, company_id, command_id, bridge_id, conversation_id, message_id, action, payload, status, attempts, idempotency_key, error_message, created_at, published_at, processed_at',
      )
      .eq('company_id', companyUuid)
      .order('created_at', { ascending: false })
      .limit(60);

    if (error || !Array.isArray(data) || data.length === 0) return;
    const db = loadDb();
    if (!db.whatsapp_commands) db.whatsapp_commands = [];

    for (const row of data) {
      const commandId = String(row.command_id || '').trim();
      if (!commandId) continue;
      const remote: WhatsAppCommand = {
        id: String(row.id || `wacmd-${commandId.slice(0, 8)}`),
        company_id: companyId,
        command_id: commandId,
        bridge_id: String(row.bridge_id || ''),
        conversation_id: row.conversation_id ? String(row.conversation_id) : null,
        message_id: row.message_id ? String(row.message_id) : null,
        action: (row.action as WhatsAppCommand['action']) || 'ping',
        payload:
          row.payload && typeof row.payload === 'object'
            ? (row.payload as Record<string, unknown>)
            : {},
        status: (row.status as WhatsAppCommand['status']) || 'pendente',
        attempts: Number(row.attempts) || 1,
        idempotency_key: String(row.idempotency_key || commandId),
        error_message: row.error_message ? String(row.error_message) : null,
        created_at: String(row.created_at || new Date().toISOString()),
        published_at: row.published_at ? String(row.published_at) : null,
        processed_at: row.processed_at ? String(row.processed_at) : null,
      };
      const idx = db.whatsapp_commands.findIndex(
        (c) => isSameCompanyId(c.company_id, companyId) && c.command_id === commandId,
      );
      if (idx === -1) {
        db.whatsapp_commands.push(remote);
      } else {
        const localProcessed = db.whatsapp_commands[idx].processed_at || db.whatsapp_commands[idx].published_at || '';
        const remoteProcessed = remote.processed_at || remote.published_at || '';
        if (remoteProcessed >= localProcessed) {
          db.whatsapp_commands[idx] = remote;
        }
      }
    }
    db.whatsapp_commands.sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (db.whatsapp_commands.length > 300) {
      db.whatsapp_commands = db.whatsapp_commands.slice(0, 300);
    }
  } catch (err) {
    console.error('Erro ao carregar whatsapp_commands do Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function deleteBridgeFromSupabase(companyId: string, bridgeId: string): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(companyId || DEFAULT_COMPANY_ID)!;
    await sb
      .from('whatsapp_bridges')
      .delete()
      .eq('company_id', companyUuid)
      .eq('bridge_id', bridgeId);
  } catch (err) {
    console.error('Erro ao remover whatsapp_bridges no Supabase:', err instanceof Error ? err.message : err);
  }
}

export { persistDb };
