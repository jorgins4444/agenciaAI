import crypto from 'node:crypto';
import type { AutomationTask } from '../src/types/domain.ts';
import { DEFAULT_COMPANY_ID, computeOpportunityScore, loadDb, logActivity, persistDb } from './store.ts';
import { executeAiRequest, hasAnyConfiguredAiProvider, isProviderConfigured, type AiProviderSelection } from './aiProvider.ts';
import { enqueueZaiJob } from './zaiService.ts';
import { sendWhatsAppMessage } from './whatsappService.ts';
import { runProspectingAgentCycle } from './prospectingAgent.ts';
import { loadProspectingConfigFromSupabase, recordProspectingRun } from './prospectingConfig.ts';

export type WorkerServiceName =
  | 'prospecting'
  | 'qualification'
  | 'demos'
  | 'sales_whatsapp'
  | 'follow_ups'
  | 'reports';

const activeWorkers = new Set<string>();

export function enqueuePersistentTask(params: {
  companyId?: string;
  worker: WorkerServiceName;
  taskType: string;
  label: string;
  idempotencyKey?: string;
}): { task: AutomationTask; deduplicated: boolean } {
  const db = loadDb();
  const key = params.idempotencyKey || `${params.worker}:${params.taskType}:${new Date().toISOString().slice(0, 13)}`;
  const existing = db.tasks.find((t) => t.label === params.label && t.status === 'pendente');
  if (existing && !params.idempotencyKey) {
    return { task: existing, deduplicated: true };
  }
  const task: AutomationTask = {
    id: `task-${crypto.randomUUID().slice(0, 8)}`,
    task_type: params.taskType,
    label: params.label,
    status: 'pendente',
    attempts: 0,
    max_attempts: 3,
    next_run_at: new Date().toISOString(),
    last_error: null,
    created_at: new Date().toISOString(),
  };
  db.tasks.unshift(task);
  if (!db.ai_agent_logs) db.ai_agent_logs = [];
  db.ai_agent_logs.unshift({
    id: `aglog-${crypto.randomUUID().slice(0, 8)}`,
    company_id: params.companyId || DEFAULT_COMPANY_ID,
    level: 'info',
    source: params.worker,
    message: `Tarefa enfileirada (${key}): ${params.label}`,
    created_at: task.created_at,
  });
  persistDb();
  return { task, deduplicated: false };
}

export async function runWorkerCycle(
  worker: WorkerServiceName,
  companyId: string = DEFAULT_COMPANY_ID,
  actor = 'Cloud Run Worker',
  provider: AiProviderSelection = 'auto',
): Promise<{ worker: WorkerServiceName; status: string; summary: string; details: Record<string, unknown> }> {
  if (activeWorkers.has(`${companyId}:${worker}`)) {
    return {
      worker,
      status: 'em_execucao',
      summary: 'Worker já está processando um ciclo neste momento (concorrência protegida).',
      details: {},
    };
  }

  const db = loadDb();
  if (worker === 'prospecting') {
    const persistedConfig = await loadProspectingConfigFromSupabase(companyId);
    companyId = persistedConfig.companyId;
  }
  if (!db.scheduler.enabled && actor === 'Cloud Scheduler' && worker !== 'prospecting') {
    return {
      worker,
      status: 'pausado',
      summary: 'Automação pausada pelo administrador.',
      details: {},
    };
  }

  activeWorkers.add(`${companyId}:${worker}`);
  const now = new Date().toISOString();
  let finalStatus = 'concluido';
  let finalSummary = '';
  const startedAt = Date.now();

  try {
    let summary = '';
    const details: Record<string, unknown> = {};

    switch (worker) {
      case 'prospecting': {
        const sched = (db.ai_agent_schedules || []).find((s) => s.company_id === companyId && s.worker_service === 'prospecting')
          || (db.ai_agent_schedules || []).find((s) => s.worker_service === 'prospecting');
        const teamAgent = (db.ai_team_agents || []).find((agent) => agent.company_id === companyId && agent.slug === 'jorge-prospeccao');
        if (actor === 'Cloud Scheduler' && (!teamAgent?.enabled || !sched?.enabled)) {
          finalStatus = 'pausado';
          summary = 'Jorge — Prospecção está pausado. Ative o agente e o agendamento na Central de IA para permitir execuções automáticas.';
          details.agent_enabled = Boolean(teamAgent?.enabled);
          details.schedule_enabled = Boolean(sched?.enabled);
          break;
        }
        const result = await runProspectingAgentCycle(companyId, actor);
        finalStatus = result.status;
        summary = result.summary;
        Object.assign(details, result.details, { agent: 'jorge-prospeccao' });
        if (sched) sched.last_run_at = now;
        break;
      }

      case 'qualification': {
        const activeLeads = db.leads.filter((l) => !l.deleted_at && (l.company_id || DEFAULT_COMPANY_ID) === companyId);
        let updated = 0;
        for (const lead of activeLeads) {
          const scored = computeOpportunityScore(lead);
          lead.opportunity_score = scored.score;
          lead.score_explanation = scored.explanation;
          updated += 1;
        }
        summary = `${updated} leads reavaliados e pontuados.`;
        details.updated_leads = updated;
        const canUseAi = provider === 'auto' ? hasAnyConfiguredAiProvider() : isProviderConfigured(provider);
        if (canUseAi && activeLeads.length > 0) {
          const topLeads = [...activeLeads]
            .sort((a, b) => b.opportunity_score - a.opportunity_score)
            .slice(0, 5)
            .map((l) => `${l.company_name} (${l.niche}, ${l.city}/${l.state}, score ${l.opportunity_score})`)
            .join('; ');
          try {
            const aiRes = await executeAiRequest({
              companyId,
              provider,
              workerName: 'qualification',
              taskType: 'qualificacao_lote',
              prompt: `Analise brevemente os 5 leads mais promissores abaixo e sugira 1 prioridade de abordagem para cada (máx. 6 linhas): ${topLeads}`,
              enableTools: false,
              actor,
            });
            summary = `${updated} leads pontuados + análise gerada via ${aiRes.provider.toUpperCase()} (${aiRes.model}).`;
            details.provider = aiRes.provider;
            details.model = aiRes.model;
            details.ai_summary = aiRes.text;
          } catch (err) {
            details.ai_warning = err instanceof Error ? err.message : String(err);
          }
        }
        const sched = (db.ai_agent_schedules || []).find((s) => s.worker_service === 'qualification');
        if (sched) sched.last_run_at = now;
        break;
      }

      case 'demos': {
        const nowMs = Date.now();
        let expired = 0;
        for (const d of db.demonstrations) {
          if (d.status !== 'aprovada' && d.status !== 'expirada' && new Date(d.expires_at).getTime() < nowMs) {
            d.status = 'expirada';
            expired += 1;
          }
        }
        summary = `Ciclo de demonstrações concluído (${expired} expiradas atualizadas).`;
        details.expired_demos = expired;
        const sched = (db.ai_agent_schedules || []).find((s) => s.worker_service === 'demos');
        if (sched) sched.last_run_at = now;
        break;
      }

      case 'follow_ups': {
        const followUps = db.sales_follow_ups || [];
        let processed = 0;
        let blocked = 0;
        for (const fu of followUps) {
          if (fu.company_id !== companyId || fu.status !== 'agendado') continue;
          if (new Date(fu.scheduled_for).getTime() > Date.now()) continue;
          if (!fu.conversation_id) {
            fu.status = 'bloqueado_conformidade';
            fu.block_reason = 'Conversa vinculada inexistente para disparo.';
            blocked += 1;
            continue;
          }
          const conv = db.conversations.find((c) => c.id === fu.conversation_id && (c.company_id || DEFAULT_COMPANY_ID) === companyId);
          if (!conv || conv.consent_status !== 'autorizado' || conv.status === 'opt_out') {
            fu.status = 'bloqueado_conformidade';
            fu.block_reason = 'Contato sem autorização ativa ou em opt-out.';
            blocked += 1;
            continue;
          }
          const sendRes = await sendWhatsAppMessage({
            companyId,
            conversationId: conv.id,
            senderType: 'ai_agent',
            messageType: fu.template_name ? 'template' : 'text',
            templateName: fu.template_name,
            body: fu.message_hint || 'Olá! Passando para acompanhar nossa conversa comercial. Fico à disposição.',
          });
          if (sendRes.ok && sendRes.external_api_sent) {
            fu.status = 'enviado';
            fu.executed_at = now;
            processed += 1;
          } else {
            fu.status = sendRes.delivery_status === 'bloqueada' ? 'bloqueado_conformidade' : 'falha';
            fu.block_reason = sendRes.error || 'Falha ou credenciais Meta ausentes.';
            blocked += 1;
          }
        }
        summary = `Follow-ups processados: ${processed} enviados, ${blocked} bloqueados/pendentes por conformidade.`;
        details.sent = processed;
        details.blocked = blocked;
        const sched = (db.ai_agent_schedules || []).find((s) => s.worker_service === 'follow_ups');
        if (sched) sched.last_run_at = now;
        break;
      }

      case 'sales_whatsapp': {
        const activeConvs = db.conversations.filter(
          (c) => (c.company_id || DEFAULT_COMPANY_ID) === companyId && c.status === 'ia_ativa',
        ).length;
        const openHandoffs = (db.human_handoffs || []).filter((h) => h.status === 'aberto').length;
        summary = `Monitoramento WhatsApp: ${activeConvs} conversas com IA ativa, ${openHandoffs} handoffs abertos.`;
        details.active_conversations = activeConvs;
        details.open_handoffs = openHandoffs;
        break;
      }

      case 'reports': {
        const canUseAi = provider === 'auto' ? hasAnyConfiguredAiProvider() : isProviderConfigured(provider);
        if (canUseAi) {
          const activeLeads = db.leads.filter((l) => !l.deleted_at).length;
          const paidRevenue = db.orders.filter((o) => o.status === 'pago').reduce((s, o) => s + o.amount, 0);
          const aiReport = await executeAiRequest({
            companyId,
            provider,
            workerName: 'reports',
            taskType: 'relatorio_executivo_agendado',
            prompt: `Gere um resumo executivo curto (máx. 5 linhas) com base nos números REAIS: ${activeLeads} leads ativos, ${db.demonstrations.length} demonstrações, ${db.conversations.length} conversas, ${db.proposals.length} propostas e R$ ${paidRevenue.toFixed(2)} pagos.`,
            enableTools: false,
            actor,
          });
          summary = `Relatório diário gerado via ${aiReport.provider.toUpperCase()} (${aiReport.model}) com dados reais.`;
          details.provider = aiReport.provider;
          details.model = aiReport.model;
          details.report_preview = aiReport.text;
        } else {
          summary = 'Relatório diário estrutural registrado (configure GEMINI_API_KEY, NVIDIA_API_KEY ou ZAI_API_KEY para síntese textual).';
        }
        const sched = (db.ai_agent_schedules || []).find((s) => s.worker_service === 'reports');
        if (sched) sched.last_run_at = now;
        break;
      }
    }

    finalSummary = summary;
    if (!db.ai_agent_logs) db.ai_agent_logs = [];
    db.ai_agent_logs.unshift({
      id: `aglog-${crypto.randomUUID().slice(0, 8)}`,
      company_id: companyId,
      level: 'info',
      source: worker,
      message: summary,
      created_at: now,
    });
    persistDb();
    logActivity('worker', worker, 'execucao', summary, actor);
    return { worker, status: finalStatus, summary, details };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    finalStatus = 'erro';
    finalSummary = msg;
    if (!db.ai_agent_logs) db.ai_agent_logs = [];
    db.ai_agent_logs.unshift({
      id: `aglog-${crypto.randomUUID().slice(0, 8)}`,
      company_id: companyId,
      level: 'erro',
      source: worker,
      message: msg.slice(0, 260),
      created_at: now,
    });
    persistDb();
    return { worker, status: 'erro', summary: msg, details: {} };
  } finally {
    if (worker === 'prospecting') {
      try {
        await recordProspectingRun(companyId, now, {
          status: finalStatus,
          summary: finalSummary || 'Ciclo de prospecção finalizado sem resumo.',
          durationMs: Date.now() - startedAt,
        });
      } catch (err) {
        console.error('Falha ao persistir a última execução do Jorge Prospecção:', err);
      }
    }
    activeWorkers.delete(`${companyId}:${worker}`);
  }
}
