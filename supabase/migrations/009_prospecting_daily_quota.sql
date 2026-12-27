-- Cota diária atômica do agente Jorge — Prospecção.
-- Evita ultrapassar 30 leads em execuções simultâneas/serverless.

CREATE TABLE IF NOT EXISTS public.ai_prospecting_daily_counters (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  work_date DATE NOT NULL,
  reserved_count INTEGER NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, work_date)
);

ALTER TABLE public.ai_prospecting_daily_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_prospecting_daily_counters FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_prospecting_daily_counters TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_ai_prospecting_quota(
  p_company_id UUID,
  p_work_date DATE,
  p_goal INTEGER,
  p_existing_count INTEGER,
  p_requested INTEGER
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_count INTEGER;
BEGIN
  IF p_goal < 1 OR p_requested < 1 OR p_existing_count < 0 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.ai_prospecting_daily_counters (company_id, work_date, reserved_count)
  VALUES (p_company_id, p_work_date, p_existing_count)
  ON CONFLICT (company_id, work_date) DO NOTHING;

  UPDATE public.ai_prospecting_daily_counters
  SET reserved_count = GREATEST(reserved_count, p_existing_count) + p_requested, updated_at = NOW()
  WHERE company_id = p_company_id
    AND work_date = p_work_date
    AND GREATEST(reserved_count, p_existing_count) + p_requested <= p_goal
  RETURNING reserved_count INTO v_count;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_ai_prospecting_quota(
  p_company_id UUID,
  p_work_date DATE,
  p_amount INTEGER
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_count INTEGER;
BEGIN
  UPDATE public.ai_prospecting_daily_counters
  SET reserved_count = GREATEST(0, reserved_count - GREATEST(0, p_amount)), updated_at = NOW()
  WHERE company_id = p_company_id AND work_date = p_work_date
  RETURNING reserved_count INTO v_count;
  RETURN COALESCE(v_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_ai_prospecting_quota(UUID, DATE, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_ai_prospecting_quota(UUID, DATE, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_prospecting_quota(UUID, DATE, INTEGER, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_ai_prospecting_quota(UUID, DATE, INTEGER) TO service_role;
