-- ============================================================================
-- MIGRATION 007 — Integração WhatsApp Bridge Local (Baileys + Ably Realtime)
-- Adiciona apenas estruturas faltantes preservando tabelas e dados existentes.
-- ============================================================================

-- 0. Garante tabela segura para armazenar ABLY_API_KEY e segredos do Bridge no PostgreSQL
CREATE TABLE IF NOT EXISTS public.app_runtime_config (
  key TEXT PRIMARY KEY,
  value_encrypted TEXT NOT NULL,
  is_secret BOOLEAN NOT NULL DEFAULT true,
  category TEXT NOT NULL DEFAULT 'geral',
  description TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.app_runtime_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.app_runtime_config FROM anon, authenticated;

-- 1. Permite modo 'bridge_ably' na tabela existente whatsapp_connections caso utilizada
ALTER TABLE public.whatsapp_connections
  DROP CONSTRAINT IF EXISTS whatsapp_connections_connection_mode_check;

ALTER TABLE public.whatsapp_connections
  ADD CONSTRAINT whatsapp_connections_connection_mode_check
  CHECK (connection_mode IN ('evolution_api', 'baileys', 'bridge_ably'));

-- 2. WHATSAPP_BRIDGES (Controle de estado/heartbeat de múltiplos Bridges locais)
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, bridge_id)
);

-- 3. WHATSAPP_COMMANDS (Fila/auditoria e idempotência de comandos ERP -> Bridge via Ably)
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  processed_at TIMESTAMPTZ
);

-- 4. Extensões aditivas nas tabelas existentes (sem duplicar tabelas)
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

-- 5. Índices e restrições de unicidade / performance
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

-- 6. Segurança RLS com isolamento por company_id
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['whatsapp_bridges', 'whatsapp_commands']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS company_isolation_policy ON public.%I;', t);
    EXECUTE format(
      'CREATE POLICY company_isolation_policy ON public.%I FOR ALL USING (company_id IN (SELECT company_id FROM public.profiles WHERE id = auth.uid()));',
      t
    );
  END LOOP;
END $$;

-- ============================================================================
-- ROLLBACK REVERSÍVEL (executar manualmente apenas se desejar reverter 007)
-- ============================================================================
-- DROP INDEX IF EXISTS public.idx_wa_webhook_events_bridge;
-- DROP INDEX IF EXISTS public.idx_wa_contacts_phone;
-- DROP INDEX IF EXISTS public.idx_wa_messages_command_id;
-- DROP INDEX IF EXISTS public.idx_wa_conversations_bridge;
-- DROP INDEX IF EXISTS public.idx_wa_commands_idempotency_active;
-- DROP INDEX IF EXISTS public.idx_wa_commands_bridge_status;
-- DROP INDEX IF EXISTS public.idx_wa_bridges_company_status;
-- ALTER TABLE public.whatsapp_webhook_events DROP COLUMN IF EXISTS bridge_id;
-- ALTER TABLE public.whatsapp_messages DROP COLUMN IF EXISTS received_at, DROP COLUMN IF EXISTS sent_at, DROP COLUMN IF EXISTS recipient, DROP COLUMN IF EXISTS sender, DROP COLUMN IF EXISTS command_id;
-- ALTER TABLE public.whatsapp_conversations DROP COLUMN IF EXISTS bridge_id;
-- DROP TABLE IF EXISTS public.whatsapp_commands;
-- DROP TABLE IF EXISTS public.whatsapp_bridges;
-- ALTER TABLE public.whatsapp_connections DROP CONSTRAINT IF EXISTS whatsapp_connections_connection_mode_check;
-- ALTER TABLE public.whatsapp_connections ADD CONSTRAINT whatsapp_connections_connection_mode_check CHECK (connection_mode IN ('evolution_api', 'baileys'));
