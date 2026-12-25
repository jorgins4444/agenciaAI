import React, { useEffect, useState } from 'react';
import { Database, Loader2, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface RuntimeConfigItem {
  key: string;
  label: string;
  category: 'ia' | 'prospeccao' | 'zai' | 'tavily' | 'whatsapp' | 'aplicacao' | 'pagamentos' | 'hospedagem' | 'workers';
  description: string;
  is_secret: boolean;
  placeholder: string;
  kind: 'text' | 'url' | 'number';
  has_value: boolean;
  source: 'database' | 'env' | 'empty';
  masked_value: string;
  updated_at: string | null;
  updated_by: string | null;
}

interface RuntimeConfigResponse {
  items: RuntimeConfigItem[];
  is_vercel: boolean;
  supabase_bootstrap_configured: boolean;
  persistent_encryption_ready: boolean;
  storage_mode: 'supabase' | 'local';
}

const CATEGORY_LABELS: Record<RuntimeConfigItem['category'], string> = {
  ia: 'Inteligência artificial (Google Gemini)',
  prospeccao: 'Prospecção real (Keenable · Parallel · NVIDIA · HAL-X · AI Sense)',
  zai: 'Prospecção web (GLM Z.AI)',
  tavily: 'Prospecção web (Tavily — legado)',
  whatsapp: 'WhatsApp (Bridge Local Windows + Evolution API)',
  aplicacao: 'Aplicação e segurança',
  pagamentos: 'Pagamentos',
  hospedagem: 'Hospedagem (Hostinger SFTP)',
  workers: 'Automação e cron jobs',
};

export const RuntimeConfigPanel: React.FC = () => {
  const [config, setConfig] = useState<RuntimeConfigResponse | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const loadConfig = () => {
    setError(null);
    apiRequest<RuntimeConfigResponse>('/api/settings/env')
      .then((res) => {
        setConfig(res);
        setForbidden(false);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Erro ao carregar variáveis.';
        if (/administrador/i.test(msg)) setForbidden(true);
        else setError(msg);
      });
  };

  useEffect(() => {
    loadConfig();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const entries = Object.entries(drafts).filter(([, v]) => v.trim() !== '');
    if (entries.length === 0) {
      setFeedback('Preencha ao menos um campo antes de salvar.');
      return;
    }
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const values: Record<string, string> = {};
      for (const [k, v] of entries) values[k] = v.trim();
      const res = await apiRequest<{
        updated_keys: string[];
        warning: string | null;
        config: RuntimeConfigResponse;
      }>('/api/settings/env', {
        method: 'PUT',
        body: JSON.stringify({ values }),
      });
      setConfig(res.config);
      setDrafts({});
      if (res.warning) {
        setFeedback(`${res.updated_keys.length} variável(is) atualizada(s). ${res.warning}`);
      } else {
        setFeedback(`${res.updated_keys.length} variável(is) salva(s) com segurança no banco de dados.`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar variáveis no banco.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (key: string) => {
    setBusyKey(key);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ warning: string | null; config: RuntimeConfigResponse }>(
        `/api/settings/env/${encodeURIComponent(key)}`,
        { method: 'DELETE' },
      );
      setConfig(res.config);
      setFeedback(res.warning || `Variável ${key} removida do banco.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao remover variável.');
    } finally {
      setBusyKey(null);
    }
  };

  if (forbidden) {
    return (
      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] text-xs text-slate-400">
        Apenas administradores podem visualizar ou alterar as variáveis de ambiente armazenadas no banco de dados.
      </section>
    );
  }

  if (!config) {
    return (
      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] text-xs text-slate-400">
        Carregando variáveis de ambiente do banco...
      </section>
    );
  }

  const grouped = config.items.reduce<Record<string, RuntimeConfigItem[]>>((acc, item) => {
    if (!acc[item.category]) acc[item.category] = [];
    acc[item.category].push(item);
    return acc;
  }, {});

  return (
    <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
            <Database className="w-4 h-4 text-[#6D85FF]" />
            Variáveis de ambiente no banco (Vercel)
          </h2>
          <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
            Salve chaves de IA, Ably Realtime (WhatsApp Bridge), Tavily, Evolution API, pagamentos e hospedagem diretamente no banco de dados — assim na Vercel você precisa configurar apenas <span className="font-mono text-slate-200">SUPABASE_URL</span> e <span className="font-mono text-slate-200">SUPABASE_SERVICE_ROLE_KEY</span>.
          </p>
        </div>
        <div className="text-[11px] font-mono text-slate-400 text-right space-y-0.5">
          <div>
            Execução: <span className="text-slate-200">{config.is_vercel ? 'Vercel Serverless' : 'Servidor persistente'}</span>
          </div>
          <div>
            Banco:{' '}
            <span className={config.supabase_bootstrap_configured ? 'text-emerald-400' : 'text-amber-300'}>
              {config.supabase_bootstrap_configured ? 'Supabase ativo' : 'Local temporário'}
            </span>
          </div>
        </div>
      </div>

      <div className="p-3.5 rounded-lg bg-[#08090C] border border-white/[0.06] text-[11px] text-slate-300 flex items-start gap-2">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <span>
          Valores secretos são criptografados antes de gravar no banco e aparecem sempre mascarados aqui. Na Vercel (serverless), utilize o <strong>Bridge Local Windows (Baileys + Ably)</strong> ou a <strong>Evolution API</strong> para manter a sessão WhatsApp ativa continuamente sem WebSocket persistente dentro das funções serverless.
        </span>
      </div>

      {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">{error}</div>}
      {feedback && <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">{feedback}</div>}

      <form onSubmit={handleSave} className="space-y-6">
        {(Object.keys(CATEGORY_LABELS) as RuntimeConfigItem['category'][]).map((cat) => {
          const items = grouped[cat];
          if (!items || items.length === 0) return null;
          return (
            <div key={cat} className="space-y-3">
              <div className="text-xs font-semibold text-slate-200 border-b border-white/[0.06] pb-1.5">
                {CATEGORY_LABELS[cat]}
              </div>
              <div className="grid md:grid-cols-2 gap-4">
                {items.map((item) => {
                  const statusLabel =
                    item.source === 'database'
                      ? 'Salva no banco'
                      : item.source === 'env'
                      ? 'Definida no ambiente'
                      : 'Não configurada';
                  const statusClass =
                    item.source === 'database'
                      ? 'text-emerald-400'
                      : item.source === 'env'
                      ? 'text-sky-300'
                      : 'text-slate-500';
                  return (
                    <div key={item.key} className="space-y-1.5 p-3 rounded-lg bg-[#08090C] border border-white/[0.06]">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-medium text-white">{item.label}</div>
                          <div className="text-[10px] font-mono text-slate-500">{item.key}</div>
                        </div>
                        <span className={`text-[10px] font-medium shrink-0 ${statusClass}`}>{statusLabel}</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{item.description}</p>
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type={item.is_secret ? 'password' : 'text'}
                          autoComplete="new-password"
                          value={drafts[item.key] || ''}
                          onChange={(e) => setDrafts({ ...drafts, [item.key]: e.target.value })}
                          placeholder={
                            item.has_value
                              ? `Atual: ${item.masked_value} (digite para substituir)`
                              : item.placeholder
                          }
                          className="flex-1 h-9 px-2.5 rounded-md bg-[#0E1117] border border-white/[0.10] font-mono text-[11px] text-white"
                        />
                        {item.source === 'database' && (
                          <button
                            type="button"
                            disabled={busyKey === item.key}
                            onClick={() => handleRemove(item.key)}
                            title="Remover do banco"
                            className="h-9 w-9 inline-flex items-center justify-center rounded-md bg-white/[0.05] hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer disabled:opacity-50"
                          >
                            {busyKey === item.key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Salvar variáveis no banco
          </button>
        </div>
      </form>
    </section>
  );
};
