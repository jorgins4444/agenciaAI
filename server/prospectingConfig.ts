import type { AiAgentExecution, AiAgentSchedule, AiTeamAgent, AiTeamOperationConfig } from '../src/types/domain.ts';
import { buildDefaultSchedules, DEFAULT_COMPANY_ID, getSupabaseAdmin, isSupabaseMode, loadDb } from './store.ts';
import { buildDefaultAiTeamOperation, buildSeedTeamAgents } from './seedData.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PersistedProspectingConfig {
  companyId: string;
  agent: AiTeamAgent;
  schedule: AiAgentSchedule;
  operation: AiTeamOperationConfig;
}

async function resolveCompanyUuid(companyId: string): Promise<string> {
  if (UUID_RE.test(companyId)) return companyId.toLowerCase();
  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Supabase não está configurado para carregar a configuração da prospecção.');
  const { data, error } = await sb.from('companies').select('id').eq('slug', 'agencia-digital-ia').maybeSingle();
  if (error) throw new Error(`Falha ao localizar a empresa da prospecção: ${error.message}`);
  if (!data?.id) throw new Error('Empresa padrão não encontrada no Supabase.');
  return String(data.id);
}

function applyConfigToMemory(config: PersistedProspectingConfig): void {
  const db = loadDb();
  db.ai_team_agents = (db.ai_team_agents || []).filter(
    (item) => !((item.company_id === config.companyId || item.company_id === DEFAULT_COMPANY_ID) && item.slug === 'jorge-prospeccao'),
  );
  db.ai_team_agents.push(config.agent);
  db.ai_agent_schedules = (db.ai_agent_schedules || []).filter(
    (item) => !((item.company_id === config.companyId || item.company_id === DEFAULT_COMPANY_ID) && item.worker_service === 'prospecting'),
  );
  db.ai_agent_schedules.push(config.schedule);
  db.ai_team_operations = (db.ai_team_operations || []).filter(
    (item) => item.company_id !== config.companyId && item.company_id !== DEFAULT_COMPANY_ID,
  );
  db.ai_team_operations.push(config.operation);
}

export async function loadProspectingConfigFromSupabase(
  companyId = DEFAULT_COMPANY_ID,
): Promise<PersistedProspectingConfig> {
  const db = loadDb();
  if (!isSupabaseMode()) {
    const localCompanyId = companyId;
    const agent = (db.ai_team_agents || []).find(
      (item) => item.company_id === localCompanyId && item.slug === 'jorge-prospeccao',
    );
    const schedule = (db.ai_agent_schedules || []).find(
      (item) => item.company_id === localCompanyId && item.worker_service === 'prospecting',
    );
    const operation = (db.ai_team_operations || []).find((item) => item.company_id === localCompanyId);
    if (!agent || !schedule || !operation) throw new Error('Configuração local do Jorge Prospecção incompleta.');
    return { companyId: localCompanyId, agent, schedule, operation };
  }

  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Cliente administrativo do Supabase indisponível.');
  const resolvedCompanyId = await resolveCompanyUuid(companyId);

  const [agentResult, scheduleResult, operationResult] = await Promise.all([
    sb.from('ai_team_agents').select('*').eq('company_id', resolvedCompanyId).eq('slug', 'jorge-prospeccao').maybeSingle(),
    sb.from('ai_agent_schedules').select('*').eq('company_id', resolvedCompanyId).eq('worker_service', 'prospecting').maybeSingle(),
    sb.from('ai_team_operations').select('*').eq('company_id', resolvedCompanyId).maybeSingle(),
  ]);
  for (const [label, result] of [
    ['agente', agentResult],
    ['agendamento', scheduleResult],
    ['operação', operationResult],
  ] as const) {
    if (result.error) throw new Error(`Falha ao ler ${label} do Jorge Prospecção: ${result.error.message}`);
  }

  let agentRow = agentResult.data;
  if (!agentRow) {
    const seed = buildSeedTeamAgents(resolvedCompanyId).find((item) => item.slug === 'jorge-prospeccao');
    if (!seed) throw new Error('Não foi possível criar a configuração inicial do agente Jorge Prospecção.');
    const { data, error } = await sb.from('ai_team_agents').insert({
      company_id: resolvedCompanyId,
      slug: seed.slug,
      display_name: seed.display_name,
      role: seed.role,
      description: seed.description,
      system_instructions: seed.system_instructions,
      enabled: true,
      autonomy_mode: seed.autonomy_mode,
      allowed_tools: seed.allowed_tools,
      denied_actions: seed.denied_actions,
    }).select('*').single();
    if (error || !data) throw new Error(`Falha ao inicializar o agente no Supabase: ${error?.message || 'registro não retornado'}`);
    agentRow = data;
  }

  let operationRow = operationResult.data;
  if (!operationRow) {
    const seed = buildDefaultAiTeamOperation(resolvedCompanyId);
    const { data, error } = await sb.from('ai_team_operations').insert({
      company_id: resolvedCompanyId,
      states: seed.states,
      priority_cities: seed.priority_cities,
      products: seed.products,
      daily_lead_goal: seed.daily_lead_goal,
      timezone: seed.timezone,
      business_hours: seed.business_hours,
      require_human_approval_before_proposal: seed.require_human_approval_before_proposal,
      require_human_approval_before_contact: seed.require_human_approval_before_contact,
      require_human_approval_before_production: seed.require_human_approval_before_production,
    }).select('*').single();
    if (error || !data) throw new Error(`Falha ao inicializar a política operacional no Supabase: ${error?.message || 'registro não retornado'}`);
    operationRow = data;
  }

  let scheduleRow = scheduleResult.data;
  if (!scheduleRow) {
    const seed = buildDefaultSchedules().find((item) => item.worker_service === 'prospecting');
    if (!seed) throw new Error('Não foi possível criar o agendamento inicial da prospecção.');
    const { data, error } = await sb.from('ai_agent_schedules').insert({
      company_id: resolvedCompanyId,
      worker_service: 'prospecting',
      label: seed.label,
      cron_expression: seed.cron_expression,
      timezone: seed.timezone,
      days_of_week: seed.days_of_week,
      run_hour: seed.run_hour,
      cities: seed.cities,
      niches: seed.niches,
      lead_limit: seed.lead_limit,
      max_daily_runs: seed.max_daily_runs,
      allowed_contact_start: seed.allowed_contact_start,
      allowed_contact_end: seed.allowed_contact_end,
      auto_pause_on_error: seed.auto_pause_on_error,
      enabled: seed.enabled,
    }).select('*').single();
    if (error || !data) throw new Error(`Falha ao inicializar o agendamento no Supabase: ${error?.message || 'registro não retornado'}`);
    scheduleRow = data;
  }

  const config: PersistedProspectingConfig = {
    companyId: resolvedCompanyId,
    agent: {
      ...agentRow,
      company_id: resolvedCompanyId,
      allowed_tools: agentRow.allowed_tools || [],
      denied_actions: agentRow.denied_actions || [],
    } as AiTeamAgent,
    schedule: {
      ...scheduleRow,
      company_id: resolvedCompanyId,
      days_of_week: scheduleRow.days_of_week || [],
      cities: scheduleRow.cities || [],
      niches: scheduleRow.niches || [],
    } as AiAgentSchedule,
    operation: {
      ...operationRow,
      company_id: resolvedCompanyId,
      states: operationRow.states || [],
      priority_cities: operationRow.priority_cities || [],
      products: operationRow.products || [],
      business_hours: operationRow.business_hours || { start: '09:00', end: '18:00', weekdays: ['seg', 'ter', 'qua', 'qui', 'sex'] },
    } as AiTeamOperationConfig,
  };
  applyConfigToMemory(config);
  return config;
}

export async function setProspectingAgentEnabled(
  companyId: string,
  enabled: boolean,
): Promise<PersistedProspectingConfig> {
  const config = await loadProspectingConfigFromSupabase(companyId);
  if (!isSupabaseMode()) {
    config.agent.enabled = enabled;
    config.schedule.enabled = enabled;
    config.schedule.lead_limit = 100;
    config.schedule.max_daily_runs = 1;
    config.operation.daily_lead_goal = 100;
    applyConfigToMemory(config);
    return config;
  }

  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Cliente administrativo do Supabase indisponível.');
  const now = new Date().toISOString();
  const [agentResult, scheduleResult, operationResult] = await Promise.all([
    sb.from('ai_team_agents').update({ enabled, updated_at: now }).eq('company_id', config.companyId).eq('slug', 'jorge-prospeccao').select('*').single(),
    sb.from('ai_agent_schedules').update({
      enabled,
      lead_limit: 100,
      max_daily_runs: 1,
      cron_expression: '0 12 * * 1-5',
      timezone: 'America/Sao_Paulo',
      run_hour: '09:00',
      updated_at: now,
    }).eq('company_id', config.companyId).eq('worker_service', 'prospecting').select('*').single(),
    sb.from('ai_team_operations').update({ daily_lead_goal: 100, timezone: 'America/Sao_Paulo', updated_at: now }).eq('company_id', config.companyId).select('*').single(),
  ]);
  if (agentResult.error || !agentResult.data) throw new Error(`Falha ao salvar ativação do agente: ${agentResult.error?.message || 'agente não encontrado'}`);
  if (scheduleResult.error || !scheduleResult.data) throw new Error(`Falha ao salvar agendamento: ${scheduleResult.error?.message || 'agendamento não encontrado'}`);
  if (operationResult.error || !operationResult.data) throw new Error(`Falha ao salvar meta diária: ${operationResult.error?.message || 'política operacional não encontrada'}`);

  const updated: PersistedProspectingConfig = {
    companyId: config.companyId,
    agent: { ...config.agent, ...agentResult.data } as AiTeamAgent,
    schedule: { ...config.schedule, ...scheduleResult.data } as AiAgentSchedule,
    operation: { ...config.operation, ...operationResult.data } as AiTeamOperationConfig,
  };
  applyConfigToMemory(updated);
  return updated;
}

export async function recordProspectingRun(
  companyId: string,
  runAt = new Date().toISOString(),
  execution: { status: string; summary: string; durationMs: number } = {
    status: 'concluido',
    summary: 'Ciclo de prospecção executado.',
    durationMs: 0,
  },
): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Cliente administrativo do Supabase indisponível para registrar a execução.');
  const resolvedCompanyId = await resolveCompanyUuid(companyId);

  const { error: scheduleError } = await sb.from('ai_agent_schedules')
    .update({ last_run_at: runAt, updated_at: runAt })
    .eq('company_id', resolvedCompanyId)
    .eq('worker_service', 'prospecting');
  if (scheduleError) throw new Error(`Falha ao registrar a última execução da prospecção: ${scheduleError.message}`);

  const normalizedStatus = execution.status === 'erro' || execution.status === 'falha'
    ? 'erro'
    : execution.status === 'pausado' || execution.status === 'limite_diario'
      ? 'bloqueado'
      : 'sucesso';
  const { data: agentRow, error: agentError } = await sb.from('ai_team_agents')
    .select('id')
    .eq('company_id', resolvedCompanyId)
    .eq('slug', 'jorge-prospeccao')
    .maybeSingle();
  if (agentError) throw new Error(`Falha ao localizar o agente para auditar a execução: ${agentError.message}`);

  const { data: executionRow, error: executionError } = await sb.from('ai_agent_executions').insert({
    company_id: resolvedCompanyId,
    worker_name: 'Jorge — Prospecção',
    agent_id: agentRow?.id || null,
    task_type: 'prospeccao_automatica',
    model: 'keenable-search',
    tools_called: [
      { name: 'keenable.search', args: {}, ok: normalizedStatus !== 'erro', summary: execution.summary.slice(0, 500) },
      { name: 'lead.verify', args: {}, ok: normalizedStatus !== 'erro', summary: 'Validação de evidências públicas, qualidade e duplicidade.' },
      { name: 'crm.leads.create', args: {}, ok: normalizedStatus === 'sucesso', summary: 'Gravação de leads qualificados no CRM.' },
    ],
    status: normalizedStatus,
    error_message: normalizedStatus === 'sucesso' ? null : execution.summary.slice(0, 1000),
    duration_ms: Math.max(0, Math.round(execution.durationMs)),
    created_at: runAt,
  }).select('id').single();
  if (executionError || !executionRow) {
    throw new Error(`Falha ao gravar o histórico de execução da prospecção: ${executionError?.message || 'registro não retornado'}`);
  }


}

export async function loadProspectingExecutionHistoryFromSupabase(
  companyId = DEFAULT_COMPANY_ID,
  limit = 40,
): Promise<void> {
  if (!isSupabaseMode()) return;
  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('Cliente administrativo do Supabase indisponível para carregar o histórico da prospecção.');
  const resolvedCompanyId = await resolveCompanyUuid(companyId);
  const { data, error } = await sb.from('ai_agent_executions')
    .select('*')
    .eq('company_id', resolvedCompanyId)
    .eq('task_type', 'prospeccao_automatica')
    .order('created_at', { ascending: false })
    .limit(Math.max(1, Math.min(100, limit)));
  if (error) throw new Error(`Falha ao carregar histórico de execuções do Jorge Prospecção: ${error.message}`);

  const db = loadDb();
  const loaded = (data || []).map((row) => ({
    ...row,
    company_id: resolvedCompanyId,
    lead_id: row.lead_id ?? null,
    conversation_id: row.conversation_id ?? null,
    tools_called: Array.isArray(row.tools_called) ? row.tools_called : [],
    prompt_tokens_est: Number(row.prompt_tokens_est || 0),
    output_tokens_est: Number(row.output_tokens_est || 0),
    estimated_cost_brl: Number(row.estimated_cost_brl || 0),
    duration_ms: Number(row.duration_ms || 0),
  }) as AiAgentExecution);
  const otherExecutions = (db.ai_agent_executions || []).filter(
    (item) => !((item.company_id === resolvedCompanyId || item.company_id === DEFAULT_COMPANY_ID) && item.task_type === 'prospeccao_automatica'),
  );
  db.ai_agent_executions = [...loaded, ...otherExecutions]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
