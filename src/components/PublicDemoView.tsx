import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, MapPin, MessageSquare, AlertTriangle } from 'lucide-react';
import { formatDateBR, safeWhatsAppHref } from '../lib/formatters';
import type { Demonstration } from '../types/domain';

interface PublicDemoViewProps {
  slug: string;
  onExit: () => void;
}

export const PublicDemoView: React.FC<PublicDemoViewProps> = ({ slug, onExit }) => {
  const [demo, setDemo] = useState<Demonstration | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // Impede indexação da página demonstrativa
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
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro ao carregar prévia.'))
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

  if (loading) {
    return (
      <div className="min-h-screen bg-[#08090C] text-slate-300 flex items-center justify-center p-6 text-sm">
        Carregando demonstração...
      </div>
    );
  }

  if (error || !demo) {
    return (
      <div className="min-h-screen bg-[#08090C] text-[#E6E9F0] flex flex-col items-center justify-center p-6 gap-4 text-center">
        <h1 className="font-display text-2xl font-semibold">Prévia não encontrada</h1>
        <p className="text-sm text-slate-400 max-w-md">{error || 'Este link demonstrativo pode ter expirado.'}</p>
        <button
          onClick={onExit}
          className="px-4 py-2 rounded-lg bg-[#4F6BFF] text-white text-sm font-medium cursor-pointer"
        >
          Voltar ao painel
        </button>
      </div>
    );
  }

  const isFashionTemplate =
    demo.template_id === 'tpl-roupas-acessorios' ||
    demo.template_name.toLowerCase().includes('maison') ||
    demo.niche.toLowerCase().includes('roupa') ||
    demo.niche.toLowerCase().includes('moda') ||
    demo.niche.toLowerCase().includes('acessór') ||
    demo.niche.toLowerCase().includes('acessor');

  const accent = demo.accent_color || (isFashionTemplate ? '#C6A47E' : '#4F6BFF');

  if (isFashionTemplate) {
    const whatsappHref = safeWhatsAppHref(demo.content.whatsapp);
    const storeLabel = demo.lead_name || demo.content.headline;
    return (
      <div className="min-h-screen bg-[#F6F2EB] text-[#1C1917] selection:bg-[#C6A47E]/30">
        {/* Aviso obrigatório: demonstração não oficial e não indexada */}
        <div className="bg-[#1C1917] text-[#E7DFD3] px-4 py-2 text-[11px] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#C6A47E]" />
            <span>
              Demonstração não oficial (não indexada) · Validade até {formatDateBR(demo.expires_at)} · Confirme peças, fotos, horários e valores antes da publicação final.
            </span>
          </div>
          <button
            onClick={onExit}
            className="inline-flex items-center gap-1.5 text-[#E7DFD3] hover:text-white font-medium cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Voltar à plataforma
          </button>
        </div>

        {/* Barra editorial minimalista */}
        <header className="sticky top-0 z-20 bg-[#F6F2EB]/90 backdrop-blur-md border-b border-[#1C1917]/10">
          <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <span className="font-serif text-lg sm:text-xl tracking-wide text-[#1C1917] truncate">
                {storeLabel}
              </span>
              <span className="hidden md:inline text-[10px] uppercase tracking-[0.22em] text-[#7A6F63]">
                {demo.niche}
              </span>
            </div>
            <nav className="hidden sm:flex items-center gap-7 text-[11px] uppercase tracking-[0.2em] text-[#5C5349]">
              <a href="#colecao" className="hover:text-[#1C1917] transition-colors">Coleção</a>
              <a href="#sobre" className="hover:text-[#1C1917] transition-colors">A Loja</a>
              <a href="#aprovacao" className="hover:text-[#1C1917] transition-colors">Prévia</a>
            </nav>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2 text-[11px] uppercase tracking-[0.18em] font-medium bg-[#1C1917] text-[#F6F2EB] hover:bg-[#332E2A] transition-colors whitespace-nowrap"
            >
              WhatsApp
            </a>
          </div>
        </header>

        {/* Hero editorial split de alta costura */}
        <section className="max-w-6xl mx-auto px-6 pt-10 pb-16 lg:py-16">
          <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-5 space-y-7">
              <div className="flex items-center gap-3 text-[11px] uppercase tracking-[0.24em] text-[#8C7050]">
                <span className="w-8 h-px" style={{ backgroundColor: accent }} />
                <span>Modelo {demo.template_name}</span>
              </div>
              <h1 className="font-serif text-4xl sm:text-5xl lg:text-[3.4rem] leading-[1.08] tracking-[-0.02em] text-[#1C1917]">
                {demo.content.headline}
              </h1>
              <p className="text-[15px] leading-relaxed text-[#5C5349] max-w-md">
                {demo.content.subheadline}
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-1">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2.5 px-6 py-3.5 text-xs uppercase tracking-[0.18em] font-medium text-[#1C1917] transition-opacity hover:opacity-90"
                  style={{ backgroundColor: accent }}
                >
                  <MessageSquare className="w-4 h-4" />
                  Ver coleção no WhatsApp
                </a>
                <a
                  href="#colecao"
                  className="px-4 py-3 text-xs uppercase tracking-[0.18em] text-[#1C1917] border-b border-[#1C1917]/30 hover:border-[#1C1917] transition-colors"
                >
                  Explorar vitrine
                </a>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="relative overflow-hidden bg-[#EAE3D7] border border-[#1C1917]/10 aspect-[16/10]">
                {demo.cover_image_url ? (
                  <img
                    src={demo.cover_image_url}
                    alt={demo.content.headline}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover object-center"
                  />
                ) : (
                  <div
                    className="w-full h-full"
                    style={{ background: `radial-gradient(circle at 30% 30%, ${accent}44, #E8E0D4 70%)` }}
                  />
                )}
              </div>
              <div className="mt-3 flex items-center justify-between text-[11px] uppercase tracking-[0.18em] text-[#7A6F63]">
                <span>Imagem ilustrativa · Vitrine editorial</span>
                <span>{demo.content.address}</span>
              </div>
            </div>
          </div>
        </section>

        {/* Faixa de atributos com linhas finas */}
        <section className="border-y border-[#1C1917]/10 bg-[#EFEAE1]/60">
          <div className="max-w-6xl mx-auto px-6 py-6 grid sm:grid-cols-3 gap-6 text-center sm:text-left">
            {[
              { title: 'Curadoria da Estação', desc: 'Peças versáteis selecionadas para diferentes ocasiões.' },
              { title: 'Atendimento Consultivo', desc: 'Consulta rápida de tamanhos, cores e combinações no WhatsApp.' },
              { title: 'Retirada & Entrega Local', desc: 'Agilidade para receber no endereço ou retirar na loja.' },
            ].map((item) => (
              <div key={item.title} className="space-y-1">
                <div className="text-[11px] uppercase tracking-[0.2em] font-medium text-[#1C1917]">
                  {item.title}
                </div>
                <p className="text-xs text-[#6B6258] leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Vitrine & Lookbook */}
        <section id="colecao" className="max-w-6xl mx-auto px-6 py-20 space-y-12">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1C1917]/10 pb-6">
            <div className="space-y-2">
              <div className="text-[11px] uppercase tracking-[0.24em] text-[#8C7050]">
                Vitrine & Lookbook
              </div>
              <h2 className="font-serif text-3xl sm:text-4xl text-[#1C1917]">
                Coleção em destaque
              </h2>
            </div>
            <p className="text-xs text-[#6B6258] max-w-xs">
              Categorias e descrições ilustrativas para validação do formato visual com o lojista.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-10">
            {demo.content.items.map((item, idx) => (
              <article
                key={idx}
                className="group border-t border-[#1C1917]/15 pt-5 flex flex-col justify-between space-y-5"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.2em] text-[#8C7050]">
                    <span className="font-mono">{String(idx + 1).padStart(2, '0')}</span>
                    <span>{item.priceLabel}</span>
                  </div>
                  <h3 className="font-serif text-2xl text-[#1C1917] group-hover:text-[#7A5E3E] transition-colors">
                    {item.name}
                  </h3>
                  <p className="text-sm text-[#5C5349] leading-relaxed">
                    {item.description}
                  </p>
                </div>
                <div>
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em] text-[#1C1917] border-b border-[#1C1917]/25 hover:border-[#C6A47E] pb-0.5 transition-colors"
                  >
                    Consultar no WhatsApp
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Sobre a loja e visita */}
        <section id="sobre" className="bg-[#1C1917] text-[#F2EDE4]">
          <div className="max-w-6xl mx-auto px-6 py-20 grid md:grid-cols-12 gap-12 items-start">
            <div className="md:col-span-7 space-y-5">
              <div className="text-[11px] uppercase tracking-[0.24em] text-[#C6A47E]">
                Sobre a loja
              </div>
              <h2 className="font-serif text-3xl sm:text-4xl text-[#F6F2EB] leading-snug">
                Uma vitrine digital à altura da identidade da sua marca.
              </h2>
              <p className="text-sm text-[#CFC6B8] leading-relaxed max-w-xl">
                {demo.content.about}
              </p>
            </div>
            <div className="md:col-span-5 space-y-5 border-t md:border-t-0 md:border-l border-white/10 pt-8 md:pt-0 md:pl-10 text-sm text-[#E5DDD0]">
              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 mt-0.5 text-[#C6A47E] shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-[0.2em] text-[#A89E90] mb-1">Endereço</div>
                  <span>{demo.content.address}</span>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Clock className="w-4 h-4 mt-0.5 text-[#C6A47E] shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-[0.2em] text-[#A89E90] mb-1">Horário de atendimento</div>
                  <span>{demo.content.hours}</span>
                </div>
              </div>
              <div className="pt-3">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 px-5 py-3 text-xs uppercase tracking-[0.18em] font-medium text-[#1C1917] transition-opacity hover:opacity-90"
                  style={{ backgroundColor: accent }}
                >
                  <MessageSquare className="w-4 h-4" />
                  Falar com a loja
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Aprovação / Solicitação de ajustes */}
        <section id="aprovacao" className="max-w-4xl mx-auto px-6 py-16">
          <div className="p-6 sm:p-10 bg-white/75 border border-[#1C1917]/12 space-y-5">
            <div className="space-y-2">
              <div className="text-[11px] uppercase tracking-[0.24em] text-[#8C7050]">
                Validação da prévia
              </div>
              <h2 className="font-serif text-2xl sm:text-3xl text-[#1C1917]">
                Aprovar ou solicitar ajustes
              </h2>
              <p className="text-sm text-[#5C5349]">
                Esta é uma prévia privada. Caso seja o responsável pela loja, envie correções de textos, fotos, paleta de cores ou aprove o modelo visual.
              </p>
            </div>
            <textarea
              rows={3}
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value)}
              placeholder="Descreva alterações de nome, coleção, horários, fotos ou cores desejadas..."
              className="w-full bg-[#F6F2EB] border border-[#1C1917]/15 p-3.5 text-sm text-[#1C1917] placeholder:text-[#8C8275] focus:outline-none focus:border-[#C6A47E]"
            />
            {sentMessage && (
              <div className="text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{sentMessage}</span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => sendFeedback('aprovar')}
                className="px-5 py-2.5 bg-[#1C1917] hover:bg-[#332E2A] text-[#F6F2EB] text-xs uppercase tracking-[0.16em] font-medium cursor-pointer disabled:opacity-60"
              >
                Aprovar versão visual
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => sendFeedback('ajustes')}
                className="px-5 py-2.5 bg-transparent hover:bg-[#1C1917]/5 text-[#1C1917] text-xs uppercase tracking-[0.16em] font-medium border border-[#1C1917]/20 cursor-pointer disabled:opacity-60"
              >
                Solicitar correções
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#E6E9F0]">
      {/* Aviso obrigatório: demonstração não oficial e não indexada */}
      <div className="bg-amber-500/10 border-b border-amber-500/25 px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Demonstração não oficial (não indexada) · Validade até {formatDateBR(demo.expires_at)} · Confirme horários, fotos e preços antes da publicação final.
          </span>
        </div>
        <button
          onClick={onExit}
          className="inline-flex items-center gap-1.5 text-amber-100 hover:text-white font-medium cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Voltar à plataforma
        </button>
      </div>

      {/* Hero do site demonstrativo */}
      <section className="relative overflow-hidden border-b border-white/[0.07]">
        {demo.cover_image_url ? (
          <img
            src={demo.cover_image_url}
            alt={demo.content.headline}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-45"
          />
        ) : (
          <div
            className="absolute inset-0 opacity-25"
            style={{
              background: `radial-gradient(circle at 20% 20%, ${demo.accent_color}, transparent 60%)`,
            }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D12] via-[#0B0D12]/70 to-[#0B0D12]/40" />

        <div className="relative max-w-5xl mx-auto px-6 py-24 space-y-6">
          <div className="text-xs text-slate-300">
            <span>{demo.niche}</span>
            <span className="mx-2">·</span>
            <span>Modelo {demo.template_name}</span>
          </div>
          <h1 className="font-display text-4xl sm:text-5xl font-semibold text-white tracking-tight max-w-3xl">
            {demo.content.headline}
          </h1>
          <p className="text-base text-slate-300 max-w-2xl leading-relaxed">
            {demo.content.subheadline}
          </p>
          <div className="pt-2">
            <a
              href={safeWhatsAppHref(demo.content.whatsapp)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white transition-opacity hover:opacity-90"
              style={{ backgroundColor: demo.accent_color }}
            >
              <MessageSquare className="w-4 h-4" />
              {demo.content.cta_label}
            </a>
          </div>
        </div>
      </section>

      {/* Conteúdo */}
      <main className="max-w-5xl mx-auto px-6 py-16 space-y-16">
        <div className="grid md:grid-cols-2 gap-10">
          <div className="space-y-3">
            <h2 className="font-display text-xl font-semibold text-white">Sobre esta prévia</h2>
            <p className="text-sm text-slate-400 leading-relaxed">{demo.content.about}</p>
          </div>
          <div className="space-y-3 text-sm text-slate-300">
            <div className="flex items-start gap-2.5">
              <MapPin className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" />
              <span>{demo.content.address}</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Clock className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" />
              <span>{demo.content.hours}</span>
            </div>
          </div>
        </div>

        <section className="space-y-6">
          <h2 className="font-display text-2xl font-semibold text-white">
            {demo.segment === 'food' ? 'Destaques do cardápio (ilustrativo)' : 'Serviços em destaque (ilustrativo)'}
          </h2>
          <div className="grid md:grid-cols-3 gap-6">
            {demo.content.items.map((item, idx) => (
              <div key={idx} className="p-5 rounded-xl bg-[#131720] border border-white/[0.07] space-y-2">
                <div className="font-medium text-white">{item.name}</div>
                <p className="text-xs text-slate-400 leading-relaxed">{item.description}</p>
                <div className="pt-2 text-xs font-mono text-slate-300">{item.priceLabel}</div>
              </div>
            ))}
          </div>
        </section>

        {/* Aprovação / Solicitação de ajustes */}
        <section className="p-6 sm:p-8 rounded-xl bg-[#11151E] border border-white/[0.08] space-y-4">
          <h2 className="font-display text-xl font-semibold text-white">Aprovar ou solicitar ajustes</h2>
          <p className="text-sm text-slate-400">
            Esta é uma prévia privada. Caso seja o responsável pela empresa, envie suas correções ou aprove o modelo visual.
          </p>
          <textarea
            rows={3}
            value={feedbackText}
            onChange={(e) => setFeedbackText(e.target.value)}
            placeholder="Descreva alterações de texto, horários, endereço ou fotos desejadas..."
            className="w-full rounded-lg bg-[#08090C] border border-white/[0.10] p-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#4F6BFF]"
          />
          {sentMessage && (
            <div className="text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>{sentMessage}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => sendFeedback('aprovar')}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium cursor-pointer disabled:opacity-60"
            >
              Aprovar versão visual
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => sendFeedback('ajustes')}
              className="px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.10] text-slate-200 text-sm font-medium border border-white/[0.10] cursor-pointer disabled:opacity-60"
            >
              Solicitar correções
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};
