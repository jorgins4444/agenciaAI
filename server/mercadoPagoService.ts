import crypto from 'node:crypto';
import type { Request } from 'express';
import type {
  MercadoPagoPublicStatus,
  Order,
  Payment,
  PaymentPixSettings,
  PixKeyType,
} from '../src/types/domain.ts';
import { maskConfigValue, saveRuntimeConfigValues } from './runtimeConfig.ts';
import { loadDb, logActivity, persistDb } from './store.ts';

export const MERCADOPAGO_API_BASE_URL = 'https://api.mercadopago.com';
export const MERCADOPAGO_OAUTH_TOKEN_URL = 'https://api.mercadopago.com/oauth/token';
export const DEFAULT_MERCADOPAGO_MCP_URL = 'https://mcp.mercadopago.com/mcp';

const ALLOWED_MP_MCP_HOSTS = new Set(['mcp.mercadopago.com']);

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (/^0\./.test(h)) return true;
  return false;
}

export function sanitizeMercadoPagoMcpUrl(raw?: string): string {
  const candidate = (raw || '').trim().replace(/\/+$/, '');
  if (!candidate) return DEFAULT_MERCADOPAGO_MCP_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || isBlockedPrivateHost(parsed.hostname)) {
      return DEFAULT_MERCADOPAGO_MCP_URL;
    }
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_MP_MCP_HOSTS.has(host) && !host.endsWith('.mercadopago.com')) {
      return DEFAULT_MERCADOPAGO_MCP_URL;
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return DEFAULT_MERCADOPAGO_MCP_URL;
  }
}

export function inferPixKeyType(key: string): PixKeyType {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return 'email';
  const digits = trimmed.replace(/\D/g, '');
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return 'aleatoria';
  }
  if (trimmed.startsWith('+') && digits.length >= 10 && digits.length <= 14) {
    return 'telefone';
  }
  if (digits.length === 14 && /^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/.test(trimmed)) {
    return 'cnpj';
  }
  if (digits.length === 11) {
    // Se formatado como CPF (000.000.000-00) ou 11 dígitos sem DDD+9 explícito
    if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(trimmed)) return 'cpf';
    if (/^\(?\d{2}\)?\s*9\d{4}-?\d{4}$/.test(trimmed)) return 'telefone';
    return 'cpf';
  }
  if (digits.length >= 10 && digits.length <= 13) return 'telefone';
  return 'aleatoria';
}

const PIX_TYPE_LABELS: Record<Exclude<PixKeyType, ''>, string> = {
  cpf: 'CPF',
  cnpj: 'CNPJ',
  email: 'E-mail',
  telefone: 'Telefone / Celular',
  aleatoria: 'Chave aleatória',
};

export function getPixSettings(): PaymentPixSettings {
  const db = loadDb();
  const s = db.system_settings;
  const pixKey = String(s.pix_key || '').trim();
  const rawType = (s.pix_key_type || '') as PixKeyType;
  const resolvedType: PixKeyType = pixKey ? rawType || inferPixKeyType(pixKey) : rawType;
  return {
    pix_key_type: resolvedType,
    pix_key: pixKey,
    pix_receiver_name: String(s.pix_receiver_name || s.agency_name || 'Agência Digital IA').trim(),
    pix_instructions: String(
      s.pix_instructions || 'Após o pagamento via Pix, envie o comprovante por aqui para liberarmos seu pedido.',
    ).trim(),
    configured: pixKey.length >= 4,
  };
}

export function updatePixSettings(
  input: {
    pix_key_type?: PixKeyType;
    pix_key: string;
    pix_receiver_name?: string;
    pix_instructions?: string;
  },
  actor: string,
): PaymentPixSettings {
  const db = loadDb();
  const cleanKey = input.pix_key.trim();
  const resolvedType: PixKeyType = cleanKey
    ? input.pix_key_type || inferPixKeyType(cleanKey)
    : input.pix_key_type || '';
  db.system_settings.pix_key_type = resolvedType;
  db.system_settings.pix_key = cleanKey;
  if (input.pix_receiver_name !== undefined) {
    db.system_settings.pix_receiver_name = input.pix_receiver_name.trim() || db.system_settings.agency_name;
  }
  if (input.pix_instructions !== undefined) {
    db.system_settings.pix_instructions = input.pix_instructions.trim();
  }
  persistDb();
  const updated = getPixSettings();
  logActivity(
    'payments',
    'pix',
    'config_pix',
    updated.configured
      ? `Chave Pix atualizada (${PIX_TYPE_LABELS[updated.pix_key_type as Exclude<PixKeyType, ''>] || 'Pix'})`
      : 'Chave Pix removida das configurações',
    actor,
  );
  return updated;
}

export function formatPixCustomerMessage(
  settings: PaymentPixSettings,
  options?: { amount?: number; orderNumber?: string; clientName?: string; checkoutUrl?: string },
): string {
  if (!settings.configured || !settings.pix_key) {
    return '';
  }
  const typeLabel =
    settings.pix_key_type && settings.pix_key_type in PIX_TYPE_LABELS
      ? PIX_TYPE_LABELS[settings.pix_key_type as Exclude<PixKeyType, ''>]
      : 'Chave Pix';
  const lines = [
    options?.clientName ? `Olá ${options.clientName}! Seguem os dados para pagamento via Pix:` : 'Seguem os dados para pagamento via Pix:',
    `• Tipo da chave: ${typeLabel}`,
    `• Chave Pix: ${settings.pix_key}`,
    `• Favorecido: ${settings.pix_receiver_name}`,
  ];
  if (typeof options?.amount === 'number' && Number.isFinite(options.amount) && options.amount > 0) {
    lines.push(
      `• Valor: ${options.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`,
    );
  }
  if (options?.orderNumber) {
    lines.push(`• Referência: Pedido ${options.orderNumber}`);
  }
  if (settings.pix_instructions) {
    lines.push('', settings.pix_instructions);
  }
  if (options?.checkoutUrl && /^https?:\/\//i.test(options.checkoutUrl) && !options.checkoutUrl.includes('.exemplo/')) {
    lines.push('', `Se preferir pagar com cartão, boleto ou Pix automático pelo Mercado Pago, acesse: ${options.checkoutUrl}`);
  }
  return lines.join('\n');
}

function resolveMercadoPagoCredentials() {
  const accessToken = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
  const clientId = (process.env.MERCADOPAGO_CLIENT_ID || '').trim();
  const clientSecret = (process.env.MERCADOPAGO_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.MERCADOPAGO_REFRESH_TOKEN || '').trim();
  const webhookSecret = (process.env.MERCADOPAGO_WEBHOOK_SECRET || '').trim();
  const sandboxRaw = (process.env.MERCADOPAGO_SANDBOX || '').trim().toLowerCase();
  const sandbox = sandboxRaw === 'true' || sandboxRaw === '1' || sandboxRaw === 'sim';
  const mcpUrl = sanitizeMercadoPagoMcpUrl(process.env.MERCADOPAGO_MCP_URL);
  return {
    accessToken,
    clientId,
    clientSecret,
    refreshToken,
    webhookSecret,
    sandbox,
    mcpUrl,
  };
}

export function getMercadoPagoPublicStatus(): MercadoPagoPublicStatus {
  const cfg = resolveMercadoPagoCredentials();
  const hasAccessToken = cfg.accessToken.length >= 10;
  const hasClientId = cfg.clientId.length >= 4;
  const hasClientSecret = cfg.clientSecret.length >= 8;
  const hasRefreshToken = cfg.refreshToken.length >= 8;
  return {
    api_configured: hasAccessToken,
    oauth_configured: hasClientId && hasClientSecret,
    has_access_token: hasAccessToken,
    masked_access_token: hasAccessToken ? maskConfigValue(cfg.accessToken, true) : '',
    has_client_id: hasClientId,
    masked_client_id: hasClientId ? maskConfigValue(cfg.clientId, false) : '',
    has_client_secret: hasClientSecret,
    has_refresh_token: hasRefreshToken,
    has_webhook_secret: cfg.webhookSecret.length >= 8,
    sandbox: cfg.sandbox,
    base_url: MERCADOPAGO_API_BASE_URL,
    oauth_token_url: MERCADOPAGO_OAUTH_TOKEN_URL,
    mcp_url: cfg.mcpUrl,
    mcp_server_config: {
      mcp: {
        servers: {
          'mercadopago-mcp-server': {
            type: 'http',
            url: cfg.mcpUrl,
          },
        },
      },
    },
  };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 20_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function exchangeOrRefreshMercadoPagoToken(params?: {
  grant_type?: 'refresh_token' | 'client_credentials' | 'authorization_code';
  code?: string;
  redirect_uri?: string;
  actor?: string;
}): Promise<{
  ok: boolean;
  grant_type: string;
  token_type: string;
  expires_in: number | null;
  scope: string | null;
  user_id: number | null;
  live_mode: boolean | null;
  masked_access_token: string;
}> {
  const cfg = resolveMercadoPagoCredentials();
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new Error('Configure MERCADOPAGO_CLIENT_ID e MERCADOPAGO_CLIENT_SECRET para usar /oauth/token.');
  }

  const requestedGrant =
    params?.grant_type ||
    (params?.code
      ? 'authorization_code'
      : cfg.refreshToken
        ? 'refresh_token'
        : 'client_credentials');

  const body: Record<string, string> = {
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: requestedGrant,
  };

  if (requestedGrant === 'refresh_token') {
    if (!cfg.refreshToken) {
      throw new Error('MERCADOPAGO_REFRESH_TOKEN não configurado para grant_type=refresh_token.');
    }
    body.refresh_token = cfg.refreshToken;
  } else if (requestedGrant === 'authorization_code') {
    if (!params?.code || !params?.redirect_uri) {
      throw new Error('Informe code e redirect_uri para trocar o código OAuth do Mercado Pago.');
    }
    body.code = params.code.trim();
    body.redirect_uri = params.redirect_uri.trim();
  }

  const resp = await fetchWithTimeout(
    MERCADOPAGO_OAUTH_TOKEN_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    },
    20_000,
  );

  const rawText = await resp.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    json = {};
  }

  if (!resp.ok) {
    const errMsg = String(json.message || json.error_description || json.error || rawText.slice(0, 180));
    throw new Error(`Mercado Pago /oauth/token falhou (HTTP ${resp.status}): ${errMsg}`);
  }

  const accessToken = String(json.access_token || '').trim();
  if (!accessToken) {
    throw new Error('Mercado Pago /oauth/token não retornou access_token.');
  }

  const toSave: Record<string, string> = {
    MERCADOPAGO_ACCESS_TOKEN: accessToken,
  };
  const newRefreshToken = String(json.refresh_token || '').trim();
  if (newRefreshToken) {
    toSave.MERCADOPAGO_REFRESH_TOKEN = newRefreshToken;
  }

  await saveRuntimeConfigValues(toSave, params?.actor || 'OAuth Mercado Pago');

  return {
    ok: true,
    grant_type: requestedGrant,
    token_type: String(json.token_type || 'Bearer'),
    expires_in: typeof json.expires_in === 'number' ? json.expires_in : null,
    scope: typeof json.scope === 'string' ? json.scope : null,
    user_id: typeof json.user_id === 'number' ? json.user_id : null,
    live_mode: typeof json.live_mode === 'boolean' ? json.live_mode : null,
    masked_access_token: maskConfigValue(accessToken, true),
  };
}

async function ensureMercadoPagoAccessToken(actor = 'Sistema'): Promise<string> {
  const cfg = resolveMercadoPagoCredentials();
  if (cfg.accessToken.length >= 10) {
    return cfg.accessToken;
  }
  if (cfg.clientId && cfg.clientSecret) {
    const refreshed = await exchangeOrRefreshMercadoPagoToken({ actor });
    if (refreshed.ok) {
      return (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
    }
  }
  throw new Error(
    'Mercado Pago Access Token não configurado. Informe MERCADOPAGO_ACCESS_TOKEN (ou Client ID + Client Secret) na aba Pagamentos.',
  );
}

function sanitizeSafeOrigin(raw?: string): string {
  const candidate = (raw || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (!candidate) return '';
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.origin;
  } catch {
    return '';
  }
}

export async function createMercadoPagoCheckout(params: {
  orderIdOrNumber?: string;
  proposalId?: string;
  leadId?: string;
  title?: string;
  description?: string;
  amount?: number;
  payerEmail?: string;
  appOrigin?: string;
  actor?: string;
}): Promise<{
  ok: true;
  order: Order;
  preference_id: string;
  checkout_url: string;
  init_point: string;
  sandbox_init_point: string;
  sandbox: boolean;
}> {
  const accessToken = await ensureMercadoPagoAccessToken(params.actor || 'Sistema');
  const cfg = resolveMercadoPagoCredentials();
  const db = loadDb();
  const now = new Date().toISOString();

  let order: Order | undefined;

  if (params.orderIdOrNumber) {
    const key = params.orderIdOrNumber.trim();
    order = db.orders.find((o) => o.id === key || o.order_number === key);
    if (!order) {
      throw new Error('Pedido não encontrado.');
    }
  } else if (params.proposalId) {
    const prop = db.proposals.find((p) => p.id === params.proposalId);
    if (!prop) throw new Error('Proposta não encontrada.');
    order = db.orders.find((o) => o.proposal_id === prop.id && o.status === 'aguardando_pagamento');
    if (!order) {
      const num = `PED-${new Date().getFullYear()}-${String(db.orders.length + 1).padStart(3, '0')}`;
      order = {
        id: `ord-${crypto.randomUUID().slice(0, 8)}`,
        order_number: num,
        proposal_id: prop.id,
        lead_id: prop.lead_id,
        lead_name: prop.lead_name,
        client_id: null,
        amount: prop.total_initial,
        status: 'aguardando_pagamento',
        checkout_url: '',
        provider: 'mercadopago',
        external_preference_id: null,
        contract_accepted_at: null,
        created_at: now,
        updated_at: now,
      };
      db.orders.unshift(order);
      prop.status = 'aceita';
    }
  } else if (typeof params.amount === 'number' && Number.isFinite(params.amount) && params.amount > 0) {
    const lead = params.leadId
      ? db.leads.find((l) => l.id === params.leadId && !l.deleted_at)
      : undefined;
    const num = `PED-${new Date().getFullYear()}-${String(db.orders.length + 1).padStart(3, '0')}`;
    order = {
      id: `ord-${crypto.randomUUID().slice(0, 8)}`,
      order_number: num,
      proposal_id: null,
      lead_id: lead?.id || null,
      lead_name: lead?.company_name || params.title?.trim() || 'Cliente Avulso',
      client_id: null,
      amount: Number(params.amount.toFixed(2)),
      status: 'aguardando_pagamento',
      checkout_url: '',
      provider: 'mercadopago',
      external_preference_id: null,
      contract_accepted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.orders.unshift(order);
  } else {
    throw new Error('Informe order_id/order_number, proposal_id ou um valor (amount) válido para gerar o checkout.');
  }

  if (order.status === 'pago') {
    throw new Error(`O pedido ${order.order_number} já está marcado como pago.`);
  }

  const lead = order.lead_id
    ? db.leads.find((l) => l.id === order!.lead_id && !l.deleted_at)
    : undefined;
  const payerEmail = (params.payerEmail || lead?.email || '').trim();
  const safeOrigin = sanitizeSafeOrigin(params.appOrigin);
  const agencyName = (db.system_settings.agency_name || 'Agencia Digital IA').trim();
  const statementDescriptor = agencyName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .slice(0, 22)
    .trim();

  const itemTitle = (
    params.title?.trim() ||
    `Site Profissional & Serviços — ${order.lead_name}`
  ).slice(0, 250);

  const preferencePayload: Record<string, unknown> = {
    items: [
      {
        id: order.order_number,
        title: itemTitle,
        description: (
          params.description?.trim() ||
          `Pedido ${order.order_number} — ${agencyName}`
        ).slice(0, 250),
        quantity: 1,
        currency_id: 'BRL',
        unit_price: Number(order.amount.toFixed(2)),
      },
    ],
    external_reference: order.order_number,
    metadata: {
      order_id: order.id,
      order_number: order.order_number,
      lead_id: order.lead_id || '',
    },
    ...(statementDescriptor ? { statement_descriptor: statementDescriptor } : {}),
  };

  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) {
    preferencePayload.payer = { email: payerEmail };
  }

  if (safeOrigin) {
    const orderParam = encodeURIComponent(order.order_number);
    preferencePayload.back_urls = {
      success: `${safeOrigin}/?mp_status=success&order=${orderParam}`,
      pending: `${safeOrigin}/?mp_status=pending&order=${orderParam}`,
      failure: `${safeOrigin}/?mp_status=failure&order=${orderParam}`,
    };
    if (safeOrigin.startsWith('https://')) {
      preferencePayload.auto_return = 'approved';
      if (!isBlockedPrivateHost(new URL(safeOrigin).hostname)) {
        preferencePayload.notification_url = `${safeOrigin}/api/webhooks/mercadopago`;
      }
    }
  }

  const resp = await fetchWithTimeout(
    `${MERCADOPAGO_API_BASE_URL}/checkout/preferences`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(preferencePayload),
    },
    20_000,
  );

  const rawText = await resp.text();
  let pref: Record<string, unknown> = {};
  try {
    pref = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    pref = {};
  }

  if (!resp.ok) {
    const detail = String(pref.message || pref.error || rawText.slice(0, 200));
    throw new Error(`Erro ao criar checkout no Mercado Pago (HTTP ${resp.status}): ${detail}`);
  }

  const preferenceId = String(pref.id || '').trim();
  const initPoint = String(pref.init_point || '').trim();
  const sandboxInitPoint = String(pref.sandbox_init_point || '').trim();
  const checkoutUrl = cfg.sandbox
    ? sandboxInitPoint || initPoint
    : initPoint || sandboxInitPoint;

  if (!checkoutUrl) {
    throw new Error('O Mercado Pago não retornou URL de checkout (init_point).');
  }

  order.checkout_url = checkoutUrl;
  order.provider = 'mercadopago';
  order.external_preference_id = preferenceId || null;
  order.updated_at = new Date().toISOString();
  persistDb();

  logActivity(
    'orders',
    order.id,
    'checkout_mercadopago',
    `Checkout externo Mercado Pago gerado para ${order.order_number} (${cfg.sandbox ? 'sandbox' : 'produção'})`,
    params.actor || 'Sistema',
  );

  return {
    ok: true,
    order,
    preference_id: preferenceId,
    checkout_url: checkoutUrl,
    init_point: initPoint,
    sandbox_init_point: sandboxInitPoint,
    sandbox: cfg.sandbox,
  };
}

function mapMercadoPagoMethod(paymentTypeId?: string, paymentMethodId?: string): Payment['method'] {
  const combined = `${paymentTypeId || ''} ${paymentMethodId || ''}`.toLowerCase();
  if (combined.includes('pix') || combined.includes('bank_transfer')) return 'pix';
  if (combined.includes('ticket') || combined.includes('bolbradesco') || combined.includes('pec')) return 'boleto';
  return 'cartao';
}

export function applyConfirmedOrderPayment(params: {
  order: Order;
  provider: string;
  externalPaymentId: string;
  idempotencyKey: string;
  method: Payment['method'];
  amount: number;
  status: Payment['status'];
  actor: string;
}): { payment: Payment; duplicate: boolean } {
  const db = loadDb();
  const existing = db.payments.find((p) => p.idempotency_key === params.idempotencyKey);
  if (existing) {
    return { payment: existing, duplicate: true };
  }

  const now = new Date().toISOString();
  const confirmed = params.status === 'confirmado';
  const payment: Payment = {
    id: `pay-${crypto.randomUUID().slice(0, 8)}`,
    order_id: params.order.id,
    order_number: params.order.order_number,
    provider: params.provider,
    external_payment_id: params.externalPaymentId,
    idempotency_key: params.idempotencyKey,
    method: params.method,
    amount: params.amount,
    status: params.status,
    receipt_code: `COMP-${new Date().getFullYear()}-${String(db.payments.length + 1).padStart(4, '0')}`,
    confirmed_at: confirmed ? now : null,
    created_at: now,
  };
  db.payments.unshift(payment);

  if (confirmed) {
    params.order.status = 'pago';
    params.order.updated_at = now;
    const lead = params.order.lead_id
      ? db.leads.find((l) => l.id === params.order.lead_id)
      : undefined;
    if (lead) {
      lead.status = 'venda_concluida';
      lead.updated_at = now;
      if (!db.clients.some((c) => c.lead_id === lead.id)) {
        const client = {
          id: `cli-${crypto.randomUUID().slice(0, 8)}`,
          lead_id: lead.id,
          name: lead.company_name,
          contact_name: lead.contact_name,
          email: lead.email,
          whatsapp: lead.whatsapp,
          niche: lead.niche,
          city: lead.city,
          state: lead.state,
          monthly_fee: 39.9,
          status: 'implantacao' as const,
          created_at: now,
        };
        db.clients.unshift(client);
        params.order.client_id = client.id;
      }
    }
    logActivity(
      'payments',
      payment.id,
      'confirmado',
      `Pagamento confirmado (${params.provider}) para ${params.order.order_number}`,
      params.actor,
    );
  }
  persistDb();
  return { payment, duplicate: false };
}

export async function verifyMercadoPagoPayment(params: {
  paymentId?: string;
  orderIdOrNumber?: string;
  actor?: string;
}): Promise<{
  ok: boolean;
  found: boolean;
  mp_status: string | null;
  mp_payment_id: string | null;
  confirmed: boolean;
  duplicate: boolean;
  order: Order | null;
  payment: Payment | null;
}> {
  const accessToken = await ensureMercadoPagoAccessToken(params.actor || 'Mercado Pago');
  const db = loadDb();

  let mpPayment: Record<string, unknown> | null = null;
  let order: Order | undefined = params.orderIdOrNumber
    ? db.orders.find(
        (o) =>
          o.id === params.orderIdOrNumber?.trim() ||
          o.order_number === params.orderIdOrNumber?.trim(),
      )
    : undefined;

  if (params.paymentId) {
    const cleanId = encodeURIComponent(params.paymentId.trim());
    const resp = await fetchWithTimeout(
      `${MERCADOPAGO_API_BASE_URL}/v1/payments/${cleanId}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
      15_000,
    );
    if (resp.ok) {
      mpPayment = (await resp.json()) as Record<string, unknown>;
    }
  } else if (order) {
    const ref = encodeURIComponent(order.order_number);
    const resp = await fetchWithTimeout(
      `${MERCADOPAGO_API_BASE_URL}/v1/payments/search?external_reference=${ref}&sort=date_created&criteria=desc`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
      15_000,
    );
    if (resp.ok) {
      const json = (await resp.json()) as { results?: Array<Record<string, unknown>> };
      if (Array.isArray(json.results) && json.results.length > 0) {
        mpPayment =
          json.results.find((r) => String(r.status || '') === 'approved') || json.results[0];
      }
    }
  } else {
    throw new Error('Informe payment_id ou order_number/order_id para consultar no Mercado Pago.');
  }

  if (!mpPayment) {
    return {
      ok: true,
      found: false,
      mp_status: null,
      mp_payment_id: null,
      confirmed: false,
      duplicate: false,
      order: order || null,
      payment: null,
    };
  }

  const mpId = String(mpPayment.id || '');
  const mpStatus = String(mpPayment.status || '').toLowerCase();
  const extRef = String(mpPayment.external_reference || '').trim();
  const meta =
    mpPayment.metadata && typeof mpPayment.metadata === 'object'
      ? (mpPayment.metadata as Record<string, unknown>)
      : {};
  const metaOrderNumber = String(meta.order_number || '').trim();
  const metaOrderId = String(meta.order_id || '').trim();

  if (!order) {
    order = db.orders.find(
      (o) =>
        (extRef && o.order_number === extRef) ||
        (metaOrderNumber && o.order_number === metaOrderNumber) ||
        (metaOrderId && o.id === metaOrderId),
    );
  }

  if (!order || !mpId) {
    return {
      ok: true,
      found: true,
      mp_status: mpStatus || null,
      mp_payment_id: mpId || null,
      confirmed: false,
      duplicate: false,
      order: order || null,
      payment: null,
    };
  }

  if (mpStatus === 'approved') {
    const method = mapMercadoPagoMethod(
      typeof mpPayment.payment_type_id === 'string' ? mpPayment.payment_type_id : undefined,
      typeof mpPayment.payment_method_id === 'string' ? mpPayment.payment_method_id : undefined,
    );
    const amount = Number(mpPayment.transaction_amount || order.amount);
    const applied = applyConfirmedOrderPayment({
      order,
      provider: 'mercadopago',
      externalPaymentId: mpId,
      idempotencyKey: `mp_${mpId}`,
      method,
      amount: Number.isFinite(amount) && amount > 0 ? amount : order.amount,
      status: 'confirmado',
      actor: params.actor || 'Mercado Pago',
    });
    return {
      ok: true,
      found: true,
      mp_status: mpStatus,
      mp_payment_id: mpId,
      confirmed: true,
      duplicate: applied.duplicate,
      order,
      payment: applied.payment,
    };
  }

  return {
    ok: true,
    found: true,
    mp_status: mpStatus || null,
    mp_payment_id: mpId,
    confirmed: false,
    duplicate: false,
    order,
    payment: null,
  };
}

export function verifyMercadoPagoWebhookSignature(req: Request): boolean {
  const secret = (process.env.MERCADOPAGO_WEBHOOK_SECRET || '').trim();
  if (!secret) return true;
  const xSignature = String(req.headers['x-signature'] || '').trim();
  const xRequestId = String(req.headers['x-request-id'] || '').trim();
  if (!xSignature) return false;

  const parts = Object.fromEntries(
    xSignature.split(',').map((kv) => {
      const idx = kv.indexOf('=');
      return idx > 0
        ? [kv.slice(0, idx).trim().toLowerCase(), kv.slice(idx + 1).trim()]
        : [kv.trim().toLowerCase(), ''];
    }),
  );
  const ts = parts.ts || '';
  const v1 = parts.v1 || '';
  if (!ts || !v1) return false;

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const dataObj =
    body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : {};
  const dataId = String(req.query?.['data.id'] || dataObj.id || req.query?.id || body.id || '').trim();

  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  const sigBuf = Buffer.from(v1, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

// ============================================================================
// MERCADO PAGO MCP SERVER CLIENT (https://mcp.mercadopago.com/mcp)
// ============================================================================
function parseStreamableMcpBody(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  const lines = trimmed.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (payload && payload !== '[DONE]') {
        try {
          return JSON.parse(payload) as Record<string, unknown>;
        } catch {
          continue;
        }
      }
    }
  }
  return null;
}

async function callMercadoPagoMcpRpc(
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const accessToken = await ensureMercadoPagoAccessToken('Mercado Pago MCP');
  const cfg = resolveMercadoPagoCredentials();
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    Authorization: `Bearer ${accessToken}`,
  };

  // Inicialização opcional conforme protocolo MCP Streamable HTTP
  let sessionId = '';
  try {
    const initResp = await fetchWithTimeout(
      cfg.mcpUrl,
      {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'agencia-digital-ia', version: '1.0.0' },
          },
        }),
      },
      12_000,
    );
    const sid = initResp.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    if (initResp.ok && sessionId) {
      await fetchWithTimeout(
        cfg.mcpUrl,
        {
          method: 'POST',
          headers: { ...baseHeaders, 'Mcp-Session-Id': sessionId },
          body: JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/initialized',
          }),
        },
        8_000,
      ).catch(() => {});
    }
  } catch {
    // Segue para chamada direta caso o endpoint responda diretamente sem initialize
  }

  const reqHeaders: Record<string, string> = { ...baseHeaders };
  if (sessionId) reqHeaders['Mcp-Session-Id'] = sessionId;

  const resp = await fetchWithTimeout(
    cfg.mcpUrl,
    {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params,
      }),
    },
    20_000,
  );

  const rawText = await resp.text();
  const rpc = parseStreamableMcpBody(rawText);

  if (!resp.ok) {
    throw new Error(
      `Mercado Pago MCP retornou HTTP ${resp.status}: ${rawText.slice(0, 220) || resp.statusText}`,
    );
  }
  if (!rpc) {
    throw new Error('Resposta inválida do servidor MCP do Mercado Pago.');
  }
  if (rpc.error && typeof rpc.error === 'object') {
    const errMsg = String((rpc.error as { message?: string }).message || 'Erro JSON-RPC');
    throw new Error(`Mercado Pago MCP: ${errMsg}`);
  }
  return rpc;
}

export async function listMercadoPagoMcpTools(): Promise<{
  ok: true;
  mcp_url: string;
  tools: Array<{ name: string; description: string; inputSchema?: Record<string, unknown> }>;
}> {
  const cfg = resolveMercadoPagoCredentials();
  const rpc = await callMercadoPagoMcpRpc('tools/list', {});
  const result = (rpc.result && typeof rpc.result === 'object'
    ? rpc.result
    : {}) as { tools?: Array<{ name?: string; description?: string; inputSchema?: Record<string, unknown> }> };
  const tools = Array.isArray(result.tools)
    ? result.tools.map((t) => ({
        name: String(t.name || ''),
        description: String(t.description || ''),
        ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}),
      }))
    : [];
  return {
    ok: true,
    mcp_url: cfg.mcpUrl,
    tools,
  };
}

export async function callMercadoPagoMcpTool(
  toolName: string,
  args: Record<string, unknown>,
): Promise<{
  ok: true;
  mcp_url: string;
  tool_name: string;
  result: unknown;
}> {
  const cfg = resolveMercadoPagoCredentials();
  const cleanName = toolName.trim();
  if (!cleanName) {
    throw new Error('Informe o nome da ferramenta do Mercado Pago MCP.');
  }
  const rpc = await callMercadoPagoMcpRpc('tools/call', {
    name: cleanName,
    arguments: args || {},
  });
  return {
    ok: true,
    mcp_url: cfg.mcpUrl,
    tool_name: cleanName,
    result: rpc.result ?? null,
  };
}
