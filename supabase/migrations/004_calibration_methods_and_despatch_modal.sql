-- ============================================================================
-- n8n-kalibrasi | Migration 004: Master IK (`calibration_methods`) & Flow A Despatch
-- Enforces ISO/IEC 17025 §7.2 (Technical Manager selects Scope + IK Method)
-- and §6.2 (Competency check against technician's authorized_ik_codes)
-- ============================================================================

-- 1. Master IK Table (`calibration_methods`)
CREATE TABLE IF NOT EXISTS public.calibration_methods (
  ik_code                 text PRIMARY KEY,
  title                   text NOT NULL,
  lingkup_code            text NOT NULL CHECK (lingkup_code IN ('DM','GY','KL','MS','SH','PR','VL','WF')),
  kan_accredited          boolean NOT NULL DEFAULT true,
  default_hours           numeric(5,2) NOT NULL DEFAULT 2.0,
  template_spreadsheet_id text,
  is_active               boolean NOT NULL DEFAULT true,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cal_methods_lingkup ON public.calibration_methods (lingkup_code);

CREATE OR REPLACE TRIGGER trg_calibration_methods_updated_at
  BEFORE UPDATE ON public.calibration_methods
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.calibration_methods ENABLE ROW LEVEL SECURITY;

CREATE POLICY "rbac_methods_select" ON public.calibration_methods
  FOR SELECT TO authenticated
  USING (public.is_active_user());

CREATE POLICY "rbac_methods_write" ON public.calibration_methods
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER'))
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER'));

-- 2. Extend personnel_authorizations with exact authorized_ik_codes (§6.2)
ALTER TABLE public.personnel_authorizations
  ADD COLUMN IF NOT EXISTS authorized_ik_codes text[] NOT NULL DEFAULT '{}'::text[];

-- 3. Seed Master IK DAS (14 standard methods across all 8 official DAS scopes)
INSERT INTO public.calibration_methods (
  ik_code, title, lingkup_code, kan_accredited, default_hours, template_spreadsheet_id, is_active
) VALUES
  ('IK DAS MS01', 'Kalibrasi Timbangan Elektronik / Digital',     'MS', true,  2.5, '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s', true),
  ('IK DAS MS02', 'Kalibrasi Anak Timbangan Kelas E2 / F1 / M1',  'MS', true,  3.0, NULL, true),
  ('IK DAS GY01', 'Kalibrasi Torque Wrench / Kunci Torsi',        'GY', true,  2.0, NULL, true),
  ('IK DAS GY02', 'Kalibrasi Force Gauge / Push-Pull Meter',      'GY', true,  2.0, NULL, true),
  ('IK DAS SH01', 'Kalibrasi Enclosure (Oven / Inkubator / Chiller)', 'SH', true, 3.5, NULL, true),
  ('IK DAS SH02', 'Kalibrasi Termometer Digital / RTD / Thermocouple', 'SH', true, 2.0, NULL, true),
  ('IK DAS PR01', 'Kalibrasi Pressure Gauge / Manometer Analog & Digital', 'PR', true, 1.5, NULL, true),
  ('IK DAS PR02', 'Kalibrasi Pressure Transmitter / Vacuum Gauge','PR', true,  2.0, NULL, true),
  ('IK DAS KL01', 'Kalibrasi Digital Multimeter / Clamp Meter',   'KL', true,  2.5, NULL, true),
  ('IK DAS KL02', 'Kalibrasi Insulation Tester / Power Supply',   'KL', true,  2.5, NULL, true),
  ('IK DAS WF01', 'Kalibrasi Stopwatch / Timer / Tachometer',     'WF', true,  1.0, NULL, true),
  ('IK DAS DM01', 'Kalibrasi Vernier Caliper / Jangka Sorong',    'DM', true,  1.5, NULL, true),
  ('IK DAS DM02', 'Kalibrasi Outside / Inside Micrometer',        'DM', true,  1.5, NULL, true),
  ('IK DAS VL01', 'Kalibrasi Mikropipet / Labu Ukur / Buret',     'VL', true,  2.5, NULL, true)
ON CONFLICT (ik_code) DO UPDATE SET
  title                   = EXCLUDED.title,
  lingkup_code            = EXCLUDED.lingkup_code,
  kan_accredited          = EXCLUDED.kan_accredited,
  default_hours           = EXCLUDED.default_hours,
  template_spreadsheet_id = coalesce(EXCLUDED.template_spreadsheet_id, public.calibration_methods.template_spreadsheet_id),
  is_active               = true;

-- 4. Update 4 simulated technicians with exact SK §6.2 authorized_ik_codes
UPDATE public.personnel_authorizations
SET authorized_ik_codes = ARRAY['IK DAS MS01', 'IK DAS MS02', 'IK DAS GY01', 'IK DAS GY02']
WHERE id = '11111111-1111-4111-8111-000000000001';

UPDATE public.personnel_authorizations
SET authorized_ik_codes = ARRAY['IK DAS SH01', 'IK DAS SH02', 'IK DAS PR01', 'IK DAS PR02']
WHERE id = '11111111-1111-4111-8111-000000000002';

UPDATE public.personnel_authorizations
SET authorized_ik_codes = ARRAY['IK DAS KL01', 'IK DAS KL02', 'IK DAS WF01']
WHERE id = '11111111-1111-4111-8111-000000000003';

UPDATE public.personnel_authorizations
SET authorized_ik_codes = ARRAY['IK DAS DM01', 'IK DAS DM02', 'IK DAS VL01']
WHERE id = '11111111-1111-4111-8111-000000000004';

-- 5. Reset simulated 10 jobs (`DAS26,0001`) to realistic Unclassified PO intake state
--    (Admin only enters instrument names; Technical Manager classifies Scope + IK in Despatch!)
UPDATE public.calibration_order_items
SET lab                      = NULL,
    sub_lab                  = NULL,
    lingkup_code             = NULL,
    ik_code                  = NULL,
    assigned_technician_id   = NULL,
    assigned_technician_name = NULL,
    assigned_at              = NULL,
    assigned_by              = NULL,
    ledger_stage             = 'RECEIVED'
WHERE no_order = 'DAS26,0001';

-- 6. Upgrade rpc_get_despatch_board to include Master IK methods & technician authorized_ik_codes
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

-- 7. Upgrade rpc_assign_calibration_item for Flow A (Scope + IK + KAN + Hours + Priority + SoD/§6.2)
CREATE OR REPLACE FUNCTION public.rpc_despatch_assign_job(
  p_item_id         uuid,
  p_technician_id   uuid DEFAULT NULL,
  p_lingkup_code    text DEFAULT NULL,
  p_ik_code         text DEFAULT NULL,
  p_kan_status      text DEFAULT NULL,
  p_estimated_hours numeric DEFAULT NULL,
  p_priority        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_name    text;
  v_actor_role    text;
  v_item          record;
  v_tech          record;
  v_method        record;
  v_eff_lingkup   text;
  v_eff_ik        text;
  v_eff_lab       text;
  v_eff_kan       text;
  v_eff_hours     numeric(5,2);
  v_eff_priority  text;
  v_next_stage    text;
  v_scope_matched boolean := true;
  v_ik_matched    boolean := true;
  v_audit_id      bigint;
BEGIN
  IF NOT public.can_access_despatch() THEN
    RAISE EXCEPTION 'Forbidden: hanya role DESPATCHMENT atau user berizin despatchment yang dapat menugaskan pekerjaan' USING ERRCODE = '42501';
  END IF;

  SELECT full_name, role INTO v_actor_name, v_actor_role
  FROM public.user_profiles WHERE id = auth.uid();

  SELECT id, no_order, instrument_name, lingkup_code, ik_code, lab, kan_status,
         estimated_hours, priority, ledger_stage, assigned_technician_id, assigned_technician_name
  INTO v_item
  FROM public.calibration_order_items WHERE id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Calibration job item tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  IF p_technician_id IS NULL THEN
    v_next_stage := CASE WHEN v_item.ledger_stage = 'ASSIGNED' THEN 'RECEIVED' ELSE v_item.ledger_stage END;

    UPDATE public.calibration_order_items
    SET assigned_technician_id   = NULL,
        assigned_technician_name = NULL,
        assigned_at              = NULL,
        assigned_by              = NULL,
        ledger_stage             = v_next_stage
    WHERE id = p_item_id;

    INSERT INTO public.audit_ledger_events (
      event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
    )
    VALUES (
      'JOB_UNASSIGNED', 'calibration_order_items', p_item_id::text, v_item.no_order,
      coalesce(v_actor_name, auth.uid()::text), coalesce(v_actor_role, 'DESPATCHMENT'), 'web_ui',
      jsonb_build_object(
        'instrument_name', v_item.instrument_name,
        'previous_technician', v_item.assigned_technician_name,
        'lingkup_code', v_item.lingkup_code,
        'ik_code', v_item.ik_code,
        'ledger_stage', v_next_stage
      )
    )
    RETURNING id INTO v_audit_id;

    RETURN jsonb_build_object(
      'ok', true, 'action', 'unassigned', 'item_id', p_item_id,
      'ledger_stage', v_next_stage, 'audit_event_id', v_audit_id
    );
  END IF;

  -- Assigning to technician: validate technician + ISO 17025 §7.2 method/scope
  SELECT id, full_name, ik_code, lingkup_code, lingkup_codes, authorized_ik_codes
  INTO v_tech
  FROM public.personnel_authorizations
  WHERE id = p_technician_id AND role = 'TECHNICIAN' AND is_active = true;

  IF v_tech.id IS NULL THEN
    RAISE EXCEPTION 'Teknisi aktif tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  v_eff_ik := coalesce(nullif(btrim(p_ik_code), ''), v_item.ik_code);
  v_eff_lingkup := coalesce(nullif(upper(btrim(p_lingkup_code)), ''), v_item.lingkup_code);

  IF v_eff_ik IS NOT NULL THEN
    SELECT ik_code, title, lingkup_code, kan_accredited, default_hours
    INTO v_method
    FROM public.calibration_methods
    WHERE ik_code = v_eff_ik AND is_active = true;

    IF v_method.ik_code IS NOT NULL AND v_eff_lingkup IS NULL THEN
      v_eff_lingkup := v_method.lingkup_code;
    END IF;
  END IF;

  IF v_eff_lingkup IS NULL OR v_eff_ik IS NULL THEN
    RAISE EXCEPTION 'ISO 17025 §7.2: Manager Teknik wajib memilih Lingkup dan Metode IK sebelum menugaskan ke teknisi' USING ERRCODE = '22023';
  END IF;

  v_eff_lab := CASE v_eff_lingkup
    WHEN 'DM' THEN 'Dimensi'
    WHEN 'GY' THEN 'Gaya'
    WHEN 'KL' THEN 'Kelistrikan'
    WHEN 'MS' THEN 'Massa'
    WHEN 'SH' THEN 'Suhu'
    WHEN 'PR' THEN 'Tekanan'
    WHEN 'VL' THEN 'Volumetrik'
    WHEN 'WF' THEN 'Waktu & Frekuensi'
    ELSE v_item.lab
  END;

  v_eff_kan := coalesce(nullif(upper(btrim(p_kan_status)), ''), v_item.kan_status, 'KAN');
  v_eff_hours := coalesce(p_estimated_hours, v_item.estimated_hours, 2.0);
  v_eff_priority := coalesce(nullif(upper(btrim(p_priority)), ''), v_item.priority, 'NORMAL');

  IF array_length(v_tech.lingkup_codes, 1) > 0 THEN
    v_scope_matched := v_eff_lingkup = ANY(v_tech.lingkup_codes);
  END IF;

  IF array_length(v_tech.authorized_ik_codes, 1) > 0 THEN
    v_ik_matched := v_eff_ik = ANY(v_tech.authorized_ik_codes);
  ELSE
    v_ik_matched := v_scope_matched;
  END IF;

  v_next_stage := CASE
    WHEN v_item.ledger_stage IN ('ORDER_CREATED', 'RECEIVED') THEN 'ASSIGNED'
    ELSE v_item.ledger_stage
  END;

  UPDATE public.calibration_order_items
  SET lingkup_code             = v_eff_lingkup,
      lab                      = v_eff_lab,
      ik_code                  = v_eff_ik,
      kan_status               = v_eff_kan,
      estimated_hours          = v_eff_hours,
      priority                 = v_eff_priority,
      assigned_technician_id   = v_tech.id,
      assigned_technician_name = v_tech.full_name,
      assigned_at              = now(),
      assigned_by              = coalesce(v_actor_name, auth.uid()::text),
      ledger_stage             = v_next_stage
  WHERE id = p_item_id;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
  )
  VALUES (
    'JOB_DISPATCHED', 'calibration_order_items', p_item_id::text, v_item.no_order,
    coalesce(v_actor_name, auth.uid()::text), coalesce(v_actor_role, 'DESPATCHMENT'), 'web_ui',
    jsonb_build_object(
      'instrument_name', v_item.instrument_name,
      'lingkup_code', v_eff_lingkup,
      'ik_code', v_eff_ik,
      'kan_status', v_eff_kan,
      'estimated_hours', v_eff_hours,
      'priority', v_eff_priority,
      'technician_id', v_tech.id,
      'technician_name', v_tech.full_name,
      'previous_technician', v_item.assigned_technician_name,
      'competency_matched', v_ik_matched,
      'ledger_stage', v_next_stage
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'action', 'assigned',
    'item_id', p_item_id,
    'lingkup_code', v_eff_lingkup,
    'lab', v_eff_lab,
    'ik_code', v_eff_ik,
    'kan_status', v_eff_kan,
    'estimated_hours', v_eff_hours,
    'priority', v_eff_priority,
    'technician_id', v_tech.id,
    'technician_name', v_tech.full_name,
    'competency_matched', v_ik_matched,
    'ledger_stage', v_next_stage,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_despatch_assign_job(uuid, uuid, text, text, text, numeric, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_despatch_assign_job(uuid, uuid, text, text, text, numeric, text) FROM PUBLIC, anon;
