import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateBR } from '../lib/formatters';
import type {
  PublicTavilyApiKey,
  TavilyApiErrorLog,
  TavilyKeyStatus,
  TavilyRotationLog,
  TavilyUsageLog,
} from '../types/domain';

interface TavilyDashboardSummary {
  total_keys: number;
  active_keys: number;
  unavailable_keys: number;
  available_now: number;
  total_requests: number;
  confirmed_credits_consumed: number;
  estimated_credits_consumed: number;
  known_credits_available: number | null;
  total_errors: number;
  current_key_id: string | null;
  current_key_name: string | null;
  all_unavailable: boolean;
}

interface TavilyDashboardPayload {
  keys: PublicTavilyApiKey[];
  encryption_persistent: boolean;
  summary: TavilyDashboardSummary;
  usage_logs: TavilyUsageLog[];
  rotation_logs: TavilyRotationLog[];
  error_logs: TavilyApiErrorLog[];
}

interface TavilyKeyManagerPanelProps {
  onKeysChanged?: () => void;
}

const STATUS_META: Record<TavilyKeyStatus, { label: string; color: string }> = {
  disponivel: { label: 'Disponível', color: 'text-emerald-400' },
  em_uso: { label: 'Em uso', color: 'text-[#8EA2FF]' },
  limite_esgotado: { label: 'Limite esgotado', color: 'text-rose-400' },
  rate_limit: { label: 'Rate limit', color: 'text-amber-300' },
  indisponivel_temporario: { label: 'Indisponível temp.', color: 'text-amber-300' },
  chave_invalida: { label: 'Chave inválida', color: 'text-rose-400' },
  acesso_proibido: { label: 'Acesso proibido', color: 'text-rose-400' },
  desativada: { label: 'Desativada', color: 'text-slate-500' },
};

const CONSUMPTION_LABEL: Record<TavilyUsageLog['consumption_type'], string> = {
  confirmado_api: 'Confirmado pela API',
  estimado_sistema: 'Estimado pelo sistema',
  nao_informado: 'Não informado',
};

const ERROR_TYPE_LABEL: Record<TavilyApiErrorLog['error_type'], string> = {
  chave_invalida: 'Chave inválida (401)',
  acesso_proibido: 'Acesso proibido (403)',
  rate_limit: 'Rate limit (429)',
  limite_esgotado: 'Limite esgotado (432/429)',
  erro_servidor: 'Erro servidor (5xx)',
  timeout: 'Timeout',
  validacao: 'Validação (400/422)',
  rede: 'Falha de rede',
  sem_chaves_disponiveis: 'Pool indisponível',
};

export const TavilyKeyManagerPanel: React.FC<TavilyKeyManagerPanelProps> = ({ onKeysChanged }) => {
  const [data, setData] = useState<TavilyDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [logTab, setLogTab] = useState<'usage' | 'rotation' | 'errors'>('usage');
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  // Formulário criar / editar
  const [formOpen, setFormOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<PublicTavilyApiKey | null>(null);
  const [formName, setFormName] = useState('');
  const [formApiKey, setFormApiKey] = useState('');
  const [formAccount, setFormAccount] = useState('');
  const [formPriority, setFormPriority] = useState(1);
  const [formMonthlyLimit, setFormMonthlyLimit] = useState('');
  const [formKnownAvail, setFormKnownAvail] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await apiRequest<TavilyDashboardPayload>('/api/tavily/keys');
      setData(res);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao carregar chaves Tavily.';
      if (/administrador|403|permiss/i.test(msg)) {
        setForbidden(true);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCreateForm = () => {
    setEditingKey(null);
    setFormName('');
    setFormApiKey('');
    setFormAccount('');
    setFormPriority((data?.keys.filter((k) => k.source !== 'env').length || 0) + 1);
    setFormMonthlyLimit('');
    setFormKnownAvail('');
    setFormNotes('');
    setFormOpen(true);
    setError(null);
    setFeedback(null);
  };

  const openEditForm = (key: PublicTavilyApiKey) => {
    setEditingKey(key);
    setFormName(key.name);
    setFormApiKey(''); // Nunca pré-preenche nem exibe chave salva
    setFormAccount(key.account_reference || '');
    setFormPriority(key.priority);
    setFormMonthlyLimit(key.monthly_limit !== null ? String(key.monthly_limit) : '');
    setFormKnownAvail(key.known_credits_available !== null ? String(key.known_credits_available) : '');
    setFormNotes(key.notes || '');
    setFormOpen(true);
    setError(null);
    setFeedback(null);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingKey(null);
    setFormApiKey('');
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSaving(true);
    try {
      const parsedMonthly = formMonthlyLimit.trim() ? Number(formMonthlyLimit) : null;
      const parsedAvail = formKnownAvail.trim() ? Number(formKnownAvail) : null;

      if (editingKey) {
        const body: Record<string, unknown> = {
          name: formName.trim(),
          account_reference: formAccount.trim(),
          priority: Number(formPriority),
          monthly_limit: parsedMonthly && parsedMonthly > 0 ? Math.round(parsedMonthly) : null,
          known_credits_available:
            parsedAvail !== null && Number.isFinite(parsedAvail) && parsedAvail >= 0
              ? Math.round(parsedAvail)
              : null,
          notes: formNotes.trim(),
        };
        if (formApiKey.trim().length > 0) {
          body.api_key = formApiKey.trim();
        }
        await apiRequest(`/api/tavily/keys/${editingKey.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        setFeedback(`Configuração da chave "${formName.trim()}" atualizada.`);
      } else {
        await apiRequest('/api/tavily/keys', {
          method: 'POST',
          body: JSON.stringify({
            name: formName.trim(),
            api_key: formApiKey.trim(),
            account_reference: formAccount.trim(),
            priority: Number(formPriority),
            monthly_limit: parsedMonthly && parsedMonthly > 0 ? Math.round(parsedMonthly) : null,
            known_credits_available:
              parsedAvail !== null && Number.isFinite(parsedAvail) && parsedAvail >= 0
                ? Math.round(parsedAvail)
                : null,
            notes: formNotes.trim(),
          }),
        });
        setFeedback(`API Key "${formName.trim()}" cadastrada e criptografada com sucesso.`);
      }
      setFormApiKey('');
      closeForm();
      await loadData();
      onKeysChanged?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a chave Tavily.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (key: PublicTavilyApiKey) => {
    setBusyKeyId(key.id);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/tavily/keys/${key.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !key.is_active }),
      });
      setFeedback(
        key.is_active
          ? `Chave "${key.name}" desativada manualmente.`
          : `Chave "${key.name}" reativada na fila de rotação.`,
      );
      await loadData();
      onKeysChanged?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao alterar status da chave.');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleResetStatus = async (key: PublicTavilyApiKey) => {
    setBusyKeyId(key.id);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/tavily/keys/${key.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ reset_status: true }),
      });
      setFeedback(`Cooldown/erro da chave "${key.name}" limpo. Chave disponível novamente.`);
      await loadData();
      onKeysChanged?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao reabilitar chave.');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleTestConnection = async (key: PublicTavilyApiKey) => {
    setBusyKeyId(key.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; status: number | null; message: string; credits_reported: number | null }>(
        `/api/tavily/keys/${key.id}/test`,
        { method: 'POST' },
      );
      const creditsInfo =
        res.credits_reported !== null ? ` (créditos retornados pela API: ${res.credits_reported})` : '';
      setFeedback(`${key.name}: ${res.message}${creditsInfo}`);
      await loadData();
      onKeysChanged?.();
    } catch (err: unknown) {
      setError(`${key.name}: ${err instanceof Error ? err.message : 'Falha ao testar conexão.'}`);
      await loadData();
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleRemoveKey = async (key: PublicTavilyApiKey) => {
    setBusyKeyId(key.id);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/tavily/keys/${key.id}`, { method: 'DELETE' });
      setConfirmRemoveId(null);
      setFeedback(`Cadastro da chave "${key.name}" removido.`);
      await loadData();
      onKeysChanged?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao remover chave.');
    } finally {
      setBusyKeyId(null);
    }
  };

  if (forbidden) {
    return (
      <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] text-xs text-slate-300 flex items-center gap-3">
        <ShieldCheck className="w-5 h-5 text-amber-300 shrink-0" />
        <span>
          Apenas usuários com perfil <strong>Administrador</strong> ou <strong>Super Admin</strong> podem visualizar e gerenciar API Keys da Tavily.
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho e ação principal */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#6D85FF]" />
            <h2 className="font-display text-lg font-semibold tracking-tight text-white">
              Gerenciamento de APIs Tavily
            </h2>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Pool centralizado com criptografia AES-256-GCM no servidor, mascaramento estrito e rotação automática por prioridade quando uma chave atinge limite ou fica indisponível.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0E1117] border border-white/[0.10] hover:border-white/[0.20] text-slate-300 text-xs font-medium cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Adicionar API Key
          </button>
        </div>
      </div>

      {/* Aviso de conformidade legal */}
      <div className="p-3.5 rounded-xl bg-[#0E1117] border border-white/[0.07] text-[11px] text-slate-400 leading-relaxed flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#8EA2FF] shrink-0 mt-0.5" />
        <span>
          <strong className="text-slate-200">Uso autorizado e conformidade:</strong> cadastre somente API Keys e contas legitimamente autorizadas. A rotação automática existe para continuidade operacional dentro dos limites e termos comerciais da Tavily.
        </span>
      </div>

      {/* Alerta de criptografia não persistente */}
      {data && !data.encryption_persistent && (
        <div className="p-3.5 rounded-xl bg-amber-500/8 border border-amber-500/25 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Configure a variável <span className="font-mono">TAVILY_KEY_ENCRYPTION_SECRET</span> em{' '}
            <strong>Settings &gt; Secrets</strong> (ou Secret Manager) para que as chaves criptografadas no painel sobrevivam a reinicializações do servidor.
          </span>
        </div>
      )}

      {/* Alerta quando todas as chaves estão indisponíveis */}
      {data?.summary.all_unavailable && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Todas as API Keys ativas estão indisponíveis no momento.</strong> Novas tarefas de prospecção foram suspensas com segurança. Verifique os erros abaixo, reabilite uma chave após cooldown ou cadastre uma nova chave autorizada.
          </span>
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

      {/* KPIs do pool */}
      {data && (
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Chaves cadastradas</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-white mt-1">
              {data.summary.total_keys}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
              {data.summary.active_keys} ativa(s) · {data.summary.unavailable_keys} indisponível(is)
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Pesquisas (sucesso)</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-white mt-1">
              {data.summary.total_requests}
            </div>
            <div className="text-[11px] text-rose-400 mt-0.5 font-mono tabular-nums">
              {data.summary.total_errors} erro(s) registrado(s)
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Consumo confirmado (API)</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-emerald-400 mt-1">
              {data.summary.confirmed_credits_consumed}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Estimado: <span className="font-mono tabular-nums text-slate-300">{data.summary.estimated_credits_consumed}</span>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Saldo conhecido</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-white mt-1">
              {data.summary.known_credits_available !== null
                ? data.summary.known_credits_available
                : 'Não informado'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Soma dos saldos declarados
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07] col-span-2 sm:col-span-1">
            <div className="text-[11px] text-slate-400">Chave selecionada agora</div>
            <div className="text-xs font-semibold text-[#8EA2FF] mt-1.5 truncate">
              {data.summary.current_key_name || 'Nenhuma disponível'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Seleção automática por prioridade
            </div>
          </div>
        </section>
      )}

      {/* Formulário modal/inline de cadastro e edição */}
      {formOpen && (
        <form
          onSubmit={handleSubmitForm}
          className="p-6 rounded-xl bg-[#0E1117] border border-[#4F6BFF]/35 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-white">
              {editingKey ? `Editar configuração: ${editingKey.name}` : 'Adicionar nova API Key Tavily'}
            </h3>
            <button
              type="button"
              onClick={closeForm}
              className="text-slate-400 hover:text-white cursor-pointer"
              aria-label="Fechar formulário"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1.5">
              <label className="text-slate-300">Nome identificador *</label>
              <input
                type="text"
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="Ex.: Tavily API 01 — Principal"
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white placeholder:text-slate-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300">
                API Key {editingKey ? '(deixe vazio p/ manter)' : '*'}
              </label>
              <input
                type="password"
                autoComplete="new-password"
                required={!editingKey}
                value={formApiKey}
                onChange={(e) => setFormApiKey(e.target.value)}
                placeholder={editingKey ? editingKey.masked_key : 'tvly-...'}
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-white placeholder:text-slate-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300">Conta ou organização</label>
              <input
                type="text"
                value={formAccount}
                onChange={(e) => setFormAccount(e.target.value)}
                placeholder="Ex.: Agência — Conta Principal"
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white placeholder:text-slate-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300">Prioridade de utilização</label>
              <input
                type="number"
                min={1}
                max={999}
                required
                value={formPriority}
                onChange={(e) => setFormPriority(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
              />
              <p className="text-[10px] text-slate-500">1 = primeira chave usada.</p>
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300">Limite mensal configurado (opcional)</label>
              <input
                type="number"
                min={1}
                value={formMonthlyLimit}
                onChange={(e) => setFormMonthlyLimit(e.target.value)}
                placeholder="Ex.: 1000"
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white placeholder:text-slate-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300">Créditos disponíveis informados (opcional)</label>
              <input
                type="number"
                min={0}
                value={formKnownAvail}
                onChange={(e) => setFormKnownAvail(e.target.value)}
                placeholder="Não informado"
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white placeholder:text-slate-600"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
              <label className="text-slate-300">Observações</label>
              <input
                type="text"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="Ex.: Plano contratado, responsável ou data de renovação"
                className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white placeholder:text-slate-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={closeForm}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {editingKey ? 'Salvar alterações' : 'Cadastrar chave'}
            </button>
          </div>
        </form>
      )}

      {/* Tabela de chaves */}
      <section className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b border-white/[0.07]">
                <th className="px-4 py-3 font-medium">Prioridade</th>
                <th className="px-4 py-3 font-medium">Identificador / Chave mascarada</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Consumo / Limite</th>
                <th className="px-4 py-3 font-medium">Saldo conhecido</th>
                <th className="px-4 py-3 font-medium">Último uso / Erro</th>
                <th className="px-4 py-3 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {loading && !data ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Carregando chaves cadastradas...
                  </td>
                </tr>
              ) : !data || data.keys.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Nenhuma API Key da Tavily cadastrada ainda. Clique em <strong>Adicionar API Key</strong> para iniciar o pool com rotação automática.
                  </td>
                </tr>
              ) : (
                data.keys.map((k) => {
                  const st = STATUS_META[k.status];
                  const isEnv = k.source === 'env';
                  const isBusy = busyKeyId === k.id;
                  const isSelected = data.summary.current_key_id === k.id;
                  const hasRecoverableError =
                    k.is_active &&
                    ['limite_esgotado', 'rate_limit', 'indisponivel_temporario', 'chave_invalida', 'acesso_proibido'].includes(k.status);

                  return (
                    <tr key={k.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 align-top font-mono tabular-nums text-slate-300">
                        #{k.priority}
                      </td>
                      <td className="px-4 py-3 align-top max-w-[240px]">
                        <div className="font-medium text-white flex items-center gap-1.5">
                          <span>{k.name}</span>
                          {isSelected && (
                            <span className="text-[10px] font-mono text-[#8EA2FF]">[ATIVA AGORA]</span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                          {k.masked_key}
                        </div>
                        {k.account_reference && (
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {k.account_reference}
                          </div>
                        )}
                        {k.notes && (
                          <div className="text-[11px] text-slate-500 italic mt-0.5 truncate">
                            {k.notes}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className={`font-medium ${st.color}`}>{st.label}</div>
                        {k.unavailable_until && (
                          <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
                            Até {formatDateBR(k.unavailable_until, true)}
                          </div>
                        )}
                        <div className="text-[10px] text-slate-600 mt-0.5">
                          Cad.: {formatDateBR(k.created_at, false)}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top font-mono tabular-nums text-slate-300">
                        <div>API: <span className="text-emerald-400">{k.confirmed_credits_consumed}</span></div>
                        <div>Est.: <span className="text-slate-400">{k.estimated_consumed}</span></div>
                        <div className="text-[10px] text-slate-500 font-sans mt-0.5">
                          Limite: {k.monthly_limit !== null ? k.monthly_limit : 'Não definido'}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top font-mono tabular-nums text-slate-300">
                        {k.known_credits_available !== null ? k.known_credits_available : (
                          <span className="font-sans text-slate-500">Não informado</span>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top max-w-[200px]">
                        <div className="font-mono tabular-nums text-[11px] text-slate-400">
                          {k.last_used_at ? formatDateBR(k.last_used_at, true) : 'Nunca utilizada'}
                        </div>
                        {k.last_error && (
                          <div className="text-[11px] text-rose-400 mt-1 line-clamp-2" title={k.last_error}>
                            {k.last_error}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-right">
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleTestConnection(k)}
                            title="Testar conexão"
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-[#08090C] border border-white/[0.08] hover:border-white/[0.2] text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wifi className="w-3 h-3" />}
                            Testar
                          </button>

                          {!isEnv && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openEditForm(k)}
                                title="Editar configuração"
                                className="p-1.5 rounded-md bg-[#08090C] border border-white/[0.08] hover:border-white/[0.2] text-slate-300 cursor-pointer disabled:opacity-50"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleToggleActive(k)}
                                title={k.is_active ? 'Desativar chave' : 'Ativar chave'}
                                className={`p-1.5 rounded-md bg-[#08090C] border border-white/[0.08] hover:border-white/[0.2] cursor-pointer disabled:opacity-50 ${
                                  k.is_active ? 'text-emerald-400' : 'text-slate-500'
                                }`}
                              >
                                <Power className="w-3 h-3" />
                              </button>

                              {hasRecoverableError && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleResetStatus(k)}
                                  title="Reabilitar (limpar erro/cooldown)"
                                  className="px-2 py-1.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-300 hover:bg-amber-500/20 cursor-pointer disabled:opacity-50"
                                >
                                  Reabilitar
                                </button>
                              )}

                              {confirmRemoveId === k.id ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleRemoveKey(k)}
                                    className="px-2 py-1.5 rounded-md bg-rose-600 text-white font-semibold cursor-pointer"
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveId(null)}
                                    className="px-1.5 py-1.5 text-slate-400 hover:text-white cursor-pointer"
                                  >
                                    Não
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmRemoveId(k.id)}
                                  title="Remover cadastro"
                                  className="p-1.5 rounded-md bg-[#08090C] border border-white/[0.08] hover:border-rose-500/40 text-rose-400 cursor-pointer disabled:opacity-50"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Sub-abas de auditoria: Utilização / Rotação / Erros */}
      {data && (
        <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex p-1 rounded-lg bg-[#08090C] border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setLogTab('usage')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  logTab === 'usage' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                Utilização ({data.usage_logs.length})
              </button>
              <button
                type="button"
                onClick={() => setLogTab('rotation')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  logTab === 'rotation' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                Rotação ({data.rotation_logs.length})
              </button>
              <button
                type="button"
                onClick={() => setLogTab('errors')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  logTab === 'errors' ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Erros ({data.error_logs.length})
              </button>
            </div>
          </div>

          {logTab === 'usage' && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-white/[0.06]">
                    <th className="pb-2.5 font-medium">Data e hora</th>
                    <th className="pb-2.5 font-medium">Chave</th>
                    <th className="pb-2.5 font-medium">Operação / Req ID</th>
                    <th className="pb-2.5 font-medium">Tipo de contagem</th>
                    <th className="pb-2.5 font-medium text-right">Créditos</th>
                    <th className="pb-2.5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {data.usage_logs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        Nenhum consumo registrado ainda.
                      </td>
                    </tr>
                  ) : (
                    data.usage_logs.map((u) => (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-400">
                          {formatDateBR(u.created_at, true)}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-200">{u.api_key_name}</td>
                        <td className="py-2.5 pr-3 text-slate-400">
                          {u.operation} <span className="font-mono text-[10px] text-slate-600">({u.request_id})</span>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-400">{CONSUMPTION_LABEL[u.consumption_type]}</td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-200">
                          {u.credits_used !== null ? u.credits_used : '—'}
                        </td>
                        <td
                          className={`py-2.5 text-right font-medium ${
                            u.status === 'sucesso' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {u.status}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {logTab === 'rotation' && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-white/[0.06]">
                    <th className="pb-2.5 font-medium">Data e hora</th>
                    <th className="pb-2.5 font-medium">Chave anterior</th>
                    <th className="pb-2.5 font-medium">Próxima chave</th>
                    <th className="pb-2.5 font-medium">Motivo da alternância</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {data.rotation_logs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">
                        Nenhuma rotação automática registrada ainda.
                      </td>
                    </tr>
                  ) : (
                    data.rotation_logs.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-400">
                          {formatDateBR(r.created_at, true)}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-300">{r.previous_key_name}</td>
                        <td className="py-2.5 pr-3 text-[#8EA2FF] font-medium">{r.next_key_name}</td>
                        <td className="py-2.5 text-slate-400">{r.reason}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {logTab === 'errors' && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-white/[0.06]">
                    <th className="pb-2.5 font-medium">Data e hora</th>
                    <th className="pb-2.5 font-medium">Chave</th>
                    <th className="pb-2.5 font-medium">Tipo</th>
                    <th className="pb-2.5 font-medium">HTTP</th>
                    <th className="pb-2.5 font-medium">Detalhe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {data.error_logs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        Nenhum erro registrado no pool Tavily.
                      </td>
                    </tr>
                  ) : (
                    data.error_logs.map((err) => (
                      <tr key={err.id}>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-400">
                          {formatDateBR(err.created_at, true)}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-200">{err.api_key_name}</td>
                        <td className="py-2.5 pr-3 text-rose-400">{ERROR_TYPE_LABEL[err.error_type]}</td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-400">
                          {err.http_status ?? '—'}
                        </td>
                        <td className="py-2.5 text-slate-400 max-w-md truncate" title={err.error_message}>
                          {err.error_message}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
