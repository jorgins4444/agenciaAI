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

-- Reserva atômica de identidades para impedir duplicidade entre workers concorrentes.
CREATE TABLE IF NOT EXISTS public.ai_prospecting_identity_keys (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  identity_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, identity_key)
);

ALTER TABLE public.ai_prospecting_identity_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_prospecting_identity_keys FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.ai_prospecting_identity_keys TO service_role;

CREATE OR REPLACE FUNCTION public.claim_ai_prospecting_identity_keys(
  p_company_id UUID,
  p_identity_keys TEXT[]
) RETURNS TEXT[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted TEXT[];
  v_expected INTEGER;
BEGIN
  SELECT COUNT(DISTINCT identity_key) INTO v_expected
  FROM unnest(COALESCE(p_identity_keys, ARRAY[]::TEXT[])) AS u(identity_key);
  IF v_expected = 0 THEN RETURN NULL; END IF;

  WITH inserted AS (
    INSERT INTO public.ai_prospecting_identity_keys (company_id, identity_key)
    SELECT p_company_id, key
    FROM (
      SELECT DISTINCT unnest(p_identity_keys) AS key
    ) AS keys
    ON CONFLICT (company_id, identity_key) DO NOTHING
    RETURNING identity_key
  )
  SELECT COALESCE(array_agg(identity_key), ARRAY[]::TEXT[])
  INTO v_inserted
  FROM inserted;

  IF COALESCE(array_length(v_inserted, 1), 0) <> v_expected THEN
    DELETE FROM public.ai_prospecting_identity_keys
    WHERE company_id = p_company_id AND identity_key = ANY(v_inserted);
    RETURN NULL;
  END IF;
  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_ai_prospecting_identity_keys(
  p_company_id UUID,
  p_identity_keys TEXT[]
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_deleted INTEGER;
BEGIN
  DELETE FROM public.ai_prospecting_identity_keys
  WHERE company_id = p_company_id
    AND identity_key = ANY(COALESCE(p_identity_keys, ARRAY[]::TEXT[]));
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_ai_prospecting_identity_keys(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_ai_prospecting_identity_keys(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_prospecting_identity_keys(UUID, TEXT[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_ai_prospecting_identity_keys(UUID, TEXT[]) TO service_role;
