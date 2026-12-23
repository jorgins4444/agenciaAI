-- ============================================================================
-- MIGRATION 005 — Suporte ao modo Baileys (WhiskeySockets/Baileys) no WhatsApp
-- Permite coexistência de instâncias Evolution API e Baileys na mesma tabela.
-- ============================================================================

ALTER TABLE public.whatsapp_connections
  DROP CONSTRAINT IF EXISTS whatsapp_connections_connection_mode_check;

ALTER TABLE public.whatsapp_connections
  ADD CONSTRAINT whatsapp_connections_connection_mode_check
  CHECK (connection_mode IN ('evolution_api', 'baileys'));
