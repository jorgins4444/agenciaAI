import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { GoogleGenAI } from '@google/genai';
import type {
  BrandCatalogOffering,
  BrandEnrichmentProfile,
  BrandProductPhoto,
  DemoStylePreset,
  Lead,
} from '../src/types/domain.ts';
import { isValidPublicSourceUrl, sanitizeInstagramHandleOrUrl, sanitizeWebsiteUrl } from './leadVerifier.ts';
import { searchWithKeenable, searchWithParallelMcp, type EngineSearchResult } from './prospectingEngines.ts';
import { getGeminiClient, isGeminiConfigured } from './geminiService.ts';
import { executeAiRequest, hasAnyConfiguredAiProvider } from './aiProvider.ts';
import { loadDb } from './store.ts';

const BANNED_STOCK_HOSTS = [
  'unsplash.com',
  'images.unsplash.com',
  'pexels.com',
  'images.pexels.com',
  'pixabay.com',
  'picsum.photos',
  'via.placeholder.com',
  'placehold.co',
  'placeholder.com',
];

const NON_PRODUCT_IMAGE_HINTS =
  /(?:pixel|1x1|spacer|blank|transparent|favicon|sprite|badge|flag|rating|star|emoji|spinner|loader|analytics|doubleclick|facebook\.com\/tr|connect\.facebook|adsrvr|bing\.com\/action)/i;

const EPHEMERAL_MEDIA_SECRET = crypto.randomBytes(32);

function getMediaProxySigningKey(): Buffer {
  const secret =
    process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    '';
  if (secret.length >= 8) {
    return crypto.createHash('sha256').update(`agencia-media-proxy-v1:${secret}`).digest();
  }
  return EPHEMERAL_MEDIA_SECRET;
}

export function signMediaProxyUrl(targetUrl: string): string {
  const clean = sanitizePublicImageUrl(targetUrl);
  if (!clean) return '';
  const sig = crypto
    .createHmac('sha256', getMediaProxySigningKey())
    .update(clean)
    .digest('base64url')
    .slice(0, 24);
  return `/api/public/media-proxy?url=${encodeURIComponent(clean)}&sig=${encodeURIComponent(sig)}`;
}

export function verifyMediaProxySignature(targetUrl: string, sig: string): boolean {
  if (!targetUrl || !sig) return false;
  const expected = crypto
    .createHmac('sha256', getMediaProxySigningKey())
    .update(targetUrl)
    .digest('base64url')
    .slice(0, 24);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isImageUrlReferencedInDb(targetUrl: string): boolean {
  const db = loadDb();
  const clean = targetUrl.trim();
  for (const d of db.demonstrations || []) {
    if (d.cover_image_url === clean) return true;
    if (d.brand_assets?.logo_url === clean) return true;
    if (d.brand_assets?.banner_urls?.includes(clean)) return true;
    if (d.content?.items?.some((it) => it.imageUrl === clean)) return true;
  }
  for (const l of db.leads || []) {
    if (!l.brand_profile) continue;
    if (l.brand_profile.logo_url === clean) return true;
    if (l.brand_profile.banner_urls?.includes(clean)) return true;
    if (l.brand_profile.product_photos?.some((p) => p.url === clean)) return true;
  }
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (!normalized) return true;
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  const mappedV4 = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (net.isIPv4(mappedV4)) {
    const parts = mappedV4.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export async function assertSafePublicHostname(hostname: string): Promise<boolean> {
  const clean = (hostname || '').toLowerCase().trim();
  if (!clean || clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.internal')) {
    return false;
  }
  if (net.isIP(clean)) {
    return !isPrivateOrReservedIp(clean);
  }
  try {
    const records = await dns.lookup(clean, { all: true });
    if (!records || records.length === 0) return false;
    return records.every((r) => !isPrivateOrReservedIp(r.address));
  } catch {
    return false;
  }
}

export function sanitizePublicImageUrl(raw: string, baseUrl?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return '';
  if (trimmed.startsWith('/api/public/media-proxy?')) return trimmed;
  if (trimmed.startsWith('/src/assets/') || trimmed.startsWith('/assets/')) return trimmed;
  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return '';
    const host = resolved.hostname.toLowerCase();
    if (!isValidPublicSourceUrl(resolved.toString())) return '';
    if (BANNED_STOCK_HOSTS.some((b) => host === b || host.endsWith(`.${b}`))) return '';
    if (NON_PRODUCT_IMAGE_HINTS.test(resolved.toString())) return '';
    return resolved.toString();
  } catch {
    return '';
  }
}

async function safeFetchWithSsrfGuard(
  rawUrl: string,
  init: RequestInit = {},
  timeoutMs = 7000,
  maxRedirects = 3,
): Promise<{ response: Response; finalUrl: string } | null> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!isValidPublicSourceUrl(currentUrl)) return null;
    const dnsOk = await assertSafePublicHostname(parsed.hostname);
    if (!dnsOk) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(currentUrl, {
        ...init,
        redirect: 'manual',
        signal: controller.signal,
      });
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (!loc) return null;
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      return { response: resp, finalUrl: currentUrl };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function fetchSafePublicMediaImage(
  rawUrl: string,
): Promise<{ ok: true; buffer: Buffer; contentType: string } | { ok: false; status: number; error: string }> {
  const clean = sanitizePublicImageUrl(rawUrl);
  if (!clean || !clean.startsWith('http')) {
    return { ok: false, status: 400, error: 'URL de imagem pública inválida.' };
  }
  const fetched = await safeFetchWithSsrfGuard(
    clean,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AgenciaDigitalIA-Media/1.0)',
        Accept: 'image/avif,image/webp,image/apng,image/jpeg,image/png,*/*;q=0.8',
      },
    },
    8000,
    3,
  );
  if (!fetched) {
    return { ok: false, status: 502, error: 'Não foi possível buscar a imagem pública.' };
  }
  const { response } = fetched;
  if (!response.ok) {
    return { ok: false, status: response.status === 404 ? 404 : 502, error: `Origem retornou HTTP ${response.status}` };
  }
  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  // Bloqueia SVG externo no proxy para impedir execução de scripts embutidos
  if (!contentType.startsWith('image/') || contentType === 'image/svg+xml') {
    return { ok: false, status: 415, error: 'Conteúdo não é imagem bitmap segura.' };
  }
  const contentLength = Number(response.headers.get('content-length') || '0');
  if (contentLength > 4 * 1024 * 1024) {
    return { ok: false, status: 413, error: 'Imagem acima do limite permitido (4 MB).' };
  }
  const arrBuf = await response.arrayBuffer();
  const buf = Buffer.from(arrBuf);
  if (buf.byteLength === 0 || buf.byteLength > 4 * 1024 * 1024) {
    return { ok: false, status: 413, error: 'Imagem vazia ou acima de 4 MB.' };
  }
  return { ok: true, buffer: buf, contentType };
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

function extractMetaContent(html: string, keys: string[]): string {
  for (const key of keys) {
    const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r1 = new RegExp(
      `<meta[^>]+(?:name|property)=["']${esc}["'][^>]+content=["']([^"']{1,600})["'][^>]*>`,
      'i',
    );
    const m1 = html.match(r1);
    if (m1?.[1]) return decodeHtmlEntities(m1[1]).trim();
    const r2 = new RegExp(
      `<meta[^>]+content=["']([^"']{1,600})["'][^>]+(?:name|property)=["']${esc}["'][^>]*>`,
      'i',
    );
    const m2 = html.match(r2);
    if (m2?.[1]) return decodeHtmlEntities(m2[1]).trim();
  }
  return '';
}

function extractTitleTag(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]{1,200}?)<\/title>/i);
  return m?.[1] ? decodeHtmlEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
}

function isNeutralColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6);
  if (full.length !== 6) return true;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // Quase preto, quase branco ou cinza muito neutro
  if (max < 28 || min > 232) return true;
  if (max - min < 18) return true;
  return false;
}

function extractBrandPaletteFromHtml(html: string): string[] {
  const counts = new Map<string, number>();
  const themeColor = extractMetaContent(html, ['theme-color', 'msapplication-TileColor']);
  if (/^#[0-9a-f]{3,6}$/i.test(themeColor) && !isNeutralColor(themeColor)) {
    counts.set(themeColor.toUpperCase(), 20);
  }

  const hexMatches = html.match(/#[0-9a-fA-F]{6}\b/g) || [];
  for (const rawHex of hexMatches.slice(0, 350)) {
    const hex = rawHex.toUpperCase();
    if (isNeutralColor(hex)) continue;
    counts.set(hex, (counts.get(hex) || 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([hex]) => hex);
}

function extractInstagramFromHtml(html: string): string {
  const m = html.match(/https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9._]{2,35})\/?/i);
  if (!m?.[1]) return '';
  const handle = m[1].toLowerCase();
  if (['p', 'reel', 'explore', 'stories', 'accounts', 'share', 'intent'].includes(handle)) return '';
  return sanitizeInstagramHandleOrUrl(`https://www.instagram.com/${m[1]}/`);
}

function extractInstagramHandle(raw: string): string {
  const clean = (raw || '').trim();
  if (!clean) return '';
  const urlMatch = clean.match(/instagram\.com\/([a-zA-Z0-9._]{2,35})/i);
  if (urlMatch?.[1]) {
    const seg = urlMatch[1].replace(/\/+$/, '');
    if (!['p', 'reel', 'explore', 'stories', 'accounts'].includes(seg.toLowerCase())) return seg;
  }
  const atMatch = clean.replace(/^@/, '');
  if (/^[a-zA-Z0-9._]{2,35}$/.test(atMatch)) return atMatch;
  return '';
}

function extractPricesFromText(text: string): string {
  const m = (text || '').match(/R\$\s*\d{1,4}(?:[.,]\d{2})?/i);
  return m ? m[0].replace(/\s+/g, ' ').trim() : '';
}

interface WebsiteBrandExtractResult {
  reached: boolean;
  finalUrl: string;
  title: string;
  description: string;
  tagline: string;
  logoUrl: string;
  bannerUrls: string[];
  photos: BrandProductPhoto[];
  palette: string[];
  instagramUrl: string;
  openingHours: string;
  offerings: BrandCatalogOffering[];
}

export async function extractBrandFromWebsite(rawUrl: string): Promise<WebsiteBrandExtractResult | null> {
  const cleanUrl = sanitizeWebsiteUrl(rawUrl);
  if (!cleanUrl || /instagram\.com|facebook\.com|wa\.me|linktr\.ee/i.test(cleanUrl)) {
    return null;
  }
  const fetched = await safeFetchWithSsrfGuard(
    cleanUrl,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.6',
      },
    },
    7500,
    3,
  );
  if (!fetched || !fetched.response.ok) return null;
  const ct = (fetched.response.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('text/html') && !ct.includes('application/xhtml')) return null;

  const html = (await fetched.response.text()).slice(0, 650_000);
  const baseUrl = fetched.finalUrl;

  const title =
    extractMetaContent(html, ['og:site_name', 'og:title', 'twitter:title']) || extractTitleTag(html);
  const description = extractMetaContent(html, ['description', 'og:description', 'twitter:description']);
  const h1Match = html.match(/<h1[^>]*>([\s\S]{3,160}?)<\/h1>/i);
  const tagline = h1Match?.[1]
    ? decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    : '';

  let logoUrl = '';
  const bannerUrls: string[] = [];
  const photos: BrandProductPhoto[] = [];
  const seenUrls = new Set<string>();
  const offerings: BrandCatalogOffering[] = [];
  let openingHours = '';

  const ogImg = sanitizePublicImageUrl(
    extractMetaContent(html, ['og:image', 'og:image:secure_url', 'twitter:image']),
    baseUrl,
  );
  if (ogImg) {
    bannerUrls.push(ogImg);
    seenUrls.add(ogImg);
  }

  // Ícone / Apple Touch Icon
  const iconMatches = Array.from(
    html.matchAll(/<link[^>]+rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>/gi),
  );
  for (const m of iconMatches) {
    const u = sanitizePublicImageUrl(m[1], baseUrl);
    if (u && !u.endsWith('.svg')) {
      logoUrl = u;
      break;
    }
  }

  // JSON-LD (Produtos, Cardápios, LocalBusiness)
  const ldBlocks = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  );
  for (const block of ldBlocks.slice(0, 8)) {
    try {
      const parsed = JSON.parse(block[1].trim()) as unknown;
      const walk = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        const obj = node as Record<string, unknown>;
        const t = String(obj['@type'] || '').toLowerCase();

        if (!openingHours && typeof obj.openingHours === 'string') {
          openingHours = obj.openingHours.slice(0, 140);
        } else if (!openingHours && Array.isArray(obj.openingHours)) {
          openingHours = obj.openingHours.map(String).join(' · ').slice(0, 140);
        }

        if (!logoUrl && typeof obj.logo === 'string') {
          const l = sanitizePublicImageUrl(obj.logo, baseUrl);
          if (l) logoUrl = l;
        }

        if (t.includes('product') || t.includes('menuitem') || t.includes('service') || t.includes('offer')) {
          const name = String(obj.name || '').trim().slice(0, 100);
          const desc = String(obj.description || '').trim().slice(0, 220);
          const rawImg = Array.isArray(obj.image) ? String(obj.image[0] || '') : String(obj.image || '');
          const img = sanitizePublicImageUrl(rawImg, baseUrl);
          const offers = obj.offers as Record<string, unknown> | undefined;
          const rawPrice = offers?.price ?? obj.price;
          const priceLabel = rawPrice ? `R$ ${String(rawPrice).replace('.', ',')}` : 'Consultar';
          if (name) {
            offerings.push({
              name,
              description: desc || `${name} disponível no catálogo oficial.`,
              priceLabel,
              imageUrl: img || undefined,
              category: t.includes('menuitem') ? 'Cardápio' : 'Destaques',
            });
          }
          if (img && !seenUrls.has(img)) {
            seenUrls.add(img);
            photos.push({ url: img, caption: name, source: 'website' });
          }
        }
        Object.values(obj).forEach((v) => {
          if (v && typeof v === 'object') walk(v);
        });
      };
      walk(parsed);
    } catch {
      // ignora JSON-LD inválido
    }
  }

  // Varredura de <img> da página pública
  const imgTags = Array.from(html.matchAll(/<img\b[^>]*>/gi));
  for (const tagMatch of imgTags.slice(0, 70)) {
    const tag = tagMatch[0];
    const srcMatch =
      tag.match(/\bdata-src=["']([^"']+)["']/i) ||
      tag.match(/\bdata-lazy-src=["']([^"']+)["']/i) ||
      tag.match(/\bsrc=["']([^"']+)["']/i);
    if (!srcMatch?.[1]) continue;
    const imgUrl = sanitizePublicImageUrl(srcMatch[1], baseUrl);
    if (!imgUrl || imgUrl.toLowerCase().endsWith('.svg')) continue;
    if (seenUrls.has(imgUrl)) continue;

    const altMatch = tag.match(/\balt=["']([^"']{0,160})["']/i);
    const titleMatch = tag.match(/\btitle=["']([^"']{0,160})["']/i);
    const classMatch = tag.match(/\bclass=["']([^"']{0,160})["']/i);
    const alt = decodeHtmlEntities(altMatch?.[1] || titleMatch?.[1] || '').trim();
    const hintStr = `${imgUrl} ${alt} ${classMatch?.[1] || ''}`;

    if (/\blogo\b|brand-logo/i.test(hintStr) && !logoUrl) {
      logoUrl = imgUrl;
      seenUrls.add(imgUrl);
      continue;
    }

    if (/(?:hero|banner|slider|slide|capa|cover)/i.test(hintStr) && bannerUrls.length < 4) {
      bannerUrls.push(imgUrl);
      seenUrls.add(imgUrl);
      continue;
    }

    if (photos.length < 12) {
      seenUrls.add(imgUrl);
      photos.push({
        url: imgUrl,
        caption: alt || undefined,
        source: 'website',
      });
    }
  }

  return {
    reached: true,
    finalUrl: baseUrl,
    title: title.slice(0, 120),
    description: description.slice(0, 400),
    tagline: tagline.slice(0, 160),
    logoUrl,
    bannerUrls,
    photos,
    palette: extractBrandPaletteFromHtml(html),
    instagramUrl: extractInstagramFromHtml(html),
    openingHours,
    offerings: offerings.slice(0, 12),
  };
}

interface InstagramAnonExtractResult {
  found: boolean;
  handle: string;
  profileUrl: string;
  bio: string;
  fullName: string;
  externalWebsite: string;
  profilePicUrl: string;
  photos: BrandProductPhoto[];
  offerings: BrandCatalogOffering[];
  note: string;
}

export async function extractBrandFromInstagramAnonymous(
  handleOrUrl: string,
  companyName: string,
  city: string,
  niche: string,
): Promise<InstagramAnonExtractResult> {
  let handle = extractInstagramHandle(handleOrUrl);
  let externalWebsite = '';
  let bio = '';
  let fullName = '';
  let profilePicUrl = '';
  const photos: BrandProductPhoto[] = [];
  const offerings: BrandCatalogOffering[] = [];
  const notes: string[] = [];

  // Passo 1: se ainda não temos handle do Instagram, pesquisar anonimamente via web search
  if (!handle && companyName) {
    const query = `instagram.com "${companyName}" ${city} ${niche}`;
    try {
      const searchHits = await searchWithKeenable(query, 5);
      for (const hit of searchHits) {
        const h = extractInstagramHandle(hit.url) || extractInstagramHandle(hit.content);
        if (h) {
          handle = h;
          if (!bio && hit.content) bio = hit.content.slice(0, 260);
          notes.push(`Perfil @${handle} localizado via pesquisa pública.`);
          break;
        }
      }
    } catch {
      // ignora falha pontual
    }
  }

  if (!handle) {
    return {
      found: false,
      handle: '',
      profileUrl: '',
      bio: '',
      fullName: '',
      externalWebsite: '',
      profilePicUrl: '',
      photos: [],
      offerings: [],
      note: 'Nenhum perfil público do Instagram identificado.',
    };
  }

  const profileUrl = `https://www.instagram.com/${handle}/`;

  // Passo 2: Endpoint público anônimo web_profile_info (sem login/sessão)
  const apiUrl = `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`;
  const apiFetch = await safeFetchWithSsrfGuard(
    apiUrl,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
        'X-IG-App-ID': '936619743392459',
        Accept: 'application/json',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
    },
    6500,
    2,
  );

  if (apiFetch && apiFetch.response.ok) {
    try {
      const payload = (await apiFetch.response.json()) as {
        data?: {
          user?: {
            full_name?: string;
            biography?: string;
            external_url?: string;
            profile_pic_url_hd?: string;
            profile_pic_url?: string;
            edge_owner_to_timeline_media?: {
              edges?: Array<{
                node?: {
                  display_url?: string;
                  thumbnail_src?: string;
                  accessibility_caption?: string;
                  edge_media_to_caption?: { edges?: Array<{ node?: { text?: string } }> };
                };
              }>;
            };
          };
        };
      };
      const user = payload.data?.user;
      if (user) {
        fullName = (user.full_name || '').trim();
        bio = (user.biography || bio || '').trim();
        externalWebsite = sanitizeWebsiteUrl(user.external_url || '');
        profilePicUrl = sanitizePublicImageUrl(user.profile_pic_url_hd || user.profile_pic_url || '');
        const edges = user.edge_owner_to_timeline_media?.edges || [];
        for (const edge of edges.slice(0, 9)) {
          const node = edge?.node;
          if (!node) continue;
          const img = sanitizePublicImageUrl(node.display_url || node.thumbnail_src || '');
          const caption = (node.edge_media_to_caption?.edges?.[0]?.node?.text || node.accessibility_caption || '')
            .replace(/\s+/g, ' ')
            .trim();
          if (img) {
            photos.push({
              url: img,
              caption: caption.slice(0, 160) || undefined,
              source: 'instagram',
            });
          }
          if (caption.length >= 8) {
            const firstLine = caption.split(/[.\n!|]/)[0].trim().slice(0, 75);
            const price = extractPricesFromText(caption);
            if (firstLine) {
              offerings.push({
                name: firstLine,
                description: caption.slice(0, 180),
                priceLabel: price || 'Consultar no WhatsApp',
                imageUrl: img || undefined,
                category: 'Destaques Instagram',
              });
            }
          }
        }
        notes.push(
          photos.length > 0
            ? `Instagram @${handle} consultado anonimamente: ${photos.length} foto(s) e bio extraídas.`
            : `Instagram @${handle} consultado anonimamente (bio e avatar carregados).`,
        );
      }
    } catch {
      // continua para HTML meta / buscador web
    }
  }

  // Passo 3: Meta tags públicas HTML caso web_profile_info não tenha retornado conteúdo
  if (photos.length === 0 || !bio) {
    const htmlFetch = await safeFetchWithSsrfGuard(
      profileUrl,
      {
        headers: {
          'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
          Accept: 'text/html',
          'Accept-Language': 'pt-BR,pt;q=0.9',
        },
      },
      5500,
      2,
    );
    if (htmlFetch && htmlFetch.response.ok) {
      const html = (await htmlFetch.response.text()).slice(0, 200_000);
      const ogTitle = extractMetaContent(html, ['og:title']);
      const ogDesc = extractMetaContent(html, ['og:description', 'description']);
      const ogImg = sanitizePublicImageUrl(extractMetaContent(html, ['og:image']));
      if (ogTitle && !fullName) fullName = ogTitle.split('(@')[0].trim();
      if (ogDesc && !bio) bio = ogDesc.slice(0, 320);
      if (ogImg && !profilePicUrl) profilePicUrl = ogImg;
      if (ogDesc || ogImg) {
        notes.push(`Metadados públicos og:description/og:image lidos de @${handle}.`);
      }
    }
  }

  // Passo 4: fallback em buscadores públicos para extrair trechos indexados de posts quando IG limita IP de servidor
  if (photos.length === 0) {
    try {
      const snippets: EngineSearchResult[] = await searchWithKeenable(
        `instagram.com/${handle} "${companyName}"`,
        4,
      ).catch(() => []);
      for (const s of snippets) {
        if (!bio && s.content) bio = s.content.slice(0, 300);
        const siteMatch = s.content.match(/https?:\/\/(?!(?:www\.)?(?:instagram|facebook|linktr\.ee))[^\s)]+/i);
        if (!externalWebsite && siteMatch?.[0]) {
          externalWebsite = sanitizeWebsiteUrl(siteMatch[0]);
        }
        const price = extractPricesFromText(s.content);
        if (price && offerings.length < 4) {
          offerings.push({
            name: s.title.split('|')[0].trim().slice(0, 75) || `Destaque ${companyName}`,
            description: s.content.slice(0, 180),
            priceLabel: price,
            category: 'Instagram',
          });
        }
      }
      if (snippets.length > 0 && notes.length === 0) {
        notes.push(`Dados públicos de @${handle} recuperados via índice web (IG restringiu IP direto).`);
      }
    } catch {
      // ignora erro de fallback
    }
  }

  return {
    found: true,
    handle,
    profileUrl,
    bio,
    fullName,
    externalWebsite,
    profilePicUrl,
    photos,
    offerings: offerings.slice(0, 8),
    note: notes[0] || `Perfil @${handle} verificado.`,
  };
}

export function suggestStylePreset(niche: string, segment: 'food' | 'servicos', hasRichPhotos: boolean): DemoStylePreset {
  const n = (niche || '').toLowerCase();
  if (
    segment === 'food' ||
    /pizz|hamburg|restaur|churrasc|sushi|bar|bistro|espet|marmit|lanchon/i.test(n)
  ) {
    return 'gastronomy_dark';
  }
  if (/roupa|moda|vestuario|joia|otica|estetic|salao|arquitet|decor/i.test(n)) {
    return hasRichPhotos ? 'editorial_luxury' : 'clean_boutique';
  }
  if (/padaria|confeit|doce|cafet|acai|açaí|pet|flor|mercado|loja/i.test(n)) {
    return 'modern_catalog';
  }
  if (/barbearia|beleza|manicure|spa/i.test(n)) {
    return 'clean_boutique';
  }
  return 'tech_services';
}

export function defaultPaletteForPreset(preset: DemoStylePreset): string[] {
  switch (preset) {
    case 'editorial_luxury':
      return ['#A35D43', '#1E1B18', '#F6F2EB'];
    case 'gastronomy_dark':
      return ['#E06D3E', '#111216', '#F4C95D'];
    case 'modern_catalog':
      return ['#2563EB', '#0F172A', '#F8FAFC'];
    case 'clean_boutique':
      return ['#8C6D5D', '#231F20', '#FAF8F6'];
    case 'tech_services':
    default:
      return ['#4F6BFF', '#0D111A', '#1E293B'];
  }
}

export async function discoverBusinessDigitalPresence(input: {
  companyName: string;
  city: string;
  state: string;
  niche: string;
  segment?: 'food' | 'servicos';
  websiteUrl?: string;
  instagramUrl?: string;
}): Promise<BrandEnrichmentProfile> {
  const segment =
    input.segment ||
    (/pizz|restaur|hamburg|lanchon|padaria|acai|açaí|cafet|confeit|churrasc/i.test(input.niche)
      ? 'food'
      : 'servicos');

  let websiteUrl = sanitizeWebsiteUrl(input.websiteUrl || '');
  let instagramInput = (input.instagramUrl || '').trim();
  const sourcesChecked: string[] = [];
  const extractionNotes: string[] = [];

  // Passo 1: descobrir site oficial / Instagram publicamente se ainda não temos os dois
  if (!websiteUrl || !instagramInput) {
    const q = `"${input.companyName}" ${input.city} ${input.state} site instagram`;
    let results: EngineSearchResult[] = [];
    try {
      results = await searchWithKeenable(q, 6);
      sourcesChecked.push('keenable_search');
    } catch {
      try {
        results = await searchWithParallelMcp(
          `Encontrar site oficial e Instagram de ${input.companyName} em ${input.city}/${input.state}`,
          [q],
        );
        sourcesChecked.push('parallel_mcp');
      } catch {
        results = [];
      }
    }

    for (const r of results) {
      const u = (r.url || '').toLowerCase();
      if (!instagramInput && u.includes('instagram.com/')) {
        const ig = sanitizeInstagramHandleOrUrl(r.url);
        if (ig) instagramInput = ig;
      } else if (
        !websiteUrl &&
        u &&
        !/instagram\.com|facebook\.com|tripadvisor\.|ifood\.com|econodata\.|casadosdados\.|cnpj\.biz|solutudo\.|apontador\.|guiamais\.|telelistas\./i.test(
          u,
        )
      ) {
        const cleanSite = sanitizeWebsiteUrl(r.url);
        if (cleanSite) websiteUrl = cleanSite;
      }
    }
  }

  // Passo 2: extração anônima simultânea de Site + Instagram
  const [siteExtract, igExtractFirst] = await Promise.all([
    websiteUrl ? extractBrandFromWebsite(websiteUrl) : Promise.resolve(null),
    extractBrandFromInstagramAnonymous(instagramInput, input.companyName, input.city, input.niche),
  ]);

  let igExtract = igExtractFirst;
  // Se o site oficial revelou um @instagram que não tínhamos ainda, consultar esse Instagram!
  if (!igExtract.found && siteExtract?.instagramUrl) {
    igExtract = await extractBrandFromInstagramAnonymous(
      siteExtract.instagramUrl,
      input.companyName,
      input.city,
      input.niche,
    );
  }

  // Se o Instagram revelou um site oficial no external_url que não tínhamos ainda, extrair o site!
  let resolvedSiteExtract = siteExtract;
  if (!resolvedSiteExtract && igExtract.externalWebsite) {
    websiteUrl = igExtract.externalWebsite;
    resolvedSiteExtract = await extractBrandFromWebsite(websiteUrl);
  }

  if (resolvedSiteExtract?.reached) {
    sourcesChecked.push('website_html');
    extractionNotes.push(
      `Site ${new URL(resolvedSiteExtract.finalUrl).hostname} analisado (${resolvedSiteExtract.photos.length} imagem(ns), ${resolvedSiteExtract.palette.length} cor(es)).`,
    );
  } else if (websiteUrl) {
    extractionNotes.push(`Site ${websiteUrl} não respondeu ao leitor público no momento.`);
  } else {
    extractionNotes.push('Nenhum site oficial próprio identificado nas fontes públicas.');
  }

  if (igExtract.found) {
    sourcesChecked.push('instagram_publico');
    extractionNotes.push(igExtract.note);
  } else {
    extractionNotes.push('Nenhum perfil público do Instagram encontrado.');
  }

  const allPhotos: BrandProductPhoto[] = [];
  const seenPhotoUrls = new Set<string>();
  for (const p of [...igExtract.photos, ...(resolvedSiteExtract?.photos || [])]) {
    if (!seenPhotoUrls.has(p.url)) {
      seenPhotoUrls.add(p.url);
      allPhotos.push(p);
    }
  }

  const bannerUrls = Array.from(
    new Set([...(resolvedSiteExtract?.bannerUrls || []), ...allPhotos.slice(0, 2).map((p) => p.url)]),
  ).slice(0, 5);

  const styleSuggestion = suggestStylePreset(
    input.niche,
    segment,
    allPhotos.length > 0 || bannerUrls.length > 0,
  );
  const palette =
    resolvedSiteExtract?.palette && resolvedSiteExtract.palette.length > 0
      ? resolvedSiteExtract.palette
      : defaultPaletteForPreset(styleSuggestion);

  const detectedOfferings = [
    ...(resolvedSiteExtract?.offerings || []),
    ...igExtract.offerings,
  ].slice(0, 10);

  return {
    has_website: Boolean(resolvedSiteExtract?.reached || websiteUrl),
    has_instagram: igExtract.found,
    website_url: resolvedSiteExtract?.finalUrl || websiteUrl || '',
    instagram_handle: igExtract.handle,
    instagram_url: igExtract.profileUrl,
    instagram_bio: igExtract.bio,
    tagline: resolvedSiteExtract?.tagline || igExtract.fullName || '',
    bio: resolvedSiteExtract?.description || igExtract.bio || '',
    logo_url: resolvedSiteExtract?.logoUrl || igExtract.profilePicUrl || '',
    banner_urls: bannerUrls,
    product_photos: allPhotos.slice(0, 16),
    palette_colors: palette,
    dominant_color: palette[0] || defaultPaletteForPreset(styleSuggestion)[0],
    opening_hours: resolvedSiteExtract?.openingHours || '',
    detected_offerings: detectedOfferings,
    style_suggestion: styleSuggestion,
    sources_checked: Array.from(new Set(sourcesChecked)),
    extraction_notes: extractionNotes,
    enriched_at: new Date().toISOString(),
  };
}

export interface GeneratedCatalogDesign {
  style_preset: DemoStylePreset;
  accent_color: string;
  palette: string[];
  title: string;
  headline: string;
  subheadline: string;
  tagline: string;
  about: string;
  cta_label: string;
  hours: string;
  cover_image_url: string | null;
  banner_urls: string[];
  catalog_categories: string[];
  items: BrandCatalogOffering[];
  ai_provider_used: string;
}

export async function generateAiCatalogContent(params: {
  lead: Lead;
  brandProfile: BrandEnrichmentProfile;
  stylePresetOverride?: DemoStylePreset;
  fallbackCoverUrl?: string | null;
}): Promise<GeneratedCatalogDesign> {
  const { lead, brandProfile } = params;
  const targetPreset = params.stylePresetOverride || brandProfile.style_suggestion || 'modern_catalog';
  const candidateImages = [
    ...brandProfile.banner_urls.map((u) => ({ url: u, caption: 'Banner / capa da marca', source: 'banner' })),
    ...brandProfile.product_photos.map((p) => ({ url: p.url, caption: p.caption || '', source: p.source })),
  ].slice(0, 16);

  const safeFallbackCover =
    brandProfile.banner_urls[0] ||
    brandProfile.product_photos[0]?.url ||
    params.fallbackCoverUrl ||
    null;

  const normalizePhotoIdx = (idx: unknown): string | undefined => {
    if (typeof idx !== 'number' || !Number.isInteger(idx)) return undefined;
    if (idx < 0 || idx >= candidateImages.length) return undefined;
    const raw = candidateImages[idx].url;
    // Fotos externas do Instagram/sites usam proxy assinado para nunca falhar hotlink/CORS
    return raw.startsWith('http') ? signMediaProxyUrl(raw) : raw;
  };

  const toRenderableUrl = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    if (raw.startsWith('/api/public/media-proxy') || raw.startsWith('/src/') || raw.startsWith('/assets/')) {
      return raw;
    }
    return raw.startsWith('http') ? signMediaProxyUrl(raw) : raw;
  };

  const deterministicFallback = (): GeneratedCatalogDesign => {
    const palette =
      brandProfile.palette_colors.length > 0
        ? brandProfile.palette_colors
        : defaultPaletteForPreset(targetPreset);
    const items: BrandCatalogOffering[] =
      brandProfile.detected_offerings.length > 0
        ? brandProfile.detected_offerings.map((it, idx) => ({
            ...it,
            imageUrl: toRenderableUrl(it.imageUrl || brandProfile.product_photos[idx]?.url) || undefined,
            category: it.category || (lead.segment === 'food' ? 'Destaques do Cardápio' : 'Catálogo'),
          }))
        : brandProfile.product_photos.slice(0, 6).map((photo, idx) => ({
            name: photo.caption?.slice(0, 65) || `${lead.niche} — Seleção ${idx + 1}`,
            description:
              photo.caption ||
              `Atendimento e qualidade ${lead.company_name} em ${lead.city}/${lead.state}.`,
            priceLabel: 'Consultar no WhatsApp',
            category: lead.segment === 'food' ? 'Destaques' : 'Seleção da Loja',
            imageUrl: toRenderableUrl(photo.url) || undefined,
          }));

    const categories = Array.from(new Set(items.map((i) => i.category || 'Destaques'))).slice(0, 5);
    return {
      style_preset: targetPreset,
      accent_color: palette[0] || '#4F6BFF',
      palette,
      title: `Catálogo Digital — ${lead.company_name}`,
      headline: brandProfile.tagline || `${lead.company_name}: experiência digital sob medida`,
      subheadline:
        brandProfile.bio.slice(0, 190) ||
        `Vitrine interativa com apresentação de produtos, informações reais e atendimento imediato em ${lead.city}/${lead.state}.`,
      tagline: brandProfile.tagline || `${lead.niche} em ${lead.city}/${lead.state}`,
      about:
        brandProfile.bio ||
        `Prévia de catálogo digital criada especialmente para ${lead.company_name} (${lead.niche} em ${lead.city}/${lead.state}).`,
      cta_label: lead.segment === 'food' ? 'Fazer pedido no WhatsApp' : 'Solicitar no WhatsApp',
      hours: brandProfile.opening_hours || 'Horário comercial — confirmar via WhatsApp',
      cover_image_url: toRenderableUrl(safeFallbackCover),
      banner_urls: brandProfile.banner_urls
        .map((u) => toRenderableUrl(u) || '')
        .filter(Boolean),
      catalog_categories: categories,
      items,
      ai_provider_used: 'deterministico',
    };
  };

  if (!hasAnyConfiguredAiProvider()) {
    return deterministicFallback();
  }

  const promptPayload = {
    empresa: lead.company_name,
    nicho: lead.niche,
    subcategoria: lead.subcategory || '',
    segmento: lead.segment,
    cidade: `${lead.city}/${lead.state}`,
    endereco: lead.address,
    instagram: brandProfile.instagram_handle ? `@${brandProfile.instagram_handle}` : 'não identificado',
    bio_extraida: brandProfile.bio,
    tagline_site: brandProfile.tagline,
    horarios: brandProfile.opening_hours,
    paleta_detectada: brandProfile.palette_colors,
    estilo_preferido: targetPreset,
    fotos_reais_extraidas: candidateImages.map((img, idx) => ({
      photo_index: idx,
      source: img.source,
      caption: img.caption,
    })),
    ofertas_detectadas: brandProfile.detected_offerings.slice(0, 8),
  };

  const sysInstruction = [
    'Você é Diretor de Criação e Copywriter de catálogos digitais de alta conversão no Brasil.',
    'Sua tarefa é transformar os dados reais públicos da empresa (site + Instagram + fotos extraídas) em um catálogo digital persuasivo, elegante e único em português brasileiro.',
    'REGRAS INEGOCIÁVEIS:',
    '- Use SOMENTE dados reais ou descrições comerciais coerentes com o nicho real da empresa.',
    '- Para imagens, escolha APENAS índices numéricos válidos de fotos_reais_extraidas (cover_photo_index e photo_index por item), ou null se não houver foto adequada. NUNCA invente URLs.',
    '- Organize o catálogo em 2 a 4 categorias claras e crie de 4 a 8 itens atraentes com copy vendedora (sem exageros ou promessas falsas).',
    '- Escolha style_preset entre: editorial_luxury, modern_catalog, gastronomy_dark, clean_boutique, tech_services.',
    '- Escolha accent_color em hexadecimal válido (#RRGGBB) harmônico com a marca.',
  ].join('\n');

  try {
    let rawJsonText = '';
    let providerUsed = 'gemini-helium';

    if (isGeminiConfigured()) {
      const ai = getGeminiClient();
      if (ai) {
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: sysInstruction,
          input: `Construa o catálogo digital sob medida para esta empresa:\n${JSON.stringify(promptPayload)}`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                style_preset: {
                  type: 'string',
                  enum: ['editorial_luxury', 'modern_catalog', 'gastronomy_dark', 'clean_boutique', 'tech_services'],
                },
                accent_color: { type: 'string' },
                title: { type: 'string' },
                headline: { type: 'string' },
                subheadline: { type: 'string' },
                tagline: { type: 'string' },
                about: { type: 'string' },
                cta_label: { type: 'string' },
                hours: { type: 'string' },
                cover_photo_index: { type: ['integer', 'null'] },
                catalog_categories: { type: 'array', items: { type: 'string' } },
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      description: { type: 'string' },
                      priceLabel: { type: 'string' },
                      category: { type: 'string' },
                      badge: { type: 'string' },
                      photo_index: { type: ['integer', 'null'] },
                    },
                    required: ['name', 'description', 'priceLabel', 'category'],
                  },
                },
              },
              required: ['style_preset', 'accent_color', 'headline', 'subheadline', 'about', 'items'],
            },
          },
          generation_config: { thinking_level: 'low' },
          store: false,
        });
        rawJsonText = interaction.output_text?.trim() || '';
      }
    }

    if (!rawJsonText) {
      const res = await executeAiRequest({
        provider: 'auto',
        systemInstruction: `${sysInstruction}\nResponda EXCLUSIVAMENTE com JSON válido sem markdown.`,
        prompt: `Construa o catálogo digital JSON para:\n${JSON.stringify(promptPayload)}`,
        workerName: 'catalog_architect',
        taskType: 'geracao_catalogo_ia',
        leadId: lead.id,
        enableTools: false,
        enableFallback: true,
        maxTokens: 2200,
      });
      providerUsed = `${res.provider}:${res.model}`;
      rawJsonText = res.text.trim();
    }

    const fenced = rawJsonText.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const jsonClean = fenced ? fenced[1].trim() : rawJsonText;
    const parsed = JSON.parse(jsonClean) as {
      style_preset?: DemoStylePreset;
      accent_color?: string;
      title?: string;
      headline?: string;
      subheadline?: string;
      tagline?: string;
      about?: string;
      cta_label?: string;
      hours?: string;
      cover_photo_index?: number | null;
      catalog_categories?: string[];
      items?: Array<{
        name: string;
        description?: string;
        priceLabel?: string;
        category?: string;
        badge?: string;
        photo_index?: number | null;
      }>;
    };

    const allowedPresets = new Set<DemoStylePreset>([
      'editorial_luxury',
      'modern_catalog',
      'gastronomy_dark',
      'clean_boutique',
      'tech_services',
    ]);
    const finalPreset: DemoStylePreset = params.stylePresetOverride
      ? params.stylePresetOverride
      : parsed.style_preset && allowedPresets.has(parsed.style_preset)
        ? parsed.style_preset
        : targetPreset;

    const accent =
      parsed.accent_color && /^#[0-9a-f]{6}$/i.test(parsed.accent_color.trim())
        ? parsed.accent_color.trim()
        : brandProfile.dominant_color || defaultPaletteForPreset(finalPreset)[0];

    const coverUrl =
      normalizePhotoIdx(parsed.cover_photo_index) || toRenderableUrl(safeFallbackCover);

    const mappedItems: BrandCatalogOffering[] = (parsed.items || [])
      .slice(0, 12)
      .filter((it) => typeof it.name === 'string' && it.name.trim().length > 0)
      .map((it) => ({
        name: it.name.trim().slice(0, 100),
        description: (it.description || '').trim().slice(0, 240),
        priceLabel: (it.priceLabel || 'Consultar').trim().slice(0, 50),
        category: (it.category || 'Destaques').trim().slice(0, 40),
        badge: it.badge ? it.badge.trim().slice(0, 28) : undefined,
        imageUrl: normalizePhotoIdx(it.photo_index),
      }));

    if (mappedItems.length === 0) {
      return deterministicFallback();
    }

    const categories = Array.from(
      new Set([
        ...(parsed.catalog_categories || []).map((c) => String(c).trim()).filter(Boolean),
        ...mappedItems.map((i) => i.category || 'Destaques'),
      ]),
    ).slice(0, 6);

    return {
      style_preset: finalPreset,
      accent_color: accent,
      palette:
        brandProfile.palette_colors.length > 0
          ? brandProfile.palette_colors
          : defaultPaletteForPreset(finalPreset),
      title: (parsed.title || '').trim().slice(0, 120) || `Catálogo Digital — ${lead.company_name}`,
      headline: (parsed.headline || '').trim().slice(0, 160) || `${lead.company_name}`,
      subheadline: (parsed.subheadline || '').trim().slice(0, 260) || brandProfile.bio.slice(0, 220),
      tagline: (parsed.tagline || '').trim().slice(0, 100) || brandProfile.tagline,
      about: (parsed.about || '').trim().slice(0, 600) || brandProfile.bio,
      cta_label: (parsed.cta_label || '').trim().slice(0, 48) || 'Pedir no WhatsApp',
      hours: (parsed.hours || '').trim().slice(0, 140) || brandProfile.opening_hours || 'Consultar via WhatsApp',
      cover_image_url: coverUrl,
      banner_urls: brandProfile.banner_urls
        .map((u) => toRenderableUrl(u) || '')
        .filter(Boolean),
      catalog_categories: categories,
      items: mappedItems,
      ai_provider_used: providerUsed,
    };
  } catch (err) {
    console.warn('Fallback determinístico na montagem de catálogo IA:', err);
    return deterministicFallback();
  }
}

export function serializeDemoImageUrlsForStorage(demoBrandAssets: {
  logo_url?: string;
  banner_urls?: string[];
  palette?: string[];
}): { logo_url?: string; banner_urls?: string[]; palette?: string[] } {
  const toProxy = (u?: string) => {
    if (!u) return undefined;
    if (u.startsWith('/api/public/media-proxy') || u.startsWith('/src/') || u.startsWith('/assets/')) return u;
    return u.startsWith('http') ? signMediaProxyUrl(u) : undefined;
  };
  return {
    logo_url: toProxy(demoBrandAssets.logo_url),
    banner_urls: (demoBrandAssets.banner_urls || []).map((u) => toProxy(u) || '').filter(Boolean),
    palette: demoBrandAssets.palette,
  };
}
