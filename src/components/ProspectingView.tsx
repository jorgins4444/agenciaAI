import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  ExternalLink,
  Loader2,
  Save,
  Search,
  ShieldAlert,
  Shuffle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { getCitiesForState, pickRandomCityForState } from '../data/brazilianCities';
import {
  BRAZIL_STATES,
  DEMO_STYLE_PRESET_LABELS,
  FOOD_NICHES,
  SERVICE_NICHES,
  formatDateBR,
  safeExternalUrl,
} from '../lib/formatters';
import type {
  LeadDataQuality,
  ProspectSearchLog,
  TavilyCandidate,
  TavilySearchJob,
  TavilySettings,
} from '../types/domain';
import { ZaiConfigPanel, type ZaiPublicStatus } from './ZaiConfigPanel';
import {
  ProspectingEnginesPanel,
  type ProspectingEnginesStatus,
} from './ProspectingEnginesPanel';

interface TavilyAnalytics {
  total_searches: number;
  searches_today: number;
  searches_month: number;
  total_results_found: number;
  total_leads_imported: number;
  total_errors: number;
  credits_reported_total: number | null;
  by_city: Array<{ city: string; searches: number; results: number; imported: number }>;
  by_niche: Array<{ niche: string; searches: number; results: number; imported: number }>;
}

interface ProspectingViewProps {
  onDataChanged: () => void;
}

const QUALITY_META: Record<LeadDataQuality, { label: string; color: string }> = {
  excelente: { label: 'Excelente', color: 'text-emerald-400' },
  bom: { label: 'Bom', color: 'text-[#8EA2FF]' },
  regular: { label: 'Regular', color: 'text-amber-300' },
  incompleto: { label: 'Incompleto', color: 'text-slate-400' },
};

export const ProspectingView: React.FC<ProspectingViewProps> = ({ onDataChanged }) => {
  const [segment, setSegment] = useState<'food' | 'servicos'>('food');
  const [niche, setNiche] = useState<string>(FOOD_NICHES[0]);
  const [subcategory, setSubcategory] = useState('');
  const [keywords, setKeywords] = useState('');
  const [stateUf, setStateUf] = useState('MA');
  const [city, setCity] = useState('');
  const registeredCities = getCitiesForState(stateUf);
  const [maxResults, setMaxResults] = useState(30);
  const [unlimitedResults, setUnlimitedResults] = useState(false);
  const [searchDepth, setSearchDepth] = useState<'basic' | 'advanced'>('advanced');
  const [requirePhone, setRequirePhone] = useState(false);
  const [requireWebsite, setRequireWebsite] = useState(false);
  const [requireInstagram, setRequireInstagram] = useState(false);
  const [enrichDigitalPresence, setEnrichDigitalPresence] = useState(true);

  const [engine, setEngine] = useState<'keenable' | 'parallel' | 'openstreetmap' | 'hybrid' | 'zai'>('hybrid');
  const [tab, setTab] = useState<'search' | 'control' | 'keys'>('search');
  const [enginesStatus, setEnginesStatus] = useState<ProspectingEnginesStatus | null>(null);
  const [zaiConfigured, setZaiConfigured] = useState(false);
  const [zaiStatus, setZaiStatus] = useState<ZaiPublicStatus | null>(null);
  const [history, setHistory] = useState<ProspectSearchLog[]>([]);
  const [analytics, setAnalytics] = useState<TavilyAnalytics | null>(null);
  const [settings, setSettings] = useState<TavilySettings>({
    max_searches_per_day: 30,
    max_searches_per_month: 400,
    cache_ttl_minutes: 15,
    max_concurrent_jobs: 2,
    stop_on_limit_error: true,
  });

  const [activeJob, setActiveJob] = useState<TavilySearchJob | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [starting, setStarting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const pollTimer = useRef<number | null>(null);
  const engineInitializedRef = useRef(false);
  const niches = segment === 'food' ? FOOD_NICHES : SERVICE_NICHES;

  const loadDashboard = () => {
    apiRequest<{
      searches: ProspectSearchLog[];
      jobs: TavilySearchJob[];
      active_engine?: 'keenable' | 'parallel' | 'hybrid' | 'zai';
      engines_status?: ProspectingEnginesStatus;
      zai_configured?: boolean;
      zai_status?: ZaiPublicStatus;
      settings: TavilySettings;
      analytics: TavilyAnalytics;
    }>('/api/prospecting/history')
      .then((res) => {
        setHistory(res.searches);
        if (res.engines_status) setEnginesStatus(res.engines_status);
        const hasZai = Boolean(res.zai_configured);
        setZaiConfigured(hasZai);
        if (!engineInitializedRef.current) {
          engineInitializedRef.current = true;
          if (
            res.active_engine === 'keenable' ||
            res.active_engine === 'parallel' ||
            res.active_engine === 'hybrid' ||
            res.active_engine === 'zai'
          ) {
            setEngine(res.active_engine);
          }
        }
        if (res.zai_status) setZaiStatus(res.zai_status);
        setSettings(res.settings);
        setAnalytics(res.analytics);
        if (!activeJob && res.jobs.length > 0 && res.jobs[0].status === 'concluido') {
          setActiveJob(res.jobs[0]);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadDashboard();
    return () => {
      if (pollTimer.current) window.clearInterval(pollTimer.current);
    };
  }, []);

  const stopPolling = () => {
    if (pollTimer.current) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  };

  const pollJob = (jobId: string) => {
    stopPolling();
    pollTimer.current = window.setInterval(async () => {
      try {
        const res = await apiRequest<{ job: TavilySearchJob }>(`/api/prospecting/jobs/${jobId}`);
        setActiveJob(res.job);
        if (['concluido', 'erro', 'limite_atingido'].includes(res.job.status)) {
          stopPolling();
          loadDashboard();
          if (res.job.status === 'concluido') {
            const defaults = new Set<string>(
              res.job.candidates
                .filter((c) => !c.duplicate_in_crm && !c.duplicate_in_batch)
                .map((c) => c.temp_id),
            );
            setSelectedIds(defaults);
          }
          if (res.job.error_message) {
            setError(res.job.error_message);
          }
        }
      } catch {
        stopPolling();
      }
    }, 1500);
  };

  const handleSegmentChange = (next: 'food' | 'servicos') => {
    setSegment(next);
    setNiche(next === 'food' ? FOOD_NICHES[0] : SERVICE_NICHES[0]);
  };

  const handleStartProspecting = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSelectedIds(new Set());
    setStarting(true);
    try {
      const res = await apiRequest<{ job: TavilySearchJob }>('/api/prospecting/jobs', {
        method: 'POST',
        body: JSON.stringify({
          state: stateUf,
          city,
          niche,
          subcategory,
          keywords,
          segment,
          max_results: unlimitedResults ? 0 : Math.max(30, Number(maxResults) || 30),
          search_depth: searchDepth,
          require_phone: requirePhone,
          require_website: requireWebsite,
          require_instagram: requireInstagram,
          enrich_digital_presence: enrichDigitalPresence,
          engine,
        }),
      });
      setActiveJob(res.job);
      if (['concluido', 'erro', 'limite_atingido'].includes(res.job.status)) {
        loadDashboard();
        if (res.job.status === 'concluido') {
          const defaults = new Set<string>(
            res.job.candidates
              .filter((c) => !c.duplicate_in_crm && !c.duplicate_in_batch)
              .map((c) => c.temp_id),
          );
          setSelectedIds(defaults);
        }
        if (res.job.error_message) {
          setError(res.job.error_message);
        }
      } else {
        pollJob(res.job.id);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao iniciar prospecção.');
      loadDashboard();
    } finally {
      setStarting(false);
    }
  };

  const toggleSelect = (tempId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) next.delete(tempId);
      else next.add(tempId);
      return next;
    });
  };

  const handleImportSelected = async () => {
    if (!activeJob) return;
    const chosen = activeJob.candidates.filter((c) => selectedIds.has(c.temp_id));
    if (chosen.length === 0) {
      setError('Selecione ao menos uma empresa para importar ao CRM.');
      return;
    }
    setError(null);
    setFeedback(null);
    setImporting(true);
    try {
      const res = await apiRequest<{
        imported: number;
        skipped: number;
        skipped_by_reason?: { phone: number; email: number; name: number; source_id: number };
        rejected_unverified?: number;
        imported_external_ids: string[];
      }>('/api/prospecting/import', {
        method: 'POST',
        body: JSON.stringify({ job_id: activeJob.id, candidates: chosen }),
      });

      const importedSet = new Set(res.imported_external_ids);
      setActiveJob((prev) =>
        prev
          ? {
              ...prev,
              imported_count: prev.imported_count + res.imported,
              candidates: prev.candidates.map((c) =>
                importedSet.has(c.source_external_id) ? { ...c, duplicate_in_crm: true } : c,
              ),
            }
          : prev,
      );
      setSelectedIds(new Set());
      const unverifiedNote =
        res.rejected_unverified && res.rejected_unverified > 0
          ? `, ${res.rejected_unverified} bloqueado(s) sem fonte real`
          : '';
      const reasonParts: string[] = [];
      if (res.skipped_by_reason) {
        if (res.skipped_by_reason.phone > 0) reasonParts.push(`${res.skipped_by_reason.phone} telefone`);
        if (res.skipped_by_reason.email > 0) reasonParts.push(`${res.skipped_by_reason.email} e-mail`);
        if (res.skipped_by_reason.name > 0) reasonParts.push(`${res.skipped_by_reason.name} nome`);
      }
      const reasonSuffix = reasonParts.length > 0 ? `: ${reasonParts.join(', ')}` : '';
      setFeedback(
        `${res.imported} lead(s) real(is) importado(s) para o CRM (${res.skipped} ignorado(s) por duplicidade${reasonSuffix}${unverifiedNote}).`,
      );
      loadDashboard();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao importar leads.');
    } finally {
      setImporting(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/prospecting/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          max_searches_per_day: Number(settings.max_searches_per_day),
          max_searches_per_month: Number(settings.max_searches_per_month),
          cache_ttl_minutes: Number(settings.cache_ttl_minutes),
          max_concurrent_jobs: Number(settings.max_concurrent_jobs),
          stop_on_limit_error: settings.stop_on_limit_error,
        }),
      });
      setFeedback('Limites de consumo e cache da prospecção atualizados.');
      loadDashboard();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar limites.');
    }
  };

  const isRunning =
    activeJob && ['enfileirado', 'pesquisando', 'extraindo'].includes(activeJob.status);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            Prospecção de empresas
          </h1>
          <p className="text-sm text-slate-400">
            Busca real via Keenable, Parallel MCP e GLM Z.AI com extração NVIDIA NIM / validação anti-fictícios antes da importação ao CRM.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-lg bg-[#0E1117] border border-white/[0.07]">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              tab === 'search' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Nova prospecção
          </button>
          <button
            type="button"
            onClick={() => setTab('control')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              tab === 'control' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Controle de buscas
          </button>
          <button
            type="button"
            onClick={() => setTab('keys')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              tab === 'keys' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Motores e chaves
          </button>
        </div>
      </div>

      {engine === 'zai' && !zaiConfigured && tab !== 'keys' && (
        <div className="p-4 rounded-xl bg-amber-500/8 border border-amber-500/20 flex items-start gap-3 text-xs text-amber-200 leading-relaxed">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            Nenhuma chave do motor <strong>GLM Z.AI</strong> está configurada. Adicione sua chave na aba{' '}
            <button
              type="button"
              onClick={() => setTab('keys')}
              className="underline font-semibold hover:text-white cursor-pointer"
            >
              Motores e chaves
            </button>{' '}
            ou selecione <strong>Keenable Search</strong> / <strong>Parallel MCP</strong> (funcionam sem chave).
          </div>
        </div>
      )}

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3.5">
          {error}
        </div>
      )}
      {feedback && (
        <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3.5 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {tab === 'keys' ? (
        <div className="space-y-6">
          <ProspectingEnginesPanel status={enginesStatus} onConfigChanged={loadDashboard} />
          <ZaiConfigPanel initialStatus={zaiStatus} onConfigChanged={loadDashboard} />
        </div>
      ) : tab === 'search' ? (
        <>
          {/* Formulário completo de prospecção */}
          <form
            onSubmit={handleStartProspecting}
            className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="inline-flex p-1 rounded-lg bg-[#08090C] border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => handleSegmentChange('food')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                    segment === 'food' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Food (8 nichos)
                </button>
                <button
                  type="button"
                  onClick={() => handleSegmentChange('servicos')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                    segment === 'servicos' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Serviços (8 nichos)
                </button>
              </div>
              <span className="text-[11px] text-slate-500">
                Publicação de telefone não autoriza disparo automático (LGPD).
              </span>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs text-slate-300">Estado (UF)</label>
                <select
                  value={stateUf}
                  onChange={(e) => {
                    const nextUf = e.target.value;
                    setStateUf(nextUf);
                    const nextCities = getCitiesForState(nextUf);
                    if (nextCities.length > 0) {
                      setCity((prev) => (nextCities.includes(prev) ? prev : ''));
                    }
                  }}
                  className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
                >
                  {BRAZIL_STATES.map((uf) => (
                    <option key={uf} value={uf}>{uf}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs text-slate-300">
                    Cidade
                    {registeredCities.length > 0 && (
                      <span className="text-[11px] text-slate-500 ml-1">
                        ({registeredCities.length})
                      </span>
                    )}
                  </label>
                  {registeredCities.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const picked = pickRandomCityForState(stateUf);
                        if (picked) setCity(picked);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-[#8EA2FF] hover:text-white cursor-pointer"
                      title={`Sortear uma cidade de ${stateUf}`}
                    >
                      <Shuffle className="w-3 h-3" />
                      Sortear
                    </button>
                  )}
                </div>
                {registeredCities.length > 0 ? (
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
                  >
                    <option value="">Aleatória (sortear automaticamente)</option>
                    {registeredCities.map((cName) => (
                      <option key={cName} value={cName}>{cName}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Ex.: Fortaleza"
                    className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-slate-300">Nicho empresarial</label>
                <select
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
                >
                  {niches.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-slate-300">Subcategoria (opcional)</label>
                <input
                  type="text"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  placeholder="Ex.: Forno a lenha, delivery"
                  className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white placeholder:text-slate-600"
                />
              </div>

              <div className="space-y-1.5 lg:col-span-2">
                <label className="text-xs text-slate-300">Palavras-chave adicionais</label>
                <input
                  type="text"
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  placeholder="Ex.: 24 horas, centro, artesanal"
                  className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white placeholder:text-slate-600"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs text-slate-300">Limite de empresas</label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8EA2FF] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={unlimitedResults}
                      onChange={(e) => setUnlimitedResults(e.target.checked)}
                    />
                    Ilimitado
                  </label>
                </div>
                <input
                  type="number"
                  min={30}
                  disabled={unlimitedResults}
                  value={unlimitedResults ? '' : maxResults}
                  placeholder="Sem limite"
                  onChange={(e) => setMaxResults(Number(e.target.value))}
                  onBlur={() => {
                    if (!unlimitedResults && (!Number.isFinite(maxResults) || maxResults < 30)) {
                      setMaxResults(30);
                    }
                  }}
                  className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm font-mono tabular-nums text-white disabled:opacity-50"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-slate-300">Profundidade</label>
                <select
                  value={searchDepth}
                  onChange={(e) => setSearchDepth(e.target.value as 'basic' | 'advanced')}
                  className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white"
                >
                  <option value="basic">Básica (mais rápida)</option>
                  <option value="advanced">Avançada (mais variações e conteúdo)</option>
                </select>
              </div>

              <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                <label className="text-xs text-slate-300">
                  Motor de busca real (extração:{' '}
                  {enginesStatus?.nvidia.configured
                    ? `NVIDIA ${enginesStatus.nvidia.model}`
                    : zaiConfigured
                      ? `GLM Z.AI`
                      : 'extrator determinístico'}
                  {enginesStatus?.halx.configured ? ' + HAL-X' : ''})
                </label>
                <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setEngine('hybrid')}
                    className={`px-3.5 py-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                      engine === 'hybrid'
                        ? 'bg-[#4F6BFF]/15 border-[#4F6BFF] text-white'
                        : 'bg-[#08090C] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="font-semibold">Combinado</div>
                    <div className="text-[11px] opacity-80 mt-0.5">OSM + Keenable + Parallel + Z.AI</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEngine('openstreetmap')}
                    className={`px-3.5 py-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                      engine === 'openstreetmap'
                        ? 'bg-[#4F6BFF]/15 border-[#4F6BFF] text-white'
                        : 'bg-[#08090C] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="font-semibold">Mapas Gratuitos (OSM)</div>
                    <div className="text-[11px] opacity-80 mt-0.5">Overpass + Nominatim + Photon</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEngine('keenable')}
                    className={`px-3.5 py-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                      engine === 'keenable'
                        ? 'bg-[#4F6BFF]/15 border-[#4F6BFF] text-white'
                        : 'bg-[#08090C] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="font-semibold">Keenable Search</div>
                    <div className="text-[11px] opacity-80 mt-0.5">Público gratuito · fontes reais</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEngine('parallel')}
                    className={`px-3.5 py-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                      engine === 'parallel'
                        ? 'bg-[#4F6BFF]/15 border-[#4F6BFF] text-white'
                        : 'bg-[#08090C] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="font-semibold">Parallel MCP</div>
                    <div className="text-[11px] opacity-80 mt-0.5">search.parallel.ai/mcp</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEngine('zai')}
                    className={`px-3.5 py-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                      engine === 'zai'
                        ? 'bg-[#4F6BFF]/15 border-[#4F6BFF] text-white'
                        : 'bg-[#08090C] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="font-semibold">GLM Z.AI Web Search</div>
                    <div className="text-[11px] opacity-80 mt-0.5">Pesquisa web com chave Z.AI</div>
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 pt-1">
                  Fontes públicas gratuitas ativas sem chave: OpenStreetMap Overpass, Nominatim e Photon (mapas e endereços) + enriquecimento automático de CNPJ em cascata via BrasilAPI, Minha Receita, OpenCNPJ e CNPJ.ws.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/[0.06]">
              <div className="flex flex-wrap items-center gap-5 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={requirePhone} onChange={(e) => setRequirePhone(e.target.checked)} />
                  Com telefone publicado
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={requireWebsite} onChange={(e) => setRequireWebsite(e.target.checked)} />
                  Com site
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={requireInstagram} onChange={(e) => setRequireInstagram(e.target.checked)} />
                  Com Instagram
                </label>
                <label
                  className="inline-flex items-center gap-2 cursor-pointer text-[#B4C3FF]"
                  title="Analisa site oficial e Instagram público de forma anônima para capturar fotos de produtos, banners e paleta da marca."
                >
                  <input
                    type="checkbox"
                    checked={enrichDigitalPresence}
                    onChange={(e) => setEnrichDigitalPresence(e.target.checked)}
                  />
                  Extrair presença digital (Site, Instagram e fotos p/ Catálogo IA)
                </label>
              </div>

              <button
                type="submit"
                disabled={starting || Boolean(isRunning)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold tracking-wide cursor-pointer whitespace-nowrap"
              >
                {starting || isRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                {isRunning ? 'PROCESSANDO...' : 'INICIAR PROSPECÇÃO'}
              </button>
            </div>
          </form>

          {/* Status do job assíncrono */}
          {activeJob && (
            <section className="p-5 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  {isRunning && <Loader2 className="w-4 h-4 animate-spin text-[#6D85FF]" />}
                  <span className="font-semibold text-white">{activeJob.progress_message}</span>
                </div>
                <div className="text-slate-400 font-mono tabular-nums">
                  {activeJob.from_cache ? 'Cache local' : 'Busca ao vivo'} · Motor:{' '}
                  {activeJob.params.engine === 'keenable'
                    ? 'Keenable Search'
                    : activeJob.params.engine === 'parallel'
                      ? 'Parallel MCP'
                      : activeJob.params.engine === 'openstreetmap'
                        ? 'OpenStreetMap (Gratuito)'
                        : activeJob.params.engine === 'hybrid'
                          ? 'Combinado (OSM + Keenable + Parallel + Z.AI)'
                          : `GLM Z.AI (${zaiStatus?.model || 'glm-4.5-air'})`}
                </div>
              </div>
              <div className="text-[11px] text-slate-500 space-y-1">
                <div>
                  Cidade pesquisada:{' '}
                  <span className="text-slate-200 font-medium">
                    {activeJob.params.city}/{activeJob.params.state}
                  </span>
                </div>
                <div>Consultas geradas: {activeJob.queries_used.join(' · ')}</div>
              </div>
            </section>
          )}

          {/* Revisão e importação para o CRM */}
          {activeJob && activeJob.candidates.length > 0 && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Revisão de resultados ({activeJob.candidates.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    A classificação (Excelente, Bom, Regular, Incompleto) avalia a qualidade dos dados — não representa autorização para contato.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={importing || selectedIds.size === 0}
                  onClick={handleImportSelected}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  {importing
                    ? 'Importando...'
                    : `Importar selecionados para o CRM (${selectedIds.size})`}
                </button>
              </div>

              <div className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-slate-500 border-b border-white/[0.07]">
                        <th className="px-4 py-3 w-10" />
                        <th className="px-4 py-3 font-medium">Empresa · Atividade</th>
                        <th className="px-4 py-3 font-medium">Telefone / WhatsApp</th>
                        <th className="px-4 py-3 font-medium">Site / Redes</th>
                        <th className="px-4 py-3 font-medium">Qualidade</th>
                        <th className="px-4 py-3 font-medium">Validação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {activeJob.candidates.map((c: TavilyCandidate) => {
                        const qMeta = QUALITY_META[c.data_quality];
                        const srcHref = safeExternalUrl(c.source_url);
                        const siteHref = safeExternalUrl(c.current_website);
                        const isBlocked = c.duplicate_in_crm || c.duplicate_in_batch;
                        return (
                          <tr key={c.temp_id} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-3 align-top">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(c.temp_id)}
                                disabled={c.duplicate_in_crm}
                                onChange={() => toggleSelect(c.temp_id)}
                              />
                            </td>
                            <td className="px-4 py-3 align-top max-w-xs">
                              <div className="font-medium text-white text-xs">{c.company_name}</div>
                              <div className="text-[11px] text-slate-400 line-clamp-2 mt-0.5">
                                {c.activity_description || `${c.niche} em ${c.city}/${c.state}`}
                              </div>
                              {(c.address || c.neighborhood) && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {[c.address, c.neighborhood].filter(Boolean).join(' · ')}
                                  {c.cep ? ` · CEP ${c.cep}` : ''}
                                </div>
                              )}
                              {c.cnpj && (
                                <div className="text-[10px] font-mono text-emerald-400/90 mt-0.5">
                                  CNPJ ativo: {c.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}
                                </div>
                              )}
                              {srcHref && (
                                <a
                                  href={srcHref}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-[#8EA2FF] hover:text-white mt-1"
                                >
                                  Fonte verificada
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </td>
                            <td className="px-4 py-3 align-top font-mono text-xs text-slate-200">
                              <div>{c.phone || '—'}</div>
                              {c.whatsapp && (
                                <div className="text-[11px] text-emerald-400 mt-0.5">
                                  WhatsApp: {c.whatsapp}
                                </div>
                              )}
                              {c.email && (
                                <div className="text-[11px] font-sans text-slate-400 mt-0.5 truncate max-w-[190px]">
                                  {c.email}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 align-top text-xs space-y-1">
                              {siteHref ? (
                                <a href={siteHref} target="_blank" rel="noreferrer" className="text-slate-200 hover:text-white block truncate max-w-[200px]">
                                  {c.current_website}
                                </a>
                              ) : (
                                <span className="text-slate-500 block">Sem site identificado</span>
                              )}
                              {(c.instagram || c.brand_profile?.instagram_handle) && (
                                <span className="text-[11px] text-[#B4C3FF] block truncate max-w-[200px]">
                                  IG: {c.brand_profile?.instagram_handle || c.instagram}
                                </span>
                              )}
                              {c.brand_profile && (
                                <div className="pt-0.5 space-y-1">
                                  <div className="text-[11px] text-emerald-300/90 tabular-nums">
                                    {c.brand_profile.product_photos.length} foto(s) ·{' '}
                                    {DEMO_STYLE_PRESET_LABELS[c.brand_profile.style_suggestion]}
                                  </div>
                                  {c.brand_profile.palette_colors.length > 0 && (
                                    <div className="flex items-center gap-1" title="Paleta extraída da marca">
                                      {c.brand_profile.palette_colors.slice(0, 4).map((hex) => (
                                        <span
                                          key={hex}
                                          className="w-2.5 h-2.5 rounded-sm border border-white/20 inline-block"
                                          style={{ backgroundColor: hex }}
                                        />
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 align-top text-xs">
                              <span className={`font-medium ${qMeta.color}`}>{qMeta.label}</span>
                              <div className="text-[11px] text-slate-500 max-w-[170px] mt-0.5">
                                {c.quality_reason}
                              </div>
                            </td>
                            <td className="px-4 py-3 align-top text-xs">
                              {isBlocked ? (
                                <span className="text-amber-300">{c.duplicate_reason || 'Duplicado'}</span>
                              ) : (
                                <span className="text-slate-300">Pronto p/ importar</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}
        </>
      ) : (
        /* Painel de Controle Tavily */
        <div className="space-y-6">
          {analytics && (
            <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
                <div className="text-xs text-slate-400">Pesquisas realizadas</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">{analytics.total_searches}</div>
              </div>
              <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
                <div className="text-xs text-slate-400">Resultados encontrados</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">{analytics.total_results_found}</div>
              </div>
              <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
                <div className="text-xs text-slate-400">Leads importados</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-400 mt-1">{analytics.total_leads_imported}</div>
              </div>
              <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
                <div className="text-xs text-slate-400">Créditos retornados</div>
                <div className="font-mono tabular-nums text-xl font-semibold text-white mt-1">
                  {analytics.credits_reported_total !== null
                    ? analytics.credits_reported_total
                    : 'Não informado'}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
                <div className="text-xs text-slate-400">Erros / limites</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-rose-400 mt-1">{analytics.total_errors}</div>
              </div>
            </section>
          )}

          {/* Limites configuráveis */}
          <form onSubmit={handleSaveSettings} className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#6D85FF]" />
              <h2 className="font-display text-base font-semibold text-white">Controle de consumo e cache</h2>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="space-y-1">
                <label className="text-slate-400">Limite diário de buscas</label>
                <input type="number" min={1} max={500} value={settings.max_searches_per_day} onChange={(e) => setSettings({ ...settings, max_searches_per_day: Number(e.target.value) })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
              </div>
              <div className="space-y-1">
                <label className="text-slate-400">Limite mensal de buscas</label>
                <input type="number" min={1} max={10000} value={settings.max_searches_per_month} onChange={(e) => setSettings({ ...settings, max_searches_per_month: Number(e.target.value) })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
              </div>
              <div className="space-y-1">
                <label className="text-slate-400">Cache de consultas (min)</label>
                <input type="number" min={0} max={1440} value={settings.cache_ttl_minutes} onChange={(e) => setSettings({ ...settings, cache_ttl_minutes: Number(e.target.value) })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
              </div>
              <div className="space-y-1">
                <label className="text-slate-400">Concorrência máxima</label>
                <input type="number" min={1} max={5} value={settings.max_concurrent_jobs} onChange={(e) => setSettings({ ...settings, max_concurrent_jobs: Number(e.target.value) })} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer">
                <Save className="w-3.5 h-3.5" />
                Salvar limites
              </button>
            </div>
          </form>

          {/* Resumo por cidade e nicho */}
          {analytics && (
            <div className="grid lg:grid-cols-2 gap-6">
              <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-3">
                <h2 className="font-display text-base font-semibold text-white">Histórico por cidade</h2>
                <div className="divide-y divide-white/[0.05] text-xs">
                  {analytics.by_city.length === 0 ? (
                    <p className="py-4 text-slate-500">Nenhuma consulta de prospecção registrada ainda.</p>
                  ) : (
                    analytics.by_city.map((row) => (
                      <div key={row.city} className="py-2.5 flex items-center justify-between">
                        <span className="text-slate-200">{row.city}</span>
                        <span className="font-mono tabular-nums text-slate-400">
                          {row.searches} buscas · {row.results} achados · {row.imported} importados
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </section>
              <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-3">
                <h2 className="font-display text-base font-semibold text-white">Histórico por nicho</h2>
                <div className="divide-y divide-white/[0.05] text-xs">
                  {analytics.by_niche.length === 0 ? (
                    <p className="py-4 text-slate-500">Nenhuma consulta de prospecção registrada ainda.</p>
                  ) : (
                    analytics.by_niche.map((row) => (
                      <div key={row.niche} className="py-2.5 flex items-center justify-between">
                        <span className="text-slate-200">{row.niche}</span>
                        <span className="font-mono tabular-nums text-slate-400">
                          {row.searches} buscas · {row.results} achados · {row.imported} importados
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* Histórico completo */}
      {tab !== 'keys' && (
      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
        <div className="flex items-center gap-2">
          <Compass className="w-4 h-4 text-[#6D85FF]" />
          <h2 className="font-display text-base font-semibold text-white">
            Histórico de consultas
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                <th className="pb-2.5 font-medium">Data e hora</th>
                <th className="pb-2.5 font-medium">Cidade / UF</th>
                <th className="pb-2.5 font-medium">Nicho</th>
                <th className="pb-2.5 font-medium">Status</th>
                <th className="pb-2.5 font-medium text-right">Achados</th>
                <th className="pb-2.5 font-medium text-right">Importados</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="py-3 pr-3 font-mono tabular-nums text-xs text-slate-400">
                    {formatDateBR(h.created_at, true)}
                  </td>
                  <td className="py-3 pr-3 text-xs text-slate-200">
                    {h.city}/{h.state}
                  </td>
                  <td className="py-3 pr-3 text-xs text-slate-300">
                    {h.niche}{h.subcategory ? ` · ${h.subcategory}` : ''}
                  </td>
                  <td className={`py-3 pr-3 text-xs ${h.status === 'erro' || h.status === 'limite_atingido' ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {h.status || 'registrado'}
                  </td>
                  <td className="py-3 pr-3 text-right font-mono tabular-nums text-xs text-slate-200">
                    {h.results_count}
                  </td>
                  <td className="py-3 text-right font-mono tabular-nums text-xs text-slate-200">
                    {h.imported_count ?? 0}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      )}
    </div>
  );
};
