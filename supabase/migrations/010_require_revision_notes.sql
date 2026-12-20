-- ============================================================================
-- n8n-kalibrasi | Migration 010: Mandatory Revision Notes (ISO 17025 §7.10)
-- & Blind Revision Email Fetcher for Technician Notification
-- ============================================================================

-- 1. Enforce non-empty p_notes when Manager Teknik / QA requests REVISION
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
         ledger_stage, worksheet_spreadsheet_id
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

    UPDATE public.calibration_order_items
    SET ledger_stage   = v_next_stage,
        cert_no        = v_cert_no,
        cert_done_date = coalesce(cert_done_date, CURRENT_DATE)
    WHERE id = p_item_id;
  ELSE
    v_cert_no := v_item.cert_no;

    UPDATE public.calibration_order_items
    SET ledger_stage = v_next_stage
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

-- 2. Token-gated Blind Fetcher for n8n Technician Revision Email (ISO 17025 §4.1 + §7.10)
--    Intentionally excludes customer/owner name & commercial prices!
CREATE OR REPLACE FUNCTION public.rpc_get_item_for_revision_email(
  p_item_id uuid,
  p_token   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor      text;
  v_row        record;
  v_last_rev   record;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');

  SELECT
    i.id, i.no_order, i.sheet_row_number, i.instrument_name, i.lingkup_code,
    i.ik_code, i.kan_status, i.location, i.target_date, i.ledger_stage,
    i.worksheet_spreadsheet_id, i.assigned_technician_name,
    p.email AS technician_email, p.full_name AS technician_full_name
  INTO v_row
  FROM public.calibration_order_items i
  LEFT JOIN public.personnel_authorizations p ON p.id = i.assigned_technician_id
  WHERE i.id = p_item_id;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'Calibration item tidak ditemukan: %', p_item_id USING ERRCODE = 'P0002';
  END IF;

  SELECT id, actor_id, actor_role, event_time, payload->>'notes' AS revision_notes
  INTO v_last_rev
  FROM public.audit_ledger_events
  WHERE entity_type = 'calibration_order_items'
    AND entity_id = p_item_id::text
    AND event_type = 'QA_REVISION_REQUIRED'
  ORDER BY id DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'actor', v_actor,
    'item', jsonb_build_object(
      'id', v_row.id,
      'no_order', v_row.no_order,
      'sheet_row_number', v_row.sheet_row_number,
      'instrument_name', v_row.instrument_name,
      'lingkup_code', v_row.lingkup_code,
      'ik_code', v_row.ik_code,
      'kan_status', v_row.kan_status,
      'location', v_row.location,
      'target_date', v_row.target_date,
      'ledger_stage', v_row.ledger_stage,
      'worksheet_spreadsheet_id', v_row.worksheet_spreadsheet_id,
      'assigned_technician_name', coalesce(v_row.assigned_technician_name, v_row.technician_full_name),
      'technician_email', v_row.technician_email
    ),
    'revision', CASE WHEN v_last_rev.id IS NOT NULL THEN jsonb_build_object(
      'audit_event_id', v_last_rev.id,
      'reviewer_name', v_last_rev.actor_id,
      'reviewer_role', v_last_rev.actor_role,
      'event_time', v_last_rev.event_time,
      'notes', v_last_rev.revision_notes
    ) ELSE NULL END
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_item_for_revision_email(uuid, text) TO anon, authenticated;
