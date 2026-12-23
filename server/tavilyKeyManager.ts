import crypto from 'node:crypto';
import type {
  PublicTavilyApiKey,
  TavilyApiErrorLog,
  TavilyApiKeyRecord,
  TavilyErrorType,
  TavilyKeyStatus,
  TavilyRotationLog,
  TavilyUsageLog,
} from '../src/types/domain.ts';
import { DEFAULT_COMPANY_ID, loadDb, logActivity, persistDb } from './store.ts';

const ENV_KEY_ID = 'env-tavily-default';

// Derivação de chave simétrica AES-256-GCM exclusivamente em memória do servidor
const EPHEMERAL_FALLBACK = crypto.randomBytes(32);

function getEncryptionKey(): Buffer {
  const configured = process.env.TAVILY_KEY_ENCRYPTION_SECRET || process.env.SESSION_SECRET;
  if (configured && configured.length >= 8) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return EPHEMERAL_FALLBACK;
}

export function isPersistentEncryptionConfigured(): boolean {
  return Boolean(
    (process.env.TAVILY_KEY_ENCRYPTION_SECRET && process.env.TAVILY_KEY_ENCRYPTION_SECRET.length >= 8) ||
      (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 8),
  );
}

export function encryptApiKey(plain: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptApiKey(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Formato de chave criptografada inválido.');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return dec.toString('utf8');
}

export function maskApiKey(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '****';
  const suffix = trimmed.length >= 4 ? trimmed.slice(-4) : trimmed;
  const prefix = trimmed.startsWith('tvly-') ? 'tvly-' : trimmed.slice(0, Math.min(4, trimmed.length));
  return `${prefix}************${suffix}`;
}

function toPublicKey(rec: TavilyApiKeyRecord): PublicTavilyApiKey {
  const { encrypted_api_key: _secret, ...rest } = rec;
  void _secret;
  return rest;
}

// Mutex leve em memória para serializar seleção/rotação entre workers concorrentes
let lockChain: Promise<void> = Promise.resolve();
async function withKeyLock<T>(fn: () => Promise<T> | T): Promise<T> {
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const prev = lockChain;
  lockChain = prev.then(() => next);
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

// Estado em memória para cooldown da chave de ambiente (quando não há registro editável em DB)
let envKeyCooldownUntil: string | null = null;
let envKeyLastError: string | null = null;
let envKeyStatus: TavilyKeyStatus = 'disponivel';
let envKeyLastUsedAt: string | null = null;
let envKeyConfirmedUsed = 0;
let envKeyEstimatedUsed = 0;

export class TavilyNoKeysAvailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TavilyNoKeysAvailableError';
  }
}

export class TavilyValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'TavilyValidationError';
    this.status = status;
  }
}

function ensureArrays() {
  const db = loadDb();
  if (!db.tavily_api_keys) db.tavily_api_keys = [];
  if (!db.tavily_usage_logs) db.tavily_usage_logs = [];
  if (!db.tavily_rotation_logs) db.tavily_rotation_logs = [];
  if (!db.tavily_api_errors) db.tavily_api_errors = [];
  return db;
}

function recoverExpiredCooldowns(companyId: string): void {
  const db = ensureArrays();
  const now = Date.now();
  let changed = false;

  for (const k of db.tavily_api_keys!) {
    if (k.company_id !== companyId) continue;
    if (!k.is_active) {
      if (k.status !== 'desativada') {
        k.status = 'desativada';
        changed = true;
      }
      continue;
    }
    if (
      k.unavailable_until &&
      new Date(k.unavailable_until).getTime() <= now &&
      (k.status === 'limite_esgotado' || k.status === 'rate_limit' || k.status === 'indisponivel_temporario')
    ) {
      k.unavailable_until = null;
      k.status = 'disponivel';
      k.updated_at = new Date().toISOString();
      changed = true;
    }
  }

  if (envKeyCooldownUntil && new Date(envKeyCooldownUntil).getTime() <= now) {
    envKeyCooldownUntil = null;
    if (envKeyStatus === 'limite_esgotado' || envKeyStatus === 'rate_limit' || envKeyStatus === 'indisponivel_temporario') {
      envKeyStatus = 'disponivel';
    }
  }

  if (changed) persistDb();
}

function isKeyEligible(rec: TavilyApiKeyRecord, nowMs: number): boolean {
  if (!rec.is_active) return false;
  if (
    rec.status === 'chave_invalida' ||
    rec.status === 'acesso_proibido' ||
    rec.status === 'desativada'
  ) {
    return false;
  }
  if (rec.unavailable_until && new Date(rec.unavailable_until).getTime() > nowMs) {
    return false;
  }
  if (
    rec.monthly_limit !== null &&
    rec.monthly_limit > 0 &&
    rec.confirmed_credits_consumed + rec.estimated_consumed >= rec.monthly_limit
  ) {
    return false;
  }
  return true;
}

function getEnvVirtualRecord(companyId: string): TavilyApiKeyRecord | null {
  const raw = process.env.TAVILY_API_KEY;
  if (!raw || !raw.trim()) return null;
  const nowIso = new Date().toISOString();
  return {
    id: ENV_KEY_ID,
    company_id: companyId,
    name: 'TAVILY_API_KEY (Ambiente do Servidor)',
    encrypted_api_key: '',
    masked_key: maskApiKey(raw),
    account_reference: 'Settings > Secrets / Secret Manager',
    priority: 999,
    is_active: true,
    status: envKeyStatus,
    monthly_limit: null,
    confirmed_credits_consumed: envKeyConfirmedUsed,
    estimated_consumed: envKeyEstimatedUsed,
    known_credits_available: null,
    notes: 'Chave gerenciada via variável de ambiente do servidor.',
    last_used_at: envKeyLastUsedAt,
    last_error: envKeyLastError,
    unavailable_until: envKeyCooldownUntil,
    created_at: nowIso,
    updated_at: nowIso,
    source: 'env',
  };
}

function parseRetryAfterMs(headerVal: string | null, fallbackMs: number): number {
  if (!headerVal) return fallbackMs;
  const asSeconds = Number(headerVal);
  if (Number.isFinite(asSeconds) && asSeconds > 0) {
    return Math.min(24 * 60 * 60_000, Math.max(1000, asSeconds * 1000));
  }
  const asDate = Date.parse(headerVal);
  if (Number.isFinite(asDate) && asDate > Date.now()) {
    return Math.min(24 * 60 * 60_000, asDate - Date.now());
  }
  return fallbackMs;
}

function recordError(
  companyId: string,
  keyId: string | null,
  keyName: string,
  httpStatus: number | null,
  errorType: TavilyErrorType,
  errorMessage: string,
): void {
  const db = ensureArrays();
  const entry: TavilyApiErrorLog = {
    id: `tverr-${crypto.randomUUID().slice(0, 8)}`,
    company_id: companyId,
    api_key_id: keyId,
    api_key_name: keyName,
    http_status: httpStatus,
    error_message: errorMessage.slice(0, 260),
    error_type: errorType,
    created_at: new Date().toISOString(),
  };
  db.tavily_api_errors!.unshift(entry);
  if (db.tavily_api_errors!.length > 200) {
    db.tavily_api_errors = db.tavily_api_errors!.slice(0, 200);
  }
  persistDb();
}

function recordRotation(
  companyId: string,
  prevKey: { id: string | null; name: string },
  nextKey: { id: string | null; name: string },
  reason: string,
): void {
  const db = ensureArrays();
  const entry: TavilyRotationLog = {
    id: `tvrot-${crypto.randomUUID().slice(0, 8)}`,
    company_id: companyId,
    previous_key_id: prevKey.id,
    previous_key_name: prevKey.name,
    next_key_id: nextKey.id,
    next_key_name: nextKey.name,
    reason: reason.slice(0, 240),
    created_at: new Date().toISOString(),
  };
  db.tavily_rotation_logs!.unshift(entry);
  if (db.tavily_rotation_logs!.length > 200) {
    db.tavily_rotation_logs = db.tavily_rotation_logs!.slice(0, 200);
  }
  persistDb();
}

function recordUsage(
  companyId: string,
  keyId: string | null,
  keyName: string,
  requestId: string,
  operation: string,
  creditsUsed: number | null,
  consumptionType: TavilyUsageLog['consumption_type'],
  status: TavilyUsageLog['status'],
): void {
  const db = ensureArrays();
  // Idempotência: evita contabilizar duas vezes o mesmo request_id + operação + chave
  const dup = db.tavily_usage_logs!.some(
    (u) => u.request_id === requestId && u.operation === operation && u.api_key_id === keyId && u.status === status,
  );
  if (dup) return;

  db.tavily_usage_logs!.unshift({
    id: `tvuse-${crypto.randomUUID().slice(0, 8)}`,
    company_id: companyId,
    api_key_id: keyId,
    api_key_name: keyName,
    request_id: requestId,
    operation,
    credits_used: creditsUsed,
    consumption_type: consumptionType,
    status,
    created_at: new Date().toISOString(),
  });
  if (db.tavily_usage_logs!.length > 300) {
    db.tavily_usage_logs = db.tavily_usage_logs!.slice(0, 300);
  }
  persistDb();
}

export interface SelectedTavilyKey {
  id: string;
  name: string;
  apiKey: string;
  source: 'database' | 'env';
  record: TavilyApiKeyRecord;
}

export function getAvailableTavilyKey(
  companyId: string = DEFAULT_COMPANY_ID,
  excludeIds: Set<string> = new Set(),
): SelectedTavilyKey | null {
  recoverExpiredCooldowns(companyId);
  const db = ensureArrays();
  const nowMs = Date.now();

  const dbKeys = db.tavily_api_keys!
    .filter((k) => k.company_id === companyId && !excludeIds.has(k.id))
    .sort((a, b) => a.priority - b.priority || a.created_at.localeCompare(b.created_at));

  for (const k of dbKeys) {
    if (!isKeyEligible(k, nowMs)) continue;
    try {
      const apiKey = decryptApiKey(k.encrypted_api_key);
      if (!apiKey) continue;
      return { id: k.id, name: k.name, apiKey, source: 'database', record: k };
    } catch {
      k.status = 'chave_invalida';
      k.last_error = 'Falha ao descriptografar chave (verifique TAVILY_KEY_ENCRYPTION_SECRET). Recadastre a chave.';
      persistDb();
    }
  }

  const envRec = getEnvVirtualRecord(companyId);
  if (envRec && !excludeIds.has(ENV_KEY_ID) && isKeyEligible(envRec, nowMs)) {
    return {
      id: ENV_KEY_ID,
      name: envRec.name,
      apiKey: process.env.TAVILY_API_KEY!.trim(),
      source: 'env',
      record: envRec,
    };
  }

  return null;
}

function updateKeyState(
  companyId: string,
  keyId: string,
  source: 'database' | 'env',
  patch: Partial<{
    status: TavilyKeyStatus;
    last_error: string | null;
    unavailable_until: string | null;
    last_used_at: string;
    addConfirmedCredits: number;
    addEstimatedCredits: number;
  }>,
): void {
  if (source === 'env') {
    if (patch.status !== undefined) envKeyStatus = patch.status;
    if (patch.last_error !== undefined) envKeyLastError = patch.last_error;
    if (patch.unavailable_until !== undefined) envKeyCooldownUntil = patch.unavailable_until;
    if (patch.last_used_at !== undefined) envKeyLastUsedAt = patch.last_used_at;
    if (patch.addConfirmedCredits) envKeyConfirmedUsed += patch.addConfirmedCredits;
    if (patch.addEstimatedCredits) envKeyEstimatedUsed += patch.addEstimatedCredits;
    return;
  }

  const db = ensureArrays();
  const rec = db.tavily_api_keys!.find((k) => k.id === keyId && k.company_id === companyId);
  if (!rec) return;
  if (patch.status !== undefined) rec.status = patch.status;
  if (patch.last_error !== undefined) rec.last_error = patch.last_error;
  if (patch.unavailable_until !== undefined) rec.unavailable_until = patch.unavailable_until;
  if (patch.last_used_at !== undefined) rec.last_used_at = patch.last_used_at;
  if (patch.addConfirmedCredits) {
    rec.confirmed_credits_consumed += patch.addConfirmedCredits;
    if (rec.known_credits_available !== null) {
      rec.known_credits_available = Math.max(0, rec.known_credits_available - patch.addConfirmedCredits);
    }
  }
  if (patch.addEstimatedCredits) {
    rec.estimated_consumed += patch.addEstimatedCredits;
  }
  rec.updated_at = new Date().toISOString();
  persistDb();
}

export interface TavilyRotateRequestOptions {
  companyId?: string;
  requestId?: string;
  operation?: string;
  body: Record<string, unknown>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface TavilyRotateResult<T = Record<string, unknown>> {
  data: T;
  keyId: string;
  keyName: string;
  creditsReported: number | null;
  consumptionType: 'confirmado_api' | 'estimado_sistema';
  rotationsPerformed: number;
}

export const TavilyKeyManager = {
  getAvailableTavilyKey,

  hasAnyConfiguredKey(companyId: string = DEFAULT_COMPANY_ID): boolean {
    const db = ensureArrays();
    const hasDb = db.tavily_api_keys!.some((k) => k.company_id === companyId && k.is_active);
    return hasDb || Boolean(process.env.TAVILY_API_KEY?.trim());
  },

  listKeys(companyId: string = DEFAULT_COMPANY_ID): PublicTavilyApiKey[] {
    recoverExpiredCooldowns(companyId);
    const db = ensureArrays();
    const dbList = db.tavily_api_keys!
      .filter((k) => k.company_id === companyId)
      .sort((a, b) => a.priority - b.priority || a.created_at.localeCompare(b.created_at))
      .map(toPublicKey);
    const envRec = getEnvVirtualRecord(companyId);
    return envRec ? [...dbList, toPublicKey(envRec)] : dbList;
  },

  getDashboard(companyId: string = DEFAULT_COMPANY_ID) {
    const db = ensureArrays();
    const keys = TavilyKeyManager.listKeys(companyId);
    const activeKeys = keys.filter((k) => k.is_active);
    const unavailableKeys = activeKeys.filter(
      (k) =>
        k.status !== 'disponivel' &&
        k.status !== 'em_uso',
    );
    const currentSelected = getAvailableTavilyKey(companyId);
    const usageLogs = db.tavily_usage_logs!.filter((u) => u.company_id === companyId);
    const rotationLogs = db.tavily_rotation_logs!.filter((r) => r.company_id === companyId);
    const errorLogs = db.tavily_api_errors!.filter((e) => e.company_id === companyId);

    const confirmedTotal = keys.reduce((s, k) => s + k.confirmed_credits_consumed, 0);
    const estimatedTotal = keys.reduce((s, k) => s + k.estimated_consumed, 0);
    const knownAvailValues = keys.filter((k) => k.known_credits_available !== null);
    const knownAvailableTotal =
      knownAvailValues.length > 0
        ? knownAvailValues.reduce((s, k) => s + (k.known_credits_available || 0), 0)
        : null;

    return {
      keys,
      encryption_persistent: isPersistentEncryptionConfigured(),
      summary: {
        total_keys: keys.length,
        active_keys: activeKeys.length,
        unavailable_keys: unavailableKeys.length,
        available_now: activeKeys.length - unavailableKeys.length,
        total_requests: usageLogs.filter((u) => u.status === 'sucesso').length,
        confirmed_credits_consumed: confirmedTotal,
        estimated_credits_consumed: estimatedTotal,
        known_credits_available: knownAvailableTotal,
        total_errors: errorLogs.length,
        current_key_id: currentSelected?.id || null,
        current_key_name: currentSelected?.name || null,
        all_unavailable: activeKeys.length > 0 && unavailableKeys.length >= activeKeys.length,
      },
      usage_logs: usageLogs.slice(0, 60),
      rotation_logs: rotationLogs.slice(0, 40),
      error_logs: errorLogs.slice(0, 40),
    };
  },

  addKey(
    companyId: string,
    input: {
      name: string;
      api_key: string;
      account_reference?: string;
      priority?: number;
      monthly_limit?: number | null;
      known_credits_available?: number | null;
      notes?: string;
    },
    actor: string,
  ): PublicTavilyApiKey {
    const db = ensureArrays();
    const rawKey = input.api_key.trim();
    if (rawKey.length < 10) {
      throw new Error('A API Key da Tavily informada parece curta ou inválida.');
    }
    const now = new Date().toISOString();
    const nextPriority = input.priority ?? (db.tavily_api_keys!.filter((k) => k.company_id === companyId).length + 1);
    const rec: TavilyApiKeyRecord = {
      id: `tvkey-${crypto.randomUUID().slice(0, 8)}`,
      company_id: companyId,
      name: input.name.trim(),
      encrypted_api_key: encryptApiKey(rawKey),
      masked_key: maskApiKey(rawKey),
      account_reference: (input.account_reference || '').trim(),
      priority: Math.max(1, Math.round(nextPriority)),
      is_active: true,
      status: 'disponivel',
      monthly_limit: typeof input.monthly_limit === 'number' && input.monthly_limit > 0 ? input.monthly_limit : null,
      confirmed_credits_consumed: 0,
      estimated_consumed: 0,
      known_credits_available:
        typeof input.known_credits_available === 'number' && input.known_credits_available >= 0
          ? input.known_credits_available
          : null,
      notes: (input.notes || '').trim(),
      last_used_at: null,
      last_error: null,
      unavailable_until: null,
      created_at: now,
      updated_at: now,
      source: 'database',
    };
    db.tavily_api_keys!.push(rec);
    persistDb();
    logActivity('tavily_keys', rec.id, 'criacao', `API Key Tavily cadastrada: ${rec.name} (${rec.masked_key})`, actor);
    return toPublicKey(rec);
  },

  updateKey(
    companyId: string,
    id: string,
    patch: {
      name?: string;
      api_key?: string;
      account_reference?: string;
      priority?: number;
      is_active?: boolean;
      monthly_limit?: number | null;
      known_credits_available?: number | null;
      notes?: string;
      reset_status?: boolean;
    },
    actor: string,
  ): PublicTavilyApiKey | null {
    const db = ensureArrays();
    const rec = db.tavily_api_keys!.find((k) => k.id === id && k.company_id === companyId);
    if (!rec) return null;

    if (patch.name !== undefined) rec.name = patch.name.trim();
    if (patch.api_key && patch.api_key.trim().length >= 10) {
      rec.encrypted_api_key = encryptApiKey(patch.api_key.trim());
      rec.masked_key = maskApiKey(patch.api_key.trim());
      rec.status = rec.is_active ? 'disponivel' : 'desativada';
      rec.last_error = null;
      rec.unavailable_until = null;
    }
    if (patch.account_reference !== undefined) rec.account_reference = patch.account_reference.trim();
    if (patch.priority !== undefined) rec.priority = Math.max(1, Math.round(patch.priority));
    if (patch.monthly_limit !== undefined) rec.monthly_limit = patch.monthly_limit;
    if (patch.known_credits_available !== undefined) rec.known_credits_available = patch.known_credits_available;
    if (patch.notes !== undefined) rec.notes = patch.notes.trim();
    if (patch.is_active !== undefined) {
      rec.is_active = patch.is_active;
      if (!patch.is_active) {
        rec.status = 'desativada';
      } else if (rec.status === 'desativada') {
        rec.status = 'disponivel';
        rec.unavailable_until = null;
      }
    }
    if (patch.reset_status && rec.is_active) {
      rec.status = 'disponivel';
      rec.unavailable_until = null;
      rec.last_error = null;
    }
    rec.updated_at = new Date().toISOString();
    persistDb();
    logActivity('tavily_keys', rec.id, 'atualizacao', `Configuração atualizada para chave Tavily: ${rec.name}`, actor);
    return toPublicKey(rec);
  },

  removeKey(companyId: string, id: string, actor: string): boolean {
    const db = ensureArrays();
    const idx = db.tavily_api_keys!.findIndex((k) => k.id === id && k.company_id === companyId);
    if (idx === -1) return false;
    const [removed] = db.tavily_api_keys!.splice(idx, 1);
    persistDb();
    logActivity('tavily_keys', id, 'remocao', `API Key Tavily removida: ${removed.name}`, actor);
    return true;
  },

  async executeSearch<T = Record<string, unknown>>(
    opts: TavilyRotateRequestOptions,
  ): Promise<TavilyRotateResult<T>> {
    const companyId = opts.companyId || DEFAULT_COMPANY_ID;
    const requestId = opts.requestId || `req-${crypto.randomUUID().slice(0, 10)}`;
    const operation = opts.operation || 'search';
    const timeoutMs = opts.timeoutMs ?? 25_000;
    const fetcher = opts.fetchImpl || fetch;

    const triedIds = new Set<string>();
    let previousKey: { id: string; name: string } | null = null;
    let rotationsPerformed = 0;

    for (let attempt = 0; attempt < 20; attempt++) {
      const selected = await withKeyLock(() => getAvailableTavilyKey(companyId, triedIds));
      if (!selected) {
        const msg =
          'Nenhuma API Key da Tavily está disponível no momento (todas esgotadas, inválidas, desativadas ou em cooldown). Novas pesquisas foram suspensas com segurança.';
        recordError(companyId, null, 'Pool Tavily', null, 'sem_chaves_disponiveis', msg);
        throw new TavilyNoKeysAvailableError(msg);
      }

      if (previousKey) {
        rotationsPerformed += 1;
        recordRotation(
          companyId,
          previousKey,
          { id: selected.id, name: selected.name },
          `Alternância automática após indisponibilidade de "${previousKey.name}".`,
        );
      }

      triedIds.add(selected.id);
      const nowIso = new Date().toISOString();
      updateKeyState(companyId, selected.id, selected.source, { last_used_at: nowIso });

      // Permite 1 retry controlado apenas em erro 5xx na mesma chave
      for (let subAttempt = 0; subAttempt < 2; subAttempt++) {
        try {
          const response = await fetcher('https://api.tavily.com/search', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${selected.apiKey}`,
            },
            body: JSON.stringify(opts.body),
            signal: AbortSignal.timeout(timeoutMs),
          });

          if (response.ok) {
            const data = (await response.json()) as T & { usage?: { credits?: number } };
            const credits = typeof data.usage?.credits === 'number' ? data.usage.credits : null;
            const consumptionType = credits !== null ? 'confirmado_api' : 'estimado_sistema';
            const usedVal = credits !== null ? credits : 1;

            await withKeyLock(() => {
              updateKeyState(companyId, selected.id, selected.source, {
                status: 'disponivel',
                last_error: null,
                unavailable_until: null,
                ...(credits !== null
                  ? { addConfirmedCredits: credits }
                  : { addEstimatedCredits: 1 }),
              });
              recordUsage(
                companyId,
                selected.id === ENV_KEY_ID ? null : selected.id,
                selected.name,
                requestId,
                operation,
                usedVal,
                consumptionType,
                'sucesso',
              );
            });

            return {
              data,
              keyId: selected.id,
              keyName: selected.name,
              creditsReported: credits,
              consumptionType,
              rotationsPerformed,
            };
          }

          const errText = await response.text().catch(() => '');
          const status = response.status;

          // Erros de validação (400 / 422): NÃO rotacionar chaves!
          if (status === 400 || status === 422) {
            const msg = `Erro de validação na requisição Tavily (HTTP ${status}): ${errText.slice(0, 180)}`;
            recordError(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, status, 'validacao', msg);
            recordUsage(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, requestId, operation, 0, 'nao_informado', 'erro');
            throw new TavilyValidationError(msg, status);
          }

          if (status === 401) {
            const msg = 'Chave Tavily inválida ou não autorizada (HTTP 401).';
            updateKeyState(companyId, selected.id, selected.source, {
              status: 'chave_invalida',
              last_error: msg,
              unavailable_until: null,
            });
            recordError(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, status, 'chave_invalida', msg);
            recordUsage(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, requestId, operation, 0, 'nao_informado', 'erro');
            previousKey = { id: selected.id, name: selected.name };
            break; // próxima chave
          }

          if (status === 403) {
            const msg = 'Acesso proibido pela Tavily para esta chave (HTTP 403).';
            updateKeyState(companyId, selected.id, selected.source, {
              status: 'acesso_proibido',
              last_error: msg,
              unavailable_until: null,
            });
            recordError(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, status, 'acesso_proibido', msg);
            previousKey = { id: selected.id, name: selected.name };
            break; // próxima chave
          }

          if (status === 432) {
            const msg = 'Limite de créditos ou plano esgotado na Tavily (HTTP 432).';
            updateKeyState(companyId, selected.id, selected.source, {
              status: 'limite_esgotado',
              last_error: msg,
              unavailable_until: new Date(Date.now() + 6 * 3_600_000).toISOString(),
            });
            recordError(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, status, 'limite_esgotado', msg);
            previousKey = { id: selected.id, name: selected.name };
            break; // próxima chave
          }

          if (status === 429) {
            const looksExhausted = /credit|quota|limit|exceeded|usage|plan/i.test(errText);
            const retryMs = parseRetryAfterMs(
              response.headers?.get?.('retry-after') || null,
              looksExhausted ? 3_600_000 : 60_000,
            );
            const errType: TavilyErrorType = looksExhausted ? 'limite_esgotado' : 'rate_limit';
            const msg = looksExhausted
              ? `Cota/créditos atingidos (HTTP 429). Chave pausada temporariamente.`
              : `Rate limit atingido (HTTP 429). Respeitando janela Retry-After.`;
            updateKeyState(companyId, selected.id, selected.source, {
              status: looksExhausted ? 'limite_esgotado' : 'rate_limit',
              last_error: msg,
              unavailable_until: new Date(Date.now() + retryMs).toISOString(),
            });
            recordError(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, status, errType, msg);
            previousKey = { id: selected.id, name: selected.name };
            break; // próxima chave
          }

          if (status >= 500) {
            if (subAttempt === 0) {
              await new Promise((r) => setTimeout(r, 400));
              continue; // 1 retry controlado na mesma chave
            }
            const msg = `Erro temporário do servidor Tavily (HTTP ${status}).`;
            updateKeyState(companyId, selected.id, selected.source, {
              status: 'indisponivel_temporario',
              last_error: msg,
              unavailable_until: new Date(Date.now() + 30_000).toISOString(),
            });
            recordError(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, status, 'erro_servidor', msg);
            previousKey = { id: selected.id, name: selected.name };
            break; // próxima chave
          }

          throw new Error(`Erro HTTP ${status} na Tavily: ${errText.slice(0, 180)}`);
        } catch (err: unknown) {
          if (err instanceof TavilyValidationError) throw err;
          const isTimeout =
            err instanceof Error &&
            (err.name === 'TimeoutError' || err.name === 'AbortError' || /timeout|aborted/i.test(err.message));
          const errType: TavilyErrorType = isTimeout ? 'timeout' : 'rede';
          const msg = isTimeout
            ? `Timeout ao comunicar com a Tavily (${timeoutMs}ms).`
            : `Falha de comunicação com a Tavily: ${err instanceof Error ? err.message : String(err)}`;
          updateKeyState(companyId, selected.id, selected.source, {
            status: 'indisponivel_temporario',
            last_error: msg,
            unavailable_until: new Date(Date.now() + 30_000).toISOString(),
          });
          recordError(companyId, selected.id === ENV_KEY_ID ? null : selected.id, selected.name, null, errType, msg);
          previousKey = { id: selected.id, name: selected.name };
          break; // próxima chave
        }
      }
    }

    throw new TavilyNoKeysAvailableError('Todas as chaves Tavily elegíveis foram tentadas sem sucesso.');
  },

  async testKeyConnection(companyId: string, keyId: string, actor: string): Promise<{ ok: boolean; status: number | null; message: string; credits_reported: number | null }> {
    const db = ensureArrays();
    let plainKey = '';
    let source: 'database' | 'env' = 'database';
    let keyName = '';

    if (keyId === ENV_KEY_ID) {
      if (!process.env.TAVILY_API_KEY?.trim()) {
        return { ok: false, status: null, message: 'TAVILY_API_KEY não está definida no ambiente.', credits_reported: null };
      }
      plainKey = process.env.TAVILY_API_KEY.trim();
      source = 'env';
      keyName = 'TAVILY_API_KEY (Ambiente)';
    } else {
      const rec = db.tavily_api_keys!.find((k) => k.id === keyId && k.company_id === companyId);
      if (!rec) return { ok: false, status: 404, message: 'Chave não encontrada.', credits_reported: null };
      keyName = rec.name;
      try {
        plainKey = decryptApiKey(rec.encrypted_api_key);
      } catch {
        return { ok: false, status: null, message: 'Erro ao descriptografar chave. Recadastre-a.', credits_reported: null };
      }
    }

    try {
      const resp = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plainKey}` },
        body: JSON.stringify({ query: 'teste conectividade tavily', max_results: 1, search_depth: 'basic' }),
        signal: AbortSignal.timeout(15_000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { usage?: { credits?: number } };
        const credits = typeof data.usage?.credits === 'number' ? data.usage.credits : null;
        updateKeyState(companyId, keyId, source, {
          status: 'disponivel',
          last_error: null,
          unavailable_until: null,
          last_used_at: new Date().toISOString(),
          ...(credits !== null ? { addConfirmedCredits: credits } : { addEstimatedCredits: 1 }),
        });
        logActivity('tavily_keys', keyId, 'teste_ok', `Teste de conexão aprovado: ${keyName}`, actor);
        return { ok: true, status: resp.status, message: 'Conexão validada com sucesso na Tavily Search API.', credits_reported: credits };
      }
      const msg = resp.status === 401 ? 'Chave inválida (HTTP 401).' : resp.status === 432 || resp.status === 429 ? `Limite atingido (HTTP ${resp.status}).` : `Erro HTTP ${resp.status}.`;
      updateKeyState(companyId, keyId, source, { last_error: msg });
      return { ok: false, status: resp.status, message: msg, credits_reported: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha de rede.';
      return { ok: false, status: null, message: msg, credits_reported: null };
    }
  },
};
