import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { LEAD_STATUS_LABELS, formatBRL, formatDateBR } from '../lib/formatters';
import type { DashboardPayload, NavSectionId } from '../types/domain';

interface OverviewViewProps {
  data: DashboardPayload | null;
  loading: boolean;
  refreshing?: boolean;
  lastUpdatedAt?: Date | null;
  onRefresh?: () => void;
  onNavigate: (section: NavSectionId) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  data,
  loading,
  refreshing = false,
  lastUpdatedAt = null,
  onRefresh,
  onNavigate,
}) => {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-xl bg-[#0E1117] border border-white/[0.06] animate-pulse" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-[#0E1117] border border-white/[0.06] animate-pulse" />
      </div>
    );
  }
  if (!data) {
    return null;
  }

  const m = data.metrics;
  const kpis = [
    { label: 'Total de leads', value: String(m.total_leads), helper: 'Ativos no CRM' },
    { label: 'Leads qualificados', value: String(m.qualified_leads), helper: 'Aptos para análise' },
    { label: 'Demonstrações criadas', value: String(m.demos_created), helper: 'Páginas não indexadas' },
    { label: 'Conversas autorizadas', value: String(m.authorized_conversations), helper: 'Consentimento ativo' },
    { label: 'Negociações em andamento', value: String(m.active_negotiations), helper: 'Proposta ou conversa' },
    { label: 'Vendas realizadas', value: String(m.completed_sales), helper: 'Confirmadas' },
    { label: 'Faturamento', value: formatBRL(m.revenue_brl), helper: 'Pedidos pagos' },
    { label: 'Taxa de conversão', value: `${m.conversion_rate_pct}%`, helper: 'Leads → Vendas' },
  ];

  const integrations = [
    {
      name: 'Banco de dados',
      detail: data.integrations.supabase_configured
        ? 'Supabase PostgreSQL conectado'
        : 'Modo local persistente (aguardando SUPABASE_URL)',
      ok: data.integrations.supabase_configured,
    },
    {
      name: 'Google Gemini (Central)',
      detail: data.integrations.gemini_configured
        ? `Ativo · ${data.integrations.gemini_model || 'gemini-helium'}`
        : 'Aguardando GEMINI_API_KEY',
      ok: data.integrations.gemini_configured,
    },
    {
      name: 'GLM Z.AI (Prospecção)',
      detail: data.integrations.zai_configured
        ? `Ativo · ${data.integrations.zai_model || 'glm-4.5-air'} · ${data.integrations.zai_search_engine || 'search-prime'}`
        : 'Aguardando ZAI_API_KEY',
      ok: Boolean(data.integrations.zai_configured),
    },
    {
      name: 'WhatsApp Cloud API (Meta)',
      detail: data.integrations.whatsapp_configured
        ? data.integrations.whatsapp_webhook_configured
          ? 'API e Webhook HMAC ativos'
          : 'Credenciais vinculadas (webhook pendente)'
        : 'Aguardando credenciais Meta',
      ok: data.integrations.whatsapp_configured,
    },
    {
      name: 'Workers Cloud Run',
      detail: data.integrations.worker_auth_configured
        ? 'Autenticação entre serviços ativa'
        : 'Aguardando WORKER_AUTH_SECRET',
      ok: data.integrations.worker_auth_configured,
    },
    {
      name: 'Webhook de pagamentos',
      detail: data.integrations.payment_webhook_configured ? 'Validação HMAC ativa' : 'Aguardando PAYMENT_WEBHOOK_SECRET',
      ok: data.integrations.payment_webhook_configured,
    },
    {
      name: 'Hostinger SFTP',
      detail: data.integrations.hostinger_sftp_configured ? 'Adaptador SFTP configurado' : 'Publicação manual disponível',
      ok: data.integrations.hostinger_sftp_configured,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Cabeçalho enxuto */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            Panorama comercial
          </h1>
          <p className="text-sm text-slate-400">
            Resumo consolidado de oportunidades, demonstrações, autorizações e receita em R$.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
            <span>
              Tempo real
              {lastUpdatedAt
                ? ` · ${lastUpdatedAt.toLocaleTimeString('pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}`
                : ''}
            </span>
          </div>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              title="Atualizar agora"
              aria-label="Atualizar agora"
              className="inline-flex items-center justify-center p-2 rounded-lg border border-white/[0.08] bg-[#0E1117] hover:bg-white/[0.06] text-slate-300 hover:text-white transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('leads')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F59E6] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            Abrir CRM de leads
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 8 cards solicitados — superfície plana com divisórias discretas */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((item) => (
          <div
            key={item.label}
            className="p-5 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-2"
          >
            <div className="text-xs text-slate-400">{item.label}</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-white tracking-tight">
              {item.value}
            </div>
            <div className="text-[11px] text-slate-500">{item.helper}</div>
          </div>
        ))}
      </section>

      {/* Gráficos: evolução de vendas e funil comercial */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-white">Evolução das vendas</h2>
              <p className="text-xs text-slate-500">Faturamento mensal consolidado (R$)</p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-400">Jul – Dez</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.sales_series} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#4F6BFF" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#4F6BFF" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="label" stroke="#64748B" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748B" fontSize={12} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#131720',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  formatter={(value: unknown) => [formatBRL(Number(value)), 'Faturamento']}
                />
                <Area
                  type="monotone"
                  dataKey="faturamento"
                  stroke="#4F6BFF"
                  strokeWidth={2}
                  fill="url(#revGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-white">Funil comercial</h2>
            <p className="text-xs text-slate-500">Distribuição por etapa do processo</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.funnel}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 20, bottom: 0 }}
              >
                <CartesianGrid stroke="rgba(255,255,255,0.05)" horizontal={false} />
                <XAxis type="number" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis
                  type="category"
                  dataKey="stage"
                  stroke="#94A3B8"
                  fontSize={11}
                  width={116}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#131720',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar
                  dataKey="count"
                  name="Registros"
                  fill="#7C5CFF"
                  radius={[0, 4, 4, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Últimos leads + Atividades recentes + Status das integrações */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-white">Últimos leads cadastrados</h2>
            <button
              type="button"
              onClick={() => onNavigate('leads')}
              className="text-xs text-[#8EA2FF] hover:text-white cursor-pointer"
            >
              Ver todos
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-white/[0.06]">
                  <th className="pb-2.5 font-medium">Empresa</th>
                  <th className="pb-2.5 font-medium">Nicho · Cidade</th>
                  <th className="pb-2.5 font-medium">Etapa</th>
                  <th className="pb-2.5 font-medium text-right">Pontuação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {data.latest_leads.map((lead) => (
                  <tr key={lead.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3 pr-3 font-medium text-slate-100">{lead.company_name}</td>
                    <td className="py-3 pr-3 text-xs text-slate-400">
                      {lead.niche} · {lead.city}/{lead.state}
                    </td>
                    <td className="py-3 pr-3 text-xs text-slate-300">
                      {LEAD_STATUS_LABELS[lead.status]}
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums text-xs text-slate-200">
                      {lead.opportunity_score}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-6">
          <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-4">
            <h2 className="font-display text-base font-semibold text-white">Serviços e integrações</h2>
            <div className="divide-y divide-white/[0.05]">
              {integrations.map((intg) => (
                <div key={intg.name} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-200">{intg.name}</div>
                    <div className="text-[11px] text-slate-500 truncate">{intg.detail}</div>
                  </div>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      intg.ok ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {intg.ok ? 'Configurado' : 'Pendente'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="p-6 rounded-xl bg-[#0E1117] border border-white/[0.07] space-y-3">
            <h2 className="font-display text-base font-semibold text-white">Atividades recentes</h2>
            <div className="divide-y divide-white/[0.05]">
              {data.recent_activities.slice(0, 4).map((act) => (
                <div key={act.id} className="py-2.5 space-y-0.5">
                  <div className="text-xs text-slate-200 leading-snug">{act.description}</div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {formatDateBR(act.created_at, true)} · {act.actor}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
