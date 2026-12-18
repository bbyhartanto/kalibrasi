-- ============================================================================
-- n8n-kalibrasi | Migration 005: Chrome Extension v0.4.0 RBAC & Blind Workbench RPCs
-- Supports:
--   1. rpc_get_my_extension_jobs()      — Blind job tickets for TECHNICIAN (§4.1/§4.2)
--                                         & QA Review queue for QUALITY_MANAGER/SUPERVISOR
--   2. rpc_technician_update_job_stage  — Technician advances ASSIGNED -> IN_PROGRESS
--                                         -> PRE_AUDIT_PASSED -> SUBMITTED_FOR_QA
--   3. rpc_qa_review_job                — QA Manager/Supervisor APPROVE or REVISION
--                                         with strict Segregation of Duties (§7.8)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_get_my_extension_jobs()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile record;
  v_my_jobs jsonb := '[]'::jsonb;
  v_qa_jobs jsonb := '[]'::jsonb;
BEGIN
  SELECT id, email, full_name, role, can_despatch, lingkup_codes, personnel_auth_id, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL THEN
    RAISE EXCEPTION 'Authentication required or inactive user' USING ERRCODE = '42501';
  END IF;

  -- Technician view: STRICTLY BLIND (no client/owner name, no price — ISO 17025 §4.1 & §4.2)
  IF v_profile.role = 'TECHNICIAN' THEN
    SELECT coalesce(jsonb_agg(j ORDER BY j.target_date ASC NULLS LAST, j.sheet_row_number ASC), '[]'::jsonb)
    INTO v_my_jobs
    FROM (
      SELECT
        i.id,
        i.no_order,
        i.source_month,
        i.sheet_row_number,
        '[BLIND — ISO 17025 §4.1]'::text AS owner_display,
        i.instrument_name,
        i.qty,
        i.unit,
        i.lingkup_code,
        i.lab,
        i.ik_code,
        i.kan_status,
        i.location,
        i.lab_in_date,
        i.target_date,
        i.ledger_stage,
        i.worksheet_spreadsheet_id,
        i.assigned_technician_id,
        i.assigned_technician_name,
        i.assigned_at,
        m.template_spreadsheet_id
      FROM public.calibration_order_items i
      LEFT JOIN public.calibration_methods m ON m.ik_code = i.ik_code
      WHERE i.assigned_technician_id = v_profile.personnel_auth_id
        AND i.ledger_stage <> 'CANCELLED'
    ) j;
  END IF;

  -- QA / Supervisor / Super Admin view: full queue of active assigned / submitted jobs
  IF v_profile.role IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR') THEN
    SELECT coalesce(jsonb_agg(q ORDER BY
      CASE q.ledger_stage
        WHEN 'SUBMITTED_FOR_QA' THEN 1
        WHEN 'PRE_AUDIT_PASSED' THEN 2
        WHEN 'REVISION_REQUIRED' THEN 3
        WHEN 'IN_PROGRESS' THEN 4
        WHEN 'ASSIGNED' THEN 5
        ELSE 6
      END,
      q.target_date ASC NULLS LAST
    ), '[]'::jsonb)
    INTO v_qa_jobs
    FROM (
      SELECT
        i.id,
        i.no_order,
        i.source_month,
        i.sheet_row_number,
        coalesce(o.cert_company, o.po_company, '-') AS owner_display,
        o.po_number,
        i.instrument_name,
        i.qty,
        i.unit,
        i.lingkup_code,
        i.lab,
        i.ik_code,
        i.kan_status,
        i.location,
        i.lab_in_date,
        i.target_date,
        i.ledger_stage,
        i.worksheet_spreadsheet_id,
        i.assigned_technician_id,
        i.assigned_technician_name,
        i.assigned_at,
        m.template_spreadsheet_id
      FROM public.calibration_order_items i
      JOIN public.calibration_orders o ON o.no_order = i.no_order
      LEFT JOIN public.calibration_methods m ON m.ik_code = i.ik_code
      WHERE i.assigned_technician_id IS NOT NULL
        AND i.ledger_stage IN ('ASSIGNED', 'IN_PROGRESS', 'PRE_AUDIT_PASSED', 'SUBMITTED_FOR_QA', 'REVISION_REQUIRED', 'CERT_APPROVED')
    ) q;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'email', v_profile.email,
      'full_name', v_profile.full_name,
      'role', v_profile.role,
      'can_despatch', v_profile.can_despatch,
      'lingkup_codes', v_profile.lingkup_codes,
      'personnel_auth_id', v_profile.personnel_auth_id
    ),
    'my_jobs', v_my_jobs,
    'qa_jobs', v_qa_jobs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_my_extension_jobs() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_my_extension_jobs() FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.rpc_technician_update_job_stage(
  p_item_id        uuid,
  p_stage          text,
  p_spreadsheet_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile  record;
  v_item     record;
  v_audit_id bigint;
  v_clean_ss text := nullif(btrim(coalesce(p_spreadsheet_id, '')), '');
BEGIN
  SELECT id, email, full_name, role, personnel_auth_id, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_stage NOT IN ('IN_PROGRESS', 'PRE_AUDIT_PASSED', 'SUBMITTED_FOR_QA') THEN
    RAISE EXCEPTION 'Stage tidak valid untuk teknisi (diizinkan: IN_PROGRESS, PRE_AUDIT_PASSED, SUBMITTED_FOR_QA)' USING ERRCODE = '22023';
  END IF;

  SELECT id, no_order, instrument_name, ik_code, assigned_technician_id, ledger_stage, worksheet_spreadsheet_id
  INTO v_item
  FROM public.calibration_order_items
  WHERE id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Job tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  IF v_profile.role = 'TECHNICIAN' AND v_item.assigned_technician_id IS DISTINCT FROM v_profile.personnel_auth_id THEN
    RAISE EXCEPTION 'Forbidden: job ini tidak ditugaskan ke akun teknisi Anda' USING ERRCODE = '42501';
  END IF;

  IF v_profile.role NOT IN ('TECHNICIAN', 'SUPERVISOR', 'QUALITY_MANAGER', 'SUPER_ADMIN') THEN
    RAISE EXCEPTION 'Forbidden: role Anda tidak memiliki izin workbench kalibrasi' USING ERRCODE = '42501';
  END IF;

  UPDATE public.calibration_order_items
  SET ledger_stage             = p_stage,
      worksheet_spreadsheet_id = coalesce(v_clean_ss, worksheet_spreadsheet_id)
  WHERE id = p_item_id;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    CASE p_stage
      WHEN 'SUBMITTED_FOR_QA' THEN 'JOB_SUBMITTED_FOR_QA'
      WHEN 'PRE_AUDIT_PASSED' THEN 'PRE_AUDIT_PASSED'
      ELSE 'JOB_IN_PROGRESS'
    END,
    'calibration_order_items',
    p_item_id::text,
    v_item.no_order,
    v_profile.full_name,
    v_profile.role,
    'chrome_extension',
    jsonb_build_object(
      'instrument_name', v_item.instrument_name,
      'ik_code', v_item.ik_code,
      'from_stage', v_item.ledger_stage,
      'to_stage', p_stage,
      'spreadsheet_id', coalesce(v_clean_ss, v_item.worksheet_spreadsheet_id)
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'ledger_stage', p_stage,
    'worksheet_spreadsheet_id', coalesce(v_clean_ss, v_item.worksheet_spreadsheet_id),
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_technician_update_job_stage(uuid, text, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_technician_update_job_stage(uuid, text, text) FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.rpc_qa_review_job(
  p_item_id  uuid,
  p_decision text,
  p_notes    text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile    record;
  v_item       record;
  v_tech_email text;
  v_next_stage text;
  v_audit_id   bigint;
BEGIN
  SELECT id, email, full_name, role, personnel_auth_id, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL OR v_profile.role NOT IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR') THEN
    RAISE EXCEPTION 'Forbidden: hanya Manager Mutu / Penyelia / Super Admin yang berwenang melakukan QA Review' USING ERRCODE = '42501';
  END IF;

  IF upper(p_decision) NOT IN ('APPROVE', 'REVISION') THEN
    RAISE EXCEPTION 'Keputusan QA harus APPROVE atau REVISION' USING ERRCODE = '22023';
  END IF;

  SELECT id, no_order, instrument_name, ik_code, assigned_technician_id, assigned_technician_name, ledger_stage, worksheet_spreadsheet_id
  INTO v_item
  FROM public.calibration_order_items
  WHERE id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Job tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  -- ISO/IEC 17025 §7.8 Segregation of Duties check
  IF upper(p_decision) = 'APPROVE' AND v_item.assigned_technician_id IS NOT NULL THEN
    SELECT email INTO v_tech_email FROM public.personnel_authorizations WHERE id = v_item.assigned_technician_id;
    IF (v_profile.personnel_auth_id IS NOT NULL AND v_profile.personnel_auth_id = v_item.assigned_technician_id)
       OR (v_tech_email IS NOT NULL AND lower(v_tech_email) = lower(v_profile.email)) THEN
      RAISE EXCEPTION 'ISO 17025 §7.8 Segregation of Duties: teknisi tidak boleh meng-approve hasil kalibrasinya sendiri' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_next_stage := CASE WHEN upper(p_decision) = 'APPROVE' THEN 'CERT_APPROVED' ELSE 'REVISION_REQUIRED' END;

  UPDATE public.calibration_order_items
  SET ledger_stage = v_next_stage
  WHERE id = p_item_id;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    CASE WHEN upper(p_decision) = 'APPROVE' THEN 'CERT_APPROVED' ELSE 'QA_REVISION_REQUIRED' END,
    'calibration_order_items',
    p_item_id::text,
    v_item.no_order,
    v_profile.full_name,
    v_profile.role,
    'chrome_extension',
    jsonb_build_object(
      'instrument_name', v_item.instrument_name,
      'ik_code', v_item.ik_code,
      'technician_name', v_item.assigned_technician_name,
      'decision', upper(p_decision),
      'notes', nullif(btrim(coalesce(p_notes, '')), ''),
      'spreadsheet_id', v_item.worksheet_spreadsheet_id,
      'ledger_stage', v_next_stage
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'decision', upper(p_decision),
    'ledger_stage', v_next_stage,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_qa_review_job(uuid, text, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_qa_review_job(uuid, text, text) FROM PUBLIC, anon;
