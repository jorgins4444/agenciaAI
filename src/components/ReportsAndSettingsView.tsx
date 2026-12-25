import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Play, Save } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBRL, formatDateBR } from '../lib/formatters';
import { McpConfigPanel } from './McpConfigPanel';
import { RuntimeConfigPanel } from './RuntimeConfigPanel';
import type {
  ActivityLog,
  AutomationTask,
  IntegrationStatus,
  SchedulerSettings,
  UserProfile,
} from '../types/domain';

interface ReportsData {
  by_niche: Array<{ name: string; total: number }>;
  by_city: Array<{ name: string; total: number }>;
  ai_cost_total_brl: number;
  ai_calls_count: number;
  total_revenue_brl: number;
  pending_revenue_brl: number;
  consent_rate_pct: number;
}

export const ReportsView: React.FC = () => {
  const [data, setData] = useState<ReportsData | null>(null);

  useEffect(() => {
    apiRequest<ReportsData>('/api/reports').then(setData).catch(() => {});
  }, []);

  if (!data) {
    return <div className="text-xs text-slate-500">Carregando relatórios...</div>;
  }

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white">Relatórios</h1>
        <p className="text-sm text-slate-400">
          Indicadores consolidados de captação, conformidade de consentimento, custos de IA e receita.
        </p>
      </div>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
          <div className="text-xs text-slate-400">Receita confirmada</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">{formatBRL(data.total_revenue_brl)}</div>
        </div>
        <div className="p-5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
          <div className="text-xs text-slate-400">Receita em aberto</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-amber-300 mt-1">{formatBRL(data.pending_revenue_brl)}</div>
        </div>
        <div className="p-5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
          <div className="text-xs text-slate-400">Taxa de consentimento</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-400 mt-1">{data.consent_rate_pct}%</div>
        </div>
        <div className="p-5 rounded-xl bg-[#0E1117] border border-white/[0.07]">
          <div className="text-xs text-slate-400">Custo IA ({data.ai_calls_count} chamadas)</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">{formatBRL(data.ai_cost_total_brl)}</div>
        </div>
      </section>

      <section className="grid lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
          <h2 className="font-display text-base font-semibold text-white">Leads por nicho</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.by_niche}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="name" stroke="#94A3B8" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={{ backgroundColor: '#131720', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="total" fill="#4F6BFF" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
          <h2 className="font-display text-base font-semibold text-white">Leads por cidade</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.by_city}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="name" stroke="#94A3B8" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={{ backgroundColor: '#131720', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="total" fill="#7C5CFF" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
    </div>
  );
};

export const SettingsView: React.FC = () => {
  const [tasks, setTasks] = useState<AutomationTask[]>([]);
  const [scheduler, setScheduler] = useState<SchedulerSettings | null>(null);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [agencyName, setAgencyName] = useState('Agência Digital IA');
  const currentDefaultDemoBase =
    typeof window !== 'undefined' ? `${window.location.origin}/demonstracao` : '/demonstracao';
  const [demoDomain, setDemoDomain] = useState(currentDefaultDemoBase);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadAll = () => {
    Promise.all([
      apiRequest<{
        tasks: AutomationTask[];
        scheduler: SchedulerSettings;
        activity_logs: ActivityLog[];
        system_settings: { agency_name: string; default_demo_domain: string };
        integrations: IntegrationStatus;
      }>('/api/automation'),
      apiRequest<{ users: UserProfile[] }>('/api/users'),
    ])
      .then(([a, u]) => {
        setTasks(a.tasks);
        setScheduler(a.scheduler);
        setLogs(a.activity_logs);
        setIntegrations(a.integrations);
        setAgencyName(a.system_settings.agency_name);
        const rawDemo = (a.system_settings.default_demo_domain || '').trim();
        const isLegacy = /^https?:\/\/(demo\.)?suaagencia\.com\.br/i.test(rawDemo) || /^(demo\.)?suaagencia\.com\.br/i.test(rawDemo);
        setDemoDomain(!rawDemo || isLegacy ? currentDefaultDemoBase : rawDemo);
        setUsers(u.users);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadAll();
  }, []);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ agency_name: agencyName, default_demo_domain: demoDomain }),
    });
    setFeedback('Configurações salvas.');
    loadAll();
  };

  const toggleScheduler = async () => {
    if (!scheduler) return;
    await apiRequest('/api/automation/scheduler', {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !scheduler.enabled }),
    });
    loadAll();
  };

  const runTask = async (id: string) => {
    await apiRequest(`/api/automation/tasks/${id}/run`, { method: 'POST' });
    loadAll();
  };

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
          Configurações e automação 24 horas
        </h1>
        <p className="text-sm text-slate-400">
          Saúde da operação, agendador persistente, fila de tarefas, equipe e instruções de conexão com Supabase e Hostinger.
        </p>
      </div>

      {feedback && <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">{feedback}</div>}

      {/* Painel de saúde */}
      {integrations && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-xs text-slate-400">Backend</div>
            <div className="text-sm font-semibold text-emerald-400 mt-1">Ativo</div>
          </div>
          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-xs text-slate-400">Banco de dados</div>
            <div className={`text-sm font-semibold mt-1 ${integrations.supabase_configured ? 'text-emerald-400' : 'text-amber-300'}`}>
              {integrations.supabase_configured ? 'Supabase conectado' : 'Local persistente'}
            </div>
          </div>
          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-xs text-slate-400">Provedor de IA</div>
            <div className={`text-sm font-semibold mt-1 ${integrations.gemini_configured ? 'text-emerald-400' : 'text-amber-300'}`}>
              {integrations.gemini_configured ? 'Gemini disponível' : 'Chave pendente'}
            </div>
          </div>
          <div className="p-4 rounded-xl bg-[#0E1117] border border-white/[0.07]">
            <div className="text-xs text-slate-400">Fila de tarefas</div>
            <div className="font-mono tabular-nums text-sm font-semibold text-white mt-1">
              {tasks.filter((t) => t.status === 'pendente').length} pendentes
            </div>
          </div>
        </section>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <form onSubmit={saveSettings} className="lg:col-span-6 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
          <h2 className="font-display text-base font-semibold text-white">Parâmetros da agência</h2>
          <div className="space-y-1.5">
            <label className="text-xs text-slate-400">Nome comercial</label>
            <input value={agencyName} onChange={(e) => setAgencyName(e.target.value)} className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] text-sm text-white" />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs text-slate-400">Domínio padrão das demonstrações</label>
              <button
                type="button"
                onClick={() => setDemoDomain(currentDefaultDemoBase)}
                className="text-[11px] text-[#8FA3FF] hover:text-white cursor-pointer"
              >
                Usar domínio atual (/demonstracao)
              </button>
            </div>
            <input
              value={demoDomain}
              onChange={(e) => setDemoDomain(e.target.value)}
              placeholder={currentDefaultDemoBase}
              className="w-full h-10 px-3 rounded-lg bg-[#08090C] border border-white/[0.10] font-mono text-sm text-white"
            />
            <div className="text-[11px] text-slate-500 break-all">
              Padrão dos novos links: <span className="font-mono text-slate-300">{`${(demoDomain || currentDefaultDemoBase).replace(/\/+$/, '')}/nome-do-cliente`}</span>
            </div>
          </div>
          <div className="text-xs text-slate-500">
            Fuso horário: <span className="font-mono text-slate-300">America/Sao_Paulo</span> · Moeda: <span className="font-mono text-slate-300">BRL (R$)</span>
          </div>
          <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold cursor-pointer">
            <Save className="w-3.5 h-3.5" />
            Salvar parâmetros
          </button>
        </form>

        {scheduler && (
          <div className="lg:col-span-6 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">Agendador contínuo</h2>
              <button
                type="button"
                onClick={toggleScheduler}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  scheduler.enabled ? 'bg-amber-500/20 text-amber-200' : 'bg-[#4F6BFF] text-white'
                }`}
              >
                {scheduler.enabled ? 'Pausar agendador' : 'Ativar agendador'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs text-slate-400">
              <div>Janela: <span className="font-mono text-slate-200">{scheduler.start_hour} – {scheduler.end_hour}</span></div>
              <div>Limite diário: <span className="font-mono text-slate-200">{scheduler.daily_limit} tarefas</span></div>
              <div className="col-span-2">Dias: <span className="text-slate-200">{scheduler.days.join(', ')}</span></div>
              <div className="col-span-2 text-slate-500">{scheduler.service_hours_note}</div>
            </div>
          </div>
        )}
      </div>

      <McpConfigPanel />

      <RuntimeConfigPanel />

      {/* Tarefas da fila */}
      <section className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
        <h2 className="font-display text-base font-semibold text-white">Fila persistente de tarefas</h2>
        <div className="divide-y divide-white/[0.05]">
          {tasks.map((t) => (
            <div key={t.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-medium text-white">{t.label}</div>
                <div className="text-slate-500 font-mono tabular-nums">
                  {t.task_type} · tentativas {t.attempts}/{t.max_attempts} · status: {t.status}
                </div>
              </div>
              <button
                type="button"
                onClick={() => runTask(t.id)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-slate-200 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                Executar agora
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Equipe e Logs */}
      <div className="grid lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-3">
          <h2 className="font-display text-base font-semibold text-white">Equipe e permissões</h2>
          <div className="divide-y divide-white/[0.05]">
            {users.map((u) => (
              <div key={u.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-medium text-white">{u.full_name}</div>
                  <div className="text-slate-500">{u.email}</div>
                </div>
                <span className="text-slate-300 capitalize">{u.role.replace('_', ' ')}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-7 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-3">
          <h2 className="font-display text-base font-semibold text-white">Logs administrativos</h2>
          <div className="divide-y divide-white/[0.05] max-h-64 overflow-y-auto">
            {logs.slice(0, 12).map((act) => (
              <div key={act.id} className="py-2 text-xs">
                <div className="text-slate-200">{act.description}</div>
                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {formatDateBR(act.created_at, true)} · {act.actor}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
