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

export type DuplicateLeadReason = 'telefone' | 'email' | 'nome' | 'source_id';

export interface LeadDuplicateComparable {
  id?: string;
  company_name?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  source_external_id?: string | null;
  city?: string | null;
  state?: string | null;
  deleted_at?: string | null;
}

export interface DuplicateLeadConflict<T extends LeadDuplicateComparable = LeadDuplicateComparable> {
  lead: T;
  reasons: DuplicateLeadReason[];
}

export function normalizeLeadNameKey(name?: string | null): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeEmailKey(email?: string | null): string {
  const clean = (email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return '';
  return clean;
}

/**
 * Gera uma chave canônica de telefone brasileiro para comparar contatos duplicados.
 * Trata variações com/sem código 55 e com/sem o 9º dígito em celulares (ex.: 5599988887777 vs 559988887777).
 */
export function canonicalBrazilianPhoneKey(raw?: string | null): string {
  const normalized = normalizeBrazilianPhone(raw || '');
  if (!normalized) return '';
  if (normalized.startsWith('55') && normalized.length === 13 && normalized[4] === '9') {
    const firstSubscriberDigit = normalized[5];
    if (firstSubscriberDigit >= '6' && firstSubscriberDigit <= '9') {
      return `${normalized.slice(0, 4)}${normalized.slice(5)}`;
    }
  }
  return normalized;
}

export function getNormalizedLeadPhoneKeys(lead: {
  phone?: string | null;
  whatsapp?: string | null;
}): string[] {
  const keys = new Set<string>();
  const p = canonicalBrazilianPhoneKey(lead.phone);
  const w = canonicalBrazilianPhoneKey(lead.whatsapp);
  if (p) keys.add(p);
  if (w) keys.add(w);
  return Array.from(keys);
}

export function formatBrazilianPhoneDisplay(raw?: string | null): string {
  const norm = normalizeBrazilianPhone(raw || '');
  if (!norm) return (raw || '').trim();
  if (norm.startsWith('55') && norm.length === 13) {
    return `(${norm.slice(2, 4)}) ${norm.slice(4, 9)}-${norm.slice(9)}`;
  }
  if (norm.startsWith('55') && norm.length === 12) {
    return `(${norm.slice(2, 4)}) ${norm.slice(4, 8)}-${norm.slice(8)}`;
  }
  return norm;
}

export function findDuplicateLeadConflict<T extends LeadDuplicateComparable>(
  candidate: LeadDuplicateComparable,
  existingLeads: T[],
  excludeLeadId?: string,
): DuplicateLeadConflict<T> | null {
  const candPhones = new Set(getNormalizedLeadPhoneKeys(candidate));
  const candEmail = normalizeEmailKey(candidate.email);
  const candName = normalizeLeadNameKey(candidate.company_name);
  const candExtId = (candidate.source_external_id || '').trim();

  let matchedLead: T | null = null;
  const reasonSet = new Set<DuplicateLeadReason>();

  for (const existing of existingLeads) {
    if (existing.deleted_at) continue;
    if (excludeLeadId && existing.id === excludeLeadId) continue;

    const leadReasons: DuplicateLeadReason[] = [];

    if (candExtId && (existing.source_external_id || '').trim() === candExtId) {
      leadReasons.push('source_id');
    }

    if (candPhones.size > 0) {
      const existingPhones = getNormalizedLeadPhoneKeys(existing);
      if (existingPhones.some((k) => candPhones.has(k))) {
        leadReasons.push('telefone');
      }
    }

    if (candEmail) {
      const existingEmail = normalizeEmailKey(existing.email);
      if (existingEmail && existingEmail === candEmail) {
        leadReasons.push('email');
      }
    }

    if (candName.length >= 2) {
      const existingName = normalizeLeadNameKey(existing.company_name);
      if (existingName && existingName === candName) {
        leadReasons.push('nome');
      }
    }

    if (leadReasons.length > 0) {
      if (!matchedLead) matchedLead = existing;
      for (const r of leadReasons) reasonSet.add(r);
    }
  }

  if (!matchedLead) return null;
  return {
    lead: matchedLead,
    reasons: Array.from(reasonSet),
  };
}

export function formatDuplicateReasonLabel(reason: DuplicateLeadReason): string {
  if (reason === 'telefone') return 'telefone/WhatsApp';
  if (reason === 'email') return 'e-mail';
  if (reason === 'nome') return 'nome da empresa';
  return 'mesma origem';
}

export function formatDuplicateConflictMessage(
  conflict: DuplicateLeadConflict,
  prefix = 'Lead duplicado bloqueado',
): string {
  const fields = conflict.reasons.map(formatDuplicateReasonLabel).join(', ');
  const cityState = [conflict.lead.city, conflict.lead.state].filter(Boolean).join('/');
  const place = cityState ? ` (${cityState})` : '';
  return `${prefix} (mesmo ${fields}): já existe "${conflict.lead.company_name || 'Lead'}"${place}.`;
}

export interface DuplicatePhoneGroupLead {
  id: string;
  company_name: string;
  contact_name: string;
  phone: string;
  whatsapp: string;
  email: string;
  city: string;
  state: string;
  niche: string;
  status: string;
  consent_status: string;
  opportunity_score: number;
  source_name: string;
  created_at: string;
  updated_at: string;
  completeness: number;
}

export interface DuplicatePhoneGroup {
  phone_key: string;
  display_phone: string;
  count: number;
  recommended_keep_id: string;
  leads: DuplicatePhoneGroupLead[];
}

export interface DuplicatePhoneReport {
  groups: DuplicatePhoneGroup[];
  total_groups: number;
  total_duplicate_leads: number;
  total_removable_leads: number;
}

const DUPLICATE_KEEP_STATUS_RANK: Record<string, number> = {
  venda_concluida: 100,
  em_negociacao: 90,
  proposta_enviada: 85,
  em_atendimento: 80,
  autorizado_contato: 70,
  aguardando_autorizacao: 60,
  demo_criada: 55,
  demo_pendente: 50,
  qualificado: 45,
  em_analise: 40,
  novo: 30,
  perdido: 10,
  nao_contatar: 5,
};

function computeLeadCompleteness(lead: {
  contact_name?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  address?: string | null;
  current_website?: string | null;
  instagram?: string | null;
  notes?: string | null;
  brand_profile?: unknown;
}): number {
  let score = 0;
  if ((lead.contact_name || '').trim()) score += 1;
  if ((lead.phone || '').trim()) score += 1;
  if ((lead.whatsapp || '').trim()) score += 1;
  if ((lead.email || '').trim()) score += 2;
  if ((lead.address || '').trim()) score += 1;
  if ((lead.current_website || '').trim()) score += 1;
  if ((lead.instagram || '').trim()) score += 1;
  if ((lead.notes || '').trim()) score += 1;
  if (lead.brand_profile) score += 2;
  return score;
}

export function groupDuplicateLeadsByPhone<
  T extends {
    id: string;
    company_name?: string | null;
    contact_name?: string | null;
    phone?: string | null;
    whatsapp?: string | null;
    email?: string | null;
    address?: string | null;
    current_website?: string | null;
    instagram?: string | null;
    notes?: string | null;
    city?: string | null;
    state?: string | null;
    niche?: string | null;
    status?: string | null;
    consent_status?: string | null;
    opportunity_score?: number | null;
    source_name?: string | null;
    brand_profile?: unknown;
    created_at?: string | null;
    updated_at?: string | null;
    deleted_at?: string | null;
  },
>(leads: T[]): DuplicatePhoneReport {
  const byPhone = new Map<string, { rawSample: string; items: T[] }>();

  for (const lead of leads) {
    if (lead.deleted_at) continue;
    const keys = getNormalizedLeadPhoneKeys(lead);
    if (keys.length === 0) continue;
    const sample = (lead.whatsapp || lead.phone || '').trim();
    for (const key of keys) {
      const entry = byPhone.get(key);
      if (entry) {
        if (!entry.items.some((item) => item.id === lead.id)) {
          entry.items.push(lead);
        }
      } else {
        byPhone.set(key, { rawSample: sample, items: [lead] });
      }
    }
  }

  const groups: DuplicatePhoneGroup[] = [];
  const allDupIds = new Set<string>();
  const allKeepIds = new Set<string>();

  for (const [phoneKey, entry] of byPhone.entries()) {
    if (entry.items.length < 2) continue;

    const sorted = [...entry.items].sort((a, b) => {
      const consentA = a.consent_status === 'autorizado' ? 1 : 0;
      const consentB = b.consent_status === 'autorizado' ? 1 : 0;
      if (consentA !== consentB) return consentB - consentA;

      const rankA = DUPLICATE_KEEP_STATUS_RANK[a.status || 'novo'] ?? 20;
      const rankB = DUPLICATE_KEEP_STATUS_RANK[b.status || 'novo'] ?? 20;
      if (rankA !== rankB) return rankB - rankA;

      const compA = computeLeadCompleteness(a);
      const compB = computeLeadCompleteness(b);
      if (compA !== compB) return compB - compA;

      const scoreA = a.opportunity_score || 0;
      const scoreB = b.opportunity_score || 0;
      if (scoreA !== scoreB) return scoreB - scoreA;

      return (a.created_at || '').localeCompare(b.created_at || '');
    });

    const keepId = sorted[0].id;
    allKeepIds.add(keepId);
    for (const item of sorted) allDupIds.add(item.id);

    groups.push({
      phone_key: phoneKey,
      display_phone: formatBrazilianPhoneDisplay(entry.rawSample || phoneKey),
      count: sorted.length,
      recommended_keep_id: keepId,
      leads: sorted.map((l) => ({
        id: l.id,
        company_name: l.company_name || 'Sem nome',
        contact_name: l.contact_name || '',
        phone: l.phone || '',
        whatsapp: l.whatsapp || '',
        email: l.email || '',
        city: l.city || '',
        state: l.state || '',
        niche: l.niche || '',
        status: l.status || 'novo',
        consent_status: l.consent_status || 'pendente',
        opportunity_score: l.opportunity_score || 0,
        source_name: l.source_name || '',
        created_at: l.created_at || '',
        updated_at: l.updated_at || '',
        completeness: computeLeadCompleteness(l),
      })),
    });
  }

  groups.sort((a, b) => b.count - a.count || a.display_phone.localeCompare(b.display_phone, 'pt-BR'));

  let removableCount = 0;
  for (const id of allDupIds) {
    if (!allKeepIds.has(id)) removableCount += 1;
  }

  return {
    groups,
    total_groups: groups.length,
    total_duplicate_leads: allDupIds.size,
    total_removable_leads: removableCount,
  };
}

