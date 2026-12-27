import React, { useEffect, useState } from 'react';
import {
  Activity,
  BrainCircuit,
  CalendarClock,
  Pause,
  Play,
  RefreshCw,
  Save,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBRL, formatDateBR } from '../lib/formatters';
import type {
  AiAgentConfig,
  AiTeamAgent,
  AiTeamOperationConfig,
  AiAgentExecution,
  AiAgentLog,
  AiAgentSchedule,
  AiProviderConfig,
  AiProviderId,
  Lead,
  ToolCallRecord,
} from '../types/domain';

type ProviderSelection = 'auto' | AiProviderId;

interface ProviderStatusSummary {
  id: string;
  provider: AiProviderId;
  label: string;
  model: string;
  is_active: boolean;
  configured: boolean;
}

interface AiDashboardData {
  agent_active: boolean;
  scheduler_enabled: boolean;
  model: string;
  gemini_configured: boolean;
  nvidia_configured?: boolean;
  zai_configured?: boolean;
  providers_status?: ProviderStatusSummary[];
  worker_auth_configured: boolean;
  last_execution_at: string | null;
  next_execution_label: string | null;
  daily_token_limit: number;
  monthly_budget_brl: number;
  open_handoffs: number;
  metrics: {
    tasks_in_progress: number;
    tasks_pending: number;
    tasks_done: number;
    tasks_error: number;
    leads_researched: number;
    conversations_handled: number;
    messages_sent: number;
    proposals_generated: number;
    completed_sales: number;
    tokens_estimated_total: number;
    estimated_cost_brl: number;
  };
  schedules: AiAgentSchedule[];
  executions: AiAgentExecution[];
  agent_logs: AiAgentLog[];
}

const PROVIDER_LABELS: Record<ProviderSelection, string> = {
  auto: 'Automático (com fallback)',
  gemini: 'Google Gemini',
  nvidia: 'NVIDIA NIM (Llama / DeepSeek / Qwen)',
  zai: 'GLM Z.AI',
};

const PROVIDER_SHORT_LABELS: Record<AiProviderId, string> = {
  gemini: 'Gemini',
  nvidia: 'NVIDIA NIM',
  zai: 'GLM Z.AI',
};

const PROVIDER_ENV_HINTS: Record<AiProviderId, string> = {
  gemini: 'GEMINI_API_KEY',
  nvidia: 'NVIDIA_API_KEY',
  zai: 'ZAI_API_KEY',
};

export const AiCenterView: React.FC = () => {
  const [tab, setTab] = useState<'overview' | 'schedules' | 'logs'>('overview');
  const [dash, setDash] = useState<AiDashboardData | null>(null);
  const [providers, setProviders] = useState<AiProviderConfig[]>([]);
  const [editingProviderId, setEditingProviderId] = useState<string>('prov-gemini');
  const [agent, setAgent] = useState<AiAgentConfig | null>(null);
  const [teamAgents, setTeamAgents] = useState<AiTeamAgent[]>([]);
  const [teamOperation, setTeamOperation] = useState<AiTeamOperationConfig | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);

  const [taskType, setTaskType] = useState('teste_ferramentas');
  const [execProvider, setExecProvider] = useState<ProviderSelection>('auto');
  const [execModel, setExecModel] = useState('');
  const [workerProvider, setWorkerProvider] = useState<ProviderSelection>('auto');
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [enableTools, setEnableTools] = useState(true);
  const [prompt, setPrompt] = useState(
    'Consulte os preços oficiais do sistema e gere um resumo comercial curto para apresentar ao lead selecionado.',
  );
  const [resultText, setResultText] = useState<string | null>(null);
  const [resultMeta, setResultMeta] = useState<{ provider: string; model: string; fallback_used?: boolean } | null>(null);
  const [toolsUsed, setToolsUsed] = useState<ToolCallRecord[]>([]);
  const [executing, setExecuting] = useState(false);
  const [runningWorker, setRunningWorker] = useState(false);
  const [selectedWorker, setSelectedWorker] = useState<
    'qualification' | 'prospecting' | 'demos' | 'sales_whatsapp' | 'follow_ups' | 'reports'
  >('qualification');
  const [savingProvider, setSavingProvider] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState<AiAgentSchedule | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);

  const loadData = () => {
    Promise.all([
      apiRequest<AiDashboardData>('/api/ai/dashboard'),
      apiRequest<{ providers: AiProviderConfig[]; agent: AiAgentConfig; team_agents?: AiTeamAgent[]; team_operation?: AiTeamOperationConfig | null }>('/api/ai/config'),
      apiRequest<{ leads: Lead[] }>('/api/leads'),
    ])
      .then(([d, cfg, l]) => {
        setDash(d);
        const list = cfg.providers || [];
        setProviders(list);
        if (list.length > 0 && !list.some((p) => p.id === editingProviderId)) {
          setEditingProviderId(list[0].id);
        }
        setAgent(cfg.agent);
        setTeamAgents(cfg.team_agents || []);
        setTeamOperation(cfg.team_operation || null);
        setLeads(l.leads);
        if (!selectedLeadId && l.leads.length > 0) setSelectedLeadId(l.leads[0].id);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro ao carregar Central de IA.'));
  };

  useEffect(() => {
    loadData();
  }, []);

  const editingProvider = providers.find((p) => p.id === editingProviderId) || providers[0] || null;
  const selectedExecProviderCfg =
    execProvider !== 'auto' ? providers.find((p) => p.provider === execProvider) || null : null;

  const updateEditingProviderField = <K extends keyof AiProviderConfig>(key: K, value: AiProviderConfig[K]) => {
    if (!editingProvider) return;
    setProviders((prev) =>
      prev.map((p) => (p.id === editingProvider.id ? { ...p, [key]: value } : p)),
    );
  };

  const handleToggleAgent = async () => {
    if (!agent) return;
    setError(null);
    setFeedback(null);
    try {
      const next = !agent.is_active;
      await apiRequest('/api/ai/agent', {
        method: 'PATCH',
        body: JSON.stringify({ is_active: next }),
      });
      setFeedback(next ? 'Agente de IA ativado.' : 'Agente de IA pausado.');
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao alternar agente.');
    }
  };

  const handleToggleTeamAgent = async (teamAgent: AiTeamAgent) => {
    setError(null);
    setFeedback(null);
    try {
      const enabled = !teamAgent.enabled;
      await apiRequest(`/api/ai/team/agents/${teamAgent.slug}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      setTeamAgents((current) => current.map((item) => item.id === teamAgent.id
        ? { ...item, enabled, updated_at: new Date().toISOString() }
        : item));
      setFeedback(`${teamAgent.display_name} ${enabled ? 'ativado' : 'pausado'}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível alterar o estado do agente.');
    }
  };

  const handleRunWorkerNow = async () => {
    setError(null);
    setFeedback(null);
    setRunningWorker(true);
    try {
      const res = await apiRequest<{ status: string; summary: string }>('/api/ai/run-now', {
        method: 'POST',
        body: JSON.stringify({ worker: selectedWorker, provider: workerProvider }),
      });
      setFeedback(`Worker "${selectedWorker}" [${PROVIDER_LABELS[workerProvider]}] (${res.status}): ${res.summary}`);
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao executar worker.');
    } finally {
      setRunningWorker(false);
    }
  };

  const handleSaveProviderConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProvider) return;
    setError(null);
    setFeedback(null);
    setSavingProvider(true);
    try {
      await apiRequest(`/api/ai/providers/${editingProvider.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          model: editingProvider.model,
          is_active: editingProvider.is_active,
          max_tokens: Number(editingProvider.max_tokens),
          daily_token_limit: Number(editingProvider.daily_token_limit),
          monthly_budget_brl: Number(editingProvider.monthly_budget_brl),
          thinking_level: editingProvider.thinking_level,
        }),
      });
      setFeedback(`Modelo e limites de ${PROVIDER_SHORT_LABELS[editingProvider.provider]} salvos.`);
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configuração do provedor.');
    } finally {
      setSavingProvider(false);
    }
  };

  const handleSaveAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agent) return;
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/ai/agent', {
        method: 'PATCH',
        body: JSON.stringify({
          name: agent.name,
          personality: agent.personality,
          initial_price: Number(agent.initial_price),
          hosting_price: Number(agent.hosting_price),
          domain_price: Number(agent.domain_price),
          maintenance_price: Number(agent.maintenance_price),
          max_discount_pct: Number(agent.max_discount_pct),
          is_active: agent.is_active,
        }),
      });
      setFeedback('Regras comerciais e preços do agente salvos.');
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar agente.');
    }
  };

  const handleExecute = async () => {
    setError(null);
    setResultText(null);
    setResultMeta(null);
    setToolsUsed([]);
    setExecuting(true);
    try {
      const res = await apiRequest<{
        text: string;
        provider?: string;
        model?: string;
        fallback_used?: boolean;
        tools_called?: ToolCallRecord[];
      }>('/api/ai/execute', {
        method: 'POST',
        body: JSON.stringify({
          task_type: taskType,
          prompt,
          provider: execProvider,
          ...(execProvider !== 'auto' && execModel.trim() ? { model: execModel.trim() } : {}),
          enable_tools: execProvider === 'gemini' || execProvider === 'auto' ? enableTools : false,
          ...(selectedLeadId ? { lead_id: selectedLeadId } : {}),
        }),
      });
      setResultText(res.text);
      if (res.provider && res.model) {
        setResultMeta({
          provider: res.provider,
          model: res.model,
          fallback_used: res.fallback_used,
        });
      }
      setToolsUsed(res.tools_called || []);
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha na execução do modelo de IA.');
      loadData();
    } finally {
      setExecuting(false);
    }
  };

  const handleToggleSchedule = async (sched: AiAgentSchedule) => {
    await apiRequest(`/api/ai/schedules/${sched.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !sched.enabled }),
    });
    loadData();
  };

  const handleEditSchedule = (sched: AiAgentSchedule) => {
    setEditingScheduleId(sched.id);
    setScheduleDraft({ ...sched, days_of_week: [...(sched.days_of_week || [])] });
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleDraft) return;
    setError(null);
    setFeedback(null);
    setSavingSchedule(true);
    try {
      await apiRequest(`/api/ai/schedules/${scheduleDraft.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          enabled: scheduleDraft.enabled,
          run_hour: scheduleDraft.run_hour,
          days_of_week: scheduleDraft.days_of_week,
          lead_limit: Number(scheduleDraft.lead_limit),
          max_daily_runs: Number(scheduleDraft.max_daily_runs),
          allowed_contact_start: scheduleDraft.allowed_contact_start,
          allowed_contact_end: scheduleDraft.allowed_contact_end,
          auto_pause_on_error: scheduleDraft.auto_pause_on_error,
        }),
      });
      setFeedback(`Programação de ${scheduleDraft.label} salva com sucesso.`);
      setEditingScheduleId(null);
      setScheduleDraft(null);
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o agendamento.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const configuredProvidersCount = (dash?.providers_status || []).filter((p) => p.configured).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            Central de IA — Múltiplos Provedores
          </h1>
          <p className="text-sm text-slate-400">
            Execute workers e prompts com Google Gemini, NVIDIA NIM (Llama, DeepSeek, Qwen) ou GLM Z.AI, com fallback automático e agendamentos em America/Sao_Paulo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleAgent}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              agent?.is_active
                ? 'bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                : 'bg-emerald-600 text-white hover:bg-emerald-500'
            }`}
          >
            {agent?.is_active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {agent?.is_active ? 'Pausar agente' : 'Ativar agente'}
          </button>

          <select
            value={selectedWorker}
            onChange={(e) => setSelectedWorker(e.target.value as typeof selectedWorker)}
            className="h-9 px-2.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-xs text-slate-200"
          >
            <option value="qualification">Worker: Qualificação</option>
            <option value="prospecting">Worker: Prospecção</option>
            <option value="demos">Worker: Demonstrações</option>
            <option value="sales_whatsapp">Worker: WhatsApp</option>
            <option value="follow_ups">Worker: Follow-ups</option>
            <option value="reports">Worker: Relatórios</option>
          </select>

          <select
            value={workerProvider}
            onChange={(e) => setWorkerProvider(e.target.value as ProviderSelection)}
            className="h-9 px-2.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-xs text-slate-200"
            aria-label="Provedor de IA para o worker"
          >
            <option value="auto">IA: Automático</option>
            <option value="gemini">IA: Gemini</option>
            <option value="nvidia">IA: NVIDIA NIM</option>
            <option value="zai">IA: GLM Z.AI</option>
          </select>

          <button
            type="button"
            disabled={runningWorker}
            onClick={handleRunWorkerNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {runningWorker ? 'Executando...' : 'Executar agora'}
          </button>

          <button
            type="button"
            onClick={loadData}
            aria-label="Atualizar dados"
            className="h-9 w-9 rounded-lg bg-[#0E1117] border border-white/[0.08] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">{error}</div>}
      {feedback && <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">{feedback}</div>}

      {/* Equipe especializada — os agentes permanecem pausados até ativação deliberada */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Equipe de três agentes</h2>
            <p className="text-xs text-slate-400">Perfis separados, permissões explícitas e ativação manual controlada.</p>
          </div>
          <span className="text-[11px] text-amber-300">Todos iniciam pausados</span>
        </div>
        <div className="grid md:grid-cols-3 gap-3">
          {teamAgents.map((teamAgent) => (
            <article key={teamAgent.id} className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.08] space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">{teamAgent.display_name}</h3>
                  <p className="text-[11px] text-slate-400 mt-1">{teamAgent.role}</p>
                </div>
                <span className={`text-[10px] rounded-full px-2 py-1 ${teamAgent.enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}`}>
                  {teamAgent.enabled ? 'Ativo' : 'Pausado'}
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{teamAgent.description}</p>
              <div className="text-[11px] text-slate-400">
                Autonomia: <strong className="text-slate-200">{teamAgent.autonomy_mode.replaceAll('_', ' ')}</strong>
              </div>
              <div className="text-[11px] text-slate-500">
                {teamAgent.allowed_tools.length} ferramentas permitidas · {teamAgent.denied_actions.length} ações bloqueadas
              </div>
              <button
                type="button"
                onClick={() => handleToggleTeamAgent(teamAgent)}
                className={`w-full rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${teamAgent.enabled ? 'bg-amber-500/15 text-amber-200 hover:bg-amber-500/25' : 'bg-emerald-600/15 text-emerald-200 hover:bg-emerald-600/25'}`}
              >
                {teamAgent.enabled ? 'Pausar agente' : 'Ativar agente'}
              </button>
            </article>
          ))}
        </div>
        {teamOperation && (
          <div className="rounded-xl border border-white/[0.08] bg-[#0E1117] p-3 text-xs text-slate-300">
            <div className="font-medium text-white mb-1">Operação configurada</div>
            <div>Região: {teamOperation.states.join(', ')} · Meta: {teamOperation.daily_lead_goal} leads qualificados/dia · Fuso: {teamOperation.timezone}</div>
            <div className="mt-1">Prioridades: {teamOperation.priority_cities.map((item) => `${item.city}/${item.state}`).join(' → ')}</div>
            <div className="mt-1 text-amber-300">Aprovação humana exigida antes de contato, proposta e produção.</div>
          </div>
        )}
      </section>

      {/* Status dos provedores integrados */}
      {dash?.providers_status && dash.providers_status.length > 0 && (
        <section className="grid sm:grid-cols-3 gap-3">
          {dash.providers_status.map((ps) => (
            <button
              key={ps.id}
              type="button"
              onClick={() => {
                setEditingProviderId(ps.id);
                setTab('overview');
              }}
              className={`text-left p-4 rounded-xl bg-[#0E1117] border transition-colors cursor-pointer space-y-1.5 ${
                editingProvider?.id === ps.id ? 'border-[#4F6BFF]/70' : 'border-white/[0.07] hover:border-white/[0.14]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">{ps.label}</span>
                <span
                  className={`text-[11px] font-medium ${
                    !ps.is_active ? 'text-slate-400' : ps.configured ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {!ps.is_active ? 'Inativo' : ps.configured ? 'Conectado' : 'Chave pendente'}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">{ps.model}</div>
            </button>
          ))}
        </section>
      )}

      {/* Painel de métricas reais */}
      {dash && (
        <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
          {[
            { label: 'Estado do agente', value: dash.agent_active ? 'Ativo' : 'Pausado', accent: dash.agent_active ? 'text-emerald-400' : 'text-amber-300' },
            { label: 'Provedores conectados', value: `${configuredProvidersCount} / ${(dash.providers_status || []).length || 3}`, accent: configuredProvidersCount > 0 ? 'text-emerald-400' : 'text-rose-300' },
            { label: 'Última execução', value: dash.last_execution_at ? formatDateBR(dash.last_execution_at, true) : 'Nenhuma', accent: 'text-slate-200 font-mono text-xs' },
            { label: 'Próxima rotina', value: dash.next_execution_label || 'Pausado', accent: 'text-slate-200 font-mono text-xs' },
            { label: 'Handoffs abertos', value: String(dash.open_handoffs), accent: dash.open_handoffs > 0 ? 'text-amber-300' : 'text-white' },
            { label: 'Tarefas pendentes', value: `${dash.metrics.tasks_pending} / ${dash.metrics.tasks_in_progress}`, accent: 'text-white' },
            { label: 'Concluídas / Erros', value: `${dash.metrics.tasks_done} / ${dash.metrics.tasks_error}`, accent: 'text-white' },
            { label: 'Leads / Conversas', value: `${dash.metrics.leads_researched} / ${dash.metrics.conversations_handled}`, accent: 'text-white' },
            { label: 'Msgs / Propostas', value: `${dash.metrics.messages_sent} / ${dash.metrics.proposals_generated}`, accent: 'text-white' },
            { label: 'Vendas pagas', value: String(dash.metrics.completed_sales), accent: 'text-emerald-400' },
            { label: 'Tokens est.', value: dash.metrics.tokens_estimated_total.toLocaleString('pt-BR'), accent: 'text-slate-200 text-xs' },
            { label: 'Custo estimado', value: formatBRL(dash.metrics.estimated_cost_brl), accent: 'text-slate-200 text-xs' },
          ].map((k) => (
            <div key={k.label} className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-1.5">
              <div className="text-[11px] text-slate-500">{k.label}</div>
              <div className={`font-semibold font-mono tabular-nums truncate ${k.accent}`}>{k.value}</div>
            </div>
          ))}
        </section>
      )}

      {/* Abas */}
      <div className="inline-flex p-1 rounded-lg bg-[#0E1117] border border-white/[0.07]">
        {[
          { id: 'overview', label: 'Execução e modelos', icon: BrainCircuit },
          { id: 'schedules', label: 'Horários (Cloud Scheduler)', icon: CalendarClock },
          { id: 'logs', label: 'Histórico e logs', icon: Activity },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                tab === item.id ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'overview' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 space-y-6">
            {/* Console de teste real multi-provedor */}
            <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[#6D85FF]" />
                  <h2 className="font-display text-base font-semibold text-white">Executar agente de IA</h2>
                </div>
                {(execProvider === 'gemini' || execProvider === 'auto') && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                    <input type="checkbox" checked={enableTools} onChange={(e) => setEnableTools(e.target.checked)} />
                    Function Calling (16 tools)
                  </label>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <select
                  value={execProvider}
                  onChange={(e) => {
                    const next = e.target.value as ProviderSelection;
                    setExecProvider(next);
                    setExecModel('');
                  }}
                  className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
                >
                  <option value="auto">Provedor: Automático (com fallback)</option>
                  <option value="gemini">Google Gemini (Function Calling)</option>
                  <option value="nvidia">NVIDIA NIM (Llama / DeepSeek / Qwen)</option>
                  <option value="zai">GLM Z.AI</option>
                </select>

                <select
                  value={selectedExecProviderCfg ? execModel || selectedExecProviderCfg.model : ''}
                  disabled={!selectedExecProviderCfg}
                  onChange={(e) => setExecModel(e.target.value)}
                  className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs font-mono text-white disabled:opacity-50"
                >
                  {!selectedExecProviderCfg ? (
                    <option value="">Modelo automático do provedor ativo</option>
                  ) : (
                    <>
                      {Array.from(
                        new Set([selectedExecProviderCfg.model, ...(selectedExecProviderCfg.model_presets || [])]),
                      ).map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </>
                  )}
                </select>

                <select value={taskType} onChange={(e) => setTaskType(e.target.value)} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white">
                  <option value="teste_ferramentas">Teste de Function Calling</option>
                  <option value="analisar_empresa">Analisar empresa</option>
                  <option value="qualificar_lead">Qualificar lead</option>
                  <option value="texto_comercial">Criar texto comercial</option>
                  <option value="elaborar_proposta">Elaborar proposta</option>
                  <option value="relatorio_executivo">Gerar relatório</option>
                </select>

                <select value={selectedLeadId} onChange={(e) => setSelectedLeadId(e.target.value)} className="h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white">
                  <option value="">Sem lead vinculado</option>
                  {leads.map((l) => (
                    <option key={l.id} value={l.id}>{l.company_name}</option>
                  ))}
                </select>
              </div>

              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full p-3.5 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white focus:outline-none focus:border-[#4F6BFF]"
              />

              <div className="flex flex-wrap items-center justify-between gap-4">
                <span className="text-[11px] text-slate-500">
                  As chaves permanecem apenas no servidor (Configurações &gt; Variáveis).
                </span>
                <button
                  type="button"
                  disabled={executing}
                  onClick={handleExecute}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {executing ? 'Executando...' : `Executar ${execProvider === 'auto' ? 'IA' : PROVIDER_SHORT_LABELS[execProvider]}`}
                </button>
              </div>

              {toolsUsed.length > 0 && (
                <div className="p-3 rounded-lg bg-[#08090C] border border-white/[0.06] space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-300">Ferramentas acionadas</div>
                  {toolsUsed.map((t, idx) => (
                    <div key={idx} className="text-[11px] font-mono text-slate-400 flex justify-between gap-2">
                      <span className={t.ok ? 'text-emerald-400' : 'text-rose-400'}>{t.name}</span>
                      <span className="truncate">{t.summary}</span>
                    </div>
                  ))}
                </div>
              )}

              {resultText && (
                <div className="p-4 rounded-lg bg-[#08090C] border border-white/[0.08] space-y-2">
                  {resultMeta && (
                    <div className="text-[11px] font-mono text-slate-400">
                      Resposta gerada por <span className="text-[#8FA3FF]">{resultMeta.provider.toUpperCase()}</span> · {resultMeta.model}
                      {resultMeta.fallback_used ? ' (fallback automático)' : ''}
                    </div>
                  )}
                  <div className="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">{resultText}</div>
                </div>
              )}
            </div>

            {/* Configuração dos modelos e limites por provedor */}
            {editingProvider && (
              <form onSubmit={handleSaveProviderConfig} className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-base font-semibold text-white">Modelos e limites de execução</h2>
                  <div className="inline-flex p-1 rounded-lg bg-[#08090C] border border-white/[0.07]">
                    {providers.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setEditingProviderId(p.id)}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                          editingProvider.id === p.id ? 'bg-[#4F6BFF] text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {PROVIDER_SHORT_LABELS[p.provider]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">
                    Variável no servidor:{' '}
                    <span className="font-mono text-slate-200">{PROVIDER_ENV_HINTS[editingProvider.provider]}</span> ·{' '}
                    <span className={editingProvider.configured_on_server ? 'text-emerald-400' : 'text-amber-300'}>
                      {editingProvider.configured_on_server ? 'Chave configurada' : 'Chave pendente'}
                    </span>
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingProvider.is_active}
                      onChange={(e) => updateEditingProviderField('is_active', e.target.checked)}
                    />
                    Ativo para fallback e workers
                  </label>
                </div>

                <div className="grid sm:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <label className="text-slate-400">Modelo sugerido</label>
                    <select
                      value={(editingProvider.model_presets || []).includes(editingProvider.model) ? editingProvider.model : '__custom__'}
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          updateEditingProviderField('model', e.target.value);
                        }
                      }}
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-white"
                    >
                      {(editingProvider.model_presets || []).map((preset) => (
                        <option key={preset} value={preset}>
                          {preset}
                        </option>
                      ))}
                      <option value="__custom__">Personalizado</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400">Identificador do modelo</label>
                    <input
                      value={editingProvider.model}
                      onChange={(e) => updateEditingProviderField('model', e.target.value)}
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400">Máximo de tokens por resposta</label>
                    <input
                      type="number"
                      min={128}
                      max={8192}
                      value={editingProvider.max_tokens}
                      onChange={(e) => updateEditingProviderField('max_tokens', Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400">Nível de raciocínio</label>
                    <select
                      value={editingProvider.thinking_level}
                      onChange={(e) =>
                        updateEditingProviderField('thinking_level', e.target.value as AiProviderConfig['thinking_level'])
                      }
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-white"
                    >
                      <option value="minimal">Mínimo</option>
                      <option value="low">Baixo</option>
                      <option value="medium">Médio</option>
                      <option value="high">Alto</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400">Limite diário de tokens</label>
                    <input
                      type="number"
                      value={editingProvider.daily_token_limit}
                      onChange={(e) => updateEditingProviderField('daily_token_limit', Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400">Teto mensal estimado (R$)</label>
                    <input
                      type="number"
                      value={editingProvider.monthly_budget_brl}
                      onChange={(e) => updateEditingProviderField('monthly_budget_brl', Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={savingProvider}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-[#4F6BFF] disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingProvider ? 'Salvando...' : `Salvar ${PROVIDER_SHORT_LABELS[editingProvider.provider]}`}
                </button>
              </form>
            )}
          </section>

          {/* Cadastro comercial e personalidade */}
          {agent && (
            <form onSubmit={handleSaveAgent} className="lg:col-span-5 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4 h-fit">
              <h2 className="font-display text-base font-semibold text-white">Personalidade e tabela comercial</h2>
              <div className="space-y-1.5">
                <label className="text-xs text-slate-400">Nome do consultor virtual</label>
                <input
                  value={agent.name}
                  onChange={(e) => setAgent({ ...agent, name: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-slate-400">Personalidade</label>
                <textarea
                  rows={3}
                  value={agent.personality}
                  onChange={(e) => setAgent({ ...agent, personality: e.target.value })}
                  className="w-full p-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="space-y-1">
                  <label className="text-slate-400">Implantação (R$)</label>
                  <input type="number" step="0.01" value={agent.initial_price} onChange={(e) => setAgent({ ...agent, initial_price: Number(e.target.value) })} className="w-full h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-400">Hospedagem/mês (R$)</label>
                  <input type="number" step="0.01" value={agent.hosting_price} onChange={(e) => setAgent({ ...agent, hosting_price: Number(e.target.value) })} className="w-full h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-400">Domínio/ano (R$)</label>
                  <input type="number" step="0.01" value={agent.domain_price} onChange={(e) => setAgent({ ...agent, domain_price: Number(e.target.value) })} className="w-full h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-400">Manutenção opc. (R$)</label>
                  <input type="number" step="0.01" value={agent.maintenance_price} onChange={(e) => setAgent({ ...agent, maintenance_price: Number(e.target.value) })} className="w-full h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white" />
                </div>
              </div>
              <button type="submit" className="w-full h-10 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer">
                <Save className="w-3.5 h-3.5" />
                Salvar regras e preços
              </button>
            </form>
          )}
        </div>
      )}

      {tab === 'schedules' && dash && (
        <section className="rounded-xl bg-[#0E1117] border border-white/[0.07] overflow-hidden">
          <div className="p-5 border-b border-white/[0.07] flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">Agendamentos Google Cloud Scheduler</h2>
              <p className="text-xs text-slate-400">Fuso horário padrão: America/Sao_Paulo. Configure horários e pause rotinas quando necessário.</p>
            </div>
            <span className="text-xs font-mono text-slate-400">
              Auth worker: {dash.worker_auth_configured ? 'Configurado' : 'Pendente WORKER_AUTH_SECRET'}
            </span>
          </div>
          <div className="divide-y divide-white/[0.05]">
            {dash.schedules.map((s) => (
              <React.Fragment key={s.id}>
              <div className="p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-medium text-white">{s.label}</div>
                  <div className="text-xs text-slate-400 font-mono">
                    {s.worker_service} · {s.cron_expression} ({s.timezone}) · Janela contato: {s.allowed_contact_start}–{s.allowed_contact_end}
                  </div>
                  {s.last_run_at && (
                    <div className="text-[11px] text-slate-500 font-mono">
                      Última execução: {formatDateBR(s.last_run_at, true)}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-slate-300">{s.run_hour}</span>
                  <button type="button" onClick={() => handleEditSchedule(s)} className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#4F6BFF]/15 text-[#A9B8FF] hover:bg-[#4F6BFF]/25 cursor-pointer">Editar programação</button>
                  <button type="button" onClick={() => handleToggleSchedule(s)} className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    s.enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.06] text-slate-400'
                  }`}>{s.enabled ? 'Ativo' : 'Pausado'}</button>
                </div>
              </div>
              {editingScheduleId === s.id && scheduleDraft && (
                <form onSubmit={handleSaveSchedule} className="mx-5 mb-5 p-4 rounded-xl border border-[#4F6BFF]/30 bg-[#08090C] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div><h3 className="text-sm font-semibold text-white">Editar agendamento: {s.label}</h3><p className="text-[11px] text-slate-400">{scheduleDraft.worker_service === 'prospecting' ? 'No plano Hobby, a prospecção é chamada uma vez ao dia entre 09h e 10h (Brasília).' : `Horário configurado: ${scheduleDraft.run_hour} (${scheduleDraft.timezone}).`}</p></div>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={scheduleDraft.enabled} onChange={(e) => setScheduleDraft({ ...scheduleDraft, enabled: e.target.checked })} />Agendamento ativo</label>
                  </div>
                  <div className="space-y-2"><label className="block text-xs text-slate-400">Dias de execução</label>
                    <div className="flex flex-wrap gap-2">
                      { [['seg','Seg'],['ter','Ter'],['qua','Qua'],['qui','Qui'],['sex','Sex'],['sab','Sáb'],['dom','Dom']].map(([value,label]) => (
                        <label key={value} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.10] px-2.5 py-2 text-xs text-slate-200">
                          <input type="checkbox" checked={scheduleDraft.days_of_week.includes(value)} onChange={(e) => setScheduleDraft({ ...scheduleDraft, days_of_week: e.target.checked ? [...scheduleDraft.days_of_week, value] : scheduleDraft.days_of_week.filter((day) => day !== value) })} />{label}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <label className="space-y-1 text-xs text-slate-400">Horário de execução<input type="time" step={3600} disabled={scheduleDraft.worker_service === 'prospecting'} value={scheduleDraft.run_hour} onChange={(e) => setScheduleDraft({ ...scheduleDraft, run_hour: e.target.value })} className="w-full h-9 px-2.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-white disabled:text-slate-400" /></label>
                    <label className="space-y-1 text-xs text-slate-400">Leads por execução<input type="number" min={1} max={200} value={scheduleDraft.lead_limit} onChange={(e) => setScheduleDraft({ ...scheduleDraft, lead_limit: Number(e.target.value) })} className="w-full h-9 px-2.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-white" /></label>
                    <label className="space-y-1 text-xs text-slate-400">Execuções máximas/dia<input type="number" min={1} max={24} disabled={scheduleDraft.worker_service === 'prospecting'} value={scheduleDraft.max_daily_runs} onChange={(e) => setScheduleDraft({ ...scheduleDraft, max_daily_runs: Number(e.target.value) })} className="w-full h-9 px-2.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-white disabled:text-slate-400" /></label>
                    <label className="inline-flex items-center gap-2 self-end pb-2 text-xs text-slate-300"><input type="checkbox" checked={scheduleDraft.auto_pause_on_error} onChange={(e) => setScheduleDraft({ ...scheduleDraft, auto_pause_on_error: e.target.checked })} />Pausar automaticamente em erro</label>
                    <label className="space-y-1 text-xs text-slate-400">Início da janela de contato<input type="time" value={scheduleDraft.allowed_contact_start} onChange={(e) => setScheduleDraft({ ...scheduleDraft, allowed_contact_start: e.target.value })} className="w-full h-9 px-2.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-white" /></label>
                    <label className="space-y-1 text-xs text-slate-400">Fim da janela de contato<input type="time" value={scheduleDraft.allowed_contact_end} onChange={(e) => setScheduleDraft({ ...scheduleDraft, allowed_contact_end: e.target.value })} className="w-full h-9 px-2.5 rounded-lg bg-[#0E1117] border border-white/[0.10] text-white" /></label>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" onClick={() => { setEditingScheduleId(null); setScheduleDraft(null); }} className="px-3 py-2 rounded-lg text-xs text-slate-300 hover:bg-white/[0.06]">Cancelar</button>
                    <button type="submit" disabled={savingSchedule || scheduleDraft.days_of_week.length === 0} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-50 text-xs font-semibold text-white"><Save className="w-3.5 h-3.5" />{savingSchedule ? 'Salvando...' : 'Salvar programação'}</button>
                  </div>
                </form>
              )}
              </React.Fragment>
            ))}
          </div>
        </section>
      )}

      {tab === 'logs' && dash && (
        <div className="grid lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <h2 className="font-display text-base font-semibold text-white">Execuções de IA recentes</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-white/[0.06]">
                    <th className="pb-2">Data</th>
                    <th className="pb-2">Worker · Tarefa</th>
                    <th className="pb-2">Provedor / Modelo</th>
                    <th className="pb-2">Tools</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2 text-right">Custo est.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {dash.executions.length === 0 ? (
                    <tr><td colSpan={6} className="py-6 text-center text-slate-500">Nenhuma execução registrada ainda.</td></tr>
                  ) : (
                    dash.executions.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-2.5 font-mono text-slate-400">{formatDateBR(ex.created_at, true)}</td>
                        <td className="py-2.5 text-slate-200">{ex.worker_name} · {ex.task_type}</td>
                        <td className="py-2.5 font-mono text-slate-400">
                          {(ex.provider || 'gemini').toUpperCase()} · {ex.model}
                        </td>
                        <td className="py-2.5 font-mono text-slate-400">{ex.tools_called.length}</td>
                        <td className={`py-2.5 ${ex.status === 'sucesso' ? 'text-emerald-400' : 'text-rose-400'}`}>{ex.status}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-slate-200">{formatBRL(ex.estimated_cost_brl)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="lg:col-span-5 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-3">
            <h2 className="font-display text-base font-semibold text-white">Logs operacionais</h2>
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {dash.agent_logs.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">Sem logs registrados ainda.</p>
              ) : (
                dash.agent_logs.map((l) => (
                  <div key={l.id} className="p-3 rounded-lg bg-[#08090C] border border-white/[0.05] text-xs space-y-0.5">
                    <div className="flex justify-between gap-2 text-[11px] font-mono">
                      <span className={l.level === 'erro' ? 'text-rose-400' : l.level === 'aviso' ? 'text-amber-300' : 'text-[#8FA3FF]'}>{l.source}</span>
                      <span className="text-slate-500">{formatDateBR(l.created_at, true)}</span>
                    </div>
                    <div className="text-slate-300 leading-snug">{l.message}</div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
