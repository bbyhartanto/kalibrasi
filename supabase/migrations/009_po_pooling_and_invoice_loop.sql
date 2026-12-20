-- ============================================================================
-- n8n-kalibrasi | Migration 009: PO Pooling Listener, Lifecycle Statuses & Invoice Loop
-- Closes full loop: Technician Done -> Email MT -> MT Approve (Web) ->
--   PO Pooling Trigger (all jobs approved) -> Auto Draft Invoice ->
--   Cetak Invoice -> Sedang Ditagihkan -> Lunas (SL)
-- Cross-checked with real Monitoring Order GSheet statuses (SL, DP, DONE, BTL, invoice_no)
-- ============================================================================

-- 1. Add pooling progress & 5-stage lifecycle status columns to calibration_orders
ALTER TABLE public.calibration_orders
  ADD COLUMN IF NOT EXISTS items_total_active    integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS items_assigned_count  integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS items_completed_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lifecycle_status      text    NOT NULL DEFAULT 'PLANNING'
  CHECK (lifecycle_status IN (
    'PLANNING', 'DIKERJAKAN', 'SIAP_DITAGIHKAN', 'SEDANG_DITAGIHKAN', 'LUNAS', 'BATAL'
  ));

CREATE INDEX IF NOT EXISTS idx_cal_orders_lifecycle ON public.calibration_orders (lifecycle_status);

-- Helper: Roman month for authentic DAS invoice numbering (e.g. 0001/INV-DAS/XII/2026)
CREATE OR REPLACE FUNCTION public.roman_month(p_month integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_month
    WHEN 1 THEN 'I' WHEN 2 THEN 'II' WHEN 3 THEN 'III' WHEN 4 THEN 'IV'
    WHEN 5 THEN 'V' WHEN 6 THEN 'VI' WHEN 7 THEN 'VII' WHEN 8 THEN 'VIII'
    WHEN 9 THEN 'IX' WHEN 10 THEN 'X' WHEN 11 THEN 'XI' WHEN 12 THEN 'XII'
    ELSE 'I'
  END;
$$;

-- 2. PO Pooling Listener Function: evaluates all jobs in a PO & auto-creates Draft Invoice when 100% done
CREATE OR REPLACE FUNCTION public.fn_recompute_order_pooling(
  p_no_order     text,
  p_create_draft boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order         record;
  v_inv           record;
  v_total         integer := 0;
  v_assigned      integer := 0;
  v_completed     integer := 0;
  v_items_val     numeric(18,2) := 0;
  v_eff_total     numeric(18,2) := 0;
  v_pay_status    text;
  v_inv_no        text;
  v_total_paid    numeric(18,2) := 0;
  v_balance_due   numeric(18,2) := 0;
  v_next_life     text;
  v_next_work     text;
  v_draft_created boolean := false;
BEGIN
  IF p_no_order IS NULL OR btrim(p_no_order) = '' THEN
    RETURN;
  END IF;

  SELECT no_order, work_status, sub_total, effective_value, total_paid, balance_due,
         invoice_no, payment_status, lifecycle_status
  INTO v_order
  FROM public.calibration_orders
  WHERE no_order = p_no_order;

  IF v_order.no_order IS NULL THEN
    RETURN;
  END IF;

  -- Pool all non-cancelled calibration jobs belonging to this PO / No Order
  SELECT
    count(*)::int,
    count(*) FILTER (
      WHERE assigned_technician_id IS NOT NULL
         OR ledger_stage IN ('ASSIGNED','IN_PROGRESS','PRE_AUDIT_PASSED','SUBMITTED_FOR_QA','REVISION_REQUIRED','CERT_APPROVED','SHIPPED','DELIVERED')
    )::int,
    count(*) FILTER (
      WHERE ledger_stage IN ('CERT_APPROVED','SHIPPED','DELIVERED')
    )::int,
    coalesce(sum(coalesce(sub_total, amount, 0)), 0)
  INTO v_total, v_assigned, v_completed, v_items_val
  FROM public.calibration_order_items
  WHERE no_order = p_no_order
    AND ledger_stage <> 'CANCELLED';

  SELECT id, invoice_no, payment_status, sub_total, total_paid, balance_due
  INTO v_inv
  FROM public.finance_invoices
  WHERE no_order = p_no_order AND invoice_seq = 1
  LIMIT 1;

  v_eff_total := greatest(
    coalesce(v_order.effective_value, 0),
    coalesce(v_order.sub_total, 0),
    coalesce(v_items_val, 0),
    coalesce(v_inv.sub_total, 0)
  );

  -- Auto-create / refresh DRAFT invoice when 100% of jobs in the PO are approved!
  IF p_create_draft
     AND v_total > 0
     AND v_completed = v_total
     AND upper(coalesce(v_order.work_status, '')) <> 'BTL' THEN
    IF v_inv.id IS NULL THEN
      INSERT INTO public.finance_invoices (
        no_order, invoice_seq, payment_status, sub_total, total_paid, balance_due
      )
      VALUES (
        p_no_order, 1, 'READY_TO_BILL', v_eff_total, 0, v_eff_total
      )
      ON CONFLICT (no_order, invoice_seq) DO NOTHING;

      v_draft_created := true;
    ELSIF upper(coalesce(v_inv.payment_status, '')) IN ('', 'DRAFT', 'READY_TO_BILL')
          AND nullif(btrim(coalesce(v_inv.invoice_no, '')), '') IS NULL THEN
      UPDATE public.finance_invoices
      SET payment_status = 'READY_TO_BILL',
          sub_total      = v_eff_total,
          balance_due    = greatest(0, v_eff_total - coalesce(total_paid, 0))
      WHERE id = v_inv.id;

      IF upper(coalesce(v_inv.payment_status, '')) <> 'READY_TO_BILL' THEN
        v_draft_created := true;
      END IF;
    END IF;

    -- Reload invoice row after possible draft upsert
    SELECT id, invoice_no, payment_status, sub_total, total_paid, balance_due
    INTO v_inv
    FROM public.finance_invoices
    WHERE no_order = p_no_order AND invoice_seq = 1
    LIMIT 1;

    IF v_draft_created THEN
      INSERT INTO public.audit_ledger_events (
        event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
      )
      VALUES (
        'ORDER_READY_TO_INVOICE',
        'calibration_orders',
        p_no_order,
        p_no_order,
        'po_pooling_listener',
        'SYSTEM_POOLER',
        'postgres_trigger',
        jsonb_build_object(
          'items_total_active', v_total,
          'items_completed_count', v_completed,
          'draft_sub_total', v_eff_total,
          'payment_status', 'READY_TO_BILL'
        )
      );
    END IF;
  END IF;

  v_pay_status  := upper(btrim(coalesce(v_inv.payment_status, v_order.payment_status, '')));
  v_inv_no      := nullif(btrim(coalesce(v_inv.invoice_no, v_order.invoice_no, '')), '');
  v_total_paid  := greatest(coalesce(v_inv.total_paid, 0), coalesce(v_order.total_paid, 0));
  v_balance_due := coalesce(v_inv.balance_due, v_order.balance_due, 0);

  -- Compute canonical 5-stage lifecycle bubble (cross-checked with Monitoring GSheet SL/DP/DONE/BTL)
  IF upper(coalesce(v_order.work_status, '')) = 'BTL' THEN
    v_next_life := 'BATAL';
  ELSIF v_pay_status IN ('SL', 'PAID', 'LUNAS')
        OR (v_total_paid > 0 AND v_balance_due <= 0) THEN
    v_next_life := 'LUNAS';
  ELSIF v_pay_status IN ('INVOICED', 'DP', 'BILLED', 'PARTIAL')
        OR (v_inv_no IS NOT NULL AND v_pay_status NOT IN ('READY_TO_BILL', 'DRAFT')) THEN
    v_next_life := 'SEDANG_DITAGIHKAN';
  ELSIF v_pay_status = 'READY_TO_BILL'
        OR (v_total > 0 AND v_completed = v_total)
        OR (upper(coalesce(v_order.work_status, '')) = 'DONE' AND v_inv_no IS NULL) THEN
    v_next_life := 'SIAP_DITAGIHKAN';
  ELSIF v_assigned > 0 THEN
    v_next_life := 'DIKERJAKAN';
  ELSE
    v_next_life := 'PLANNING';
  END IF;

  v_next_work := CASE
    WHEN upper(coalesce(v_order.work_status, '')) = 'BTL' THEN 'BTL'
    WHEN v_total > 0 AND v_completed = v_total THEN 'DONE'
    ELSE v_order.work_status
  END;

  UPDATE public.calibration_orders
  SET items_total_active    = v_total,
      items_assigned_count  = v_assigned,
      items_completed_count = v_completed,
      lifecycle_status      = v_next_life,
      work_status           = v_next_work,
      invoice_no            = coalesce(v_inv_no, invoice_no),
      payment_status        = coalesce(nullif(v_pay_status, ''), payment_status),
      total_paid            = CASE WHEN v_inv.id IS NOT NULL THEN coalesce(v_inv.total_paid, total_paid) ELSE total_paid END,
      balance_due           = CASE WHEN v_inv.id IS NOT NULL THEN coalesce(v_inv.balance_due, balance_due) ELSE balance_due END
  WHERE no_order = p_no_order;
END;
$$;

-- Trigger on calibration_order_items (PO Pooling Listener)
CREATE OR REPLACE FUNCTION public.trg_fn_pool_order_from_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.fn_recompute_order_pooling(OLD.no_order, true);
    RETURN OLD;
  END IF;
  PERFORM public.fn_recompute_order_pooling(NEW.no_order, true);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_pool_order_on_item_change
  AFTER INSERT OR UPDATE OF ledger_stage, assigned_technician_id, amount, ppn, pph, sub_total OR DELETE
  ON public.calibration_order_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_pool_order_from_item();

-- Trigger on finance_invoices (recomputes lifecycle bubble when issued/paid, recursion-safe)
CREATE OR REPLACE FUNCTION public.trg_fn_pool_order_from_invoice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM public.fn_recompute_order_pooling(OLD.no_order, false);
    RETURN OLD;
  END IF;
  PERFORM public.fn_recompute_order_pooling(NEW.no_order, false);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_pool_order_on_invoice_change
  AFTER INSERT OR UPDATE OF payment_status, invoice_no, total_paid, balance_due OR DELETE
  ON public.finance_invoices
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_pool_order_from_invoice();

-- Backfill all existing orders (2021-ALL + 2026-01) with exact pooling & lifecycle status
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT no_order FROM public.calibration_orders LOOP
    PERFORM public.fn_recompute_order_pooling(r.no_order, false);
  END LOOP;
END;
$$;

-- 3. Allow Manager Teknik (DESPATCHMENT / can_despatch) to Approve jobs in Web App (strict SoD §7.8)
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

  -- Read freshly pooled order lifecycle status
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
      'iso_clause', 'ISO/IEC 17025 §7.8',
      'instrument_name', v_item.instrument_name,
      'ik_code', v_item.ik_code,
      'cert_no', v_cert_no,
      'technician_name', v_item.assigned_technician_name,
      'decision', upper(p_decision),
      'notes', nullif(btrim(coalesce(p_notes, '')), ''),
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

-- 4. Upgrade rpc_get_despatch_board to include final_pdf_url & order lifecycle status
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
    SELECT no_order, source_month, order_date, po_number, po_company, cert_company,
           row_count, work_status, lifecycle_status, items_completed_count, items_total_active
    FROM public.calibration_orders
    WHERE coalesce(upper(work_status), '') <> 'BTL'
  ) o;

  SELECT coalesce(jsonb_agg(j ORDER BY
    CASE j.ledger_stage WHEN 'SUBMITTED_FOR_QA' THEN 1 WHEN 'PRE_AUDIT_PASSED' THEN 2 ELSE 3 END,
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
      pdf.drive_url AS final_pdf_url,
      pdf.sha256_hash AS final_pdf_sha256,
      i.lab_in_date, i.target_date, i.work_status, i.ledger_stage,
      i.assigned_technician_id, i.assigned_technician_name, i.assigned_at, i.assigned_by,
      i.estimated_hours, i.priority
    FROM public.calibration_order_items i
    JOIN public.calibration_orders o ON o.no_order = i.no_order
    LEFT JOIN LATERAL (
      SELECT e.drive_url, e.sha256_hash
      FROM public.item_evidences e
      WHERE e.order_item_id = i.id
        AND e.folder_category = '06_Sertifikat_Final'
        AND e.record_status = 'ACTIVE'
      ORDER BY e.created_at DESC
      LIMIT 1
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

-- 5. Operational Orders RPC v2 (returns jsonb including lifecycle_status & pooling progress without prices)
CREATE OR REPLACE FUNCTION public.rpc_get_orders_operational_v2(p_source_month text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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

  SELECT coalesce(jsonb_agg(r ORDER BY r.no_order ASC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      o.no_order, o.source_month, o.seq_no, o.order_date,
      o.po_number, o.has_po,
      CASE WHEN v_role = 'TECHNICIAN' THEN '[BLIND — ISO 17025]' ELSE o.po_company END AS po_company,
      CASE WHEN v_role = 'TECHNICIAN' THEN '[BLIND — ISO 17025]' ELSE o.cert_company END AS cert_company,
      CASE WHEN v_role = 'TECHNICIAN' THEN NULL ELSE o.pic END AS pic,
      CASE WHEN v_role = 'TECHNICIAN' THEN NULL ELSE o.phone END AS phone,
      o.work_status, o.status_as, o.lag_days, o.review_status,
      o.row_count, o.items_qty_sum, o.labs, o.kan_statuses, o.locations, o.work_statuses,
      o.items_total_active, o.items_assigned_count, o.items_completed_count,
      o.lifecycle_status, o.invoice_no, o.payment_status,
      o.synced_at
    FROM public.calibration_orders o
    WHERE p_source_month IS NULL OR o.source_month = p_source_month
  ) r;

  RETURN v_rows;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_orders_operational_v2(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_orders_operational_v2(text) FROM PUBLIC, anon;

-- 6. Issue Official Invoice RPC (SIAP_DITAGIHKAN -> SEDANG_DITAGIHKAN)
CREATE OR REPLACE FUNCTION public.rpc_issue_order_invoice(
  p_no_order   text,
  p_due_days   integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile    record;
  v_order      record;
  v_inv        record;
  v_seq_num    integer;
  v_inv_no     text;
  v_sub_total  numeric(18,2);
  v_audit_id   bigint;
BEGIN
  SELECT id, full_name, role, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL OR v_profile.role NOT IN ('SUPER_ADMIN', 'ADMIN', 'FINANCE') THEN
    RAISE EXCEPTION 'Forbidden: hanya SUPER_ADMIN / ADMIN / FINANCE yang berwenang menerbitkan Invoice' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.calibration_orders WHERE no_order = p_no_order;
  IF v_order.no_order IS NULL THEN
    RAISE EXCEPTION 'No Order tidak ditemukan: %', p_no_order USING ERRCODE = 'P0002';
  END IF;

  IF v_order.lifecycle_status NOT IN ('SIAP_DITAGIHKAN', 'SEDANG_DITAGIHKAN', 'LUNAS') THEN
    RAISE EXCEPTION 'Invoice belum dapat diterbitkan: baru %/% alat selesai pada %',
      v_order.items_completed_count, v_order.items_total_active, p_no_order USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_inv FROM public.finance_invoices WHERE no_order = p_no_order AND invoice_seq = 1 LIMIT 1;

  v_sub_total := greatest(coalesce(v_inv.sub_total, 0), coalesce(v_order.effective_value, 0), coalesce(v_order.sub_total, 0));

  IF v_inv.invoice_no IS NOT NULL AND btrim(v_inv.invoice_no) <> '' THEN
    v_inv_no := btrim(v_inv.invoice_no);
  ELSE
    SELECT coalesce(count(*), 0) + 1 INTO v_seq_num
    FROM public.finance_invoices
    WHERE invoice_no IS NOT NULL AND btrim(invoice_no) <> '';

    v_inv_no := lpad(v_seq_num::text, 4, '0') || '/INV-DAS/' ||
                public.roman_month(EXTRACT(MONTH FROM CURRENT_DATE)::int) || '/' ||
                to_char(CURRENT_DATE, 'YYYY');
  END IF;

  INSERT INTO public.finance_invoices (
    no_order, invoice_seq, invoice_no, billing_date, due_date,
    payment_status, sub_total, total_paid, balance_due
  )
  VALUES (
    p_no_order, 1, v_inv_no, CURRENT_DATE, CURRENT_DATE + greatest(coalesce(p_due_days, 30), 1),
    CASE WHEN upper(coalesce(v_inv.payment_status, '')) IN ('SL', 'PAID', 'LUNAS') THEN 'SL' ELSE 'INVOICED' END,
    v_sub_total,
    coalesce(v_inv.total_paid, 0),
    greatest(0, v_sub_total - coalesce(v_inv.total_paid, 0))
  )
  ON CONFLICT (no_order, invoice_seq) DO UPDATE SET
    invoice_no     = EXCLUDED.invoice_no,
    billing_date   = coalesce(public.finance_invoices.billing_date, EXCLUDED.billing_date),
    due_date       = coalesce(public.finance_invoices.due_date, EXCLUDED.due_date),
    payment_status = CASE WHEN upper(coalesce(public.finance_invoices.payment_status, '')) IN ('SL', 'PAID', 'LUNAS') THEN 'SL' ELSE 'INVOICED' END,
    sub_total      = EXCLUDED.sub_total,
    balance_due    = greatest(0, EXCLUDED.sub_total - coalesce(public.finance_invoices.total_paid, 0));

  PERFORM public.fn_recompute_order_pooling(p_no_order, false);

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    'INVOICE_ISSUED',
    'finance_invoices',
    p_no_order,
    p_no_order,
    v_profile.full_name,
    v_profile.role,
    'web_ui',
    jsonb_build_object(
      'invoice_no', v_inv_no,
      'billing_date', CURRENT_DATE,
      'due_date', CURRENT_DATE + greatest(coalesce(p_due_days, 30), 1),
      'sub_total', v_sub_total,
      'lifecycle_status', 'SEDANG_DITAGIHKAN'
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'no_order', p_no_order,
    'invoice_no', v_inv_no,
    'billing_date', CURRENT_DATE,
    'due_date', CURRENT_DATE + greatest(coalesce(p_due_days, 30), 1),
    'sub_total', v_sub_total,
    'lifecycle_status', 'SEDANG_DITAGIHKAN',
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_issue_order_invoice(text, integer) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_issue_order_invoice(text, integer) FROM PUBLIC, anon;

-- 7. Mark Invoice Paid RPC (SEDANG_DITAGIHKAN -> LUNAS / Monitoring GSheet code 'SL')
CREATE OR REPLACE FUNCTION public.rpc_mark_invoice_paid(
  p_no_order       text,
  p_payment_method text DEFAULT 'TRANSFER'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile  record;
  v_inv      record;
  v_order    record;
  v_total    numeric(18,2);
  v_audit_id bigint;
BEGIN
  SELECT id, full_name, role, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL OR v_profile.role NOT IN ('SUPER_ADMIN', 'FINANCE', 'ADMIN') THEN
    RAISE EXCEPTION 'Forbidden: hanya SUPER_ADMIN / FINANCE / ADMIN yang dapat menandai Lunas' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.calibration_orders WHERE no_order = p_no_order;
  IF v_order.no_order IS NULL THEN
    RAISE EXCEPTION 'No Order tidak ditemukan: %', p_no_order USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_inv FROM public.finance_invoices WHERE no_order = p_no_order AND invoice_seq = 1 LIMIT 1;
  v_total := greatest(coalesce(v_inv.sub_total, 0), coalesce(v_order.effective_value, 0), coalesce(v_order.sub_total, 0));

  INSERT INTO public.finance_invoices (
    no_order, invoice_seq, invoice_no, billing_date, payment_status,
    paid_date, payment_method, sub_total, total_paid, balance_due
  )
  VALUES (
    p_no_order, 1, coalesce(v_inv.invoice_no, v_order.invoice_no),
    coalesce(v_inv.billing_date, CURRENT_DATE), 'SL',
    CURRENT_DATE, coalesce(nullif(btrim(p_payment_method), ''), 'TRANSFER'),
    v_total, v_total, 0
  )
  ON CONFLICT (no_order, invoice_seq) DO UPDATE SET
    payment_status = 'SL',
    paid_date      = CURRENT_DATE,
    payment_method = coalesce(nullif(btrim(p_payment_method), ''), public.finance_invoices.payment_method, 'TRANSFER'),
    sub_total      = v_total,
    total_paid     = v_total,
    balance_due    = 0;

  PERFORM public.fn_recompute_order_pooling(p_no_order, false);

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    'INVOICE_PAID',
    'finance_invoices',
    p_no_order,
    p_no_order,
    v_profile.full_name,
    v_profile.role,
    'web_ui',
    jsonb_build_object(
      'invoice_no', coalesce(v_inv.invoice_no, v_order.invoice_no),
      'payment_status', 'SL',
      'paid_date', CURRENT_DATE,
      'payment_method', coalesce(nullif(btrim(p_payment_method), ''), 'TRANSFER'),
      'total_paid', v_total,
      'lifecycle_status', 'LUNAS'
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'no_order', p_no_order,
    'payment_status', 'SL',
    'total_paid', v_total,
    'lifecycle_status', 'LUNAS',
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_mark_invoice_paid(text, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_mark_invoice_paid(text, text) FROM PUBLIC, anon;

-- 8. Token-gated RPC for n8n Technician Completion Email Notifier
CREATE OR REPLACE FUNCTION public.rpc_get_item_for_tech_submit(
  p_item_id uuid,
  p_token   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor    text;
  v_row      record;
  v_managers jsonb;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');

  SELECT
    i.id, i.no_order, i.sheet_row_number, i.instrument_name, i.lingkup_code,
    i.ik_code, i.kan_status, i.location, i.target_date, i.ledger_stage,
    i.worksheet_spreadsheet_id, i.assigned_technician_name,
    o.po_number, o.po_company, o.cert_company,
    o.items_completed_count, o.items_total_active, o.lifecycle_status
  INTO v_row
  FROM public.calibration_order_items i
  JOIN public.calibration_orders o ON o.no_order = i.no_order
  WHERE i.id = p_item_id;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'Calibration item tidak ditemukan: %', p_item_id USING ERRCODE = 'P0002';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'full_name', full_name, 'role', role)), '[]'::jsonb)
  INTO v_managers
  FROM public.user_profiles
  WHERE is_active = true
    AND (role IN ('DESPATCHMENT', 'QUALITY_MANAGER', 'SUPER_ADMIN') OR can_despatch = true);

  RETURN jsonb_build_object(
    'ok', true,
    'actor', v_actor,
    'item', jsonb_build_object(
      'id', v_row.id,
      'no_order', v_row.no_order,
      'sheet_row_number', v_row.sheet_row_number,
      'po_number', v_row.po_number,
      'po_company', v_row.po_company,
      'cert_company', v_row.cert_company,
      'instrument_name', v_row.instrument_name,
      'lingkup_code', v_row.lingkup_code,
      'ik_code', v_row.ik_code,
      'kan_status', v_row.kan_status,
      'location', v_row.location,
      'target_date', v_row.target_date,
      'ledger_stage', v_row.ledger_stage,
      'worksheet_spreadsheet_id', v_row.worksheet_spreadsheet_id,
      'assigned_technician_name', v_row.assigned_technician_name,
      'items_completed_count', v_row.items_completed_count,
      'items_total_active', v_row.items_total_active,
      'lifecycle_status', v_row.lifecycle_status
    ),
    'managers', v_managers
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_item_for_tech_submit(uuid, text) TO anon, authenticated;
