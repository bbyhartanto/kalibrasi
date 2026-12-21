-- ============================================================================
-- n8n-kalibrasi | Migration 015: FM-ADM-02 Print Status Tracking (§7.1)
-- Tracks whether Job Order FM-ADM-02 has been printed per order and exposes
-- fm_adm02_printed_at / fm_adm02_printed_by in operational order queries.
-- ============================================================================

ALTER TABLE public.calibration_orders
  ADD COLUMN IF NOT EXISTS fm_adm02_printed_at timestamptz,
  ADD COLUMN IF NOT EXISTS fm_adm02_printed_by text;

CREATE OR REPLACE FUNCTION public.rpc_mark_fm_adm02_printed(
  p_no_order text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile  record;
  v_now      timestamptz := now();
  v_audit_id bigint;
BEGIN
  SELECT id, full_name, role, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.calibration_orders
  SET fm_adm02_printed_at = v_now,
      fm_adm02_printed_by = v_profile.full_name
  WHERE no_order = btrim(p_no_order);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order "%" tidak ditemukan', p_no_order USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    'FM_ADM02_PRINTED',
    'calibration_orders',
    btrim(p_no_order),
    btrim(p_no_order),
    v_profile.full_name,
    v_profile.role,
    'web_orders',
    jsonb_build_object(
      'iso_clause', 'ISO/IEC 17025 §7.1',
      'document', 'FM-ADM-02',
      'printed_at', v_now
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'no_order', btrim(p_no_order),
    'fm_adm02_printed_at', v_now,
    'fm_adm02_printed_by', v_profile.full_name,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_mark_fm_adm02_printed(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_mark_fm_adm02_printed(text) FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.rpc_get_orders_operational_v2(p_source_month text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_rows jsonb;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  v_role := public.current_user_role();
  SELECT coalesce(jsonb_agg(r ORDER BY r.no_order ASC), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT
      o.no_order, o.source_month, o.seq_no, o.order_date, o.po_number, o.has_po,
      CASE WHEN v_role = 'TECHNICIAN' THEN '[BLIND — ISO 17025]' ELSE o.po_company END AS po_company,
      CASE WHEN v_role = 'TECHNICIAN' THEN '[BLIND — ISO 17025]' ELSE o.cert_company END AS cert_company,
      CASE WHEN v_role = 'TECHNICIAN' THEN NULL ELSE o.pic END AS pic,
      CASE WHEN v_role = 'TECHNICIAN' THEN NULL ELSE o.phone END AS phone,
      o.work_status, o.status_as, o.lag_days, o.review_status,
      o.row_count, o.items_qty_sum, o.labs, o.kan_statuses, o.locations, o.work_statuses,
      o.items_total_active, o.items_assigned_count, o.items_completed_count,
      o.lifecycle_status, o.invoice_no, o.payment_status,
      o.sheet_synced, o.sheet_row_start, o.sheet_row_end,
      o.fm_adm02_printed_at, o.fm_adm02_printed_by,
      o.synced_at
    FROM public.calibration_orders o
    WHERE p_source_month IS NULL OR o.source_month = p_source_month
  ) r;
  RETURN v_rows;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_orders_operational_v2(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_orders_operational_v2(text) FROM PUBLIC, anon;
