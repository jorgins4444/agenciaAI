import crypto from 'node:crypto';
import type {
  Lead,
  TavilyCandidate,
  TavilySearchJob,
  TavilySearchParams,
  WebsiteStatus,
} from '../src/types/domain.ts';
import {
  DEFAULT_COMPANY_ID,
  computeOpportunityScore,
  loadDb,
  logActivity,
  persistDb,
} from './store.ts';
import {
  buildNicheQueries,
  classifyLeadDataQuality,
  normalizeBrazilianPhone,
} from './tavilyService.ts';

const DEFAULT_ZAI_BASE_URL = 'https://api.z.ai/api/paas/v4';
const DEFAULT_ZAI_MODEL = 'glm-4.5-air';
const DEFAULT_ZAI_SEARCH_ENGINE = 'search-prime';

const SOCIAL_OR_DIR_DOMAINS = [
  'instagram.com',
  'facebook.com',
  'tiktok.com',
  'linkedin.com',
  'tripadvisor.',
  'ifood.com.br',
  'apontador.com.br',
  'guiamais.com.br',
  'yelp.',
  'google.com/maps',
  'linktr.ee',
  'econodata.com.br',
  'cnpj.biz',
  'casadosdados.com.br',
  'telelistas.net',
];

interface ZaiSearchItem {
  title?: string;
  url?: string;
  link?: string;
  content?: string;
  media?: string;
  publish_date?: string;
}

interface NormalizedSearchResult {
  title: string;
  url: string;
  content: string;
}

interface ExtractedBiz {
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

class ZaiLimitError extends Error {
  status: number;
  constructor(message: string, status: number) {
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

export function sanitizeZaiBaseUrl(raw?: string): string {
  const candidate = (raw || '').trim().replace(/\/+$/, '') || DEFAULT_ZAI_BASE_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || isBlockedHostname(parsed.hostname)) {
      return DEFAULT_ZAI_BASE_URL;
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return DEFAULT_ZAI_BASE_URL;
  }
}

export function isValidZaiBaseUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' && !isBlockedHostname(parsed.hostname) && !parsed.hash && !parsed.search;
  } catch {
    return false;
  }
}

export function resolveZaiConfig() {
  const apiKey = (process.env.ZAI_API_KEY || '').trim();
  const baseUrl = sanitizeZaiBaseUrl(process.env.ZAI_BASE_URL);
  const model = (process.env.ZAI_MODEL || '').trim() || DEFAULT_ZAI_MODEL;
  const searchEngine = (process.env.ZAI_SEARCH_ENGINE || '').trim() || DEFAULT_ZAI_SEARCH_ENGINE;
  return { apiKey, baseUrl, model, searchEngine };
}

export function isZaiConfigured(): boolean {
  return resolveZaiConfig().apiKey.length >= 10;
}

export function getZaiPublicStatus() {
  const cfg = resolveZaiConfig();
  return {
    configured: cfg.apiKey.length >= 10,
    base_url: cfg.baseUrl,
    model: cfg.model,
    search_engine: cfg.searchEngine,
    masked_key:
      cfg.apiKey.length >= 10
        ? `${cfg.apiKey.slice(0, 4)}••••${cfg.apiKey.slice(-4)}`
        : '',
  };
}

function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

function isSocialOrDirectory(rawUrl: string): boolean {
  const lowered = rawUrl.toLowerCase();
  return SOCIAL_OR_DIR_DOMAINS.some((d) => lowered.includes(d));
}

function normalizeName(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(ltda|me|epp|eireli|restaurante|pizzaria|barbearia|hamburgueria|salao|de|da|do|das|dos)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function extractPhoneFallback(text: string): string {
  const match = text.match(/(?:\+?55\s?)?\(?[1-9]\d\)?\s?(?:9\d{4}|\d{4})[-\s]?\d{4}/);
  if (!match) return '';
  return normalizeBrazilianPhone(match[0]);
}

function extractCepFallback(text: string): string {
  const match = text.match(/\b\d{5}-\d{3}\b/);
  return match ? match[0] : '';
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

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseZaiErrorMessage(status: number, rawBody: string): string {
  let detail = '';
  try {
    const json = JSON.parse(rawBody) as { error?: { message?: string }; msg?: string; message?: string };
    detail = json?.error?.message || json?.msg || json?.message || '';
  } catch {
    detail = rawBody.slice(0, 180);
  }
  if (status === 401 || status === 403) {
    return `Chave da API Z.AI recusada ou sem permissão (HTTP ${status}).${detail ? ` ${detail}` : ''}`;
  }
  if (status === 429) {
    return `Limite de requisições ou saldo insuficiente na conta Z.AI (HTTP 429).${detail ? ` ${detail}` : ''}`;
  }
  return `Erro da API Z.AI (HTTP ${status}).${detail ? ` ${detail}` : ''}`;
}

function normalizeSearchItems(items: ZaiSearchItem[] | undefined): NormalizedSearchResult[] {
  if (!Array.isArray(items)) return [];
  const out: NormalizedSearchResult[] = [];
  for (const item of items) {
    const url = (item.link || item.url || '').trim();
    const title = (item.title || '').trim();
    const content = (item.content || '').trim();
    if (!url && !title && !content) continue;
    out.push({ title, url, content });
  }
  return out;
}

async function callZaiChatWebSearchFallback(
  query: string,
  maxResults: number,
  cfg: ReturnType<typeof resolveZaiConfig>,
): Promise<NormalizedSearchResult[]> {
  const resp = await fetchWithTimeout(
    `${cfg.baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content:
              'Busque empresas reais na web brasileira e responda de forma objetiva listando nome, endereço, telefone e site quando disponíveis.',
          },
          { role: 'user', content: query },
        ],
        tools: [
          {
            type: 'web_search',
            web_search: {
              enable: true,
              search_query: query,
              search_result: true,
              count: Math.min(20, Math.max(1, maxResults)),
            },
          },
        ],
      }),
    },
    30_000,
  );

  const rawText = await resp.text();
  if (!resp.ok) {
    const msg = parseZaiErrorMessage(resp.status, rawText);
    if (resp.status === 429) throw new ZaiLimitError(msg, 429);
    throw new Error(msg);
  }

  const json = JSON.parse(rawText) as {
    web_search?: ZaiSearchItem[];
    choices?: Array<{ message?: { content?: string } }>;
  };

  const directItems = normalizeSearchItems(json.web_search);
  if (directItems.length > 0) return directItems;

  const content = json.choices?.[0]?.message?.content?.trim() || '';
  if (content) {
    return [{ title: query, url: '', content }];
  }
  return [];
}

async function callZaiWebSearch(
  query: string,
  params: TavilySearchParams,
): Promise<{ results: NormalizedSearchResult[]; fromCache: boolean }> {
  const cfg = resolveZaiConfig();
  if (!cfg.apiKey) {
    throw new Error('Chave ZAI_API_KEY não configurada.');
  }

  const db = loadDb();
  const ttlMs = (db.tavily_settings?.cache_ttl_minutes ?? 15) * 60_000;
  const count = Math.min(30, Math.max(5, params.max_results * (params.search_depth === 'advanced' ? 2 : 1)));
  const cacheKey = crypto
    .createHash('sha256')
    .update(JSON.stringify({ provider: 'zai', baseUrl: cfg.baseUrl, engine: cfg.searchEngine, query, count }))
    .digest('hex');

  const cached = db.tavily_cache?.[cacheKey];
  if (ttlMs > 0 && cached && Date.now() - new Date(cached.created_at).getTime() < ttlMs) {
    return { results: cached.response as NormalizedSearchResult[], fromCache: true };
  }

  const resp = await fetchWithTimeout(
    `${cfg.baseUrl}/web_search`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
      },
      body: JSON.stringify({
        search_engine: cfg.searchEngine,
        search_query: query,
        count,
        query_rewrite: true,
      }),
    },
    25_000,
  );

  const rawText = await resp.text();
  let normalized: NormalizedSearchResult[] = [];

  if (resp.ok) {
    const json = JSON.parse(rawText) as { search_result?: ZaiSearchItem[]; results?: ZaiSearchItem[] };
    normalized = normalizeSearchItems(json.search_result || json.results);
  } else if (resp.status === 404 || resp.status === 400 || resp.status === 405) {
    // Fallback para planos Z.AI que expõem web_search apenas dentro de /chat/completions
    normalized = await callZaiChatWebSearchFallback(query, params.max_results, cfg);
  } else {
    const msg = parseZaiErrorMessage(resp.status, rawText);
    if (resp.status === 429) throw new ZaiLimitError(msg, 429);
    throw new Error(msg);
  }

  if (ttlMs > 0) {
    if (!db.tavily_cache) db.tavily_cache = {};
    db.tavily_cache[cacheKey] = { created_at: new Date().toISOString(), response: normalized };
    persistDb();
  }

  return { results: normalized, fromCache: false };
}

async function extractWithGlmZai(
  rawResults: NormalizedSearchResult[],
  params: TavilySearchParams,
): Promise<{ items: ExtractedBiz[]; aiUsed: boolean }> {
  const cfg = resolveZaiConfig();
  if (!cfg.apiKey || rawResults.length === 0) {
    return { items: [], aiUsed: false };
  }

  try {
    const packed = rawResults.slice(0, 30).map((r, idx) => ({
      source_index: idx,
      title: (r.title || '').slice(0, 140),
      url: r.url || '',
      snippet: (r.content || '').slice(0, 700),
    }));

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
          messages: [
            {
              role: 'system',
              content: [
                'Você é um extrator rigoroso de dados comerciais públicos em português brasileiro.',
                'Analise os resultados da pesquisa web e extraia APENAS empresas reais relacionadas ao nicho e cidade informados.',
                'Responda EXCLUSIVAMENTE com um array JSON válido (sem texto antes ou depois).',
                'Cada objeto deve seguir exatamente as chaves:',
                'source_index (inteiro), company_name, phone, whatsapp, whatsapp_evidence, address, neighborhood, cep, official_website, instagram, facebook, activity_description.',
                'REGRAS INEGOCIÁVEIS:',
                '- NUNCA invente telefone, WhatsApp, endereço, CEP ou redes sociais.',
                '- Se não houver evidência clara no texto, deixe o campo vazio ("").',
                '- NÃO confunda telefone de diretórios (iFood, GuiaMais, TripAdvisor, Apontador) com o telefone da empresa.',
                '- Só preencha whatsapp quando o texto mencionar explicitamente WhatsApp ou link wa.me/api.whatsapp.com da empresa.',
                '- Ignore artigos de lista ("As 10 melhores...") que não representem uma empresa específica.',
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
      console.error('GLM Z.AI extração retornou erro HTTP:', resp.status);
      return { items: [], aiUsed: false };
    }

    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content || '';
    const parsed = extractJsonArray(content) as ExtractedBiz[];
    return { items: parsed, aiUsed: parsed.length > 0 };
  } catch (err) {
    console.error('Fallback determinístico acionado (GLM Z.AI indisponível na extração):', err);
    return { items: [], aiUsed: false };
  }
}

function buildCandidatesFromZai(
  rawResults: NormalizedSearchResult[],
  extracted: ExtractedBiz[],
  params: TavilySearchParams,
  existingLeads: Lead[],
): TavilyCandidate[] {
  const now = new Date().toISOString();
  const useExtracted = extracted.length > 0;
  const rows: ExtractedBiz[] = useExtracted
    ? extracted
    : rawResults.map((r, idx) => {
        const text = `${r.title || ''} ${r.content || ''}`;
        const url = r.url || '';
        const social = isSocialOrDirectory(url);
        const hasWaMention = /whatsapp|wa\.me|zap/i.test(text);
        const phone = extractPhoneFallback(text);
        return {
          source_index: idx,
          company_name: (r.title || '').split(/\s[|\-–—]\s/)[0].replace(/\s*\(@[^)]+\)\s*/g, '').trim(),
          phone,
          whatsapp: hasWaMention ? phone : '',
          whatsapp_evidence: hasWaMention && phone ? 'Menção textual ao WhatsApp no trecho da fonte.' : '',
          address: '',
          neighborhood: '',
          cep: extractCepFallback(text),
          official_website: url && !social ? url : '',
          instagram: url.toLowerCase().includes('instagram.com') ? url : '',
          facebook: url.toLowerCase().includes('facebook.com') ? url : '',
          activity_description: (r.content || '').slice(0, 220),
        };
      });

  const seenNames = new Set<string>();
  const seenPhones = new Set<string>();
  const seenDomains = new Set<string>();
  const candidates: TavilyCandidate[] = [];

  for (const item of rows) {
    const src =
      Number.isInteger(item.source_index) && item.source_index >= 0 && item.source_index < rawResults.length
        ? rawResults[item.source_index]
        : null;
    if (!src) continue;
    const sourceUrl = src.url || '';
    const companyName = (item.company_name || '').trim().slice(0, 140);
    if (!companyName || companyName.length < 2) continue;

    const phone = normalizeBrazilianPhone(item.phone || '');
    const whatsapp = normalizeBrazilianPhone(item.whatsapp || '');
    const cleanSite = (item.official_website || '').trim();
    const instagram = (item.instagram || '').trim();
    const facebook = (item.facebook || '').trim();
    const domain = cleanSite && !isSocialOrDirectory(cleanSite) ? extractDomain(cleanSite) : '';
    const normName = normalizeName(companyName);

    const extId = `zai_${crypto
      .createHash('sha256')
      .update(`${normName}|${params.city.toLowerCase()}|${sourceUrl}`)
      .digest('hex')
      .slice(0, 16)}`;

    let dupInCrm = false;
    let dupReason = '';
    for (const l of existingLeads) {
      if (l.deleted_at) continue;
      if (l.source_external_id === extId) {
        dupInCrm = true;
        dupReason = 'Fonte já importada no CRM.';
        break;
      }
      if (phone && (normalizeBrazilianPhone(l.phone) === phone || normalizeBrazilianPhone(l.whatsapp) === phone)) {
        dupInCrm = true;
        dupReason = `Telefone já cadastrado em "${l.company_name}".`;
        break;
      }
      if (domain && l.current_website && extractDomain(l.current_website) === domain) {
        dupInCrm = true;
        dupReason = `Domínio já cadastrado em "${l.company_name}".`;
        break;
      }
      if (
        normName.length >= 4 &&
        normalizeName(l.company_name) === normName &&
        l.city.toLowerCase() === params.city.toLowerCase()
      ) {
        dupInCrm = true;
        dupReason = `Nome semelhante em ${l.city}.`;
        break;
      }
    }

    let dupInBatch = false;
    if ((normName.length >= 4 && seenNames.has(normName)) || (phone && seenPhones.has(phone)) || (domain && seenDomains.has(domain))) {
      dupInBatch = true;
      if (!dupReason) dupReason = 'Duplicado neste lote de pesquisa.';
    }
    if (normName.length >= 4) seenNames.add(normName);
    if (phone) seenPhones.add(phone);
    if (domain) seenDomains.add(domain);

    const websiteStatus: WebsiteStatus =
      cleanSite && !isSocialOrDirectory(cleanSite)
        ? 'confirmado_ativo'
        : instagram || facebook
          ? 'em_analise'
          : 'nao_verificado';

    const qualityInfo = classifyLeadDataQuality({
      company_name: companyName,
      phone,
      whatsapp,
      current_website: cleanSite,
      instagram,
      facebook,
      address: item.address || '',
    });

    const scored = computeOpportunityScore({
      current_website: cleanSite,
      website_status: websiteStatus,
      has_digital_menu: params.segment === 'food' ? false : null,
      phone,
      whatsapp,
      instagram,
      segment: params.segment,
      niche: params.niche,
    });

    const fieldSources: Record<string, string> = {};
    if (companyName) fieldSources.company_name = sourceUrl;
    if (phone) fieldSources.phone = sourceUrl;
    if (whatsapp) fieldSources.whatsapp = sourceUrl;
    if (cleanSite) fieldSources.current_website = sourceUrl;
    if (instagram) fieldSources.instagram = sourceUrl;
    if (item.address) fieldSources.address = sourceUrl;

    if (params.require_phone && !phone && !whatsapp) continue;
    if (params.require_website && !cleanSite) continue;
    if (params.require_instagram && !instagram) continue;

    candidates.push({
      temp_id: `cand-${crypto.randomUUID().slice(0, 8)}`,
      source_external_id: extId,
      company_name: companyName,
      phone,
      whatsapp,
      whatsapp_evidence: item.whatsapp_evidence || '',
      address: (item.address || '').trim(),
      neighborhood: (item.neighborhood || '').trim(),
      city: params.city.trim(),
      state: params.state.toUpperCase(),
      cep: (item.cep || '').trim(),
      current_website: cleanSite,
      website_status: websiteStatus,
      instagram,
      facebook,
      niche: params.niche,
      subcategory: params.subcategory,
      segment: params.segment,
      activity_description: (item.activity_description || '').trim().slice(0, 260),
      source_url: sourceUrl,
      collected_at: now,
      field_sources: fieldSources,
      data_quality: qualityInfo.quality,
      quality_reason: qualityInfo.reason,
      opportunity_score: scored.score,
      score_explanation: scored.explanation,
      duplicate_in_crm: dupInCrm,
      duplicate_in_batch: dupInBatch,
      duplicate_reason: dupReason,
      has_phone: Boolean(phone || whatsapp),
      has_website: Boolean(cleanSite),
    });
  }

  return candidates.slice(0, params.max_results);
}

function getTodayUsageCount(): number {
  const db = loadDb();
  const today = new Date().toISOString().slice(0, 10);
  return db.prospect_searches.filter(
    (s) => s.provider_used.includes('Z.AI') && s.created_at.slice(0, 10) === today && s.status !== 'erro',
  ).length;
}

function getMonthUsageCount(): number {
  const db = loadDb();
  const month = new Date().toISOString().slice(0, 7);
  return db.prospect_searches.filter(
    (s) => s.provider_used.includes('Z.AI') && s.created_at.slice(0, 7) === month && s.status !== 'erro',
  ).length;
}

export async function testZaiConnection(): Promise<{
  ok: boolean;
  message: string;
  latency_ms: number;
  model: string;
  search_engine: string;
  results_count: number;
}> {
  const cfg = resolveZaiConfig();
  if (!cfg.apiKey) {
    return {
      ok: false,
      message: 'Configure a chave ZAI_API_KEY antes de testar a conexão.',
      latency_ms: 0,
      model: cfg.model,
      search_engine: cfg.searchEngine,
      results_count: 0,
    };
  }
  const start = Date.now();
  try {
    const resp = await fetchWithTimeout(
      `${cfg.baseUrl}/web_search`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
        },
        body: JSON.stringify({
          search_engine: cfg.searchEngine,
          search_query: 'pizzaria São Paulo telefone',
          count: 1,
        }),
      },
      15_000,
    );
    const rawText = await resp.text();
    const latency = Date.now() - start;

    if (resp.ok) {
      const json = JSON.parse(rawText) as { search_result?: ZaiSearchItem[]; results?: ZaiSearchItem[] };
      const count = normalizeSearchItems(json.search_result || json.results).length;
      return {
        ok: true,
        message: `Conexão com GLM Z.AI Web Search validada (${latency} ms).`,
        latency_ms: latency,
        model: cfg.model,
        search_engine: cfg.searchEngine,
        results_count: count,
      };
    }

    if (resp.status === 404 || resp.status === 400 || resp.status === 405) {
      const fallbackResults = await callZaiChatWebSearchFallback('pizzaria São Paulo telefone', 1, cfg);
      const fbLatency = Date.now() - start;
      return {
        ok: true,
        message: `Conexão validada via Chat Completions + Web Search (${cfg.model}, ${fbLatency} ms).`,
        latency_ms: fbLatency,
        model: cfg.model,
        search_engine: 'chat-web-search',
        results_count: fallbackResults.length,
      };
    }

    return {
      ok: false,
      message: parseZaiErrorMessage(resp.status, rawText),
      latency_ms: latency,
      model: cfg.model,
      search_engine: cfg.searchEngine,
      results_count: 0,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Falha ao conectar com a API Z.AI.',
      latency_ms: Date.now() - start,
      model: cfg.model,
      search_engine: cfg.searchEngine,
      results_count: 0,
    };
  }
}

let activeZaiJobCount = 0;

async function executeZaiJob(job: TavilySearchJob, params: TavilySearchParams, actorName: string): Promise<void> {
  const db = loadDb();
  const maxConc = db.tavily_settings?.max_concurrent_jobs || 2;
  if (activeZaiJobCount >= maxConc) {
    await new Promise((r) => setTimeout(r, 1200));
  }
  activeZaiJobCount += 1;
  const cfg = resolveZaiConfig();

  try {
    job.status = 'pesquisando';
    job.progress_message = `Consultando GLM Z.AI (${job.queries_used.length} variações · ${cfg.searchEngine})...`;
    persistDb();

    const rawMap = new Map<string, NormalizedSearchResult>();
    const rawList: NormalizedSearchResult[] = [];
    let anyCache = false;

    for (let i = 0; i < job.queries_used.length; i++) {
      const q = job.queries_used[i];
      job.progress_message = `Executando consulta ${i + 1} de ${job.queries_used.length} no GLM Z.AI...`;
      persistDb();

      const res = await callZaiWebSearch(q, params);
      if (res.fromCache) anyCache = true;
      for (const r of res.results) {
        if (r.url) {
          if (!rawMap.has(r.url)) {
            rawMap.set(r.url, r);
            rawList.push(r);
          }
        } else {
          rawList.push(r);
        }
      }
    }

    job.from_cache = anyCache;
    job.credits_reported = null;
    job.status = 'extraindo';
    job.progress_message = `Extraindo e estruturando ${rawList.length} fontes com ${cfg.model}...`;
    persistDb();

    const { items: extracted, aiUsed } = await extractWithGlmZai(rawList, params);
    const candidates = buildCandidatesFromZai(rawList, extracted, params, db.leads);

    job.candidates = candidates;
    job.results_found = candidates.length;
    job.ai_extraction_used = aiUsed;
    job.status = 'concluido';
    job.progress_message = `Concluído via GLM Z.AI: ${candidates.length} empresas prontas para revisão.`;
    job.finished_at = new Date().toISOString();

    db.prospect_searches.unshift({
      id: job.id,
      state: params.state.toUpperCase(),
      city: params.city,
      neighborhood: '',
      niche: params.niche,
      subcategory: params.subcategory,
      radius_km: 0,
      search_depth: params.search_depth,
      results_count: candidates.length,
      imported_count: 0,
      credits_reported: null,
      status: 'concluido',
      provider_used: anyCache ? `GLM Z.AI (${cfg.model} · cache)` : `GLM Z.AI (${cfg.model})`,
      queries_used: job.queries_used,
      created_at: job.created_at,
    });
    persistDb();
    logActivity(
      'prospecting',
      job.id,
      'zai_busca',
      `Prospecção GLM Z.AI concluída: ${params.niche} em ${params.city}/${params.state} (${candidates.length} empresas)`,
      actorName,
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erro desconhecido na prospecção GLM Z.AI.';
    job.status = err instanceof ZaiLimitError ? 'limite_atingido' : 'erro';
    job.error_message = msg;
    job.progress_message = err instanceof ZaiLimitError ? 'Limite atingido na conta Z.AI' : 'Falha na consulta Z.AI';
    job.finished_at = new Date().toISOString();

    db.prospect_searches.unshift({
      id: job.id,
      state: params.state.toUpperCase(),
      city: params.city,
      neighborhood: '',
      niche: params.niche,
      subcategory: params.subcategory,
      radius_km: 0,
      search_depth: params.search_depth,
      results_count: 0,
      imported_count: 0,
      credits_reported: null,
      status: err instanceof ZaiLimitError ? 'limite_atingido' : 'erro',
      error_message: msg,
      provider_used: `GLM Z.AI (${cfg.model})`,
      queries_used: job.queries_used,
      created_at: job.created_at,
    });
    persistDb();
    logActivity('prospecting', job.id, 'zai_erro', `Erro na prospecção GLM Z.AI: ${msg}`, actorName);
  } finally {
    activeZaiJobCount = Math.max(0, activeZaiJobCount - 1);
  }
}

export async function runZaiJob(params: TavilySearchParams, actorName: string): Promise<TavilySearchJob> {
  const job = createZaiJobRecord(params);
  if (job.status === 'erro' || job.status === 'limite_atingido') return job;
  await executeZaiJob(job, params, actorName);
  return job;
}

export function enqueueZaiJob(params: TavilySearchParams, actorName: string): TavilySearchJob {
  const job = createZaiJobRecord(params);
  if (job.status === 'erro' || job.status === 'limite_atingido') return job;
  setImmediate(() => {
    void executeZaiJob(job, params, actorName);
  });
  return job;
}

function createZaiJobRecord(params: TavilySearchParams): TavilySearchJob {
  const db = loadDb();
  if (!db.tavily_jobs) db.tavily_jobs = [];
  const settings = db.tavily_settings || {
    max_searches_per_day: 30,
    max_searches_per_month: 400,
    cache_ttl_minutes: 15,
    max_concurrent_jobs: 2,
    stop_on_limit_error: true,
  };

  const todayCount = getTodayUsageCount();
  const monthCount = getMonthUsageCount();
  const cfg = resolveZaiConfig();

  const job: TavilySearchJob = {
    id: `job-${crypto.randomUUID().slice(0, 8)}`,
    status: 'enfileirado',
    params,
    queries_used: buildNicheQueries(params),
    progress_message: 'Preparando consultas para GLM Z.AI...',
    results_found: 0,
    candidates: [],
    imported_count: 0,
    credits_reported: null,
    from_cache: false,
    ai_extraction_used: false,
    error_message: null,
    created_at: new Date().toISOString(),
    finished_at: null,
  };

  if (!cfg.apiKey) {
    job.status = 'erro';
    job.error_message =
      'Nenhuma chave ZAI_API_KEY está configurada. Informe sua chave na aba "Configuração Z.AI" ou em Configurações → Variáveis de ambiente.';
    job.progress_message = 'ZAI_API_KEY não configurada';
    job.finished_at = new Date().toISOString();
    db.tavily_jobs.unshift(job);
    db.prospect_searches.unshift({
      id: `srch-${crypto.randomUUID().slice(0, 8)}`,
      state: params.state.toUpperCase(),
      city: params.city,
      neighborhood: '',
      niche: params.niche,
      subcategory: params.subcategory,
      radius_km: 0,
      search_depth: params.search_depth,
      results_count: 0,
      imported_count: 0,
      credits_reported: null,
      status: 'erro',
      error_message: job.error_message,
      provider_used: `GLM Z.AI (${cfg.model})`,
      queries_used: job.queries_used,
      created_at: job.created_at,
    });
    persistDb();
    return job;
  }

  if (todayCount >= settings.max_searches_per_day || monthCount >= settings.max_searches_per_month) {
    job.status = 'limite_atingido';
    job.error_message = `Limite de pesquisas atingido (${todayCount}/${settings.max_searches_per_day} hoje · ${monthCount}/${settings.max_searches_per_month} no mês). Ajuste o limite no painel de controle ou aguarde a renovação.`;
    job.progress_message = 'Interrompido pelo limite configurado';
    job.finished_at = new Date().toISOString();
    db.tavily_jobs.unshift(job);
    persistDb();
    return job;
  }

  db.tavily_jobs.unshift(job);
  if (db.tavily_jobs.length > 30) db.tavily_jobs = db.tavily_jobs.slice(0, 30);
  persistDb();
  return job;
}

export { DEFAULT_COMPANY_ID };
