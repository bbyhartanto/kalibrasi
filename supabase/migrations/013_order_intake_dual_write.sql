-- ============================================================================
-- n8n-kalibrasi | Migration 013: Frontend Order Intake (PO Masuk) & Dual-Write
-- (Supabase SSOT + Monitoring_Order_YYYY_MM Google Sheet Writer)
-- ============================================================================

ALTER TABLE public.calibration_orders
  ADD COLUMN IF NOT EXISTS sheet_synced    boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS sheet_row_start integer,
  ADD COLUMN IF NOT EXISTS sheet_row_end   integer;

-- 1. Preview next atomic No Order (e.g. DAS26,0003) for a given source_month
CREATE OR REPLACE FUNCTION public.rpc_get_next_order_no_preview(
  p_source_month text DEFAULT '2026-01'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month   text := coalesce(nullif(btrim(p_source_month), ''), '2026-01');
  v_yy      text;
  v_prefix  text;
  v_max_seq integer := 0;
  v_reg     record;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT year_month, year, month, label, monitoring_sheet_id, monitoring_sheet_name, monitoring_sheet_url
  INTO v_reg
  FROM public.monthly_drive_registry
  WHERE year_month = v_month;

  IF v_reg.year_month IS NULL THEN
    RAISE EXCEPTION 'Bulan monitoring "%" belum terdaftar di monthly_drive_registry', v_month USING ERRCODE = 'P0002';
  END IF;

  v_yy := right(coalesce(v_reg.year::text, left(v_month, 4)), 2);
  v_prefix := 'DAS' || v_yy || ',';

  SELECT coalesce(max(
    CASE
      WHEN no_order ~ ('^' || v_prefix || '\d+$')
      THEN substring(no_order FROM (length(v_prefix) + 1))::integer
      ELSE 0
    END
  ), 0)
  INTO v_max_seq
  FROM public.calibration_orders;

  RETURN jsonb_build_object(
    'ok', true,
    'source_month', v_reg.year_month,
    'month_label', v_reg.label,
    'prefix', v_prefix,
    'next_seq', v_max_seq + 1,
    'next_no_order', v_prefix || lpad((v_max_seq + 1)::text, 4, '0'),
    'monitoring_sheet_id', v_reg.monitoring_sheet_id,
    'monitoring_sheet_name', v_reg.monitoring_sheet_name,
    'monitoring_sheet_url', v_reg.monitoring_sheet_url
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_next_order_no_preview(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_next_order_no_preview(text) FROM PUBLIC, anon;

-- 2. Atomic Order Intake RPC (RBAC: SUPER_ADMIN, QUALITY_MANAGER, SUPERVISOR, ADMIN)
CREATE OR REPLACE FUNCTION public.rpc_create_order_intake(
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile       record;
  v_month         text;
  v_reg           record;
  v_yy            text;
  v_prefix        text;
  v_max_seq       integer := 0;
  v_next_seq      integer;
  v_no_order      text;
  v_order_date    date;
  v_po_number     text;
  v_po_company    text;
  v_po_address    text;
  v_cert_company  text;
  v_cert_address  text;
  v_pic           text;
  v_phone         text;
  v_email         text;
  v_items         jsonb;
  v_item          jsonb;
  v_idx           integer := 0;
  v_qty           numeric;
  v_unit          text;
  v_unit_price    numeric;
  v_amount        numeric;
  v_ppn_rate      numeric;
  v_ppn           numeric;
  v_pph           numeric;
  v_transport     numeric;
  v_kan           text;
  v_loc           text;
  v_lab_in        date;
  v_target        date;
  v_instr_name    text;
  v_sum_qty       numeric := 0;
  v_sum_amount    numeric := 0;
  v_sum_ppn       numeric := 0;
  v_sum_pph       numeric := 0;
  v_sum_transport numeric := 0;
  v_sub_total     numeric := 0;
  v_kan_arr       text[] := ARRAY[]::text[];
  v_loc_arr       text[] := ARRAY[]::text[];
  v_created_items jsonb := '[]'::jsonb;
  v_item_id       uuid;
  v_audit_id      bigint;
BEGIN
  SELECT id, email, full_name, role, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL OR v_profile.role NOT IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Forbidden: hanya Admin Order / Penyelia / Manager Mutu / Super Admin yang dapat membuat order baru' USING ERRCODE = '42501';
  END IF;

  v_month        := coalesce(nullif(btrim(p_payload->>'source_month'), ''), '2026-01');
  v_po_number    := nullif(btrim(coalesce(p_payload->>'po_number', '')), '');
  v_po_company   := nullif(btrim(coalesce(p_payload->>'po_company', '')), '');
  v_po_address   := nullif(btrim(coalesce(p_payload->>'po_address', '')), '');
  v_cert_company := coalesce(nullif(btrim(coalesce(p_payload->>'cert_company', '')), ''), v_po_company);
  v_cert_address := coalesce(nullif(btrim(coalesce(p_payload->>'cert_address', '')), ''), v_po_address);
  v_pic          := nullif(btrim(coalesce(p_payload->>'pic', '')), '');
  v_phone        := nullif(btrim(coalesce(p_payload->>'phone', '')), '');
  v_email        := nullif(btrim(coalesce(p_payload->>'email', '')), '');
  v_order_date   := coalesce(public.try_parse_date(p_payload->>'order_date'), CURRENT_DATE);
  v_ppn_rate     := coalesce((p_payload->>'ppn_rate')::numeric, 0.11);
  v_items        := coalesce(p_payload->'items', '[]'::jsonb);

  IF v_po_company IS NULL THEN
    RAISE EXCEPTION 'Nama perusahaan pemesan (Pemilik PO) wajib diisi' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(v_items) <> 'array' OR jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 baris alat kalibrasi wajib diisi' USING ERRCODE = '22023';
  END IF;

  SELECT year_month, year, month, label, monitoring_sheet_id, monitoring_sheet_name
  INTO v_reg
  FROM public.monthly_drive_registry
  WHERE year_month = v_month AND is_historical = false;

  IF v_reg.year_month IS NULL THEN
    RAISE EXCEPTION 'Bulan monitoring aktif "%" tidak ditemukan di monthly_drive_registry', v_month USING ERRCODE = 'P0002';
  END IF;

  v_yy     := right(coalesce(v_reg.year::text, left(v_month, 4)), 2);
  v_prefix := 'DAS' || v_yy || ',';

  -- Advisory lock guarantees zero duplicate No Order under concurrent Admin intake
  PERFORM pg_advisory_xact_lock(hashtext('kalibrasi_order_intake_' || v_prefix));

  SELECT coalesce(max(
    CASE
      WHEN no_order ~ ('^' || v_prefix || '\d+$')
      THEN substring(no_order FROM (length(v_prefix) + 1))::integer
      ELSE 0
    END
  ), 0)
  INTO v_max_seq
  FROM public.calibration_orders;

  v_next_seq := v_max_seq + 1;
  v_no_order := v_prefix || lpad(v_next_seq::text, 4, '0');

  -- Pre-validate & compute rollups
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items)
  LOOP
    v_idx        := v_idx + 1;
    v_instr_name := nullif(btrim(coalesce(v_item->>'instrument_name', '')), '');
    IF v_instr_name IS NULL THEN
      RAISE EXCEPTION 'Baris alat #% tidak memiliki nama alat', v_idx USING ERRCODE = '22023';
    END IF;
    v_qty        := greatest(coalesce(nullif(btrim(coalesce(v_item->>'qty', '')), '')::numeric, 1), 1);
    v_unit_price := greatest(coalesce(nullif(btrim(coalesce(v_item->>'unit_price', '')), '')::numeric, 0), 0);
    v_amount     := round(v_qty * v_unit_price, 2);
    v_ppn        := round(v_amount * greatest(v_ppn_rate, 0), 2);
    v_pph        := greatest(coalesce(nullif(btrim(coalesce(v_item->>'pph', '')), '')::numeric, 0), 0);
    v_transport  := greatest(coalesce(nullif(btrim(coalesce(v_item->>'transport_fee', '')), '')::numeric, 0), 0);
    v_kan        := upper(coalesce(nullif(btrim(coalesce(v_item->>'kan_status', '')), ''), 'KAN'));
    v_loc        := upper(coalesce(nullif(btrim(coalesce(v_item->>'location', '')), ''), 'INLAB'));

    v_sum_qty       := v_sum_qty + v_qty;
    v_sum_amount    := v_sum_amount + v_amount;
    v_sum_ppn       := v_sum_ppn + v_ppn;
    v_sum_pph       := v_sum_pph + v_pph;
    v_sum_transport := v_sum_transport + v_transport;

    IF NOT (v_kan = ANY(v_kan_arr)) THEN v_kan_arr := array_append(v_kan_arr, v_kan); END IF;
    IF NOT (v_loc = ANY(v_loc_arr)) THEN v_loc_arr := array_append(v_loc_arr, v_loc); END IF;
  END LOOP;

  v_sub_total := round(v_sum_amount + v_sum_ppn + v_sum_transport - v_sum_pph, 2);

  -- Insert calibration_orders header
  INSERT INTO public.calibration_orders (
    no_order, source_month, seq_no, order_date,
    po_number, po_numbers, has_po,
    po_company, po_address, cert_company, cert_address,
    pic, phone, email,
    work_status, review_status,
    row_count, items_qty_sum, items_amount_sum, ppn_sum, pph_sum,
    sub_total, effective_value, total_paid, balance_due,
    labs, kan_statuses, locations, work_statuses,
    items_total_active, items_assigned_count, items_completed_count,
    lifecycle_status, sheet_synced, synced_at
  )
  VALUES (
    v_no_order, v_month, v_next_seq, v_order_date,
    v_po_number, CASE WHEN v_po_number IS NOT NULL THEN ARRAY[v_po_number] ELSE ARRAY[]::text[] END, (v_po_number IS NOT NULL),
    v_po_company, v_po_address, v_cert_company, v_cert_address,
    v_pic, v_phone, v_email,
    'OPEN', 'APPROVED',
    v_idx, v_sum_qty, v_sum_amount, v_sum_ppn, v_sum_pph,
    v_sub_total, v_sub_total, 0, v_sub_total,
    ARRAY[]::text[], v_kan_arr, v_loc_arr, ARRAY['OPEN']::text[],
    v_idx, 0, 0,
    'PLANNING', false, now()
  );

  -- Insert N calibration_order_items rows (placeholder sheet_row_number = 9000 + line_no until GSheet push)
  v_idx := 0;
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items)
  LOOP
    v_idx        := v_idx + 1;
    v_instr_name := btrim(v_item->>'instrument_name');
    v_qty        := greatest(coalesce(nullif(btrim(coalesce(v_item->>'qty', '')), '')::numeric, 1), 1);
    v_unit       := coalesce(nullif(btrim(coalesce(v_item->>'unit', '')), ''), 'Unit');
    v_unit_price := greatest(coalesce(nullif(btrim(coalesce(v_item->>'unit_price', '')), '')::numeric, 0), 0);
    v_amount     := round(v_qty * v_unit_price, 2);
    v_ppn        := round(v_amount * greatest(v_ppn_rate, 0), 2);
    v_pph        := greatest(coalesce(nullif(btrim(coalesce(v_item->>'pph', '')), '')::numeric, 0), 0);
    v_transport  := greatest(coalesce(nullif(btrim(coalesce(v_item->>'transport_fee', '')), '')::numeric, 0), 0);
    v_kan        := upper(coalesce(nullif(btrim(coalesce(v_item->>'kan_status', '')), ''), 'KAN'));
    v_loc        := upper(coalesce(nullif(btrim(coalesce(v_item->>'location', '')), ''), 'INLAB'));
    v_lab_in     := coalesce(public.try_parse_date(v_item->>'lab_in_date'), v_order_date);
    v_target     := coalesce(public.try_parse_date(v_item->>'target_date'), v_lab_in + 5);

    INSERT INTO public.calibration_order_items (
      no_order, source_month, sheet_row_number, line_no, po_number,
      instrument_name, qty, unit,
      unit_price, amount, ppn, pph, transport_fee, sub_total, total_paid, balance_due,
      kan_status, location,
      lab_in_date, target_date,
      work_status, ledger_stage, priority
    )
    VALUES (
      v_no_order, v_month, 9000 + v_idx, v_idx, v_po_number,
      v_instr_name, v_qty, v_unit,
      v_unit_price, v_amount, v_ppn, v_pph, v_transport,
      CASE WHEN v_idx = 1 THEN v_sub_total ELSE NULL END,
      0,
      CASE WHEN v_idx = 1 THEN v_sub_total ELSE NULL END,
      v_kan, v_loc,
      v_lab_in, v_target,
      'OPEN', 'ORDER_CREATED', 'NORMAL'
    )
    RETURNING id INTO v_item_id;

    v_created_items := v_created_items || jsonb_build_array(jsonb_build_object(
      'id', v_item_id,
      'line_no', v_idx,
      'instrument_name', v_instr_name
    ));
  END LOOP;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    'ORDER_CREATED',
    'calibration_orders',
    v_no_order,
    v_no_order,
    v_profile.full_name,
    v_profile.role,
    'web_order_intake',
    jsonb_build_object(
      'iso_clause', 'ISO/IEC 17025 §7.1',
      'source_month', v_month,
      'po_number', v_po_number,
      'po_company', v_po_company,
      'cert_company', v_cert_company,
      'item_count', v_idx,
      'sub_total', v_sub_total,
      'monitoring_sheet_id', v_reg.monitoring_sheet_id
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'no_order', v_no_order,
    'seq_no', v_next_seq,
    'source_month', v_month,
    'monitoring_sheet_id', v_reg.monitoring_sheet_id,
    'monitoring_sheet_name', v_reg.monitoring_sheet_name,
    'item_count', v_idx,
    'sub_total', v_sub_total,
    'items', v_created_items,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_create_order_intake(jsonb) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_create_order_intake(jsonb) FROM PUBLIC, anon;

-- 3. Token-gated Fetcher for n8n Monitoring GSheet Writer
CREATE OR REPLACE FUNCTION public.rpc_get_order_for_sheet_push(
  p_no_order text,
  p_token    text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor text;
  v_ord   record;
  v_reg   record;
  v_items jsonb;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');

  SELECT
    no_order, source_month, seq_no, order_date,
    po_number, po_company, po_address,
    cert_company, cert_address, pic, phone, email,
    work_status, sub_total, sheet_synced, sheet_row_start, sheet_row_end
  INTO v_ord
  FROM public.calibration_orders
  WHERE no_order = btrim(p_no_order);

  IF v_ord.no_order IS NULL THEN
    RAISE EXCEPTION 'Order "%" tidak ditemukan', p_no_order USING ERRCODE = 'P0002';
  END IF;

  SELECT year_month, label, monitoring_sheet_id, monitoring_sheet_name, monitoring_sheet_url
  INTO v_reg
  FROM public.monthly_drive_registry
  WHERE year_month = v_ord.source_month;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'line_no', i.line_no,
    'sheet_row_number', i.sheet_row_number,
    'instrument_name', i.instrument_name,
    'qty', i.qty,
    'unit', i.unit,
    'unit_price', i.unit_price,
    'pph', i.pph,
    'transport_fee', i.transport_fee,
    'lab', i.lab,
    'sub_lab', i.sub_lab,
    'kan_status', i.kan_status,
    'location', i.location,
    'lab_in_date', i.lab_in_date,
    'target_date', i.target_date,
    'work_status', i.work_status
  ) ORDER BY coalesce(i.line_no, i.sheet_row_number) ASC, i.created_at ASC), '[]'::jsonb)
  INTO v_items
  FROM public.calibration_order_items i
  WHERE i.no_order = v_ord.no_order
    AND i.ledger_stage <> 'CANCELLED';

  RETURN jsonb_build_object(
    'ok', true,
    'actor', v_actor,
    'order', to_jsonb(v_ord),
    'registry', to_jsonb(v_reg),
    'items', v_items
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_order_for_sheet_push(text, text) TO anon, authenticated;

-- 4. Token-gated Confirmation RPC after n8n writes rows to Monitoring GSheet
--    Updates placeholder sheet_row_number (9001..) to exact GSheet row numbers (11..)
--    and updates monthly_drive_registry.last_modified_time to prevent Reconciler echo!
CREATE OR REPLACE FUNCTION public.rpc_mark_order_sheet_pushed(
  p_no_order      text,
  p_row_mappings  jsonb,
  p_modified_time timestamptz DEFAULT NULL,
  p_token         text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor      text;
  v_month      text;
  v_map        jsonb;
  v_min_row    integer;
  v_max_row    integer;
  v_audit_id   bigint;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');

  SELECT source_month INTO v_month
  FROM public.calibration_orders
  WHERE no_order = btrim(p_no_order);

  IF v_month IS NULL THEN
    RAISE EXCEPTION 'Order "%" tidak ditemukan', p_no_order USING ERRCODE = 'P0002';
  END IF;

  -- Two-pass update prevents unique constraint collision on (no_order, sheet_row_number)
  IF jsonb_typeof(p_row_mappings) = 'array' AND jsonb_array_length(p_row_mappings) > 0 THEN
    UPDATE public.calibration_order_items
    SET sheet_row_number = -100000 - abs(sheet_row_number)
    WHERE no_order = btrim(p_no_order)
      AND id IN (
        SELECT (m->>'item_id')::uuid
        FROM jsonb_array_elements(p_row_mappings) m
        WHERE m->>'item_id' IS NOT NULL
      );

    FOR v_map IN SELECT * FROM jsonb_array_elements(p_row_mappings)
    LOOP
      UPDATE public.calibration_order_items
      SET sheet_row_number = (v_map->>'row_number')::integer
      WHERE id = (v_map->>'item_id')::uuid
        AND no_order = btrim(p_no_order);
    END LOOP;

    SELECT min((m->>'row_number')::integer), max((m->>'row_number')::integer)
    INTO v_min_row, v_max_row
    FROM jsonb_array_elements(p_row_mappings) m;
  END IF;

  UPDATE public.calibration_orders
  SET sheet_synced    = true,
      sheet_row_start = coalesce(v_min_row, sheet_row_start),
      sheet_row_end   = coalesce(v_max_row, sheet_row_end),
      synced_at       = now()
  WHERE no_order = btrim(p_no_order);

  IF p_modified_time IS NOT NULL THEN
    UPDATE public.monthly_drive_registry
    SET last_modified_time = greatest(coalesce(last_modified_time, p_modified_time), p_modified_time),
        last_synced_at     = now()
    WHERE year_month = v_month;
  END IF;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    'ORDER_PUSHED_TO_MONITORING_SHEET',
    'calibration_orders',
    btrim(p_no_order),
    btrim(p_no_order),
    v_actor,
    'SYSTEM',
    'n8n_order_sheet_push',
    jsonb_build_object(
      'source_month', v_month,
      'sheet_row_start', v_min_row,
      'sheet_row_end', v_max_row,
      'rows_written', coalesce(jsonb_array_length(p_row_mappings), 0),
      'modified_time', p_modified_time
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'no_order', btrim(p_no_order),
    'source_month', v_month,
    'sheet_row_start', v_min_row,
    'sheet_row_end', v_max_row,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_mark_order_sheet_pushed(text, jsonb, timestamptz, text) TO anon, authenticated;
