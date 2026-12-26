import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type proto,
  type WASocket,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import type { Message, WhatsAppConnection } from '../src/types/domain.ts';
import { loadDb, logActivity, persistDb } from './store.ts';
import { normalizeBrazilianPhone } from './tavilyService.ts';

const SESSIONS_ROOT = process.env.VERCEL
  ? path.join(os.tmpdir(), '.data', 'baileys_sessions')
  : path.resolve(process.cwd(), '.data', 'baileys_sessions');
const logger = pino({ level: 'silent' });
const MAX_CACHED_MESSAGES = 300;
const PRESENCE_KEEPALIVE_MS = 25_000;

interface BaileysEntry {
  sock: WASocket;
  starting: boolean;
  explicitLogout: boolean;
  reconnectTimer: NodeJS.Timeout | null;
  presenceTimer: NodeJS.Timeout | null;
  messageCache: Map<string, proto.IMessage>;
}

const activeSockets = new Map<string, BaileysEntry>();

function cacheBaileysMessage(entry: BaileysEntry, id?: string | null, msg?: proto.IMessage | null): void {
  if (!id || !msg) return;
  if (entry.messageCache.size >= MAX_CACHED_MESSAGES) {
    const oldestKey = entry.messageCache.keys().next().value;
    if (oldestKey) entry.messageCache.delete(oldestKey);
  }
  entry.messageCache.set(id, msg);
}

function stopPresenceKeepalive(entry: BaileysEntry | undefined): void {
  if (entry?.presenceTimer) {
    clearInterval(entry.presenceTimer);
    entry.presenceTimer = null;
  }
}

function startPresenceKeepalive(entry: BaileysEntry, conn: WhatsAppConnection): void {
  stopPresenceKeepalive(entry);
  if (conn.always_online === false) return;
  // Mantém a presença ativa no servidor WhatsApp para evitar que envios aguardem o celular abrir
  void entry.sock.sendPresenceUpdate('available').catch(() => {});
  const timer = setInterval(() => {
    const current = findConnectionById(conn.id);
    if (!current || current.session_state !== 'open' || current.always_online === false) {
      stopPresenceKeepalive(entry);
      return;
    }
    void entry.sock.sendPresenceUpdate('available').catch(() => {});
  }, PRESENCE_KEEPALIVE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  entry.presenceTimer = timer;
}
let inboundHandler: ((payload: unknown) => Promise<unknown>) | null = null;

export function registerBaileysInboundHandler(
  handler: (payload: unknown) => Promise<unknown>,
): void {
  inboundHandler = handler;
}

function getSessionDir(instanceName: string): string {
  const safe = instanceName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default';
  const resolved = path.resolve(SESSIONS_ROOT, path.basename(safe));
  if (!resolved.startsWith(SESSIONS_ROOT + path.sep)) {
    throw new Error('Nome de instância Baileys inválido.');
  }
  return resolved;
}

function hasSavedCredentials(instanceName: string): boolean {
  try {
    return fs.existsSync(path.join(getSessionDir(instanceName), 'creds.json'));
  } catch {
    return false;
  }
}

function clearSessionDir(instanceName: string): void {
  try {
    const dir = getSessionDir(instanceName);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch (err) {
    console.error('Erro ao limpar diretório de sessão Baileys:', err);
  }
}

function findConnectionById(id: string): WhatsAppConnection | undefined {
  const db = loadDb();
  return (db.whatsapp_connections || []).find((c) => c.id === id);
}

function cancelReconnectTimer(connId: string): void {
  const entry = activeSockets.get(connId);
  if (entry?.reconnectTimer) {
    clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }
}

function scheduleReconnect(conn: WhatsAppConnection, delayMs?: number): void {
  if (!conn.auto_reconnect || conn.status === 'desconectado') return;
  const entry = activeSockets.get(conn.id);
  if (entry?.explicitLogout) return;

  const wait =
    delayMs ??
    Math.min(60_000, 3_000 * Math.pow(2, Math.min(conn.reconnect_attempts, 4)));

  if (entry?.reconnectTimer) clearTimeout(entry.reconnectTimer);
  const timer = setTimeout(() => {
    const latest = findConnectionById(conn.id);
    if (!latest || !latest.auto_reconnect || latest.status === 'desconectado') return;
    void startBaileysSession(latest);
  }, wait);
  if (typeof timer.unref === 'function') timer.unref();

  if (entry) {
    entry.reconnectTimer = timer;
  }
}

export async function startBaileysSession(
  conn: WhatsAppConnection,
): Promise<{ ok: boolean; qrCode: string | null; pairingCode: string | null; message: string }> {
  if (conn.connection_mode !== 'baileys') {
    return { ok: false, qrCode: null, pairingCode: null, message: 'Esta conexão não usa o modo Baileys.' };
  }

  const existing = activeSockets.get(conn.id);
  if (existing && conn.session_state === 'open') {
    return {
      ok: true,
      qrCode: null,
      pairingCode: null,
      message: 'Instância Baileys já está conectada (sessão persistente ativa).',
    };
  }
  if (existing) {
    cancelReconnectTimer(conn.id);
    stopPresenceKeepalive(existing);
    try {
      existing.sock.end(undefined);
    } catch {
      // ignora encerramento anterior
    }
    activeSockets.delete(conn.id);
  }

  const sessionDir = getSessionDir(conn.instance_name);
  fs.mkdirSync(sessionDir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(sessionDir);

  let version: [number, number, number] | undefined;
  try {
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
  } catch {
    // fallback para versão padrão empacotada no Baileys
  }

  const messageCache = new Map<string, proto.IMessage>();

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: state,
    logger,
    browser: ['Agência Digital IA', 'Chrome', '1.0.0'],
    markOnlineOnConnect: conn.always_online !== false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: true,
    printQRInTerminal: false,
    emitOwnEvents: false,
    fireInitQueries: true,
    connectTimeoutMs: 60_000,
    defaultQueryTimeoutMs: 60_000,
    retryRequestDelayMs: 250,
    keepAliveIntervalMs: Math.max(15_000, Math.min(25_000, (conn.keepalive_interval_sec || 20) * 1000)),
    // Cache de mensagens permite responder pedidos de reenvio Signal sem depender do celular estar aberto
    getMessage: async (key) => {
      if (!key?.id) return undefined;
      return messageCache.get(key.id);
    },
  });

  const entry: BaileysEntry = {
    sock,
    starting: true,
    explicitLogout: false,
    reconnectTimer: null,
    presenceTimer: null,
    messageCache,
  };
  activeSockets.set(conn.id, entry);

  conn.status = hasSavedCredentials(conn.instance_name) ? 'reconectando' : 'aguardando_qr';
  conn.session_state = 'connecting';
  conn.last_error = null;
  conn.last_ping_at = new Date().toISOString();
  persistDb();

  // Persiste credenciais imediatamente a cada atualização (evita deslogar ao reiniciar!)
  sock.ev.on('creds.update', () => {
    void saveCreds();
  });

  // Promessa curta para devolver o primeiro QR Code na resposta da criação/atualização
  let resolveFirstQr!: (qr: string | null) => void;
  const firstQrPromise = new Promise<string | null>((resolve) => {
    resolveFirstQr = resolve;
  });
  let qrResolved = false;
  const qrTimeout = setTimeout(() => {
    if (!qrResolved) {
      qrResolved = true;
      resolveFirstQr(conn.qr_code_base64 || null);
    }
  }, 8_000);

  sock.ev.on('connection.update', async (update) => {
    const current = findConnectionById(conn.id) || conn;
    const now = new Date().toISOString();
    current.last_ping_at = now;

    if (update.qr) {
      try {
        const dataUri = await QRCode.toDataURL(update.qr, { width: 320, margin: 2 });
        current.qr_code_base64 = dataUri;
        current.last_qr_at = now;
        current.status = 'aguardando_qr';
        current.session_state = 'connecting';
        current.last_error = null;
        persistDb();
        if (!qrResolved) {
          qrResolved = true;
          clearTimeout(qrTimeout);
          resolveFirstQr(dataUri);
        }
      } catch (err) {
        current.last_error = err instanceof Error ? err.message : 'Falha ao renderizar QR Code Baileys.';
        persistDb();
      }
    }

    if (update.connection === 'open') {
      entry.starting = false;
      current.status = 'conectado';
      current.session_state = 'open';
      current.qr_code_base64 = null;
      current.pairing_code = null;
      current.reconnect_attempts = 0;
      current.last_error = null;
      current.connected_at = current.connected_at || now;
      const connectedJid = sock.user?.id || '';
      if (connectedJid) {
        const rawPhone = connectedJid.split(':')[0].split('@')[0];
        if (rawPhone) current.phone_number = rawPhone;
      }
      persistDb();
      startPresenceKeepalive(entry, current);
      logActivity(
        'whatsapp',
        current.id,
        'conectado_baileys',
        `WhatsApp conectado via Baileys (${current.instance_name})`,
        'Baileys',
      );
      if (!qrResolved) {
        qrResolved = true;
        clearTimeout(qrTimeout);
        resolveFirstQr(null);
      }
    }

    if (update.connection === 'close') {
      entry.starting = false;
      stopPresenceKeepalive(entry);
      current.session_state = 'close';
      const statusCode = (
        update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
      )?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;

      if (entry.explicitLogout || loggedOut) {
        current.status = 'desconectado';
        current.qr_code_base64 = null;
        current.pairing_code = null;
        current.last_error = loggedOut && !entry.explicitLogout
          ? 'Sessão encerrada pelo WhatsApp no aparelho. Gere um novo QR Code para reconectar.'
          : null;
        activeSockets.delete(conn.id);
        if (loggedOut) clearSessionDir(current.instance_name);
        persistDb();
      } else if (current.auto_reconnect) {
        current.status = 'reconectando';
        current.reconnect_attempts += 1;
        current.last_error = `Conexão interrompida (código ${statusCode ?? 'rede'}). Reconectando automaticamente...`;
        persistDb();
        // Código 515 (restartRequired após parear) reconecta imediatamente
        scheduleReconnect(current, statusCode === DisconnectReason.restartRequired ? 1500 : undefined);
      } else {
        current.status = 'desconectado';
        activeSockets.delete(conn.id);
        persistDb();
      }

      if (!qrResolved) {
        qrResolved = true;
        clearTimeout(qrTimeout);
        resolveFirstQr(null);
      }
    }
  });

  // Recebimento de mensagens -> reutiliza o mesmo funil CRM / Opt-out / Gemini
  sock.ev.on('messages.upsert', async (upsert) => {
    if (upsert.type !== 'notify' || !inboundHandler) return;
    for (const m of upsert.messages || []) {
      if (m.key?.id && m.message) {
        cacheBaileysMessage(entry, m.key.id, m.message);
      }
      if (!m.key || m.key.fromMe) continue;
      const remoteJid = m.key.remoteJid || '';
      if (!remoteJid || remoteJid.includes('@g.us') || remoteJid.includes('status@broadcast')) continue;
      const keyAny = m.key as unknown as Record<string, unknown>;
      const rawMsg = (m.message || {}) as Record<string, unknown>;
      const innerMsg =
        ((rawMsg.ephemeralMessage as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined) ||
        ((rawMsg.viewOnceMessage as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined) ||
        ((rawMsg.viewOnceMessageV2 as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined) ||
        rawMsg;
      const extCtx =
        ((innerMsg.extendedTextMessage as Record<string, unknown> | undefined)?.contextInfo as Record<string, unknown> | undefined) ||
        ((innerMsg.imageMessage as Record<string, unknown> | undefined)?.contextInfo as Record<string, unknown> | undefined) ||
        ((innerMsg.videoMessage as Record<string, unknown> | undefined)?.contextInfo as Record<string, unknown> | undefined) ||
        ((innerMsg.documentMessage as Record<string, unknown> | undefined)?.contextInfo as Record<string, unknown> | undefined) ||
        ((innerMsg.audioMessage as Record<string, unknown> | undefined)?.contextInfo as Record<string, unknown> | undefined) ||
        undefined;
      await inboundHandler({
        event: 'messages.upsert',
        instance: conn.instance_name,
        data: {
          key: {
            id: m.key.id,
            fromMe: false,
            remoteJid,
            remoteJidAlt: typeof keyAny.remoteJidAlt === 'string' ? keyAny.remoteJidAlt : undefined,
            senderPn: typeof keyAny.senderPn === 'string' ? keyAny.senderPn : undefined,
            participant: typeof m.key.participant === 'string' ? m.key.participant : undefined,
            participantAlt: typeof keyAny.participantAlt === 'string' ? keyAny.participantAlt : undefined,
          },
          pushName: m.pushName || '',
          message: innerMsg,
          quotedMessageId: typeof extCtx?.stanzaId === 'string' ? extCtx.stanzaId : undefined,
        },
      });
    }
  });

  // Status de entrega / leitura
  sock.ev.on('messages.update', async (updates) => {
    if (!inboundHandler || !updates.length) return;
    const ackMap: Record<number, string> = {
      1: 'SERVER_ACK',
      2: 'SERVER_ACK',
      3: 'DELIVERY_ACK',
      4: 'READ',
      5: 'PLAYED',
    };
    const mapped = updates
      .filter((u) => u.key?.id && typeof u.update?.status === 'number')
      .map((u) => ({
        key: { id: u.key.id },
        status: ackMap[u.update.status as number] || 'SERVER_ACK',
      }));
    if (mapped.length > 0) {
      await inboundHandler({
        event: 'messages.update',
        instance: conn.instance_name,
        data: mapped,
      });
    }
  });

  const qrCode = await firstQrPromise;
  const latest = findConnectionById(conn.id) || conn;
  if (latest.session_state === 'open') {
    return { ok: true, qrCode: null, pairingCode: null, message: 'WhatsApp conectado via Baileys!' };
  }
  return {
    ok: true,
    qrCode,
    pairingCode: latest.pairing_code,
    message: qrCode
      ? 'QR Code gerado pelo Baileys. Abra o WhatsApp > Aparelhos conectados > Conectar aparelho.'
      : 'Sessão Baileys inicializando. Aguarde alguns segundos e clique em QR Code se ainda não aparecer.',
  };
}

export async function getBaileysQrCode(conn: WhatsAppConnection) {
  if (conn.session_state === 'open') {
    return {
      ok: true,
      qrCode: null,
      pairingCode: null,
      state: 'open',
      message: 'Instância Baileys já está conectada.',
    };
  }
  if (conn.qr_code_base64 && activeSockets.has(conn.id)) {
    return {
      ok: true,
      qrCode: conn.qr_code_base64,
      pairingCode: conn.pairing_code,
      state: conn.session_state,
      message: 'Escaneie o QR Code no WhatsApp para concluir a conexão.',
    };
  }
  return startBaileysSession(conn);
}

export async function requestBaileysPairingCode(
  conn: WhatsAppConnection,
  phoneNumber: string,
): Promise<{ ok: boolean; pairingCode: string | null; message: string }> {
  const digits = normalizeBrazilianPhone(phoneNumber);
  if (!digits || digits.length < 12) {
    return {
      ok: false,
      pairingCode: null,
      message: 'Informe um número válido com DDI + DDD (ex.: 5599981234567).',
    };
  }

  let entry = activeSockets.get(conn.id);
  if (!entry) {
    await startBaileysSession(conn);
    entry = activeSockets.get(conn.id);
  }
  if (!entry) {
    return { ok: false, pairingCode: null, message: 'Não foi possível iniciar o socket Baileys.' };
  }

  try {
    const code = await entry.sock.requestPairingCode(digits);
    conn.pairing_code = code;
    conn.phone_number = digits;
    conn.status = 'aguardando_qr';
    persistDb();
    return {
      ok: true,
      pairingCode: code,
      message: 'Código gerado! No WhatsApp, vá em Aparelhos conectados > Conectar com número de telefone.',
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Falha ao solicitar código de pareamento.';
    conn.last_error = msg;
    persistDb();
    return { ok: false, pairingCode: null, message: msg };
  }
}

export function syncBaileysConnectionState(conn: WhatsAppConnection): {
  ok: boolean;
  state: WhatsAppConnection['session_state'];
  message: string;
} {
  conn.last_ping_at = new Date().toISOString();
  const hasEntry = activeSockets.has(conn.id);
  const saved = hasSavedCredentials(conn.instance_name);
  if (conn.session_state === 'open' && hasEntry) {
    persistDb();
    return { ok: true, state: 'open', message: 'Baileys conectado e persistente.' };
  }
  if (!hasEntry && saved && conn.auto_reconnect && conn.status !== 'desconectado') {
    void startBaileysSession(conn);
    return { ok: true, state: 'connecting', message: 'Sessão salva encontrada. Reconectando automaticamente...' };
  }
  persistDb();
  return {
    ok: true,
    state: conn.session_state,
    message: saved
      ? `Estado Baileys: ${conn.session_state} (credenciais salvas em disco).`
      : `Estado Baileys: ${conn.session_state}. Escaneie o QR Code para conectar.`,
  };
}

export async function restartBaileysSession(
  conn: WhatsAppConnection,
): Promise<{ ok: boolean; message: string }> {
  conn.reconnect_attempts += 1;
  conn.status = 'reconectando';
  persistDb();
  const res = await startBaileysSession(conn);
  return { ok: res.ok, message: res.message };
}

export async function logoutBaileysSession(
  conn: WhatsAppConnection,
): Promise<{ ok: boolean; message: string }> {
  const entry = activeSockets.get(conn.id);
  conn.status = 'desconectado';
  conn.session_state = 'close';
  conn.qr_code_base64 = null;
  conn.pairing_code = null;
  conn.reconnect_attempts = 0;

  if (entry) {
    entry.explicitLogout = true;
    cancelReconnectTimer(conn.id);
    stopPresenceKeepalive(entry);
    try {
      await entry.sock.logout();
    } catch {
      try {
        entry.sock.end(undefined);
      } catch {
        // ignora
      }
    }
    activeSockets.delete(conn.id);
  }
  clearSessionDir(conn.instance_name);
  persistDb();
  return { ok: true, message: 'Sessão Baileys desconectada e credenciais locais removidas.' };
}

export async function removeBaileysSession(conn: WhatsAppConnection): Promise<void> {
  const entry = activeSockets.get(conn.id);
  if (entry) {
    entry.explicitLogout = true;
    cancelReconnectTimer(conn.id);
    stopPresenceKeepalive(entry);
    try {
      entry.sock.end(undefined);
    } catch {
      // ignora
    }
    activeSockets.delete(conn.id);
  }
  clearSessionDir(conn.instance_name);
}

export async function sendBaileysMessage(
  conn: WhatsAppConnection,
  toPhone: string,
  msgType: 'text' | 'image' | 'document' | 'link' | 'template',
  body: string,
  mediaUrl?: string,
): Promise<{ ok: boolean; externalId: string | null; deliveryStatus: Message['delivery_status']; error?: string }> {
  const entry = activeSockets.get(conn.id);
  if (!entry || conn.session_state !== 'open') {
    return {
      ok: false,
      externalId: null,
      deliveryStatus: 'pendente',
      error: 'Instância Baileys não está conectada no momento. Escaneie o QR Code ou aguarde a reconexão automática.',
    };
  }

  const digits = normalizeBrazilianPhone(toPhone);
  if (!digits) {
    return { ok: false, externalId: null, deliveryStatus: 'falha', error: 'Telefone inválido.' };
  }

  // Resolve o JID canônico real no WhatsApp (corrige 8/9 dígitos BR e evita travar esperando o celular)
  let jid = `${digits}@s.whatsapp.net`;
  try {
    const check = await entry.sock.onWhatsApp(digits);
    const match = Array.isArray(check) ? check.find((r) => r?.exists && r?.jid) : undefined;
    if (match?.jid) {
      jid = match.jid;
    } else if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
      const withoutNine = digits.slice(0, 4) + digits.slice(5);
      const retryCheck = await entry.sock.onWhatsApp(withoutNine);
      const retryMatch = Array.isArray(retryCheck) ? retryCheck.find((r) => r?.exists && r?.jid) : undefined;
      if (retryMatch?.jid) jid = retryMatch.jid;
    }
  } catch {
    // Mantém JID normalizado se a verificação temporariamente falhar
  }

  try {
    if (conn.always_online !== false) {
      void entry.sock.sendPresenceUpdate('available').catch(() => {});
    }
    let sent;
    if (msgType === 'image' && mediaUrl) {
      sent = await entry.sock.sendMessage(jid, { image: { url: mediaUrl }, caption: body.slice(0, 1024) });
    } else if (msgType === 'document' && mediaUrl) {
      sent = await entry.sock.sendMessage(jid, {
        document: { url: mediaUrl },
        mimetype: 'application/pdf',
        fileName: 'documento.pdf',
        caption: body.slice(0, 1024),
      });
    } else {
      sent = await entry.sock.sendMessage(jid, { text: body });
    }
    if (sent?.key?.id && sent?.message) {
      cacheBaileysMessage(entry, sent.key.id, sent.message);
    }
    return {
      ok: true,
      externalId: sent?.key?.id || null,
      deliveryStatus: 'enviada',
    };
  } catch (err: unknown) {
    return {
      ok: false,
      externalId: null,
      deliveryStatus: 'falha',
      error: err instanceof Error ? err.message : 'Erro ao enviar mensagem via Baileys.',
    };
  }
}

/**
 * Restaura automaticamente na inicialização do servidor todas as sessões Baileys
 * que possuem credenciais salvas e reconexão automática ativada.
 */
export function startAllBaileysSessions(): void {
  const db = loadDb();
  const candidates = (db.whatsapp_connections || []).filter(
    (c) =>
      c.connection_mode === 'baileys' &&
      c.auto_reconnect &&
      c.status !== 'desconectado' &&
      hasSavedCredentials(c.instance_name),
  );
  for (const conn of candidates) {
    void startBaileysSession(conn);
  }
}

export function isBaileysSocketConnected(connId: string): boolean {
  const conn = findConnectionById(connId);
  return Boolean(activeSockets.has(connId) && conn?.session_state === 'open');
}
