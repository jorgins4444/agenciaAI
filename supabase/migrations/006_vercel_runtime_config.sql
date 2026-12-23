-- ============================================================================
-- 006: Tabela de variáveis de ambiente / configuração de runtime no banco
-- Permite hospedar na Vercel definindo apenas SUPABASE_URL e
-- SUPABASE_SERVICE_ROLE_KEY no painel da Vercel; todas as demais variáveis
-- (Gemini, Tavily, Evolution API, Pagamentos, Hostinger, Workers, Sessão)
-- ficam salvas e protegidas nesta tabela.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.app_runtime_config (
  key TEXT PRIMARY KEY,
  value_encrypted TEXT NOT NULL,
  is_secret BOOLEAN NOT NULL DEFAULT true,
  category TEXT NOT NULL DEFAULT 'geral',
  description TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Segurança: habilita RLS sem políticas públicas (nega acesso anon/authenticated).
-- Apenas o backend usando SUPABASE_SERVICE_ROLE_KEY lê ou grava esta tabela.
ALTER TABLE public.app_runtime_config ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.app_runtime_config FROM anon, authenticated;
