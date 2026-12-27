import type { TavilySearchParams } from '../src/types/domain.ts';
import {
  cleanCompanyNameForCity,
  isSuspiciousBusinessName,
  sanitizeBrazilianRealPhone,
  sanitizeInstagramHandleOrUrl,
  sanitizeWebsiteUrl,
} from './leadVerifier.ts';
import type { DeepExtractedBusiness } from './publicPageExtractor.ts';

const OSM_USER_AGENT = 'AgenciaDigitalIA/1.0 (prospeccao-publica-br)';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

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

const FREE_SOURCE_STATUS_CATALOG = [
  {
    id: 'overpass',
    name: 'OpenStreetMap Overpass',
    url: 'https://overpass-api.de',
    category: 'mapas',
    requires_key: false,
    description: 'Busca empresas reais por cidade e categoria (telefone, site, endereço, CEP e Instagram).',
  },
  {
    id: 'nominatim',
    name: 'OpenStreetMap Nominatim',
    url: 'https://nominatim.openstreetmap.org',
    category: 'mapas',
    requires_key: false,
    description: 'Geocodificação e busca por nome/nicho com endereço completo e extratags comerciais.',
  },
  {
    id: 'photon',
    name: 'Photon (Komoot)',
    url: 'https://photon.komoot.io',
    category: 'mapas',
    requires_key: false,
    description: 'Busca aberta rápida baseada em OSM com tolerância a erros de digitação.',
  },
  {
    id: 'brasilapi',
    name: 'BrasilAPI CNPJ',
    url: 'https://brasilapi.com.br',
    category: 'cnpj',
    requires_key: false,
    description: 'Consulta pública gratuita de CNPJ ativo da Receita Federal.',
  },
  {
    id: 'minhareceita',
    name: 'Minha Receita',
    url: 'https://minhareceita.org',
    category: 'cnpj',
    requires_key: false,
    description: 'Espelho aberto gratuito da Receita Federal (fallback automático de CNPJ).',
  },
  {
    id: 'opencnpj',
    name: 'OpenCNPJ',
    url: 'https://api.opencnpj.org',
    category: 'cnpj',
    requires_key: false,
    description: 'Base pública gratuita de empresas brasileiras com telefones e e-mail (fallback).',
  },
  {
    id: 'cnpjws',
    name: 'CNPJ.ws Público',
    url: 'https://publica.cnpj.ws',
    category: 'cnpj',
    requires_key: false,
    description: 'API pública de contingência para CNPJ (até 3 req/min sem chave).',
  },
] as const;

export function getFreeSourcesPublicStatus() {
  return FREE_SOURCE_STATUS_CATALOG.map((item) => ({ ...item }));
}

function normalizeAscii(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function escapeOverpassLiteral(str: string): string {
  return (str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': OSM_USER_AGENT,
        'Accept-Language': 'pt-BR,pt;q=0.9',
        ...(init.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeSocialTag(raw: string, platform: 'instagram' | 'facebook'): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return sanitizeInstagramHandleOrUrl(trimmed);
  const handle = trimmed.replace(/^@+/, '').replace(/\/+$/, '').trim();
  if (!handle || /\s/.test(handle)) return '';
  const url =
    platform === 'instagram'
      ? `https://www.instagram.com/${handle}/`
      : `https://www.facebook.com/${handle}`;
  return sanitizeInstagramHandleOrUrl(url);
}

function formatAddressFromTags(tags: Record<string, string | undefined>): string {
  const street = (tags['addr:street'] || '').trim();
  const num = (tags['addr:housenumber'] || '').trim();
  const comp = (tags['addr:unit'] || tags['addr:suite'] || '').trim();
  const line = [street, num].filter(Boolean).join(', ');
  return [line, comp].filter(Boolean).join(' - ').slice(0, 180);
}

function formatCep(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length !== 8) return '';
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

function buildOsmSourceUrl(osmType: string | undefined, osmId: string | number | undefined): string {
  const typeClean = (osmType || '').toLowerCase();
  const fullType =
    typeClean === 'n' || typeClean === 'node'
      ? 'node'
      : typeClean === 'w' || typeClean === 'way'
        ? 'way'
        : typeClean === 'r' || typeClean === 'relation'
          ? 'relation'
          : '';
  if (!fullType || !osmId) return 'https://www.openstreetmap.org/';
  return `https://www.openstreetmap.org/${fullType}/${osmId}`;
}

/**
 * Mapeia os nichos do sistema para filtros Overpass QL (OpenStreetMap).
 */
function getOverpassTagFilters(niche: string): string[] {
  const key = normalizeAscii(niche);

  if (key.includes('pizz')) {
    return [
      '["amenity"="restaurant"]["cuisine"~"pizza",i]',
      '["amenity"="fast_food"]["cuisine"~"pizza",i]',
      '["amenity"~"restaurant|fast_food"]["name"~"pizz",i]',
    ];
  }
  if (key.includes('hamburg') || key.includes('burger')) {
    return [
      '["amenity"~"restaurant|fast_food"]["cuisine"~"burger|hamb",i]',
      '["amenity"~"restaurant|fast_food"]["name"~"burg|hamb|smash",i]',
    ];
  }
  if (key.includes('churrasc')) {
    return [
      '["amenity"="restaurant"]["cuisine"~"barbecue|steak|brazilian|grill",i]',
      '["amenity"~"restaurant|fast_food"]["name"~"churrasc|espet|picanha|brasa|grill",i]',
    ];
  }
  if (key.includes('lanchonete')) {
    return [
      '["amenity"="fast_food"]["name"]',
      '["amenity"="restaurant"]["name"~"lanche|pastel|salgad|hot dog|sanduich",i]',
    ];
  }
  if (key.includes('cafeteria') || key === 'cafe') {
    return [
      '["amenity"="cafe"]["name"]',
      '["shop"="bakery"]["name"]',
    ];
  }
  if (key.includes('acai')) {
    return [
      '["amenity"~"ice_cream|cafe|fast_food"]["name"~"a[cç]a[ií]",i]',
      '["shop"~"ice_cream|food"]["name"~"a[cç]a[ií]",i]',
    ];
  }
  if (key.includes('sorvet')) {
    return [
      '["amenity"="ice_cream"]["name"]',
      '["shop"="ice_cream"]["name"]',
      '["amenity"~"cafe|fast_food"]["name"~"sorvet|gelat|picol",i]',
    ];
  }
  if (key.includes('restaurante')) {
    return ['["amenity"="restaurant"]["name"]'];
  }
  if (key.includes('barbearia')) {
    return [
      '["shop"="barber"]["name"]',
      '["shop"="hairdresser"]["name"~"barbe|barber",i]',
    ];
  }
  if (key.includes('salao') || key.includes('beleza')) {
    return [
      '["shop"="beauty"]["name"]',
      '["shop"="hairdresser"]["name"]',
    ];
  }
  if (key.includes('pet')) {
    return [
      '["shop"="pet"]["name"]',
      '["shop"="pet_grooming"]["name"]',
      '["amenity"="veterinary"]["name"]',
    ];
  }
  if (key.includes('estetica') || key.includes('clinica')) {
    return [
      '["shop"="beauty"]["name"]',
      '["amenity"="clinic"]["name"]',
      '["healthcare"="clinic"]["name"]',
      '["amenity"="doctors"]["name"~"est[eé]tica|dermat|clinic",i]',
    ];
  }
  if (key.includes('oficina') || key.includes('mecanica')) {
    return [
      '["shop"="car_repair"]["name"]',
      '["craft"="car_repair"]["name"]',
      '["shop"="tyres"]["name"]',
      '["shop"="motorcycle_repair"]["name"]',
    ];
  }
  if (key.includes('academia')) {
    return [
      '["leisure"="fitness_centre"]["name"]',
      '["leisure"="sports_centre"]["name"]',
      '["sport"="fitness"]["name"]',
    ];
  }
  if (key.includes('lavanderia')) {
    return [
      '["shop"="laundry"]["name"]',
      '["shop"="dry_cleaning"]["name"]',
    ];
  }
  if (key.includes('assistencia') || key.includes('tecnica')) {
    return [
      '["craft"="electronics_repair"]["name"]',
      '["shop"="mobile_phone"]["name"]',
      '["shop"="computer"]["name"]',
      '["shop"="electronics"]["name"]',
    ];
  }
  if (key.includes('roupa') || key.includes('acessorio') || key.includes('moda')) {
    return [
      '["shop"="clothes"]["name"]',
      '["shop"="boutique"]["name"]',
      '["shop"="fashion"]["name"]',
      '["shop"="shoes"]["name"]',
      '["shop"="fashion_accessories"]["name"]',
    ];
  }

  // Fallback genérico por nome para nichos personalizados
  const safeWord = escapeOverpassLiteral(niche.split(/\s+/)[0] || niche);
  return [`["name"~"${safeWord}",i]`];
}

function getNominatimSearchTerms(params: TavilySearchParams): string[] {
  const stateUf = params.state.toUpperCase();
  const base = `${params.niche} ${params.city} ${stateUf}`;
  const terms = [base];
  const kw = (params.keywords || '').trim();
  if (kw) terms.push(`${params.niche} ${kw} ${params.city} ${stateUf}`);
  const key = normalizeAscii(params.niche);
  if (key.includes('pizz')) terms.push(`pizzaria ${params.city} ${stateUf}`);
  if (key.includes('barbearia')) terms.push(`barbearia ${params.city} ${stateUf}`);
  if (key.includes('oficina')) terms.push(`oficina mecanica ${params.city} ${stateUf}`);
  if (key.includes('estetica')) terms.push(`clinica estetica ${params.city} ${stateUf}`);
  if (key.includes('roupa')) terms.push(`loja roupas ${params.city} ${stateUf}`);
  return Array.from(new Set(terms)).slice(0, 2);
}

interface CityGeoInfo {
  south: number;
  north: number;
  west: number;
  east: number;
}

async function resolveCityBoundingBox(city: string, stateUf: string): Promise<CityGeoInfo | null> {
  const stateFull = STATE_NAMES[stateUf] || stateUf;
  const query = `${city}, ${stateFull}, Brasil`;
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=jsonv2&countrycodes=br&limit=3`;
  try {
    const resp = await fetchWithTimeout(url, { method: 'GET' }, 8000);
    if (!resp.ok) return null;
    const rows = (await resp.json()) as Array<{
      boundingbox?: [string, string, string, string];
      addresstype?: string;
      type?: string;
      display_name?: string;
    }>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const preferred =
      rows.find((r) => ['city', 'municipality', 'town', 'administrative'].includes(r.addresstype || r.type || '')) ||
      rows[0];
    if (!preferred.boundingbox || preferred.boundingbox.length !== 4) return null;
    const [south, north, west, east] = preferred.boundingbox.map(Number);
    if (![south, north, west, east].every((n) => Number.isFinite(n))) return null;
    // Evita bounding boxes gigantescas de estado/país por erro de match
    if (Math.abs(north - south) > 2.5 || Math.abs(east - west) > 2.5) return null;
    return { south, north, west, east };
  } catch {
    return null;
  }
}

function matchesStateOrCity(
  addrState: string | undefined,
  addrCity: string | undefined,
  displayName: string | undefined,
  params: TavilySearchParams,
): boolean {
  const targetUf = params.state.toUpperCase();
  const stateFullNorm = normalizeAscii(STATE_NAMES[targetUf] || '');
  const cityNorm = normalizeAscii(params.city);

  const stateNorm = normalizeAscii(addrState || '');
  const displayNorm = normalizeAscii(displayName || '');
  const cityCandidateNorm = normalizeAscii(addrCity || '');

  if (stateNorm && stateFullNorm && stateNorm !== stateFullNorm && stateNorm !== targetUf.toLowerCase()) {
    return false;
  }
  if (cityCandidateNorm && cityNorm && !cityCandidateNorm.includes(cityNorm) && !cityNorm.includes(cityCandidateNorm)) {
    return false;
  }
  if (!cityCandidateNorm && cityNorm && displayNorm && !displayNorm.includes(cityNorm)) {
    return false;
  }
  return true;
}

function parseOsmElementToBusiness(
  tags: Record<string, string | undefined>,
  osmType: string | undefined,
  osmId: string | number | undefined,
  params: TavilySearchParams,
): DeepExtractedBusiness | null {
  const stateUf = params.state.toUpperCase();
  const rawName = (tags.name || tags.brand || tags['name:pt'] || '').trim();
  const companyName = cleanCompanyNameForCity(rawName, params.city, stateUf) || rawName;
  if (!companyName || companyName.length < 2 || isSuspiciousBusinessName(companyName)) {
    return null;
  }

  const rawPhone =
    tags['contact:phone'] ||
    tags.phone ||
    tags['contact:mobile'] ||
    tags.mobile ||
    '';
  const rawWa = tags['contact:whatsapp'] || tags.whatsapp || '';

  const phone = sanitizeBrazilianRealPhone(rawPhone, stateUf);
  const whatsapp = sanitizeBrazilianRealPhone(rawWa, stateUf);
  const waEvidence = whatsapp ? 'Tag pública WhatsApp no OpenStreetMap.' : '';

  const rawEmail = (tags['contact:email'] || tags.email || '').trim().toLowerCase();
  const email = rawEmail.includes('@') && rawEmail.includes('.') ? rawEmail : '';

  const rawSite = tags['contact:website'] || tags.website || tags.url || '';
  const isInstaSite = rawSite.toLowerCase().includes('instagram.com');
  const isFbSite = rawSite.toLowerCase().includes('facebook.com');
  const officialWebsite = !isInstaSite && !isFbSite ? sanitizeWebsiteUrl(rawSite) : '';

  const instagram =
    normalizeSocialTag(tags['contact:instagram'] || tags.instagram || (isInstaSite ? rawSite : ''), 'instagram');
  const facebook =
    normalizeSocialTag(tags['contact:facebook'] || tags.facebook || (isFbSite ? rawSite : ''), 'facebook');

  const address = formatAddressFromTags(tags);
  const neighborhood = (tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:quarter'] || '').trim().slice(0, 80);
  const cep = formatCep(tags['addr:postcode']);

  const descParts = [
    tags.cuisine ? `Cozinha: ${tags.cuisine.replace(/;/g, ', ')}` : '',
    tags.description ? tags.description.trim() : '',
    tags.opening_hours ? `Horário: ${tags.opening_hours}` : '',
    tags.amenity || tags.shop || tags.craft || tags.leisure
      ? `OSM: ${tags.amenity || tags.shop || tags.craft || tags.leisure}`
      : '',
  ].filter(Boolean);

  return {
    company_name: companyName.slice(0, 140),
    phone,
    whatsapp,
    whatsapp_evidence: waEvidence,
    email,
    address,
    neighborhood,
    cep,
    official_website: officialWebsite,
    instagram,
    facebook,
    activity_description: descParts.join(' · ').slice(0, 260),
    source_url: buildOsmSourceUrl(osmType, osmId),
    origin_kind: 'osm_public',
  };
}

export async function searchOpenStreetMapOverpass(
  params: TavilySearchParams,
  bbox?: CityGeoInfo | null,
): Promise<DeepExtractedBusiness[]> {
  const filters = getOverpassTagFilters(params.niche);
  const limit = params.max_results <= 0 ? 120 : Math.min(120, Math.max(40, params.max_results * 2));

  let query = '';
  if (bbox) {
    const bboxStr = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
    const clauses = filters.map((f) => `nwr${f}(${bboxStr});`).join('\n');
    query = `[out:json][timeout:18];(\n${clauses}\n);out tags center ${limit};`;
  } else {
    const safeCity = escapeOverpassLiteral(params.city);
    const clauses = filters.map((f) => `nwr(area.searchArea)${f};`).join('\n');
    query = `[out:json][timeout:18];area["name"="${safeCity}"]["admin_level"~"8|7|9"]->.searchArea;(\n${clauses}\n);out tags center ${limit};`;
  }

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const resp = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(query)}`,
        },
        20_000,
      );
      if (!resp.ok) continue;
      const json = (await resp.json()) as {
        elements?: Array<{
          type?: string;
          id?: number;
          tags?: Record<string, string | undefined>;
        }>;
      };
      const elements = Array.isArray(json.elements) ? json.elements : [];
      const out: DeepExtractedBusiness[] = [];
      for (const el of elements) {
        if (!el.tags) continue;
        const parsed = parseOsmElementToBusiness(el.tags, el.type, el.id, params);
        if (parsed) out.push(parsed);
      }
      if (out.length > 0 || endpoint === OVERPASS_ENDPOINTS[OVERPASS_ENDPOINTS.length - 1]) {
        return out;
      }
    } catch {
      continue;
    }
  }

  return [];
}

export async function searchNominatimBusinesses(
  params: TavilySearchParams,
): Promise<{ businesses: DeepExtractedBusiness[]; queriesUsed: string[] }> {
  const queries = getNominatimSearchTerms(params);
  const stateUf = params.state.toUpperCase();
  const out: DeepExtractedBusiness[] = [];
  const seenOsm = new Set<string>();

  for (let i = 0; i < queries.length; i++) {
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 1050));
    }
    const q = queries[i];
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&countrycodes=br&addressdetails=1&extratags=1&limit=25`;
    try {
      const resp = await fetchWithTimeout(url, { method: 'GET' }, 10_000);
      if (!resp.ok) continue;
      const rows = (await resp.json()) as Array<{
        osm_type?: string;
        osm_id?: number;
        name?: string;
        display_name?: string;
        type?: string;
        category?: string;
        extratags?: Record<string, string | undefined>;
        address?: Record<string, string | undefined>;
      }>;
      if (!Array.isArray(rows)) continue;

      for (const row of rows) {
        const key = `${row.osm_type || ''}:${row.osm_id || ''}`;
        if (seenOsm.has(key)) continue;
        const addr = row.address || {};
        if (!matchesStateOrCity(addr.state, addr.city || addr.town || addr.municipality, row.display_name, params)) {
          continue;
        }
        const tags: Record<string, string | undefined> = {
          ...(row.extratags || {}),
          name: row.name || (row.display_name || '').split(',')[0],
          'addr:street': addr.road || addr.street,
          'addr:housenumber': addr.house_number,
          'addr:suburb': addr.suburb || addr.neighbourhood || addr.quarter,
          'addr:postcode': addr.postcode,
          amenity: row.category === 'amenity' ? row.type : undefined,
          shop: row.category === 'shop' ? row.type : undefined,
          craft: row.category === 'craft' ? row.type : undefined,
          leisure: row.category === 'leisure' ? row.type : undefined,
        };
        const biz = parseOsmElementToBusiness(tags, row.osm_type, row.osm_id, {
          ...params,
          state: stateUf,
        });
        if (biz) {
          seenOsm.add(key);
          out.push(biz);
        }
      }
    } catch {
      continue;
    }
  }

  return { businesses: out, queriesUsed: queries };
}

export async function searchPhotonBusinesses(
  params: TavilySearchParams,
): Promise<DeepExtractedBusiness[]> {
  const stateUf = params.state.toUpperCase();
  const q = `${params.niche} ${params.city} ${stateUf}`;
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=25`;
  try {
    const resp = await fetchWithTimeout(url, { method: 'GET' }, 10_000);
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
      features?: Array<{
        properties?: {
          osm_type?: string;
          osm_id?: number;
          osm_key?: string;
          osm_value?: string;
          name?: string;
          street?: string;
          housenumber?: string;
          district?: string;
          postcode?: string;
          city?: string;
          state?: string;
          countrycode?: string;
        };
      }>;
    };
    const features = Array.isArray(json.features) ? json.features : [];
    const out: DeepExtractedBusiness[] = [];

    for (const f of features) {
      const p = f.properties;
      if (!p || !p.name) continue;
      if (p.countrycode && p.countrycode.toUpperCase() !== 'BR') continue;
      if (!matchesStateOrCity(p.state, p.city, p.name, params)) continue;
      // Ignora resultados administrativos/vias que não sejam estabelecimentos
      if (['boundary', 'highway', 'place', 'waterway'].includes(p.osm_key || '')) continue;

      const tags: Record<string, string | undefined> = {
        name: p.name,
        'addr:street': p.street,
        'addr:housenumber': p.housenumber,
        'addr:suburb': p.district,
        'addr:postcode': p.postcode,
        [p.osm_key || 'amenity']: p.osm_value,
      };
      const biz = parseOsmElementToBusiness(tags, p.osm_type, p.osm_id, params);
      if (biz) out.push(biz);
    }

    return out;
  } catch {
    return [];
  }
}

export async function searchAllFreeMapSources(
  params: TavilySearchParams,
  onProgress?: (msg: string) => void,
): Promise<{
  businesses: DeepExtractedBusiness[];
  queriesUsed: string[];
  sourcesStats: { overpass: number; nominatim: number; photon: number };
}> {
  const stateUf = params.state.toUpperCase();
  onProgress?.(`Localizando perímetro de ${params.city}/${stateUf} no OpenStreetMap...`);
  const bbox = await resolveCityBoundingBox(params.city, stateUf);

  onProgress?.(`Consultando fontes públicas gratuitas (Overpass, Nominatim e Photon)...`);
  const [overpassRes, nominatimRes, photonRes] = await Promise.all([
    searchOpenStreetMapOverpass(params, bbox),
    searchNominatimBusinesses(params),
    searchPhotonBusinesses(params),
  ]);

  const seenBySourceAndName = new Set<string>();
  const combined: DeepExtractedBusiness[] = [];
  for (const item of [...overpassRes, ...nominatimRes.businesses, ...photonRes]) {
    const key = `${item.source_url}|${normalizeAscii(item.company_name)}`;
    if (seenBySourceAndName.has(key)) continue;
    seenBySourceAndName.add(key);
    combined.push(item);
  }

  return {
    businesses: combined,
    queriesUsed: [
      `OSM Overpass: ${params.niche} em ${params.city}/${stateUf}`,
      ...nominatimRes.queriesUsed.map((q) => `Nominatim: ${q}`),
      `Photon: ${params.niche} ${params.city} ${stateUf}`,
    ],
    sourcesStats: {
      overpass: overpassRes.length,
      nominatim: nominatimRes.businesses.length,
      photon: photonRes.length,
    },
  };
}

export async function testFreeMapSources(): Promise<{
  ok: boolean;
  message: string;
  latency_ms: number;
  results_count: number;
  details: { overpass: boolean; nominatim: boolean; photon: boolean };
}> {
  const start = Date.now();
  const sampleParams: TavilySearchParams = {
    state: 'SP',
    city: 'São Paulo',
    niche: 'Pizzaria',
    subcategory: '',
    keywords: '',
    segment: 'food',
    max_results: 10,
    search_depth: 'basic',
    require_phone: false,
    require_website: false,
    require_instagram: false,
    engine: 'openstreetmap',
  };

  try {
    const [ov, nm, ph] = await Promise.all([
      searchOpenStreetMapOverpass(sampleParams, {
        south: -23.62,
        north: -23.52,
        west: -46.7,
        east: -46.6,
      }),
      searchNominatimBusinesses(sampleParams).then((r) => r.businesses),
      searchPhotonBusinesses(sampleParams),
    ]);
    const total = ov.length + nm.length + ph.length;
    const latency = Date.now() - start;
    const activeNames = [
      ov.length > 0 ? `Overpass (${ov.length})` : '',
      nm.length > 0 ? `Nominatim (${nm.length})` : '',
      ph.length > 0 ? `Photon (${ph.length})` : '',
    ].filter(Boolean);

    return {
      ok: total > 0,
      message:
        total > 0
          ? `Fontes gratuitas OSM operacionais: ${activeNames.join(', ')} em ${latency} ms.`
          : 'Nenhuma fonte gratuita OpenStreetMap retornou resultados no teste.',
      latency_ms: latency,
      results_count: total,
      details: {
        overpass: ov.length > 0,
        nominatim: nm.length > 0,
        photon: ph.length > 0,
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Falha ao testar fontes gratuitas OpenStreetMap.',
      latency_ms: Date.now() - start,
      results_count: 0,
      details: { overpass: false, nominatim: false, photon: false },
    };
  }
}
