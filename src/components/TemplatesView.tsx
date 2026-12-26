import React, { useEffect, useState } from 'react';
import { Copy, Eye, Plus, Star, Trash2, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { ALL_NICHES, FOOD_NICHES } from '../lib/formatters';
import type { SiteTemplate } from '../types/domain';

export const TemplatesView: React.FC = () => {
  const [templates, setTemplates] = useState<SiteTemplate[]>([]);
  const [segmentFilter, setSegmentFilter] = useState<'all' | 'food' | 'servicos'>('all');
  const [preview, setPreview] = useState<SiteTemplate | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    niche: 'Pizzaria',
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
      setForm({ name: '', niche: 'Pizzaria', accent_color: '#4F6BFF', headline: '', subheadline: '', is_default: false });
      loadTemplates();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar template.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            Biblioteca de sites
          </h1>
          <p className="text-sm text-slate-400">
            Modelos responsivos preparados para os 17 nichos Food, Serviços e Moda, com SEO local, galeria e botão direto de WhatsApp.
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
          { id: 'servicos', label: 'Serviços' },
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
        {visible.map((tpl) => (
          <div
            key={tpl.id}
            className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden flex flex-col"
          >
            <div className="relative h-44 bg-[#131720] overflow-hidden">
              {tpl.cover_image_url ? (
                <img
                  src={tpl.cover_image_url}
                  alt={`Prévia do modelo ${tpl.name}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div
                  className="w-full h-full p-5 flex flex-col justify-between"
                  style={{
                    background: `radial-gradient(circle at 85% 20%, ${tpl.accent_color}33, #0F131C 72%)`,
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
                  <span>{tpl.niche}</span>
                  <span>{tpl.is_default ? 'Padrão' : tpl.is_active ? 'Ativo' : 'Inativo'}</span>
                </div>
                <h2 className="font-display text-base font-semibold text-white">{tpl.name}</h2>
                <p className="text-xs text-slate-400 line-clamp-2">{tpl.subheadline}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setPreview(tpl)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-xs text-slate-200 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Prévia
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
        ))}
      </div>

      {/* Modal prévia real do modelo */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/75" onClick={() => setPreview(null)} />
          <div className="relative w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-xl bg-[#0B0D12] border border-white/[0.10]">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-3.5 bg-[#0B0D12]/95 border-b border-white/[0.07]">
              <span className="text-xs font-medium text-slate-300">
                Prévia do template · {preview.name} ({preview.niche})
              </span>
              <button type="button" onClick={() => setPreview(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative p-10 overflow-hidden border-b border-white/[0.07]">
              {preview.cover_image_url ? (
                <img src={preview.cover_image_url} alt={preview.name} referrerPolicy="no-referrer" className="absolute inset-0 w-full h-full object-cover opacity-40" />
              ) : (
                <div className="absolute inset-0 opacity-30" style={{ background: `radial-gradient(circle at 20% 20%, ${preview.accent_color}, transparent 60%)` }} />
              )}
              <div className="relative space-y-3 max-w-xl">
                <div className="text-xs text-slate-300">{preview.niche} · {preview.seo_title_pattern}</div>
                <h3 className="font-display text-3xl font-semibold text-white">{preview.headline}</h3>
                <p className="text-sm text-slate-300">{preview.subheadline}</p>
                <div className="pt-2">
                  <span className="inline-block px-4 py-2 rounded-lg text-xs font-semibold text-white" style={{ backgroundColor: preview.accent_color }}>
                    Botão de WhatsApp
                  </span>
                </div>
              </div>
            </div>
            <div className="p-6 space-y-4">
              <div className="text-xs font-semibold text-white">Seções inclusas no modelo</div>
              <div className="grid sm:grid-cols-2 gap-2 text-xs text-slate-400">
                {preview.sections.map((s) => (
                  <div key={s} className="py-1.5 border-b border-white/[0.05]">{s}</div>
                ))}
              </div>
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
            <div className="grid grid-cols-2 gap-3">
              <select value={form.niche} onChange={(e) => setForm({ ...form, niche: e.target.value })} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white">
                {ALL_NICHES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <input type="color" value={form.accent_color} onChange={(e) => setForm({ ...form, accent_color: e.target.value })} className="h-10 w-full px-1 rounded-lg bg-[#08090C] border border-white/[0.10] cursor-pointer" />
            </div>
            <input required placeholder="Título principal (headline)" value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
            <textarea required rows={3} placeholder="Subtítulo / proposta de valor" value={form.subheadline} onChange={(e) => setForm({ ...form, subheadline: e.target.value })} className="w-full p-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked })} />
              Definir como template padrão deste nicho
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
