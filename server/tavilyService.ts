import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import type {
  Lead,
  LeadDataQuality,
  TavilyCandidate,
  TavilySearchJob,
  TavilySearchParams,
  WebsiteStatus,
} from '../src/types/domain.ts';
import { DEFAULT_COMPANY_ID, computeOpportunityScore, loadDb, logActivity, persistDb } from './store.ts';
import {
  TavilyKeyManager,
  TavilyNoKeysAvailableError,
  TavilyValidationError,
} from './tavilyKeyManager.ts';
import {
  cleanCompanyNameForCity,
  findDuplicateLeadConflict,
  formatDuplicateReasonLabel,
  getNormalizedLeadPhoneKeys,
  normalizeLeadNameKey,
} from './leadVerifier.ts';

const STATE_NAMES: Record<string, string> = {
  AC: 'Acre',
  AL: 'Alagoas',
  AP: 'Amapá',
  AM: 'Amazonas',
  BA: 'Bahia',
  CE: 'Ceará',
  DF: 'Distrito Federal',
  ES: 'Espírito Santo',
  GO: 'Goiás',
  MA: 'Maranhão',
  MT: 'Mato Grosso',
  MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais',
  PA: 'Pará',
  PB: 'Paraíba',
  PR: 'Paraná',
  PE: 'Pernambuco',
  PI: 'Piauí',
  RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte',
  RS: 'Rio Grande do Sul',
  RO: 'Rondônia',
  RR: 'Roraima',
  SC: 'Santa Catarina',
  SP: 'São Paulo',
  SE: 'Sergipe',
  TO: 'Tocantins',
};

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

interface TavilyApiResult {
  title?: string;
  url?: string;
  content?: string;
  raw_content?: string;
  score?: number;
}

interface TavilyApiResponse {
  results?: TavilyApiResult[];
  answer?: string;
  usage?: { credits?: number };
}

class TavilyLimitError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function normalizeBrazilianPhone(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  let normalized = digits;
  if (normalized.startsWith('00')) normalized = normalized.slice(2);
  if (normalized.startsWith('0') && normalized.length >= 11) normalized = normalized.slice(1);
  if (normalized.startsWith('55') && (normalized.length === 12 || normalized.length === 13)) {
    return normalized;
  }
  if (normalized.length === 10 || normalized.length === 11) {
    return `55${normalized}`;
  }
  return '';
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
  const cleaned = (text || '')
    .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, ' ')
    .replace(/cnpj\s*[:=]?\s*\d{14}/gi, ' ')
    .replace(/\b\d{12,18}\b/g, ' ')
    .replace(/\b\d{5}-\d{3}\b/g, ' ');
  const match = cleaned.match(/(?:\+?55\s*|\()([1-9]\d)\)?[\s.-]*(9\d{4}|\d{4})[\s.-]*(\d{4})\b/);
  if (!match) return '';
  return normalizeBrazilianPhone(`${match[1]}${match[2]}${match[3]}`);
}

function extractCepFallback(text: string): string {
  const match = text.match(/\b\d{5}-\d{3}\b/);
  return match ? match[0] : '';
}

function isFashionNiche(niche: string): boolean {
  const n = niche.toLowerCase();
  return n.includes('roupa') || n.includes('acessór') || n.includes('acessor') || n.includes('moda') || n.includes('boutique');
}

export function buildNicheQueries(params: TavilySearchParams): string[] {
  const stateName = STATE_NAMES[params.state.toUpperCase()] || params.state;
  const baseNiche = params.niche.trim().toLowerCase();
  const fashion = isFashionNiche(baseNiche);
  const queryNiche = fashion ? 'loja de roupas moda acessórios boutique' : baseNiche;
  const sub = params.subcategory.trim();
  const kw = params.keywords.trim();
  const location = `${params.city.trim()} ${stateName}`;

  const q1Parts = [queryNiche, sub, 'em', location, 'telefone contato', kw].filter(Boolean);
  const segTerms = params.segment === 'food'
    ? (kw.toLowerCase().includes('delivery') ? 'WhatsApp' : 'WhatsApp delivery')
    : fashion
      ? 'WhatsApp catálogo instagram'
      : 'WhatsApp agendamento';
  const q2Parts = [fashion ? 'loja de roupas e acessórios' : baseNiche, location, segTerms, kw].filter(Boolean);

  const queries = [q1Parts.join(' '), q2Parts.join(' ')];

  if (params.require_instagram) {
    queries.push(`site:instagram.com "${params.city.trim()}" "${fashion ? 'loja de roupas' : baseNiche}" ${kw}`.trim());
  } else if (params.require_website) {
    queries.push(`"${fashion ? 'loja de roupas' : baseNiche}" "${params.city.trim()}" "${params.state.toUpperCase()}" site oficial ${kw}`.trim());
  } else {
    queries.push(`"${fashion ? 'loja de roupas' : baseNiche}" "${params.city.trim()}" ${stateName} endereço telefone`.trim());
  }

  // Deduplica variações mantendo no máximo 3 chamadas por job para preservar créditos
  return Array.from(new Set(queries)).slice(0, params.search_depth === 'advanced' ? 3 : 2);
}

/**
 * Gera consultas mais amplas e precisas para descobrir sites oficiais,
 * diretórios públicos, páginas com CNPJ e perfis sociais de empresas reais.
 */
export function buildDetailedProspectingQueries(params: TavilySearchParams): string[] {
  const uf = params.state.toUpperCase();
  const stateName = STATE_NAMES[uf] || uf;
  const baseNiche = params.niche.trim().toLowerCase();
  const fashion = isFashionNiche(baseNiche);
  const queryNiche = fashion ? 'loja de roupas moda acessórios' : baseNiche;
  const city = params.city.trim();
  const sub = params.subcategory.trim();
  const kw = params.keywords.trim();

  const queries: string[] = [
    [queryNiche, sub, 'em', city, stateName, 'telefone contato', kw].filter(Boolean).join(' '),
    [fashion ? 'boutique loja de roupas' : baseNiche, city, uf, 'CNPJ endereço telefone', kw].filter(Boolean).join(' '),
    [
      fashion ? 'loja de roupas e acessórios' : baseNiche,
      city,
      uf,
      params.segment === 'food'
        ? 'whatsapp delivery cardápio'
        : fashion
          ? 'whatsapp catálogo coleção'
          : 'whatsapp agendamento horário',
      kw,
    ].filter(Boolean).join(' '),
  ];

  if (params.search_depth === 'advanced') {
    queries.push([queryNiche, city, uf, 'lista empresas ativos', sub, kw].filter(Boolean).join(' '));
    queries.push(
      params.require_instagram
        ? `instagram ${fashion ? 'loja de roupas moda' : baseNiche} ${city} ${uf} ${kw}`.trim()
        : `${queryNiche} ${city} ${stateName} instagram whatsapp`.trim(),
    );
  }

  return Array.from(new Set(queries.map((q) => q.replace(/\s+/g, ' ').trim()).filter(Boolean)));
}

export function classifyLeadDataQuality(data: {
  company_name: string;
  phone: string;
  whatsapp: string;
  current_website: string;
  instagram: string;
  facebook: string;
  address: string;
}): { quality: LeadDataQuality; reason: string } {
  const hasCompany = data.company_name.trim().length >= 3 && data.company_name !== 'Empresa não identificada';
  const hasPhone = Boolean(data.phone || data.whatsapp);
  const hasWebOrSocial = Boolean(data.current_website || data.instagram || data.facebook);

  if (hasCompany && hasPhone && hasWebOrSocial) {
    return {
      quality: 'excelente',
      reason: 'Empresa identificada com telefone comercial e site ou rede social.',
    };
  }
  if (hasCompany && hasPhone) {
    return {
      quality: 'bom',
      reason: 'Empresa identificada com telefone comercial validado.',
    };
  }
  if (hasCompany && (hasWebOrSocial || data.address)) {
    return {
      quality: 'regular',
      reason: 'Empresa identificada, mas sem telefone comercial confirmado.',
    };
  }
  return {
    quality: 'incompleto',
    reason: 'Informações insuficientes para validar o registro.',
  };
}

function getTodayUsageCount(): number {
  const db = loadDb();
  const today = new Date().toISOString().slice(0, 10);
  return db.prospect_searches.filter(
    (s) => s.provider_used.includes('Tavily') && s.created_at.slice(0, 10) === today && s.status !== 'erro',
  ).length;
}

function getMonthUsageCount(): number {
  const db = loadDb();
  const month = new Date().toISOString().slice(0, 7);
  return db.prospect_searches.filter(
    (s) => s.provider_used.includes('Tavily') && s.created_at.slice(0, 7) === month && s.status !== 'erro',
  ).length;
}

async function callTavilyWithRetry(
  query: string,
  params: TavilySearchParams,
  requestId: string,
  companyId: string,
): Promise<{ data: TavilyApiResponse; fromCache: boolean; keyName: string }> {
  const db = loadDb();
  const ttlMs = (db.tavily_settings?.cache_ttl_minutes ?? 15) * 60_000;
  const cacheKey = crypto
    .createHash('sha256')
    .update(JSON.stringify({ query, depth: params.search_depth, max: params.max_results }))
    .digest('hex');

  const cached = db.tavily_cache?.[cacheKey];
  if (cached && Date.now() - new Date(cached.created_at).getTime() < ttlMs) {
    return { data: cached.response as TavilyApiResponse, fromCache: true, keyName: 'cache' };
  }

  try {
    const rotated = await TavilyKeyManager.executeSearch<TavilyApiResponse>({
      companyId,
      requestId,
      operation: 'search',
      body: {
        query,
        topic: 'general',
        search_depth: params.search_depth,
        max_results: params.max_results <= 0 ? 20 : Math.min(20, Math.max(1, params.max_results)),
        include_answer: false,
        include_raw_content: params.search_depth === 'advanced' ? 'text' : false,
      },
      timeoutMs: 25_000,
    });

    if (!db.tavily_cache) db.tavily_cache = {};
    db.tavily_cache[cacheKey] = { created_at: new Date().toISOString(), response: rotated.data };
    persistDb();
    return { data: rotated.data, fromCache: false, keyName: rotated.keyName };
  } catch (err: unknown) {
    if (err instanceof TavilyNoKeysAvailableError) {
      throw new TavilyLimitError(err.message, 429);
    }
    if (err instanceof TavilyValidationError) {
      throw new Error(err.message);
    }
    throw err instanceof Error ? err : new Error(String(err));
  }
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

async function extractWithGemini(
  rawResults: TavilyApiResult[],
  params: TavilySearchParams,
): Promise<{ items: ExtractedBiz[]; aiUsed: boolean }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || rawResults.length === 0) {
    return { items: [], aiUsed: false };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const packed = rawResults.map((r, idx) => ({
      source_index: idx,
      title: (r.title || '').slice(0, 140),
      url: r.url || '',
      snippet: (r.content || '').slice(0, 500),
      raw_excerpt: (r.raw_content || '').slice(0, 600),
    }));

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: [
        'Você é um extrator rigoroso de dados comerciais públicos em português brasileiro.',
        'Analise os resultados da Tavily e extraia APENAS empresas reais relacionadas ao nicho e cidade informados.',
        'REGRAS INEGOCIÁVEIS:',
        '- NUNCA invente telefone, WhatsApp, endereço, CEP ou redes sociais.',
        '- Se não houver evidência clara no texto, deixe o campo vazio ("").',
        '- NÃO confunda telefone de diretórios (iFood, GuiaMais, TripAdvisor, Apontador, autores de matéria) com o telefone da empresa.',
        '- Só preencha whatsapp quando o texto mencionar explicitamente WhatsApp ou link wa.me/api.whatsapp.com da empresa.',
        '- Ignore artigos de lista ("As 10 melhores...") se não representarem uma única empresa específica, ou extraia apenas quando houver dados claros.',
      ].join('\n'),
      input: `Nicho: ${params.niche} | Subcategoria: ${params.subcategory || 'Geral'} | Cidade: ${params.city}/${params.state}\n\nResultados:\n${JSON.stringify(packed)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              source_index: { type: 'integer' },
              company_name: { type: 'string' },
              phone: { type: 'string' },
              whatsapp: { type: 'string' },
              whatsapp_evidence: { type: 'string' },
              address: { type: 'string' },
              neighborhood: { type: 'string' },
              cep: { type: 'string' },
              official_website: { type: 'string' },
              instagram: { type: 'string' },
              facebook: { type: 'string' },
              activity_description: { type: 'string' },
            },
            required: ['source_index', 'company_name'],
          },
        },
      },
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '[]') as ExtractedBiz[];
    return { items: Array.isArray(parsed) ? parsed : [], aiUsed: true };
  } catch (err) {
    console.error('Fallback determinístico acionado (Gemini indisponível na extração):', err);
    return { items: [], aiUsed: false };
  }
}

function buildCandidates(
  rawResults: TavilyApiResult[],
  extracted: ExtractedBiz[],
  params: TavilySearchParams,
  existingLeads: Lead[],
): TavilyCandidate[] {
  const now = new Date().toISOString();
  const useExtracted = extracted.length > 0;
  const rows = useExtracted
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
        } as ExtractedBiz;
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
    const rawCompanyName = (item.company_name || '').trim().slice(0, 140);
    const companyName = cleanCompanyNameForCity(rawCompanyName, params.city, params.state) || rawCompanyName;
    if (!companyName || companyName.length < 2) continue;

    const phone = normalizeBrazilianPhone(item.phone || '');
    const whatsapp = normalizeBrazilianPhone(item.whatsapp || '');
    const cleanSite = (item.official_website || '').trim();
    const instagram = (item.instagram || '').trim();
    const facebook = (item.facebook || '').trim();
    const domain = cleanSite && !isSocialOrDirectory(cleanSite) ? extractDomain(cleanSite) : '';
    const normName = normalizeName(companyName);

    const extId = `tavily_${crypto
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

    // Aplica filtros opcionais de preferência do usuário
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

  return params.max_results > 0 ? candidates.slice(0, params.max_results) : candidates;
}

let activeJobCount = 0;

export function enqueueTavilyJob(params: TavilySearchParams, actorName: string): TavilySearchJob {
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
  const availableKey = TavilyKeyManager.getAvailableTavilyKey(DEFAULT_COMPANY_ID);

  const job: TavilySearchJob = {
    id: `job-${crypto.randomUUID().slice(0, 8)}`,
    status: 'enfileirado',
    params,
    queries_used: buildNicheQueries(params),
    progress_message: 'Preparando consultas inteligentes...',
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

  if (!availableKey) {
    job.status = TavilyKeyManager.hasAnyConfiguredKey(DEFAULT_COMPANY_ID) ? 'limite_atingido' : 'erro';
    job.error_message = TavilyKeyManager.hasAnyConfiguredKey(DEFAULT_COMPANY_ID)
      ? 'Todas as API Keys da Tavily estão indisponíveis, esgotadas ou em cooldown no momento. Novas pesquisas foram suspensas com segurança.'
      : 'Nenhuma API Key da Tavily está cadastrada. Adicione chaves no painel Gerenciamento de APIs Tavily ou configure TAVILY_API_KEY em Settings > Secrets.';
    job.progress_message = 'Sem chaves Tavily disponíveis';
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
      status: job.status === 'limite_atingido' ? 'limite_atingido' : 'erro',
      error_message: job.error_message,
      provider_used: 'TavilyKeyManager',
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

  // Execução assíncrona controlada com rotação transparente via TavilyKeyManager
  setImmediate(async () => {
    const maxConc = settings.max_concurrent_jobs || 2;
    if (activeJobCount >= maxConc) {
      await new Promise((r) => setTimeout(r, 1200));
    }
    activeJobCount += 1;
    try {
      job.status = 'pesquisando';
      job.progress_message = `Consultando Tavily (${job.queries_used.length} variações) via TavilyKeyManager...`;
      persistDb();

      const rawMap = new Map<string, TavilyApiResult>();
      let reportedCredits: number | null = null;
      let anyCache = false;

      for (let i = 0; i < job.queries_used.length; i++) {
        const q = job.queries_used[i];
        job.progress_message = `Executando consulta ${i + 1} de ${job.queries_used.length}...`;
        persistDb();

        const res = await callTavilyWithRetry(q, params, `${job.id}:q${i}`, DEFAULT_COMPANY_ID);
        if (res.fromCache) anyCache = true;
        if (typeof res.data.usage?.credits === 'number') {
          reportedCredits = (reportedCredits ?? 0) + res.data.usage.credits;
        }
        for (const r of res.data.results || []) {
          if (r.url && !rawMap.has(r.url)) {
            rawMap.set(r.url, r);
          }
        }
      }

      const uniqueRaw = Array.from(rawMap.values());
      job.from_cache = anyCache;
      job.credits_reported = reportedCredits;
      job.status = 'extraindo';
      job.progress_message = `Analisando ${uniqueRaw.length} fontes retornadas com IA...`;
      persistDb();

      const { items: extracted, aiUsed } = await extractWithGemini(uniqueRaw, params);
      const candidates = buildCandidates(uniqueRaw, extracted, params, db.leads);

      job.candidates = candidates;
      job.results_found = candidates.length;
      job.ai_extraction_used = aiUsed;
      job.status = 'concluido';
      job.progress_message = `Concluído: ${candidates.length} empresas prontas para revisão.`;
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
        credits_reported: reportedCredits,
        status: 'concluido',
        provider_used: anyCache ? 'Tavily Search API (cache)' : 'Tavily Search API',
        queries_used: job.queries_used,
        created_at: job.created_at,
      });
      persistDb();
      logActivity(
        'prospecting',
        job.id,
        'tavily_busca',
        `Prospecção Tavily concluída: ${params.niche} em ${params.city}/${params.state} (${candidates.length} empresas)`,
        actorName,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro desconhecido na prospecção.';
      job.status = err instanceof TavilyLimitError ? 'limite_atingido' : 'erro';
      job.error_message = msg;
      job.progress_message = err instanceof TavilyLimitError ? 'Limite ou chave recusada' : 'Falha na consulta';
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
        status: err instanceof TavilyLimitError ? 'limite_atingido' : 'erro',
        error_message: msg,
        provider_used: 'Tavily Search API',
        queries_used: job.queries_used,
        created_at: job.created_at,
      });
      persistDb();
      logActivity('prospecting', job.id, 'tavily_erro', `Erro na prospecção Tavily: ${msg}`, actorName);
    } finally {
      activeJobCount = Math.max(0, activeJobCount - 1);
    }
  });

  return job;
}
