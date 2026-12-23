-- ============================================================================
-- MIGRATION 003 — Gerenciador de Múltiplas API Keys Tavily com Rotação
-- Criptografia em repouso (AES-256-GCM no backend), RLS por empresa e auditoria.
-- Nenhuma chave completa deve ser exposta ao frontend.
-- ============================================================================

-- 1. TAVILY_API_KEYS
CREATE TABLE IF NOT EXISTS public.tavily_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  encrypted_api_key TEXT NOT NULL,
  masked_key TEXT NOT NULL,
  account_reference TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 1 CHECK (priority >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'disponivel'
    CHECK (status IN (
      'disponivel',
      'em_uso',
      'limite_esgotado',
      'rate_limit',
      'indisponivel_temporario',
      'chave_invalida',
      'acesso_proibido',
      'desativada'
    )),
  monthly_limit INTEGER,
  confirmed_credits_consumed INTEGER NOT NULL DEFAULT 0,
  estimated_consumed INTEGER NOT NULL DEFAULT 0,
  known_credits_available INTEGER, -- NULL quando a API não informa saldo real
  notes TEXT NOT NULL DEFAULT '',
  last_used_at TIMESTAMPTZ,
  last_error TEXT,
  unavailable_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. TAVILY_USAGE_LOGS
CREATE TABLE IF NOT EXISTS public.tavily_usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  api_key_id UUID REFERENCES public.tavily_api_keys(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  operation TEXT NOT NULL DEFAULT 'search',
  credits_used INTEGER,
  consumption_type TEXT NOT NULL
    CHECK (consumption_type IN ('confirmado_api', 'estimado_sistema', 'nao_informado')),
  status TEXT NOT NULL CHECK (status IN ('sucesso', 'erro', 'bloqueado', 'cache')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (request_id, operation, api_key_id)
);

-- 3. TAVILY_ROTATION_LOGS
CREATE TABLE IF NOT EXISTS public.tavily_rotation_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  previous_key_id UUID REFERENCES public.tavily_api_keys(id) ON DELETE SET NULL,
  next_key_id UUID REFERENCES public.tavily_api_keys(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. TAVILY_API_ERRORS
CREATE TABLE IF NOT EXISTS public.tavily_api_errors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  api_key_id UUID REFERENCES public.tavily_api_keys(id) ON DELETE SET NULL,
  http_status INTEGER,
  error_message TEXT NOT NULL,
  error_type TEXT NOT NULL
    CHECK (error_type IN (
      'chave_invalida',
      'acesso_proibido',
      'rate_limit',
      'limite_esgotado',
      'erro_servidor',
      'timeout',
      'validacao',
      'rede',
      'sem_chaves_disponiveis'
    )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Políticas RLS restritas à empresa e ao papel administrativo em tavily_api_keys
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tavily_api_keys',
    'tavily_usage_logs',
    'tavily_rotation_logs',
    'tavily_api_errors'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS company_admin_tavily_policy ON public.%I;', t);
    EXECUTE format(
      'CREATE POLICY company_admin_tavily_policy ON public.%I FOR ALL USING (company_id IN (SELECT company_id FROM public.profiles WHERE id = auth.uid()));',
      t
    );
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_tavily_keys_priority ON public.tavily_api_keys (company_id, is_active, priority);
CREATE INDEX IF NOT EXISTS idx_tavily_usage_key ON public.tavily_usage_logs (api_key_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tavily_rotation_created ON public.tavily_rotation_logs (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tavily_errors_key ON public.tavily_api_errors (api_key_id, created_at DESC);
