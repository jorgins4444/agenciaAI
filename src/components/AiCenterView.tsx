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
  AiAgentExecution,
  AiAgentLog,
  AiAgentSchedule,
  AiProviderConfig,
  Lead,
  ToolCallRecord,
} from '../types/domain';

interface AiDashboardData {
  agent_active: boolean;
  scheduler_enabled: boolean;
  model: string;
  gemini_configured: boolean;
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

export const AiCenterView: React.FC = () => {
  const [tab, setTab] = useState<'overview' | 'schedules' | 'logs'>('overview');
  const [dash, setDash] = useState<AiDashboardData | null>(null);
  const [geminiCfg, setGeminiCfg] = useState<AiProviderConfig | null>(null);
  const [agent, setAgent] = useState<AiAgentConfig | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);

  const [taskType, setTaskType] = useState('teste_ferramentas');
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [enableTools, setEnableTools] = useState(true);
  const [prompt, setPrompt] = useState(
    'Consulte os preços oficiais do sistema e gere um resumo comercial curto para apresentar ao lead selecionado.',
  );
  const [resultText, setResultText] = useState<string | null>(null);
  const [toolsUsed, setToolsUsed] = useState<ToolCallRecord[]>([]);
  const [executing, setExecuting] = useState(false);
  const [runningWorker, setRunningWorker] = useState(false);
  const [selectedWorker, setSelectedWorker] = useState<'qualification' | 'prospecting' | 'demos' | 'sales_whatsapp' | 'follow_ups' | 'reports'>('qualification');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadData = () => {
    Promise.all([
      apiRequest<AiDashboardData>('/api/ai/dashboard'),
      apiRequest<{ providers: AiProviderConfig[]; agent: AiAgentConfig }>('/api/ai/config'),
      apiRequest<{ leads: Lead[] }>('/api/leads'),
    ])
      .then(([d, cfg, l]) => {
        setDash(d);
        setGeminiCfg(cfg.providers[0] || null);
        setAgent(cfg.agent);
        setLeads(l.leads);
        if (!selectedLeadId && l.leads.length > 0) setSelectedLeadId(l.leads[0].id);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro ao carregar Central Gemini.'));
  };

  useEffect(() => {
    loadData();
  }, []);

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
      setFeedback(next ? 'Agente Gemini ativado.' : 'Agente Gemini pausado.');
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao alternar agente.');
    }
  };

  const handleRunWorkerNow = async () => {
    setError(null);
    setFeedback(null);
    setRunningWorker(true);
    try {
      const res = await apiRequest<{ status: string; summary: string }>('/api/ai/run-now', {
        method: 'POST',
        body: JSON.stringify({ worker: selectedWorker }),
      });
      setFeedback(`Worker "${selectedWorker}" (${res.status}): ${res.summary}`);
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao executar worker.');
    } finally {
      setRunningWorker(false);
    }
  };

  const handleSaveGeminiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!geminiCfg) return;
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/ai/providers/${geminiCfg.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          model: geminiCfg.model,
          daily_token_limit: Number(geminiCfg.daily_token_limit),
          monthly_budget_brl: Number(geminiCfg.monthly_budget_brl),
          thinking_level: geminiCfg.thinking_level,
        }),
      });
      setFeedback('Modelo e limites do Google Gemini salvos.');
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar limites.');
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
    setToolsUsed([]);
    setExecuting(true);
    try {
      const res = await apiRequest<{ text: string; tools_called?: ToolCallRecord[] }>('/api/ai/execute', {
        method: 'POST',
        body: JSON.stringify({
          task_type: taskType,
          prompt,
          enable_tools: enableTools,
          ...(selectedLeadId ? { lead_id: selectedLeadId } : {}),
        }),
      });
      setResultText(res.text);
      setToolsUsed(res.tools_called || []);
      loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha na execução do Gemini.');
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

  const handleUpdateScheduleHour = async (sched: AiAgentSchedule, run_hour: string) => {
    await apiRequest(`/api/ai/schedules/${sched.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ run_hour }),
    });
    loadData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            Central de IA — Google Gemini
          </h1>
          <p className="text-sm text-slate-400">
            Cérebro único da plataforma (Anthropic removida), com 16 ferramentas Function Calling, workers Cloud Run e agendamentos em America/Sao_Paulo.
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
            <option value="prospecting">Worker: Prospecção Tavily</option>
            <option value="demos">Worker: Demonstrações</option>
            <option value="sales_whatsapp">Worker: WhatsApp</option>
            <option value="follow_ups">Worker: Follow-ups</option>
            <option value="reports">Worker: Relatórios</option>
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

      {/* Painel de métricas reais */}
      {dash && (
        <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
          {[
            { label: 'Estado do agente', value: dash.agent_active ? 'Ativo' : 'Pausado', accent: dash.agent_active ? 'text-emerald-400' : 'text-amber-300' },
            { label: 'Modelo Gemini', value: dash.model, accent: 'text-white font-mono text-xs' },
            { label: 'Status da API', value: dash.gemini_configured ? 'Conectada' : 'Chave pendente', accent: dash.gemini_configured ? 'text-emerald-400' : 'text-rose-300' },
            { label: 'Última execução', value: dash.last_execution_at ? formatDateBR(dash.last_execution_at, true) : 'Nenhuma', accent: 'text-slate-200 font-mono text-xs' },
            { label: 'Próxima rotina', value: dash.next_execution_label || 'Pausado', accent: 'text-slate-200 font-mono text-xs' },
            { label: 'Handoffs abertos', value: String(dash.open_handoffs), accent: dash.open_handoffs > 0 ? 'text-amber-300' : 'text-white' },
            { label: 'Tarefas pendentes', value: `${dash.metrics.tasks_pending} / ${dash.metrics.tasks_in_progress}`, accent: 'text-white' },
            { label: 'Concluídas / Erros', value: `${dash.metrics.tasks_done} / ${dash.metrics.tasks_error}`, accent: 'text-white' },
            { label: 'Leads / Conversas', value: `${dash.metrics.leads_researched} / ${dash.metrics.conversations_handled}`, accent: 'text-white' },
            { label: 'Msgs / Propostas', value: `${dash.metrics.messages_sent} / ${dash.metrics.proposals_generated}`, accent: 'text-white' },
            { label: 'Vendas pagas', value: String(dash.metrics.completed_sales), accent: 'text-emerald-400' },
            { label: 'Tokens / Custo est.', value: `${dash.metrics.tokens_estimated_total.toLocaleString('pt-BR')} · ${formatBRL(dash.metrics.estimated_cost_brl)}`, accent: 'text-slate-200 text-xs' },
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
          { id: 'overview', label: 'Execução e regras', icon: BrainCircuit },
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
            {/* Console de teste real com Function Calling */}
            <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[#6D85FF]" />
                  <h2 className="font-display text-base font-semibold text-white">Executar agente Gemini com ferramentas</h2>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                  <input type="checkbox" checked={enableTools} onChange={(e) => setEnableTools(e.target.checked)} />
                  Function Calling (16 tools)
                </label>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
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

              <div className="flex items-center justify-between gap-4">
                <span className="text-[11px] text-slate-500">
                  A chave permanece apenas no servidor (Settings &gt; Secrets).
                </span>
                <button
                  type="button"
                  disabled={executing}
                  onClick={handleExecute}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {executing ? 'Executando...' : 'Executar Gemini'}
                </button>
              </div>

              {toolsUsed.length > 0 && (
                <div className="p-3 rounded-lg bg-[#08090C] border border-white/[0.06] space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-300">Ferramentas acionadas pelo Gemini</div>
                  {toolsUsed.map((t, idx) => (
                    <div key={idx} className="text-[11px] font-mono text-slate-400 flex justify-between gap-2">
                      <span className={t.ok ? 'text-emerald-400' : 'text-rose-400'}>{t.name}</span>
                      <span className="truncate">{t.summary}</span>
                    </div>
                  ))}
                </div>
              )}

              {resultText && (
                <div className="p-4 rounded-lg bg-[#08090C] border border-white/[0.08] text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {resultText}
                </div>
              )}
            </div>

            {/* Configuração de modelo e limites Gemini */}
            {geminiCfg && (
              <form onSubmit={handleSaveGeminiConfig} className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
                <h2 className="font-display text-base font-semibold text-white">Modelo e limites de execução</h2>
                <div className="grid sm:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <label className="text-slate-400">Modelo Gemini (configurável)</label>
                    <input
                      value={geminiCfg.model}
                      onChange={(e) => setGeminiCfg({ ...geminiCfg, model: e.target.value })}
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400">Nível de raciocínio</label>
                    <select
                      value={geminiCfg.thinking_level}
                      onChange={(e) => setGeminiCfg({ ...geminiCfg, thinking_level: e.target.value as AiProviderConfig['thinking_level'] })}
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
                      value={geminiCfg.daily_token_limit}
                      onChange={(e) => setGeminiCfg({ ...geminiCfg, daily_token_limit: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400">Teto mensal estimado (R$)</label>
                    <input
                      type="number"
                      value={geminiCfg.monthly_budget_brl}
                      onChange={(e) => setGeminiCfg({ ...geminiCfg, monthly_budget_brl: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono tabular-nums text-white"
                    />
                  </div>
                </div>
                <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-[#4F6BFF] text-xs font-medium text-white cursor-pointer">
                  <Save className="w-3.5 h-3.5" />
                  Salvar limites Gemini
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
              <div key={s.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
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
                <div className="flex items-center gap-3">
                  <input
                    type="time"
                    value={s.run_hour}
                    onChange={(e) => handleUpdateScheduleHour(s, e.target.value)}
                    className="h-9 px-2.5 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => handleToggleSchedule(s)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      s.enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.06] text-slate-400'
                    }`}
                  >
                    {s.enabled ? 'Ativo' : 'Pausado'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'logs' && dash && (
        <div className="grid lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <h2 className="font-display text-base font-semibold text-white">Execuções Gemini recentes</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-white/[0.06]">
                    <th className="pb-2">Data</th>
                    <th className="pb-2">Worker · Tarefa</th>
                    <th className="pb-2">Tools</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2 text-right">Custo est.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {dash.executions.length === 0 ? (
                    <tr><td colSpan={5} className="py-6 text-center text-slate-500">Nenhuma execução registrada ainda.</td></tr>
                  ) : (
                    dash.executions.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-2.5 font-mono text-slate-400">{formatDateBR(ex.created_at, true)}</td>
                        <td className="py-2.5 text-slate-200">{ex.worker_name} · {ex.task_type}</td>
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
