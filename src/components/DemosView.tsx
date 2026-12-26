import React, { useEffect, useState } from 'react';
import { ExternalLink, Globe, Instagram, MonitorPlay, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { DEMO_STYLE_PRESET_LABELS, formatDateBR } from '../lib/formatters';
import type { DemoStylePreset, Demonstration, Lead, SiteTemplate } from '../types/domain';

interface DemosViewProps {
  onOpenPublicDemo: (slug: string, publicUrl?: string) => void;
  onDataChanged: () => void;
}

export const DemosView: React.FC<DemosViewProps> = ({ onOpenPublicDemo, onDataChanged }) => {
  const [demos, setDemos] = useState<Demonstration[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [templates, setTemplates] = useState<SiteTemplate[]>([]);
  const [mode, setMode] = useState<'ai_catalog' | 'standard'>('ai_catalog');
  const [leadId, setLeadId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [stylePreset, setStylePreset] = useState<'auto' | DemoStylePreset>('auto');
  const [refreshBrand, setRefreshBrand] = useState(false);
  const [validDays, setValidDays] = useState(14);
  const [customHeadline, setCustomHeadline] = useState('');
  const [brokenCoverIds, setBrokenCoverIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadAll = () => {
    Promise.all([
      apiRequest<{ demos: Demonstration[] }>('/api/demos'),
      apiRequest<{ leads: Lead[] }>('/api/leads'),
      apiRequest<{ templates: SiteTemplate[] }>('/api/templates'),
    ])
      .then(([d, l, t]) => {
        setDemos(d.demos);
        setLeads(l.leads);
        setTemplates(t.templates);
        if (!leadId && l.leads.length > 0) {
          setLeadId(l.leads[0].id);
          const matchTpl =
            t.templates.find((tpl) => tpl.niche === l.leads[0].niche && tpl.is_default) ||
            t.templates[0];
          if (matchTpl) setTemplateId(matchTpl.id);
        }
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Erro ao carregar demonstrações.'),
      );
  };

  useEffect(() => {
    loadAll();
  }, []);

  const selectedLead = leads.find((l) => l.id === leadId) || null;

  const handleLeadSelect = (nextLeadId: string) => {
    setLeadId(nextLeadId);
    const chosen = leads.find((l) => l.id === nextLeadId);
    if (chosen) {
      const compat =
        templates.find((t) => t.niche === chosen.niche && t.is_default) ||
        templates.find((t) => t.niche === chosen.niche);
      if (compat) setTemplateId(compat.id);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setLoading(true);
    try {
      if (mode === 'ai_catalog') {
        const res = await apiRequest<{
          demo: Demonstration;
          ai_provider_used?: string;
        }>('/api/demos/generate-ai-catalog', {
          method: 'POST',
          body: JSON.stringify({
            lead_id: leadId,
            ...(stylePreset !== 'auto' ? { style_preset: stylePreset } : {}),
            refresh_brand: refreshBrand,
            valid_days: Number(validDays) || 14,
          }),
        });
        setFeedback(
          `Catálogo Digital IA gerado em ${res.demo.public_url} (${res.demo.content.items.length} itens no catálogo · motor ${res.ai_provider_used || 'IA'}).`,
        );
      } else {
        const res = await apiRequest<{ demo: Demonstration }>('/api/demos/generate', {
          method: 'POST',
          body: JSON.stringify({
            lead_id: leadId,
            template_id: templateId,
            valid_days: Number(validDays) || 14,
            ...(customHeadline ? { custom_headline: customHeadline } : {}),
          }),
        });
        setCustomHeadline('');
        setFeedback(
          `Demonstração criada em ${res.demo.public_url} (não indexada e sinalizada como não oficial).`,
        );
      }
      loadAll();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar demonstração.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
          Gerador de demonstrações e Catálogos IA
        </h1>
        <p className="text-sm text-slate-400">
          Construa catálogos digitais exclusivos a partir do site e Instagram público da empresa ou gere prévias isoladas e não indexadas.
        </p>
      </div>

      {/* Formulário gerador */}
      <form
        onSubmit={handleGenerate}
        className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-lg bg-[#08090C] border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setMode('ai_catalog')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                mode === 'ai_catalog' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Catálogo Digital IA (Site + Instagram)
            </button>
            <button
              type="button"
              onClick={() => setMode('standard')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                mode === 'standard' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Template padrão
            </button>
          </div>
          <span className="text-xs text-slate-500">
            Páginas privadas com noindex ativo e aviso de prévia não oficial.
          </span>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5 lg:col-span-2">
            <label className="text-xs text-slate-300">Lead do CRM</label>
            <select
              value={leadId}
              onChange={(e) => handleLeadSelect(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
            >
              {leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.company_name} ({l.niche} · {l.city}/{l.state})
                </option>
              ))}
            </select>
          </div>

          {mode === 'ai_catalog' ? (
            <div className="space-y-1.5">
              <label className="text-xs text-slate-300">Direção visual do catálogo</label>
              <select
                value={stylePreset}
                onChange={(e) => setStylePreset(e.target.value as 'auto' | DemoStylePreset)}
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
              >
                <option value="auto">Automático pela IA (recomendado)</option>
                {(Object.keys(DEMO_STYLE_PRESET_LABELS) as DemoStylePreset[]).map((key) => (
                  <option key={key} value={key}>
                    {DEMO_STYLE_PRESET_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-xs text-slate-300">Template compatível</label>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} — {t.niche}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs text-slate-300">Validade (dias)</label>
            <input
              type="number"
              min={1}
              max={90}
              value={validDays}
              onChange={(e) => setValidDays(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm font-mono tabular-nums text-white"
            />
          </div>

          {mode === 'standard' && (
            <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
              <label className="text-xs text-slate-300">Título opcional</label>
              <input
                type="text"
                placeholder="Usa nome confirmado"
                value={customHeadline}
                onChange={(e) => setCustomHeadline(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
              />
            </div>
          )}
        </div>

        {/* Resumo dos dados públicos já extraídos para o lead selecionado */}
        {mode === 'ai_catalog' && selectedLead && (
          <div className="p-3.5 rounded-lg bg-[#08090C] border border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-slate-400" />
                {selectedLead.brand_profile?.website_url || selectedLead.current_website
                  ? 'Site detectado'
                  : 'Sem site cadastrado'}
              </span>
              <span className="text-slate-600">·</span>
              <span className="inline-flex items-center gap-1.5">
                <Instagram className="w-3.5 h-3.5 text-slate-400" />
                {selectedLead.brand_profile?.instagram_handle
                  ? `@${selectedLead.brand_profile.instagram_handle}`
                  : selectedLead.instagram || 'Instagram a pesquisar'}
              </span>
              {selectedLead.brand_profile ? (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="text-emerald-300 tabular-nums">
                    {selectedLead.brand_profile.product_photos.length} foto(s) capturada(s)
                  </span>
                  {selectedLead.brand_profile.palette_colors.length > 0 && (
                    <span className="inline-flex items-center gap-1">
                      {selectedLead.brand_profile.palette_colors.slice(0, 4).map((hex) => (
                        <span
                          key={hex}
                          className="w-3 h-3 rounded-sm border border-white/20 inline-block"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="text-[#B4C3FF]">
                    Pesquisa anônima de site e Instagram será feita automaticamente ao gerar.
                  </span>
                </>
              )}
            </div>

            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={refreshBrand}
                onChange={(e) => setRefreshBrand(e.target.checked)}
              />
              Reanalisar site / Instagram agora
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-4 pt-1">
          <button
            type="submit"
            disabled={loading || !leadId || (mode === 'standard' && !templateId)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {mode === 'ai_catalog' ? <Sparkles className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {loading
              ? mode === 'ai_catalog'
                ? 'Pesquisando e criando catálogo...'
                : 'Gerando...'
              : mode === 'ai_catalog'
                ? 'Gerar Catálogo Digital com IA'
                : 'Gerar demonstração padrão'}
          </button>
        </div>

        {error && (
          <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
            {error}
          </div>
        )}
        {feedback && (
          <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">
            {feedback}
          </div>
        )}
      </form>

      {/* Lista de demonstrações */}
      <div className="grid md:grid-cols-2 gap-5">
        {demos.map((demo) => {
          const hasCover = Boolean(demo.cover_image_url) && !brokenCoverIds[demo.id];
          const styleLabel = demo.style_preset
            ? DEMO_STYLE_PRESET_LABELS[demo.style_preset]
            : demo.template_name;
          return (
            <div
              key={demo.id}
              className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden flex flex-col"
            >
              <div className="relative h-40 bg-[#131720]">
                {hasCover ? (
                  <img
                    src={demo.cover_image_url || undefined}
                    alt={demo.title}
                    referrerPolicy="no-referrer"
                    onError={() => setBrokenCoverIds((prev) => ({ ...prev, [demo.id]: true }))}
                    className="w-full h-full object-cover opacity-85"
                  />
                ) : (
                  <div
                    className="w-full h-full flex items-center justify-center"
                    style={{
                      background: `radial-gradient(circle at 20% 20%, ${demo.accent_color}33, #0F131C 72%)`,
                    }}
                  >
                    <MonitorPlay className="w-7 h-7 text-slate-500" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0E1117] via-transparent to-transparent" />
              </div>

              <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="truncate">
                      {demo.niche} · {styleLabel}
                    </span>
                    <span
                      className={
                        demo.status === 'aprovada'
                          ? 'text-emerald-400 shrink-0'
                          : demo.status === 'ajustes_solicitados'
                            ? 'text-amber-300 shrink-0'
                            : 'text-[#8EA2FF] shrink-0'
                      }
                    >
                      {demo.status.replace('_', ' ')}
                    </span>
                  </div>
                  <h2 className="font-display text-base font-semibold text-white">{demo.lead_name}</h2>
                  <div className="text-xs text-slate-400 tabular-nums">
                    {demo.content.items.length} item(ns) no catálogo
                    {demo.content.instagram_handle ? ` · @${demo.content.instagram_handle}` : ''}
                  </div>
                  <div className="text-xs font-mono text-slate-500 truncate">{demo.public_url}</div>
                  <div className="text-[11px] text-slate-500">
                    Validade: <span className="font-mono tabular-nums">{formatDateBR(demo.expires_at)}</span>
                  </div>
                  {demo.client_feedback && (
                    <p className="text-xs text-slate-300 pt-1">Feedback: {demo.client_feedback}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => onOpenPublicDemo(demo.slug, demo.public_url)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-medium cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Abrir prévia
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/demos/${demo.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ status: 'aprovada' }),
                      });
                      loadAll();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs text-slate-200 cursor-pointer"
                  >
                    Marcar aprovada
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/demos/${demo.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ status: 'publicada' }),
                      });
                      loadAll();
                    }}
                    title="Regenerar publicação"
                    className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-slate-300 cursor-pointer ml-auto"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
