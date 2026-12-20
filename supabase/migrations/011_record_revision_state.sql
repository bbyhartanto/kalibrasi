-- ============================================================================
-- n8n-kalibrasi | Migration 011: Record Revision State on Calibration Jobs
-- Adds dedicated revision tracking columns on calibration_order_items
-- (revision_count, revision_notes, revision_requested_at, revision_requested_by)
-- and exposes them in rpc_qa_review_job & rpc_get_despatch_board so Despatch
-- technician cards clearly display "Sedang Revisi" with recorded notes (§7.10).
-- ============================================================================

-- 1. Add persistent revision tracking columns on calibration_order_items
ALTER TABLE public.calibration_order_items
  ADD COLUMN IF NOT EXISTS revision_count        integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS revision_notes        text,
  ADD COLUMN IF NOT EXISTS revision_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS revision_requested_by text;

-- 2. Backfill existing revision history from immutable audit_ledger_events
WITH rev_stats AS (
  SELECT
    entity_id::uuid AS item_id,
    count(*)::integer AS rev_cnt,
    (array_agg(payload->>'notes' ORDER BY id DESC))[1] AS latest_notes,
    (array_agg(event_time ORDER BY id DESC))[1] AS latest_at,
    (array_agg(actor_id ORDER BY id DESC))[1] AS latest_by
  FROM public.audit_ledger_events
  WHERE event_type = 'QA_REVISION_REQUIRED'
    AND entity_type = 'calibration_order_items'
    AND entity_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  GROUP BY entity_id::uuid
)
UPDATE public.calibration_order_items i
SET
  revision_count        = greatest(i.revision_count, s.rev_cnt),
  revision_notes        = coalesce(i.revision_notes, s.latest_notes),
  revision_requested_at = coalesce(i.revision_requested_at, s.latest_at),
  revision_requested_by = coalesce(i.revision_requested_by, s.latest_by)
FROM rev_stats s
WHERE i.id = s.item_id;

-- 3. Update rpc_qa_review_job to persist revision metadata on calibration_order_items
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
  v_cert_no    text;
  v_clean_note text := nullif(btrim(coalesce(p_notes, '')), '');
  v_rev_count  integer;
  v_rev_at     timestamptz;
  v_rev_by     text;
  v_audit_id   bigint;
  v_order_life text;
  v_done_cnt   integer;
  v_tot_cnt    integer;
BEGIN
  SELECT id, email, full_name, role, can_despatch, personnel_auth_id, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL OR NOT (
    v_profile.role IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT')
    OR v_profile.can_despatch = true
  ) THEN
    RAISE EXCEPTION 'Forbidden: hanya Manager Teknik / Manager Mutu / Penyelia / Super Admin yang berwenang melakukan Approval' USING ERRCODE = '42501';
  END IF;

  IF upper(p_decision) NOT IN ('APPROVE', 'REVISION') THEN
    RAISE EXCEPTION 'Keputusan review harus APPROVE atau REVISION' USING ERRCODE = '22023';
  END IF;

  -- ISO/IEC 17025 §7.10: Nonconforming work / revision MUST record clear reason!
  IF upper(p_decision) = 'REVISION' AND v_clean_note IS NULL THEN
    RAISE EXCEPTION 'ISO 17025 §7.10: Alasan / catatan revisi wajib diisi saat meminta revisi kepada teknisi' USING ERRCODE = '22023';
  END IF;

  SELECT id, no_order, sheet_row_number, instrument_name, lingkup_code, ik_code,
         cert_no, assigned_technician_id, assigned_technician_name,
         ledger_stage, worksheet_spreadsheet_id,
         revision_count, revision_notes, revision_requested_at, revision_requested_by
  INTO v_item
  FROM public.calibration_order_items
  WHERE id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Job tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  -- ISO/IEC 17025 §7.8 Segregation of Duties check
  IF upper(p_decision) = 'APPROVE' AND v_item.assigned_technician_id IS NOT NULL THEN
    SELECT email INTO v_tech_email
    FROM public.personnel_authorizations
    WHERE id = v_item.assigned_technician_id;

    IF (v_profile.personnel_auth_id IS NOT NULL AND v_profile.personnel_auth_id = v_item.assigned_technician_id)
       OR (v_tech_email IS NOT NULL AND lower(v_tech_email) = lower(v_profile.email)) THEN
      RAISE EXCEPTION 'ISO 17025 §7.8 Segregation of Duties: teknisi tidak boleh meng-approve hasil kalibrasinya sendiri' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_next_stage := CASE WHEN upper(p_decision) = 'APPROVE' THEN 'CERT_APPROVED' ELSE 'REVISION_REQUIRED' END;

  IF upper(p_decision) = 'APPROVE' THEN
    v_cert_no := coalesce(
      nullif(btrim(v_item.cert_no), ''),
      to_char(CURRENT_DATE, 'YYYY') || '/DAS-' || coalesce(v_item.lingkup_code, 'LAB') || '/' ||
      lpad(v_item.sheet_row_number::text, 3, '0') || '-' || replace(v_item.no_order, ',', '')
    );
    v_rev_count := coalesce(v_item.revision_count, 0);
    v_rev_at    := v_item.revision_requested_at;
    v_rev_by    := v_item.revision_requested_by;

    UPDATE public.calibration_order_items
    SET ledger_stage   = v_next_stage,
        cert_no        = v_cert_no,
        cert_done_date = coalesce(cert_done_date, CURRENT_DATE)
    WHERE id = p_item_id;
  ELSE
    v_cert_no   := v_item.cert_no;
    v_rev_count := coalesce(v_item.revision_count, 0) + 1;
    v_rev_at    := now();
    v_rev_by    := v_profile.full_name;

    UPDATE public.calibration_order_items
    SET ledger_stage          = v_next_stage,
        revision_count        = v_rev_count,
        revision_notes        = v_clean_note,
        revision_requested_at = v_rev_at,
        revision_requested_by = v_rev_by
    WHERE id = p_item_id;
  END IF;

  SELECT lifecycle_status, items_completed_count, items_total_active
  INTO v_order_life, v_done_cnt, v_tot_cnt
  FROM public.calibration_orders
  WHERE no_order = v_item.no_order;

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
    'web_or_extension',
    jsonb_build_object(
      'iso_clause', CASE WHEN upper(p_decision) = 'APPROVE' THEN 'ISO/IEC 17025 §7.8' ELSE 'ISO/IEC 17025 §7.10' END,
      'instrument_name', v_item.instrument_name,
      'ik_code', v_item.ik_code,
      'cert_no', v_cert_no,
      'technician_name', v_item.assigned_technician_name,
      'decision', upper(p_decision),
      'notes', v_clean_note,
      'revision_count', v_rev_count,
      'spreadsheet_id', v_item.worksheet_spreadsheet_id,
      'ledger_stage', v_next_stage,
      'order_lifecycle_status', v_order_life,
      'order_progress', v_done_cnt || '/' || v_tot_cnt
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'no_order', v_item.no_order,
    'decision', upper(p_decision),
    'notes', v_clean_note,
    'reviewer_name', v_profile.full_name,
    'ledger_stage', v_next_stage,
    'cert_no', v_cert_no,
    'revision_count', v_rev_count,
    'revision_notes', CASE WHEN upper(p_decision) = 'REVISION' THEN v_clean_note ELSE v_item.revision_notes END,
    'revision_requested_at', v_rev_at,
    'revision_requested_by', v_rev_by,
    'worksheet_spreadsheet_id', v_item.worksheet_spreadsheet_id,
    'order_lifecycle_status', v_order_life,
    'order_completed_count', v_done_cnt,
    'order_total_active', v_tot_cnt,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_qa_review_job(uuid, text, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_qa_review_job(uuid, text, text) FROM PUBLIC, anon;

-- 4. Expose revision state columns in rpc_get_despatch_board
CREATE OR REPLACE FUNCTION public.rpc_get_despatch_board(p_no_order text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_technicians jsonb;
  v_orders      jsonb;
  v_jobs        jsonb;
  v_methods     jsonb;
BEGIN
  IF NOT public.can_access_despatch() THEN
    RAISE EXCEPTION 'Forbidden: role DESPATCHMENT atau akses despatchment diperlukan' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(t ORDER BY t.full_name ASC), '[]'::jsonb) INTO v_technicians
  FROM (
    SELECT id, full_name, email, role, ik_code, lingkup_code, lingkup_codes,
           authorized_ik_codes, auth_level, valid_until, daily_capacity_hours,
           title_label, avatar_color, is_active
    FROM public.personnel_authorizations WHERE role = 'TECHNICIAN' AND is_active = true
  ) t;

  SELECT coalesce(jsonb_agg(m ORDER BY m.lingkup_code ASC, m.ik_code ASC), '[]'::jsonb) INTO v_methods
  FROM (
    SELECT ik_code, title, lingkup_code, kan_accredited, default_hours, template_spreadsheet_id
    FROM public.calibration_methods WHERE is_active = true
  ) m;

  SELECT coalesce(jsonb_agg(o ORDER BY o.order_date DESC NULLS LAST, o.no_order DESC), '[]'::jsonb) INTO v_orders
  FROM (
    SELECT no_order, source_month, order_date, po_number, po_company, cert_company,
           row_count, work_status, lifecycle_status, items_completed_count, items_total_active
    FROM public.calibration_orders WHERE coalesce(upper(work_status), '') <> 'BTL'
  ) o;

  SELECT coalesce(jsonb_agg(j ORDER BY
    CASE j.ledger_stage
      WHEN 'SUBMITTED_FOR_QA' THEN 1
      WHEN 'REVISION_REQUIRED' THEN 2
      WHEN 'PRE_AUDIT_PASSED' THEN 3
      ELSE 4
    END,
    j.no_order DESC, j.sheet_row_number ASC
  ), '[]'::jsonb) INTO v_jobs
  FROM (
    SELECT
      i.id, i.no_order, i.source_month, i.sheet_row_number, i.line_no,
      o.po_number, o.po_company, o.cert_company,
      i.instrument_name, i.qty, i.unit, i.lab, i.sub_lab, i.lingkup_code,
      i.kan_status, i.location, i.ik_code, i.cert_no,
      i.worksheet_spreadsheet_id,
      pdf.drive_url AS final_pdf_url, pdf.sha256_hash AS final_pdf_sha256,
      i.lab_in_date, i.target_date, i.work_status, i.ledger_stage,
      i.revision_count, i.revision_notes, i.revision_requested_at, i.revision_requested_by,
      i.assigned_technician_id, i.assigned_technician_name, i.assigned_at, i.assigned_by,
      i.estimated_hours, i.priority
    FROM public.calibration_order_items i
    JOIN public.calibration_orders o ON o.no_order = i.no_order
    LEFT JOIN LATERAL (
      SELECT e.drive_url, e.sha256_hash FROM public.item_evidences e
      WHERE e.order_item_id = i.id AND e.folder_category = '06_Sertifikat_Final' AND e.record_status = 'ACTIVE'
      ORDER BY e.created_at DESC LIMIT 1
    ) pdf ON true
    WHERE (p_no_order IS NULL OR p_no_order = '' OR i.no_order = p_no_order)
      AND i.ledger_stage <> 'CANCELLED'
  ) j;

  RETURN jsonb_build_object(
    'ok', true,
    'technicians', v_technicians,
    'methods', v_methods,
    'orders', v_orders,
    'jobs', v_jobs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_despatch_board(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_despatch_board(text) FROM PUBLIC, anon;
