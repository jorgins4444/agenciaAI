-- ============================================================================
-- MIGRATION 002 — Centralização Google Gemini + WhatsApp Cloud API Multi-Conta
--                 + Agente Autônomo 24h (Cloud Run / Scheduler / Tasks)
-- Preserva todos os dados históricos existentes e isola registros por company_id.
-- ============================================================================

-- Atualiza constraint de provedor de IA mantendo registros históricos intactos
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_name = 'ai_provider_settings' AND constraint_type = 'CHECK'
  ) THEN
    ALTER TABLE public.ai_provider_settings
      DROP CONSTRAINT IF EXISTS ai_provider_settings_provider_check;
  END IF;
END $$;

ALTER TABLE public.ai_provider_settings
  ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT 'Google Gemini',
  ADD COLUMN IF NOT EXISTS thinking_level TEXT NOT NULL DEFAULT 'low';

-- 1. WHATSAPP_CONNECTIONS (Multi-conta; tokens nunca são expostos ao frontend)
CREATE TABLE IF NOT EXISTS public.whatsapp_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL,
  phone_number TEXT NOT NULL,
  phone_number_id TEXT NOT NULL,
  waba_id TEXT NOT NULL,
  meta_app_id TEXT,
  connection_mode TEXT NOT NULL DEFAULT 'cloud_api_oficial'
    CHECK (connection_mode IN ('cloud_api_oficial')),
  status TEXT NOT NULL DEFAULT 'desconectado'
    CHECK (status IN ('conectado', 'aguardando_autorizacao', 'erro', 'desconectado')),
  webhook_status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (webhook_status IN ('ativo', 'pendente', 'erro')),
  credential_ref TEXT, -- referência ao Google Secret Manager (ex.: projects/.../secrets/wa-token-xxx)
  connected_at TIMESTAMPTZ,
  last_webhook_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, phone_number_id)
);

-- 2. WHATSAPP_CONTACTS
CREATE TABLE IF NOT EXISTS public.whatsapp_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES public.whatsapp_connections(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  wa_id TEXT NOT NULL,
  phone_e164 TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  profile_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, wa_id)
);

-- 3. WHATSAPP_CONVERSATIONS
CREATE TABLE IF NOT EXISTS public.whatsapp_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES public.whatsapp_connections(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES public.whatsapp_contacts(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'aguardando_autorizacao'
    CHECK (status IN ('aguardando_autorizacao', 'ia_ativa', 'humano', 'pausada', 'encerrada', 'opt_out')),
  sales_stage TEXT NOT NULL DEFAULT 'Novo contato',
  agent_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  auto_messages_paused BOOLEAN NOT NULL DEFAULT FALSE,
  consent_status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (consent_status IN ('pendente', 'autorizado', 'revogado')),
  window_expires_at TIMESTAMPTZ,
  unread_count INTEGER NOT NULL DEFAULT 0,
  last_message_preview TEXT NOT NULL DEFAULT '',
  last_message_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. WHATSAPP_MESSAGES
CREATE TABLE IF NOT EXISTS public.whatsapp_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
  external_message_id TEXT UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender_type TEXT NOT NULL CHECK (sender_type IN ('lead', 'ai_agent', 'human', 'system')),
  message_type TEXT NOT NULL DEFAULT 'text'
    CHECK (message_type IN ('text', 'image', 'document', 'link', 'template')),
  body TEXT NOT NULL DEFAULT '',
  media_url TEXT,
  media_caption TEXT,
  template_name TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (delivery_status IN ('pendente', 'enviada', 'entregue', 'lida', 'bloqueada', 'falha')),
  error_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. WHATSAPP_WEBHOOK_EVENTS (Idempotência de recebimentos da Meta)
CREATE TABLE IF NOT EXISTS public.whatsapp_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
  connection_id UUID REFERENCES public.whatsapp_connections(id) ON DELETE SET NULL,
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  processed BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

-- 6. WHATSAPP_TEMPLATES
CREATE TABLE IF NOT EXISTS public.whatsapp_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES public.whatsapp_connections(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'pt_BR',
  category TEXT NOT NULL CHECK (category IN ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('aprovado', 'pendente', 'rejeitado')),
  body_text TEXT NOT NULL,
  variables JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, name, language)
);

-- 7. WHATSAPP_CONSENTS
CREATE TABLE IF NOT EXISTS public.whatsapp_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.leads(id) ON DELETE CASCADE,
  phone_e164 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pendente', 'autorizado', 'revogado')),
  origin TEXT NOT NULL,
  evidence_note TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. WHATSAPP_SUPPRESSION_LIST
CREATE TABLE IF NOT EXISTS public.whatsapp_suppression_list (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  phone_e164 TEXT NOT NULL,
  reason TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, phone_e164)
);

-- 9. AI_AGENT_SESSIONS (Sessões isoladas por empresa e conversa)
CREATE TABLE IF NOT EXISTS public.ai_agent_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  gemini_model TEXT NOT NULL DEFAULT 'gemini-helium',
  last_interaction_id TEXT,
  turn_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'pausada', 'encerrada')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. AI_AGENT_EXECUTIONS
CREATE TABLE IF NOT EXISTS public.ai_agent_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  session_id UUID REFERENCES public.ai_agent_sessions(id) ON DELETE SET NULL,
  worker_name TEXT NOT NULL DEFAULT 'api_principal',
  task_type TEXT NOT NULL,
  model TEXT NOT NULL,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES public.whatsapp_conversations(id) ON DELETE SET NULL,
  tools_called JSONB NOT NULL DEFAULT '[]'::jsonb,
  prompt_tokens_est INTEGER NOT NULL DEFAULT 0,
  output_tokens_est INTEGER NOT NULL DEFAULT 0,
  estimated_cost_brl NUMERIC(12,6) NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('sucesso', 'erro', 'bloqueado')),
  error_message TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. AI_AGENT_TASKS (Fila persistente com idempotência e tentativas)
CREATE TABLE IF NOT EXISTS public.ai_agent_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  worker_service TEXT NOT NULL CHECK (worker_service IN (
    'prospecting', 'demos', 'sales_whatsapp', 'follow_ups', 'reports', 'qualification'
  )),
  task_type TEXT NOT NULL,
  label TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente', 'processando', 'concluida', 'falha', 'pausada')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. AI_AGENT_SCHEDULES (Agendamentos Cloud Scheduler — America/Sao_Paulo)
CREATE TABLE IF NOT EXISTS public.ai_agent_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  worker_service TEXT NOT NULL,
  label TEXT NOT NULL,
  cron_expression TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  days_of_week JSONB NOT NULL DEFAULT '["seg","ter","qua","qui","sex"]'::jsonb,
  run_hour TEXT NOT NULL DEFAULT '08:00',
  cities JSONB NOT NULL DEFAULT '[]'::jsonb,
  niches JSONB NOT NULL DEFAULT '[]'::jsonb,
  lead_limit INTEGER NOT NULL DEFAULT 20,
  max_daily_runs INTEGER NOT NULL DEFAULT 5,
  allowed_contact_start TEXT NOT NULL DEFAULT '09:00',
  allowed_contact_end TEXT NOT NULL DEFAULT '18:00',
  auto_pause_on_error BOOLEAN NOT NULL DEFAULT TRUE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. AI_AGENT_LOGS
CREATE TABLE IF NOT EXISTS public.ai_agent_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  execution_id UUID REFERENCES public.ai_agent_executions(id) ON DELETE SET NULL,
  level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'aviso', 'erro')),
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. AI_HUMAN_HANDOFFS
CREATE TABLE IF NOT EXISTS public.ai_human_handoffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'media' CHECK (priority IN ('baixa', 'media', 'alta', 'urgente')),
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'assumido', 'resolvido')),
  assigned_to TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- 15. SALES_FOLLOW_UPS
CREATE TABLE IF NOT EXISTS public.sales_follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.leads(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.whatsapp_conversations(id) ON DELETE SET NULL,
  follow_up_type TEXT NOT NULL CHECK (follow_up_type IN (
    'lembrete_retorno', 'continuacao_negociacao', 'reenvio_proposta', 'confirmacao_interesse', 'encerramento'
  )),
  scheduled_for TIMESTAMPTZ NOT NULL,
  message_hint TEXT NOT NULL DEFAULT '',
  template_name TEXT,
  status TEXT NOT NULL DEFAULT 'agendado'
    CHECK (status IN ('agendado', 'enviado', 'bloqueado_conformidade', 'cancelado', 'falha')),
  block_reason TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  executed_at TIMESTAMPTZ
);

-- Habilita RLS com isolamento estrito por company_id em todas as novas tabelas
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'whatsapp_connections',
    'whatsapp_contacts',
    'whatsapp_conversations',
    'whatsapp_messages',
    'whatsapp_webhook_events',
    'whatsapp_templates',
    'whatsapp_consents',
    'whatsapp_suppression_list',
    'ai_agent_sessions',
    'ai_agent_executions',
    'ai_agent_tasks',
    'ai_agent_schedules',
    'ai_agent_logs',
    'ai_human_handoffs',
    'sales_follow_ups'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS company_isolation_policy ON public.%I;', t);
    EXECUTE format(
      'CREATE POLICY company_isolation_policy ON public.%I FOR ALL USING (company_id IN (SELECT company_id FROM public.profiles WHERE id = auth.uid()));',
      t
    );
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_wa_messages_conv ON public.whatsapp_messages (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wa_conv_company ON public.whatsapp_conversations (company_id, status);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON public.ai_agent_tasks (status, next_run_at);
CREATE INDEX IF NOT EXISTS idx_follow_ups_sched ON public.sales_follow_ups (status, scheduled_for);
