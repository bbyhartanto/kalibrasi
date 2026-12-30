-- ============================================================================
-- n8n-kalibrasi | Migration 016: Aggregate Receiving Jobs (INLAB + ONSITE) &
-- Per-Item Arrival / FM-TK-01 Sticker Print Tracking (ISO/IEC 17025 §7.4)
-- ============================================================================

-- 1. Add per-item physical arrival & FM-TK-01 print tracking columns
ALTER TABLE public.calibration_order_items
  ADD COLUMN IF NOT EXISTS received_at          timestamptz,
  ADD COLUMN IF NOT EXISTS received_by          text,
  ADD COLUMN IF NOT EXISTS receiving_condition  text
    CHECK (receiving_condition IS NULL OR receiving_condition IN ('OK', 'NOTE', 'DAMAGED')),
  ADD COLUMN IF NOT EXISTS receiving_notes      text,
  ADD COLUMN IF NOT EXISTS fm_tk01_printed_at   timestamptz,
  ADD COLUMN IF NOT EXISTS fm_tk01_printed_by   text;

CREATE INDEX IF NOT EXISTS idx_order_items_received_at ON public.calibration_order_items (received_at);
CREATE INDEX IF NOT EXISTS idx_order_items_fm_tk01_printed_at ON public.calibration_order_items (fm_tk01_printed_at);

-- Backfill already-progressed INLAB items so existing active lab jobs appear as received
UPDATE public.calibration_order_items
SET
  received_at         = coalesce(received_at, lab_in_date::timestamptz, assigned_at, created_at),
  receiving_condition = coalesce(receiving_condition, 'OK')
WHERE received_at IS NULL
  AND ledger_stage IN (
    'RECEIVED', 'ASSIGNED', 'IN_PROGRESS', 'PRE_AUDIT_PASSED',
    'SUBMITTED_FOR_QA', 'CERT_APPROVED', 'SHIPPED', 'DELIVERED', 'REVISION_REQUIRED'
  )
  AND upper(coalesce(location, 'INLAB')) NOT LIKE '%ONSITE%'
  AND upper(coalesce(location, 'INLAB')) NOT LIKE '%ON SITE%';

-- 2. Extend receiving_inspections write policy to include DESPATCHMENT (Manager Teknik)
ALTER POLICY "rbac_receiving_insert" ON public.receiving_inspections
  WITH CHECK (
    public.current_user_role() IN (
      'SUPER_ADMIN', 'RECEIVING', 'ADMIN', 'SUPERVISOR', 'QUALITY_MANAGER', 'DESPATCHMENT'
    )
  );

-- 3. Aggregate Receiving Jobs RPC (all active calibration jobs across orders, INLAB + ONSITE)
CREATE OR REPLACE FUNCTION public.rpc_get_receiving_jobs(
  p_include_done boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_jobs jsonb;
BEGIN
  v_role := public.current_user_role();
  IF v_role IS NULL OR v_role NOT IN (
    'SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT',
    'ADMIN', 'RECEIVING', 'TECHNICIAN'
  ) THEN
    RAISE EXCEPTION 'Forbidden: Anda tidak memiliki akses ke halaman Penerimaan Alat' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(j ORDER BY
    CASE j.readiness_status
      WHEN 'INLAB_PENDING' THEN 1
      WHEN 'ONSITE_READY'  THEN 2
      WHEN 'INLAB_RECEIVED' THEN 3
      ELSE 4
    END,
    j.target_date ASC NULLS LAST,
    j.no_order DESC,
    j.sheet_row_number ASC
  ), '[]'::jsonb)
  INTO v_jobs
  FROM (
    SELECT
      i.id,
      i.no_order,
      i.source_month,
      i.sheet_row_number,
      i.line_no,
      o.order_date,
      o.po_number,
      CASE WHEN v_role = 'TECHNICIAN' THEN NULL ELSE o.po_company END AS po_company,
      CASE WHEN v_role = 'TECHNICIAN' THEN NULL ELSE o.cert_company END AS cert_company,
      i.instrument_name,
      i.qty,
      i.unit,
      i.lab,
      i.sub_lab,
      i.lingkup_code,
      i.kan_status,
      coalesce(nullif(btrim(i.location), ''), 'INLAB') AS location,
      (
        upper(coalesce(i.location, 'INLAB')) LIKE '%ONSITE%'
        OR upper(coalesce(i.location, 'INLAB')) LIKE '%ON SITE%'
      ) AS is_onsite,
      CASE
        WHEN upper(coalesce(i.location, 'INLAB')) LIKE '%ONSITE%'
          OR upper(coalesce(i.location, 'INLAB')) LIKE '%ON SITE%' THEN 'ONSITE_READY'
        WHEN i.received_at IS NOT NULL THEN 'INLAB_RECEIVED'
        ELSE 'INLAB_PENDING'
      END AS readiness_status,
      i.ik_code,
      i.cert_no,
      i.lab_in_date,
      i.target_date,
      i.work_status,
      i.ledger_stage,
      i.assigned_technician_id,
      i.assigned_technician_name,
      i.received_at,
      i.received_by,
      i.receiving_condition,
      i.receiving_notes,
      i.fm_tk01_printed_at,
      i.fm_tk01_printed_by
    FROM public.calibration_order_items i
    JOIN public.calibration_orders o ON o.no_order = i.no_order
    WHERE i.ledger_stage <> 'CANCELLED'
      AND coalesce(upper(o.work_status), '') <> 'BTL'
      AND (
        p_include_done = true
        OR i.ledger_stage NOT IN ('CERT_APPROVED', 'SHIPPED', 'DELIVERED')
      )
  ) j;

  RETURN jsonb_build_object(
    'ok', true,
    'jobs', v_jobs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_receiving_jobs(boolean) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_receiving_jobs(boolean) FROM PUBLIC, anon;

-- 4. Batch Confirm / Revert Physical Arrival RPC (ISO/IEC 17025 §7.4 + ALCOA+)
CREATE OR REPLACE FUNCTION public.rpc_confirm_items_received(
  p_item_ids       uuid[],
  p_condition      text DEFAULT 'OK',
  p_notes          text DEFAULT NULL,
  p_physical_ok    boolean DEFAULT true,
  p_function_ok    boolean DEFAULT true,
  p_sdm_ok         boolean DEFAULT true,
  p_std_ok         boolean DEFAULT true,
  p_seal_condition text DEFAULT 'Baik / Utuh',
  p_undo           boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile    record;
  v_cond       text := upper(coalesce(nullif(btrim(p_condition), ''), 'OK'));
  v_clean_note text := nullif(btrim(coalesce(p_notes, '')), '');
  v_seal       text := coalesce(nullif(btrim(p_seal_condition), ''), 'Baik / Utuh');
  v_updated    integer := 0;
  v_orders     text[];
  v_audit_id   bigint;
BEGIN
  SELECT id, full_name, role, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL OR v_profile.role NOT IN (
    'SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT', 'ADMIN', 'RECEIVING'
  ) THEN
    RAISE EXCEPTION 'Forbidden: role Anda tidak berwenang mencatat penerimaan alat' USING ERRCODE = '42501';
  END IF;

  IF p_item_ids IS NULL OR array_length(p_item_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Pilih minimal 1 alat untuk diperbarui status penerimaannya' USING ERRCODE = '22023';
  END IF;

  IF v_cond NOT IN ('OK', 'NOTE', 'DAMAGED') THEN
    RAISE EXCEPTION 'Kondisi penerimaan tidak valid: %', v_cond USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(DISTINCT no_order)
  INTO v_orders
  FROM public.calibration_order_items
  WHERE id = ANY(p_item_ids);

  IF p_undo THEN
    UPDATE public.calibration_order_items
    SET
      received_at         = NULL,
      received_by         = NULL,
      receiving_condition = NULL,
      receiving_notes     = NULL,
      ledger_stage        = CASE
        WHEN ledger_stage = 'RECEIVED' AND assigned_technician_id IS NULL THEN 'ORDER_CREATED'
        ELSE ledger_stage
      END
    WHERE id = ANY(p_item_ids);

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    INSERT INTO public.audit_ledger_events (
      event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
    )
    VALUES (
      'ITEMS_RECEIVED_REVERTED',
      'calibration_order_items',
      p_item_ids[1]::text,
      v_orders[1],
      v_profile.full_name,
      v_profile.role,
      'web_receiving',
      jsonb_build_object(
        'item_ids', p_item_ids,
        'item_count', v_updated,
        'orders', v_orders
      )
    )
    RETURNING id INTO v_audit_id;

    RETURN jsonb_build_object(
      'ok', true,
      'action', 'reverted',
      'updated_count', v_updated,
      'audit_event_id', v_audit_id
    );
  END IF;

  UPDATE public.calibration_order_items
  SET
    received_at         = now(),
    received_by         = v_profile.full_name,
    receiving_condition = v_cond,
    receiving_notes     = v_clean_note,
    lab_in_date         = coalesce(lab_in_date, CURRENT_DATE),
    ledger_stage        = CASE
      WHEN ledger_stage = 'ORDER_CREATED' THEN 'RECEIVED'
      ELSE ledger_stage
    END
  WHERE id = ANY(p_item_ids);

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- Record per-item ISO/IEC 17025 §7.4 acceptance inspection log
  INSERT INTO public.receiving_inspections (
    no_order, order_item_id, physical_ok, function_ok, sdm_ok, std_ok,
    accessories_notes, seal_condition, inspected_by
  )
  SELECT
    i.no_order,
    i.id,
    coalesce(p_physical_ok, true),
    coalesce(p_function_ok, true),
    coalesce(p_sdm_ok, true),
    coalesce(p_std_ok, true),
    v_clean_note,
    v_seal,
    v_profile.full_name
  FROM public.calibration_order_items i
  WHERE i.id = ANY(p_item_ids);

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    'ITEMS_RECEIVED_CONFIRMED',
    'calibration_order_items',
    p_item_ids[1]::text,
    v_orders[1],
    v_profile.full_name,
    v_profile.role,
    'web_receiving',
    jsonb_build_object(
      'iso_clause', 'ISO/IEC 17025 §7.4',
      'item_ids', p_item_ids,
      'item_count', v_updated,
      'orders', v_orders,
      'condition', v_cond,
      'notes', v_clean_note,
      'seal_condition', v_seal,
      'physical_ok', p_physical_ok,
      'function_ok', p_function_ok,
      'sdm_ok', p_sdm_ok,
      'std_ok', p_std_ok
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'action', 'confirmed',
    'updated_count', v_updated,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_confirm_items_received(uuid[], text, text, boolean, boolean, boolean, boolean, text, boolean) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_confirm_items_received(uuid[], text, text, boolean, boolean, boolean, boolean, text, boolean) FROM PUBLIC, anon;

-- 5. Batch Mark FM-TK-01 Printed RPC (cross-order sticker/card tracking)
CREATE OR REPLACE FUNCTION public.rpc_mark_fm_tk01_printed(
  p_item_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile  record;
  v_updated  integer := 0;
  v_orders   text[];
  v_audit_id bigint;
BEGIN
  SELECT id, full_name, role, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL OR v_profile.role NOT IN (
    'SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT',
    'ADMIN', 'RECEIVING', 'TECHNICIAN'
  ) THEN
    RAISE EXCEPTION 'Forbidden: role Anda tidak berwenang mencetak FM-TK-01' USING ERRCODE = '42501';
  END IF;

  IF p_item_ids IS NULL OR array_length(p_item_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'updated_count', 0);
  END IF;

  SELECT array_agg(DISTINCT no_order)
  INTO v_orders
  FROM public.calibration_order_items
  WHERE id = ANY(p_item_ids);

  UPDATE public.calibration_order_items
  SET
    fm_tk01_printed_at = now(),
    fm_tk01_printed_by = v_profile.full_name
  WHERE id = ANY(p_item_ids);

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    'FM_TK01_BATCH_PRINTED',
    'calibration_order_items',
    p_item_ids[1]::text,
    v_orders[1],
    v_profile.full_name,
    v_profile.role,
    'web_receiving',
    jsonb_build_object(
      'item_ids', p_item_ids,
      'item_count', v_updated,
      'orders', v_orders
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'updated_count', v_updated,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_mark_fm_tk01_printed(uuid[]) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_mark_fm_tk01_printed(uuid[]) FROM PUBLIC, anon;

-- 6. Update rpc_get_despatch_board to expose physical readiness & FM-TK-01 print status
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
      o.order_date, o.po_number, o.po_company, o.cert_company,
      i.instrument_name, i.qty, i.unit, i.lab, i.sub_lab, i.lingkup_code,
      i.kan_status, coalesce(nullif(btrim(i.location), ''), 'INLAB') AS location,
      (
        upper(coalesce(i.location, 'INLAB')) LIKE '%ONSITE%'
        OR upper(coalesce(i.location, 'INLAB')) LIKE '%ON SITE%'
      ) AS is_onsite,
      CASE
        WHEN upper(coalesce(i.location, 'INLAB')) LIKE '%ONSITE%'
          OR upper(coalesce(i.location, 'INLAB')) LIKE '%ON SITE%' THEN 'ONSITE_READY'
        WHEN i.received_at IS NOT NULL THEN 'INLAB_RECEIVED'
        ELSE 'INLAB_PENDING'
      END AS readiness_status,
      i.ik_code, i.cert_no,
      i.worksheet_spreadsheet_id,
      pdf.drive_url AS final_pdf_url, pdf.sha256_hash AS final_pdf_sha256,
      i.lab_in_date, i.target_date, i.work_status, i.ledger_stage,
      i.revision_count, i.revision_notes, i.revision_requested_at, i.revision_requested_by,
      i.received_at, i.received_by, i.receiving_condition, i.receiving_notes,
      i.fm_tk01_printed_at, i.fm_tk01_printed_by,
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
