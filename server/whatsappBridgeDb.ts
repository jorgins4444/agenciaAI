import { DEFAULT_COMPANY_ID, getSupabaseAdmin, isSupabaseMode, loadDb } from './store.ts';
import { toUuid } from './supabaseSync.ts';
import type {
  Conversation,
  Message,
  WhatsAppBridge,
  WhatsAppCommand,
  WhatsAppContact,
} from '../src/types/domain.ts';

/**
 * Persistência direta e parametrizada no PostgreSQL (Supabase) para a integração WhatsApp Bridge.
 * Garante gravação síncrona em ambiente serverless (Vercel), além do snapshot local.
 */

export async function persistBridgeRecordToSupabase(bridge: WhatsAppBridge): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(bridge.company_id || DEFAULT_COMPANY_ID)!;
    await ensureCompanyRow(companyUuid);
    await sb.from('whatsapp_bridges').upsert(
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
    await sb.from('whatsapp_commands').upsert(
      [
        {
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
        },
      ],
      { onConflict: 'command_id' },
    );
  } catch (err) {
    console.error('Erro ao gravar whatsapp_commands no Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function persistContactToSupabase(contact: WhatsAppContact): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(contact.company_id || DEFAULT_COMPANY_ID)!;
    await sb.from('whatsapp_contacts').upsert(
      [
        {
          id: toUuid(contact.id),
          company_id: companyUuid,
          connection_id: contact.connection_id ? toUuid(contact.connection_id) : null,
          lead_id: contact.lead_id ? toUuid(contact.lead_id) : null,
          wa_id: contact.wa_id,
          phone_e164: contact.phone_e164,
          display_name: contact.display_name || '',
          profile_name: contact.profile_name || '',
          created_at: contact.created_at,
          updated_at: contact.updated_at,
        },
      ],
      { onConflict: 'company_id,wa_id' },
    );
  } catch (err) {
    console.error('Erro ao gravar whatsapp_contacts no Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function persistConversationToSupabase(conv: Conversation): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(conv.company_id || DEFAULT_COMPANY_ID)!;
    await sb.from('whatsapp_conversations').upsert(
      [
        {
          id: toUuid(conv.id),
          company_id: companyUuid,
          connection_id: conv.connection_id ? toUuid(conv.connection_id) : null,
          contact_id: conv.contact_id ? toUuid(conv.contact_id) : null,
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
        },
      ],
      { onConflict: 'id' },
    );
  } catch (err) {
    console.error('Erro ao gravar whatsapp_conversations no Supabase:', err instanceof Error ? err.message : err);
  }
}

export async function persistMessageToSupabase(msg: Message): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const companyUuid = toUuid(msg.company_id || DEFAULT_COMPANY_ID)!;
    await sb.from('whatsapp_messages').upsert(
      [
        {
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
          sent_at: msg.sent_at || null,
          received_at: msg.received_at || null,
          created_at: msg.created_at,
        },
      ],
      { onConflict: 'id' },
    );
  } catch (err) {
    console.error('Erro ao gravar whatsapp_messages no Supabase:', err instanceof Error ? err.message : err);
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
      .maybeSingle();
    return !error && Boolean(data?.event_key);
  } catch {
    return false;
  }
}

async function ensureCompanyRow(companyUuid: string): Promise<void> {
  const sb = getSupabaseAdmin();
  if (!sb) return;
  const db = loadDb();
  await sb.from('companies').upsert(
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
        (b) => b.company_id === companyId && b.bridge_id === bridgeId,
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
        (c) => c.company_id === companyId && c.command_id === commandId,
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
