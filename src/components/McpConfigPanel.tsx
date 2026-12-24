import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Loader2,
  PlugZap,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface McpToolSummary {
  name: string;
  description: string;
}

interface McpConfigResponse {
  enabled: boolean;
  rate_limit_max: number;
  has_api_key: boolean;
  masked_api_key: string;
  api_key_source: 'database' | 'env' | 'empty';
  has_secondary_key: boolean;
  masked_secondary_key: string;
  updated_at: string | null;
  updated_by: string | null;
  storage_mode: 'supabase' | 'local';
  supabase_configured: boolean;
  persistent_encryption_ready: boolean;
  tools_count: number;
  auth_configured: boolean;
  tools: McpToolSummary[];
  endpoints: string[];
}

export const McpConfigPanel: React.FC = () => {
  const [config, setConfig] = useState<McpConfigResponse | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [rateLimit, setRateLimit] = useState('120');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [secondaryKeyDraft, setSecondaryKeyDraft] = useState('');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://SEU-PROJETO.vercel.app';
  const primaryUrl = `${origin}/api/mcp`;
  const aliasUrl = `${origin}/mcp`;
  const healthUrl = `${origin}/api/mcp/health`;

  const applyConfig = (res: McpConfigResponse) => {
    setConfig(res);
    setEnabled(res.enabled);
    setRateLimit(String(res.rate_limit_max || 120));
    setForbidden(false);
  };

  useEffect(() => {
    apiRequest<McpConfigResponse>('/api/mcp/config')
      .then(applyConfig)
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Erro ao carregar configurações MCP.';
        if (/administrador/i.test(msg)) setForbidden(true);
        else setError(msg);
      });
  }, []);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione e copie manualmente.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const limitNum = Number(rateLimit);
      const body: Record<string, unknown> = {
        enabled,
        rate_limit_max: Number.isFinite(limitNum) ? Math.min(1000, Math.max(10, Math.round(limitNum))) : 120,
      };
      if (apiKeyDraft.trim()) body.api_key = apiKeyDraft.trim();
      if (secondaryKeyDraft.trim()) body.secondary_api_key = secondaryKeyDraft.trim();

      const res = await apiRequest<{
        ok: boolean;
        supabase_saved: boolean;
        warning: string | null;
        config: McpConfigResponse;
      }>('/api/mcp/config', {
        method: 'PUT',
        body: JSON.stringify(body),
      });

      if (apiKeyDraft.trim()) setRevealedKey(apiKeyDraft.trim());
      setApiKeyDraft('');
      setSecondaryKeyDraft('');
      applyConfig(res.config);
      setFeedback(
        res.warning ||
          (res.supabase_saved
            ? 'Configurações MCP salvas criptografadas no Supabase.'
            : 'Configurações MCP salvas localmente.'),
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configurações MCP.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateKey = async () => {
    setGenerating(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        generated_key: string;
        supabase_saved: boolean;
        warning: string | null;
        config: McpConfigResponse;
      }>('/api/mcp/config/generate-key', {
        method: 'POST',
        body: JSON.stringify({ target: 'primary' }),
      });
      setRevealedKey(res.generated_key);
      applyConfig(res.config);
      setFeedback(
        res.warning ||
          (res.supabase_saved
            ? 'Nova chave MCP gerada e salva criptografada no Supabase. Copie e guarde em local seguro.'
            : 'Nova chave MCP gerada e salva localmente. Copie e guarde em local seguro.'),
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar nova chave MCP.');
    } finally {
      setGenerating(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/mcp/config/test', {
        method: 'POST',
      });
      if (res.ok) setFeedback(res.message);
      else setError(res.message);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao testar servidor MCP.');
    } finally {
      setTesting(false);
    }
  };

  if (forbidden) return null;

  const displayToken = revealedKey || 'SUA_CHAVE_ERP_API_KEY';
  const authHeaderExample = `Authorization: Bearer ${displayToken}`;
  const clientJsonExample = JSON.stringify(
    {
      mcpServers: {
        'agencia-digital-ia': {
          url: primaryUrl,
          headers: {
            Authorization: `Bearer ${displayToken}`,
          },
        },
      },
    },
    null,
    2,
  );

  return (
    <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <PlugZap className="w-4 h-4 text-emerald-400" />
            <h2 className="font-display text-base font-semibold text-white">
              Servidor MCP (Conexão com IAs)
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Configure a autenticação e conecte Claude, Cursor, n8n ou outras IAs diretamente ao ERP na Vercel. As
            chaves ficam salvas criptografadas no Supabase (<code className="text-slate-300">app_runtime_config</code>).
          </p>
        </div>

        <button
          type="button"
          onClick={handleTest}
          disabled={testing}
          className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />}
          Testar status
        </button>
      </div>

      {config && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-black/25 border border-white/[0.06]">
            <div className="text-slate-500">Status</div>
            <div className={`font-medium mt-0.5 ${config.enabled ? 'text-emerald-400' : 'text-amber-400'}`}>
              {config.enabled ? 'Ativo' : 'Desativado'}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-black/25 border border-white/[0.06]">
            <div className="text-slate-500">Autenticação</div>
            <div className={`font-medium mt-0.5 ${config.auth_configured ? 'text-emerald-400' : 'text-amber-400'}`}>
              {config.auth_configured ? 'Chave configurada' : 'Chave pendente'}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-black/25 border border-white/[0.06]">
            <div className="text-slate-500">Armazenamento</div>
            <div className="font-medium mt-0.5 text-slate-200">
              {config.storage_mode === 'supabase' ? 'Supabase' : 'Local'}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-black/25 border border-white/[0.06]">
            <div className="text-slate-500">Ferramentas</div>
            <div className="font-medium mt-0.5 text-slate-200 tabular-nums">{config.tools_count} disponíveis</div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-300">
          {feedback}
        </div>
      )}

      {revealedKey && (
        <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/25 space-y-2">
          <div className="text-xs font-medium text-amber-200">
            Copie esta chave agora — por segurança, ela não será exibida novamente após atualizar a página:
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 px-3 py-2 rounded-md bg-black/40 border border-white/[0.08] text-xs font-mono text-white break-all">
              {revealedKey}
            </code>
            <button
              type="button"
              onClick={() => copyText('revealed', revealedKey)}
              className="px-3 py-2 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-xs text-amber-100 inline-flex items-center gap-1.5 shrink-0"
            >
              {copiedId === 'revealed' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId === 'revealed' ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-black/20 border border-white/[0.06]">
          <div>
            <div className="text-xs font-medium text-white">Ativar acesso MCP</div>
            <div className="text-[11px] text-slate-400">
              Permite chamadas autenticadas em <code>/api/mcp</code> e <code>/mcp</code>.
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-200">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 accent-emerald-500"
            />
            {enabled ? 'Ativado' : 'Desativado'}
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-slate-400" />
              Chave principal (ERP_API_KEY)
            </label>
            <input
              type="password"
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              placeholder={
                config?.has_api_key
                  ? `Configurada (${config.masked_api_key}) — preencha para substituir`
                  : 'Mínimo 16 caracteres'
              }
              className="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/[0.08] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/50"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-200">Chave secundária opcional (MCP_AUTH_API_KEY)</label>
            <input
              type="password"
              value={secondaryKeyDraft}
              onChange={(e) => setSecondaryKeyDraft(e.target.value)}
              placeholder={
                config?.has_secondary_key
                  ? `Configurada (${config.masked_secondary_key})`
                  : 'Opcional — mínimo 16 caracteres'
              }
              className="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/[0.08] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/50"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5 w-48">
            <label className="text-xs font-medium text-slate-200">Limite (req/min por chave)</label>
            <input
              type="number"
              min={10}
              max={1000}
              value={rateLimit}
              onChange={(e) => setRateLimit(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/[0.08] text-xs font-mono text-white focus:outline-none focus:border-emerald-500/50"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleGenerateKey}
              disabled={generating || saving}
              className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-amber-400" />}
              Gerar nova chave e salvar no Supabase
            </button>
            <button
              type="submit"
              disabled={saving || generating}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-slate-950 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Salvar configurações MCP
            </button>
          </div>
        </div>
      </form>

      <div className="pt-4 border-t border-white/[0.06] space-y-3">
        <div className="text-xs font-semibold text-white">Dados para conectar sua IA</div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-black/25 border border-white/[0.06] space-y-1.5">
            <div className="flex items-center justify-between text-slate-400">
              <span>URL principal (POST)</span>
              <button
                type="button"
                onClick={() => copyText('url1', primaryUrl)}
                className="text-slate-300 hover:text-white inline-flex items-center gap-1"
              >
                {copiedId === 'url1' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                Copiar
              </button>
            </div>
            <code className="block font-mono text-slate-100 break-all">{primaryUrl}</code>
            <div className="text-[11px] text-slate-500">
              Atalho: <code className="text-slate-400">{aliasUrl}</code> • Status:{' '}
              <code className="text-slate-400">{healthUrl}</code>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-black/25 border border-white/[0.06] space-y-1.5">
            <div className="flex items-center justify-between text-slate-400">
              <span>Cabeçalho obrigatório</span>
              <button
                type="button"
                onClick={() => copyText('hdr', authHeaderExample)}
                className="text-slate-300 hover:text-white inline-flex items-center gap-1"
              >
                {copiedId === 'hdr' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                Copiar
              </button>
            </div>
            <code className="block font-mono text-slate-100 break-all">{authHeaderExample}</code>
            <div className="text-[11px] text-slate-500">Também aceita o cabeçalho <code>x-api-key</code>.</div>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-black/25 border border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Configuração JSON (clientes MCP HTTP)</span>
            <button
              type="button"
              onClick={() => copyText('json', clientJsonExample)}
              className="text-slate-300 hover:text-white inline-flex items-center gap-1"
            >
              {copiedId === 'json' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              Copiar JSON
            </button>
          </div>
          <pre className="text-[11px] font-mono text-slate-200 overflow-x-auto leading-relaxed">
            {clientJsonExample}
          </pre>
        </div>
      </div>

      {config && config.tools.length > 0 && (
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setShowTools((v) => !v)}
            className="text-xs text-slate-300 hover:text-white inline-flex items-center gap-1.5"
          >
            {showTools ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {showTools ? 'Ocultar ferramentas MCP' : `Ver todas as ${config.tools.length} ferramentas MCP`}
          </button>
          {showTools && (
            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
              {config.tools.map((tool) => (
                <div key={tool.name} className="p-2.5 rounded-lg bg-black/20 border border-white/[0.05] text-xs">
                  <div className="font-mono text-emerald-300">{tool.name}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{tool.description}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
