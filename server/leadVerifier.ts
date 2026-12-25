import { normalizeBrazilianPhone } from './tavilyService.ts';

export const STATE_DDDS: Record<string, string[]> = {
  AC: ['68'],
  AL: ['82'],
  AP: ['96'],
  AM: ['92', '97'],
  BA: ['71', '73', '74', '75', '77'],
  CE: ['85', '88'],
  DF: ['61'],
  ES: ['27', '28'],
  GO: ['62', '64'],
  MA: ['98', '99'],
  MT: ['65', '66'],
  MS: ['67'],
  MG: ['31', '32', '33', '34', '35', '37', '38'],
  PA: ['91', '93', '94'],
  PB: ['83'],
  PR: ['41', '42', '43', '44', '45', '46'],
  PE: ['81', '87'],
  PI: ['86', '89'],
  RJ: ['21', '22', '24'],
  RN: ['84'],
  RS: ['51', '53', '54', '55'],
  RO: ['69'],
  RR: ['95'],
  SC: ['47', '48', '49'],
  SP: ['11', '12', '13', '14', '15', '16', '17', '18', '19'],
  SE: ['79'],
  TO: ['63'],
};

const VALID_BR_DDDS = new Set(Object.values(STATE_DDDS).flat());

const EXAMPLE_NAME_PATTERN =
  /\(exemplo\)|\(demo\)|\bfict[ií]ci[oa]\b|\blorem ipsum\b|\bempresa teste\b|\bplaceholder\b|\bmodelo de exemplo\b/i;

const LISTICLE_NAME_PATTERN =
  /^(?:as|os)\s+\d+\s+melhores\b|^top\s+\d+\b|^melhores\s+[a-zà-ú\s]+\bem\b|^listas?\s+(?:de|com)\b|^guia\s+(?:completo|de)\b|^onde\s+comer\b|^tudo\s+sobre\b|^ranking\s+d[eoa]s?\b|\blistas?\s+com\s+\d+\s+empresas?\b|:\s*listas?\s+com\b|^empresas\s+em\b|^raio\s*x\s+completo\s+de\b|^consulta\s+cnpj\b|^dados\s+do\s+cnpj\b|\bnear\s+[a-zà-ú]+,\s*[a-zà-ú]+:\s*r\./i;

const DIRECTORY_TITLE_PATTERN =
  /^(?:restaurantes|pizzarias|hamburguerias|barbearias|cl[ií]nicas|lanchonetes|bares|sal[oõ]es|lojas|farm[aá]cias|academias|padarias|hot[eé]is|oficinas|pet\s*shops?|supermercados)\s+em\s+[^|\-–—]+$/i;

const PLACEHOLDER_DOMAIN_PATTERN =
  /(?:^|\.)(?:example\.(?:com|org|net)|exemplo\.com(?:\.br)?|seudominio\.com(?:\.br)?|teste\.com(?:\.br)?|localhost|invalid)$/i;

const PLACEHOLDER_URL_TEXT_PATTERN =
  /-exemplo\.com|example\.com|example\.org|seudominio\.com/i;

const DUMMY_SUBSCRIBER_PATTERN =
  /^(?:0+|1+|2+|3+|4+|5+|6+|7+|8+|9+|12345678|87654321|123456789|987654321)$/;

export function isPhoneMatchingState(normalizedPhone: string, stateUf?: string): boolean {
  if (!normalizedPhone || !stateUf) return true;
  const uf = stateUf.trim().toUpperCase();
  const allowed = STATE_DDDS[uf];
  if (!allowed || allowed.length === 0) return true;
  if (!normalizedPhone.startsWith('55') || normalizedPhone.length < 12) return false;
  const ddd = normalizedPhone.slice(2, 4);
  return allowed.includes(ddd);
}

export function isPhoneDerivedFromCnpj(normalizedPhone: string, cnpjDigits?: string): boolean {
  if (!normalizedPhone || !cnpjDigits) return false;
  const cleanCnpj = cnpjDigits.replace(/\D/g, '');
  if (cleanCnpj.length !== 14) return false;
  const local = normalizedPhone.startsWith('55') ? normalizedPhone.slice(2) : normalizedPhone;
  return local.length >= 10 && cleanCnpj.includes(local);
}

export function isValidPublicSourceUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (!host || !host.includes('.')) return false;
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
    if (/^(?:10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[0-1])\.)/.test(host)) return false;
    if (PLACEHOLDER_DOMAIN_PATTERN.test(host)) return false;
    if (PLACEHOLDER_URL_TEXT_PATTERN.test(trimmed)) return false;
    return true;
  } catch {
    return false;
  }
}

export function isExampleOrFictitiousLead(lead: {
  company_name?: string | null;
  source_external_id?: string | null;
  source_name?: string | null;
  email?: string | null;
  current_website?: string | null;
  source_url?: string | null;
}): boolean {
  const extId = (lead.source_external_id || '').trim();
  if (/^place_ex_\d+/i.test(extId)) return true;

  const sourceName = (lead.source_name || '').trim();
  if (/cadastro inicial\s*\(exemplo\)|\(exemplo\)|fict[ií]ci/i.test(sourceName)) return true;

  const name = (lead.company_name || '').trim();
  if (EXAMPLE_NAME_PATTERN.test(name)) return true;

  const email = (lead.email || '').trim().toLowerCase();
  if (email && PLACEHOLDER_URL_TEXT_PATTERN.test(email)) return true;

  const site = (lead.current_website || '').trim().toLowerCase();
  if (site && PLACEHOLDER_URL_TEXT_PATTERN.test(site)) return true;

  const sourceUrl = (lead.source_url || '').trim().toLowerCase();
  if (sourceUrl && PLACEHOLDER_URL_TEXT_PATTERN.test(sourceUrl)) return true;

  return false;
}

export function isSuspiciousBusinessName(name: string): boolean {
  const clean = (name || '').trim();
  if (clean.length < 3) return true;
  if (EXAMPLE_NAME_PATTERN.test(clean)) return true;
  if (LISTICLE_NAME_PATTERN.test(clean)) return true;
  if (DIRECTORY_TITLE_PATTERN.test(clean)) return true;
  if (/^https?:\/\//i.test(clean)) return true;
  if (/^empresa n[aã]o identificada$/i.test(clean)) return true;
  if (/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(clean) && !clean.includes(' ')) return true;
  if (/^cnpj\s+\d/i.test(clean)) return true;
  return false;
}

export function sanitizeBrazilianRealPhone(raw: string, stateUf?: string, sourceCnpj?: string): string {
  const normalized = normalizeBrazilianPhone(raw || '');
  if (!normalized || !normalized.startsWith('55')) return '';
  const ddd = normalized.slice(2, 4);
  if (!VALID_BR_DDDS.has(ddd)) return '';
  const local = normalized.slice(4);
  if (local.length < 8 || local.length > 9) return '';
  if (DUMMY_SUBSCRIBER_PATTERN.test(local)) return '';
  if (/^(\d)\1{6,}$/.test(local)) return '';
  if (/^0{4}/.test(local)) return '';
  if (sourceCnpj && isPhoneDerivedFromCnpj(normalized, sourceCnpj)) return '';
  if (stateUf && !isPhoneMatchingState(normalized, stateUf)) return '';
  return normalized;
}

export function sanitizeWebsiteUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!isValidPublicSourceUrl(withProto)) return '';
  return withProto;
}

export function sanitizeInstagramHandleOrUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (PLACEHOLDER_URL_TEXT_PATTERN.test(trimmed) || /\bexemplo\b/i.test(trimmed)) return '';
  return trimmed;
}

const STOPWORDS_PT = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'nas', 'nos', 'a', 'o', 'as', 'os']);

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAccentInsensitivePattern(phrase: string): string {
  const charMap: Record<string, string> = {
    a: '[aàáâãä]',
    e: '[eèéêë]',
    i: '[iìíîï]',
    o: '[oòóôõö]',
    u: '[uùúûü]',
    c: '[cç]',
    n: '[nñ]',
  };
  return phrase
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split('')
    .map((ch) => {
      if (/\s/.test(ch)) return '\\s+';
      const lower = ch.toLowerCase();
      return charMap[lower] || escapeRegexLiteral(ch);
    })
    .join('');
}

/**
 * Remove o nome da cidade e/ou UF quando anexados ao título comercial da empresa
 * (ex.: "Salão Beauty Mais Imperatriz" -> "Salão Beauty Mais",
 *       "Salão Beauty Mais - Imperatriz/MA" -> "Salão Beauty Mais",
 *       "Salão Beauty Mais em Imperatriz" -> "Salão Beauty Mais").
 * Preserva nomes legítimos onde a cidade faz parte direta da marca (ex.: "Pizzaria Imperatriz").
 */
export function cleanCompanyNameForCity(
  rawName: string,
  city?: string,
  state?: string,
  opts?: { skipBareCityStrip?: boolean },
): string {
  let name = (rawName || '').replace(/\s+/g, ' ').trim();
  if (!name) return '';

  const cityClean = (city || '').replace(/\s+/g, ' ').trim();
  const stateClean = (state || '').trim().toUpperCase().slice(0, 2);
  const cityPat = cityClean.length >= 3 ? buildAccentInsensitivePattern(cityClean) : '';
  const statePat = stateClean.length === 2 ? escapeRegexLiteral(stateClean) : '';

  for (let pass = 0; pass < 2; pass += 1) {
    const before = name;

    // 1. Cidade/UF entre parênteses no final: "Salão X (Imperatriz - MA)" ou "(Imperatriz)"
    if (cityPat) {
      const parenCityRe = new RegExp(
        `\\s*\\(\\s*(?:em\\s+)?${cityPat}(?:\\s*[-/–—,]\\s*${statePat || '[A-Z]{2}'})?\\s*\\)\\s*$`,
        'i',
      );
      const next = name.replace(parenCityRe, '').trim();
      if (next.length >= 2) name = next;
    }

    // 2. Separador explícito + cidade (+ UF opcional) no final:
    //    "Salão X - Imperatriz - MA", "Salão X | Imperatriz/MA", "Salão X, Imperatriz"
    if (cityPat) {
      const sepTailRe = new RegExp(
        `\\s*(?:[-–—|/,•·:]|\\b(?:em|na|no)\\s+(?:cidade\\s+de\\s+)?)(?:\\s*${cityPat})(?:\\s*(?:[-–—/,]|\\s+)\\s*${statePat || '[A-Z]{2}'})?\\s*$`,
        'i',
      );
      const match = name.match(sepTailRe);
      if (match) {
        const candidate = name.slice(0, match.index).replace(/[\s\-–—|/,•·:]+$/, '').trim();
        if (candidate.length >= 2) name = candidate;
      }
    }

    // 3. Cidade + UF separados por barra/hífen/espaço no final sem separador antes:
    //    "Salão Beauty Mais Imperatriz/MA", "Salão Beauty Mais Imperatriz MA"
    if (cityPat && statePat) {
      const cityUfTailRe = new RegExp(
        `\\s+${cityPat}\\s*(?:[-–—/,]|\\s+)\\s*${statePat}\\s*$`,
        'i',
      );
      const match = name.match(cityUfTailRe);
      if (match) {
        const candidate = name.slice(0, match.index).replace(/[\s\-–—|/,•·:]+$/, '').trim();
        if (candidate.length >= 2) name = candidate;
      }
    }

    // 4. Prefixo explícito "Imperatriz - Salão Beauty Mais" ou "Imperatriz/MA: ..."
    if (cityPat) {
      const headRe = new RegExp(
        `^\\s*${cityPat}(?:\\s*(?:[-–—/,]|\\s+)\\s*${statePat || '[A-Z]{2}'})?\\s*[-–—|/:]\\s*`,
        'i',
      );
      const match = name.match(headRe);
      if (match) {
        const candidate = name.slice(match[0].length).trim();
        if (candidate.length >= 2) name = candidate;
      }
    }

    // 5. Apenas UF solta após separador no final: "Salão Beauty Mais - MA" / "/ MA"
    if (statePat) {
      const ufTailRe = new RegExp(`\\s*[-–—/,|]\\s*${statePat}\\s*$`, 'i');
      const match = name.match(ufTailRe);
      if (match) {
        const candidate = name.slice(0, match.index).replace(/[\s\-–—|/,•·:]+$/, '').trim();
        if (candidate.length >= 2) name = candidate;
      }
    }

    // 6. Cidade anexada diretamente por espaço no final:
    //    "Salão Beauty Mais Imperatriz" -> "Salão Beauty Mais"
    //    Protege marcas curtas como "Pizzaria Imperatriz" ou "Restaurante São Luís"
    if (cityPat && !opts?.skipBareCityStrip) {
      const bareTailRe = new RegExp(`\\s+${cityPat}\\s*$`, 'i');
      const match = name.match(bareTailRe);
      if (match) {
        const candidate = name.slice(0, match.index).trim();
        const meaningfulWords = candidate
          .split(/\s+/)
          .filter((w) => w.length >= 2 && !STOPWORDS_PT.has(w.toLowerCase()));
        if (candidate.length >= 6 && meaningfulWords.length >= 2) {
          name = candidate;
        }
      }
    }

    name = name.replace(/[\s\-–—|/,•·:]+$/, '').replace(/\s+/g, ' ').trim();
    if (name === before) break;
  }

  return name.slice(0, 140);
}

export function verifyRealCandidateInput(input: {
  company_name: string;
  source_url: string;
  phone: string;
  whatsapp: string;
  current_website: string;
  instagram: string;
  facebook: string;
  city?: string;
  state?: string;
  source_cnpj?: string;
  skipBareCityStrip?: boolean;
}):
  | {
      ok: true;
      company_name: string;
      source_url: string;
      phone: string;
      whatsapp: string;
      current_website: string;
      instagram: string;
      facebook: string;
    }
  | { ok: false; reason: string } {
  const cleanedRaw = cleanCompanyNameForCity(input.company_name || '', input.city, input.state, {
    skipBareCityStrip: input.skipBareCityStrip,
  });
  const companyName = (cleanedRaw || (input.company_name || '').trim()).slice(0, 140);
  if (isSuspiciousBusinessName(companyName)) {
    return { ok: false, reason: 'Nome inválido, genérico, lista/diretório ou exemplo fictício.' };
  }
  const sourceUrl = (input.source_url || '').trim();
  if (!isValidPublicSourceUrl(sourceUrl)) {
    return { ok: false, reason: 'Sem URL pública verificada de origem real.' };
  }

  const phone = sanitizeBrazilianRealPhone(input.phone, input.state, input.source_cnpj);
  const whatsapp = sanitizeBrazilianRealPhone(input.whatsapp, input.state, input.source_cnpj);
  const currentWebsite = sanitizeWebsiteUrl(input.current_website);
  const instagram = sanitizeInstagramHandleOrUrl(input.instagram);
  const facebook = sanitizeInstagramHandleOrUrl(input.facebook);

  return {
    ok: true,
    company_name: companyName,
    source_url: sourceUrl,
    phone,
    whatsapp,
    current_website: currentWebsite,
    instagram,
    facebook,
  };
}
