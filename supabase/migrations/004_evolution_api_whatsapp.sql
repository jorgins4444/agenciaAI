-- ============================================================================
-- MIGRATION 004 — Evolution API (WhatsApp por QR Code + Conexão Persistente)
-- Substitui a constraint antiga da Meta Cloud API e adiciona campos de keepalive
-- e reconexão automática sem perda de sessão.
-- ============================================================================

ALTER TABLE public.whatsapp_connections
  DROP CONSTRAINT IF EXISTS whatsapp_connections_connection_mode_check;

ALTER TABLE public.whatsapp_connections
  DROP CONSTRAINT IF EXISTS whatsapp_connections_status_check;

ALTER TABLE public.whatsapp_connections
  ADD COLUMN IF NOT EXISTS instance_name TEXT,
  ADD COLUMN IF NOT EXISTS evolution_api_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS session_state TEXT NOT NULL DEFAULT 'desconhecido',
  ADD COLUMN IF NOT EXISTS auto_reconnect BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS always_online BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS keepalive_interval_sec INTEGER NOT NULL DEFAULT 45,
  ADD COLUMN IF NOT EXISTS reconnect_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_ping_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT;

UPDATE public.whatsapp_connections
SET
  connection_mode = 'evolution_api',
  instance_name = COALESCE(instance_name, phone_number_id),
  status = CASE
    WHEN status = 'aguardando_autorizacao' THEN 'aguardando_qr'
    ELSE status
  END
WHERE connection_mode <> 'evolution_api' OR instance_name IS NULL;

ALTER TABLE public.whatsapp_connections
  ALTER COLUMN connection_mode SET DEFAULT 'evolution_api';

ALTER TABLE public.whatsapp_connections
  ADD CONSTRAINT whatsapp_connections_connection_mode_check
  CHECK (connection_mode IN ('evolution_api'));

ALTER TABLE public.whatsapp_connections
  ADD CONSTRAINT whatsapp_connections_status_check
  CHECK (status IN ('conectado', 'aguardando_qr', 'reconectando', 'desconectado', 'erro'));

CREATE INDEX IF NOT EXISTS idx_wa_conn_instance
  ON public.whatsapp_connections (company_id, instance_name);
