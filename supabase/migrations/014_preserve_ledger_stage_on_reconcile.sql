-- ============================================================================
-- n8n-kalibrasi | Migration 014: Preserve Workflow ledger_stage & cert_no
-- during Google Sheet Reconciliation (prevents Reconciler overwriting
-- ORDER_CREATED/ASSIGNED/REVISION_REQUIRED/CERT_APPROVED from Web/Extension)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_reconcile_monthly_sheet(p_payload jsonb, p_token text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'extensions'
AS $function$
DECLARE
  v_actor              text;
  v_source_month       text;
  v_spreadsheet_id     text;
  v_modified_time      timestamptz;
  v_ord                jsonb;
  v_row                jsonb;
  v_no_order           text;
  v_stage              text;
  v_ship_status        text;
  v_orders_upserted    integer := 0;
  v_items_upserted     integer := 0;
  v_invoices_upserted  integer := 0;
  v_shipments_upserted integer := 0;
  v_audit_id           bigint;
  v_has_finance        boolean;
  v_has_shipping       boolean;
  v_summary            jsonb;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');
  v_source_month := nullif(btrim(p_payload->>'sourceMonth'), '');
  v_spreadsheet_id := nullif(btrim(p_payload->>'spreadsheetId'), '');
  v_modified_time := nullif(btrim(p_payload->>'driveModifiedTime'), '')::timestamptz;

  IF v_source_month IS NULL THEN
    RAISE EXCEPTION 'sourceMonth is required' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.monthly_drive_registry WHERE year_month = v_source_month) THEN
    RAISE EXCEPTION 'Unknown sourceMonth % in monthly_drive_registry', v_source_month USING ERRCODE = '23503';
  END IF;

  FOR v_ord IN
    SELECT value FROM jsonb_array_elements(coalesce(p_payload->'orders', '[]'::jsonb))
  LOOP
    v_no_order := nullif(btrim(v_ord->>'noOrder'), '');
    IF v_no_order IS NULL THEN CONTINUE; END IF;

    INSERT INTO public.calibration_orders (
      no_order, source_month, source_spreadsheet_id, seq_no, order_date,
      po_number, po_numbers, has_po,
      po_company, po_address, cert_company, cert_address, pic, phone, email,
      work_status, status_as, lag_days, cancel_reason,
      row_count, items_qty_sum, items_amount_sum, ppn_sum, pph_sum,
      sub_total, effective_value, total_paid, balance_due,
      labs, kan_statuses, locations, work_statuses,
      invoice_no, receipt_no, payment_status, tb_status,
      raw_snapshot, synced_at
    )
    VALUES (
      v_no_order, v_source_month, v_spreadsheet_id,
      nullif(v_ord->>'seqNo', '')::numeric::int,
      public.try_parse_date(v_ord->>'orderDate'),
      nullif(btrim(v_ord->>'poNumber'), ''),
      ARRAY(SELECT jsonb_array_elements_text(coalesce(v_ord->'poNumbers', '[]'::jsonb))),
      coalesce((v_ord->>'hasPo')::boolean, false),
      nullif(btrim(v_ord->>'poCompany'), ''),
      nullif(btrim(v_ord->>'poAddress'), ''),
      nullif(btrim(v_ord->>'certCompany'), ''),
      nullif(btrim(v_ord->>'certAddress'), ''),
      nullif(btrim(v_ord->>'pic'), ''),
      nullif(btrim(v_ord->>'phone'), ''),
      nullif(btrim(v_ord->>'email'), ''),
      nullif(btrim(v_ord->>'workStatus'), ''),
      nullif(btrim(v_ord->>'statusAS'), ''),
      nullif(btrim(v_ord->>'lagDays'), ''),
      nullif(btrim(v_ord->>'cancelReason'), ''),
      coalesce((v_ord->>'rowCount')::numeric::int, 0),
      coalesce((v_ord->>'itemsQtySum')::numeric, 0),
      coalesce((v_ord->>'itemsAmountSum')::numeric, 0),
      coalesce((v_ord->>'ppnSum')::numeric, 0),
      coalesce((v_ord->>'pphSum')::numeric, 0),
      coalesce((v_ord->>'subTotal')::numeric, 0),
      coalesce((v_ord->>'effectiveValue')::numeric, 0),
      coalesce((v_ord->>'totalPaid')::numeric, 0),
      coalesce((v_ord->>'balanceDue')::numeric, 0),
      ARRAY(SELECT jsonb_array_elements_text(coalesce(v_ord->'labs', '[]'::jsonb))),
      ARRAY(SELECT jsonb_array_elements_text(coalesce(v_ord->'kanStatuses', '[]'::jsonb))),
      ARRAY(SELECT jsonb_array_elements_text(coalesce(v_ord->'locations', '[]'::jsonb))),
      ARRAY(SELECT jsonb_array_elements_text(coalesce(v_ord->'workStatuses', '[]'::jsonb))),
      nullif(btrim(v_ord->>'invoiceNo'), ''),
      nullif(btrim(v_ord->>'receiptNo'), ''),
      nullif(btrim(v_ord->>'paymentStatus'), ''),
      nullif(btrim(v_ord->>'tbStatus'), ''),
      v_ord - 'rows',
      now()
    )
    ON CONFLICT (no_order) DO UPDATE SET
      source_month          = EXCLUDED.source_month,
      source_spreadsheet_id = EXCLUDED.source_spreadsheet_id,
      seq_no                = EXCLUDED.seq_no,
      order_date            = EXCLUDED.order_date,
      po_number             = EXCLUDED.po_number,
      po_numbers            = EXCLUDED.po_numbers,
      has_po                = EXCLUDED.has_po,
      po_company            = EXCLUDED.po_company,
      po_address            = EXCLUDED.po_address,
      cert_company          = EXCLUDED.cert_company,
      cert_address          = EXCLUDED.cert_address,
      pic                   = EXCLUDED.pic,
      phone                 = EXCLUDED.phone,
      email                 = EXCLUDED.email,
      work_status           = EXCLUDED.work_status,
      status_as             = EXCLUDED.status_as,
      lag_days              = EXCLUDED.lag_days,
      cancel_reason         = EXCLUDED.cancel_reason,
      row_count             = EXCLUDED.row_count,
      items_qty_sum         = EXCLUDED.items_qty_sum,
      items_amount_sum      = EXCLUDED.items_amount_sum,
      ppn_sum               = EXCLUDED.ppn_sum,
      pph_sum               = EXCLUDED.pph_sum,
      sub_total             = EXCLUDED.sub_total,
      effective_value       = EXCLUDED.effective_value,
      total_paid            = EXCLUDED.total_paid,
      balance_due           = EXCLUDED.balance_due,
      labs                  = EXCLUDED.labs,
      kan_statuses          = EXCLUDED.kan_statuses,
      locations             = EXCLUDED.locations,
      work_statuses         = EXCLUDED.work_statuses,
      invoice_no            = EXCLUDED.invoice_no,
      receipt_no            = EXCLUDED.receipt_no,
      payment_status        = EXCLUDED.payment_status,
      tb_status             = EXCLUDED.tb_status,
      raw_snapshot          = EXCLUDED.raw_snapshot,
      synced_at             = now();

    v_orders_upserted := v_orders_upserted + 1;

    FOR v_row IN
      SELECT value FROM jsonb_array_elements(coalesce(v_ord->'rows', '[]'::jsonb))
    LOOP
      v_stage := CASE upper(coalesce(btrim(v_row->>'workStatus'), ''))
        WHEN 'DONE' THEN
          CASE
            WHEN public.try_parse_date(v_row->>'pickupCertDate') IS NOT NULL
              OR public.try_parse_date(v_row->>'shipCertDate') IS NOT NULL THEN 'DELIVERED'
            ELSE 'CERT_APPROVED'
          END
        WHEN 'BTL' THEN 'CANCELLED'
        ELSE
          'ORDER_CREATED'
      END;

      INSERT INTO public.calibration_order_items (
        no_order, source_month, sheet_row_number,
        helper_line_code, helper_order_code, line_no, po_number,
        instrument_name, qty, unit, unit_price, amount, ppn, pph,
        transport_fee, sub_total, total_paid, balance_due,
        lab, sub_lab, lingkup_code, kan_status, location, cert_no,
        lab_in_date, target_date, equipment_done_date, cert_done_date,
        work_status, ledger_stage, cancel_reason, raw_row, synced_at
      )
      VALUES (
        v_no_order, v_source_month,
        coalesce((v_row->>'rowNumber')::numeric::int, 0),
        nullif(btrim(v_row->>'helperLineCode'), ''),
        nullif(btrim(v_row->>'helperOrderCode'), ''),
        nullif(v_row->>'lineNo', '')::numeric::int,
        nullif(btrim(v_row->>'poNumber'), ''),
        coalesce(nullif(btrim(v_row->>'instrumentName'), ''), '(Tanpa Nama Alat)'),
        nullif(v_row->>'qty', '')::numeric,
        nullif(btrim(v_row->>'unit'), ''),
        nullif(v_row->>'unitPrice', '')::numeric,
        nullif(v_row->>'amount', '')::numeric,
        nullif(v_row->>'ppn', '')::numeric,
        nullif(v_row->>'pph', '')::numeric,
        nullif(v_row->>'transportFee', '')::numeric,
        nullif(v_row->>'subTotal', '')::numeric,
        nullif(v_row->>'totalPaid', '')::numeric,
        nullif(v_row->>'balanceDue', '')::numeric,
        nullif(btrim(v_row->>'lab'), ''),
        nullif(btrim(v_row->>'subLab'), ''),
        public.map_lab_to_lingkup(v_row->>'lab'),
        nullif(btrim(v_row->>'kanStatus'), ''),
        nullif(btrim(v_row->>'location'), ''),
        nullif(btrim(v_row->>'certNo'), ''),
        public.try_parse_date(v_row->>'labInDate'),
        public.try_parse_date(v_row->>'targetDate'),
        public.try_parse_date(v_row->>'equipmentDoneDate'),
        public.try_parse_date(v_row->>'certDoneDate'),
        nullif(btrim(v_row->>'workStatus'), ''),
        v_stage,
        nullif(btrim(v_row->>'cancelReason'), ''),
        v_row,
        now()
      )
      ON CONFLICT (no_order, sheet_row_number) DO UPDATE SET
        source_month        = EXCLUDED.source_month,
        helper_line_code    = EXCLUDED.helper_line_code,
        helper_order_code   = EXCLUDED.helper_order_code,
        line_no             = EXCLUDED.line_no,
        po_number           = EXCLUDED.po_number,
        instrument_name     = EXCLUDED.instrument_name,
        qty                 = EXCLUDED.qty,
        unit                = EXCLUDED.unit,
        unit_price          = EXCLUDED.unit_price,
        amount              = EXCLUDED.amount,
        ppn                 = EXCLUDED.ppn,
        pph                 = EXCLUDED.pph,
        transport_fee       = EXCLUDED.transport_fee,
        sub_total           = EXCLUDED.sub_total,
        total_paid          = EXCLUDED.total_paid,
        balance_due         = EXCLUDED.balance_due,
        lab                 = EXCLUDED.lab,
        sub_lab             = EXCLUDED.sub_lab,
        lingkup_code        = coalesce(EXCLUDED.lingkup_code, public.calibration_order_items.lingkup_code),
        kan_status          = EXCLUDED.kan_status,
        location            = EXCLUDED.location,
        cert_no             = coalesce(nullif(btrim(EXCLUDED.cert_no), ''), public.calibration_order_items.cert_no),
        lab_in_date         = coalesce(EXCLUDED.lab_in_date, public.calibration_order_items.lab_in_date),
        target_date         = coalesce(EXCLUDED.target_date, public.calibration_order_items.target_date),
        equipment_done_date = coalesce(EXCLUDED.equipment_done_date, public.calibration_order_items.equipment_done_date),
        cert_done_date      = coalesce(EXCLUDED.cert_done_date, public.calibration_order_items.cert_done_date),
        work_status         = coalesce(nullif(btrim(EXCLUDED.work_status), ''), public.calibration_order_items.work_status),
        ledger_stage        = CASE
          WHEN EXCLUDED.ledger_stage = 'CANCELLED' THEN 'CANCELLED'
          WHEN public.calibration_order_items.ledger_stage IS NOT NULL THEN public.calibration_order_items.ledger_stage
          ELSE EXCLUDED.ledger_stage
        END,
        cancel_reason       = EXCLUDED.cancel_reason,
        raw_row             = EXCLUDED.raw_row,
        synced_at           = now();

      v_items_upserted := v_items_upserted + 1;
    END LOOP;

    v_has_finance :=
      nullif(btrim(v_ord->>'invoiceNo'), '') IS NOT NULL
      OR nullif(btrim(v_ord->>'receiptNo'), '') IS NOT NULL
      OR nullif(btrim(v_ord->>'paymentStatus'), '') IS NOT NULL
      OR nullif(btrim(v_ord->>'npwpNo'), '') IS NOT NULL
      OR nullif(btrim(v_ord->>'taxInvoiceSerial'), '') IS NOT NULL
      OR coalesce((v_ord->>'totalPaid')::numeric, 0) > 0
      OR coalesce((v_ord->>'balanceDue')::numeric, 0) > 0;

    IF v_has_finance THEN
      INSERT INTO public.finance_invoices (
        no_order, invoice_seq, invoice_no, receipt_no,
        billing_date, due_date, payment_status, tb_status,
        paid_date, payment_method, sub_total, total_paid, balance_due,
        npwp_name, npwp_address, npwp_no, tax_invoice_serial
      )
      VALUES (
        v_no_order, 1,
        nullif(btrim(v_ord->>'invoiceNo'), ''),
        nullif(btrim(v_ord->>'receiptNo'), ''),
        public.try_parse_date(v_ord->>'billingDate'),
        public.try_parse_date(v_ord->>'dueDate'),
        nullif(btrim(v_ord->>'paymentStatus'), ''),
        nullif(btrim(v_ord->>'tbStatus'), ''),
        public.try_parse_date(v_ord->>'paidDate'),
        nullif(btrim(v_ord->>'paymentMethod'), ''),
        coalesce((v_ord->>'effectiveValue')::numeric, 0),
        coalesce((v_ord->>'totalPaid')::numeric, 0),
        coalesce((v_ord->>'balanceDue')::numeric, 0),
        nullif(btrim(v_ord->>'npwpName'), ''),
        nullif(btrim(v_ord->>'npwpAddress'), ''),
        nullif(btrim(v_ord->>'npwpNo'), ''),
        nullif(btrim(v_ord->>'taxInvoiceSerial'), '')
      )
      ON CONFLICT (no_order, invoice_seq) DO UPDATE SET
        invoice_no         = EXCLUDED.invoice_no,
        receipt_no         = EXCLUDED.receipt_no,
        billing_date       = EXCLUDED.billing_date,
        due_date           = EXCLUDED.due_date,
        payment_status     = EXCLUDED.payment_status,
        tb_status          = EXCLUDED.tb_status,
        paid_date          = EXCLUDED.paid_date,
        payment_method     = EXCLUDED.payment_method,
        sub_total          = EXCLUDED.sub_total,
        total_paid         = EXCLUDED.total_paid,
        balance_due        = EXCLUDED.balance_due,
        npwp_name          = EXCLUDED.npwp_name,
        npwp_address       = EXCLUDED.npwp_address,
        npwp_no            = EXCLUDED.npwp_no,
        tax_invoice_serial = EXCLUDED.tax_invoice_serial;

      v_invoices_upserted := v_invoices_upserted + 1;
    END IF;

    v_has_shipping :=
      public.try_parse_date(v_ord->>'pickupEquipDate') IS NOT NULL
      OR public.try_parse_date(v_ord->>'pickupCertDate') IS NOT NULL
      OR nullif(btrim(v_ord->>'pickupName'), '') IS NOT NULL
      OR public.try_parse_date(v_ord->>'shipEquipDate') IS NOT NULL
      OR public.try_parse_date(v_ord->>'shipCertDate') IS NOT NULL
      OR nullif(btrim(v_ord->>'courier'), '') IS NOT NULL
      OR nullif(btrim(v_ord->>'shippingAddress'), '') IS NOT NULL;

    IF v_has_shipping THEN
      v_ship_status := CASE
        WHEN (public.try_parse_date(v_ord->>'pickupCertDate') IS NOT NULL OR public.try_parse_date(v_ord->>'shipCertDate') IS NOT NULL)
         AND (public.try_parse_date(v_ord->>'pickupEquipDate') IS NOT NULL OR public.try_parse_date(v_ord->>'shipEquipDate') IS NOT NULL)
          THEN 'DELIVERED'
        WHEN public.try_parse_date(v_ord->>'shipEquipDate') IS NOT NULL
          OR public.try_parse_date(v_ord->>'shipCertDate') IS NOT NULL
          OR public.try_parse_date(v_ord->>'pickupEquipDate') IS NOT NULL
          OR public.try_parse_date(v_ord->>'pickupCertDate') IS NOT NULL
          THEN 'PARTIAL'
        ELSE 'READY'
      END;

      INSERT INTO public.shipments (
        no_order, shipment_seq,
        pickup_equip_date, pickup_cert_date, pickup_name,
        ship_equip_date, ship_cert_date, courier, shipping_address, status
      )
      VALUES (
        v_no_order, 1,
        public.try_parse_date(v_ord->>'pickupEquipDate'),
        public.try_parse_date(v_ord->>'pickupCertDate'),
        nullif(btrim(v_ord->>'pickupName'), ''),
        public.try_parse_date(v_ord->>'shipEquipDate'),
        public.try_parse_date(v_ord->>'shipCertDate'),
        nullif(btrim(v_ord->>'courier'), ''),
        nullif(btrim(v_ord->>'shippingAddress'), ''),
        v_ship_status
      )
      ON CONFLICT (no_order, shipment_seq) DO UPDATE SET
        pickup_equip_date = EXCLUDED.pickup_equip_date,
        pickup_cert_date  = EXCLUDED.pickup_cert_date,
        pickup_name       = EXCLUDED.pickup_name,
        ship_equip_date   = EXCLUDED.ship_equip_date,
        ship_cert_date    = EXCLUDED.ship_cert_date,
        courier           = EXCLUDED.courier,
        shipping_address  = EXCLUDED.shipping_address,
        status            = EXCLUDED.status;

      v_shipments_upserted := v_shipments_upserted + 1;
    END IF;
  END LOOP;

  v_summary := jsonb_build_object(
    'source_month', v_source_month,
    'spreadsheet_id', v_spreadsheet_id,
    'orders_upserted', v_orders_upserted,
    'items_upserted', v_items_upserted,
    'invoices_upserted', v_invoices_upserted,
    'shipments_upserted', v_shipments_upserted,
    'drive_modified_time', v_modified_time
  );

  UPDATE public.monthly_drive_registry
  SET last_modified_time = coalesce(v_modified_time, last_modified_time),
      last_synced_at     = now(),
      last_sync_status   = 'SYNCED',
      last_sync_summary  = v_summary
  WHERE year_month = v_source_month;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, actor_id, actor_role, source, payload
  )
  VALUES (
    'SHEET_RECONCILED',
    'monthly_drive_registry',
    v_source_month,
    v_actor,
    'SYSTEM',
    'n8n_reconciler',
    v_summary
  )
  RETURNING id INTO v_audit_id;

  RETURN v_summary || jsonb_build_object('ok', true, 'audit_event_id', v_audit_id);
END;
$function$
;

UPDATE public.calibration_order_items SET ledger_stage = 'ORDER_CREATED' WHERE no_order = 'DAS26,0003' AND assigned_technician_id IS NULL;
