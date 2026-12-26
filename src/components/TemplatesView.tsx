import React, { useEffect, useState } from 'react';
import { Copy, Eye, Plus, Star, Trash2, X } from 'lucide-react';
import { getRichPresetForNiche } from '../data/nicheBlueprints';
import { apiRequest } from '../lib/api';
import { ALL_NICHES, DEMO_STYLE_PRESET_LABELS, FOOD_NICHES } from '../lib/formatters';
import type { DemoStylePreset, NicheInteractiveKind, SiteTemplate } from '../types/domain';

const INTERACTIVE_KIND_SHORT: Record<NicheInteractiveKind, string> = {
  food_builder: 'Montador de Pedido',
  reservation: 'Reserva de Mesa',
  scheduler: 'Agendamento',
  quote_estimator: 'Pré-orçamento',
  membership_plans: 'Comparador de Planos',
  fashion_fitting: 'Provador & Medidas',
};

type PreviewTab = 'estrutura' | 'catalogo' | 'funcao' | 'faq';

export const TemplatesView: React.FC = () => {
  const [templates, setTemplates] = useState<SiteTemplate[]>([]);
  const [segmentFilter, setSegmentFilter] = useState<'all' | 'food' | 'servicos'>('all');
  const [preview, setPreview] = useState<SiteTemplate | null>(null);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('estrutura');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    niche: 'Pizzaria',
    style_preset: 'gastronomy_dark' as DemoStylePreset,
    accent_color: '#4F6BFF',
    headline: '',
    subheadline: '',
    is_default: false,
  });

  const loadTemplates = () => {
    apiRequest<{ templates: SiteTemplate[] }>('/api/templates')
      .then((res) => setTemplates(res.templates))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro ao carregar biblioteca.'));
  };

  useEffect(() => {
    loadTemplates();
  }, []);

  const visible = templates.filter((t) =>
    segmentFilter === 'all' ? true : t.segment === segmentFilter,
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const segment = (FOOD_NICHES as readonly string[]).includes(form.niche) ? 'food' : 'servicos';
    try {
      await apiRequest('/api/templates', {
        method: 'POST',
        body: JSON.stringify({ ...form, segment }),
      });
      setCreateOpen(false);
      setForm({
        name: '',
        niche: 'Pizzaria',
        style_preset: 'gastronomy_dark',
        accent_color: '#4F6BFF',
        headline: '',
        subheadline: '',
        is_default: false,
      });
      loadTemplates();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar template.');
    }
  };

  const openPreview = (tpl: SiteTemplate) => {
    setPreview(tpl);
    setPreviewTab('estrutura');
  };

  const resolvedPreviewPreset = preview
    ? getRichPresetForNiche(preview.niche, preview.segment)
    : null;
  const previewBlueprint = preview?.niche_blueprint || resolvedPreviewPreset?.blueprint;
  const previewOfferings =
    preview && preview.offerings && preview.offerings.length > 0
      ? preview.offerings
      : resolvedPreviewPreset?.offerings || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            Biblioteca de sites multipágina
          </h1>
          <p className="text-sm text-slate-400">
            Modelos completos para os 17 nichos com navegação em páginas, catálogo categorizado, função interativa por segmento e FAQ.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Novo template
        </button>
      </div>

      <div className="inline-flex p-1 rounded-lg bg-[#0E1117] border border-white/[0.07]">
        {[
          { id: 'all', label: `Todos (${templates.length})` },
          { id: 'food', label: 'Food' },
          { id: 'servicos', label: 'Serviços & Moda' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSegmentFilter(tab.id as 'all' | 'food' | 'servicos')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              segmentFilter === tab.id ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
          {error}
        </div>
      )}

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {visible.map((tpl) => {
          const fallbackRich = getRichPresetForNiche(tpl.niche, tpl.segment);
          const bp = tpl.niche_blueprint || fallbackRich.blueprint;
          const styleKey = tpl.style_preset || fallbackRich.style_preset;
          const hasValidCover = Boolean(tpl.cover_image_url) && !failedImages[tpl.id];

          return (
            <div
              key={tpl.id}
              className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden flex flex-col"
            >
              <div className="relative h-44 bg-[#131720] overflow-hidden">
                {hasValidCover ? (
                  <img
                    src={tpl.cover_image_url || undefined}
                    alt={`Prévia do modelo ${tpl.name}`}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedImages((prev) => ({ ...prev, [tpl.id]: true }))}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div
                    className="w-full h-full p-5 flex flex-col justify-between"
                    style={{
                      background: `radial-gradient(circle at 85% 20%, ${tpl.accent_color}38, #0F131C 74%)`,
                    }}
                  >
                    <div className="text-xs font-mono text-slate-400">{tpl.niche}</div>
                    <div className="font-display text-lg font-semibold text-white leading-snug">
                      {tpl.headline}
                    </div>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0E1117] via-transparent to-transparent" />
              </div>

              <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="truncate">{tpl.niche} · {DEMO_STYLE_PRESET_LABELS[styleKey]}</span>
                    <span className="shrink-0">{tpl.is_default ? 'Padrão' : tpl.is_active ? 'Ativo' : 'Inativo'}</span>
                  </div>
                  <h2 className="font-display text-base font-semibold text-white">{tpl.name}</h2>
                  <p className="text-xs text-slate-400 line-clamp-2">{tpl.subheadline}</p>
                  <div className="pt-1 text-[11px] text-slate-400 font-mono tabular-nums">
                    {tpl.sections.length} páginas · {INTERACTIVE_KIND_SHORT[bp.interactive_kind]} · {tpl.offerings.length} itens
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => openPreview(tpl)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-xs text-slate-200 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspecionar
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/templates/${tpl.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ is_default: true }),
                      });
                      loadTemplates();
                    }}
                    title="Definir como padrão do nicho"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-xs text-slate-200 cursor-pointer"
                  >
                    <Star className="w-3.5 h-3.5" />
                    Padrão
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/templates/${tpl.id}/duplicate`, { method: 'POST' });
                      loadTemplates();
                    }}
                    title="Duplicar"
                    className="p-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-slate-300 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/templates/${tpl.id}`, { method: 'DELETE' });
                      loadTemplates();
                    }}
                    title="Excluir"
                    className="p-1.5 rounded-md bg-white/[0.05] hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer ml-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal Inspetor Multipágina do Modelo */}
      {preview && previewBlueprint && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/75" onClick={() => setPreview(null)} />
          <div className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl bg-[#0B0D12] border border-white/[0.10]">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-3.5 bg-[#0B0D12]/95 border-b border-white/[0.07]">
              <span className="text-xs font-medium text-slate-300">
                {preview.name} · {preview.niche} · {INTERACTIVE_KIND_SHORT[previewBlueprint.interactive_kind]}
              </span>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative p-8 sm:p-10 overflow-hidden border-b border-white/[0.07]">
              {preview.cover_image_url && !failedImages[preview.id] ? (
                <img
                  src={preview.cover_image_url}
                  alt={preview.name}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-35"
                />
              ) : (
                <div
                  className="absolute inset-0 opacity-35"
                  style={{
                    background: `radial-gradient(circle at 20% 20%, ${preview.accent_color}, transparent 65%)`,
                  }}
                />
              )}
              <div className="relative space-y-2.5 max-w-2xl">
                <div className="text-xs text-slate-300">
                  {preview.niche} · {preview.seo_title_pattern}
                </div>
                <h3 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                  {preview.headline}
                </h3>
                <p className="text-sm text-slate-300">{preview.subheadline}</p>
              </div>
            </div>

            {/* Navegação interna das abas do template */}
            <div className="px-6 pt-4 border-b border-white/[0.07] flex flex-wrap gap-2">
              {[
                { id: 'estrutura' as PreviewTab, label: `Estrutura (${preview.sections.length} páginas)` },
                { id: 'catalogo' as PreviewTab, label: `${previewBlueprint.catalog_nav_label} (${previewOfferings.length})` },
                { id: 'funcao' as PreviewTab, label: `Função: ${previewBlueprint.interactive_nav_label}` },
                { id: 'faq' as PreviewTab, label: `Dúvidas / FAQ (${previewBlueprint.faqs.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPreviewTab(t.id)}
                  className={`px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
                    previewTab === t.id
                      ? 'border-[#4F6BFF] text-white'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="p-6 space-y-5">
              {previewTab === 'estrutura' && (
                <div className="space-y-6">
                  <div>
                    <div className="text-xs font-semibold text-white mb-3">Páginas e módulos inclusos</div>
                    <div className="grid sm:grid-cols-2 gap-2.5 text-xs text-slate-300">
                      {preview.sections.map((s) => (
                        <div key={s} className="p-3 rounded-lg bg-[#121620] border border-white/[0.06]">
                          {s}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-white mb-3">Diferenciais exibidos na página inicial</div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      {previewBlueprint.highlights.map((h) => (
                        <div key={h.title} className="p-3 rounded-lg bg-[#0E1117] border border-white/[0.06]">
                          <div className="text-xs font-semibold text-white">{h.title}</div>
                          <div className="text-xs text-slate-400 mt-0.5">{h.detail}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {previewTab === 'catalogo' && (
                <div className="grid sm:grid-cols-2 gap-3">
                  {previewOfferings.map((item) => (
                    <div
                      key={item.name}
                      className="p-4 rounded-lg bg-[#121620] border border-white/[0.07] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span>{item.category || preview.niche}</span>
                        <span className="font-mono text-slate-200">{item.priceLabel}</span>
                      </div>
                      <div className="text-sm font-semibold text-white">{item.name}</div>
                      <p className="text-xs text-slate-400">{item.description}</p>
                    </div>
                  ))}
                </div>
              )}

              {previewTab === 'funcao' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-lg bg-[#121620] border border-white/[0.07] space-y-1">
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">
                      {INTERACTIVE_KIND_SHORT[previewBlueprint.interactive_kind]}
                    </div>
                    <div className="text-base font-semibold text-white">
                      {previewBlueprint.interactive_title}
                    </div>
                    <p className="text-xs text-slate-400">{previewBlueprint.interactive_subtitle}</p>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4 text-xs">
                    <div className="p-4 rounded-lg bg-[#0E1117] border border-white/[0.06] space-y-2">
                      <div className="font-semibold text-white">
                        1. {previewBlueprint.builder_config.primary_step_label}
                      </div>
                      <ul className="space-y-1 text-slate-400">
                        {previewBlueprint.builder_config.primary_options.map((o) => (
                          <li key={o.id}>
                            • {o.label} {o.meta ? `(${o.meta})` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-4 rounded-lg bg-[#0E1117] border border-white/[0.06] space-y-2">
                      <div className="font-semibold text-white">
                        2. {previewBlueprint.builder_config.secondary_step_label}
                      </div>
                      <ul className="space-y-1 text-slate-400">
                        {previewBlueprint.builder_config.secondary_options.map((o) => (
                          <li key={o}>• {o}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {previewTab === 'faq' && (
                <div className="space-y-2.5">
                  {previewBlueprint.faqs.map((faq) => (
                    <div
                      key={faq.q}
                      className="p-4 rounded-lg bg-[#121620] border border-white/[0.07] space-y-1"
                    >
                      <div className="text-xs font-semibold text-white">{faq.q}</div>
                      <p className="text-xs text-slate-400">{faq.a}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal criar template */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/75" onClick={() => setCreateOpen(false)} />
          <form onSubmit={handleCreate} className="relative w-full max-w-lg rounded-xl bg-[#0E1117] border border-white/[0.10] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">Novo template</h2>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-400 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <input required placeholder="Nome do template" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
            <div className="grid grid-cols-3 gap-3">
              <select
                value={form.niche}
                onChange={(e) => {
                  const niche = e.target.value;
                  const seg = (FOOD_NICHES as readonly string[]).includes(niche) ? 'food' : 'servicos';
                  const preset = getRichPresetForNiche(niche, seg);
                  setForm({ ...form, niche, style_preset: preset.style_preset });
                }}
                className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
              >
                {ALL_NICHES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <select
                value={form.style_preset}
                onChange={(e) => setForm({ ...form, style_preset: e.target.value as DemoStylePreset })}
                className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
              >
                {Object.entries(DEMO_STYLE_PRESET_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
              <input type="color" value={form.accent_color} onChange={(e) => setForm({ ...form, accent_color: e.target.value })} className="h-10 w-full px-1 rounded-lg bg-[#08090C] border border-white/[0.10] cursor-pointer" />
            </div>
            <input required placeholder="Título principal (headline)" value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
            <textarea required rows={3} placeholder="Subtítulo / proposta de valor" value={form.subheadline} onChange={(e) => setForm({ ...form, subheadline: e.target.value })} className="w-full p-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked })} />
              Definir como template padrão deste nicho (herda automaticamente páginas e função interativa do nicho)
            </label>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 text-xs text-slate-400 cursor-pointer">Cancelar</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#4F6BFF] text-white text-xs font-semibold cursor-pointer">Criar template</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
