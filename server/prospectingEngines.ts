import crypto from 'node:crypto';
import type { TavilySearchParams } from '../src/types/domain.ts';
import { isValidPublicSourceUrl } from './leadVerifier.ts';
import { getFreeSourcesPublicStatus, testFreeMapSources } from './freeSourcesService.ts';

export const DEFAULT_KEENABLE_BASE_URL = 'https://api.keenable.ai/v1';
export const DEFAULT_PARALLEL_MCP_URL = 'https://search.parallel.ai/mcp';
export const DEFAULT_NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const DEFAULT_NVIDIA_MODEL = 'meta/llama-3.3-70b-instruct';
export const DEFAULT_HALX_BASE_URL = 'https://api.hal-x.ai';
export const DEFAULT_AISENSE_MCP_URL = 'https://aisenseapi.com/mcp';

const PARALLEL_SESSION_ID = crypto.randomBytes(16).toString('hex');

export interface EngineSearchResult {
  title: string;
  url: string;
  content: string;
  provider: 'keenable' | 'parallel' | 'zai';
}

export interface EngineExtractedBiz {
  source_index: number;
  company_name: string;
  phone: string;
  whatsapp: string;
  whatsapp_evidence: string;
  address: string;
  neighborhood: string;
  cep: string;
  official_website: string;
  instagram: string;
  facebook: string;
  activity_description: string;
}

export class EngineLimitError extends Error {
  status: number;
  constructor(message: string, status = 429) {
    super(message);
    this.status = status;
  }
}

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (/^0\./.test(h)) return true;
  return false;
}

export function isValidHttpsEndpoint(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return (
      parsed.protocol === 'https:' &&
      !isBlockedHostname(parsed.hostname) &&
      !parsed.hash
    );
  } catch {
    return false;
  }
}

function sanitizeHttpsEndpoint(raw: string | undefined, fallback: string): string {
  const candidate = (raw || '').trim().replace(/\/+$/, '');
  if (!candidate || !isValidHttpsEndpoint(candidate)) return fallback;
  try {
    const parsed = new URL(candidate);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function maskKey(key: string): string {
  const clean = (key || '').trim();
  if (clean.length < 8) return '';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractJsonArray(rawText: string): unknown[] {
  const cleaned = (rawText || '').trim();
  if (!cleaned) return [];
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    const start = candidate.indexOf('[');
    const end = candidate.lastIndexOf(']');
    if (start >= 0 && end > start) {
      try {
        const sliced = JSON.parse(candidate.slice(start, end + 1)) as unknown;
        return Array.isArray(sliced) ? sliced : [];
      } catch {
        return [];
      }
    }
    return [];
  }
}

export function resolveKeenableConfig() {
  const baseUrl = sanitizeHttpsEndpoint(process.env.KEENABLE_BASE_URL, DEFAULT_KEENABLE_BASE_URL);
  const apiKey = (process.env.KEENABLE_API_KEY || '').trim();
  return { baseUrl, apiKey };
}

export function resolveParallelConfig() {
  const mcpUrl = sanitizeHttpsEndpoint(process.env.PARALLEL_MCP_URL, DEFAULT_PARALLEL_MCP_URL);
  const apiKey = (process.env.PARALLEL_API_KEY || '').trim();
  return { mcpUrl, apiKey };
}

export function resolveNvidiaConfig() {
  const baseUrl = sanitizeHttpsEndpoint(process.env.NVIDIA_BASE_URL, DEFAULT_NVIDIA_BASE_URL);
  const apiKey = (process.env.NVIDIA_API_KEY || '').trim();
  const model = (process.env.NVIDIA_MODEL || '').trim() || DEFAULT_NVIDIA_MODEL;
  return { baseUrl, apiKey, model };
}

export function resolveHalxConfig() {
  const baseUrl = sanitizeHttpsEndpoint(process.env.HALX_BASE_URL, DEFAULT_HALX_BASE_URL);
  const apiKey = (process.env.HALX_API_KEY || '').trim();
  return { baseUrl, apiKey };
}

export function resolveAiSenseConfig() {
  const mcpUrl = sanitizeHttpsEndpoint(process.env.AISENSE_MCP_URL, DEFAULT_AISENSE_MCP_URL);
  return { mcpUrl };
}

export function isNvidiaConfigured(): boolean {
  return resolveNvidiaConfig().apiKey.length >= 10;
}

export function isHalxConfigured(): boolean {
  return resolveHalxConfig().apiKey.length >= 8;
}

export function getProspectingEnginesPublicStatus() {
  const keenable = resolveKeenableConfig();
  const parallel = resolveParallelConfig();
  const nvidia = resolveNvidiaConfig();
  const halx = resolveHalxConfig();
  const aisense = resolveAiSenseConfig();

  return {
    keenable: {
      enabled: true,
      mode: keenable.apiKey ? 'api_key' : 'public',
      base_url: keenable.baseUrl,
      has_api_key: keenable.apiKey.length >= 8,
      masked_key: maskKey(keenable.apiKey),
    },
    parallel: {
      enabled: true,
      mode: parallel.apiKey ? 'api_key' : 'public_mcp',
      mcp_url: parallel.mcpUrl,
      has_api_key: parallel.apiKey.length >= 8,
      masked_key: maskKey(parallel.apiKey),
    },
    nvidia: {
      configured: nvidia.apiKey.length >= 10,
      base_url: nvidia.baseUrl,
      model: nvidia.model,
      masked_key: maskKey(nvidia.apiKey),
    },
    halx: {
      configured: halx.apiKey.length >= 8,
      base_url: halx.baseUrl,
      model: 'thx-01',
      masked_key: maskKey(halx.apiKey),
    },
    aisense: {
      mcp_url: aisense.mcpUrl,
      mode: 'public_mcp',
    },
    free_sources: getFreeSourcesPublicStatus(),
  };
}

// ============================================================================
// KEENABLE SEARCH API (https://api.keenable.ai/v1)
// ============================================================================
export async function searchWithKeenable(
  query: string,
  maxResults: number,
): Promise<EngineSearchResult[]> {
  const cfg = resolveKeenableConfig();
  const hasKey = cfg.apiKey.length >= 8;
  const endpoint = hasKey ? `${cfg.baseUrl}/search` : `${cfg.baseUrl}/search/public`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
    'X-Keenable-Title': 'AgenciaDigitalIA',
  };
  if (hasKey) headers['X-API-Key'] = cfg.apiKey;

  const resp = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query,
        max_results: Math.min(20, Math.max(1, maxResults)),
      }),
    },
    20_000,
  );

  const rawText = await resp.text();
  if (!resp.ok) {
    let detail = '';
    try {
      const parsed = JSON.parse(rawText) as { message?: string; error?: string };
      detail = parsed.message || parsed.error || '';
    } catch {
      detail = rawText.slice(0, 160);
    }
    if (resp.status === 429) {
      throw new EngineLimitError(
        `Limite de requisições do Keenable atingido (HTTP 429).${detail ? ` ${detail}` : ' Configure KEENABLE_API_KEY ou tente novamente em instantes.'}`,
        429,
      );
    }
    throw new Error(`Erro no Keenable Search (HTTP ${resp.status}).${detail ? ` ${detail}` : ''}`);
  }

  const json = JSON.parse(rawText) as {
    results?: Array<{ title?: string; url?: string; snippet?: string; content?: string }>;
  };
  const items = Array.isArray(json.results) ? json.results : [];
  const out: EngineSearchResult[] = [];
  for (const item of items) {
    const url = (item.url || '').trim();
    if (!url || !isValidPublicSourceUrl(url)) continue;
    const title = (item.title || '').trim();
    const content = (item.snippet || item.content || '').trim();
    if (!title && !content) continue;
    out.push({ title, url, content, provider: 'keenable' });
  }
  return out;
}

// ============================================================================
// PARALLEL SEARCH MCP (https://search.parallel.ai/mcp)
// ============================================================================
function parseMcpResponseBody(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  // Suporte a respostas Streamable HTTP em SSE ("data: {...}")
  const lines = trimmed.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith('data:')) {
      const jsonPart = line.slice(5).trim();
      if (jsonPart && jsonPart !== '[DONE]') {
        try {
          return JSON.parse(jsonPart) as Record<string, unknown>;
        } catch {
          continue;
        }
      }
    }
  }
  return null;
}

function extractParallelResults(rpcPayload: Record<string, unknown>): EngineSearchResult[] {
  const result = rpcPayload.result as
    | {
        structuredContent?: { results?: unknown[] };
        content?: Array<{ type?: string; text?: string }>;
      }
    | undefined;

  const rawItems: Array<Record<string, unknown>> = [];
  if (Array.isArray(result?.structuredContent?.results)) {
    for (const r of result.structuredContent.results) {
      if (r && typeof r === 'object') rawItems.push(r as Record<string, unknown>);
    }
  }

  if (rawItems.length === 0 && Array.isArray(result?.content)) {
    for (const block of result.content) {
      if (block.type !== 'text' || !block.text) continue;
      try {
        const parsed = JSON.parse(block.text) as { results?: unknown[] } | unknown[];
        if (Array.isArray(parsed)) {
          for (const r of parsed) if (r && typeof r === 'object') rawItems.push(r as Record<string, unknown>);
        } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.results)) {
          for (const r of parsed.results) if (r && typeof r === 'object') rawItems.push(r as Record<string, unknown>);
        }
      } catch {
        // Fallback: extrai blocos com URL real em texto markdown
        const matches = Array.from(block.text.matchAll(/\[([^\]]{2,140})\]\((https?:\/\/[^\s)]+)\)/g));
        for (const m of matches) {
          const url = m[2].trim();
          if (isValidPublicSourceUrl(url)) {
            rawItems.push({ title: m[1].trim(), url, snippet: block.text.slice(0, 600) });
          }
        }
      }
    }
  }

  const out: EngineSearchResult[] = [];
  for (const r of rawItems) {
    const url = String(r.url || r.link || '').trim();
    if (!url || !isValidPublicSourceUrl(url)) continue;
    const title = String(r.title || '').trim();
    const excerpts = Array.isArray(r.excerpts)
      ? r.excerpts.map((e) => String(e || '')).join(' ')
      : '';
    const content = (excerpts || String(r.snippet || r.content || '')).trim();
    if (!title && !content) continue;
    out.push({ title, url, content, provider: 'parallel' });
  }
  return out;
}

export async function searchWithParallelMcp(
  objective: string,
  searchQueries: string[],
): Promise<EngineSearchResult[]> {
  const cfg = resolveParallelConfig();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (cfg.apiKey.length >= 8) {
    headers.Authorization = `Bearer ${cfg.apiKey}`;
  }

  // Remove aspas (restrição documentada pelo Parallel MCP) e mantém até 3 variações curtas
  const cleanQueries = searchQueries
    .map((q) => q.replace(/["“”]/g, '').trim().split(/\s+/).slice(0, 6).join(' '))
    .filter(Boolean)
    .slice(0, 3);

  const resp = await fetchWithTimeout(
    cfg.mcpUrl,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: {
          name: 'web_search',
          arguments: {
            objective,
            search_queries: cleanQueries,
            session_id: PARALLEL_SESSION_ID,
          },
        },
      }),
    },
    25_000,
  );

  const rawText = await resp.text();
  const rpc = parseMcpResponseBody(rawText);

  if (resp.status === 429 || (rpc && typeof rpc.error === 'object' && rpc.error && (rpc.error as { code?: number }).code === -32000)) {
    const rpcMsg =
      rpc && typeof rpc.error === 'object' && rpc.error
        ? String((rpc.error as { message?: string }).message || '')
        : '';
    throw new EngineLimitError(
      `Limite gratuito do Parallel MCP atingido (HTTP 429). Configure uma PARALLEL_API_KEY ou use Keenable Search.${rpcMsg ? ` (${rpcMsg.slice(0, 140)})` : ''}`,
      429,
    );
  }

  if (!resp.ok) {
    throw new Error(`Erro no Parallel MCP (HTTP ${resp.status}). ${rawText.slice(0, 160)}`);
  }

  if (!rpc) return [];
  if (rpc.error && typeof rpc.error === 'object') {
    const errMsg = String((rpc.error as { message?: string }).message || 'Erro JSON-RPC no Parallel MCP.');
    throw new Error(`Parallel MCP: ${errMsg}`);
  }

  return extractParallelResults(rpc);
}

// ============================================================================
// NVIDIA NIM (https://integrate.api.nvidia.com/v1) — Extração estruturada IA
// ============================================================================
export async function extractWithNvidia(
  rawResults: EngineSearchResult[],
  params: TavilySearchParams,
): Promise<{ items: EngineExtractedBiz[]; aiUsed: boolean; model: string }> {
  const cfg = resolveNvidiaConfig();
  if (cfg.apiKey.length < 10 || rawResults.length === 0) {
    return { items: [], aiUsed: false, model: cfg.model };
  }

  try {
    const packed = rawResults
      .filter((r) => isValidPublicSourceUrl(r.url || ''))
      .slice(0, 28)
      .map((r, idx) => ({
        source_index: idx,
        title: (r.title || '').slice(0, 140),
        url: r.url || '',
        snippet: (r.content || '').slice(0, 750),
      }));
    if (packed.length === 0) return { items: [], aiUsed: false, model: cfg.model };

    const resp = await fetchWithTimeout(
      `${cfg.baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.1,
          max_tokens: 2048,
          messages: [
            {
              role: 'system',
              content: [
                'Você é um extrator rigoroso de dados comerciais públicos do Brasil.',
                'Analise os resultados da pesquisa web e extraia APENAS empresas reais relacionadas ao nicho e cidade informados.',
                'Responda EXCLUSIVAMENTE com um array JSON válido (sem texto antes ou depois).',
                'Cada objeto deve conter exatamente as chaves:',
                'source_index (inteiro), company_name, phone, whatsapp, whatsapp_evidence, address, neighborhood, cep, official_website, instagram, facebook, activity_description.',
                'REGRAS INEGOCIÁVEIS:',
                '- NUNCA invente telefone, WhatsApp, endereço, CEP, site ou redes sociais.',
                '- Se não houver evidência clara no trecho, deixe o campo vazio ("").',
                '- NÃO confunda telefone de diretórios (iFood, GuiaMais, TripAdvisor, Apontador) com o telefone da empresa.',
                '- Só preencha whatsapp quando o texto mencionar explicitamente WhatsApp ou link wa.me/api.whatsapp.com.',
                '- Ignore listas ("As 10 melhores...") e páginas que não sejam uma empresa específica.',
              ].join('\n'),
            },
            {
              role: 'user',
              content: `Nicho: ${params.niche} | Subcategoria: ${params.subcategory || 'Geral'} | Cidade: ${params.city}/${params.state}\n\nResultados:\n${JSON.stringify(packed)}`,
            },
          ],
        }),
      },
      30_000,
    );

    if (!resp.ok) {
      console.error('NVIDIA NIM extração retornou HTTP:', resp.status);
      return { items: [], aiUsed: false, model: cfg.model };
    }

    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content || '';
    const parsed = extractJsonArray(content) as EngineExtractedBiz[];
    return { items: parsed, aiUsed: parsed.length > 0, model: cfg.model };
  } catch (err) {
    console.error('NVIDIA NIM indisponível na extração (fallback determinístico):', err);
    return { items: [], aiUsed: false, model: cfg.model };
  }
}

// ============================================================================
// HAL-X THX-01 (opcional) — Verificação calibrada real vs. genérico
// ============================================================================
export async function verifyBusinessWithHalx(input: {
  companyName: string;
  snippet: string;
  niche: string;
  city: string;
  state: string;
}): Promise<{ ok: boolean; probability: number | null }> {
  const cfg = resolveHalxConfig();
  if (cfg.apiKey.length < 8) return { ok: true, probability: null };

  try {
    const resp = await fetchWithTimeout(
      `${cfg.baseUrl}/v1/systemone`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'thx-01',
          state: `Empresa: ${input.companyName}\nCidade alvo: ${input.city}/${input.state}\nNicho alvo: ${input.niche}\nTrecho da fonte: ${input.snippet.slice(0, 600)}`,
          questions: {
            is_real_business: {
              type: 'noul',
              instructions:
                'This record describes a real specific local business matching the target niche and city (not a listicle, directory homepage, or fictional example).',
            },
          },
        }),
      },
      6_000,
    );
    if (!resp.ok) return { ok: true, probability: null };
    const json = (await resp.json()) as {
      answers?: { is_real_business?: { probability?: number; yes?: number; value?: number } };
      is_real_business?: { probability?: number; yes?: number; value?: number };
    };
    const ans = json.answers?.is_real_business || json.is_real_business;
    const p =
      typeof ans?.probability === 'number'
        ? ans.probability
        : typeof ans?.yes === 'number'
          ? ans.yes
          : typeof ans?.value === 'number'
            ? ans.value
            : null;
    if (p === null) return { ok: true, probability: null };
    return { ok: p >= 0.4, probability: p };
  } catch {
    return { ok: true, probability: null };
  }
}

// ============================================================================
// TESTES DE CONECTIVIDADE DOS MOTORES
// ============================================================================
export async function testProspectingEngine(
  target: 'keenable' | 'parallel' | 'openstreetmap' | 'nvidia' | 'halx',
): Promise<{ ok: boolean; message: string; latency_ms: number; results_count?: number }> {
  const start = Date.now();
  try {
    if (target === 'openstreetmap') {
      return await testFreeMapSources();
    }

    if (target === 'keenable') {
      const res = await searchWithKeenable('pizzaria São Paulo telefone', 2);
      return {
        ok: true,
        message: `Keenable Search operacional (${res.length} resultado(s) real(is), ${Date.now() - start} ms).`,
        latency_ms: Date.now() - start,
        results_count: res.length,
      };
    }

    if (target === 'parallel') {
      const res = await searchWithParallelMcp(
        'Encontrar pizzarias reais em São Paulo SP com telefone',
        ['pizzaria Sao Paulo SP telefone'],
      );
      return {
        ok: true,
        message: `Parallel MCP operacional (${res.length} resultado(s) real(is), ${Date.now() - start} ms).`,
        latency_ms: Date.now() - start,
        results_count: res.length,
      };
    }

    if (target === 'nvidia') {
      const cfg = resolveNvidiaConfig();
      if (cfg.apiKey.length < 10) {
        return {
          ok: false,
          message: 'Configure a chave NVIDIA_API_KEY antes de testar.',
          latency_ms: 0,
        };
      }
      const resp = await fetchWithTimeout(
        `${cfg.baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: cfg.model,
            max_tokens: 12,
            temperature: 0,
            messages: [{ role: 'user', content: 'Responda apenas OK.' }],
          }),
        },
        15_000,
      );
      const raw = await resp.text();
      if (!resp.ok) {
        return {
          ok: false,
          message: `Erro na API NVIDIA NIM (HTTP ${resp.status}): ${raw.slice(0, 180)}`,
          latency_ms: Date.now() - start,
        };
      }
      return {
        ok: true,
        message: `NVIDIA NIM conectado (${cfg.model}, ${Date.now() - start} ms).`,
        latency_ms: Date.now() - start,
      };
    }

    // halx
    const hCfg = resolveHalxConfig();
    if (hCfg.apiKey.length < 8) {
      return {
        ok: false,
        message: 'Configure a chave HALX_API_KEY antes de testar.',
        latency_ms: 0,
      };
    }
    const check = await verifyBusinessWithHalx({
      companyName: 'Pizzaria Exemplo Real SP',
      snippet: 'Pizzaria no bairro de Pinheiros em São Paulo, telefone (11) 3031-1234.',
      niche: 'Pizzaria',
      city: 'São Paulo',
      state: 'SP',
    });
    if (check.probability === null) {
      return {
        ok: false,
        message: 'HAL-X não retornou probabilidade calibrada. Verifique a chave HALX_API_KEY e URL base.',
        latency_ms: Date.now() - start,
      };
    }
    return {
      ok: true,
      message: `HAL-X THX-01 conectado (probabilidade: ${(check.probability * 100).toFixed(0)}%, ${Date.now() - start} ms).`,
      latency_ms: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Falha ao testar ${target}.`,
      latency_ms: Date.now() - start,
    };
  }
}
