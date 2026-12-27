-- ============================================================================
-- MIGRATION 010 — Reparo da persistência WhatsApp Bridge (Ably)
-- Reconstitui as tabelas esperadas pelo backend sem remover nem reescrever dados.
-- Mantém o modo cloud_api_oficial e habilita os modos de bridge.
-- ============================================================================

-- 1. Estado e heartbeat dos Bridges locais
CREATE TABLE IF NOT EXISTS public.whatsapp_bridges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  bridge_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Bridge Principal',
  status TEXT NOT NULL DEFAULT 'offline'
    CHECK (status IN ('online', 'offline', 'erro')),
  whatsapp_status TEXT NOT NULL DEFAULT 'desconectado'
    CHECK (whatsapp_status IN ('conectado', 'aguardando_qr', 'reconectando', 'desconectado', 'erro')),
  phone_number TEXT NOT NULL DEFAULT '',
  command_channel TEXT NOT NULL DEFAULT '',
  event_channel TEXT NOT NULL DEFAULT '',
  heartbeat_ttl_sec INTEGER NOT NULL DEFAULT 120,
  last_seen_at TIMESTAMPTZ,
  last_inbound_at TIMESTAMPTZ,
  last_outbound_at TIMESTAMPTZ,
  last_error TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_bridges_company_bridge_unique UNIQUE (company_id, bridge_id)
);

-- 2. Fila e auditoria de comandos ERP -> Bridge
CREATE TABLE IF NOT EXISTS public.whatsapp_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  command_id TEXT NOT NULL UNIQUE,
  bridge_id TEXT NOT NULL,
  conversation_id UUID REFERENCES public.whatsapp_conversations(id) ON DELETE SET NULL,
  message_id UUID REFERENCES public.whatsapp_messages(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente', 'publicado', 'enviado', 'confirmado', 'falha', 'duplicado')),
  attempts INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  processed_at TIMESTAMPTZ
);

-- 3. Campos aditivos usados pelo serviço Bridge; não removem dados existentes.
ALTER TABLE public.whatsapp_conversations
  ADD COLUMN IF NOT EXISTS bridge_id TEXT;

ALTER TABLE public.whatsapp_messages
  ADD COLUMN IF NOT EXISTS command_id TEXT,
  ADD COLUMN IF NOT EXISTS sender TEXT,
  ADD COLUMN IF NOT EXISTS recipient TEXT,
  ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;

ALTER TABLE public.whatsapp_webhook_events
  ADD COLUMN IF NOT EXISTS bridge_id TEXT;

-- 4. Índices de consulta, deduplicação e idempotência.
CREATE INDEX IF NOT EXISTS idx_wa_bridges_company_status
  ON public.whatsapp_bridges (company_id, bridge_id, status);

CREATE INDEX IF NOT EXISTS idx_wa_commands_bridge_status
  ON public.whatsapp_commands (company_id, bridge_id, status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_commands_idempotency_active
  ON public.whatsapp_commands (company_id, idempotency_key)
  WHERE status IN ('pendente', 'publicado', 'enviado', 'confirmado');

CREATE INDEX IF NOT EXISTS idx_wa_conversations_bridge
  ON public.whatsapp_conversations (company_id, bridge_id, last_message_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_messages_command_id
  ON public.whatsapp_messages (command_id)
  WHERE command_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_wa_contacts_phone
  ON public.whatsapp_contacts (company_id, phone_e164);

CREATE INDEX IF NOT EXISTS idx_wa_webhook_events_bridge
  ON public.whatsapp_webhook_events (bridge_id, received_at DESC);

-- 5. Permite os modos já usados pelo sistema, sem bloquear cloud_api_oficial.
ALTER TABLE public.whatsapp_connections
  DROP CONSTRAINT IF EXISTS whatsapp_connections_connection_mode_check;

ALTER TABLE public.whatsapp_connections
  ADD CONSTRAINT whatsapp_connections_connection_mode_check
  CHECK (connection_mode IN ('cloud_api_oficial', 'evolution_api', 'baileys', 'bridge_ably'));

-- 6. Isolamento por empresa. O acesso operacional do backend usa service_role.
ALTER TABLE public.whatsapp_bridges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_commands ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_isolation_policy ON public.whatsapp_bridges;
CREATE POLICY company_isolation_policy
  ON public.whatsapp_bridges
  FOR ALL
  USING (company_id = public.current_user_company_id())
  WITH CHECK (company_id = public.current_user_company_id());

DROP POLICY IF EXISTS company_isolation_policy ON public.whatsapp_commands;
CREATE POLICY company_isolation_policy
  ON public.whatsapp_commands
  FOR ALL
  USING (company_id = public.current_user_company_id())
  WITH CHECK (company_id = public.current_user_company_id());

REVOKE ALL ON TABLE public.whatsapp_bridges, public.whatsapp_commands FROM anon, authenticated;
GRANT ALL ON TABLE public.whatsapp_bridges, public.whatsapp_commands TO service_role;

-- PostgREST schema cache reload after the DDL transaction.
NOTIFY pgrst, 'reload schema';
