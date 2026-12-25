import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import type {
  Lead,
  TavilyCandidate,
  TavilySearchParams,
  WebsiteStatus,
} from '../src/types/domain.ts';
import { computeOpportunityScore } from './store.ts';
import {
  classifyLeadDataQuality,
  normalizeBrazilianPhone,
} from './tavilyService.ts';
import {
  isValidPublicSourceUrl,
  verifyRealCandidateInput,
} from './leadVerifier.ts';

const STATE_NAMES: Record<string, string> = {
  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia',
  CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás',
  MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais',
  PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí',
  RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul',
  RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo',
  SE: 'Sergipe', TO: 'Tocantins',
};

const SOCIAL_OR_DIR_DOMAINS = [
  'instagram.com', 'facebook.com', 'tiktok.com', 'linkedin.com',
  'tripadvisor.', 'ifood.com.br', 'apontador.com.br', 'guiamais.com.br',
  'yelp.', 'google.com/maps', 'linktr.ee', 'econodata.com.br',
  'cnpj.biz', 'casadosdados.com.br', 'telelistas.net',
];

interface GroundedCitation {
  url: string;
  title: string;
}

interface GoogleLeadExtraction {
  company_name?: string;
  phone?: string;
  whatsapp?: string;
  whatsapp_evidence?: string;
  address?: string;
  neighborhood?: string;
  cep?: string;
  official_website?: string;
  instagram?: string;
  facebook?: string;
  activity_description?: string;
  source_url?: string;
}

export function isGeminiSearchConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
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

export function buildGoogleBrQueries(params: TavilySearchParams): string[] {
  const stateUf = params.state.toUpperCase();
  const stateName = STATE_NAMES[stateUf] || stateUf;
  const city = params.city.trim();
  const niche = params.niche.trim();
  const sub = params.subcategory.trim();
  const kw = params.keywords.trim();

  const queries = [
    `${niche} ${sub} em ${city} ${stateName} (${stateUf}) telefone endereço contato ${kw}`.trim(),
    `${niche} em ${city} ${stateUf} WhatsApp Instagram ${params.segment === 'food' ? 'delivery cardápio' : 'agendamento orçamento'} ${kw}`.trim(),
  ];

  if (params.search_depth === 'advanced' || params.require_instagram || params.require_website) {
    if (params.require_instagram) {
      queries.push(`site:instagram.com "${city}" ${niche} ${sub} ${kw}`.trim());
    } else if (params.require_website) {
      queries.push(`${niche} "${city}" "${stateUf}" site oficial ${kw}`.trim());
    } else {
      queries.push(`empresas de ${niche} ${sub} reais em ${city} ${stateName} guia comercial Google`.trim());
    }
  }

  return Array.from(new Set(queries)).slice(0, params.search_depth === 'advanced' ? 3 : 2);
}

export function matchGroundedSource(
  item: GoogleLeadExtraction,
  citations: GroundedCitation[],
): string {
  const exactUrl = (item.source_url || '').trim();
  const citationUrls = citations.map((c) => c.url).filter(isValidPublicSourceUrl);

  // 1. Se a URL informada pelo modelo existe exatamente entre as citações reais do Google Search
  if (exactUrl && citationUrls.includes(exactUrl)) {
    return exactUrl;
  }

  // 2. Comparação pelo domínio com as citações reais retornadas pelo Google Search
  const candidateDomain = exactUrl ? extractDomain(exactUrl) : '';
  const siteDomain = item.official_website ? extractDomain(item.official_website) : '';
  for (const c of citations) {
    if (!isValidPublicSourceUrl(c.url)) continue;
    const cDom = extractDomain(c.url);
    if (candidateDomain && cDom === candidateDomain) return c.url;
    if (siteDomain && cDom === siteDomain) return c.url;
  }

  // 3. Comparação pelo nome da empresa com o título da citação real do Google Search
  const normBiz = normalizeName(item.company_name || '');
  if (normBiz.length >= 4) {
    for (const c of citations) {
      if (!isValidPublicSourceUrl(c.url)) continue;
      const normTitle = normalizeName(c.title || '');
      if (normTitle && (normTitle.includes(normBiz) || normBiz.includes(normTitle))) {
        return c.url;
      }
    }
  }

  return '';
}

function formatGoogleSearchError(err: unknown): { message: string; quotaExceeded: boolean } {
  const anyErr = err as { status?: number; statusCode?: number; message?: string };
  const status = anyErr?.status || anyErr?.statusCode;
  const raw = err instanceof Error ? err.message : String(err || '');
  const isQuota =
    status === 429 ||
    /429|quota|too_many_requests|rate.?limit|exceeded your current quota/i.test(raw);
  if (isQuota) {
    return {
      quotaExceeded: true,
      message:
        'A cota da busca Google (google_search) na GEMINI_API_KEY foi atingida (HTTP 429). Use o motor GLM Z.AI Web Search ou verifique o plano/cota da chave Gemini em Configurações.',
    };
  }
  if (status === 401 || status === 403 || /api.?key|permission|unauthorized/i.test(raw)) {
    return {
      quotaExceeded: false,
      message:
        'A GEMINI_API_KEY foi recusada ou não tem permissão para busca Google. Verifique a chave em Configurações ou use o motor GLM Z.AI.',
    };
  }
  return {
    quotaExceeded: false,
    message: raw
      ? `Falha na busca google.com.br com IA: ${raw.slice(0, 220)}`
      : 'Falha na busca google.com.br com IA.',
  };
}

export async function searchLeadsWithGoogleGrounding(
  params: TavilySearchParams,
  existingLeads: Lead[],
): Promise<{
  candidates: TavilyCandidate[];
  queriesUsed: string[];
  citationsCount: number;
  rejectedCount: number;
  error?: string;
  quotaExceeded?: boolean;
}> {
  const queriesUsed = buildGoogleBrQueries(params);
  if (!isGeminiSearchConfigured()) {
    return {
      candidates: [],
      queriesUsed,
      citationsCount: 0,
      rejectedCount: 0,
      error: 'GEMINI_API_KEY não está configurada para realizar buscas reais no Google.',
    };
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const allExtractions: Array<{ item: GoogleLeadExtraction; citations: GroundedCitation[] }> = [];
  const uniqueCitationUrls = new Set<string>();
  const now = new Date().toISOString();

  let lastError: string | undefined;
  let quotaExceeded = false;

  for (const query of queriesUsed) {
    const prompt = [
      `Use a ferramenta de pesquisa do Google (priorizando resultados do Brasil / google.com.br) para encontrar empresas REAIS e ativas que correspondam à busca:`,
      `Busca: "${query}"`,
      `Cidade alvo: ${params.city}/${params.state.toUpperCase()} | Nicho: ${params.niche}${params.subcategory ? ` | Subcategoria: ${params.subcategory}` : ''}`,
      '',
      'REGRAS OBRIGATÓRIAS ANTI-ALUCINAÇÃO:',
      '- Liste SOMENTE empresas reais que aparecerem explicitamente nos resultados da pesquisa Google acima.',
      '- NUNCA invente, complete ou suponha nome, telefone, WhatsApp, endereço, CEP, site ou Instagram.',
      '- Se um campo não estiver confirmado no resultado do Google, retorne "" (string vazia).',
      '- Preencha "source_url" com a URL exata da página encontrada na pesquisa que comprova aquela empresa.',
      '- Só preencha "whatsapp" se o texto da fonte mencionar explicitamente WhatsApp ou link wa.me/api.whatsapp.com.',
      '- NÃO inclua listas ("As 10 melhores..."), portais genéricos ou exemplos fictícios.',
      '',
      'Responda EXCLUSIVAMENTE com um array JSON válido contendo objetos com as chaves:',
      'company_name, phone, whatsapp, whatsapp_evidence, address, neighborhood, cep, official_website, instagram, facebook, activity_description, source_url.',
      'Se nenhuma empresa real for encontrada com evidência na pesquisa, responda [].',
    ].join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        tools: [{ type: 'google_search' }],
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const citations: GroundedCitation[] = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && isValidPublicSourceUrl(ann.url)) {
                  citations.push({ url: ann.url, title: ann.title || '' });
                  uniqueCitationUrls.add(ann.url);
                }
              }
            }
          }
        }
      }

      const parsed = extractJsonArray(interaction.output_text || '') as GoogleLeadExtraction[];
      for (const item of parsed) {
        allExtractions.push({ item, citations });
      }
    } catch (err) {
      const formatted = formatGoogleSearchError(err);
      lastError = formatted.message;
      if (formatted.quotaExceeded) {
        quotaExceeded = true;
        break;
      }
    }
  }

  if (allExtractions.length === 0 && lastError) {
    return {
      candidates: [],
      queriesUsed,
      citationsCount: uniqueCitationUrls.size,
      rejectedCount: 0,
      error: lastError,
      quotaExceeded,
    };
  }

  const seenNames = new Set<string>();
  const seenPhones = new Set<string>();
  const seenDomains = new Set<string>();
  const candidates: TavilyCandidate[] = [];
  let rejectedCount = 0;

  for (const { item, citations } of allExtractions) {
    // Exige obrigatoriamente uma citação real retornada pelo Google Search nesta execução!
    const groundedUrl = matchGroundedSource(item, citations);
    if (!groundedUrl) {
      rejectedCount += 1;
      continue;
    }

    const verified = verifyRealCandidateInput({
      company_name: item.company_name || '',
      source_url: groundedUrl,
      phone: item.phone || '',
      whatsapp: item.whatsapp || '',
      current_website: item.official_website || '',
      instagram: item.instagram || '',
      facebook: item.facebook || '',
    });

    if (!verified.ok) {
      rejectedCount += 1;
      continue;
    }

    const { company_name: companyName, source_url: sourceUrl, phone, whatsapp, current_website: cleanSite, instagram, facebook } = verified;
    const domain = cleanSite && !isSocialOrDirectory(cleanSite) ? extractDomain(cleanSite) : '';
    const normName = normalizeName(companyName);

    const extId = `google_${crypto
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

    const fieldSources: Record<string, string> = { company_name: sourceUrl };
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
      whatsapp_evidence: whatsapp ? (item.whatsapp_evidence || 'Identificado na fonte do Google Search.') : '',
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

  return {
    candidates: candidates.slice(0, params.max_results),
    queriesUsed,
    citationsCount: uniqueCitationUrls.size,
    rejectedCount,
  };
}
