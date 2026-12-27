import crypto from 'node:crypto';
import type { AgencyDatabase } from './store.ts';
import { DEFAULT_COMPANY_ID, getSupabaseAdmin, isSupabaseMode } from './store.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Converte IDs locais (ex.: "lead-101", "tvkey-abc123") em UUID determinístico
 * compatível com as colunas UUID do PostgreSQL/Supabase sem duplicar registros.
 */
export function toUuid(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (UUID_REGEX.test(raw)) return raw.toLowerCase();
  const hash = crypto.createHash('sha256').update(`agencia-digital-ia:${raw}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export interface SupabaseSyncStatus {
  configured: boolean;
  is_syncing: boolean;
  last_sync_at: string | null;
  last_error: string | null;
  tables_synced: number;
  rows_upserted: number;
  table_errors: Record<string, string>;
}

const syncState: SupabaseSyncStatus = {
  configured: false,
  is_syncing: false,
  last_sync_at: null,
  last_error: null,
  tables_synced: 0,
  rows_upserted: 0,
  table_errors: {},
};

let syncTimer: NodeJS.Timeout | null = null;
let pendingDb: AgencyDatabase | null = null;

export function getSupabaseSyncStatus(): SupabaseSyncStatus {
  return {
    ...syncState,
    configured: isSupabaseMode(),
    table_errors: { ...syncState.table_errors },
  };
}

/**
 * Sincroniza o estado atual em memória para as tabelas reais do Supabase PostgreSQL
 * respeitando a ordem de chaves estrangeiras (companies -> entidades -> logs).
 */
export async function syncSnapshotToSupabase(db: AgencyDatabase): Promise<SupabaseSyncStatus> {
  if (!isSupabaseMode()) {
    syncState.configured = false;
    return getSupabaseSyncStatus();
  }
  const sb = getSupabaseAdmin();
  if (!sb) {
    syncState.configured = false;
    return getSupabaseSyncStatus();
  }

  if (syncState.is_syncing) {
    pendingDb = db;
    return getSupabaseSyncStatus();
  }

  syncState.configured = true;
  syncState.is_syncing = true;
  syncState.table_errors = {};
  let tablesSynced = 0;
  let rowsUpserted = 0;

  const upsertTable = async (
    table: string,
    rows: Array<Record<string, unknown>>,
    onConflict = 'id',
  ): Promise<void> => {
    if (!rows.length) return;
    try {
      const { error } = await sb.from(table).upsert(rows, { onConflict });
      if (error) {
        syncState.table_errors[table] = error.message;
      } else {
        tablesSynced += 1;
        rowsUpserted += rows.length;
      }
    } catch (err: unknown) {
      syncState.table_errors[table] = err instanceof Error ? err.message : String(err);
    }
  };

  try {
    const companyUuid = toUuid(DEFAULT_COMPANY_ID)!;

    // 1. Empresa padrão obrigatória para chaves estrangeiras
    await upsertTable('companies', [
      {
        id: companyUuid,
        name: db.system_settings?.agency_name || 'Agência Digital IA',
        slug: 'agencia-digital-ia',
        timezone: db.system_settings?.timezone || 'America/Sao_Paulo',
        currency: db.system_settings?.currency || 'BRL',
      },
    ]);

    // 1.1 Equipe especializada de agentes e política operacional
    await upsertTable(
      'ai_team_agents',
      (db.ai_team_agents || [])
        .filter((agent) => agent.company_id === DEFAULT_COMPANY_ID)
        .map((agent) => ({
          id: toUuid(agent.id),
          company_id: companyUuid,
          slug: agent.slug,
          display_name: agent.display_name,
          role: agent.role,
          description: agent.description,
          system_instructions: agent.system_instructions,
          enabled: agent.enabled,
          autonomy_mode: agent.autonomy_mode,
          allowed_tools: agent.allowed_tools,
          denied_actions: agent.denied_actions,
          created_at: agent.created_at,
          updated_at: agent.updated_at,
        })),
      'company_id,slug',
    );
    await upsertTable(
      'ai_team_operations',
      (db.ai_team_operations || [])
        .filter((operation) => operation.company_id === DEFAULT_COMPANY_ID)
        .map((operation) => ({
          id: toUuid(operation.id),
          company_id: companyUuid,
          states: operation.states,
          priority_cities: operation.priority_cities,
          products: operation.products,
          daily_lead_goal: operation.daily_lead_goal,
          timezone: operation.timezone,
          business_hours: operation.business_hours,
          require_human_approval_before_proposal: operation.require_human_approval_before_proposal,
          require_human_approval_before_contact: operation.require_human_approval_before_contact,
          require_human_approval_before_production: operation.require_human_approval_before_production,
          updated_at: operation.updated_at,
        })),
      'company_id',
    );

    // 2. Leads (CRM)
    const leadIdSet = new Set(db.leads.map((l) => l.id));
    await upsertTable(
      'leads',
      db.leads.map((l) => ({
        id: toUuid(l.id),
        company_id: toUuid(l.company_id) || companyUuid,
        company_name: l.company_name,
        contact_name: l.contact_name || null,
        phone: l.phone || null,
        whatsapp: l.whatsapp || null,
        email: l.email || null,
        address: l.address || null,
        neighborhood: l.neighborhood || null,
        city: l.city,
        state: (l.state || 'SP').slice(0, 2).toUpperCase(),
        niche: l.niche,
        category: l.category || null,
        current_website: l.current_website || null,
        website_status: l.website_status || 'nao_verificado',
        has_digital_menu: l.has_digital_menu ?? null,
        instagram: l.instagram || null,
        source_name: l.source_name || 'Cadastro manual',
        source_external_id: l.source_external_id || null,
        status: l.status,
        opportunity_score: Math.min(100, Math.max(0, Math.round(l.opportunity_score || 0))),
        score_explanation: l.score_explanation || [],
        estimated_value: l.estimated_value ?? 250,
        notes: l.notes || null,
        deleted_at: l.deleted_at || null,
        created_at: l.created_at,
        updated_at: l.updated_at,
      })),
    );

    // 3. Consentimentos LGPD (somente para leads existentes)
    await upsertTable(
      'lead_consents',
      db.consents
        .filter((c) => leadIdSet.has(c.lead_id))
        .map((c) => ({
          id: toUuid(c.id),
          company_id: companyUuid,
          lead_id: toUuid(c.lead_id),
          channel: c.channel,
          status: c.status,
          origin: c.origin,
          evidence_note: c.evidence_note || null,
          created_at: c.recorded_at,
        })),
    );

    // 4. Lista de supressão
    await upsertTable(
      'suppression_list',
      db.suppression_list.map((s) => ({
        id: toUuid(s.id),
        company_id: companyUuid,
        identifier: s.identifier,
        channel: s.channel,
        reason: s.reason,
        created_at: s.created_at,
      })),
      'company_id,identifier,channel',
    );

    // 5. Templates
    const templateIdSet = new Set(db.templates.map((t) => t.id));
    await upsertTable(
      'templates',
      db.templates.map((t) => ({
        id: toUuid(t.id),
        company_id: companyUuid,
        name: t.name,
        slug: t.slug,
        niche: t.niche,
        segment: t.segment,
        is_default: t.is_default,
        is_active: t.is_active,
        accent_color: t.accent_color,
        cover_image_url: t.cover_image_url || null,
        config: {
          headline: t.headline,
          subheadline: t.subheadline,
          sections: t.sections,
          offerings: t.offerings,
          seo_title_pattern: t.seo_title_pattern,
        },
        created_at: t.created_at,
        updated_at: t.updated_at,
      })),
    );

    // 6. Demonstrações
    const demoIdSet = new Set(db.demonstrations.map((d) => d.id));
    await upsertTable(
      'demonstrations',
      db.demonstrations
        .filter((d) => leadIdSet.has(d.lead_id))
        .map((d) => ({
          id: toUuid(d.id),
          company_id: companyUuid,
          lead_id: toUuid(d.lead_id),
          template_id: templateIdSet.has(d.template_id) ? toUuid(d.template_id) : null,
          slug: d.slug,
          public_url: d.public_url,
          title: d.title,
          status: d.status,
          noindex: d.noindex,
          unofficial_notice: d.unofficial_notice,
          content: d.content || {},
          client_feedback: d.client_feedback || null,
          expires_at: d.expires_at,
          approved_at: d.approved_at || null,
          created_at: d.created_at,
          updated_at: d.updated_at,
        })),
    );

    // 7. Clientes
    const clientIdSet = new Set(db.clients.map((c) => c.id));
    await upsertTable(
      'clients',
      db.clients.map((c) => ({
        id: toUuid(c.id),
        company_id: companyUuid,
        lead_id: c.lead_id && leadIdSet.has(c.lead_id) ? toUuid(c.lead_id) : null,
        name: c.name,
        contact_name: c.contact_name || null,
        email: c.email || null,
        whatsapp: c.whatsapp || null,
        niche: c.niche || null,
        city: c.city || null,
        state: c.state ? c.state.slice(0, 2).toUpperCase() : null,
        monthly_fee: c.monthly_fee ?? 0,
        status: c.status,
        created_at: c.created_at,
      })),
    );

    // 8. Propostas
    const proposalIdSet = new Set(db.proposals.map((p) => p.id));
    await upsertTable(
      'proposals',
      db.proposals
        .filter((p) => leadIdSet.has(p.lead_id))
        .map((p) => ({
          id: toUuid(p.id),
          company_id: companyUuid,
          lead_id: toUuid(p.lead_id),
          demonstration_id: p.demonstration_id && demoIdSet.has(p.demonstration_id) ? toUuid(p.demonstration_id) : null,
          title: p.title,
          setup_fee: p.setup_fee,
          hosting_fee: p.hosting_fee,
          domain_fee: p.domain_fee,
          maintenance_fee: p.maintenance_fee,
          total_initial: p.total_initial,
          status: p.status,
          valid_until: p.valid_until || null,
          created_at: p.created_at,
        })),
    );

    // 9. Pedidos
    const orderIdSet = new Set(db.orders.map((o) => o.id));
    await upsertTable(
      'orders',
      db.orders.map((o) => ({
        id: toUuid(o.id),
        company_id: companyUuid,
        proposal_id: o.proposal_id && proposalIdSet.has(o.proposal_id) ? toUuid(o.proposal_id) : null,
        lead_id: o.lead_id && leadIdSet.has(o.lead_id) ? toUuid(o.lead_id) : null,
        client_id: o.client_id && clientIdSet.has(o.client_id) ? toUuid(o.client_id) : null,
        order_number: o.order_number,
        amount: o.amount,
        status: o.status,
        checkout_url: o.checkout_url || null,
        contract_accepted_at: o.contract_accepted_at || null,
        created_at: o.created_at,
        updated_at: o.updated_at,
      })),
    );

    // 10. Pagamentos
    await upsertTable(
      'payments',
      db.payments
        .filter((p) => orderIdSet.has(p.order_id))
        .map((p) => ({
          id: toUuid(p.id),
          company_id: companyUuid,
          order_id: toUuid(p.order_id),
          provider: p.provider,
          external_payment_id: p.external_payment_id,
          idempotency_key: p.idempotency_key,
          method: p.method,
          amount: p.amount,
          status: p.status,
          receipt_code: p.receipt_code || null,
          confirmed_at: p.confirmed_at || null,
          created_at: p.created_at,
        })),
    );

    // 11. Sites hospedados
    await upsertTable(
      'hosting_sites',
      db.hosting_sites.map((h) => ({
        id: toUuid(h.id),
        company_id: companyUuid,
        client_id: h.client_id && clientIdSet.has(h.client_id) ? toUuid(h.client_id) : null,
        site_name: h.site_name,
        provider: h.provider,
        deploy_mode: h.deploy_mode,
        status: h.status,
        remote_path: h.remote_path || null,
        last_deploy_at: h.last_deploy_at || null,
        last_backup_at: h.last_backup_at || null,
        created_at: h.created_at,
      })),
    );

    // 12. Chamados
    await upsertTable(
      'support_tickets',
      db.tickets.map((t) => ({
        id: toUuid(t.id),
        company_id: companyUuid,
        subject: t.subject,
        priority: t.priority,
        status: t.status,
        created_at: t.created_at,
      })),
    );

    // 13. IA (Gemini, NVIDIA NIM e GLM Z.AI)
    await upsertTable(
      'ai_provider_settings',
      db.ai_providers
        .filter((p) => p.provider === 'gemini' || p.provider === 'nvidia' || p.provider === 'zai')
        .map((p) => ({
          id: toUuid(p.id),
          company_id: companyUuid,
          provider: p.provider,
          model: p.model,
          label: p.label,
          thinking_level: p.thinking_level,
          is_active: p.is_active,
          daily_token_limit: p.daily_token_limit,
          monthly_budget_brl: p.monthly_budget_brl,
          max_tokens: p.max_tokens,
        })),
    );

    await upsertTable(
      'ai_agent_schedules',
      (db.ai_agent_schedules || []).map((s) => ({
        id: toUuid(s.id),
        company_id: toUuid(s.company_id) || companyUuid,
        worker_service: s.worker_service,
        label: s.label,
        cron_expression: s.cron_expression,
        timezone: s.timezone,
        days_of_week: s.days_of_week,
        run_hour: s.run_hour,
        cities: s.cities,
        niches: s.niches,
        lead_limit: s.lead_limit,
        max_daily_runs: s.max_daily_runs,
        allowed_contact_start: s.allowed_contact_start,
        allowed_contact_end: s.allowed_contact_end,
        auto_pause_on_error: s.auto_pause_on_error,
        enabled: s.enabled,
        last_run_at: s.last_run_at || null,
        next_run_at: s.next_run_at || null,
      })),
    );

    await upsertTable(
      'ai_agent_executions',
      (db.ai_agent_executions || []).slice(0, 100).map((e) => ({
        id: toUuid(e.id),
        company_id: toUuid(e.company_id) || companyUuid,
        worker_name: e.worker_name,
        agent_id: e.agent_id ? toUuid(e.agent_id) : null,
        task_type: e.task_type,
        model: e.model,
        lead_id: e.lead_id && leadIdSet.has(e.lead_id) ? toUuid(e.lead_id) : null,
        conversation_id: null,
        tools_called: e.tools_called || [],
        prompt_tokens_est: e.prompt_tokens_est || 0,
        output_tokens_est: e.output_tokens_est || 0,
        estimated_cost_brl: e.estimated_cost_brl || 0,
        status: e.status,
        error_message: e.error_message || null,
        duration_ms: e.duration_ms || 0,
        created_at: e.created_at,
      })),
    );

    await upsertTable(
      'ai_agent_logs',
      (db.ai_agent_logs || []).slice(0, 100).map((l) => ({
        id: toUuid(l.id),
        company_id: toUuid(l.company_id) || companyUuid,
        level: l.level,
        source: l.source,
        agent_id: l.agent_id ? toUuid(l.agent_id) : null,
        message: l.message,
        created_at: l.created_at,
      })),
    );

    // 14. WhatsApp Evolution API (QR Code + sessão persistente)
    const waConnIds = new Set((db.whatsapp_connections || []).map((c) => c.id));
    await upsertTable(
      'whatsapp_connections',
      (db.whatsapp_connections || []).map((c) => ({
        id: toUuid(c.id),
        company_id: toUuid(c.company_id) || companyUuid,
        business_name: c.business_name,
        phone_number: c.phone_number,
        phone_number_id: c.instance_name,
        waba_id: c.evolution_api_url || c.connection_mode,
        instance_name: c.instance_name,
        evolution_api_url: c.evolution_api_url || '',
        connection_mode: c.connection_mode,
        status: c.status,
        session_state: c.session_state,
        webhook_status: c.webhook_status,
        auto_reconnect: c.auto_reconnect,
        always_online: c.always_online,
        keepalive_interval_sec: c.keepalive_interval_sec,
        reconnect_attempts: c.reconnect_attempts,
        last_ping_at: c.last_ping_at || null,
        last_error: c.last_error || null,
        connected_at: c.connected_at || null,
        last_webhook_at: c.last_webhook_at || null,
        created_at: c.created_at,
      })),
    );

    await upsertTable(
      'whatsapp_bridges',
      (db.whatsapp_bridges || []).map((b) => ({
        id: toUuid(b.id),
        company_id: toUuid(b.company_id) || companyUuid,
        bridge_id: b.bridge_id,
        name: b.name,
        status: b.status,
        whatsapp_status: b.whatsapp_status,
        phone_number: b.phone_number || '',
        command_channel: b.command_channel || '',
        event_channel: b.event_channel || '',
        heartbeat_ttl_sec: b.heartbeat_ttl_sec || 120,
        last_seen_at: b.last_seen_at || null,
        last_inbound_at: b.last_inbound_at || null,
        last_outbound_at: b.last_outbound_at || null,
        last_error: b.last_error || null,
        metadata: b.metadata || {},
        created_at: b.created_at,
        updated_at: b.updated_at,
      })),
      'company_id,bridge_id',
    );

    const waContactIds = new Set((db.whatsapp_contacts || []).map((c) => c.id));
    await upsertTable(
      'whatsapp_contacts',
      (db.whatsapp_contacts || []).map((c) => ({
        id: toUuid(c.id),
        company_id: toUuid(c.company_id) || companyUuid,
        connection_id: c.connection_id && waConnIds.has(c.connection_id) ? toUuid(c.connection_id) : null,
        lead_id: c.lead_id && leadIdSet.has(c.lead_id) ? toUuid(c.lead_id) : null,
        wa_id: c.wa_id,
        phone_e164: c.phone_e164,
        display_name: c.display_name || '',
        profile_name: c.profile_name || '',
        created_at: c.created_at,
        updated_at: c.updated_at,
      })),
      'company_id,wa_id',
    );

    await upsertTable(
      'whatsapp_templates',
      (db.whatsapp_templates || []).map((t) => ({
        id: toUuid(t.id),
        company_id: toUuid(t.company_id) || companyUuid,
        connection_id: t.connection_id && waConnIds.has(t.connection_id) ? toUuid(t.connection_id) : null,
        name: t.name,
        language: t.language,
        category: t.category,
        status: t.status,
        body_text: t.body_text,
        variables: t.variables || [],
        created_at: t.created_at,
      })),
    );

    const waConvIds = new Set(db.conversations.map((c) => c.id));
    await upsertTable(
      'whatsapp_conversations',
      db.conversations.map((c) => ({
        id: toUuid(c.id),
        company_id: toUuid(c.company_id) || companyUuid,
        connection_id: c.connection_id && waConnIds.has(c.connection_id) ? toUuid(c.connection_id) : null,
        contact_id: c.contact_id && waContactIds.has(c.contact_id) ? toUuid(c.contact_id) : null,
        bridge_id: c.bridge_id || null,
        lead_id: c.lead_id && leadIdSet.has(c.lead_id) ? toUuid(c.lead_id) : null,
        status: c.status,
        sales_stage: c.sales_stage,
        agent_enabled: c.agent_enabled ?? true,
        auto_messages_paused: c.auto_messages_paused ?? false,
        consent_status: c.consent_status,
        window_expires_at: c.window_expires_at || null,
        unread_count: c.unread_count || 0,
        last_message_preview: c.last_message_preview || '',
        last_message_at: c.last_message_at || null,
        updated_at: c.updated_at,
      })),
    );

    const recentMessages = db.messages
      .filter((m) => waConvIds.has(m.conversation_id))
      .slice(-200);
    const syncedMsgIds = new Set(recentMessages.map((m) => m.id));
    await upsertTable(
      'whatsapp_messages',
      recentMessages.map((m) => ({
        id: toUuid(m.id),
        company_id: toUuid(m.company_id) || companyUuid,
        conversation_id: toUuid(m.conversation_id),
        external_message_id: m.external_message_id || null,
        command_id: m.command_id || null,
        direction: m.direction,
        sender_type: m.sender_type,
        sender: m.sender || null,
        recipient: m.recipient || null,
        message_type: m.message_type || 'text',
        body: m.body,
        media_url: m.media_url || null,
        template_name: m.template_name || null,
        delivery_status: m.delivery_status,
        error_reason: m.error_reason || null,
        sent_at: m.sent_at || null,
        received_at: m.received_at || null,
        created_at: m.created_at,
      })),
    );

    await upsertTable(
      'whatsapp_commands',
      (db.whatsapp_commands || []).slice(0, 200).map((cmd) => ({
        id: toUuid(cmd.id),
        company_id: toUuid(cmd.company_id) || companyUuid,
        command_id: cmd.command_id,
        bridge_id: cmd.bridge_id,
        conversation_id:
          cmd.conversation_id && waConvIds.has(cmd.conversation_id) ? toUuid(cmd.conversation_id) : null,
        message_id:
          cmd.message_id && syncedMsgIds.has(cmd.message_id) ? toUuid(cmd.message_id) : null,
        action: cmd.action,
        payload: cmd.payload || {},
        status: cmd.status,
        attempts: cmd.attempts || 0,
        idempotency_key: cmd.idempotency_key,
        error_message: cmd.error_message || null,
        created_at: cmd.created_at,
        published_at: cmd.published_at || null,
        processed_at: cmd.processed_at || null,
      })),
      'command_id',
    );

    await upsertTable(
      'ai_human_handoffs',
      (db.human_handoffs || []).map((h) => ({
        id: toUuid(h.id),
        company_id: toUuid(h.company_id) || companyUuid,
        conversation_id: h.conversation_id && waConvIds.has(h.conversation_id) ? toUuid(h.conversation_id) : null,
        lead_id: h.lead_id && leadIdSet.has(h.lead_id) ? toUuid(h.lead_id) : null,
        reason: h.reason,
        agent_id: h.agent_id ? toUuid(h.agent_id) : null,
        priority: h.priority,
        status: h.status,
        assigned_to: h.assigned_to || null,
        created_at: h.created_at,
        resolved_at: h.resolved_at || null,
      })),
    );

    await upsertTable(
      'sales_follow_ups',
      (db.sales_follow_ups || []).map((f) => ({
        id: toUuid(f.id),
        company_id: toUuid(f.company_id) || companyUuid,
        lead_id: f.lead_id && leadIdSet.has(f.lead_id) ? toUuid(f.lead_id) : null,
        conversation_id: f.conversation_id && waConvIds.has(f.conversation_id) ? toUuid(f.conversation_id) : null,
        follow_up_type: f.follow_up_type,
        scheduled_for: f.scheduled_for,
        message_hint: f.message_hint || '',
        template_name: f.template_name || null,
        status: f.status,
        block_reason: f.block_reason || null,
        created_by: f.created_by,
        created_at: f.created_at,
        executed_at: f.executed_at || null,
      })),
    );

    // 15. Pool de API Keys Tavily (criptografadas AES-256-GCM)
    const tavilyKeyIds = new Set((db.tavily_api_keys || []).map((k) => k.id));
    await upsertTable(
      'tavily_api_keys',
      (db.tavily_api_keys || []).map((k) => ({
        id: toUuid(k.id),
        company_id: toUuid(k.company_id) || companyUuid,
        name: k.name,
        encrypted_api_key: k.encrypted_api_key,
        masked_key: k.masked_key,
        account_reference: k.account_reference || '',
        priority: k.priority,
        is_active: k.is_active,
        status: k.status,
        monthly_limit: k.monthly_limit ?? null,
        confirmed_credits_consumed: k.confirmed_credits_consumed || 0,
        estimated_consumed: k.estimated_consumed || 0,
        known_credits_available: k.known_credits_available ?? null,
        notes: k.notes || '',
        last_used_at: k.last_used_at || null,
        last_error: k.last_error || null,
        unavailable_until: k.unavailable_until || null,
        created_at: k.created_at,
        updated_at: k.updated_at,
      })),
    );

    await upsertTable(
      'tavily_usage_logs',
      (db.tavily_usage_logs || []).slice(0, 150).map((u) => ({
        id: toUuid(u.id),
        company_id: toUuid(u.company_id) || companyUuid,
        api_key_id: u.api_key_id && tavilyKeyIds.has(u.api_key_id) ? toUuid(u.api_key_id) : null,
        request_id: u.request_id,
        operation: u.operation,
        credits_used: u.credits_used ?? null,
        consumption_type: u.consumption_type,
        status: u.status,
        created_at: u.created_at,
      })),
      'id',
    );

    await upsertTable(
      'tavily_rotation_logs',
      (db.tavily_rotation_logs || []).slice(0, 100).map((r) => ({
        id: toUuid(r.id),
        company_id: toUuid(r.company_id) || companyUuid,
        previous_key_id: r.previous_key_id && tavilyKeyIds.has(r.previous_key_id) ? toUuid(r.previous_key_id) : null,
        next_key_id: r.next_key_id && tavilyKeyIds.has(r.next_key_id) ? toUuid(r.next_key_id) : null,
        reason: r.reason,
        created_at: r.created_at,
      })),
    );

    await upsertTable(
      'tavily_api_errors',
      (db.tavily_api_errors || []).slice(0, 100).map((e) => ({
        id: toUuid(e.id),
        company_id: toUuid(e.company_id) || companyUuid,
        api_key_id: e.api_key_id && tavilyKeyIds.has(e.api_key_id) ? toUuid(e.api_key_id) : null,
        http_status: e.http_status ?? null,
        error_message: e.error_message,
        error_type: e.error_type,
        created_at: e.created_at,
      })),
    );

    // 16. Logs de auditoria e configurações do sistema
    await upsertTable(
      'activity_logs',
      db.activity_logs.slice(0, 100).map((a) => ({
        id: toUuid(a.id),
        company_id: companyUuid,
        entity_type: a.entity_type,
        entity_id: a.entity_id || null,
        action: a.action,
        description: a.description,
        metadata: { actor: a.actor },
        created_at: a.created_at,
      })),
    );

    await upsertTable(
      'system_settings',
      [
        {
          id: toUuid('system_settings:general'),
          company_id: companyUuid,
          setting_key: 'general',
          setting_value: db.system_settings,
          updated_at: new Date().toISOString(),
        },
        ...(db.tavily_settings
          ? [
              {
                id: toUuid('system_settings:tavily'),
                company_id: companyUuid,
                setting_key: 'tavily_limits',
                setting_value: db.tavily_settings,
                updated_at: new Date().toISOString(),
              },
            ]
          : []),
      ],
      'company_id,setting_key',
    );

    const errKeys = Object.keys(syncState.table_errors);
    syncState.tables_synced = tablesSynced;
    syncState.rows_upserted = rowsUpserted;
    syncState.last_sync_at = new Date().toISOString();
    syncState.last_error = errKeys.length > 0 ? `Erros em: ${errKeys.join(', ')}` : null;
  } catch (err: unknown) {
    syncState.last_error = err instanceof Error ? err.message : String(err);
  } finally {
    syncState.is_syncing = false;
    if (pendingDb) {
      const next = pendingDb;
      pendingDb = null;
      void syncSnapshotToSupabase(next);
    }
  }

  return getSupabaseSyncStatus();
}

export function scheduleSupabaseSync(db: AgencyDatabase): void {
  if (!isSupabaseMode() || process.env.VERCEL) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncSnapshotToSupabase(db);
  }, 800);
}
