import React, { useEffect, useState } from 'react';
import { ExternalLink, MonitorPlay, Plus, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateBR } from '../lib/formatters';
import type { Demonstration, Lead, SiteTemplate } from '../types/domain';

interface DemosViewProps {
  onOpenPublicDemo: (slug: string, publicUrl?: string) => void;
  onDataChanged: () => void;
}

export const DemosView: React.FC<DemosViewProps> = ({ onOpenPublicDemo, onDataChanged }) => {
  const [demos, setDemos] = useState<Demonstration[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [templates, setTemplates] = useState<SiteTemplate[]>([]);
  const [leadId, setLeadId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [validDays, setValidDays] = useState(14);
  const [customHeadline, setCustomHeadline] = useState('');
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
          const matchTpl = t.templates.find((tpl) => tpl.niche === l.leads[0].niche && tpl.is_default) || t.templates[0];
          if (matchTpl) setTemplateId(matchTpl.id);
        }
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro ao carregar demonstrações.'));
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleLeadSelect = (nextLeadId: string) => {
    setLeadId(nextLeadId);
    const chosen = leads.find((l) => l.id === nextLeadId);
    if (chosen) {
      const compat = templates.find((t) => t.niche === chosen.niche && t.is_default) || templates.find((t) => t.niche === chosen.niche);
      if (compat) setTemplateId(compat.id);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ demo: Demonstration }>('/api/demos/generate', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: leadId,
          template_id: templateId,
          valid_days: Number(validDays),
          ...(customHeadline ? { custom_headline: customHeadline } : {}),
        }),
      });
      setCustomHeadline('');
      setFeedback(`Demonstração criada em ${res.demo.public_url} (não indexada e sinalizada como não oficial).`);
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
          Gerador de demonstrações
        </h1>
        <p className="text-sm text-slate-400">
          Gere páginas demonstrativas isoladas, não indexadas e claramente marcadas como prévias não oficiais para validação do empresário.
        </p>
      </div>

      {/* Formulário gerador */}
      <form
        onSubmit={handleGenerate}
        className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4"
      >
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs text-slate-300">Lead do CRM</label>
            <select value={leadId} onChange={(e) => handleLeadSelect(e.target.value)} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white">
              {leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.company_name} ({l.niche})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-slate-300">Template compatível</label>
            <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white">
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {t.niche}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-slate-300">Validade (dias)</label>
            <input type="number" min={1} max={60} value={validDays} onChange={(e) => setValidDays(Number(e.target.value))} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm font-mono tabular-nums text-white" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-slate-300">Título opcional</label>
            <input type="text" placeholder="Usa nome confirmado" value={customHeadline} onChange={(e) => setCustomHeadline(e.target.value)} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <span className="text-xs text-slate-500">
            Política: metatag noindex ativa e aviso explícito de demonstração não oficial.
          </span>
          <button
            type="submit"
            disabled={loading || !leadId || !templateId}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {loading ? 'Gerando...' : 'Gerar demonstração'}
          </button>
        </div>

        {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">{error}</div>}
        {feedback && <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">{feedback}</div>}
      </form>

      {/* Lista de demonstrações */}
      <div className="grid md:grid-cols-2 gap-5">
        {demos.map((demo) => (
          <div key={demo.id} className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden flex flex-col">
            <div className="relative h-36 bg-[#131720]">
              {demo.cover_image_url ? (
                <img src={demo.cover_image_url} alt={demo.title} referrerPolicy="no-referrer" className="w-full h-full object-cover opacity-80" />
              ) : (
                <div className="w-full h-full flex items-center justify-center" style={{ background: `radial-gradient(circle at 20% 20%, ${demo.accent_color}33, #0F131C 72%)` }}>
                  <MonitorPlay className="w-7 h-7 text-slate-500" />
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0E1117] via-transparent to-transparent" />
            </div>
            <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{demo.niche} · {demo.template_name}</span>
                  <span className={demo.status === 'aprovada' ? 'text-emerald-400' : demo.status === 'ajustes_solicitados' ? 'text-amber-300' : 'text-[#8EA2FF]'}>
                    {demo.status.replace('_', ' ')}
                  </span>
                </div>
                <h2 className="font-display text-base font-semibold text-white">{demo.lead_name}</h2>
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
        ))}
      </div>
    </div>
  );
};
