-- ============================================================================
-- n8n-kalibrasi | Migration 006: Despatch Blind Worksheet Provisioner RPCs
-- Supports automated Google Drive OAuth2 Template Copy + Blind Header Pre-fill
-- Upholds ISO/IEC 17025 §4.1 (Impartiality / Blind Mode — no owner data returned)
-- and §7.5 (Technical Records linked in item_evidences + ALCOA+ audit ledger)
-- ============================================================================

-- 1. Include worksheet_spreadsheet_id in rpc_get_despatch_board output
CREATE OR REPLACE FUNCTION public.rpc_get_despatch_board(p_no_order text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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

  SELECT coalesce(jsonb_agg(t ORDER BY t.full_name ASC), '[]'::jsonb)
  INTO v_technicians
  FROM (
    SELECT
      id, full_name, email, role, ik_code, lingkup_code, lingkup_codes,
      authorized_ik_codes, auth_level, valid_until, daily_capacity_hours,
      title_label, avatar_color, is_active
    FROM public.personnel_authorizations
    WHERE role = 'TECHNICIAN' AND is_active = true
  ) t;

  SELECT coalesce(jsonb_agg(m ORDER BY m.lingkup_code ASC, m.ik_code ASC), '[]'::jsonb)
  INTO v_methods
  FROM (
    SELECT ik_code, title, lingkup_code, kan_accredited, default_hours, template_spreadsheet_id
    FROM public.calibration_methods
    WHERE is_active = true
  ) m;

  SELECT coalesce(jsonb_agg(o ORDER BY o.order_date DESC NULLS LAST, o.no_order DESC), '[]'::jsonb)
  INTO v_orders
  FROM (
    SELECT no_order, source_month, order_date, po_number, po_company, cert_company, row_count, work_status
    FROM public.calibration_orders
    WHERE coalesce(upper(work_status), '') <> 'BTL'
  ) o;

  SELECT coalesce(jsonb_agg(j ORDER BY
    CASE j.priority WHEN 'URGENT' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'NORMAL' THEN 3 ELSE 4 END,
    j.no_order DESC, j.sheet_row_number ASC
  ), '[]'::jsonb)
  INTO v_jobs
  FROM (
    SELECT
      i.id, i.no_order, i.source_month, i.sheet_row_number, i.line_no,
      o.po_number, o.po_company, o.cert_company,
      i.instrument_name, i.qty, i.unit, i.lab, i.sub_lab, i.lingkup_code,
      i.kan_status, i.location, i.ik_code, i.cert_no,
      i.worksheet_spreadsheet_id,
      i.lab_in_date, i.target_date, i.work_status, i.ledger_stage,
      i.assigned_technician_id, i.assigned_technician_name, i.assigned_at, i.assigned_by,
      i.estimated_hours, i.priority
    FROM public.calibration_order_items i
    JOIN public.calibration_orders o ON o.no_order = i.no_order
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

-- 2. Token-gated Blind Item Fetcher for n8n Worksheet Provisioner
--    Intentionally excludes po_company, cert_company, and all commercial pricing (ISO 17025 §4.1)
CREATE OR REPLACE FUNCTION public.rpc_get_item_for_provision(
  p_item_id uuid,
  p_token   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor             text;
  v_row               record;
  v_fallback_registry record;
  v_scope_obj         jsonb;
  v_target_folder_id  text;
  v_target_folder_lbl text;
  v_ws_root_id        text;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');

  SELECT
    i.id,
    i.no_order,
    i.source_month,
    i.sheet_row_number,
    i.line_no,
    i.instrument_name,
    i.lab,
    i.sub_lab,
    i.lingkup_code,
    i.kan_status,
    i.location,
    i.ik_code,
    i.cert_no,
    i.worksheet_spreadsheet_id,
    i.lab_in_date,
    i.target_date,
    i.ledger_stage,
    i.assigned_technician_id,
    i.assigned_technician_name,
    o.order_date,
    m.title AS ik_title,
    m.template_spreadsheet_id,
    p.email AS technician_email,
    p.full_name AS technician_full_name,
    r.worksheet_scopes,
    r.subfolders
  INTO v_row
  FROM public.calibration_order_items i
  JOIN public.calibration_orders o ON o.no_order = i.no_order
  LEFT JOIN public.calibration_methods m ON m.ik_code = i.ik_code
  LEFT JOIN public.personnel_authorizations p ON p.id = i.assigned_technician_id
  LEFT JOIN public.monthly_drive_registry r ON r.year_month = i.source_month
  WHERE i.id = p_item_id;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'Calibration item tidak ditemukan: %', p_item_id USING ERRCODE = 'P0002';
  END IF;

  -- Resolve target 07_Worksheet/<Lingkup> folder from item's source_month, or fallback to latest active non-historical month
  IF v_row.worksheet_scopes IS NOT NULL AND v_row.lingkup_code IS NOT NULL THEN
    v_scope_obj := v_row.worksheet_scopes -> v_row.lingkup_code;
    v_target_folder_id := nullif(v_scope_obj ->> 'id', '');
    v_target_folder_lbl := nullif(v_scope_obj ->> 'folderName', '');
  END IF;

  IF v_target_folder_id IS NULL AND v_row.subfolders IS NOT NULL THEN
    v_ws_root_id := nullif(v_row.subfolders -> '07_Worksheet' ->> 'id', '');
    v_target_folder_id := v_ws_root_id;
    v_target_folder_lbl := '07_Worksheet';
  END IF;

  IF v_target_folder_id IS NULL THEN
    SELECT worksheet_scopes, subfolders
    INTO v_fallback_registry
    FROM public.monthly_drive_registry
    WHERE is_active = true AND is_historical = false
    ORDER BY year_month DESC
    LIMIT 1;

    IF v_fallback_registry.worksheet_scopes IS NOT NULL AND v_row.lingkup_code IS NOT NULL THEN
      v_scope_obj := v_fallback_registry.worksheet_scopes -> v_row.lingkup_code;
      v_target_folder_id := nullif(v_scope_obj ->> 'id', '');
      v_target_folder_lbl := nullif(v_scope_obj ->> 'folderName', '');
    END IF;

    IF v_target_folder_id IS NULL AND v_fallback_registry.subfolders IS NOT NULL THEN
      v_target_folder_id := nullif(v_fallback_registry.subfolders -> '07_Worksheet' ->> 'id', '');
      v_target_folder_lbl := '07_Worksheet';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'actor', v_actor,
    'item', jsonb_build_object(
      'id', v_row.id,
      'no_order', v_row.no_order,
      'source_month', v_row.source_month,
      'sheet_row_number', v_row.sheet_row_number,
      'line_no', v_row.line_no,
      'instrument_name', v_row.instrument_name,
      'lab', v_row.lab,
      'sub_lab', v_row.sub_lab,
      'lingkup_code', v_row.lingkup_code,
      'kan_status', v_row.kan_status,
      'location', v_row.location,
      'ik_code', v_row.ik_code,
      'ik_title', v_row.ik_title,
      'template_spreadsheet_id', v_row.template_spreadsheet_id,
      'cert_no', v_row.cert_no,
      'worksheet_spreadsheet_id', v_row.worksheet_spreadsheet_id,
      'lab_in_date', v_row.lab_in_date,
      'target_date', v_row.target_date,
      'order_date', v_row.order_date,
      'ledger_stage', v_row.ledger_stage,
      'assigned_technician_id', v_row.assigned_technician_id,
      'assigned_technician_name', coalesce(v_row.assigned_technician_name, v_row.technician_full_name),
      'technician_email', v_row.technician_email,
      'target_folder_id', v_target_folder_id,
      'target_folder_name', v_target_folder_lbl
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_item_for_provision(uuid, text) TO anon, authenticated;

-- 3. Token-gated Linker: saves newly provisioned Blind Worksheet ID, evidence index & ALCOA+ audit log
CREATE OR REPLACE FUNCTION public.rpc_link_provisioned_worksheet(
  p_item_id        uuid,
  p_spreadsheet_id text,
  p_file_name      text,
  p_drive_url      text,
  p_folder_id      text DEFAULT NULL,
  p_shared_with    text DEFAULT NULL,
  p_template_id    text DEFAULT NULL,
  p_token          text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor       text;
  v_item        record;
  v_evidence_id uuid;
  v_audit_id    bigint;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');

  IF nullif(btrim(coalesce(p_spreadsheet_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_spreadsheet_id wajib diisi' USING ERRCODE = '22023';
  END IF;

  SELECT id, no_order, sheet_row_number, instrument_name, lingkup_code, ik_code,
         assigned_technician_id, assigned_technician_name, worksheet_spreadsheet_id
  INTO v_item
  FROM public.calibration_order_items
  WHERE id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Calibration item tidak ditemukan: %', p_item_id USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.calibration_order_items
  SET worksheet_spreadsheet_id = btrim(p_spreadsheet_id),
      updated_at = now()
  WHERE id = p_item_id;

  INSERT INTO public.item_evidences (
    no_order,
    order_item_id,
    folder_category,
    file_name,
    drive_file_id,
    drive_url,
    mime_type,
    created_by
  )
  VALUES (
    v_item.no_order,
    p_item_id,
    '07_Worksheet',
    coalesce(nullif(btrim(p_file_name), ''), v_item.no_order || '_R' || v_item.sheet_row_number),
    btrim(p_spreadsheet_id),
    coalesce(nullif(btrim(p_drive_url), ''), 'https://docs.google.com/spreadsheets/d/' || btrim(p_spreadsheet_id) || '/edit'),
    'application/vnd.google-apps.spreadsheet',
    v_actor
  )
  ON CONFLICT (drive_file_id) DO UPDATE SET
    order_item_id = EXCLUDED.order_item_id,
    file_name     = EXCLUDED.file_name,
    drive_url     = EXCLUDED.drive_url
  RETURNING id INTO v_evidence_id;

  INSERT INTO public.audit_ledger_events (
    event_type,
    entity_type,
    entity_id,
    no_order,
    actor_id,
    actor_role,
    source,
    payload
  )
  VALUES (
    'WORKSHEET_PROVISIONED',
    'calibration_order_items',
    p_item_id::text,
    v_item.no_order,
    v_actor,
    'N8N_PROVISIONER',
    'n8n',
    jsonb_build_object(
      'iso_clause', 'ISO/IEC 17025 §4.1 & §7.5',
      'blind_mode', true,
      'sheet_row_number', v_item.sheet_row_number,
      'instrument_name', v_item.instrument_name,
      'lingkup_code', v_item.lingkup_code,
      'ik_code', v_item.ik_code,
      'assigned_technician_name', v_item.assigned_technician_name,
      'spreadsheet_id', btrim(p_spreadsheet_id),
      'previous_spreadsheet_id', v_item.worksheet_spreadsheet_id,
      'file_name', p_file_name,
      'drive_url', p_drive_url,
      'folder_id', p_folder_id,
      'template_id', p_template_id,
      'shared_with', p_shared_with,
      'evidence_id', v_evidence_id
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'no_order', v_item.no_order,
    'spreadsheet_id', btrim(p_spreadsheet_id),
    'evidence_id', v_evidence_id,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_link_provisioned_worksheet(uuid, text, text, text, text, text, text, text) TO anon, authenticated;
