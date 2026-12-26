import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Globe,
  Instagram,
  MapPin,
  MessageSquare,
  Plus,
  Ruler,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Utensils,
} from 'lucide-react';
import { getBlueprintForNiche } from '../data/nicheBlueprints';
import { formatDateBR, safeExternalUrl, safeWhatsAppHref } from '../lib/formatters';
import type {
  BrandCatalogOffering,
  DemoStylePreset,
  Demonstration,
  NicheInteractiveKind,
  TemplateNicheBlueprint,
} from '../types/domain';

interface PublicDemoViewProps {
  slug: string;
  onExit: () => void;
}

type DemoPageId = 'inicio' | 'catalogo' | 'funcao' | 'sobre' | 'aprovacao';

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

const INTERACTIVE_KIND_LABEL: Record<NicheInteractiveKind, string> = {
  food_builder: 'Montador de Pedido',
  reservation: 'Reserva de Mesa & Eventos',
  scheduler: 'Agendamento de Horário',
  quote_estimator: 'Solicitação de Orçamento',
  membership_plans: 'Comparador de Planos',
  fashion_fitting: 'Provador & Guia de Medidas',
};

const FASHION_SIZES = ['PP', 'P', 'M', 'G', 'GG'] as const;

const FASHION_SIZE_TABLE = [
  { size: 'PP (34–36)', bust: '82–86 cm', waist: '62–66 cm', hip: '88–92 cm' },
  { size: 'P (38)', bust: '87–91 cm', waist: '67–71 cm', hip: '93–97 cm' },
  { size: 'M (40–42)', bust: '92–97 cm', waist: '72–77 cm', hip: '98–103 cm' },
  { size: 'G (44)', bust: '98–103 cm', waist: '78–83 cm', hip: '104–109 cm' },
  { size: 'GG (46)', bust: '104–110 cm', waist: '84–90 cm', hip: '110–116 cm' },
];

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
  const [activePage, setActivePage] = useState<DemoPageId>('inicio');
  const [feedbackText, setFeedbackText] = useState('');
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [itemSizes, setItemSizes] = useState<Record<number, string>>({});
  const [logoFailed, setLogoFailed] = useState(false);

  // Estado do módulo interativo específico por nicho
  const [primaryChoice, setPrimaryChoice] = useState<string>('');
  const [secondaryChoices, setSecondaryChoices] = useState<string[]>([]);
  const [slotOrMode, setSlotOrMode] = useState<string>('');
  const [extraNote, setExtraNote] = useState<string>('');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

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

  const blueprint: TemplateNicheBlueprint | null = useMemo(() => {
    if (!demo) return null;
    return demo.niche_blueprint || getBlueprintForNiche(demo.niche, demo.segment);
  }, [demo]);

  // Inicializa opções padrão do módulo interativo ao carregar demo
  useEffect(() => {
    if (!blueprint) return;
    const firstPrimary = blueprint.builder_config.primary_options[0]?.label || '';
    const firstSlot = blueprint.builder_config.slots_or_modes?.[0] || '';
    setPrimaryChoice(firstPrimary);
    setSlotOrMode(firstSlot);
    setSecondaryChoices([]);
    setExtraNote('');
  }, [blueprint?.interactive_nav_label, slug]);

  const navigatePage = (page: DemoPageId) => {
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
    return Array.from(new Set([...explicit, ...fromItems]));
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

  const toggleSecondaryOption = (option: string) => {
    setSecondaryChoices((prev) =>
      prev.includes(option) ? prev.filter((o) => o !== option) : [...prev, option],
    );
  };

  if (loading || !demo || !blueprint) {
    if (!loading && (error || !demo)) {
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
    return (
      <div className="min-h-screen bg-[#08090C] text-slate-300 flex items-center justify-center p-6 text-sm">
        Carregando experiência multipágina...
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
    .map((idx) => ({ item: demo.content.items[idx], size: itemSizes[idx] }))
    .filter((entry) => Boolean(entry.item));

  const interestWhatsappText =
    selectedItemsList.length > 0
      ? `Olá, ${storeName}! Gostaria de consultar estes itens:\n${selectedItemsList
          .map(
            ({ item, size }) =>
              `• ${item.name}${size ? ` (Tam. ${size})` : ''} — ${item.priceLabel}`,
          )
          .join('\n')}`
      : `Olá, ${storeName}! Vim pelo site e gostaria de mais informações.`;
  const interestWhatsappHref = safeWhatsAppHref(demo.content.whatsapp, interestWhatsappText);

  const builderPayloadLines = [
    `Olá, ${storeName}! Solicitação via ${blueprint.interactive_nav_label}:`,
    primaryChoice ? `• ${blueprint.builder_config.primary_step_label}: ${primaryChoice}` : '',
    secondaryChoices.length > 0
      ? `• ${blueprint.builder_config.secondary_step_label}: ${secondaryChoices.join(', ')}`
      : '',
    slotOrMode ? `• Modalidade / Horário: ${slotOrMode}` : '',
    selectedItemsList.length > 0
      ? `• Itens marcados do catálogo: ${selectedItemsList.map((e) => e.item.name).join(', ')}`
      : '',
    extraNote.trim() ? `• Detalhes: ${extraNote.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const builderWhatsappHref = safeWhatsAppHref(demo.content.whatsapp, builderPayloadLines);

  const galleryImages = Array.from(
    new Set([demo.cover_image_url, ...(demo.brand_assets?.banner_urls || [])].filter(Boolean) as string[]),
  );
  const officialSiteHref = safeExternalUrl(demo.source_website || '');
  const instagramHref = safeExternalUrl(
    demo.instagram_url ||
      (demo.content.instagram_handle ? `https://www.instagram.com/${demo.content.instagram_handle}/` : ''),
  );

  const isFashion = blueprint.interactive_kind === 'fashion_fitting';
  const navItems: Array<{ id: DemoPageId; label: string }> = [
    { id: 'inicio', label: 'Início' },
    { id: 'catalogo', label: blueprint.catalog_nav_label },
    { id: 'funcao', label: blueprint.interactive_nav_label },
    { id: 'sobre', label: 'Sobre' },
    { id: 'aprovacao', label: 'Aprovar' },
  ];

  const renderInteractiveIcon = () => {
    switch (blueprint.interactive_kind) {
      case 'food_builder':
        return <Utensils className="w-4 h-4" />;
      case 'fashion_fitting':
        return <Ruler className="w-4 h-4" />;
      case 'quote_estimator':
        return <SlidersHorizontal className="w-4 h-4" />;
      default:
        return <CalendarClock className="w-4 h-4" />;
    }
  };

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
            <span className="font-mono tabular-nums">{formatDateBR(demo.expires_at)}</span> · Confirme valores e horários antes da publicação.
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

      {/* Cabeçalho sticky 3 zonas (Wordmark único, Navegação multipágina horizontal, 1 CTA primário) */}
      <header
        className="sticky top-0 z-30 backdrop-blur-md border-b"
        style={{
          backgroundColor: theme.headerBg,
          borderColor: theme.border,
        }}
      >
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigatePage('inicio')}
            className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
          >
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
          </button>

          <nav className="hidden md:flex items-center gap-1 whitespace-nowrap">
            {navItems.map((nav) => {
              const active = activePage === nav.id;
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => navigatePage(nav.id)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  style={
                    active
                      ? { backgroundColor: accent, color: accentText }
                      : { color: theme.textSecondary }
                  }
                >
                  {nav.label}
                </button>
              );
            })}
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

        {/* Navegação mobile compacta entre páginas */}
        <div
          className="md:hidden border-t px-4 py-2 flex items-center gap-1.5 overflow-x-auto"
          style={{ borderColor: theme.border }}
        >
          {navItems.map((nav) => {
            const active = activePage === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => navigatePage(nav.id)}
                className="px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer shrink-0"
                style={
                  active
                    ? { backgroundColor: accent, color: accentText }
                    : { color: theme.textSecondary, backgroundColor: theme.surfaceBg }
                }
              >
                {nav.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* =================================================================== */}
      {/* PÁGINA 1: INÍCIO (Hero + Diferenciais + Prévia Catálogo + Fluxo)     */}
      {/* =================================================================== */}
      {activePage === 'inicio' && (
        <main>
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
                  <button
                    type="button"
                    onClick={() => navigatePage('funcao')}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-xs uppercase tracking-[0.14em] font-semibold transition-opacity hover:opacity-90 cursor-pointer"
                    style={{ backgroundColor: accent, color: accentText }}
                  >
                    {renderInteractiveIcon()}
                    {blueprint.interactive_nav_label}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigatePage('catalogo')}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-xs font-semibold border transition-opacity hover:opacity-80 cursor-pointer"
                    style={{ borderColor: theme.border, color: theme.textPrimary }}
                  >
                    Explorar {blueprint.catalog_nav_label.toLowerCase()}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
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
                        ? 'Identidade visual baseada nos canais públicos da empresa'
                        : `${demo.niche} · Site completo com ${navItems.length} páginas`}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Faixa de Diferenciais do Nicho */}
          <section
            className="border-y py-10"
            style={{ backgroundColor: theme.elevatedBg, borderColor: theme.border }}
          >
            <div className="max-w-6xl mx-auto px-6 grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {blueprint.highlights.slice(0, 4).map((hl, idx) => (
                <div key={`${hl.title}-${idx}`} className="space-y-1.5">
                  <div
                    className="text-[11px] font-mono tabular-nums uppercase tracking-[0.16em]"
                    style={{ color: accent }}
                  >
                    0{idx + 1}
                  </div>
                  <h2 className="text-sm font-semibold">{hl.title}</h2>
                  <p className="text-xs leading-relaxed" style={{ color: theme.textSecondary }}>
                    {hl.detail}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Destaques do Catálogo (prévia com navegação para página completa) */}
          <section className="max-w-6xl mx-auto px-6 py-16 space-y-8">
            <div
              className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b"
              style={{ borderColor: theme.border }}
            >
              <div className="space-y-1">
                <div
                  className="text-[11px] uppercase tracking-[0.22em] font-medium"
                  style={{ color: theme.textSecondary }}
                >
                  Destaques de {storeName}
                </div>
                <h2 className={`${theme.fontDisplayClass} text-3xl font-semibold`}>
                  {blueprint.catalog_nav_label} em evidência
                </h2>
              </div>
              <button
                type="button"
                onClick={() => navigatePage('catalogo')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold hover:opacity-80 cursor-pointer"
                style={{ color: accent }}
              >
                Ver todos os {demo.content.items.length} itens
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {demo.content.items.slice(0, 3).map((item, idx) => (
                <article
                  key={`${item.name}-${idx}`}
                  className="rounded-xl overflow-hidden border flex flex-col"
                  style={{ backgroundColor: theme.surfaceBg, borderColor: theme.border }}
                >
                  <div
                    className="aspect-[4/3] overflow-hidden"
                    style={{ backgroundColor: theme.heroFrameBg }}
                  >
                    <CatalogImage
                      src={item.imageUrl || demo.cover_image_url || undefined}
                      alt={item.name}
                      accent={accent}
                      bgFallback={theme.heroFrameBg}
                      monogram={item.name || storeMonogram}
                      isDark={theme.isDark}
                    />
                  </div>
                  <div className="p-5 flex-1 flex flex-col justify-between space-y-3">
                    <div className="space-y-1.5">
                      {(item.category || item.badge) && (
                        <div
                          className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em]"
                          style={{ color: theme.textSecondary }}
                        >
                          <span>{item.category || demo.niche}</span>
                          {item.badge && (
                            <span className="font-semibold" style={{ color: accent }}>
                              {item.badge}
                            </span>
                          )}
                        </div>
                      )}
                      <h3 className={`${theme.fontDisplayClass} text-xl font-semibold`}>
                        {item.name}
                      </h3>
                      <p className="text-xs leading-relaxed" style={{ color: theme.textSecondary }}>
                        {item.description}
                      </p>
                    </div>
                    <div
                      className="pt-3 border-t flex items-center justify-between text-xs"
                      style={{ borderColor: theme.border }}
                    >
                      <span className="font-mono font-semibold tabular-nums">{item.priceLabel}</span>
                      <button
                        type="button"
                        onClick={() => navigatePage('catalogo')}
                        className="underline underline-offset-4 font-medium cursor-pointer"
                      >
                        Abrir {blueprint.catalog_nav_label.toLowerCase()}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Chamada para a Função Interativa Exclusiva + Etapas */}
          <section
            style={{ backgroundColor: theme.contrastBlockBg, color: theme.contrastText }}
            className="py-16"
          >
            <div className="max-w-6xl mx-auto px-6 space-y-10">
              <div className="grid lg:grid-cols-12 gap-8 items-end">
                <div className="lg:col-span-8 space-y-3">
                  <div
                    className="text-[11px] uppercase tracking-[0.22em] font-medium"
                    style={{ color: accent }}
                  >
                    {INTERACTIVE_KIND_LABEL[blueprint.interactive_kind]}
                  </div>
                  <h2 className={`${theme.fontDisplayClass} text-3xl sm:text-4xl font-semibold`}>
                    {blueprint.interactive_title}
                  </h2>
                  <p className="text-sm max-w-2xl" style={{ color: theme.contrastMuted }}>
                    {blueprint.interactive_subtitle}
                  </p>
                </div>
                <div className="lg:col-span-4 lg:text-right">
                  <button
                    type="button"
                    onClick={() => navigatePage('funcao')}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-xs uppercase tracking-[0.14em] font-semibold cursor-pointer"
                    style={{ backgroundColor: accent, color: accentText }}
                  >
                    {renderInteractiveIcon()}
                    Acessar {blueprint.interactive_nav_label}
                  </button>
                </div>
              </div>

              <div
                className="grid md:grid-cols-3 gap-6 pt-8 border-t"
                style={{ borderColor: 'rgba(255,255,255,0.12)' }}
              >
                {blueprint.process_steps.map((ps) => (
                  <div key={ps.step} className="space-y-1.5">
                    <span className="font-mono text-xs tabular-nums" style={{ color: accent }}>
                      PASSO {ps.step}
                    </span>
                    <h3 className="text-base font-semibold">{ps.title}</h3>
                    <p className="text-xs leading-relaxed" style={{ color: theme.contrastMuted }}>
                      {ps.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PÁGINA 2: CATÁLOGO COMPLETO / CARDÁPIO / SERVIÇOS / COLEÇÃO          */}
      {/* =================================================================== */}
      {activePage === 'catalogo' && (
        <main className="pb-28">
          {galleryImages.length > 1 && (
            <section
              className="border-b py-8"
              style={{ backgroundColor: theme.elevatedBg, borderColor: theme.border }}
            >
              <div className="max-w-6xl mx-auto px-6 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div
                    className="text-xs uppercase tracking-[0.2em] font-medium"
                    style={{ color: theme.textSecondary }}
                  >
                    Galeria da marca
                  </div>
                  <span className="text-xs tabular-nums" style={{ color: theme.textSecondary }}>
                    {galleryImages.length} imagens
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
                        alt={`${storeName} — imagem ${i + 1}`}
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

          <section className="max-w-6xl mx-auto px-6 py-12 space-y-8">
            <div
              className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b"
              style={{ borderColor: theme.border }}
            >
              <div className="space-y-1.5">
                <div
                  className="text-[11px] uppercase tracking-[0.22em] font-medium"
                  style={{ color: theme.textSecondary }}
                >
                  {storeName} · {demo.niche}
                </div>
                <h1 className={`${theme.fontDisplayClass} text-3xl sm:text-4xl font-semibold`}>
                  {blueprint.catalog_nav_label} completo
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <Search
                    className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: theme.textSecondary }}
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={`Buscar em ${blueprint.catalog_nav_label.toLowerCase()}...`}
                    className="w-full h-10 pl-9 pr-3 rounded-lg border text-xs focus:outline-none"
                    style={{
                      backgroundColor: theme.surfaceBg,
                      borderColor: theme.border,
                      color: theme.textPrimary,
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => navigatePage('funcao')}
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap"
                  style={{ backgroundColor: accent, color: accentText }}
                >
                  {renderInteractiveIcon()}
                  {blueprint.interactive_nav_label}
                </button>
              </div>
            </div>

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

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredItems.map(({ item, idx }) => {
                const selected = selectedIndices.includes(idx);
                const chosenSize = itemSizes[idx] || '';
                const singleItemWaHref = safeWhatsAppHref(
                  demo.content.whatsapp,
                  `Olá, ${storeName}! Gostaria de consultar "${item.name}"${chosenSize ? ` no tamanho ${chosenSize}` : ''} (${item.priceLabel}).`,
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

                        {isFashion && (
                          <div className="pt-1 flex items-center gap-1.5">
                            <span className="text-[11px] mr-1" style={{ color: theme.textSecondary }}>
                              Tam:
                            </span>
                            {FASHION_SIZES.map((sz) => {
                              const szActive = chosenSize === sz;
                              return (
                                <button
                                  key={sz}
                                  type="button"
                                  onClick={() =>
                                    setItemSizes((prev) => ({
                                      ...prev,
                                      [idx]: prev[idx] === sz ? '' : sz,
                                    }))
                                  }
                                  className="px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer"
                                  style={
                                    szActive
                                      ? { backgroundColor: accent, borderColor: accent, color: accentText }
                                      : { borderColor: theme.border, color: theme.textSecondary }
                                  }
                                >
                                  {sz}
                                </button>
                              );
                            })}
                          </div>
                        )}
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
                            Consultar no WhatsApp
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
                              Adicionar à lista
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
        </main>
      )}

      {/* =================================================================== */}
      {/* PÁGINA 3: FUNÇÃO INTERATIVA ESPECÍFICA DO NICHO                      */}
      {/* =================================================================== */}
      {activePage === 'funcao' && (
        <main className="max-w-6xl mx-auto px-6 py-12 pb-28 space-y-10">
          <div className="space-y-2 border-b pb-6" style={{ borderColor: theme.border }}>
            <div
              className="text-[11px] uppercase tracking-[0.22em] font-medium"
              style={{ color: accent }}
            >
              {INTERACTIVE_KIND_LABEL[blueprint.interactive_kind]} · {demo.niche}
            </div>
            <h1 className={`${theme.fontDisplayClass} text-3xl sm:text-4xl font-semibold`}>
              {blueprint.interactive_title}
            </h1>
            <p className="text-sm max-w-2xl" style={{ color: theme.textSecondary }}>
              {blueprint.interactive_subtitle}
            </p>
          </div>

          {/* Guia de Medidas para Roupas e Acessórios */}
          {blueprint.interactive_kind === 'fashion_fitting' && (
            <div
              className="rounded-xl border overflow-hidden"
              style={{ backgroundColor: theme.surfaceBg, borderColor: theme.border }}
            >
              <div
                className="px-5 py-3.5 border-b flex items-center justify-between"
                style={{ borderColor: theme.border, backgroundColor: theme.elevatedBg }}
              >
                <span className="text-xs font-semibold uppercase tracking-[0.14em]">
                  Guia Referencial de Medidas (cm)
                </span>
                <span className="text-[11px]" style={{ color: theme.textSecondary }}>
                  Confirmar modelagem de cada peça no atendimento
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr style={{ color: theme.textSecondary }} className="border-b">
                      <th className="px-5 py-2.5 font-medium">Tamanho</th>
                      <th className="px-5 py-2.5 font-medium">Busto / Tórax</th>
                      <th className="px-5 py-2.5 font-medium">Cintura</th>
                      <th className="px-5 py-2.5 font-medium">Quadril</th>
                    </tr>
                  </thead>
                  <tbody>
                    {FASHION_SIZE_TABLE.map((row) => (
                      <tr key={row.size} className="border-t" style={{ borderColor: theme.border }}>
                        <td className="px-5 py-2.5 font-semibold font-mono">{row.size}</td>
                        <td className="px-5 py-2.5 font-mono tabular-nums">{row.bust}</td>
                        <td className="px-5 py-2.5 font-mono tabular-nums">{row.waist}</td>
                        <td className="px-5 py-2.5 font-mono tabular-nums">{row.hip}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Comparador de Planos para Academias */}
          {blueprint.interactive_kind === 'membership_plans' && (
            <div className="grid md:grid-cols-3 gap-5">
              {[
                {
                  title: 'Plano Mensal Flexível',
                  tag: 'Sem fidelidade',
                  desc: 'Acesso livre à musculação e cardio com renovação mensal.',
                  choiceMatch: blueprint.builder_config.primary_options[1]?.label || 'Plano Mensal Flexível',
                },
                {
                  title: 'Plano Trimestral / Semestral',
                  tag: 'Equilíbrio',
                  desc: 'Musculação + aulas funcionais em turmas com valor mensal reduzido.',
                  choiceMatch: blueprint.builder_config.primary_options[2]?.label || 'Plano Trimestral / Semestral',
                },
                {
                  title: 'Plano Anual Completo',
                  tag: 'Melhor custo/mês',
                  desc: 'Todas as modalidades + avaliação física periódica com melhor tarifa.',
                  choiceMatch: blueprint.builder_config.primary_options[3]?.label || 'Plano Anual Completo',
                },
              ].map((plan) => {
                const selected = primaryChoice === plan.choiceMatch;
                return (
                  <button
                    key={plan.title}
                    type="button"
                    onClick={() => setPrimaryChoice(plan.choiceMatch)}
                    className="text-left p-5 rounded-xl border space-y-2 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: theme.surfaceBg,
                      borderColor: selected ? accent : theme.border,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.14em]">
                      <span style={{ color: accent }} className="font-semibold">
                        {plan.tag}
                      </span>
                      <span style={{ color: theme.textSecondary }}>
                        {selected ? 'Selecionado' : 'Selecionar'}
                      </span>
                    </div>
                    <h2 className={`${theme.fontDisplayClass} text-xl font-semibold`}>{plan.title}</h2>
                    <p className="text-xs leading-relaxed" style={{ color: theme.textSecondary }}>
                      {plan.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {/* Configurador Interativo + Resumo WhatsApp em Tempo Real */}
          <div className="grid lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 space-y-8">
              {/* Etapa 1 */}
              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-[0.14em]">
                  1. {blueprint.builder_config.primary_step_label}
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  {blueprint.builder_config.primary_options.map((opt) => {
                    const active = primaryChoice === opt.label;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPrimaryChoice(opt.label)}
                        className="p-4 rounded-xl border text-left transition-colors cursor-pointer"
                        style={
                          active
                            ? { backgroundColor: accent, borderColor: accent, color: accentText }
                            : { backgroundColor: theme.surfaceBg, borderColor: theme.border, color: theme.textPrimary }
                        }
                      >
                        <div className="text-sm font-semibold">{opt.label}</div>
                        {opt.meta && (
                          <div
                            className="text-xs mt-0.5"
                            style={{ opacity: active ? 0.85 : 0.65 }}
                          >
                            {opt.meta}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Etapa 2 */}
              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-[0.14em]">
                  2. {blueprint.builder_config.secondary_step_label}
                </div>
                <div className="flex flex-wrap gap-2">
                  {blueprint.builder_config.secondary_options.map((opt) => {
                    const active = secondaryChoices.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => toggleSecondaryOption(opt)}
                        className="px-3.5 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        style={
                          active
                            ? { backgroundColor: accent, borderColor: accent, color: accentText }
                            : { backgroundColor: theme.surfaceBg, borderColor: theme.border, color: theme.textPrimary }
                        }
                      >
                        {active && <Check className="w-3.5 h-3.5" />}
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Etapa 3 */}
              {blueprint.builder_config.slots_or_modes &&
                blueprint.builder_config.slots_or_modes.length > 0 && (
                  <div className="space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-[0.14em]">
                      3. Horário ou modalidade de atendimento
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {blueprint.builder_config.slots_or_modes.map((slot) => {
                        const active = slotOrMode === slot;
                        return (
                          <button
                            key={slot}
                            type="button"
                            onClick={() => setSlotOrMode(slot)}
                            className="px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors"
                            style={
                              active
                                ? { backgroundColor: accent, borderColor: accent, color: accentText }
                                : { backgroundColor: theme.surfaceBg, borderColor: theme.border, color: theme.textPrimary }
                            }
                          >
                            {slot}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* Etapa 4 */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-[0.14em]">
                  4. {blueprint.builder_config.extra_field_label || 'Observações adicionais'}
                </label>
                <textarea
                  rows={3}
                  value={extraNote}
                  onChange={(e) => setExtraNote(e.target.value)}
                  placeholder={blueprint.builder_config.extra_field_placeholder || 'Informe seus detalhes...'}
                  className="w-full rounded-xl border p-3.5 text-sm focus:outline-none"
                  style={{
                    backgroundColor: theme.surfaceBg,
                    borderColor: theme.border,
                    color: theme.textPrimary,
                  }}
                />
              </div>
            </div>

            {/* Resumo formatado pronto para enviar no WhatsApp */}
            <aside
              className="lg:col-span-5 rounded-xl border p-6 space-y-5 lg:sticky lg:top-24"
              style={{
                backgroundColor: theme.surfaceBg,
                borderColor: theme.border,
              }}
            >
              <div className="space-y-1">
                <div
                  className="text-[11px] uppercase tracking-[0.18em] font-medium"
                  style={{ color: accent }}
                >
                  Resumo pronto
                </div>
                <h2 className={`${theme.fontDisplayClass} text-2xl font-semibold`}>
                  Envio estruturado para {storeName}
                </h2>
              </div>

              <div
                className="rounded-lg p-4 text-xs leading-relaxed whitespace-pre-line font-mono border"
                style={{
                  backgroundColor: theme.elevatedBg,
                  borderColor: theme.border,
                  color: theme.textSecondary,
                }}
              >
                {builderPayloadLines}
              </div>

              <a
                href={builderWhatsappHref}
                target="_blank"
                rel="noreferrer"
                className="w-full h-11 rounded-lg text-xs uppercase tracking-[0.12em] font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-90"
                style={{ backgroundColor: accent, color: accentText }}
              >
                <MessageSquare className="w-4 h-4" />
                {blueprint.builder_config.cta_submit_label}
              </a>

              <div className="text-[11px]" style={{ color: theme.textSecondary }}>
                Você pode também marcar itens específicos na aba{' '}
                <button
                  type="button"
                  onClick={() => navigatePage('catalogo')}
                  className="underline font-medium cursor-pointer"
                  style={{ color: theme.textPrimary }}
                >
                  {blueprint.catalog_nav_label}
                </button>{' '}
                para incluí-los automaticamente neste resumo.
              </div>
            </aside>
          </div>
        </main>
      )}

      {/* =================================================================== */}
      {/* PÁGINA 4: SOBRE, LOCALIZAÇÃO, CANAIS & PERGUNTAS FREQUENTES (FAQ)   */}
      {/* =================================================================== */}
      {activePage === 'sobre' && (
        <main className="pb-28">
          <section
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
                <h1 className={`${theme.fontDisplayClass} text-3xl sm:text-4xl font-semibold leading-snug`}>
                  Atendimento direto, localização clara e experiência otimizada para celular.
                </h1>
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

          {/* Perguntas Frequentes do Nicho (Accordion) */}
          <section className="max-w-4xl mx-auto px-6 py-16 space-y-6">
            <div className="space-y-1.5">
              <div
                className="text-[11px] uppercase tracking-[0.22em] font-medium"
                style={{ color: accent }}
              >
                Dúvidas comuns
              </div>
              <h2 className={`${theme.fontDisplayClass} text-3xl font-semibold`}>
                Perguntas frequentes sobre {storeName}
              </h2>
            </div>

            <div className="space-y-3">
              {blueprint.faqs.map((faq, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div
                    key={faq.q}
                    className="rounded-xl border overflow-hidden"
                    style={{ backgroundColor: theme.surfaceBg, borderColor: theme.border }}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left text-sm font-semibold cursor-pointer"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                        style={{ color: accent }}
                      />
                    </button>
                    {isOpen && (
                      <div
                        className="px-5 pb-4 text-xs leading-relaxed border-t pt-3"
                        style={{ borderColor: theme.border, color: theme.textSecondary }}
                      >
                        {faq.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PÁGINA 5: APROVAÇÃO / SOLICITAÇÃO DE AJUSTES PELO CLIENTE            */}
      {/* =================================================================== */}
      {activePage === 'aprovacao' && (
        <main className="max-w-4xl mx-auto px-6 py-14 pb-28 space-y-8">
          <div
            className="p-6 sm:p-10 rounded-xl border space-y-6"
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
              <h1 className={`${theme.fontDisplayClass} text-2xl sm:text-3xl font-semibold`}>
                Aprovar projeto ou solicitar ajustes
              </h1>
              <p className="text-sm" style={{ color: theme.textSecondary }}>
                Esta é uma prévia multipágina exclusiva para {storeName} ({demo.niche}). Ao aprovar, publicamos com os valores, fotos e domínio definitivos da empresa.
              </p>
            </div>

            <div
              className="rounded-lg p-4 border space-y-2 text-xs"
              style={{ backgroundColor: theme.elevatedBg, borderColor: theme.border }}
            >
              <div className="font-semibold">O que está incluído neste modelo ({demo.template_name}):</div>
              <div className="grid sm:grid-cols-2 gap-1.5" style={{ color: theme.textSecondary }}>
                <span>• Página Início + Diferenciais do nicho</span>
                <span>• Página {blueprint.catalog_nav_label} filtrável ({demo.content.items.length} itens)</span>
                <span>• Página interativa: {blueprint.interactive_nav_label}</span>
                <span>• Página Sobre, Mapa & Perguntas Frequentes</span>
              </div>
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
                Aprovar projeto visual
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
        </main>
      )}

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
              {selectedItemsList.length} item(ns) na lista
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
