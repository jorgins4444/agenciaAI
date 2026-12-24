import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, PlugZap, Save, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';

export interface ZaiPublicStatus {
  configured: boolean;
  base_url: string;
  model: string;
  search_engine: string;
  masked_key: string;
}

interface ZaiConfigPanelProps {
  initialStatus?: ZaiPublicStatus | null;
  onConfigChanged: () => void;
}

const PRESET_MODELS = [
  'glm-4.5-air',
  'glm-4.6',
  'glm-4.7',
  'glm-5.3-flash',
  'glm-5.3',
];

export const ZaiConfigPanel: React.FC<ZaiConfigPanelProps> = ({
  initialStatus,
  onConfigChanged,
}) => {
  const [status, setStatus] = useState<ZaiPublicStatus | null>(initialStatus || null);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [baseUrl, setBaseUrl] = useState(initialStatus?.base_url || 'https://api.z.ai/api/paas/v4');
  const [model, setModel] = useState(initialStatus?.model || 'glm-4.5-air');
  const [searchEngine, setSearchEngine] = useState<'search-prime' | 'search-pro' | 'search-std'>(
    (initialStatus?.search_engine as 'search-prime' | 'search-pro' | 'search-std') || 'search-prime',
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!initialStatus) return;
    setStatus(initialStatus);
    setBaseUrl(initialStatus.base_url || 'https://api.z.ai/api/paas/v4');
    setModel(initialStatus.model || 'glm-4.5-air');
    if (
      initialStatus.search_engine === 'search-prime' ||
      initialStatus.search_engine === 'search-pro' ||
      initialStatus.search_engine === 'search-std'
    ) {
      setSearchEngine(initialStatus.search_engine);
    }
  }, [initialStatus]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const body: Record<string, string> = {
        base_url: baseUrl.trim(),
        model: model.trim(),
        search_engine: searchEngine,
      };
      if (apiKeyDraft.trim()) {
        body.api_key = apiKeyDraft.trim();
      }
      const res = await apiRequest<{
        zai_status: ZaiPublicStatus;
        updated_keys: string[];
        warning: string | null;
      }>('/api/prospecting/zai/config', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      setStatus(res.zai_status);
      setApiKeyDraft('');
      setFeedback(
        res.warning
          ? `Configuração salva. ${res.warning}`
          : 'Configurações do GLM Z.AI salvas com segurança no servidor.',
      );
      onConfigChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configuração Z.AI.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        results_count: number;
      }>('/api/prospecting/zai/test', { method: 'POST' });
      setFeedback(`${res.message} (${res.results_count} resultado(s) retornado(s))`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao testar conexão com GLM Z.AI.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h2 className="font-display text-base font-semibold text-white">
              Configuração do motor GLM Z.AI
            </h2>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            A chave <span className="font-mono text-slate-300">ZAI_API_KEY</span> fica armazenada criptografada no banco de dados e é utilizada apenas no servidor para buscas na web (<span className="font-mono text-slate-300">/web_search</span>) e extração estruturada dos leads com modelos GLM.
          </p>
        </div>
        <div className="text-xs font-medium">
          {status?.configured ? (
            <span className="text-emerald-400">Chave configurada ({status.masked_key})</span>
          ) : (
            <span className="text-amber-300">Aguardando ZAI_API_KEY</span>
          )}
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

      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1.5 sm:col-span-2">
          <label className="text-xs text-slate-300" htmlFor="zai-api-key">
            Chave da API Z.AI (ZAI_API_KEY)
          </label>
          <input
            id="zai-api-key"
            type="password"
            value={apiKeyDraft}
            onChange={(e) => setApiKeyDraft(e.target.value)}
            placeholder={
              status?.configured
                ? `Chave atual protegida (${status.masked_key}) — preencha apenas para substituir`
                : 'Cole sua chave gerada em api.z.ai'
            }
            className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-[#4F6BFF]"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs text-slate-300" htmlFor="zai-model">
            Modelo GLM para extração
          </label>
          <input
            id="zai-model"
            list="zai-model-presets"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="glm-4.5-air"
            className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm font-mono text-white focus:outline-none focus:border-[#4F6BFF]"
          />
          <datalist id="zai-model-presets">
            {PRESET_MODELS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs text-slate-300" htmlFor="zai-search-engine">
            Motor Web Search Z.AI
          </label>
          <select
            id="zai-search-engine"
            value={searchEngine}
            onChange={(e) => setSearchEngine(e.target.value as 'search-prime' | 'search-pro' | 'search-std')}
            className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white focus:outline-none focus:border-[#4F6BFF]"
          >
            <option value="search-prime">search-prime (mais completo)</option>
            <option value="search-pro">search-pro (equilibrado)</option>
            <option value="search-std">search-std (econômico)</option>
          </select>
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <label className="text-xs text-slate-300" htmlFor="zai-base-url">
            URL base da API (HTTPS)
          </label>
          <input
            id="zai-base-url"
            type="url"
            required
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.z.ai/api/paas/v4"
            className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm font-mono text-white focus:outline-none focus:border-[#4F6BFF]"
          />
          <p className="text-[11px] text-slate-500">
            Endpoint internacional padrão: <span className="font-mono">https://api.z.ai/api/paas/v4</span> (ou <span className="font-mono">https://open.bigmodel.cn/api/paas/v4</span> para contas da região China).
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-white/[0.06]">
        <button
          type="button"
          onClick={handleTest}
          disabled={testing || !status?.configured}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-white/[0.12] bg-[#08090C] hover:bg-white/[0.05] disabled:opacity-50 text-xs font-medium text-slate-200 cursor-pointer"
        >
          {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}
          Testar conexão Z.AI
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          Salvar configuração Z.AI
        </button>
      </div>
    </form>
  );
};
