import crypto from 'node:crypto';
import {
  getSupabaseAdmin,
  isSupabaseMode,
  loadDb,
  mergeUsersFromRemote,
  persistDb,
  type StoredUser,
} from './store.ts';

export type RuntimeConfigCategory =
  | 'ia'
  | 'prospeccao'
  | 'zai'
  | 'tavily'
  | 'whatsapp'
  | 'aplicacao'
  | 'pagamentos'
  | 'hospedagem'
  | 'workers';

export interface RuntimeConfigSpec {
  key: string;
  label: string;
  category: RuntimeConfigCategory;
  description: string;
  is_secret: boolean;
  placeholder: string;
  kind?: 'text' | 'url' | 'number';
  min?: number;
  max?: number;
}

export interface StoredRuntimeEnvEntry {
  value_encrypted: string;
  is_secret: boolean;
  category: RuntimeConfigCategory;
  updated_by: string;
  updated_at: string;
}

export interface PublicRuntimeConfigItem {
  key: string;
  label: string;
  category: RuntimeConfigCategory;
  description: string;
  is_secret: boolean;
  placeholder: string;
  kind: 'text' | 'url' | 'number';
  has_value: boolean;
  source: 'database' | 'env' | 'empty';
  masked_value: string;
  updated_at: string | null;
  updated_by: string | null;
}

// Chaves bootstrap exclusivas de infraestrutura — nunca sobrescritas pelo banco
export const PROTECTED_BOOTSTRAP_KEYS = new Set([
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'APP_CONFIG_ENCRYPTION_KEY',
  'NODE_ENV',
  'VERCEL',
  'VERCEL_ENV',
  'VERCEL_URL',
  'PORT',
  'PATH',
]);

export const RUNTIME_CONFIG_SPECS: RuntimeConfigSpec[] = [
  // IA (Google Gemini)
  {
    key: 'GEMINI_API_KEY',
    label: 'Chave da API Google Gemini',
    category: 'ia',
    description: 'Chave principal usada pelo agente comercial e análise de leads.',
    is_secret: true,
    placeholder: 'AIza...',
  },
  {
    key: 'GEMINI_MODEL',
    label: 'Modelo do Google Gemini',
    category: 'ia',
    description: 'Identificador do modelo configurado (padrão: gemini-helium).',
    is_secret: false,
    placeholder: 'gemini-helium',
  },
  // Prospecção web (Keenable, Parallel MCP, NVIDIA NIM, HAL-X, AI Sense)
  {
    key: 'KEENABLE_BASE_URL',
    label: 'URL base Keenable Search',
    category: 'prospeccao',
    description: 'Endpoint da API de busca Keenable (padrão: https://api.keenable.ai/v1).',
    is_secret: false,
    placeholder: 'https://api.keenable.ai/v1',
    kind: 'url',
  },
  {
    key: 'KEENABLE_API_KEY',
    label: 'Chave da API Keenable (opcional)',
    category: 'prospeccao',
    description: 'Sem chave usa /v1/search/public. Com chave usa /v1/search com limite maior.',
    is_secret: true,
    placeholder: 'Opcional',
  },
  {
    key: 'PARALLEL_MCP_URL',
    label: 'URL do servidor Parallel MCP',
    category: 'prospeccao',
    description: 'Endpoint remoto MCP (padrão: https://search.parallel.ai/mcp).',
    is_secret: false,
    placeholder: 'https://search.parallel.ai/mcp',
    kind: 'url',
  },
  {
    key: 'PARALLEL_API_KEY',
    label: 'Chave da API Parallel (opcional)',
    category: 'prospeccao',
    description: 'Token Bearer opcional para elevar o limite de requisições do Parallel MCP.',
    is_secret: true,
    placeholder: 'Opcional',
  },
  {
    key: 'NVIDIA_BASE_URL',
    label: 'URL base NVIDIA NIM',
    category: 'prospeccao',
    description: 'Endpoint OpenAI-compatible da NVIDIA (padrão: https://integrate.api.nvidia.com/v1).',
    is_secret: false,
    placeholder: 'https://integrate.api.nvidia.com/v1',
    kind: 'url',
  },
  {
    key: 'NVIDIA_MODEL',
    label: 'Modelo NVIDIA NIM (extração IA)',
    category: 'prospeccao',
    description: 'Modelo usado para estruturar leads reais (ex.: meta/llama-3.3-70b-instruct).',
    is_secret: false,
    placeholder: 'meta/llama-3.3-70b-instruct',
  },
  {
    key: 'NVIDIA_API_KEY',
    label: 'Chave da API NVIDIA NIM',
    category: 'prospeccao',
    description: 'Chave nvapi-... usada na extração estruturada dos resultados da prospecção.',
    is_secret: true,
    placeholder: 'nvapi-...',
  },
  {
    key: 'HALX_BASE_URL',
    label: 'URL base HAL-X (opcional)',
    category: 'prospeccao',
    description: 'Endpoint do validador calibrado THX-01 (padrão: https://api.hal-x.ai).',
    is_secret: false,
    placeholder: 'https://api.hal-x.ai',
    kind: 'url',
  },
  {
    key: 'HALX_API_KEY',
    label: 'Chave da API HAL-X (opcional)',
    category: 'prospeccao',
    description: 'Opcional para pontuação probabilística anti-fictícios na prospecção.',
    is_secret: true,
    placeholder: 'Opcional',
  },
  {
    key: 'AISENSE_MCP_URL',
    label: 'URL do servidor AI Sense MCP (opcional)',
    category: 'prospeccao',
    description: 'Servidor público MCP de ferramentas semânticas/utilitárias (padrão: https://aisenseapi.com/mcp).',
    is_secret: false,
    placeholder: 'https://aisenseapi.com/mcp',
    kind: 'url',
  },
  // Prospecção web (GLM Z.AI)
  {
    key: 'ZAI_API_KEY',
    label: 'Chave da API GLM Z.AI',
    category: 'zai',
    description: 'Chave usada pelo motor principal de pesquisa web e extração de leads (api.z.ai).',
    is_secret: true,
    placeholder: 'Cole sua ZAI_API_KEY',
  },
  {
    key: 'ZAI_BASE_URL',
    label: 'URL base da API Z.AI',
    category: 'zai',
    description: 'Endpoint global (padrão: https://api.z.ai/api/paas/v4).',
    is_secret: false,
    placeholder: 'https://api.z.ai/api/paas/v4',
    kind: 'url',
  },
  {
    key: 'ZAI_MODEL',
    label: 'Modelo GLM Z.AI (extração)',
    category: 'zai',
    description: 'Modelo usado para estruturar leads (ex.: glm-4.5-air, glm-4.6, glm-4.7, glm-5.3-flash).',
    is_secret: false,
    placeholder: 'glm-4.5-air',
  },
  {
    key: 'ZAI_SEARCH_ENGINE',
    label: 'Motor de busca Z.AI',
    category: 'zai',
    description: 'Versão da Web Search API (search-prime, search-pro ou search-std).',
    is_secret: false,
    placeholder: 'search-prime',
  },
  // Tavily (legado / opcional)
  {
    key: 'TAVILY_API_KEY',
    label: 'Chave padrão Tavily Search',
    category: 'tavily',
    description: 'Chave fallback opcional além das cadastradas no gerenciador Tavily.',
    is_secret: true,
    placeholder: 'tvly-...',
  },
  {
    key: 'TAVILY_KEY_ENCRYPTION_SECRET',
    label: 'Segredo de criptografia das chaves Tavily',
    category: 'tavily',
    description: 'Usado para cifrar múltiplas chaves da Tavily em repouso (AES-256-GCM).',
    is_secret: true,
    placeholder: 'Frase longa e aleatória',
  },
  // WhatsApp (Evolution API)
  {
    key: 'EVOLUTION_API_URL',
    label: 'URL da Evolution API',
    category: 'whatsapp',
    description: 'Endereço HTTPS público do seu servidor Evolution API v2.',
    is_secret: false,
    placeholder: 'https://sua-evolution-api.com',
    kind: 'url',
  },
  {
    key: 'EVOLUTION_API_KEY',
    label: 'API Key da Evolution API',
    category: 'whatsapp',
    description: 'Chave de autenticação enviada no cabeçalho apikey para o servidor Evolution.',
    is_secret: true,
    placeholder: 'Chave da Evolution API',
  },
  {
    key: 'EVOLUTION_INSTANCE_NAME',
    label: 'Instância padrão Evolution API',
    category: 'whatsapp',
    description: 'Nome identificador da instância principal (ex.: agencia-principal).',
    is_secret: false,
    placeholder: 'agencia-principal',
  },
  {
    key: 'EVOLUTION_WEBHOOK_SECRET',
    label: 'Segredo do webhook Evolution API',
    category: 'whatsapp',
    description: 'Token de validação recebido em x-webhook-secret nos eventos de mensagem.',
    is_secret: true,
    placeholder: 'Segredo aleatório',
  },
  {
    key: 'EVOLUTION_KEEPALIVE_INTERVAL_SEC',
    label: 'Intervalo de verificação (segundos)',
    category: 'whatsapp',
    description: 'Frequência do monitoramento de conexão (20 a 300 segundos).',
    is_secret: false,
    placeholder: '45',
    kind: 'number',
    min: 20,
    max: 300,
  },
  // WhatsApp Bridge Local (Baileys no Windows + Ably Realtime)
  {
    key: 'ABLY_API_KEY',
    label: 'Chave da API Ably Realtime (Bridge)',
    category: 'whatsapp',
    description: 'Chave privada usada apenas no backend para publicar comandos ao erp-whatsapp-bridge.',
    is_secret: true,
    placeholder: 'appId.keyId:secret',
  },
  {
    key: 'WHATSAPP_BRIDGE_ID',
    label: 'Identificador padrão do Bridge',
    category: 'whatsapp',
    description: 'Valor de BRIDGE_ID configurado no src/config.js do Bridge local (ex.: empresa-principal).',
    is_secret: false,
    placeholder: 'empresa-principal',
  },
  {
    key: 'WHATSAPP_COMMAND_CHANNEL',
    label: 'Canal Ably de comandos (Bridge)',
    category: 'whatsapp',
    description: 'Nome exato de commandChannel definido em src/config.js do projeto Bridge.',
    is_secret: false,
    placeholder: 'Mesmo commandChannel de src/config.js',
  },
  {
    key: 'WHATSAPP_EVENT_CHANNEL',
    label: 'Canal Ably de eventos (Bridge)',
    category: 'whatsapp',
    description: 'Nome exato de eventChannel definido em src/config.js do projeto Bridge.',
    is_secret: false,
    placeholder: 'Mesmo eventChannel de src/config.js',
  },
  {
    key: 'WHATSAPP_BRIDGE_WEBHOOK_SECRET',
    label: 'Segredo HMAC do Bridge (/api/integrations/whatsapp/events)',
    category: 'whatsapp',
    description: 'Segredo compartilhado entre o Bridge local e o ERP para assinar eventos HTTPS.',
    is_secret: true,
    placeholder: 'Segredo forte compartilhado com o Bridge',
  },
  // Aplicação & Segurança
  {
    key: 'APP_URL',
    label: 'URL pública da aplicação',
    category: 'aplicacao',
    description: 'Endereço público (ex.: https://seu-projeto.vercel.app) para links e webhooks.',
    is_secret: false,
    placeholder: 'https://seu-projeto.vercel.app',
    kind: 'url',
  },
  {
    key: 'SUPABASE_ANON_KEY',
    label: 'Supabase Anon Key (opcional)',
    category: 'aplicacao',
    description: 'Chave pública anônima caso deseje mantê-la registrada junto às demais.',
    is_secret: false,
    placeholder: 'eyJ...',
  },
  {
    key: 'SESSION_SECRET',
    label: 'Segredo de sessão',
    category: 'aplicacao',
    description: 'Chave forte para assinatura e proteção das sessões do painel.',
    is_secret: true,
    placeholder: 'Mínimo 16 caracteres aleatórios',
  },
  {
    key: 'ADMIN_BOOTSTRAP_PASSCODE',
    label: 'Código de criação do primeiro admin',
    category: 'aplicacao',
    description: 'Se preenchido, exige este código para cadastrar a conta administradora inicial.',
    is_secret: true,
    placeholder: 'Opcional',
  },
  {
    key: 'ERP_API_KEY',
    label: 'Chave de acesso MCP (ERP API Key)',
    category: 'aplicacao',
    description: 'Permite que o servidor MCP autentique chamadas de integração nesta plataforma via Bearer token.',
    is_secret: true,
    placeholder: 'Mínimo 16 caracteres aleatórios',
  },
  {
    key: 'MCP_AUTH_API_KEY',
    label: 'Chave secundária MCP (opcional)',
    category: 'aplicacao',
    description: 'Chave adicional opcional para autenticar um segundo cliente MCP sem substituir a principal.',
    is_secret: true,
    placeholder: 'Opcional (mínimo 16 caracteres)',
  },
  {
    key: 'MCP_ENABLED',
    label: 'Servidor MCP ativo',
    category: 'aplicacao',
    description: 'Define se as rotas /api/mcp e /mcp aceitam conexões de IA ("true" ou "false").',
    is_secret: false,
    placeholder: 'true',
  },
  {
    key: 'MCP_RATE_LIMIT_MAX',
    label: 'Limite de requisições MCP por minuto',
    category: 'aplicacao',
    description: 'Quantidade máxima de chamadas por minuto por chave MCP (10 a 1000).',
    is_secret: false,
    placeholder: '120',
    kind: 'number',
    min: 10,
    max: 1000,
  },
  {
    key: 'MCP_OAUTH_ENABLED',
    label: 'OAuth 2.0 para MCP ativo',
    category: 'aplicacao',
    description: 'Habilita autenticação OAuth 2.0 (Client ID e Client Secret) no servidor MCP.',
    is_secret: false,
    placeholder: 'true',
  },
  {
    key: 'MCP_OAUTH_CLIENT_ID',
    label: 'OAuth Client ID (MCP)',
    category: 'aplicacao',
    description: 'Identificador público do cliente OAuth 2.0 para conectar Claude, ChatGPT ou n8n.',
    is_secret: false,
    placeholder: 'mcp_cli_...',
  },
  {
    key: 'MCP_OAUTH_CLIENT_SECRET',
    label: 'OAuth Client Secret (MCP)',
    category: 'aplicacao',
    description: 'Segredo privado do cliente OAuth 2.0 armazenado criptografado no Supabase.',
    is_secret: true,
    placeholder: 'mcp_sec_...',
  },
  {
    key: 'MCP_OAUTH_ALLOWED_REDIRECT_URIS',
    label: 'Redirect URIs OAuth permitidas (opcional)',
    category: 'aplicacao',
    description: 'Lista separada por vírgula de URLs de retorno permitidas (vazio permite HTTPS padrão e localhost).',
    is_secret: false,
    placeholder: 'https://claude.ai/api/mcp/auth_callback',
  },
  {
    key: 'MCP_OAUTH_ISSUER_URLS',
    label: 'URLs do emissor OAuth (array JSON)',
    category: 'aplicacao',
    description: 'Array JSON com as URLs do emissor (issuer) aceitas no login OAuth do MCP.',
    is_secret: false,
    placeholder: '["https://seu-projeto.vercel.app"]',
  },
  // Pagamentos
  {
    key: 'PAYMENT_API_KEY',
    label: 'Chave do gateway de pagamentos',
    category: 'pagamentos',
    description: 'Credencial de integração com seu provedor de cobrança.',
    is_secret: true,
    placeholder: 'Chave da API de pagamentos',
  },
  {
    key: 'PAYMENT_WEBHOOK_SECRET',
    label: 'Segredo HMAC do webhook de pagamentos',
    category: 'pagamentos',
    description: 'Valida a assinatura HMAC-SHA256 das confirmações de pagamento.',
    is_secret: true,
    placeholder: 'Segredo HMAC',
  },
  {
    key: 'MERCADOPAGO_ACCESS_TOKEN',
    label: 'Mercado Pago Access Token',
    category: 'pagamentos',
    description: 'Token Bearer usado na API https://api.mercadopago.com e no servidor MCP do Mercado Pago.',
    is_secret: true,
    placeholder: 'APP_USR-...',
  },
  {
    key: 'MERCADOPAGO_CLIENT_ID',
    label: 'Mercado Pago Client ID (OAuth)',
    category: 'pagamentos',
    description: 'Client ID do aplicativo Mercado Pago para gerar/renovar tokens em /oauth/token.',
    is_secret: false,
    placeholder: '1234567890123456',
  },
  {
    key: 'MERCADOPAGO_CLIENT_SECRET',
    label: 'Mercado Pago Client Secret (OAuth)',
    category: 'pagamentos',
    description: 'Segredo do aplicativo Mercado Pago armazenado criptografado no servidor.',
    is_secret: true,
    placeholder: 'Segredo OAuth Mercado Pago',
  },
  {
    key: 'MERCADOPAGO_REFRESH_TOKEN',
    label: 'Mercado Pago Refresh Token (OAuth)',
    category: 'pagamentos',
    description: 'Token opcional para renovação automática de Access Token em /oauth/token.',
    is_secret: true,
    placeholder: 'TG-...',
  },
  {
    key: 'MERCADOPAGO_WEBHOOK_SECRET',
    label: 'Mercado Pago Webhook Secret (x-signature)',
    category: 'pagamentos',
    description: 'Chave secreta configurada no painel Webhooks do Mercado Pago para validar x-signature.',
    is_secret: true,
    placeholder: 'Segredo do webhook Mercado Pago',
  },
  {
    key: 'MERCADOPAGO_MCP_URL',
    label: 'URL do MCP Server Mercado Pago',
    category: 'pagamentos',
    description: 'Endpoint Streamable HTTP do servidor MCP oficial (padrão: https://mcp.mercadopago.com/mcp).',
    is_secret: false,
    placeholder: 'https://mcp.mercadopago.com/mcp',
    kind: 'url',
  },
  {
    key: 'MERCADOPAGO_SANDBOX',
    label: 'Mercado Pago modo Sandbox (testes)',
    category: 'pagamentos',
    description: 'Define se os checkouts externos usam sandbox_init_point ("true" ou "false").',
    is_secret: false,
    placeholder: 'false',
  },
  // Hospedagem Hostinger
  {
    key: 'HOSTINGER_SFTP_HOST',
    label: 'Host SFTP Hostinger',
    category: 'hospedagem',
    description: 'Endereço do servidor SFTP para publicação automática de sites.',
    is_secret: false,
    placeholder: 'ftp.seudominio.com.br',
  },
  {
    key: 'HOSTINGER_SFTP_USER',
    label: 'Usuário SFTP Hostinger',
    category: 'hospedagem',
    description: 'Usuário de acesso SFTP.',
    is_secret: false,
    placeholder: 'usuario_sftp',
  },
  {
    key: 'HOSTINGER_SFTP_PASSWORD',
    label: 'Senha SFTP Hostinger',
    category: 'hospedagem',
    description: 'Senha SFTP armazenada cifrada no banco.',
    is_secret: true,
    placeholder: 'Senha SFTP',
  },
  {
    key: 'HOSTINGER_REMOTE_PATH',
    label: 'Diretório remoto Hostinger',
    category: 'hospedagem',
    description: 'Pasta destino dos arquivos publicados (ex.: /public_html).',
    is_secret: false,
    placeholder: '/public_html',
  },
  // Workers / Automação
  {
    key: 'WORKER_AUTH_SECRET',
    label: 'Segredo de autenticação dos workers',
    category: 'workers',
    description: 'Valida chamadas agendadas externas (Vercel Cron ou Cloud Scheduler).',
    is_secret: true,
    placeholder: 'Segredo para cron/workers',
  },
  {
    key: 'CLOUD_RUN_WORKER_BASE_URL',
    label: 'URL base dos workers externos',
    category: 'workers',
    description: 'Opcional: endereço do serviço de workers 24h caso use Cloud Run.',
    is_secret: false,
    placeholder: 'https://worker.seu-dominio.com',
    kind: 'url',
  },
];

const SPEC_MAP = new Map(RUNTIME_CONFIG_SPECS.map((s) => [s.key, s]));

// Chave efêmera somente em memória caso nenhum segredo persistente esteja configurado no ambiente
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

// Rastreia quais variáveis foram injetadas a partir do banco nesta instância
const dbInjectedKeys = new Set<string>();
const lastDbMeta = new Map<string, { updated_at: string; updated_by: string; has_value: boolean }>();

let lastLoadedAt = 0;
let loadingPromise: Promise<void> | null = null;
const CACHE_TTL_MS = 60_000;

function deriveRuntimeKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`agencia-runtime-config:${secret.trim()}`).digest();
}

function getEncryptionKey(): Buffer {
  // Usa apenas chaves de infraestrutura (imutáveis pelo painel) para que
  // salvar TAVILY_KEY_ENCRYPTION_SECRET ou SESSION_SECRET nunca invalide
  // a descriptografia de ERP_API_KEY em cold starts da Vercel.
  const secret =
    process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    '';
  if (secret.length >= 8) {
    return deriveRuntimeKey(secret);
  }
  return EPHEMERAL_FALLBACK_KEY;
}

function getLegacyDecryptionKeys(): Buffer[] {
  const keys: Buffer[] = [getEncryptionKey()];
  const legacySecrets = [
    process.env.TAVILY_KEY_ENCRYPTION_SECRET?.trim(),
    process.env.SESSION_SECRET?.trim(),
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  ].filter((s): s is string => Boolean(s && s.length >= 8));
  for (const s of legacySecrets) {
    const derived = deriveRuntimeKey(s);
    if (!keys.some((k) => k.equals(derived))) {
      keys.push(derived);
    }
  }
  return keys;
}

export function isPersistentConfigEncryptionReady(): boolean {
  const secret =
    process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    '';
  return secret.length >= 8;
}

function encryptValue(plain: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptValue(stored: string): string | null {
  if (!stored) return '';
  if (!stored.startsWith('enc:v1:')) {
    return stored;
  }
  const parts = stored.split(':');
  if (parts.length !== 5) return null;
  const [, , ivHex, tagHex, dataHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const data = Buffer.from(dataHex, 'hex');
  for (const key of getLegacyDecryptionKeys()) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      // tenta próxima chave legada
    }
  }
  return null;
}

export function maskConfigValue(value: string, isSecret: boolean): string {
  if (!value) return '';
  if (!isSecret) return value;
  if (value.length <= 6) return '••••••';
  return `${value.slice(0, 3)}${'•'.repeat(Math.min(10, value.length - 6))}${value.slice(-3)}`;
}

function validateSpecValue(spec: RuntimeConfigSpec, raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: true, value: '' };
  if (value.length > 2000) {
    return { ok: false, error: `${spec.label}: valor muito longo (máximo 2000 caracteres).` };
  }
  if (spec.kind === 'url') {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return { ok: false, error: `${spec.label}: informe uma URL http:// ou https:// válida.` };
      }
      return { ok: true, value: value.replace(/\/+$/, '') };
    } catch {
      return { ok: false, error: `${spec.label}: URL inválida.` };
    }
  }
  if (spec.kind === 'number') {
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return { ok: false, error: `${spec.label}: informe um número válido.` };
    }
    if (spec.min !== undefined && num < spec.min) {
      return { ok: false, error: `${spec.label}: valor mínimo é ${spec.min}.` };
    }
    if (spec.max !== undefined && num > spec.max) {
      return { ok: false, error: `${spec.label}: valor máximo é ${spec.max}.` };
    }
    return { ok: true, value: String(Math.round(num)) };
  }
  if (spec.key === 'ABLY_API_KEY') {
    if (/\s/.test(value) || !/^[^:\s]+\.[^:\s]+:[^:\s]{8,}$/.test(value)) {
      return {
        ok: false,
        error: 'ABLY_API_KEY inválida. Use o formato oficial da Ably: appId.keyId:secret (sem espaços).',
      };
    }
  }
  if (spec.key === 'WHATSAPP_BRIDGE_WEBHOOK_SECRET') {
    if (/\s/.test(value) || value.length < 8) {
      return {
        ok: false,
        error: 'WHATSAPP_BRIDGE_WEBHOOK_SECRET deve ter pelo menos 8 caracteres sem espaços.',
      };
    }
  }
  return { ok: true, value };
}

function applyEntryToProcessEnv(key: string, value: string, overrideExisting: boolean): void {
  if (PROTECTED_BOOTSTRAP_KEYS.has(key) || !SPEC_MAP.has(key)) return;
  const current = process.env[key];
  if (overrideExisting || !current || !current.trim() || dbInjectedKeys.has(key)) {
    if (value) {
      process.env[key] = value;
      dbInjectedKeys.add(key);
    }
  }
}

/**
 * Carrega as variáveis de ambiente armazenadas no banco local e/ou Supabase
 * para `process.env` com cache de 60s (otimizado para cold starts na Vercel).
 */
export async function ensureRuntimeConfigLoaded(force = false): Promise<void> {
  if (!force && lastLoadedAt > 0 && Date.now() - lastLoadedAt < CACHE_TTL_MS) {
    return;
  }
  if (loadingPromise && !force) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    try {
      // 1. Primeiro carrega do armazenamento local (fallback/dev)
      const db = loadDb();
      const localEntries = db.runtime_env || {};
      for (const [key, entry] of Object.entries(localEntries)) {
        if (PROTECTED_BOOTSTRAP_KEYS.has(key) || !SPEC_MAP.has(key)) continue;
        const plain = decryptValue(entry.value_encrypted);
        if (plain !== null && plain !== '') {
          applyEntryToProcessEnv(key, plain, false);
          lastDbMeta.set(key, {
            updated_at: entry.updated_at,
            updated_by: entry.updated_by || 'Administrador',
            has_value: true,
          });
        }
      }

      // 2. Quando Supabase está ativo, o banco PostgreSQL é a fonte principal
      if (isSupabaseMode()) {
        const sb = getSupabaseAdmin();
        if (sb) {
          const { data, error } = await sb
            .from('app_runtime_config')
            .select('key, value_encrypted, is_secret, category, updated_by, updated_at');
          if (!error && Array.isArray(data)) {
            for (const row of data) {
              const key = String(row.key || '');
              if (PROTECTED_BOOTSTRAP_KEYS.has(key) || !SPEC_MAP.has(key)) continue;
              const plain = decryptValue(String(row.value_encrypted || ''));
              if (plain !== null && plain !== '') {
                // Sobrescreve env com valor salvo no banco (exceto se for chave bootstrap)
                applyEntryToProcessEnv(key, plain, true);
                lastDbMeta.set(key, {
                  updated_at: String(row.updated_at || new Date().toISOString()),
                  updated_by: String(row.updated_by || 'Administrador'),
                  has_value: true,
                });
              }
            }
          }
        }
      }
      lastLoadedAt = Date.now();
    } catch (err) {
      console.error('Erro ao carregar variáveis do banco:', err);
      lastLoadedAt = Date.now();
    } finally {
      loadingPromise = null;
    }
  })();

  return loadingPromise;
}

export function getPublicRuntimeConfig(): {
  items: PublicRuntimeConfigItem[];
  is_vercel: boolean;
  supabase_bootstrap_configured: boolean;
  persistent_encryption_ready: boolean;
  storage_mode: 'supabase' | 'local';
} {
  const db = loadDb();
  const localEntries = db.runtime_env || {};

  const items: PublicRuntimeConfigItem[] = RUNTIME_CONFIG_SPECS.map((spec) => {
    const meta = lastDbMeta.get(spec.key);
    const localEntry = localEntries[spec.key];
    const currentVal = (process.env[spec.key] || '').trim();
    const isFromDb = Boolean(meta?.has_value || localEntry || dbInjectedKeys.has(spec.key));

    let source: PublicRuntimeConfigItem['source'] = 'empty';
    if (isFromDb && currentVal) source = 'database';
    else if (currentVal) source = 'env';
    else if (meta?.has_value || localEntry) source = 'database';

    return {
      key: spec.key,
      label: spec.label,
      category: spec.category,
      description: spec.description,
      is_secret: spec.is_secret,
      placeholder: spec.placeholder,
      kind: spec.kind || 'text',
      has_value: Boolean(currentVal || meta?.has_value || localEntry),
      source,
      masked_value: currentVal ? maskConfigValue(currentVal, spec.is_secret) : '',
      updated_at: meta?.updated_at || localEntry?.updated_at || null,
      updated_by: meta?.updated_by || localEntry?.updated_by || null,
    };
  });

  return {
    items,
    is_vercel: Boolean(process.env.VERCEL),
    supabase_bootstrap_configured: isSupabaseMode(),
    persistent_encryption_ready: isPersistentConfigEncryptionReady(),
    storage_mode: isSupabaseMode() ? 'supabase' : 'local',
  };
}

export const BRIDGE_RUNTIME_CONFIG_KEYS = [
  'ABLY_API_KEY',
  'WHATSAPP_BRIDGE_WEBHOOK_SECRET',
  'WHATSAPP_BRIDGE_ID',
  'WHATSAPP_COMMAND_CHANNEL',
  'WHATSAPP_EVENT_CHANNEL',
] as const;

export function getBridgePublicRuntimeConfig(): {
  items: PublicRuntimeConfigItem[];
  is_vercel: boolean;
  supabase_bootstrap_configured: boolean;
  persistent_encryption_ready: boolean;
  storage_mode: 'supabase' | 'local';
} {
  const full = getPublicRuntimeConfig();
  const keySet = new Set<string>(BRIDGE_RUNTIME_CONFIG_KEYS);
  return {
    ...full,
    items: full.items.filter((item) => keySet.has(item.key)),
  };
}

export async function saveRuntimeConfigValues(
  values: Record<string, string>,
  actor: string,
): Promise<{ ok: true; updatedKeys: string[]; supabaseSaved: boolean; warning?: string } | { ok: false; error: string }> {
  const now = new Date().toISOString();
  const toSave: Array<{ spec: RuntimeConfigSpec; value: string; storedValue: string }> = [];

  for (const [key, raw] of Object.entries(values)) {
    if (PROTECTED_BOOTSTRAP_KEYS.has(key)) {
      return { ok: false, error: `A variável ${key} é protegida e deve ser definida apenas na infraestrutura.` };
    }
    const spec = SPEC_MAP.get(key);
    if (!spec) {
      return { ok: false, error: `Variável não reconhecida: ${key}.` };
    }
    if (typeof raw !== 'string') {
      return { ok: false, error: `Valor inválido para ${spec.label}.` };
    }
    // Campo vazio é ignorado para não apagar segredos existentes acidentalmente
    if (!raw.trim()) continue;
    const validated = validateSpecValue(spec, raw);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }
    const storedValue = spec.is_secret ? encryptValue(validated.value) : validated.value;
    toSave.push({ spec, value: validated.value, storedValue });
  }

  if (toSave.length === 0) {
    return { ok: true, updatedKeys: [], supabaseSaved: isSupabaseMode() };
  }

  const db = loadDb();
  if (!db.runtime_env) db.runtime_env = {};

  for (const item of toSave) {
    db.runtime_env[item.spec.key] = {
      value_encrypted: item.storedValue,
      is_secret: item.spec.is_secret,
      category: item.spec.category,
      updated_by: actor,
      updated_at: now,
    };
    process.env[item.spec.key] = item.value;
    dbInjectedKeys.add(item.spec.key);
    lastDbMeta.set(item.spec.key, { updated_at: now, updated_by: actor, has_value: true });
  }
  persistDb();

  let supabaseSaved = false;
  let warning: string | undefined;
  if (isSupabaseMode()) {
    const sb = getSupabaseAdmin();
    if (sb) {
      const rows = toSave.map((item) => ({
        key: item.spec.key,
        value_encrypted: item.storedValue,
        is_secret: item.spec.is_secret,
        category: item.spec.category,
        description: item.spec.description,
        updated_by: actor,
        updated_at: now,
      }));
      const { error } = await sb.from('app_runtime_config').upsert(rows, { onConflict: 'key' });
      if (error) {
        warning = `Salvo em memória/local, mas houve erro ao gravar no Supabase (execute a migration 006_vercel_runtime_config.sql): ${error.message}`;
      } else {
        supabaseSaved = true;
      }
    }
  } else {
    warning = 'Salvo localmente. Na Vercel, conecte SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY para persistir definitivamente no banco.';
  }

  lastLoadedAt = Date.now();
  return {
    ok: true,
    updatedKeys: toSave.map((i) => i.spec.key),
    supabaseSaved,
    warning,
  };
}

export async function deleteRuntimeConfigKey(
  key: string,
): Promise<{ ok: true; supabaseDeleted: boolean; warning?: string } | { ok: false; error: string }> {
  if (PROTECTED_BOOTSTRAP_KEYS.has(key) || !SPEC_MAP.has(key)) {
    return { ok: false, error: 'Chave inválida ou protegida.' };
  }

  const db = loadDb();
  if (db.runtime_env && key in db.runtime_env) {
    delete db.runtime_env[key];
    persistDb();
  }
  if (dbInjectedKeys.has(key)) {
    delete process.env[key];
    dbInjectedKeys.delete(key);
  }
  lastDbMeta.delete(key);

  let supabaseDeleted = false;
  let warning: string | undefined;
  if (isSupabaseMode()) {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { error } = await sb.from('app_runtime_config').delete().eq('key', key);
      if (error) {
        warning = `Removida localmente, mas erro ao remover no Supabase: ${error.message}`;
      } else {
        supabaseDeleted = true;
      }
    }
  }

  lastLoadedAt = Date.now();
  return { ok: true, supabaseDeleted, warning };
}

const INTERNAL_AUTH_USERS_KEY = '__internal_auth_users';
let lastUsersLoadedAt = 0;
let loadingUsersPromise: Promise<void> | null = null;

function getAuthStorageKey(): Buffer {
  const secret =
    process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    '';
  if (secret.length >= 8) {
    return crypto.createHash('sha256').update(`agencia-auth-storage:${secret}`).digest();
  }
  return EPHEMERAL_FALLBACK_KEY;
}

function encryptAuthPayload(plain: string): string {
  const key = getAuthStorageKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:auth1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptAuthPayload(stored: string): string | null {
  if (!stored || !stored.startsWith('enc:auth1:')) return null;
  const parts = stored.split(':');
  if (parts.length !== 5) return null;
  try {
    const [, , ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAuthStorageKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

export async function ensureAuthUsersLoaded(force = false): Promise<void> {
  if (!isSupabaseMode()) return;
  if (!force && lastUsersLoadedAt > 0 && Date.now() - lastUsersLoadedAt < CACHE_TTL_MS) {
    return;
  }
  if (loadingUsersPromise && !force) {
    return loadingUsersPromise;
  }
  loadingUsersPromise = (async () => {
    try {
      const sb = getSupabaseAdmin();
      if (!sb) return;
      const { data, error } = await sb
        .from('app_runtime_config')
        .select('value_encrypted')
        .eq('key', INTERNAL_AUTH_USERS_KEY)
        .maybeSingle();
      if (!error && data?.value_encrypted) {
        const plain = decryptAuthPayload(String(data.value_encrypted));
        if (plain) {
          const parsed = JSON.parse(plain) as StoredUser[];
          if (Array.isArray(parsed)) {
            mergeUsersFromRemote(parsed);
          }
        }
      }
      lastUsersLoadedAt = Date.now();
    } catch (err) {
      console.error('Erro ao carregar usuários do Supabase:', err);
      lastUsersLoadedAt = Date.now();
    } finally {
      loadingUsersPromise = null;
    }
  })();
  return loadingUsersPromise;
}

export async function persistAuthUsersToSupabase(users: StoredUser[]): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) return;
  try {
    const encrypted = encryptAuthPayload(JSON.stringify(users));
    await sb.from('app_runtime_config').upsert(
      [
        {
          key: INTERNAL_AUTH_USERS_KEY,
          value_encrypted: encrypted,
          is_secret: true,
          category: 'aplicacao',
          description: 'Registro interno cifrado de usuários do painel',
          updated_by: 'sistema',
          updated_at: new Date().toISOString(),
        },
      ],
      { onConflict: 'key' },
    );
    lastUsersLoadedAt = Date.now();
  } catch (err) {
    console.error('Erro ao persistir usuários no Supabase:', err);
  }
}
