import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  Instagram,
  MapPin,
  MessageSquare,
  Plus,
  Search,
  ShoppingBag,
} from 'lucide-react';
import { formatDateBR, safeExternalUrl, safeWhatsAppHref } from '../lib/formatters';
import type { BrandCatalogOffering, DemoStylePreset, Demonstration } from '../types/domain';

interface PublicDemoViewProps {
  slug: string;
  onExit: () => void;
}

interface ThemeTokens {
  isDark: boolean;
  pageBg: string;
  surfaceBg: string;
  elevatedBg: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
  headerBg: string;
  heroFrameBg: string;
  contrastBlockBg: string;
  contrastText: string;
  contrastMuted: string;
  fontDisplayClass: string;
  defaultAccent: string;
  buttonTextOnAccent: string;
}

const PRESET_THEMES: Record<DemoStylePreset, ThemeTokens> = {
  editorial_luxury: {
    isDark: false,
    pageBg: '#F6F2EB',
    surfaceBg: '#FFFFFF',
    elevatedBg: '#EFEAE1',
    textPrimary: '#1C1917',
    textSecondary: '#5C5349',
    border: 'rgba(28, 25, 23, 0.12)',
    headerBg: 'rgba(246, 242, 235, 0.92)',
    heroFrameBg: '#EAE3D7',
    contrastBlockBg: '#1C1917',
    contrastText: '#F6F2EB',
    contrastMuted: '#C7BDB0',
    fontDisplayClass: "font-['Cormorant_Garamond',Georgia,serif]",
    defaultAccent: '#C6A47E',
    buttonTextOnAccent: '#1C1917',
  },
  clean_boutique: {
    isDark: false,
    pageBg: '#FAF7F5',
    surfaceBg: '#FFFFFF',
    elevatedBg: '#F3ECE8',
    textPrimary: '#26201D',
    textSecondary: '#6B5F58',
    border: 'rgba(38, 32, 29, 0.11)',
    headerBg: 'rgba(250, 247, 245, 0.92)',
    heroFrameBg: '#EFE6E1',
    contrastBlockBg: '#26201D',
    contrastText: '#FAF7F5',
    contrastMuted: '#D6CBC4',
    fontDisplayClass: "font-['Cormorant_Garamond',Georgia,serif]",
    defaultAccent: '#B76E79',
    buttonTextOnAccent: '#FFFFFF',
  },
  modern_catalog: {
    isDark: false,
    pageBg: '#F8FAFC',
    surfaceBg: '#FFFFFF',
    elevatedBg: '#F1F5F9',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    border: 'rgba(15, 23, 42, 0.10)',
    headerBg: 'rgba(248, 250, 252, 0.92)',
    heroFrameBg: '#E2E8F0',
    contrastBlockBg: '#0F172A',
    contrastText: '#F8FAFC',
    contrastMuted: '#CBD5E1',
    fontDisplayClass: "font-['Outfit','Plus_Jakarta_Sans',system-ui,sans-serif]",
    defaultAccent: '#2563EB',
    buttonTextOnAccent: '#FFFFFF',
  },
  gastronomy_dark: {
    isDark: true,
    pageBg: '#101114',
    surfaceBg: '#181A20',
    elevatedBg: '#14161B',
    textPrimary: '#F5EFE6',
    textSecondary: '#B8AFA2',
    border: 'rgba(255, 255, 255, 0.09)',
    headerBg: 'rgba(16, 17, 20, 0.90)',
    heroFrameBg: '#1E2028',
    contrastBlockBg: '#181A20',
    contrastText: '#F5EFE6',
    contrastMuted: '#B8AFA2',
    fontDisplayClass: "font-['Fraunces',Georgia,serif]",
    defaultAccent: '#E06D3B',
    buttonTextOnAccent: '#FFFFFF',
  },
  tech_services: {
    isDark: true,
    pageBg: '#0B0E14',
    surfaceBg: '#121722',
    elevatedBg: '#0F131C',
    textPrimary: '#F1F5F9',
    textSecondary: '#94A3B8',
    border: 'rgba(255, 255, 255, 0.09)',
    headerBg: 'rgba(11, 14, 20, 0.90)',
    heroFrameBg: '#161C29',
    contrastBlockBg: '#121722',
    contrastText: '#F1F5F9',
    contrastMuted: '#94A3B8',
    fontDisplayClass: "font-['Plus_Jakarta_Sans',system-ui,sans-serif]",
    defaultAccent: '#4F6BFF',
    buttonTextOnAccent: '#FFFFFF',
  },
};

function getContrastTextForHex(hex: string): string {
  const clean = (hex || '').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6);
  if (full.length !== 6) return '#FFFFFF';
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#111827' : '#FFFFFF';
}

interface CatalogImageProps {
  src?: string;
  alt: string;
  accent: string;
  bgFallback: string;
  monogram: string;
  isDark: boolean;
  className?: string;
}

const CatalogImage: React.FC<CatalogImageProps> = ({
  src,
  alt,
  accent,
  bgFallback,
  monogram,
  isDark,
  className = 'w-full h-full object-cover',
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={className}
      />
    );
  }

  return (
    <div
      className="w-full h-full flex flex-col items-center justify-center p-4 text-center select-none"
      style={{
        background: `radial-gradient(circle at 25% 20%, ${accent}38, ${bgFallback} 75%)`,
      }}
    >
      <span
        className="text-2xl font-serif tracking-wide opacity-65"
        style={{ color: isDark ? '#E2E8F0' : '#334155' }}
      >
        {monogram.slice(0, 2).toUpperCase()}
      </span>
    </div>
  );
};

export const PublicDemoView: React.FC<PublicDemoViewProps> = ({ slug, onExit }) => {
  const [demo, setDemo] = useState<Demonstration | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);

    fetch(`/api/public/demos/${encodeURIComponent(slug)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Demonstração indisponível.');
        setDemo(data.demo);
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Erro ao carregar prévia.'),
      )
      .finally(() => setLoading(false));

    return () => {
      document.head.removeChild(meta);
    };
  }, [slug]);

  const sendFeedback = async (action: 'aprovar' | 'ajustes') => {
    if (!demo) return;
    setSubmitting(true);
    setSentMessage(null);
    try {
      const res = await fetch(`/api/public/demos/${encodeURIComponent(slug)}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, feedback: feedbackText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao enviar resposta.');
      setDemo(data.demo);
      setSentMessage(
        action === 'aprovar'
          ? 'Aprovação registrada. Nossa equipe seguirá com a proposta oficial.'
          : 'Solicitação de ajuste registrada para revisão da equipe.',
      );
    } catch (err: unknown) {
      setSentMessage(err instanceof Error ? err.message : 'Erro ao enviar.');
    } finally {
      setSubmitting(false);
    }
  };

  const resolvedPreset: DemoStylePreset = useMemo(() => {
    if (!demo) return 'modern_catalog';
    if (demo.style_preset && PRESET_THEMES[demo.style_preset]) return demo.style_preset;
    const nicheLower = (demo.niche || '').toLowerCase();
    if (
      demo.template_id === 'tpl-roupas-acessorios' ||
      nicheLower.includes('roupa') ||
      nicheLower.includes('moda') ||
      nicheLower.includes('acess')
    ) {
      return 'editorial_luxury';
    }
    if (demo.segment === 'food') return 'gastronomy_dark';
    return 'tech_services';
  }, [demo]);

  const categories = useMemo(() => {
    if (!demo) return [] as string[];
    const explicit = (demo.content.catalog_categories || []).filter(Boolean);
    const fromItems = demo.content.items
      .map((it) => (it.category || '').trim())
      .filter(Boolean);
    const merged = Array.from(new Set([...explicit, ...fromItems]));
    return merged;
  }, [demo]);

  const filteredItems = useMemo(() => {
    if (!demo) return [] as Array<{ item: BrandCatalogOffering; idx: number }>;
    const q = searchQuery.trim().toLowerCase();
    return demo.content.items
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => {
        if (selectedCategory !== 'Todos') {
          const itemCat = (item.category || '').trim();
          if (itemCat.toLowerCase() !== selectedCategory.toLowerCase()) return false;
        }
        if (q) {
          const hay = `${item.name} ${item.description} ${item.category || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [demo, selectedCategory, searchQuery]);

  const toggleInterestItem = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx],
    );
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#08090C] text-slate-300 flex items-center justify-center p-6 text-sm">
        Carregando catálogo digital...
      </div>
    );
  }

  if (error || !demo) {
    return (
      <div className="min-h-screen bg-[#08090C] text-[#E6E9F0] flex flex-col items-center justify-center p-6 gap-4 text-center">
        <h1 className="font-display text-2xl font-semibold">Prévia não encontrada</h1>
        <p className="text-sm text-slate-400 max-w-md">
          {error || 'Este link demonstrativo pode ter expirado.'}
        </p>
        <button
          onClick={onExit}
          className="px-4 py-2 rounded-lg bg-[#4F6BFF] text-white text-sm font-medium cursor-pointer"
        >
          Voltar ao painel
        </button>
      </div>
    );
  }

  const theme = PRESET_THEMES[resolvedPreset];
  const accent = demo.accent_color || theme.defaultAccent;
  const accentText = getContrastTextForHex(accent);
  const storeName = demo.lead_name || demo.content.headline;
  const storeMonogram = storeName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('');

  const whatsappBaseHref = safeWhatsAppHref(demo.content.whatsapp);
  const selectedItemsList = selectedIndices
    .map((i) => demo.content.items[i])
    .filter(Boolean);
  const interestWhatsappText =
    selectedItemsList.length > 0
      ? `Olá, ${storeName}! Gostaria de consultar estes itens do catálogo:\n${selectedItemsList
          .map((it) => `• ${it.name} (${it.priceLabel})`)
          .join('\n')}`
      : `Olá, ${storeName}! Vim pelo catálogo digital e gostaria de mais informações.`;
  const interestWhatsappHref = safeWhatsAppHref(demo.content.whatsapp, interestWhatsappText);

  const galleryImages = Array.from(
    new Set([demo.cover_image_url, ...(demo.brand_assets?.banner_urls || [])].filter(Boolean) as string[]),
  );
  const officialSiteHref = safeExternalUrl(demo.source_website || '');
  const instagramHref = safeExternalUrl(
    demo.instagram_url ||
      (demo.content.instagram_handle ? `https://www.instagram.com/${demo.content.instagram_handle}/` : ''),
  );

  return (
    <div
      className="min-h-screen transition-colors"
      style={{
        backgroundColor: theme.pageBg,
        color: theme.textPrimary,
      }}
    >
      {/* Aviso compacto obrigatório: demonstração privada e não indexada */}
      <div
        className="px-4 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 border-b"
        style={{
          backgroundColor: theme.contrastBlockBg,
          color: theme.contrastMuted,
          borderColor: 'rgba(255,255,255,0.08)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: accent }} />
          <span className="truncate">
            Prévia privada não oficial (não indexada) · Validade até{' '}
            <span className="font-mono tabular-nums">{formatDateBR(demo.expires_at)}</span> · Confirme valores e disponibilidade antes da publicação.
          </span>
        </div>
        <button
          onClick={onExit}
          className="inline-flex items-center gap-1.5 font-medium hover:opacity-80 cursor-pointer whitespace-nowrap"
          style={{ color: theme.contrastText }}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Voltar ao painel
        </button>
      </div>

      {/* Cabeçalho sticky 3 zonas */}
      <header
        className="sticky top-0 z-30 backdrop-blur-md border-b"
        style={{
          backgroundColor: theme.headerBg,
          borderColor: theme.border,
        }}
      >
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {demo.brand_assets?.logo_url && !logoFailed && (
              <img
                src={demo.brand_assets.logo_url}
                alt={`Logo ${storeName}`}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="w-8 h-8 rounded object-cover shrink-0 border"
                style={{ borderColor: theme.border }}
              />
            )}
            <span className={`${theme.fontDisplayClass} text-lg sm:text-xl font-semibold truncate`}>
              {storeName}
            </span>
            <span
              className="hidden md:inline text-[11px] uppercase tracking-[0.18em] whitespace-nowrap"
              style={{ color: theme.textSecondary }}
            >
              · {demo.niche}
            </span>
          </div>

          <nav
            className="hidden sm:flex items-center gap-6 text-xs font-medium whitespace-nowrap"
            style={{ color: theme.textSecondary }}
          >
            <a href="#catalogo" className="hover:opacity-75 transition-opacity">
              Catálogo
            </a>
            {galleryImages.length > 1 && (
              <a href="#galeria" className="hover:opacity-75 transition-opacity">
                Galeria
              </a>
            )}
            <a href="#sobre" className="hover:opacity-75 transition-opacity">
              Sobre
            </a>
            <a href="#aprovacao" className="hover:opacity-75 transition-opacity">
              Aprovar prévia
            </a>
          </nav>

          <a
            href={whatsappBaseHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-opacity hover:opacity-90 whitespace-nowrap"
            style={{ backgroundColor: accent, color: accentText }}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            WhatsApp
          </a>
        </div>
      </header>

      {/* Hero assimétrico */}
      <section className="max-w-6xl mx-auto px-6 pt-10 pb-14 lg:py-16">
        <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-5 space-y-6">
            <div
              className="flex items-center gap-3 text-[11px] uppercase tracking-[0.22em] font-medium"
              style={{ color: theme.textSecondary }}
            >
              <span className="w-7 h-0.5 shrink-0" style={{ backgroundColor: accent }} />
              <span className="truncate">{demo.content.tagline || demo.niche}</span>
            </div>

            <h1
              className={`${theme.fontDisplayClass} text-4xl sm:text-5xl leading-[1.08] tracking-[-0.02em] font-semibold`}
            >
              {demo.content.headline}
            </h1>

            <p className="text-[15px] leading-relaxed" style={{ color: theme.textSecondary }}>
              {demo.content.subheadline}
            </p>

            <div
              className="text-xs leading-relaxed flex flex-wrap items-center gap-x-2.5 gap-y-1"
              style={{ color: theme.textSecondary }}
            >
              <span>{demo.content.address}</span>
              <span>·</span>
              <span>{demo.content.hours}</span>
              {demo.content.instagram_handle && (
                <>
                  <span>·</span>
                  <span>@{demo.content.instagram_handle}</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <a
                href="#catalogo"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-xs uppercase tracking-[0.14em] font-semibold transition-opacity hover:opacity-90"
                style={{ backgroundColor: accent, color: accentText }}
              >
                Explorar catálogo
              </a>
              <a
                href={whatsappBaseHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-xs font-semibold border transition-opacity hover:opacity-80"
                style={{ borderColor: theme.border, color: theme.textPrimary }}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                {demo.content.cta_label || 'Falar no WhatsApp'}
              </a>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div
              className="relative overflow-hidden rounded-xl border aspect-[16/10]"
              style={{
                backgroundColor: theme.heroFrameBg,
                borderColor: theme.border,
              }}
            >
              <CatalogImage
                src={demo.cover_image_url || undefined}
                alt={demo.content.headline}
                accent={accent}
                bgFallback={theme.heroFrameBg}
                monogram={storeMonogram}
                isDark={theme.isDark}
                className="w-full h-full object-cover object-center"
              />
              <div
                className="absolute inset-x-0 bottom-0 h-24 pointer-events-none"
                style={{
                  background: `linear-gradient(to top, ${theme.pageBg}CC, transparent)`,
                }}
              />
              <div
                className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-[11px]"
                style={{ color: theme.textPrimary }}
              >
                <span className="font-medium truncate">
                  {demo.source_website || demo.content.instagram_handle
                    ? 'Vitrine gerada a partir da identidade pública da marca'
                    : 'Proposta visual de catálogo digital'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Galeria visual extraída (quando há múltiplas fotos/banners públicos) */}
      {galleryImages.length > 1 && (
        <section
          id="galeria"
          className="border-y py-8"
          style={{
            backgroundColor: theme.elevatedBg,
            borderColor: theme.border,
          }}
        >
          <div className="max-w-6xl mx-auto px-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div
                className="text-xs uppercase tracking-[0.2em] font-medium"
                style={{ color: theme.textSecondary }}
              >
                Atmosfera e imagens da marca
              </div>
              <span className="text-xs tabular-nums" style={{ color: theme.textSecondary }}>
                {galleryImages.length} registros públicos
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
              {galleryImages.slice(0, 4).map((url, i) => (
                <div
                  key={`${url}-${i}`}
                  className="aspect-[16/10] rounded-lg overflow-hidden border"
                  style={{ borderColor: theme.border, backgroundColor: theme.surfaceBg }}
                >
                  <CatalogImage
                    src={url}
                    alt={`${storeName} — destaque ${i + 1}`}
                    accent={accent}
                    bgFallback={theme.heroFrameBg}
                    monogram={storeMonogram}
                    isDark={theme.isDark}
                  />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Catálogo Digital Interativo */}
      <section id="catalogo" className="max-w-6xl mx-auto px-6 py-16 space-y-8">
        <div
          className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b"
          style={{ borderColor: theme.border }}
        >
          <div className="space-y-1.5">
            <div
              className="text-[11px] uppercase tracking-[0.22em] font-medium"
              style={{ color: theme.textSecondary }}
            >
              Catálogo Digital
            </div>
            <h2 className={`${theme.fontDisplayClass} text-3xl sm:text-4xl font-semibold`}>
              {demo.segment === 'food' ? 'Cardápio & Destaques' : 'Produtos & Serviços'}
            </h2>
          </div>

          {/* Busca rápida no catálogo */}
          <div className="relative w-full sm:w-64">
            <Search
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: theme.textSecondary }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar no catálogo..."
              className="w-full h-10 pl-9 pr-3 rounded-lg border text-xs focus:outline-none"
              style={{
                backgroundColor: theme.surfaceBg,
                borderColor: theme.border,
                color: theme.textPrimary,
              }}
            />
          </div>
        </div>

        {/* Filtros interativos de categoria */}
        {categories.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {['Todos', ...categories].map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer"
                  style={
                    active
                      ? { backgroundColor: accent, borderColor: accent, color: accentText }
                      : {
                          backgroundColor: theme.surfaceBg,
                          borderColor: theme.border,
                          color: theme.textSecondary,
                        }
                  }
                >
                  {cat}
                </button>
              );
            })}
          </div>
        )}

        {/* Grade uniforme de cards 4:3 */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredItems.map(({ item, idx }) => {
            const selected = selectedIndices.includes(idx);
            const singleItemWaHref = safeWhatsAppHref(
              demo.content.whatsapp,
              `Olá, ${storeName}! Gostaria de mais informações sobre "${item.name}" (${item.priceLabel}).`,
            );
            return (
              <article
                key={`${item.name}-${idx}`}
                className="group rounded-xl overflow-hidden border flex flex-col transition-transform duration-200 hover:-translate-y-0.5"
                style={{
                  backgroundColor: theme.surfaceBg,
                  borderColor: selected ? accent : theme.border,
                }}
              >
                <div
                  className="relative aspect-[4/3] overflow-hidden"
                  style={{ backgroundColor: theme.heroFrameBg }}
                >
                  <CatalogImage
                    src={item.imageUrl || demo.cover_image_url || undefined}
                    alt={item.name}
                    accent={accent}
                    bgFallback={theme.heroFrameBg}
                    monogram={item.name || storeMonogram}
                    isDark={theme.isDark}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    {(item.category || item.badge) && (
                      <div
                        className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.14em]"
                        style={{ color: theme.textSecondary }}
                      >
                        <span className="truncate">{item.category || demo.niche}</span>
                        {item.badge && (
                          <span className="font-semibold shrink-0" style={{ color: accent }}>
                            {item.badge}
                          </span>
                        )}
                      </div>
                    )}

                    <h3 className={`${theme.fontDisplayClass} text-xl font-semibold leading-snug`}>
                      {item.name}
                    </h3>

                    <p className="text-xs leading-relaxed" style={{ color: theme.textSecondary }}>
                      {item.description}
                    </p>
                  </div>

                  <div className="space-y-3 pt-3 border-t" style={{ borderColor: theme.border }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-mono font-semibold tabular-nums">
                        {item.priceLabel}
                      </span>
                      <a
                        href={singleItemWaHref}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-medium underline underline-offset-4 hover:opacity-75"
                        style={{ color: theme.textPrimary }}
                      >
                        Pedir no WhatsApp
                      </a>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleInterestItem(idx)}
                      className="w-full h-9 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      style={
                        selected
                          ? { backgroundColor: accent, borderColor: accent, color: accentText }
                          : {
                              backgroundColor: theme.elevatedBg,
                              borderColor: theme.border,
                              color: theme.textPrimary,
                            }
                      }
                    >
                      {selected ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          Na lista de interesse
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          Selecionar item
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {filteredItems.length === 0 && (
          <div
            className="p-8 rounded-xl border text-center text-sm"
            style={{
              backgroundColor: theme.surfaceBg,
              borderColor: theme.border,
              color: theme.textSecondary,
            }}
          >
            Nenhum item encontrado para o filtro selecionado.
          </div>
        )}
      </section>

      {/* Sobre a marca e canais oficiais */}
      <section
        id="sobre"
        style={{
          backgroundColor: theme.contrastBlockBg,
          color: theme.contrastText,
        }}
      >
        <div className="max-w-6xl mx-auto px-6 py-16 grid md:grid-cols-12 gap-10 items-start">
          <div className="md:col-span-7 space-y-4">
            <div
              className="text-[11px] uppercase tracking-[0.22em] font-medium"
              style={{ color: accent }}
            >
              Sobre a empresa
            </div>
            <h2 className={`${theme.fontDisplayClass} text-3xl sm:text-4xl font-semibold leading-snug`}>
              Identidade digital pensada para converter visitantes em clientes.
            </h2>
            <p className="text-sm leading-relaxed max-w-xl" style={{ color: theme.contrastMuted }}>
              {demo.content.about}
            </p>
          </div>

          <div
            className="md:col-span-5 space-y-4 border-t md:border-t-0 md:border-l pt-6 md:pt-0 md:pl-8 text-sm"
            style={{ borderColor: 'rgba(255,255,255,0.12)' }}
          >
            <div className="flex items-start gap-3">
              <MapPin className="w-4 h-4 mt-0.5 shrink-0" style={{ color: accent }} />
              <div>
                <div
                  className="text-[10px] uppercase tracking-[0.18em] mb-0.5"
                  style={{ color: theme.contrastMuted }}
                >
                  Endereço
                </div>
                <span>{demo.content.address}</span>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Clock className="w-4 h-4 mt-0.5 shrink-0" style={{ color: accent }} />
              <div>
                <div
                  className="text-[10px] uppercase tracking-[0.18em] mb-0.5"
                  style={{ color: theme.contrastMuted }}
                >
                  Horário de atendimento
                </div>
                <span>{demo.content.hours}</span>
              </div>
            </div>

            {(officialSiteHref || instagramHref) && (
              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                {officialSiteHref && (
                  <a
                    href={officialSiteHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 underline underline-offset-4 hover:opacity-80"
                    style={{ color: theme.contrastText }}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    Site referência
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {instagramHref && (
                  <a
                    href={instagramHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 underline underline-offset-4 hover:opacity-80"
                    style={{ color: theme.contrastText }}
                  >
                    <Instagram className="w-3.5 h-3.5" />
                    {demo.content.instagram_handle
                      ? `@${demo.content.instagram_handle}`
                      : 'Instagram público'}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}

            <div className="pt-2">
              <a
                href={whatsappBaseHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-xs uppercase tracking-[0.14em] font-semibold transition-opacity hover:opacity-90"
                style={{ backgroundColor: accent, color: accentText }}
              >
                <MessageSquare className="w-4 h-4" />
                Atendimento no WhatsApp
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Aprovação / Solicitação de ajustes */}
      <section id="aprovacao" className="max-w-4xl mx-auto px-6 py-16 pb-28">
        <div
          className="p-6 sm:p-10 rounded-xl border space-y-5"
          style={{
            backgroundColor: theme.surfaceBg,
            borderColor: theme.border,
          }}
        >
          <div className="space-y-1.5">
            <div
              className="text-[11px] uppercase tracking-[0.22em] font-medium"
              style={{ color: theme.textSecondary }}
            >
              Validação da prévia
            </div>
            <h2 className={`${theme.fontDisplayClass} text-2xl sm:text-3xl font-semibold`}>
              Aprovar catálogo ou solicitar ajustes
            </h2>
            <p className="text-sm" style={{ color: theme.textSecondary }}>
              Esta é uma prévia privada exclusiva para {storeName}. Caso deseje publicar este catálogo digital oficial ou ajustar fotos, preços e textos, responda abaixo.
            </p>
          </div>

          <textarea
            rows={3}
            value={feedbackText}
            onChange={(e) => setFeedbackText(e.target.value)}
            placeholder="Descreva alterações de produtos, fotos, horários, valores ou aprove esta versão..."
            className="w-full rounded-lg border p-3.5 text-sm focus:outline-none"
            style={{
              backgroundColor: theme.pageBg,
              borderColor: theme.border,
              color: theme.textPrimary,
            }}
          />

          {sentMessage && (
            <div className="text-xs text-emerald-500 flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{sentMessage}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => sendFeedback('aprovar')}
              className="px-5 py-2.5 rounded-lg text-xs uppercase tracking-[0.14em] font-semibold cursor-pointer disabled:opacity-60"
              style={{ backgroundColor: accent, color: accentText }}
            >
              Aprovar catálogo visual
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => sendFeedback('ajustes')}
              className="px-5 py-2.5 rounded-lg border text-xs uppercase tracking-[0.14em] font-medium cursor-pointer disabled:opacity-60"
              style={{ borderColor: theme.border, color: theme.textPrimary }}
            >
              Solicitar ajustes
            </button>
          </div>
        </div>
      </section>

      {/* Barra fixa inferior de lista de interesse quando usuário marca itens */}
      {selectedItemsList.length > 0 && (
        <div
          className="fixed bottom-4 inset-x-4 z-40 max-w-2xl mx-auto rounded-xl border px-4 py-3 shadow-2xl flex flex-wrap items-center justify-between gap-3 backdrop-blur-md"
          style={{
            backgroundColor: theme.contrastBlockBg,
            color: theme.contrastText,
            borderColor: 'rgba(255,255,255,0.16)',
          }}
        >
          <div className="flex items-center gap-2.5 text-xs">
            <ShoppingBag className="w-4 h-4 shrink-0" style={{ color: accent }} />
            <span className="font-medium tabular-nums">
              {selectedItemsList.length} item(ns) selecionado(s) no catálogo
            </span>
            <button
              type="button"
              onClick={() => setSelectedIndices([])}
              className="underline opacity-75 hover:opacity-100 cursor-pointer ml-1"
            >
              Limpar
            </button>
          </div>
          <a
            href={interestWhatsappHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap"
            style={{ backgroundColor: accent, color: accentText }}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Enviar lista no WhatsApp
          </a>
        </div>
      )}
    </div>
  );
};
