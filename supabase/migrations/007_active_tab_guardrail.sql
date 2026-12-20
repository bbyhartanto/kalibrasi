-- ============================================================================
-- n8n-kalibrasi | Migration 007: Active-Tab Guardrail & Anti-Shadow Copy
-- Enforces ISO/IEC 17025 §7.5 & §8.3 (Control of Technical Records & Copies)
--   1. Adds item_evidences.record_status ('ACTIVE' | 'SUPERSEDED' | 'ARCHIVED')
--   2. Adds public.rpc_verify_active_worksheet(p_spreadsheet_id text)
--      -> Verdicts: VERIFIED_ACTIVE | UNCONTROLLED_COPY | SUPERSEDED_OR_LOCKED | WRONG_TECHNICIAN
--   3. Hardens rpc_technician_update_job_stage against mismatched spreadsheet IDs
-- ============================================================================

-- 1. Track active vs superseded evidence records (never delete — ALCOA+)
ALTER TABLE public.item_evidences
  ADD COLUMN IF NOT EXISTS record_status text NOT NULL DEFAULT 'ACTIVE'
  CHECK (record_status IN ('ACTIVE', 'SUPERSEDED', 'ARCHIVED'));

CREATE INDEX IF NOT EXISTS idx_item_evidences_record_status
  ON public.item_evidences (record_status);

-- 2. Active-Tab Verification RPC for Chrome Extension v0.4.1
CREATE OR REPLACE FUNCTION public.rpc_verify_active_worksheet(
  p_spreadsheet_id text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile        record;
  v_clean_id       text := nullif(btrim(coalesce(p_spreadsheet_id, '')), '');
  v_item           record;
  v_evidence       record;
  v_official_sheet text;
  v_owner_display  text;
  v_suggested_jobs jsonb := '[]'::jsonb;
BEGIN
  SELECT id, email, full_name, role, personnel_auth_id, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL THEN
    RAISE EXCEPTION 'Authentication required or inactive user' USING ERRCODE = '42501';
  END IF;

  IF v_clean_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'verdict', 'UNCONTROLLED_COPY',
      'allow_write', false,
      'allow_submit', false,
      'reason', 'Spreadsheet ID tidak valid.'
    );
  END IF;

  -- Check if active official worksheet in calibration_order_items
  SELECT
    i.id,
    i.no_order,
    i.sheet_row_number,
    i.instrument_name,
    i.lingkup_code,
    i.ik_code,
    i.kan_status,
    i.location,
    i.target_date,
    i.ledger_stage,
    i.worksheet_spreadsheet_id,
    i.assigned_technician_id,
    i.assigned_technician_name,
    coalesce(o.cert_company, o.po_company, '-') AS real_owner
  INTO v_item
  FROM public.calibration_order_items i
  JOIN public.calibration_orders o ON o.no_order = i.no_order
  WHERE i.worksheet_spreadsheet_id = v_clean_id
  ORDER BY i.updated_at DESC
  LIMIT 1;

  -- Case A: Found as current worksheet_spreadsheet_id on an order item
  IF v_item.id IS NOT NULL THEN
    v_owner_display := CASE
      WHEN v_profile.role = 'TECHNICIAN' THEN '[BLIND — ISO/IEC 17025 §4.1]'
      ELSE v_item.real_owner
    END;

    -- Locked after QA Approval / Shipped / Delivered / Cancelled
    IF v_item.ledger_stage IN ('CERT_APPROVED', 'SHIPPED', 'DELIVERED', 'CANCELLED') THEN
      RETURN jsonb_build_object(
        'ok', true,
        'verdict', 'SUPERSEDED_OR_LOCKED',
        'allow_write', false,
        'allow_submit', false,
        'reason', 'Rekaman terkunci (Read-Only): pekerjaan ini sudah berstatus ' || v_item.ledger_stage || ' (ALCOA+).',
        'item', jsonb_build_object(
          'id', v_item.id,
          'no_order', v_item.no_order,
          'sheet_row_number', v_item.sheet_row_number,
          'instrument_name', v_item.instrument_name,
          'lingkup_code', v_item.lingkup_code,
          'ik_code', v_item.ik_code,
          'ledger_stage', v_item.ledger_stage,
          'owner_display', v_owner_display,
          'worksheet_spreadsheet_id', v_item.worksheet_spreadsheet_id
        )
      );
    END IF;

    -- Technician trying to open another technician's official sheet
    IF v_profile.role = 'TECHNICIAN'
       AND v_item.assigned_technician_id IS DISTINCT FROM v_profile.personnel_auth_id THEN
      RETURN jsonb_build_object(
        'ok', true,
        'verdict', 'WRONG_TECHNICIAN',
        'allow_write', false,
        'allow_submit', false,
        'reason', 'Worksheet resmi ini ditugaskan ke teknisi lain. Akses Workbench dibatasi sesuai ISO/IEC 17025 §4.1 & §6.2.',
        'item', jsonb_build_object(
          'id', v_item.id,
          'no_order', v_item.no_order,
          'sheet_row_number', v_item.sheet_row_number,
          'lingkup_code', v_item.lingkup_code,
          'ik_code', v_item.ik_code,
          'ledger_stage', v_item.ledger_stage
        )
      );
    END IF;

    -- Non-workbench roles
    IF v_profile.role NOT IN ('TECHNICIAN', 'SUPERVISOR', 'QUALITY_MANAGER', 'SUPER_ADMIN') THEN
      RETURN jsonb_build_object(
        'ok', true,
        'verdict', 'WRONG_TECHNICIAN',
        'allow_write', false,
        'allow_submit', false,
        'reason', 'Role Anda tidak memiliki otorisasi eksekusi Workbench Google Sheets (§6.2).'
      );
    END IF;

    -- Verified active official worksheet!
    RETURN jsonb_build_object(
      'ok', true,
      'verdict', 'VERIFIED_ACTIVE',
      'allow_write', true,
      'allow_submit', v_item.ledger_stage IN ('ASSIGNED', 'IN_PROGRESS', 'PRE_AUDIT_PASSED', 'REVISION_REQUIRED'),
      'reason', 'Worksheet resmi terverifikasi di Audit Ledger (' || v_item.no_order || ' #' || v_item.sheet_row_number || ').',
      'item', jsonb_build_object(
        'id', v_item.id,
        'no_order', v_item.no_order,
        'sheet_row_number', v_item.sheet_row_number,
        'instrument_name', v_item.instrument_name,
        'lingkup_code', v_item.lingkup_code,
        'ik_code', v_item.ik_code,
        'kan_status', v_item.kan_status,
        'location', v_item.location,
        'target_date', v_item.target_date,
        'ledger_stage', v_item.ledger_stage,
        'owner_display', v_owner_display,
        'assigned_technician_name', v_item.assigned_technician_name,
        'worksheet_spreadsheet_id', v_item.worksheet_spreadsheet_id
      )
    );
  END IF;

  -- Case B: Not current active sheet — check if it was previously registered (SUPERSEDED/ARCHIVED)
  SELECT e.id, e.no_order, e.order_item_id, e.file_name, e.record_status,
         i.worksheet_spreadsheet_id AS current_official_sheet,
         i.sheet_row_number, i.instrument_name, i.ik_code, i.ledger_stage
  INTO v_evidence
  FROM public.item_evidences e
  LEFT JOIN public.calibration_order_items i ON i.id = e.order_item_id
  WHERE e.drive_file_id = v_clean_id
  LIMIT 1;

  IF v_evidence.id IS NOT NULL THEN
    v_official_sheet := v_evidence.current_official_sheet;
    RETURN jsonb_build_object(
      'ok', true,
      'verdict', 'SUPERSEDED_OR_LOCKED',
      'allow_write', false,
      'allow_submit', false,
      'reason', 'File ini merupakan versi lama (SUPERSEDED) untuk ' || v_evidence.no_order || '. Gunakan Blind Worksheet resmi terbaru.',
      'official_spreadsheet_id', v_official_sheet,
      'item', jsonb_build_object(
        'id', v_evidence.order_item_id,
        'no_order', v_evidence.no_order,
        'sheet_row_number', v_evidence.sheet_row_number,
        'instrument_name', v_evidence.instrument_name,
        'ik_code', v_evidence.ik_code,
        'ledger_stage', v_evidence.ledger_stage
      )
    );
  END IF;

  -- Case C: Completely unregistered file (e.g., manual Make a copy in Google Drive -> UNCONTROLLED_COPY!)
  IF v_profile.role = 'TECHNICIAN' AND v_profile.personnel_auth_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(s ORDER BY s.target_date ASC NULLS LAST), '[]'::jsonb)
    INTO v_suggested_jobs
    FROM (
      SELECT id, no_order, sheet_row_number, instrument_name, ik_code, worksheet_spreadsheet_id, target_date
      FROM public.calibration_order_items
      WHERE assigned_technician_id = v_profile.personnel_auth_id
        AND worksheet_spreadsheet_id IS NOT NULL
        AND ledger_stage NOT IN ('CANCELLED', 'DELIVERED')
      LIMIT 3
    ) s;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'verdict', 'UNCONTROLLED_COPY',
    'allow_write', false,
    'allow_submit', false,
    'reason', 'DUPLIKAT / UNCONTROLLED COPY: Spreadsheet ini tidak terdaftar di Audit Ledger Supabase (kemungkinan hasil Make a copy manual di Google Drive). Aksi Generate & Submit dikunci sesuai ISO/IEC 17025 §7.5 & §8.3.',
    'suggested_jobs', v_suggested_jobs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_verify_active_worksheet(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_verify_active_worksheet(text) FROM PUBLIC, anon;

-- 3. Harden rpc_technician_update_job_stage: reject mismatched spreadsheet IDs at DB level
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

  IF v_item.ledger_stage IN ('CERT_APPROVED', 'SHIPPED', 'DELIVERED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Guardrail ALCOA+: job berstatus % sudah terkunci dan tidak dapat diubah', v_item.ledger_stage USING ERRCODE = '42501';
  END IF;

  IF v_profile.role = 'TECHNICIAN' AND v_item.assigned_technician_id IS DISTINCT FROM v_profile.personnel_auth_id THEN
    RAISE EXCEPTION 'Forbidden: job ini tidak ditugaskan ke akun teknisi Anda' USING ERRCODE = '42501';
  END IF;

  IF v_profile.role NOT IN ('TECHNICIAN', 'SUPERVISOR', 'QUALITY_MANAGER', 'SUPER_ADMIN') THEN
    RAISE EXCEPTION 'Forbidden: role Anda tidak memiliki izin workbench kalibrasi' USING ERRCODE = '42501';
  END IF;

  -- Defense-in-depth ISO 17025 §7.5: reject submitting from an uncontrolled/duplicate Google Sheet!
  IF v_item.worksheet_spreadsheet_id IS NOT NULL
     AND v_clean_ss IS NOT NULL
     AND v_clean_ss <> v_item.worksheet_spreadsheet_id THEN
    RAISE EXCEPTION 'Guardrail ISO 17025 §7.5: Spreadsheet aktif (%) tidak cocok dengan Blind Worksheet resmi (%) untuk job ini',
      v_clean_ss, v_item.worksheet_spreadsheet_id USING ERRCODE = '42501';
  END IF;

  UPDATE public.calibration_order_items
  SET ledger_stage             = p_stage,
      worksheet_spreadsheet_id = coalesce(worksheet_spreadsheet_id, v_clean_ss)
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
      'spreadsheet_id', coalesce(v_item.worksheet_spreadsheet_id, v_clean_ss)
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'ledger_stage', p_stage,
    'worksheet_spreadsheet_id', coalesce(v_item.worksheet_spreadsheet_id, v_clean_ss),
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_technician_update_job_stage(uuid, text, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_technician_update_job_stage(uuid, text, text) FROM PUBLIC, anon;
