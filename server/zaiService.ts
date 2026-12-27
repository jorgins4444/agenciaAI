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
  buildDetailedProspectingQueries,
  buildNicheQueries,
  classifyLeadDataQuality,
  normalizeBrazilianPhone,
} from './tavilyService.ts';
import {
  cleanCompanyNameForCity,
  findDuplicateLeadConflict,
  formatDuplicateReasonLabel,
  getNormalizedLeadPhoneKeys,
  isValidPublicSourceUrl,
  normalizeLeadNameKey,
  verifyRealCandidateInput,
} from './leadVerifier.ts';
import { searchAllFreeMapSources } from './freeSourcesService.ts';
import {
  expandAndEnrichPublicPages,
  extractCleanBrazilianPhones,
  extractValidCnpjs,
  isDirectoryOrListPage,
  type DeepExtractedBusiness,
  type DeepExtractionSummary,
} from './publicPageExtractor.ts';
import {
  EngineLimitError,
  extractWithNvidia,
  isHalxConfigured,
  isNvidiaConfigured,
  resolveNvidiaConfig,
  searchWithKeenable,
  searchWithParallelMcp,
  verifyBusinessWithHalx,
  type EngineSearchResult,
} from './prospectingEngines.ts';
import { discoverBusinessDigitalPresence } from './brandEnrichmentService.ts';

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

function extractPhoneFallback(text: string, stateUf?: string, sourceCnpj?: string): string {
  const phones = extractCleanBrazilianPhones(text || '', stateUf, sourceCnpj);
  return phones[0] || '';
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
    // Exige URL pública verificada: jamais aceitar texto solto sem fonte real
    if (!url || !isValidPublicSourceUrl(url)) continue;
    if (!title && !content) continue;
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
              count: maxResults <= 0 ? 20 : Math.min(20, Math.max(1, maxResults)),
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

  // Bloqueado intencionalmente: sem URLs reais retornadas pela busca web, jamais converter texto do LLM em leads.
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
  const isUnlimited = params.max_results <= 0;
  const count = isUnlimited
    ? 50
    : Math.min(50, Math.max(30, params.max_results * (params.search_depth === 'advanced' ? 2 : 1)));
  const cacheKey = crypto
    .createHash('sha256')
    .update(JSON.stringify({ provider: 'zai', baseUrl: cfg.baseUrl, engine: cfg.searchEngine, query, count }))
    .digest('hex');

  const cached = db.tavily_cache?.[cacheKey];
  if (ttlMs > 0 && cached && Date.now() - new Date(cached.created_at).getTime() < ttlMs) {
    const cachedList = Array.isArray(cached.response) ? (cached.response as NormalizedSearchResult[]) : [];
    const safeCached = cachedList.filter((r) => isValidPublicSourceUrl(r?.url || ''));
    return { results: safeCached, fromCache: true };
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
    const packed = rawResults
      .filter((r) => isValidPublicSourceUrl(r.url || ''))
      .slice(0, 30)
      .map((r, idx) => ({
        source_index: idx,
        title: (r.title || '').slice(0, 140),
        url: r.url || '',
        snippet: (r.content || '').slice(0, 700),
      }));
    if (packed.length === 0) return { items: [], aiUsed: false };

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
                '- Em company_name, informe APENAS o nome comercial da empresa, SEM anexar o nome da cidade ou UF (ex.: "Salão Beauty Mais", nunca "Salão Beauty Mais Imperatriz" ou "Salão Beauty Mais - Imperatriz/MA").',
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

export function buildCandidatesFromZai(
  rawResults: NormalizedSearchResult[],
  extracted: ExtractedBiz[],
  params: TavilySearchParams,
  existingLeads: Lead[],
  sourcePrefix: 'keenable' | 'parallel' | 'zai' = 'zai',
): { candidates: TavilyCandidate[]; rejectedCount: number } {
  const now = new Date().toISOString();
  const safeRaw = rawResults.filter((r) => isValidPublicSourceUrl(r.url || ''));
  const useExtracted = extracted.length > 0;
  const rows: ExtractedBiz[] = useExtracted
    ? extracted
    : safeRaw
        .filter((r) => !isDirectoryOrListPage(r.url || '', r.title || '', r.content || ''))
        .map((r, idx) => {
          const text = `${r.title || ''} ${r.content || ''}`;
          const url = r.url || '';
          const social = isSocialOrDirectory(url);
          const hasWaMention = /whatsapp|wa\.me|zap/i.test(text);
          const cnpjInSource = extractValidCnpjs(`${url} ${text}`)[0] || '';
          const phone = extractPhoneFallback(text, params.state, cnpjInSource);
          return {
            source_index: idx,
            company_name: cleanCompanyNameForCity(
              (r.title || '').split(/\s[|\-–—]\s/)[0].replace(/\s*\(@[^)]+\)\s*/g, '').trim(),
              params.city,
              params.state,
            ),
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

  const nonDirRaw = safeRaw.filter((r) => !isDirectoryOrListPage(r.url || '', r.title || '', r.content || ''));
  const sourceList = useExtracted ? safeRaw : nonDirRaw;

  const seenNames = new Set<string>();
  const seenPhones = new Set<string>();
  const seenDomains = new Set<string>();
  const candidates: TavilyCandidate[] = [];
  let rejectedCount = 0;

  for (const item of rows) {
    const src =
      Number.isInteger(item.source_index) && item.source_index >= 0 && item.source_index < sourceList.length
        ? sourceList[item.source_index]
        : null;
    if (!src) {
      rejectedCount += 1;
      continue;
    }
    if (isDirectoryOrListPage(src.url || '', src.title || '', src.content || '')) {
      rejectedCount += 1;
      continue;
    }
    const sourceCnpj = extractValidCnpjs(`${src.url || ''} ${src.title || ''} ${src.content || ''}`)[0] || '';
    const verified = verifyRealCandidateInput({
      company_name: item.company_name || '',
      source_url: src.url || '',
      phone: item.phone || '',
      whatsapp: item.whatsapp || '',
      current_website: item.official_website || '',
      instagram: item.instagram || '',
      facebook: item.facebook || '',
      city: params.city,
      state: params.state,
      source_cnpj: sourceCnpj,
    });
    if (!verified.ok) {
      rejectedCount += 1;
      continue;
    }

    const {
      company_name: companyName,
      source_url: sourceUrl,
      phone,
      whatsapp,
      current_website: cleanSite,
      instagram,
      facebook,
    } = verified;
    const domain = cleanSite && !isSocialOrDirectory(cleanSite) ? extractDomain(cleanSite) : '';
    const normName = normalizeName(companyName);

    const extId = `${sourcePrefix}_${crypto
      .createHash('sha256')
      .update(`${normName}|${params.city.toLowerCase()}|${sourceUrl}`)
      .digest('hex')
      .slice(0, 16)}`;

    let dupInCrm = false;
    let dupReason = '';
    const crmConflict = findDuplicateLeadConflict(
      {
        company_name: companyName,
        phone,
        whatsapp,
        source_external_id: extId,
      },
      existingLeads,
    );
    if (crmConflict) {
      dupInCrm = true;
      dupReason = `Duplicado (${crmConflict.reasons.map(formatDuplicateReasonLabel).join(', ')}) em "${crmConflict.lead.company_name}".`;
    } else if (domain) {
      const domainMatch = existingLeads.find(
        (l) => !l.deleted_at && l.current_website && extractDomain(l.current_website) === domain,
      );
      if (domainMatch) {
        dupInCrm = true;
        dupReason = `Domínio já cadastrado em "${domainMatch.company_name}".`;
      }
    }

    const candNameKey = normalizeLeadNameKey(companyName);
    const candPhoneKeys = getNormalizedLeadPhoneKeys({ phone, whatsapp });
    let dupInBatch = false;
    if (
      (candNameKey.length >= 2 && seenNames.has(candNameKey)) ||
      candPhoneKeys.some((k) => seenPhones.has(k)) ||
      (domain && seenDomains.has(domain))
    ) {
      dupInBatch = true;
      if (!dupReason) dupReason = 'Duplicado neste lote de pesquisa.';
    }
    if (candNameKey.length >= 2) seenNames.add(candNameKey);
    for (const k of candPhoneKeys) seenPhones.add(k);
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
      has_instagram: Boolean(instagram),
    });
  }

  return {
    candidates: params.max_results > 0 ? candidates.slice(0, params.max_results) : candidates,
    rejectedCount,
  };
}

function buildCandidatesFromDeepExtraction(
  deepItems: DeepExtractedBusiness[],
  params: TavilySearchParams,
  existingLeads: Lead[],
  sourcePrefix: 'keenable' | 'parallel' | 'zai' | 'osm' = 'keenable',
): { candidates: TavilyCandidate[]; rejectedCount: number } {
  const now = new Date().toISOString();
  const candidates: TavilyCandidate[] = [];
  let rejectedCount = 0;

  for (const item of deepItems) {
    const verified = verifyRealCandidateInput({
      company_name: item.company_name,
      source_url: item.source_url,
      phone: item.phone,
      whatsapp: item.whatsapp,
      current_website: item.official_website,
      instagram: item.instagram,
      facebook: item.facebook,
      city: params.city,
      state: params.state,
      source_cnpj: item.cnpj,
      skipBareCityStrip: item.origin_kind === 'brasilapi_cnpj',
    });
    if (!verified.ok) {
      rejectedCount += 1;
      continue;
    }

    const {
      company_name: companyName,
      source_url: sourceUrl,
      phone,
      whatsapp,
      current_website: cleanSite,
      instagram,
      facebook,
    } = verified;

    if (params.require_phone && !phone && !whatsapp) continue;
    if (params.require_website && !cleanSite) continue;
    if (params.require_instagram && !instagram) continue;

    const domain = cleanSite && !isSocialOrDirectory(cleanSite) ? extractDomain(cleanSite) : '';
    const normName = normalizeName(companyName);
    const extId = item.cnpj
      ? `${sourcePrefix}_cnpj_${item.cnpj}`
      : `${sourcePrefix}_${crypto
          .createHash('sha256')
          .update(`${normName}|${params.city.toLowerCase()}|${sourceUrl}`)
          .digest('hex')
          .slice(0, 16)}`;

    let dupInCrm = false;
    let dupReason = '';
    const crmConflict = findDuplicateLeadConflict(
      {
        company_name: companyName,
        phone,
        whatsapp,
        email: item.email || '',
        source_external_id: extId,
      },
      existingLeads,
    );
    if (crmConflict) {
      dupInCrm = true;
      dupReason = `Duplicado (${crmConflict.reasons.map(formatDuplicateReasonLabel).join(', ')}) em "${crmConflict.lead.company_name}".`;
    } else if (domain) {
      const domainMatch = existingLeads.find(
        (l) => !l.deleted_at && l.current_website && extractDomain(l.current_website) === domain,
      );
      if (domainMatch) {
        dupInCrm = true;
        dupReason = `Domínio já cadastrado em "${domainMatch.company_name}".`;
      }
    }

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
    if (phone) fieldSources.phone = item.origin_kind === 'brasilapi_cnpj' && item.cnpj ? `https://brasilapi.com.br/api/cnpj/v1/${item.cnpj}` : sourceUrl;
    if (whatsapp) fieldSources.whatsapp = sourceUrl;
    if (item.email) fieldSources.email = item.origin_kind === 'brasilapi_cnpj' && item.cnpj ? `https://brasilapi.com.br/api/cnpj/v1/${item.cnpj}` : sourceUrl;
    if (cleanSite) fieldSources.current_website = sourceUrl;
    if (instagram) fieldSources.instagram = sourceUrl;
    if (item.address) fieldSources.address = item.origin_kind === 'brasilapi_cnpj' && item.cnpj ? `https://brasilapi.com.br/api/cnpj/v1/${item.cnpj}` : sourceUrl;

    candidates.push({
      temp_id: `cand-${crypto.randomUUID().slice(0, 8)}`,
      source_external_id: extId,
      company_name: companyName,
      phone,
      whatsapp,
      whatsapp_evidence: item.whatsapp_evidence || '',
      email: item.email || '',
      cnpj: item.cnpj || '',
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
      quality_reason:
        item.origin_kind === 'brasilapi_cnpj' && phone
          ? 'Dados oficiais confirmados na Receita Federal (CNPJ ativo).'
          : qualityInfo.reason,
      opportunity_score: scored.score,
      score_explanation: scored.explanation,
      duplicate_in_crm: dupInCrm,
      duplicate_in_batch: false,
      duplicate_reason: dupReason,
      has_phone: Boolean(phone || whatsapp),
      has_website: Boolean(cleanSite),
      has_instagram: Boolean(instagram),
    });
  }

  return { candidates, rejectedCount };
}

function resolveRequestedEngine(
  params: TavilySearchParams,
): 'keenable' | 'parallel' | 'openstreetmap' | 'hybrid' | 'zai' {
  if (
    params.engine === 'keenable' ||
    params.engine === 'parallel' ||
    params.engine === 'openstreetmap' ||
    params.engine === 'hybrid' ||
    params.engine === 'zai'
  ) {
    return params.engine;
  }
  return 'keenable';
}

function candidateCompletenessScore(c: TavilyCandidate): number {
  let s = 0;
  if (c.cnpj) s += 4;
  if (c.phone) s += 3;
  if (c.whatsapp) s += 3;
  if (c.email) s += 2;
  if (c.address) s += 2;
  if (c.current_website) s += 2;
  if (c.instagram) s += 1;
  return s;
}

function mergeCandidatesDedup(lists: TavilyCandidate[][], maxResults: number): TavilyCandidate[] {
  const byKey = new Map<string, number>();
  const merged: TavilyCandidate[] = [];

  for (const list of lists) {
    for (const c of list) {
      const cnpj = (c.cnpj || '').replace(/\D/g, '');
      const normName = normalizeName(c.company_name);
      const phone = normalizeBrazilianPhone(c.phone || c.whatsapp || '');
      const domain =
        c.current_website && !isSocialOrDirectory(c.current_website)
          ? extractDomain(c.current_website)
          : '';

      const keys = [
        cnpj ? `cnpj:${cnpj}` : '',
        normName.length >= 4 ? `name:${normName}` : '',
        phone ? `phone:${phone}` : '',
        domain ? `domain:${domain}` : '',
      ].filter(Boolean);

      let existingIdx: number | undefined;
      for (const k of keys) {
        if (byKey.has(k)) {
          existingIdx = byKey.get(k);
          break;
        }
      }

      if (existingIdx !== undefined) {
        // Mantém o registro mais completo e preenche campos faltantes do duplicado
        const prev = merged[existingIdx];
        const enriched: TavilyCandidate = {
          ...prev,
          phone: prev.phone || c.phone,
          whatsapp: prev.whatsapp || c.whatsapp,
          whatsapp_evidence: prev.whatsapp_evidence || c.whatsapp_evidence,
          email: prev.email || c.email,
          cnpj: prev.cnpj || c.cnpj,
          address: prev.address || c.address,
          neighborhood: prev.neighborhood || c.neighborhood,
          cep: prev.cep || c.cep,
          current_website: prev.current_website || c.current_website,
          instagram: prev.instagram || c.instagram,
          facebook: prev.facebook || c.facebook,
          has_phone: Boolean(prev.phone || prev.whatsapp || c.phone || c.whatsapp),
          has_website: Boolean(prev.current_website || c.current_website),
        };
        if (candidateCompletenessScore(c) > candidateCompletenessScore(prev)) {
          merged[existingIdx] = {
            ...c,
            phone: c.phone || prev.phone,
            whatsapp: c.whatsapp || prev.whatsapp,
            email: c.email || prev.email,
            cnpj: c.cnpj || prev.cnpj,
            address: c.address || prev.address,
            neighborhood: c.neighborhood || prev.neighborhood,
            cep: c.cep || prev.cep,
            current_website: c.current_website || prev.current_website,
            instagram: c.instagram || prev.instagram,
            facebook: c.facebook || prev.facebook,
            has_phone: Boolean(c.phone || c.whatsapp || prev.phone || prev.whatsapp),
            has_website: Boolean(c.current_website || prev.current_website),
          };
        } else {
          merged[existingIdx] = enriched;
        }
        for (const k of keys) byKey.set(k, existingIdx);
        continue;
      }

      const idx = merged.length;
      merged.push(c);
      for (const k of keys) byKey.set(k, idx);
    }
  }

  // Ordena priorizando registros com telefone/WhatsApp, CNPJ oficial e mais dados
  merged.sort((a, b) => candidateCompletenessScore(b) - candidateCompletenessScore(a));
  return maxResults > 0 ? merged.slice(0, maxResults) : merged;
}

function isCountedSearchProvider(providerUsed: string): boolean {
  return /Keenable|Parallel|Z\.AI|Combinado/i.test(providerUsed || '');
}

function getTodayUsageCount(): number {
  const db = loadDb();
  const today = new Date().toISOString().slice(0, 10);
  return db.prospect_searches.filter(
    (s) => isCountedSearchProvider(s.provider_used) && s.created_at.slice(0, 10) === today && s.status !== 'erro',
  ).length;
}

function getMonthUsageCount(): number {
  const db = loadDb();
  const month = new Date().toISOString().slice(0, 7);
  return db.prospect_searches.filter(
    (s) => isCountedSearchProvider(s.provider_used) && s.created_at.slice(0, 7) === month && s.status !== 'erro',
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

async function extractStructuredResults(
  rawResults: EngineSearchResult[],
  params: TavilySearchParams,
  job: TavilySearchJob,
): Promise<{ items: ExtractedBiz[]; aiUsed: boolean; extractorLabel: string }> {
  if (rawResults.length === 0) {
    return { items: [], aiUsed: false, extractorLabel: 'nenhum' };
  }

  if (isNvidiaConfigured()) {
    const nCfg = resolveNvidiaConfig();
    job.progress_message = `Extraindo empresas reais com NVIDIA (${nCfg.model})...`;
    persistDb();
    const nRes = await extractWithNvidia(rawResults, params);
    if (nRes.aiUsed) {
      return { items: nRes.items, aiUsed: true, extractorLabel: `NVIDIA (${nRes.model})` };
    }
  }

  if (isZaiConfigured()) {
    const zCfg = resolveZaiConfig();
    job.progress_message = `Extraindo empresas reais com GLM Z.AI (${zCfg.model})...`;
    persistDb();
    const zRes = await extractWithGlmZai(rawResults, params);
    if (zRes.aiUsed) {
      return { items: zRes.items, aiUsed: true, extractorLabel: `GLM Z.AI (${zCfg.model})` };
    }
  }

  return { items: [], aiUsed: false, extractorLabel: 'Extrator determinístico' };
}

async function runHalxFilter(
  candidates: TavilyCandidate[],
  params: TavilySearchParams,
): Promise<{ candidates: TavilyCandidate[]; halxRejected: number }> {
  if (!isHalxConfigured() || candidates.length === 0) {
    return { candidates, halxRejected: 0 };
  }
  const kept: TavilyCandidate[] = [];
  let halxRejected = 0;
  for (const c of candidates) {
    const check = await verifyBusinessWithHalx({
      companyName: c.company_name,
      snippet: c.activity_description || `${c.company_name} ${c.address}`,
      niche: params.niche,
      city: params.city,
      state: params.state,
    });
    if (check.ok) kept.push(c);
    else halxRejected += 1;
  }
  return { candidates: kept, halxRejected };
}

interface FlowExecutionResult {
  candidates: TavilyCandidate[];
  rejectedCount: number;
  aiUsed: boolean;
  extractorLabel: string;
  queriesUsed: string[];
  anyCache?: boolean;
  deepSummary: DeepExtractionSummary;
}

async function processRawResultsWithDeepExtraction(
  rawList: EngineSearchResult[],
  params: TavilySearchParams,
  job: TavilySearchJob,
  dbLeads: Lead[],
  sourcePrefix: 'keenable' | 'parallel' | 'zai',
): Promise<{
  candidates: TavilyCandidate[];
  rejectedCount: number;
  aiUsed: boolean;
  extractorLabel: string;
  deepSummary: DeepExtractionSummary;
}> {
  job.status = 'extraindo';
  persistDb();

  // 1. Extrai dados diretamente dos sites públicos, listas/diretórios e enriquece CNPJs via Receita Federal
  const deepSummary = await expandAndEnrichPublicPages(rawList, params, (msg) => {
    job.progress_message = msg;
    persistDb();
  });

  const deepBuilt = buildCandidatesFromDeepExtraction(
    deepSummary.businesses,
    params,
    dbLeads,
    sourcePrefix,
  );

  // 2. Executa também extração via IA (NVIDIA / GLM Z.AI) ou determinística nos resultados individuais
  const ext = await extractStructuredResults(rawList, params, job);
  const searchBuilt = buildCandidatesFromZai(rawList, ext.items, params, dbLeads, sourcePrefix);

  const merged = mergeCandidatesDedup(
    [deepBuilt.candidates, searchBuilt.candidates],
    params.max_results,
  );

  return {
    candidates: merged,
    rejectedCount: deepBuilt.rejectedCount + searchBuilt.rejectedCount,
    aiUsed: ext.aiUsed,
    extractorLabel: ext.extractorLabel,
    deepSummary,
  };
}

async function runKeenableSearchFlow(
  params: TavilySearchParams,
  job: TavilySearchJob,
  dbLeads: Lead[],
): Promise<FlowExecutionResult> {
  const queries = buildDetailedProspectingQueries(params);
  const rawMap = new Map<string, EngineSearchResult>();
  const rawList: EngineSearchResult[] = [];
  const perQuery = params.max_results <= 0 ? 20 : Math.min(20, Math.max(15, params.max_results));

  for (let i = 0; i < queries.length; i++) {
    job.progress_message = `Consultando Keenable Search (${i + 1}/${queries.length})...`;
    persistDb();
    const res = await searchWithKeenable(queries[i], perQuery);
    for (const r of res) {
      if (!rawMap.has(r.url)) {
        rawMap.set(r.url, r);
        rawList.push(r);
      }
    }
  }

  const processed = await processRawResultsWithDeepExtraction(
    rawList,
    params,
    job,
    dbLeads,
    'keenable',
  );
  return { ...processed, queriesUsed: queries };
}

async function runParallelSearchFlow(
  params: TavilySearchParams,
  job: TavilySearchJob,
  dbLeads: Lead[],
): Promise<FlowExecutionResult> {
  const queries = [
    `${params.niche} ${params.city} ${params.state.toUpperCase()} telefone`,
    `${params.niche} ${params.city} ${params.state.toUpperCase()} CNPJ endereço`,
    `${params.niche} ${params.city} ${params.state.toUpperCase()} whatsapp`,
  ];
  const objective = `Encontrar o máximo de empresas reais do nicho ${params.niche}${params.subcategory ? ` (${params.subcategory})` : ''} em ${params.city}/${params.state.toUpperCase()} com CNPJ, telefone, WhatsApp, endereço ou site oficial.`;

  job.progress_message = 'Consultando Parallel MCP (search.parallel.ai/mcp)...';
  persistDb();
  const rawList = await searchWithParallelMcp(objective, queries);

  const processed = await processRawResultsWithDeepExtraction(
    rawList,
    params,
    job,
    dbLeads,
    'parallel',
  );
  return { ...processed, queriesUsed: queries };
}

async function runOpenStreetMapSearchFlow(
  params: TavilySearchParams,
  job: TavilySearchJob,
  dbLeads: Lead[],
): Promise<FlowExecutionResult> {
  const osmRes = await searchAllFreeMapSources(params, (msg) => {
    job.progress_message = msg;
    persistDb();
  });

  const built = buildCandidatesFromDeepExtraction(osmRes.businesses, params, dbLeads, 'osm');
  const merged = mergeCandidatesDedup([built.candidates], params.max_results);

  return {
    candidates: merged,
    rejectedCount: built.rejectedCount,
    aiUsed: false,
    extractorLabel: 'OpenStreetMap (Overpass + Nominatim + Photon)',
    queriesUsed: osmRes.queriesUsed,
    deepSummary: {
      businesses: osmRes.businesses,
      pagesFetched:
        (osmRes.sourcesStats.overpass > 0 ? 1 : 0) +
        (osmRes.sourcesStats.nominatim > 0 ? 1 : 0) +
        (osmRes.sourcesStats.photon > 0 ? 1 : 0),
      cnpjsFound: 0,
      cnpjsEnriched: 0,
      directoryPagesExpanded: 0,
      paywallNotices: [],
    },
  };
}

async function runZaiOnlySearch(
  params: TavilySearchParams,
  job: TavilySearchJob,
  cfg: ReturnType<typeof resolveZaiConfig>,
): Promise<FlowExecutionResult> {
  const db = loadDb();
  const zaiQueries = buildDetailedProspectingQueries(params);
  const rawMap = new Map<string, EngineSearchResult>();
  const rawList: EngineSearchResult[] = [];
  let anyCache = false;

  for (let i = 0; i < zaiQueries.length; i++) {
    const q = zaiQueries[i];
    job.progress_message = `Consultando GLM Z.AI (${i + 1}/${zaiQueries.length})...`;
    persistDb();

    const res = await callZaiWebSearch(q, params);
    if (res.fromCache) anyCache = true;
    for (const r of res.results) {
      if (!isValidPublicSourceUrl(r.url)) continue;
      if (!rawMap.has(r.url)) {
        const entry: EngineSearchResult = { ...r, provider: 'zai' };
        rawMap.set(r.url, entry);
        rawList.push(entry);
      }
    }
  }

  const processed = await processRawResultsWithDeepExtraction(
    rawList,
    params,
    job,
    db.leads,
    'zai',
  );
  return {
    ...processed,
    extractorLabel: processed.extractorLabel || `GLM Z.AI (${cfg.model})`,
    anyCache,
    queriesUsed: zaiQueries,
  };
}

async function executeZaiJob(job: TavilySearchJob, params: TavilySearchParams, actorName: string): Promise<void> {
  const db = loadDb();
  const maxConc = db.tavily_settings?.max_concurrent_jobs || 2;
  if (activeZaiJobCount >= maxConc) {
    await new Promise((r) => setTimeout(r, 1200));
  }
  activeZaiJobCount += 1;
  const cfg = resolveZaiConfig();
  const engine = resolveRequestedEngine(params);

  const providerLabel =
    engine === 'keenable'
      ? 'Keenable Search'
      : engine === 'parallel'
        ? 'Parallel MCP'
        : engine === 'openstreetmap'
          ? 'OpenStreetMap (Gratuito)'
          : engine === 'hybrid'
            ? 'Combinado (Keenable + Parallel + OSM + Z.AI)'
            : `GLM Z.AI (${cfg.model})`;

  try {
    job.status = 'pesquisando';
    const zaiAvailable = cfg.apiKey.length >= 10;

    let finalCandidates: TavilyCandidate[] = [];
    let totalRejected = 0;
    let aiUsed = false;
    let anyCache = false;
    let extractorUsedLabel = '';
    const queriesUsed: string[] = [];
    const warnings: string[] = [];
    const paywallNotes: string[] = [];
    let totalPagesFetched = 0;
    let totalCnpjsEnriched = 0;

    const collectDeepMeta = (summary: DeepExtractionSummary) => {
      totalPagesFetched += summary.pagesFetched;
      totalCnpjsEnriched += summary.cnpjsEnriched;
      for (const n of summary.paywallNotices) {
        if (!paywallNotes.includes(n)) paywallNotes.push(n);
      }
    };

    if (engine === 'keenable') {
      const kRes = await runKeenableSearchFlow(params, job, db.leads);
      queriesUsed.push(...kRes.queriesUsed);
      totalRejected += kRes.rejectedCount;
      aiUsed = kRes.aiUsed;
      extractorUsedLabel = kRes.extractorLabel;
      finalCandidates = kRes.candidates;
      collectDeepMeta(kRes.deepSummary);
    } else if (engine === 'parallel') {
      const pRes = await runParallelSearchFlow(params, job, db.leads);
      queriesUsed.push(...pRes.queriesUsed);
      totalRejected += pRes.rejectedCount;
      aiUsed = pRes.aiUsed;
      extractorUsedLabel = pRes.extractorLabel;
      finalCandidates = pRes.candidates;
      collectDeepMeta(pRes.deepSummary);
    } else if (engine === 'openstreetmap') {
      const oRes = await runOpenStreetMapSearchFlow(params, job, db.leads);
      queriesUsed.push(...oRes.queriesUsed);
      totalRejected += oRes.rejectedCount;
      aiUsed = oRes.aiUsed;
      extractorUsedLabel = oRes.extractorLabel;
      finalCandidates = oRes.candidates;
      collectDeepMeta(oRes.deepSummary);
    } else if (engine === 'zai') {
      const zRes = await runZaiOnlySearch(params, job, cfg);
      queriesUsed.push(...zRes.queriesUsed);
      totalRejected += zRes.rejectedCount;
      aiUsed = zRes.aiUsed;
      anyCache = Boolean(zRes.anyCache);
      extractorUsedLabel = zRes.extractorLabel;
      finalCandidates = zRes.candidates;
      collectDeepMeta(zRes.deepSummary);
    } else {
      // Modo combinado: Keenable + Parallel MCP + OpenStreetMap gratuito (+ GLM Z.AI se configurado)
      const lists: TavilyCandidate[][] = [];
      let anyEngineSucceeded = false;
      const engineErrors: string[] = [];

      try {
        const oRes = await runOpenStreetMapSearchFlow(params, job, db.leads);
        queriesUsed.push(...oRes.queriesUsed);
        totalRejected += oRes.rejectedCount;
        collectDeepMeta(oRes.deepSummary);
        lists.push(oRes.candidates);
        anyEngineSucceeded = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha no OpenStreetMap.';
        engineErrors.push(`OSM: ${msg}`);
        warnings.push('OpenStreetMap indisponível neste lote');
      }

      try {
        const kRes = await runKeenableSearchFlow(params, job, db.leads);
        queriesUsed.push(...kRes.queriesUsed);
        totalRejected += kRes.rejectedCount;
        collectDeepMeta(kRes.deepSummary);
        if (kRes.aiUsed) {
          aiUsed = true;
          extractorUsedLabel = kRes.extractorLabel;
        }
        lists.push(kRes.candidates);
        anyEngineSucceeded = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha no Keenable.';
        engineErrors.push(`Keenable: ${msg}`);
        warnings.push('Keenable indisponível neste lote');
      }

      try {
        const pRes = await runParallelSearchFlow(params, job, db.leads);
        queriesUsed.push(...pRes.queriesUsed);
        totalRejected += pRes.rejectedCount;
        collectDeepMeta(pRes.deepSummary);
        if (pRes.aiUsed) {
          aiUsed = true;
          extractorUsedLabel = pRes.extractorLabel;
        }
        lists.push(pRes.candidates);
        anyEngineSucceeded = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha no Parallel MCP.';
        engineErrors.push(`Parallel: ${msg}`);
        warnings.push('Parallel em limite/indisponível');
      }

      if (zaiAvailable) {
        try {
          const zRes = await runZaiOnlySearch(params, job, cfg);
          queriesUsed.push(...zRes.queriesUsed);
          totalRejected += zRes.rejectedCount;
          collectDeepMeta(zRes.deepSummary);
          if (zRes.aiUsed) {
            aiUsed = true;
            extractorUsedLabel = zRes.extractorLabel;
          }
          if (zRes.anyCache) anyCache = true;
          lists.push(zRes.candidates);
          anyEngineSucceeded = true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Falha no GLM Z.AI.';
          engineErrors.push(`GLM Z.AI: ${msg}`);
          warnings.push('GLM Z.AI indisponível');
        }
      }

      if (!anyEngineSucceeded) {
        throw new Error(engineErrors.join(' | ') || 'Nenhum motor de busca retornou resultados.');
      }

      finalCandidates = mergeCandidatesDedup(lists, params.max_results);
    }

    if (isHalxConfigured() && finalCandidates.length > 0) {
      job.progress_message = `Validando autenticidade de ${finalCandidates.length} empresas com HAL-X...`;
      persistDb();
      const halx = await runHalxFilter(finalCandidates, params);
      finalCandidates = halx.candidates;
      totalRejected += halx.halxRejected;
    }

    if (params.enrich_digital_presence && finalCandidates.length > 0) {
      const targetSlice = finalCandidates.slice(0, 6);
      job.progress_message = `Pesquisando site, Instagram e fotos públicas de ${targetSlice.length} empresa(s)...`;
      persistDb();
      for (const cand of targetSlice) {
        try {
          const brand = await discoverBusinessDigitalPresence({
            companyName: cand.company_name,
            city: cand.city,
            state: cand.state,
            niche: cand.niche,
            segment: cand.segment,
            websiteUrl: cand.current_website,
            instagramUrl: cand.instagram,
          });
          cand.brand_profile = brand;
          if (!cand.current_website && brand.website_url) {
            cand.current_website = brand.website_url;
            cand.website_status = 'confirmado_ativo';
            cand.has_website = true;
          }
          if (!cand.instagram && brand.instagram_url) {
            cand.instagram = brand.instagram_url;
          }
          cand.has_instagram = brand.has_instagram || Boolean(cand.instagram);
          const rescored = computeOpportunityScore({
            current_website: cand.current_website,
            website_status: cand.website_status,
            has_digital_menu: cand.segment === 'food' ? false : null,
            phone: cand.phone,
            whatsapp: cand.whatsapp,
            instagram: cand.instagram,
            segment: cand.segment,
            niche: cand.niche,
          });
          cand.opportunity_score = rescored.score;
          cand.score_explanation = rescored.explanation;
        } catch {
          // segue para o próximo candidato sem interromper o lote
        }
      }
    }

    job.queries_used = Array.from(new Set(queriesUsed));
    job.from_cache = anyCache;
    job.credits_reported = null;
    job.candidates = finalCandidates;
    job.results_found = finalCandidates.length;
    job.ai_extraction_used = aiUsed;
    job.status = 'concluido';
    const detailParts = [
      totalPagesFetched > 0 ? `${totalPagesFetched} página(s) pública(s) lida(s)` : '',
      totalCnpjsEnriched > 0 ? `${totalCnpjsEnriched} CNPJ(s) ativo(s) via Receita Federal` : '',
      totalRejected > 0 ? `${totalRejected} descartada(s) na verificação` : '',
    ].filter(Boolean);
    const detailSuffix = detailParts.length > 0 ? ` (${detailParts.join(' · ')})` : '';
    const extractorSuffix = extractorUsedLabel ? ` · IA: ${extractorUsedLabel}` : '';
    const warningSuffix = warnings.length > 0 ? ` · Aviso: ${warnings.join(', ')}` : '';
    const paywallSuffix = paywallNotes.length > 0 ? ` · Observação: ${paywallNotes[0]}` : '';
    job.progress_message = `Concluído via ${providerLabel}: ${finalCandidates.length} empresa(s) real(is) verificada(s)${detailSuffix}${extractorSuffix}${warningSuffix}${paywallSuffix}`;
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
      results_count: finalCandidates.length,
      imported_count: 0,
      credits_reported: null,
      status: 'concluido',
      provider_used: anyCache ? `${providerLabel} · cache` : providerLabel,
      queries_used: job.queries_used,
      created_at: job.created_at,
    });
    persistDb();
    logActivity(
      'prospecting',
      job.id,
      `${engine}_busca`,
      `Prospecção ${providerLabel} concluída: ${params.niche} em ${params.city}/${params.state} (${finalCandidates.length} empresas reais verificadas${detailSuffix})`,
      actorName,
    );
  } catch (err: unknown) {
    const isLimit = err instanceof ZaiLimitError || err instanceof EngineLimitError;
    const msg = err instanceof Error ? err.message : `Erro desconhecido na prospecção ${providerLabel}.`;
    job.status = isLimit ? 'limite_atingido' : 'erro';
    job.error_message = msg;
    job.progress_message = isLimit
      ? `Limite de requisições atingido em ${providerLabel}`
      : `Falha na consulta ${providerLabel}`;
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
      status: isLimit ? 'limite_atingido' : 'erro',
      error_message: msg,
      provider_used: providerLabel,
      queries_used: job.queries_used,
      created_at: job.created_at,
    });
    persistDb();
    logActivity('prospecting', job.id, 'busca_erro', `Erro na prospecção ${providerLabel}: ${msg}`, actorName);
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
  const engine = resolveRequestedEngine(params);
  const zaiConfigured = cfg.apiKey.length >= 10;

  const initialQueries = buildNicheQueries(params);
  const providerLabel =
    engine === 'keenable'
      ? 'Keenable Search'
      : engine === 'parallel'
        ? 'Parallel MCP'
        : engine === 'hybrid'
          ? 'Combinado (Keenable + Parallel + Z.AI)'
          : `GLM Z.AI (${cfg.model})`;

  const job: TavilySearchJob = {
    id: `job-${crypto.randomUUID().slice(0, 8)}`,
    status: 'enfileirado',
    params: { ...params, engine },
    queries_used: initialQueries,
    progress_message: `Preparando consultas reais (${providerLabel})...`,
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

  if (engine === 'zai' && !zaiConfigured) {
    job.status = 'erro';
    job.error_message =
      'Nenhuma chave ZAI_API_KEY está configurada. Informe sua chave na aba "Motores e chaves" ou selecione Keenable / Parallel.';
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
      provider_used: providerLabel,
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
