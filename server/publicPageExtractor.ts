import {
  isSuspiciousBusinessName,
  isValidPublicSourceUrl,
  sanitizeBrazilianRealPhone,
  sanitizeInstagramHandleOrUrl,
  sanitizeWebsiteUrl,
} from './leadVerifier.ts';
import type { EngineSearchResult } from './prospectingEngines.ts';
import type { TavilySearchParams } from '../src/types/domain.ts';

export interface DeepExtractedBusiness {
  company_name: string;
  cnpj?: string;
  phone: string;
  whatsapp: string;
  whatsapp_evidence: string;
  email: string;
  address: string;
  neighborhood: string;
  cep: string;
  official_website: string;
  instagram: string;
  facebook: string;
  activity_description: string;
  source_url: string;
  origin_kind: 'brasilapi_cnpj' | 'directory_html' | 'json_ld' | 'cards_html' | 'website_html' | 'osm_public';
}

export interface DeepExtractionSummary {
  businesses: DeepExtractedBusiness[];
  pagesFetched: number;
  cnpjsFound: number;
  cnpjsEnriched: number;
  directoryPagesExpanded: number;
  paywallNotices: string[];
}

const DIRECTORY_DOMAINS = [
  'contatocerto.com.br',
  'econodata.com.br',
  'casadosdados.com.br',
  'cnpj.biz',
  'empresas.cnpj.ws',
  'consultarcnpjonline.com',
  'dabradata.com',
  'pj.bio',
  'pratica.cnt.br',
  'solutudo.com.br',
  'apontador.com.br',
  'guiamais.com.br',
  'telelistas.net',
  'cards.keenable.ai',
  'ukcp.com',
  'locallya.com',
  'tripadvisor.',
  'ifood.com.br',
  'yelp.',
  'encontrabr.',
  'cylex.',
  'guiafacil.',
  'listaamarela.',
  'achei.',
];

const IGNORED_EMAIL_DOMAINS = [
  'contatocerto.com.br',
  'econodata.com.br',
  'cnpj.biz',
  'casadosdados.com.br',
  'solutudo.com.br',
  'apontador.com.br',
  'guiamais.com.br',
  'telelistas.net',
  'keenable.ai',
  'ukcp.com',
  'locallya.com',
  'ueniweb.com',
  'wixpress.com',
  'sentry.io',
  'googleapis.com',
  'example.com',
  'exemplo.com',
  'cloudflare.com',
  'consultarcnpjonline.com',
  'dabradata.com',
  'pj.bio',
  'pratica.cnt.br',
];

const NICHE_SYNONYMS: Record<string, string[]> = {
  restaurante: ['restaurante', 'lanchonete', 'pizzaria', 'churrascaria', 'hamburgueria', 'alimentacao', 'comida', 'refeicao', 'bar', 'bistro', 'cantina', 'espetinho', 'marmitex', 'quentinha', 'self service', 'self-service', 'delivery'],
  pizzaria: ['pizza', 'pizzaria', 'restaurante', 'lanchonete', 'alimentacao', 'forno'],
  hamburgueria: ['hamburguer', 'burger', 'burguer', 'lanchonete', 'restaurante', 'fast food', 'alimentacao'],
  lanchonete: ['lanchonete', 'lanche', 'salgado', 'pastel', 'hamburguer', 'pizza', 'restaurante', 'alimentacao', 'suco', 'cafeteria'],
  churrascaria: ['churrasc', 'espetinho', 'picanha', 'restaurante', 'alimentacao', 'carne'],
  padaria: ['padaria', 'panificadora', 'confeitaria', 'pao', 'cafe', 'cafeteria', 'bolo', 'doce'],
  barbearia: ['barbearia', 'barbeiro', 'corte', 'cabeleireir', 'estetica', 'beleza', 'salao'],
  salao: ['salao', 'beleza', 'cabeleireir', 'manicure', 'pedicure', 'estetica', 'sobrancelha', 'maquiagem', 'hair'],
  clinica: ['clinica', 'odonto', 'dentista', 'medic', 'saude', 'fisio', 'psicol', 'estetica', 'laboratorio'],
  academia: ['academia', 'fitness', 'musculacao', 'crossfit', 'pilates', 'treinamento'],
  petshop: ['pet', 'veterinar', 'banho e tosa', 'racao', 'animal'],
  oficina: ['oficina', 'mecanica', 'auto', 'funilaria', 'borracharia', 'pneu', 'eletrica'],
};

const CNPJ_CACHE = new Map<string, { at: number; data: BrasilApiCnpjResponse | null }>();
const CNPJ_CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 horas

interface BrasilApiCnpjResponse {
  cnpj?: string;
  razao_social?: string;
  nome_fantasia?: string;
  descricao_situacao_cadastral?: string;
  cnae_fiscal_descricao?: string;
  cnaes_secundarios?: Array<{ descricao?: string }>;
  ddd_telefone_1?: string;
  ddd_telefone_2?: string;
  email?: string | null;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cep?: string;
  municipio?: string;
  uf?: string;
  data_inicio_atividade?: string;
  porte?: string;
  source_provider?: 'brasilapi' | 'minhareceita' | 'opencnpj' | 'cnpjws';
}

function normalizeAscii(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function decodeHtmlEntities(text: string): string {
  return (text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCharCode(n) : ' ';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    (html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function formatCep(raw: string): string {
  const d = (raw || '').replace(/\D/g, '');
  if (d.length !== 8) return '';
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

function isSocialNetworkUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('instagram.com') ||
    lower.includes('facebook.com') ||
    lower.includes('tiktok.com') ||
    lower.includes('linkedin.com') ||
    lower.includes('twitter.com') ||
    lower.includes('x.com/') ||
    lower.includes('youtube.com')
  );
}

export function isDirectoryDomain(url: string): boolean {
  const lower = (url || '').toLowerCase();
  return DIRECTORY_DOMAINS.some((d) => lower.includes(d));
}

export function isDirectoryOrListPage(url: string, title: string, snippet: string): boolean {
  const lowerUrl = (url || '').toLowerCase();
  const combined = `${title || ''} ${snippet || ''}`;
  if (
    /contatocerto\.com\.br\/(?!empresa\.php)/i.test(lowerUrl) ||
    lowerUrl.includes('cards.keenable.ai/w/') ||
    lowerUrl.includes('econodata.com.br/empresas/') ||
    lowerUrl.includes('casadosdados.com.br/solucao/cnpj/') && !/\/\d{14}/.test(lowerUrl) ||
    lowerUrl.includes('solutudo.com.br/empresas/') ||
    lowerUrl.includes('guiamais.com.br/') ||
    lowerUrl.includes('telelistas.net/') ||
    lowerUrl.includes('apontador.com.br/local/search')
  ) {
    return true;
  }
  if (
    /\blista\s+com\s+\d+\s+empresas?\b/i.test(combined) ||
    /:\s*lista\s+com\b/i.test(title || '') ||
    /^(?:as|os)\s+\d+\s+melhores\b|^melhores\s+[a-zà-ú\s]+\bem\b/i.test((title || '').trim()) ||
    /\brestaurantes\s+near\s+/i.test(title || '')
  ) {
    return true;
  }
  return false;
}

/**
 * Valida CNPJ brasileiro com dígitos verificadores (mod-11).
 * Impede que sequências numéricas aleatórias sejam confundidas com CNPJ.
 */
export function isValidCnpj(raw: string): boolean {
  const cnpj = (raw || '').replace(/\D/g, '');
  if (cnpj.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;

  const calcDigit = (base: string, weights: number[]): number => {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
      sum += Number(base[i]) * weights[i];
    }
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = calcDigit(cnpj.slice(0, 12), w1);
  const d2 = calcDigit(cnpj.slice(0, 13), w2);
  return d1 === Number(cnpj[12]) && d2 === Number(cnpj[13]);
}

export function extractValidCnpjs(text: string): string[] {
  const found = new Set<string>();
  const source = text || '';

  // 1. CNPJs formatados XX.XXX.XXX/XXXX-XX
  for (const m of source.matchAll(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (isValidCnpj(digits)) found.add(digits);
  }
  // 2. CNPJs em parâmetros/caminhos de URL (?cnpj=..., /cnpj/14digitos, /empresa/14digitos, /14digitos)
  for (const m of source.matchAll(/(?:cnpj=|\/cnpj\/|\/empresa\/|[-/])(\d{14})(?=\D|$)/gi)) {
    const digits = m[1];
    if (isValidCnpj(digits)) found.add(digits);
  }
  return Array.from(found);
}

/**
 * Remove CNPJs, CEPs e identificadores longos antes de procurar telefones,
 * evitando bug clássico de transformar primeiros dígitos de um CNPJ em telefone.
 */
export function stripNonPhoneNumbers(text: string): string {
  return (text || '')
    .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, ' ')
    .replace(/cnpj\s*[:=]?\s*\d{14}/gi, ' ')
    .replace(/\b\d{12,18}\b/g, ' ')
    .replace(/\b\d{5}-\d{3}\b/g, ' ')
    .replace(/\b\d{2}\/\d{2}\/\d{4}\b/g, ' ');
}

export function extractCleanBrazilianPhones(
  text: string,
  stateUf?: string,
  sourceCnpj?: string,
): string[] {
  const cleaned = stripNonPhoneNumbers(text);
  const out: string[] = [];
  const seen = new Set<string>();

  // Exige DDD formatado "(86)" ou prefixo "+55 86" ou separador explícito para reduzir falsos positivos
  const regex = /(?:\+55\s*|\b55\s+|\()([1-9]\d)\)?[\s.-]*(9\d{4}|\d{4})[\s.-]*(\d{4})\b/g;
  for (const m of cleaned.matchAll(regex)) {
    const candidate = `${m[1]}${m[2]}${m[3]}`;
    const valid = sanitizeBrazilianRealPhone(candidate, stateUf, sourceCnpj);
    if (valid && !seen.has(valid)) {
      seen.add(valid);
      out.push(valid);
    }
  }
  return out;
}

function extractValidEmails(htmlOrText: string, pageHost?: string): string[] {
  const text = decodeHtmlEntities(htmlOrText || '');
  const out: string[] = [];
  const seen = new Set<string>();
  const hostLower = (pageHost || '').replace(/^www\./, '').toLowerCase();

  for (const m of text.matchAll(/\b([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\b/gi)) {
    const email = m[1].toLowerCase();
    if (seen.has(email)) continue;
    const domain = email.split('@')[1] || '';
    if (!domain || domain.endsWith('.png') || domain.endsWith('.jpg') || domain.endsWith('.webp') || domain.endsWith('.svg')) continue;
    if (/^(?:noreply|no-reply|donotreply|support|suporte|privacidade|dpo|lgpd|abuse|webmaster)@/i.test(email)) continue;
    if (IGNORED_EMAIL_DOMAINS.some((d) => domain.includes(d))) continue;
    if (hostLower && isDirectoryDomain(`https://${hostLower}`) && domain.includes(hostLower)) continue;
    seen.add(email);
    out.push(email);
    if (out.length >= 3) break;
  }
  return out;
}

function extractSocialLinks(html: string): { instagram: string; facebook: string; whatsappLinks: string[] } {
  let instagram = '';
  let facebook = '';
  const whatsappLinks: string[] = [];

  for (const m of html.matchAll(/href=["'](https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9_.]{2,35})\/?)[^"']*["']/gi)) {
    const handle = m[2].toLowerCase();
    if (['p', 'reel', 'reels', 'explore', 'stories', 'accounts', 'share', 'about', 'legal'].includes(handle)) continue;
    if (['contatocerto', 'econodata', 'ueniweb', 'ifood', 'tripadvisor'].some((d) => handle.includes(d))) continue;
    if (!instagram) instagram = `https://instagram.com/${m[2]}`;
  }

  for (const m of html.matchAll(/href=["'](https?:\/\/(?:www\.)?facebook\.com\/([a-z0-9_.-]{3,60})\/?)[^"']*["']/gi)) {
    const handle = m[2].toLowerCase();
    if (['sharer', 'share', 'dialog', 'plugins', 'profile.php', 'pages'].includes(handle)) continue;
    if (['contatocerto', 'econodata', 'ueniweb', 'ifood', 'tripadvisor'].some((d) => handle.includes(d))) continue;
    if (!facebook) facebook = `https://facebook.com/${m[2]}`;
  }

  for (const m of html.matchAll(/(?:https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send\?[^"'>\s]*phone=))(\d{10,13})/gi)) {
    if (!whatsappLinks.includes(m[1])) whatsappLinks.push(m[1]);
  }

  return { instagram, facebook, whatsappLinks };
}

function extractTelLinks(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/href=["']tel:([^"']+)["']/gi)) {
    const raw = m[1].trim();
    if (raw && !out.includes(raw)) out.push(raw);
  }
  return out;
}

function formatCnpjDisplay(cnpj: string): string {
  const d = (cnpj || '').replace(/\D/g, '');
  if (d.length !== 14) return d;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function matchesCityLoose(foundCity: string, targetCity: string): boolean {
  const a = normalizeAscii(foundCity).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const b = normalizeAscii(targetCity).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!a || !b) return true;
  return a === b || a.includes(b) || b.includes(a);
}

function matchesNicheSanity(
  companyName: string,
  cnaeDescription: string,
  params: TavilySearchParams,
): boolean {
  const nicheNorm = normalizeAscii(params.niche);
  const haystack = normalizeAscii(`${companyName} ${cnaeDescription}`);
  if (!nicheNorm || !cnaeDescription) return true;

  // Se o texto menciona o próprio termo do nicho ou palavra-chave, aceita direto
  if (haystack.includes(nicheNorm.slice(0, Math.min(6, nicheNorm.length)))) return true;

  // Checa sinônimos conhecidos do nicho
  for (const [key, synonyms] of Object.entries(NICHE_SYNONYMS)) {
    if (nicheNorm.includes(key)) {
      return synonyms.some((s) => haystack.includes(normalizeAscii(s)));
    }
  }

  // Sem sinônimos cadastrados, aplica filtro apenas contra serviços claramente contábeis/software de diretório
  if (/(?:contabilidade|escritorio de advocacia|desenvolvimento de programas de computador|portal|provedores de conteudo)/.test(haystack)) {
    return false;
  }
  return true;
}

function cleanBusinessTitle(rawTitle: string): string {
  const cleaned = decodeHtmlEntities(rawTitle || '')
    .split(/\s[|\-–—]\s/)[0]
    .replace(/\s*\(@[^)]+\)\s*/g, '')
    .replace(/\s*•\s*Instagram.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 120);
}

function safeResolveUrl(href: string, baseUrl: string): string {
  try {
    const resolved = new URL(href, baseUrl).href;
    return isValidPublicSourceUrl(resolved) ? resolved : '';
  } catch {
    return '';
  }
}

export async function fetchPublicHtml(
  url: string,
  timeoutMs = 7000,
  maxBytes = 480_000,
): Promise<{ html: string; finalUrl: string; host: string } | null> {
  if (!isValidPublicSourceUrl(url)) return null;
  // Evita tentar baixar redes sociais bloqueadas por loginwall
  if (isSocialNetworkUrl(url)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AgenciaDigitalIA/1.0)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
      },
    });
    if (!resp.ok) return null;
    if (!isValidPublicSourceUrl(resp.url || url)) return null;
    const ctype = (resp.headers.get('content-type') || '').toLowerCase();
    if (ctype && !ctype.includes('html') && !ctype.includes('json') && !ctype.includes('xml') && !ctype.includes('text')) {
      return null;
    }

    const reader = resp.body?.getReader();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let total = 0;
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        html += decoder.decode(value, { stream: true });
      }
      html += decoder.decode();
      try {
        await reader.cancel();
      } catch {
        // ignore cancel errors
      }
    } else {
      html = (await resp.text()).slice(0, maxBytes);
    }

    const finalUrl = resp.url || url;
    let host = '';
    try {
      host = new URL(finalUrl).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      host = '';
    }
    return { html, finalUrl, host };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonLdBusinesses(
  html: string,
  pageUrl: string,
  stateUf: string,
  isDir: boolean,
): DeepExtractedBusiness[] {
  const results: DeepExtractedBusiness[] = [];
  const allowedTypes = /localbusiness|restaurant|foodestablishment|bakery|barorpub|cafeorcoffeeshop|fastfoodrestaurant|store|beautysalon|hairsalon|healthandbeautybusiness|dentist|medicalclinic|autorepair|petstore|exercise\w*|lodgingbusiness/i;

  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      visit(obj['@graph']);
    }
    if (Array.isArray(obj.itemListElement)) {
      for (const el of obj.itemListElement) {
        if (el && typeof el === 'object') {
          const itemObj = (el as Record<string, unknown>).item || el;
          visit(itemObj);
        }
      }
    }
    const typeVal = Array.isArray(obj['@type']) ? obj['@type'].join(' ') : String(obj['@type'] || '');
    if (!allowedTypes.test(typeVal)) return;

    const name = decodeHtmlEntities(String(obj.name || '')).trim();
    if (!name || isSuspiciousBusinessName(name)) return;

    const rawPhone = String(obj.telephone || '');
    const phone = sanitizeBrazilianRealPhone(rawPhone, stateUf);

    let address = '';
    let neighborhood = '';
    let cep = '';
    if (typeof obj.address === 'string') {
      address = obj.address.trim();
    } else if (obj.address && typeof obj.address === 'object') {
      const addr = obj.address as Record<string, unknown>;
      const street = String(addr.streetAddress || '').trim();
      const loc = String(addr.addressLocality || '').trim();
      const reg = String(addr.addressRegion || '').trim();
      cep = formatCep(String(addr.postalCode || ''));
      address = [street, loc && reg ? `${loc}/${reg}` : loc].filter(Boolean).join(' · ');
      neighborhood = String(addr.district || '').trim();
    }

    let instagram = '';
    let facebook = '';
    const sameAs = Array.isArray(obj.sameAs) ? obj.sameAs : typeof obj.sameAs === 'string' ? [obj.sameAs] : [];
    for (const s of sameAs) {
      const url = String(s || '').trim();
      if (url.toLowerCase().includes('instagram.com') && !instagram) instagram = sanitizeInstagramHandleOrUrl(url);
      if (url.toLowerCase().includes('facebook.com') && !facebook) facebook = sanitizeInstagramHandleOrUrl(url);
    }

    const objUrl = typeof obj.url === 'string' ? sanitizeWebsiteUrl(obj.url) : '';
    const officialWebsite = objUrl && !isDirectoryDomain(objUrl) && !isSocialNetworkUrl(objUrl) ? objUrl : '';
    const sourceUrl = objUrl && isValidPublicSourceUrl(objUrl) ? objUrl : pageUrl;
    const emailRaw = String(obj.email || '').replace(/^mailto:/i, '').trim().toLowerCase();
    const email = emailRaw && emailRaw.includes('@') && !IGNORED_EMAIL_DOMAINS.some((d) => emailRaw.includes(d)) ? emailRaw : '';

    // Ignora entradas totalmente vazias de diretórios
    if (isDir && !phone && !address && !officialWebsite && !instagram) return;

    results.push({
      company_name: name.slice(0, 140),
      phone,
      whatsapp: '',
      whatsapp_evidence: '',
      email,
      address: address.slice(0, 180),
      neighborhood: neighborhood.slice(0, 80),
      cep,
      official_website: officialWebsite,
      instagram,
      facebook,
      activity_description: String(obj.description || '').trim().slice(0, 220),
      source_url: sourceUrl,
      origin_kind: 'json_ld',
    });
  };

  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const raw = (m[1] || '').trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      visit(parsed);
    } catch {
      continue;
    }
  }
  return results;
}

function parseDirectoryCnpjRows(
  html: string,
  pageUrl: string,
  stateUf: string,
): { rows: DeepExtractedBusiness[]; cnpjs: string[] } {
  const rows: DeepExtractedBusiness[] = [];
  const cnpjSet = new Set<string>();

  // Padrão genérico de links de diretórios para páginas de empresa com CNPJ de 14 dígitos
  const linkRegex = /<a[^>]+href=["']([^"']*(?:cnpj=|\/cnpj\/|\/empresa\/)[^"']*)["'][^>]*>([\s\S]*?)<\/a>([\s\S]{0,360})/gi;
  for (const m of html.matchAll(linkRegex)) {
    const href = m[1];
    const cnpjMatch = href.match(/(\d{14})/);
    if (!cnpjMatch) continue;
    const cnpj = cnpjMatch[1];
    if (!isValidCnpj(cnpj)) continue;
    cnpjSet.add(cnpj);

    const anchorText = stripTags(m[2]).slice(0, 120);
    const rawTail = m[3].split(/<\/tr>/i)[0] || m[3];
    const tailText = stripTags(rawTail).slice(0, 260);
    if (!anchorText || isSuspiciousBusinessName(anchorText)) continue;

    const phones = extractCleanBrazilianPhones(tailText, stateUf, cnpj);
    const phone = phones[0] || '';
    const hasWa = /whatsapp|wa\.me|zap/i.test(tailText);

    // Tenta extrair bairro/endereço da própria linha (sem vazar tags como "celular e-mail")
    let address = '';
    let neighborhood = '';
    const pinMatch = tailText.match(/📍\s*([^·☎|]{4,120})/);
    if (pinMatch) {
      address = pinMatch[1]
        .replace(/\s+(?:celular|e-?mail|whatsapp|mostramos|ver\s+mais|ver\s+contato|telefone\s+fixo)[\s\S]*$/i, '')
        .trim();
    }
    const parts = tailText.split('·').map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0 && parts[0].length <= 45 && !/\d{4}|micro|empresa|ltda|mei/i.test(parts[0])) {
      neighborhood = parts[0];
    }

    const detailUrl = safeResolveUrl(href, pageUrl) || pageUrl;
    rows.push({
      company_name: anchorText,
      cnpj,
      phone,
      whatsapp: hasWa && phone ? phone : '',
      whatsapp_evidence: hasWa && phone ? `Menção explícita ao WhatsApp na fonte ${pageUrl}.` : '',
      email: '',
      address,
      neighborhood,
      cep: (tailText.match(/\b\d{5}-\d{3}\b/) || [])[0] || '',
      official_website: '',
      instagram: '',
      facebook: '',
      activity_description: `CNPJ ${formatCnpjDisplay(cnpj)}${neighborhood ? ` · ${neighborhood}` : ''}`.slice(0, 200),
      source_url: detailUrl,
      origin_kind: 'directory_html',
    });
  }

  // Captura quaisquer outros CNPJs válidos soltos no HTML (até 150 por página)
  for (const cnpj of extractValidCnpjs(html)) {
    cnpjSet.add(cnpj);
    if (cnpjSet.size >= 150) break;
  }

  return { rows, cnpjs: Array.from(cnpjSet) };
}

function parseKeenableCardsHtml(html: string, pageUrl: string, stateUf: string): DeepExtractedBusiness[] {
  if (!pageUrl.toLowerCase().includes('cards.keenable.ai/')) return [];
  const text = stripTags(html);
  const out: DeepExtractedBusiness[] = [];

  // Divide em blocos de locais quando houver padrão de telefone + endereço brasileiro
  const segments = text.split(/(?=(?:[A-ZÀ-Ú][^\n]{2,55}\s+(?:Restaurant|Pizzeria|Fast Food|Bakery|Bar|Café|Cafe|Salon|Barber|Clinic|Store|Restaurante|Pizzaria|Lanchonete|Hamburgueria|Churrascaria)))/g);
  for (const seg of segments) {
    const match = seg.match(
      /^(.{3,65}?)\s+(Restaurant|Pizzeria|Fast Food Restaurant|Hamburger Restaurant|Bakery|Bar|Café|Cafe|Salon|Barber Shop|Clinic|Store|Restaurante|Pizzaria|Lanchonete|Hamburgueria|Churrascaria)\s+([\s\S]{10,240})$/,
    );
    if (!match) continue;
    const name = match[1].replace(/^.*?found\.\s*/i, '').trim();
    const category = match[2].trim();
    const body = match[3].trim();
    if (!name || isSuspiciousBusinessName(name)) continue;

    const phones = extractCleanBrazilianPhones(body, stateUf);
    const phone = phones[0] || '';
    const cep = (body.match(/\b\d{5}-\d{3}\b/) || [])[0] || '';
    const addrMatch = body.match(/^([\s\S]{6,140}?(?:\d{5}-\d{3}|Brazil|Brasil))/);
    const address = addrMatch ? addrMatch[1].replace(/\bBrazil\b/i, '').trim().replace(/[,\s]+$/, '') : '';
    const hoursMatch = body.match(/Hours\s+([^+]+?)(?:\+55|\(|$)/i);
    const hours = hoursMatch ? hoursMatch[1].trim() : '';

    out.push({
      company_name: name,
      phone,
      whatsapp: '',
      whatsapp_evidence: '',
      email: '',
      address,
      neighborhood: '',
      cep,
      official_website: '',
      instagram: '',
      facebook: '',
      activity_description: [category, hours ? `Horário: ${hours}` : ''].filter(Boolean).join(' · ').slice(0, 220),
      source_url: pageUrl,
      origin_kind: 'cards_html',
    });
  }
  return out;
}

function parseDirectWebsiteHtml(
  html: string,
  pageUrl: string,
  host: string,
  fallbackTitle: string,
  stateUf: string,
): DeepExtractedBusiness | null {
  const isDir = isDirectoryDomain(pageUrl);
  if (isDir) return null;

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = titleMatch ? stripTags(titleMatch[1]) : fallbackTitle;
  const companyName = cleanBusinessTitle(rawTitle) || cleanBusinessTitle(fallbackTitle);
  if (!companyName || isSuspiciousBusinessName(companyName)) return null;

  const telLinks = extractTelLinks(html);
  const social = extractSocialLinks(html);
  const plain = stripTags(html).slice(0, 12_000);
  const cnpjs = extractValidCnpjs(html);
  const primaryCnpj = cnpjs[0] || '';

  let phone = '';
  for (const t of telLinks) {
    const valid = sanitizeBrazilianRealPhone(t, stateUf, primaryCnpj);
    if (valid) {
      phone = valid;
      break;
    }
  }
  if (!phone) {
    const phones = extractCleanBrazilianPhones(plain, stateUf, primaryCnpj);
    phone = phones[0] || '';
  }

  let whatsapp = '';
  let waEvidence = '';
  for (const waRaw of social.whatsappLinks) {
    const validWa = sanitizeBrazilianRealPhone(waRaw, stateUf, primaryCnpj);
    if (validWa) {
      whatsapp = validWa;
      waEvidence = `Link direto de WhatsApp publicado no site ${host}.`;
      break;
    }
  }
  if (!whatsapp && phone && /whatsapp|wa\.me|zap/i.test(plain)) {
    whatsapp = phone;
    waEvidence = `Menção textual ao WhatsApp no site público ${host}.`;
  }

  const emails = extractValidEmails(html, host);
  const cep = (plain.match(/\b\d{5}-\d{3}\b/) || [])[0] || '';

  return {
    company_name: companyName,
    cnpj: primaryCnpj || undefined,
    phone,
    whatsapp,
    whatsapp_evidence: waEvidence,
    email: emails[0] || '',
    address: '',
    neighborhood: '',
    cep,
    official_website: sanitizeWebsiteUrl(pageUrl),
    instagram: social.instagram,
    facebook: social.facebook,
    activity_description: plain.slice(0, 220),
    source_url: pageUrl,
    origin_kind: 'website_html',
  };
}

let cnpjWsLastCallAt = 0;

function normalizeOpenCnpjResponse(raw: Record<string, unknown>, cleanCnpj: string): BrasilApiCnpjResponse {
  const telefones = Array.isArray(raw.telefones)
    ? (raw.telefones as Array<{ ddd?: string; numero?: string; is_fax?: boolean }>).filter((t) => !t?.is_fax)
    : [];
  const phone1 = telefones[0] ? `${telefones[0].ddd || ''}${telefones[0].numero || ''}` : '';
  const phone2 = telefones[1] ? `${telefones[1].ddd || ''}${telefones[1].numero || ''}` : '';
  const cnaesList = Array.isArray(raw.cnaes) ? (raw.cnaes as Array<{ codigo?: string; descricao?: string }>) : [];
  const primaryDesc =
    typeof raw.cnae_fiscal_descricao === 'string'
      ? raw.cnae_fiscal_descricao
      : cnaesList[0]?.descricao || String(raw.cnae_principal || '');
  const tipoLogr = typeof raw.tipo_logradouro === 'string' ? raw.tipo_logradouro.trim() : '';
  const logr = typeof raw.logradouro === 'string' ? raw.logradouro.trim() : '';
  const fullStreet = [tipoLogr, logr].filter(Boolean).join(' ').trim();

  return {
    cnpj: String(raw.cnpj || cleanCnpj),
    razao_social: typeof raw.razao_social === 'string' ? raw.razao_social : '',
    nome_fantasia: typeof raw.nome_fantasia === 'string' ? raw.nome_fantasia : '',
    descricao_situacao_cadastral:
      typeof raw.situacao_cadastral === 'string' ? raw.situacao_cadastral.toUpperCase() : '',
    cnae_fiscal_descricao: primaryDesc,
    cnaes_secundarios: cnaesList.slice(1).map((c) => ({ descricao: c.descricao || '' })),
    ddd_telefone_1: phone1,
    ddd_telefone_2: phone2,
    email: typeof raw.email === 'string' ? raw.email : null,
    logradouro: fullStreet,
    numero: typeof raw.numero === 'string' ? raw.numero : '',
    complemento: typeof raw.complemento === 'string' ? raw.complemento : '',
    bairro: typeof raw.bairro === 'string' ? raw.bairro : '',
    cep: typeof raw.cep === 'string' ? raw.cep : '',
    municipio: typeof raw.municipio === 'string' ? raw.municipio : '',
    uf: typeof raw.uf === 'string' ? raw.uf : '',
    data_inicio_atividade: typeof raw.data_inicio_atividade === 'string' ? raw.data_inicio_atividade : '',
    porte: typeof raw.porte_empresa === 'string' ? raw.porte_empresa : '',
    source_provider: 'opencnpj',
  };
}

function normalizeCnpjWsResponse(raw: Record<string, unknown>, cleanCnpj: string): BrasilApiCnpjResponse {
  const est = (raw.estabelecimento && typeof raw.estabelecimento === 'object'
    ? raw.estabelecimento
    : {}) as Record<string, unknown>;
  const ativ = (est.atividade_principal && typeof est.atividade_principal === 'object'
    ? est.atividade_principal
    : {}) as Record<string, unknown>;
  const ativSec = Array.isArray(est.atividades_secundarias)
    ? (est.atividades_secundarias as Array<Record<string, unknown>>)
    : [];
  const estado = (est.estado && typeof est.estado === 'object' ? est.estado : {}) as Record<string, unknown>;
  const cidade = (est.cidade && typeof est.cidade === 'object' ? est.cidade : {}) as Record<string, unknown>;
  const phone1 = [est.ddd1, est.telefone1].filter(Boolean).join('');
  const phone2 = [est.ddd2, est.telefone2].filter(Boolean).join('');
  const logr = [est.tipo_logradouro, est.logradouro].filter(Boolean).join(' ').trim();

  return {
    cnpj: String(est.cnpj || cleanCnpj),
    razao_social: typeof raw.razao_social === 'string' ? raw.razao_social : '',
    nome_fantasia: typeof est.nome_fantasia === 'string' ? est.nome_fantasia : '',
    descricao_situacao_cadastral:
      typeof est.situacao_cadastral === 'string' ? est.situacao_cadastral.toUpperCase() : '',
    cnae_fiscal_descricao: typeof ativ.descricao === 'string' ? ativ.descricao : '',
    cnaes_secundarios: ativSec.map((c) => ({ descricao: typeof c.descricao === 'string' ? c.descricao : '' })),
    ddd_telefone_1: phone1,
    ddd_telefone_2: phone2,
    email: typeof est.email === 'string' ? est.email : null,
    logradouro: logr,
    numero: typeof est.numero === 'string' ? est.numero : '',
    complemento: typeof est.complemento === 'string' ? est.complemento : '',
    bairro: typeof est.bairro === 'string' ? est.bairro : '',
    cep: typeof est.cep === 'string' ? est.cep : '',
    municipio: typeof cidade.nome === 'string' ? cidade.nome : '',
    uf: typeof estado.sigla === 'string' ? estado.sigla : '',
    data_inicio_atividade: typeof est.data_inicio_atividade === 'string' ? est.data_inicio_atividade : '',
    source_provider: 'cnpjws',
  };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6000): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AgenciaDigitalIA/1.0', Accept: 'application/json' },
    });
    if (!resp.ok) return { status: resp.status, data: null };
    const json = (await resp.json()) as Record<string, unknown>;
    return { status: resp.status, data: json };
  } catch {
    return { status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Consulta CNPJ usando cascata de 4 APIs públicas gratuitas da Receita Federal (sem chave):
 * 1) BrasilAPI -> 2) Minha Receita -> 3) OpenCNPJ -> 4) CNPJ.ws público (limite 3 req/min).
 */
export async function fetchBrasilApiCnpj(cnpj: string): Promise<BrasilApiCnpjResponse | null> {
  const clean = (cnpj || '').replace(/\D/g, '');
  if (!isValidCnpj(clean)) return null;

  const cached = CNPJ_CACHE.get(clean);
  if (cached && Date.now() - cached.at < CNPJ_CACHE_TTL_MS) {
    return cached.data;
  }

  // 1. BrasilAPI (principal)
  const br = await fetchJsonWithTimeout(`https://brasilapi.com.br/api/cnpj/v1/${clean}`, 6000);
  if (br.data) {
    const parsed: BrasilApiCnpjResponse = { ...(br.data as BrasilApiCnpjResponse), source_provider: 'brasilapi' };
    CNPJ_CACHE.set(clean, { at: Date.now(), data: parsed });
    return parsed;
  }
  if (br.status === 404) {
    CNPJ_CACHE.set(clean, { at: Date.now(), data: null });
    return null;
  }

  // 2. Minha Receita (espelho aberto ultrarrápido, mesmo formato)
  const mr = await fetchJsonWithTimeout(`https://minhareceita.org/${clean}`, 6000);
  if (mr.data) {
    const parsed: BrasilApiCnpjResponse = { ...(mr.data as BrasilApiCnpjResponse), source_provider: 'minhareceita' };
    CNPJ_CACHE.set(clean, { at: Date.now(), data: parsed });
    return parsed;
  }
  if (mr.status === 404) {
    CNPJ_CACHE.set(clean, { at: Date.now(), data: null });
    return null;
  }

  // 3. OpenCNPJ (API pública gratuita com telefones e e-mail)
  const oc = await fetchJsonWithTimeout(`https://api.opencnpj.org/${clean}`, 6000);
  if (oc.data) {
    const parsed = normalizeOpenCnpjResponse(oc.data, clean);
    CNPJ_CACHE.set(clean, { at: Date.now(), data: parsed });
    return parsed;
  }

  // 4. CNPJ.ws público (contingência com respeito ao limite de 3 req/min)
  if (Date.now() - cnpjWsLastCallAt >= 20_500) {
    cnpjWsLastCallAt = Date.now();
    const cw = await fetchJsonWithTimeout(`https://publica.cnpj.ws/cnpj/${clean}`, 6500);
    if (cw.data) {
      const parsed = normalizeCnpjWsResponse(cw.data, clean);
      CNPJ_CACHE.set(clean, { at: Date.now(), data: parsed });
      return parsed;
    }
  }

  return null;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

function detectPaywallNotice(url: string, title: string, html: string): string {
  const plain = stripTags(html).slice(0, 4000);
  const hasLoginWall = /crie?\s+(?:sua\s+)?conta\s+gr[aá]tis|veja\s+o\s+n[uú]mero\s+inteiro|abra\s+a\s+lista\s+completa|•••/i.test(plain);
  if (!hasLoginWall) return '';

  const titleMatch = (title || '').match(/(\d{2,4})\s+(?:empresas|restaurantes|pizzarias|lanchonetes|estabelecimentos|lojas|cl[ií]nicas|barbearias)/i);
  const bodyMatch = plain.match(/(\d{2,4})\s+(?:empresas|restaurantes|pizzarias|lanchonetes|estabelecimentos|lojas|cl[ií]nicas|barbearias)/i);
  const count = titleMatch?.[1] || bodyMatch?.[1];
  if (!count) return '';

  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    // keep raw
  }
  return `${host} exibe prévia pública de uma lista com ${count} registros (restante restrito a login na fonte).`;
}

export async function expandAndEnrichPublicPages(
  rawResults: EngineSearchResult[],
  params: TavilySearchParams,
  onProgress?: (message: string) => void,
): Promise<DeepExtractionSummary> {
  const stateUf = params.state.toUpperCase();
  const citySlug = normalizeAscii(params.city).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const cityNorm = normalizeAscii(params.city);
  const safeResults = rawResults.filter((r) => isValidPublicSourceUrl(r.url) && !isSocialNetworkUrl(r.url));

  const urlOrTitleHasCity = (r: EngineSearchResult) => {
    const combined = normalizeAscii(`${r.url} ${r.title}`);
    return Boolean(cityNorm && (combined.includes(cityNorm) || (citySlug && combined.includes(citySlug))));
  };

  // Prioriza páginas específicas da cidade alvo (lista/diretório local, CNPJ local e sites próprios)
  const prioritized = [...safeResults].sort((a, b) => {
    const score = (r: EngineSearchResult) => {
      let s = 0;
      const hasCity = urlOrTitleHasCity(r);
      if (hasCity) s += 60;
      if (isDirectoryOrListPage(r.url, r.title, r.content)) s += hasCity ? 50 : 10;
      if (extractValidCnpjs(`${r.url} ${r.title} ${r.content}`).length > 0) s += hasCity ? 45 : 25;
      if (r.url.toLowerCase().includes('cards.keenable.ai/')) s += 45;
      if (!isDirectoryDomain(r.url)) s += hasCity ? 30 : 5;
      return s;
    };
    return score(b) - score(a);
  });

  const isUnlimited = params.max_results <= 0;
  const maxPages = isUnlimited
    ? 25
    : params.search_depth === 'advanced'
      ? Math.min(25, Math.max(14, Math.ceil(params.max_results / 3)))
      : Math.min(18, Math.max(10, Math.ceil(params.max_results / 4)));
  const pagesToFetch = prioritized.slice(0, maxPages);
  const businesses: DeepExtractedBusiness[] = [];
  const cnpjSourceMap = new Map<string, string>();
  const paywallNotices: string[] = [];
  let pagesFetched = 0;
  let directoryPagesExpanded = 0;

  // Coleta CNPJs presentes diretamente nas URLs/snippets da busca (prioriza páginas da cidade alvo)
  for (const r of prioritized) {
    for (const cnpj of extractValidCnpjs(`${r.url} ${r.title} ${r.content}`)) {
      if (!cnpjSourceMap.has(cnpj)) cnpjSourceMap.set(cnpj, r.url);
    }
  }

  onProgress?.(`Lendo ${pagesToFetch.length} página(s) pública(s) para extrair contatos reais...`);

  await runWithConcurrency(pagesToFetch, 4, async (item) => {
    const fetched = await fetchPublicHtml(item.url, 6500, 420_000);
    if (!fetched) return;
    pagesFetched += 1;

    const isList = isDirectoryOrListPage(fetched.finalUrl, item.title, item.content);
    const isDir = isList || isDirectoryDomain(fetched.finalUrl);
    const hasCityInPage = urlOrTitleHasCity({ ...item, url: fetched.finalUrl });

    if (isList) {
      directoryPagesExpanded += 1;
      // Só emite aviso de paywall da cidade alvo (evita números estaduais enganosos)
      if (hasCityInPage) {
        const notice = detectPaywallNotice(fetched.finalUrl, item.title, fetched.html);
        if (notice && !paywallNotices.includes(notice)) paywallNotices.push(notice);
      }
    }

    // 1. JSON-LD estruturado (se houver)
    const ldItems = parseJsonLdBusinesses(fetched.html, fetched.finalUrl, stateUf, isDir);
    for (const b of ldItems) businesses.push(b);

    // 2. Cartões públicos (ex.: cards.keenable.ai/w/...)
    const cardItems = parseKeenableCardsHtml(fetched.html, fetched.finalUrl, stateUf);
    for (const b of cardItems) businesses.push(b);

    // 3. Diretórios/listas com links de CNPJ (ex.: contatocerto, dabradata, consultarcnpjonline, pj.bio)
    if (isDir) {
      const dir = parseDirectoryCnpjRows(fetched.html, fetched.finalUrl, stateUf);
      for (const b of dir.rows) {
        // Só mantém linhas brutas de diretórios que sejam da cidade alvo (as demais aguardam confirmação da Receita Federal)
        if (hasCityInPage) {
          businesses.push({
            ...b,
            address: b.address.replace(/\b(Rua|Avenida|Av\.?)\s+\1\b/gi, '$1'),
          });
        }
        if (b.cnpj && !cnpjSourceMap.has(b.cnpj)) cnpjSourceMap.set(b.cnpj, b.source_url || fetched.finalUrl);
      }
      if (hasCityInPage || !isList) {
        for (const c of dir.cnpjs) {
          if (!cnpjSourceMap.has(c)) cnpjSourceMap.set(c, fetched.finalUrl);
        }
      }
    } else {
      // 4. Site oficial da própria empresa
      const direct = parseDirectWebsiteHtml(fetched.html, fetched.finalUrl, fetched.host, item.title, stateUf);
      if (direct) {
        businesses.push(direct);
        if (direct.cnpj && !cnpjSourceMap.has(direct.cnpj)) {
          cnpjSourceMap.set(direct.cnpj, fetched.finalUrl);
        }
      }
    }
  });

  // 5. Enriquece CNPJs válidos via API pública oficial da Receita Federal (BrasilAPI)
  // Ordena priorizando CNPJs descobertos em páginas que citam a cidade alvo
  const orderedCnpjs = Array.from(cnpjSourceMap.entries())
    .sort((a, b) => {
      const aLocal = citySlug && normalizeAscii(a[1]).includes(citySlug) ? 1 : 0;
      const bLocal = citySlug && normalizeAscii(b[1]).includes(citySlug) ? 1 : 0;
      return bLocal - aLocal;
    })
    .map(([cnpj]) => cnpj);

  const maxCnpjs = isUnlimited ? 150 : Math.max(30, params.max_results);
  const cnpjsToEnrich = orderedCnpjs.slice(0, maxCnpjs);
  const rejectedCnpjs = new Set<string>();
  let cnpjsEnriched = 0;

  if (cnpjsToEnrich.length > 0) {
    onProgress?.(
      `Enriquecendo ${cnpjsToEnrich.length} CNPJ(s) reais via bases gratuitas (BrasilAPI, Minha Receita, OpenCNPJ e CNPJ.ws)...`,
    );
    const enrichedList = await runWithConcurrency(cnpjsToEnrich, 5, async (cnpj) => {
      const info = await fetchBrasilApiCnpj(cnpj);
      if (!info) return null;

      // Apenas empresas ATIVAS
      const status = (info.descricao_situacao_cadastral || '').toUpperCase();
      if (status && status !== 'ATIVA') {
        rejectedCnpjs.add(cnpj);
        return null;
      }

      // Verifica estado e cidade alvo
      if (info.uf && info.uf.toUpperCase() !== stateUf) {
        rejectedCnpjs.add(cnpj);
        return null;
      }
      if (info.municipio && !matchesCityLoose(info.municipio, params.city)) {
        rejectedCnpjs.add(cnpj);
        return null;
      }

      const displayName = (info.nome_fantasia || info.razao_social || '').trim();
      if (!displayName || isSuspiciousBusinessName(displayName)) {
        rejectedCnpjs.add(cnpj);
        return null;
      }

      const cnaeText = [
        info.cnae_fiscal_descricao || '',
        ...(info.cnaes_secundarios || []).slice(0, 3).map((c) => c.descricao || ''),
      ].join(' · ');
      if (!matchesNicheSanity(displayName, cnaeText, params)) {
        rejectedCnpjs.add(cnpj);
        return null;
      }

      const phone1 = sanitizeBrazilianRealPhone(info.ddd_telefone_1 || '', stateUf, cnpj);
      const phone2 = sanitizeBrazilianRealPhone(info.ddd_telefone_2 || '', stateUf, cnpj);
      const bestPhone = phone1 || phone2 || '';
      const rawEmail = (info.email || '').trim().toLowerCase();
      const email =
        rawEmail && rawEmail.includes('@') && !IGNORED_EMAIL_DOMAINS.some((d) => rawEmail.includes(d))
          ? rawEmail
          : '';

      const addressParts = [
        [info.logradouro, info.numero].filter(Boolean).join(', '),
        info.complemento || '',
      ].filter(Boolean);
      const address = addressParts.join(' - ').trim();
      const cep = formatCep(info.cep || '');
      const sourceUrl =
        info.source_provider === 'minhareceita'
          ? `https://minhareceita.org/${cnpj}`
          : info.source_provider === 'opencnpj'
            ? `https://api.opencnpj.org/${cnpj}`
            : info.source_provider === 'cnpjws'
              ? `https://publica.cnpj.ws/cnpj/${cnpj}`
              : `https://brasilapi.com.br/api/cnpj/v1/${cnpj}`;
      const providerTag =
        info.source_provider === 'minhareceita'
          ? 'Minha Receita'
          : info.source_provider === 'opencnpj'
            ? 'OpenCNPJ'
            : info.source_provider === 'cnpjws'
              ? 'CNPJ.ws'
              : 'BrasilAPI';
      const discoveryUrl = cnpjSourceMap.get(cnpj) || sourceUrl;
      const descParts = [
        info.cnae_fiscal_descricao || '',
        `CNPJ ${formatCnpjDisplay(cnpj)} (Ativa · ${providerTag})`,
        info.data_inicio_atividade ? `aberta em ${info.data_inicio_atividade}` : '',
        phone2 && phone2 !== bestPhone ? `Tel. 2: ${phone2}` : '',
        discoveryUrl !== sourceUrl ? `Encontrada em ${new URL(discoveryUrl).hostname.replace(/^www\./, '')}` : '',
      ].filter(Boolean);

      return {
        company_name: displayName.slice(0, 140),
        cnpj,
        phone: bestPhone,
        whatsapp: '',
        whatsapp_evidence: '',
        email,
        address: address.slice(0, 180),
        neighborhood: (info.bairro || '').trim().slice(0, 80),
        cep,
        official_website: '',
        instagram: '',
        facebook: '',
        activity_description: descParts.join(' · ').slice(0, 260),
        source_url: discoveryUrl,
        origin_kind: 'brasilapi_cnpj' as const,
      };
    });

    const brasilApiRows = enrichedList.filter((x): x is NonNullable<typeof x> => x !== null);
    cnpjsEnriched = brasilApiRows.length;

    // Remove linhas brutas de diretório cujo CNPJ falhou na checagem da Receita Federal (outra cidade/inativa/nicho errado)
    if (rejectedCnpjs.size > 0) {
      for (let i = businesses.length - 1; i >= 0; i--) {
        const b = businesses[i];
        if (b.origin_kind === 'directory_html' && b.cnpj && rejectedCnpjs.has(b.cnpj)) {
          businesses.splice(i, 1);
        }
      }
    }

    // Coloca dados oficiais da Receita Federal na frente (prioridade máxima na deduplicação)
    businesses.unshift(...brasilApiRows);
  }

  return {
    businesses,
    pagesFetched,
    cnpjsFound: cnpjSourceMap.size,
    cnpjsEnriched,
    directoryPagesExpanded,
    paywallNotices,
  };
}
