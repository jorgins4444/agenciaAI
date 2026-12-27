-- Equipe de três agentes especializados — migration aditiva.
-- Não altera as tabelas legadas nem ativa agentes automaticamente.

CREATE TABLE IF NOT EXISTS public.ai_team_agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  slug TEXT NOT NULL CHECK (slug IN ('jorge-prospeccao', 'jorge-silva-comercial', 'jorge-cardoso-programador')),
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  system_instructions TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  autonomy_mode TEXT NOT NULL DEFAULT 'manual'
    CHECK (autonomy_mode IN ('assistido', 'aprovacao_obrigatoria', 'manual')),
  allowed_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  denied_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, slug)
);

CREATE TABLE IF NOT EXISTS public.ai_team_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL UNIQUE REFERENCES public.companies(id) ON DELETE CASCADE,
  states JSONB NOT NULL DEFAULT '["AL","BA","CE","MA","PB","PE","PI","RN","SE"]'::jsonb,
  priority_cities JSONB NOT NULL DEFAULT '[]'::jsonb,
  products JSONB NOT NULL DEFAULT '["Sites institucionais","Catálogos digitais","Lojas virtuais","Sistemas personalizados"]'::jsonb,
  daily_lead_goal INTEGER NOT NULL DEFAULT 30 CHECK (daily_lead_goal BETWEEN 1 AND 500),
  timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  business_hours JSONB NOT NULL DEFAULT '{"start":"09:00","end":"18:00","weekdays":["seg","ter","qua","qui","sex"]}'::jsonb,
  require_human_approval_before_proposal BOOLEAN NOT NULL DEFAULT TRUE,
  require_human_approval_before_contact BOOLEAN NOT NULL DEFAULT TRUE,
  require_human_approval_before_production BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.ai_agent_executions
  ADD COLUMN IF NOT EXISTS agent_id UUID REFERENCES public.ai_team_agents(id) ON DELETE SET NULL;
ALTER TABLE public.ai_agent_tasks
  ADD COLUMN IF NOT EXISTS agent_id UUID REFERENCES public.ai_team_agents(id) ON DELETE SET NULL;
ALTER TABLE public.ai_agent_logs
  ADD COLUMN IF NOT EXISTS agent_id UUID REFERENCES public.ai_team_agents(id) ON DELETE SET NULL;
ALTER TABLE public.ai_human_handoffs
  ADD COLUMN IF NOT EXISTS agent_id UUID REFERENCES public.ai_team_agents(id) ON DELETE SET NULL;

ALTER TABLE public.ai_team_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_team_operations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_isolation_policy ON public.ai_team_agents;
CREATE POLICY company_isolation_policy ON public.ai_team_agents
  FOR ALL USING (company_id IN (SELECT company_id FROM public.profiles WHERE id = auth.uid()))
  WITH CHECK (company_id IN (SELECT company_id FROM public.profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS company_isolation_policy ON public.ai_team_operations;
CREATE POLICY company_isolation_policy ON public.ai_team_operations
  FOR ALL USING (company_id IN (SELECT company_id FROM public.profiles WHERE id = auth.uid()))
  WITH CHECK (company_id IN (SELECT company_id FROM public.profiles WHERE id = auth.uid()));

CREATE INDEX IF NOT EXISTS idx_ai_team_agents_company_enabled
  ON public.ai_team_agents (company_id, enabled);
CREATE INDEX IF NOT EXISTS idx_ai_team_tasks_agent
  ON public.ai_agent_tasks (agent_id, status, next_run_at);
CREATE INDEX IF NOT EXISTS idx_ai_team_executions_agent
  ON public.ai_agent_executions (agent_id, created_at DESC);
