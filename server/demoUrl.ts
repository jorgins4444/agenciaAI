const LEGACY_PLACEHOLDER_HOSTS = new Set([
  'demo.suaagencia.com.br',
  'suaagencia.com.br',
]);

export const DEFAULT_DEMO_PATH = '/demonstracao';

export function isPlaceholderDemoDomain(value?: string | null): boolean {
  const trimmed = (value || '').trim().toLowerCase();
  if (!trimmed) return true;
  const cleaned = trimmed
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .split('/')[0];
  return LEGACY_PLACEHOLDER_HOSTS.has(cleaned);
}

/**
 * Normaliza a configuração "Domínio padrão das demonstrações".
 * Aceita:
 * - vazio / placeholder antigo -> usa `${fallbackOrigin}/demonstracao` (ou `/demonstracao`)
 * - URL completa (`https://dominio.com.br/demonstracao` ou `https://dominio.com.br`)
 * - domínio sem protocolo (`dominio.com.br/demonstracao` ou `dominio.com.br`)
 * - caminho relativo (`/demonstracao` ou `/demo`)
 * Se o usuário informar apenas o domínio (sem caminho), acrescenta `/demonstracao`.
 */
export function resolveDemoBaseUrl(
  configured?: string | null,
  fallbackOrigin?: string | null,
): string {
  const origin = (fallbackOrigin || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const raw = (configured || '').trim();

  if (!raw || isPlaceholderDemoDomain(raw)) {
    return origin ? `${origin}${DEFAULT_DEMO_PATH}` : DEFAULT_DEMO_PATH;
  }

  // Caminho relativo: ex.: /demonstracao ou /demo
  if (raw.startsWith('/')) {
    const cleanPath = `/${raw.replace(/^\/+|\/+$/g, '')}`;
    return origin ? `${origin}${cleanPath}` : cleanPath;
  }

  // Adiciona https:// se o usuário digitou apenas dominio.com.br(/caminho)
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withProtocol);
    const cleanPath = url.pathname.replace(/\/+$/, '');
    const finalPath = cleanPath && cleanPath !== '' ? cleanPath : DEFAULT_DEMO_PATH;
    return `${url.origin}${finalPath}`;
  } catch {
    return origin ? `${origin}${DEFAULT_DEMO_PATH}` : DEFAULT_DEMO_PATH;
  }
}

export function buildDemoPublicUrl(
  configured: string | null | undefined,
  slug: string,
  fallbackOrigin?: string | null,
): string {
  const base = resolveDemoBaseUrl(configured, fallbackOrigin).replace(/\/+$/, '');
  const cleanSlug = slug.replace(/^\/+|\/+$/g, '');
  return `${base}/${cleanSlug}`;
}
