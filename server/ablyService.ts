/**
 * Serviço de comunicação Ably Realtime (REST publisher exclusivo do backend).
 * Compatível com Vercel Serverless (sem conexão WebSocket permanente em funções HTTP).
 * Nunca expor ABLY_API_KEY ao frontend.
 */

export interface AblyBridgeEnvConfig {
  ablyConfigured: boolean;
  defaultBridgeId: string;
  defaultCommandChannel: string;
  defaultEventChannel: string;
  webhookSecretConfigured: boolean;
}

export interface BridgeCommandEnvelope {
  commandId: string;
  bridgeId: string;
  action: 'send_message' | 'ping' | 'get_status' | 'reconnect' | 'request_qr';
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface AblyPublishResult {
  ok: boolean;
  channel: string;
  messageId?: string;
  statusCode?: number;
  error?: string;
}

const ABLY_REST_BASE = 'https://rest.ably.io';

export function getAblyBridgeEnvConfig(): AblyBridgeEnvConfig {
  const apiKey = (process.env.ABLY_API_KEY || '').trim();
  const defaultBridgeId = (process.env.WHATSAPP_BRIDGE_ID || 'empresa-principal').trim() || 'empresa-principal';
  const defaultCommandChannel = (process.env.WHATSAPP_COMMAND_CHANNEL || '').trim();
  const defaultEventChannel = (process.env.WHATSAPP_EVENT_CHANNEL || '').trim();
  const webhookSecret = (process.env.WHATSAPP_BRIDGE_WEBHOOK_SECRET || '').trim();
  return {
    ablyConfigured: Boolean(apiKey && apiKey.includes(':')),
    defaultBridgeId,
    defaultCommandChannel,
    defaultEventChannel,
    webhookSecretConfigured: Boolean(webhookSecret),
  };
}

export function resolveCommandChannel(bridgeCommandChannel?: string | null): string {
  const explicit = (bridgeCommandChannel || '').trim();
  if (explicit) return explicit;
  return (process.env.WHATSAPP_COMMAND_CHANNEL || '').trim();
}

export function resolveEventChannel(bridgeEventChannel?: string | null): string {
  const explicit = (bridgeEventChannel || '').trim();
  if (explicit) return explicit;
  return (process.env.WHATSAPP_EVENT_CHANNEL || '').trim();
}

/**
 * Publica um comando no canal Ably de comandos utilizando Ably REST API.
 * Envia Basic Auth derivada da ABLY_API_KEY somente em tempo de execução no servidor.
 */
export async function publishToAblyChannel(
  channel: string,
  envelope: BridgeCommandEnvelope,
  fetchImpl: typeof fetch = fetch,
): Promise<AblyPublishResult> {
  const apiKey = (process.env.ABLY_API_KEY || '').trim();
  const cleanChannel = channel.trim();

  if (!apiKey || !apiKey.includes(':')) {
    return {
      ok: false,
      channel: cleanChannel,
      error: 'ABLY_API_KEY não configurada ou inválida no backend.',
    };
  }
  if (!cleanChannel) {
    return {
      ok: false,
      channel: '',
      error: 'Canal Ably de comandos não configurado (WHATSAPP_COMMAND_CHANNEL).',
    };
  }

  const endpoint = `${ABLY_REST_BASE}/channels/${encodeURIComponent(cleanChannel)}/messages?clientType=server`;
  const basicToken = Buffer.from(apiKey, 'utf8').toString('base64');

  const body = JSON.stringify({
    id: envelope.commandId,
    name: envelope.action,
    data: envelope,
  });

  let lastError = 'Falha ao publicar no Ably.';
  let lastStatus = 0;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const resp = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Basic ${basicToken}`,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });

      lastStatus = resp.status;
      if (resp.ok) {
        const parsed = (await resp.json().catch(() => ({}))) as { messageId?: string; id?: string };
        return {
          ok: true,
          channel: cleanChannel,
          messageId: parsed.messageId || parsed.id || envelope.commandId,
          statusCode: resp.status,
        };
      }

      const errBody = (await resp.text().catch(() => '')).slice(0, 200);
      lastError = `Ably REST HTTP ${resp.status}${errBody ? `: ${errBody}` : ''}`;
      if (resp.status < 500) {
        break;
      }
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : 'Erro de rede ao conectar no Ably REST.';
    }
  }

  return {
    ok: false,
    channel: cleanChannel,
    statusCode: lastStatus || undefined,
    error: lastError,
  };
}

/**
 * Testa a validade da ABLY_API_KEY configurada no servidor via Ably REST API
 * sem gravar mensagens nem expor credenciais.
 */
export async function verifyAblyApiKey(
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; app_id?: string; statusCode?: number; message: string }> {
  const apiKey = (process.env.ABLY_API_KEY || '').trim();
  if (!apiKey || !apiKey.includes(':')) {
    return {
      ok: false,
      message: 'ABLY_API_KEY não configurada ou fora do padrão Ably (appId.keyId:secret).',
    };
  }

  const appId = apiKey.split('.')[0] || undefined;
  const basicToken = Buffer.from(apiKey, 'utf8').toString('base64');

  try {
    const resp = await fetchImpl(`${ABLY_REST_BASE}/channels?limit=1&clientType=server`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Basic ${basicToken}`,
      },
      signal: AbortSignal.timeout(8_000),
    });

    if (resp.ok) {
      return {
        ok: true,
        app_id: appId,
        statusCode: resp.status,
        message: `Chave Ably validada com sucesso (App ${appId || 'ativo'}).`,
      };
    }

    if (resp.status === 401 || resp.status === 403) {
      return {
        ok: false,
        app_id: appId,
        statusCode: resp.status,
        message: 'Chave Ably recusada pela API (401/403). Verifique appId.keyId:secret no painel da Ably.',
      };
    }

    return {
      ok: false,
      app_id: appId,
      statusCode: resp.status,
      message: `Ably REST retornou HTTP ${resp.status}.`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      app_id: appId,
      message: err instanceof Error ? err.message : 'Erro de conexão ao validar chave na Ably.',
    };
  }
}
