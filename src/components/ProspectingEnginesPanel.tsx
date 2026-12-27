import React, { useState } from 'react';
import { CheckCircle2, Loader2, Save, Wifi, Zap } from 'lucide-react';
import { apiRequest } from '../lib/api';

export interface ProspectingEnginesStatus {
  keenable: {
    enabled: boolean;
    mode: 'api_key' | 'public';
    base_url: string;
    has_api_key: boolean;
    masked_key: string;
  };
  parallel: {
    enabled: boolean;
    mode: 'api_key' | 'public_mcp';
    mcp_url: string;
    has_api_key: boolean;
    masked_key: string;
  };
  nvidia: {
    configured: boolean;
    base_url: string;
    model: string;
    masked_key: string;
  };
  halx: {
    configured: boolean;
    base_url: string;
    model: string;
    masked_key: string;
  };
  aisense: {
    mcp_url: string;
    mode: string;
  };
  free_sources?: Array<{
    id: string;
    name: string;
    url: string;
    category: 'mapas' | 'cnpj';
    requires_key: boolean;
    description: string;
  }>;
}

interface ProspectingEnginesPanelProps {
  status: ProspectingEnginesStatus | null;
  onConfigChanged: () => void;
}

export const ProspectingEnginesPanel: React.FC<ProspectingEnginesPanelProps> = ({
  status,
  onConfigChanged,
}) => {
  const [keenableUrl, setKeenableUrl] = useState(status?.keenable.base_url || 'https://api.keenable.ai/v1');
  const [keenableKey, setKeenableKey] = useState('');
  const [parallelUrl, setParallelUrl] = useState(status?.parallel.mcp_url || 'https://search.parallel.ai/mcp');
  const [parallelKey, setParallelKey] = useState('');
  const [nvidiaUrl, setNvidiaUrl] = useState(status?.nvidia.base_url || 'https://integrate.api.nvidia.com/v1');
  const [nvidiaModel, setNvidiaModel] = useState(status?.nvidia.model || 'meta/llama-3.3-70b-instruct');
  const [nvidiaKey, setNvidiaKey] = useState('');
  const [halxUrl, setHalxUrl] = useState(status?.halx.base_url || 'https://api.hal-x.ai');
  const [halxKey, setHalxKey] = useState('');
  const [aisenseUrl, setAisenseUrl] = useState(status?.aisense.mcp_url || 'https://aisenseapi.com/mcp');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const payload: Record<string, string> = {
        keenable_base_url: keenableUrl.trim(),
        parallel_mcp_url: parallelUrl.trim(),
        nvidia_base_url: nvidiaUrl.trim(),
        nvidia_model: nvidiaModel.trim(),
        halx_base_url: halxUrl.trim(),
        aisense_mcp_url: aisenseUrl.trim(),
      };
      if (keenableKey.trim()) payload.keenable_api_key = keenableKey.trim();
      if (parallelKey.trim()) payload.parallel_api_key = parallelKey.trim();
      if (nvidiaKey.trim()) payload.nvidia_api_key = nvidiaKey.trim();
      if (halxKey.trim()) payload.halx_api_key = halxKey.trim();

      await apiRequest('/api/prospecting/engines/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setKeenableKey('');
      setParallelKey('');
      setNvidiaKey('');
      setHalxKey('');
      setFeedback('Configurações dos motores de prospecção salvas com segurança no servidor.');
      onConfigChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configurações dos motores.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (engine: 'keenable' | 'parallel' | 'openstreetmap' | 'nvidia' | 'halx') => {
    setTesting(engine);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/prospecting/engines/test', {
        method: 'POST',
        body: JSON.stringify({ engine }),
      });
      if (res.ok) setFeedback(res.message);
      else setError(res.message);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Erro ao testar ${engine}.`);
    } finally {
      setTesting(null);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-[#6D85FF]" />
            <h2 className="font-display text-base font-semibold text-white">
              Keenable · Parallel MCP · NVIDIA NIM · HAL-X · AI Sense
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Todas as chaves são cifradas no servidor (AES-256-GCM) e nunca ficam expostas no navegador. Keenable e Parallel já funcionam no modo público mesmo sem chave.
          </p>
        </div>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
          {error}
        </div>
      )}
      {feedback && (
        <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        {/* Keenable */}
        <div className="p-4 rounded-xl bg-[#08090C] border border-white/[0.07] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-white">Keenable Search</div>
              <div className="text-[11px] text-emerald-400">
                {status?.keenable.has_api_key ? `Chave ativa (${status.keenable.masked_key})` : 'Ativo no modo público gratuito'}
              </div>
            </div>
            <button
              type="button"
              disabled={testing === 'keenable'}
              onClick={() => handleTest('keenable')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.10] text-[11px] text-slate-200 hover:bg-white/[0.05] cursor-pointer"
            >
              {testing === 'keenable' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wifi className="w-3 h-3" />}
              Testar
            </button>
          </div>
          <input
            type="url"
            value={keenableUrl}
            onChange={(e) => setKeenableUrl(e.target.value)}
            placeholder="https://api.keenable.ai/v1"
            className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white"
          />
          <input
            type="password"
            value={keenableKey}
            onChange={(e) => setKeenableKey(e.target.value)}
            placeholder="KEENABLE_API_KEY (opcional para limite maior)"
            className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white placeholder:text-slate-600"
          />
        </div>

        {/* Parallel MCP */}
        <div className="p-4 rounded-xl bg-[#08090C] border border-white/[0.07] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-white">Parallel MCP</div>
              <div className="text-[11px] text-emerald-400">
                {status?.parallel.has_api_key ? `Chave ativa (${status.parallel.masked_key})` : 'Ativo via MCP público (sujeito a rate limit)'}
              </div>
            </div>
            <button
              type="button"
              disabled={testing === 'parallel'}
              onClick={() => handleTest('parallel')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.10] text-[11px] text-slate-200 hover:bg-white/[0.05] cursor-pointer"
            >
              {testing === 'parallel' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wifi className="w-3 h-3" />}
              Testar
            </button>
          </div>
          <input
            type="url"
            value={parallelUrl}
            onChange={(e) => setParallelUrl(e.target.value)}
            placeholder="https://search.parallel.ai/mcp"
            className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white"
          />
          <input
            type="password"
            value={parallelKey}
            onChange={(e) => setParallelKey(e.target.value)}
            placeholder="PARALLEL_API_KEY (opcional para limite maior)"
            className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white placeholder:text-slate-600"
          />
        </div>

        {/* NVIDIA NIM */}
        <div className="p-4 rounded-xl bg-[#08090C] border border-white/[0.07] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-white">NVIDIA NIM (extração IA)</div>
              <div className={`text-[11px] ${status?.nvidia.configured ? 'text-emerald-400' : 'text-amber-300'}`}>
                {status?.nvidia.configured ? `Chave ativa (${status.nvidia.masked_key})` : 'Não configurado — usa extrator determinístico ou GLM Z.AI'}
              </div>
            </div>
            <button
              type="button"
              disabled={testing === 'nvidia'}
              onClick={() => handleTest('nvidia')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.10] text-[11px] text-slate-200 hover:bg-white/[0.05] cursor-pointer"
            >
              {testing === 'nvidia' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wifi className="w-3 h-3" />}
              Testar
            </button>
          </div>
          <div className="grid sm:grid-cols-2 gap-2.5">
            <input
              type="url"
              value={nvidiaUrl}
              onChange={(e) => setNvidiaUrl(e.target.value)}
              placeholder="https://integrate.api.nvidia.com/v1"
              className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white"
            />
            <input
              type="text"
              value={nvidiaModel}
              onChange={(e) => setNvidiaModel(e.target.value)}
              placeholder="meta/llama-3.3-70b-instruct"
              className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white"
            />
          </div>
          <input
            type="password"
            value={nvidiaKey}
            onChange={(e) => setNvidiaKey(e.target.value)}
            placeholder="NVIDIA_API_KEY (nvapi-...)"
            className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white placeholder:text-slate-600"
          />
        </div>

        {/* HAL-X + AI Sense */}
        <div className="p-4 rounded-xl bg-[#08090C] border border-white/[0.07] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-white">HAL-X (validação anti-fictícios opcional)</div>
              <div className={`text-[11px] ${status?.halx.configured ? 'text-emerald-400' : 'text-slate-500'}`}>
                {status?.halx.configured ? `Ativo (${status.halx.masked_key})` : 'Opcional · modelo thx-01'}
              </div>
            </div>
            <button
              type="button"
              disabled={testing === 'halx'}
              onClick={() => handleTest('halx')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.10] text-[11px] text-slate-200 hover:bg-white/[0.05] cursor-pointer"
            >
              {testing === 'halx' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wifi className="w-3 h-3" />}
              Testar
            </button>
          </div>
          <div className="grid sm:grid-cols-2 gap-2.5">
            <input
              type="url"
              value={halxUrl}
              onChange={(e) => setHalxUrl(e.target.value)}
              placeholder="https://api.hal-x.ai"
              className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white"
            />
            <input
              type="password"
              value={halxKey}
              onChange={(e) => setHalxKey(e.target.value)}
              placeholder="HALX_API_KEY (opcional)"
              className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white placeholder:text-slate-600"
            />
          </div>
          <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
            <div className="text-[11px] text-slate-400">
              AI Sense MCP (ferramentas semânticas/utilitárias públicas, sem chave)
            </div>
            <input
              type="url"
              value={aisenseUrl}
              onChange={(e) => setAisenseUrl(e.target.value)}
              placeholder="https://aisenseapi.com/mcp"
              className="w-full h-9 px-3 rounded-lg bg-[#0E1117] border border-white/[0.09] text-xs font-mono text-white"
            />
          </div>
        </div>
      </div>

      {/* Fontes públicas gratuitas sem chave */}
      <div className="p-4 rounded-xl bg-[#08090C] border border-emerald-500/20 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-white">
              Fontes públicas gratuitas (sem chave de API)
            </div>
            <div className="text-[11px] text-emerald-400">
              Ativas automaticamente no modo Combinado, Mapas Gratuitos e no enriquecimento de CNPJ
            </div>
          </div>
          <button
            type="button"
            disabled={testing === 'openstreetmap'}
            onClick={() => handleTest('openstreetmap')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/30 text-[11px] text-emerald-200 hover:bg-emerald-500/10 cursor-pointer"
          >
            {testing === 'openstreetmap' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wifi className="w-3 h-3" />}
            Testar fontes OSM
          </button>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {(status?.free_sources || []).map((src) => (
            <div
              key={src.id}
              className="p-2.5 rounded-lg bg-[#0E1117] border border-white/[0.06] space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white truncate">{src.name}</span>
                <span className="text-[10px] text-slate-400 uppercase tracking-wide shrink-0">
                  {src.category === 'cnpj' ? 'CNPJ' : 'Mapas'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">{src.description}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          Salvar configurações dos motores
        </button>
      </div>
    </form>
  );
};
