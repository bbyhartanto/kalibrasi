-- ============================================================================
-- n8n-kalibrasi | Migration 003: Despatchment Role, Job Assignment Board & Simulation Seed
-- Features:
--   1. Adds DESPATCHMENT role + toggleable `can_despatch` RBAC permission on `user_profiles`
--   2. Adds technician assignment & workload columns on `calibration_order_items`
--      and multi-scope capacity columns on `personnel_authorizations`
--   3. Adds `rpc_get_despatch_board()`, `rpc_assign_calibration_item()`, and updates
--      `rpc_update_user_role()` with `p_can_despatch` + ALCOA+ immutable logging
--   4. Seeds 4 fictional technicians + 1 fictional PO (`DAS26,0001` / `PO/SIM-2026/001`)
--      with 10 calibration job worksheets across DAS calibration scopes
-- ============================================================================

-- 1. Extend user_profiles with DESPATCHMENT role & toggleable can_despatch permission
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS can_despatch boolean NOT NULL DEFAULT false;

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_role_check;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_role_check CHECK (
    role IN (
      'SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT',
      'ADMIN', 'RECEIVING', 'TECHNICIAN', 'FINANCE', 'SHIPPING'
    )
  );

-- Enable can_despatch by default for existing SUPER_ADMIN / QUALITY_MANAGER / DESPATCHMENT
UPDATE public.user_profiles
SET can_despatch = true
WHERE role IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'DESPATCHMENT');

-- 2. Extend personnel_authorizations for multi-scope competency & daily workload capacity
ALTER TABLE public.personnel_authorizations
  DROP CONSTRAINT IF EXISTS personnel_authorizations_role_check;

ALTER TABLE public.personnel_authorizations
  ADD CONSTRAINT personnel_authorizations_role_check CHECK (
    role IN (
      'ADMIN', 'RECEIVING', 'TECHNICIAN', 'SUPERVISOR',
      'QUALITY_MANAGER', 'DESPATCHMENT', 'SHIPPING', 'FINANCE'
    )
  );

ALTER TABLE public.personnel_authorizations
  ADD COLUMN IF NOT EXISTS lingkup_codes text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS daily_capacity_hours numeric(5,2) NOT NULL DEFAULT 8.0,
  ADD COLUMN IF NOT EXISTS title_label text,
  ADD COLUMN IF NOT EXISTS avatar_color text DEFAULT '#0f294a';

-- 3. Extend calibration_order_items with technician dispatch & workload columns
ALTER TABLE public.calibration_order_items
  ADD COLUMN IF NOT EXISTS assigned_technician_id uuid REFERENCES public.personnel_authorizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_technician_name text,
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS assigned_by text,
  ADD COLUMN IF NOT EXISTS estimated_hours numeric(5,2) NOT NULL DEFAULT 2.0,
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'NORMAL'
    CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT'));

CREATE INDEX IF NOT EXISTS idx_order_items_assigned_tech ON public.calibration_order_items (assigned_technician_id);

-- 4. Helper function: check whether current user has Despatchment access
CREATE OR REPLACE FUNCTION public.can_access_despatch()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND is_active = true
      AND (
        role IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'DESPATCHMENT')
        OR can_despatch = true
      )
  );
$$;

GRANT EXECUTE ON FUNCTION public.can_access_despatch() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.can_access_despatch() FROM PUBLIC, anon;

-- 5. Update handle_new_auth_user to support DESPATCHMENT role & auto can_despatch for first SUPER_ADMIN
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_any_profile boolean;
  v_role            text;
  v_full_name       text;
  v_can_despatch    boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.user_profiles) INTO v_has_any_profile;
  IF NOT v_has_any_profile THEN
    v_role := 'SUPER_ADMIN';
  ELSE
    v_role := coalesce(nullif(upper(btrim(NEW.raw_app_meta_data->>'role')), ''), 'TECHNICIAN');
    IF v_role NOT IN ('SUPER_ADMIN','QUALITY_MANAGER','SUPERVISOR','DESPATCHMENT','ADMIN','RECEIVING','TECHNICIAN','FINANCE','SHIPPING') THEN
      v_role := 'TECHNICIAN';
    END IF;
  END IF;

  v_can_despatch := v_role IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'DESPATCHMENT');
  v_full_name := coalesce(
    nullif(btrim(NEW.raw_user_meta_data->>'full_name'), ''),
    nullif(btrim(NEW.raw_user_meta_data->>'name'), ''),
    split_part(coalesce(NEW.email, 'user'), '@', 1)
  );

  INSERT INTO public.user_profiles (id, email, full_name, role, is_active, can_despatch)
  VALUES (NEW.id, coalesce(NEW.email, ''), v_full_name, v_role, true, v_can_despatch)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

-- 6. Update rpc_update_user_role to support DESPATCHMENT & toggleable p_can_despatch
CREATE OR REPLACE FUNCTION public.rpc_update_user_role(
  p_target_user_id uuid,
  p_new_role       text,
  p_is_active      boolean DEFAULT true,
  p_lingkup_codes  text[] DEFAULT NULL,
  p_can_despatch   boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role    text;
  v_old_role       text;
  v_old_despatch   boolean;
  v_next_despatch  boolean;
  v_target_mail    text;
BEGIN
  v_caller_role := public.current_user_role();
  IF v_caller_role NOT IN ('SUPER_ADMIN', 'QUALITY_MANAGER') THEN
    RAISE EXCEPTION 'Forbidden: only SUPER_ADMIN or QUALITY_MANAGER can manage roles' USING ERRCODE = '42501';
  END IF;

  IF p_new_role NOT IN ('SUPER_ADMIN','QUALITY_MANAGER','SUPERVISOR','DESPATCHMENT','ADMIN','RECEIVING','TECHNICIAN','FINANCE','SHIPPING') THEN
    RAISE EXCEPTION 'Invalid role: %', p_new_role USING ERRCODE = '22023';
  END IF;

  IF p_new_role = 'SUPER_ADMIN' AND v_caller_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Forbidden: only SUPER_ADMIN can grant SUPER_ADMIN role' USING ERRCODE = '42501';
  END IF;

  SELECT role, email, can_despatch INTO v_old_role, v_target_mail, v_old_despatch
  FROM public.user_profiles
  WHERE id = p_target_user_id;

  IF v_target_mail IS NULL THEN
    RAISE EXCEPTION 'User profile not found' USING ERRCODE = 'P0002';
  END IF;

  v_next_despatch := CASE
    WHEN p_new_role IN ('SUPER_ADMIN', 'DESPATCHMENT') THEN true
    WHEN p_can_despatch IS NOT NULL THEN p_can_despatch
    ELSE v_old_despatch
  END;

  UPDATE public.user_profiles
  SET role          = p_new_role,
      is_active     = coalesce(p_is_active, is_active),
      lingkup_codes = coalesce(p_lingkup_codes, lingkup_codes),
      can_despatch  = v_next_despatch
  WHERE id = p_target_user_id;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, actor_id, actor_role, source, payload
  )
  VALUES (
    'USER_ROLE_UPDATED',
    'user_profiles',
    p_target_user_id::text,
    auth.uid()::text,
    v_caller_role,
    'web_ui',
    jsonb_build_object(
      'email', v_target_mail,
      'old_role', v_old_role,
      'new_role', p_new_role,
      'is_active', p_is_active,
      'can_despatch', v_next_despatch
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_target_user_id,
    'role', p_new_role,
    'can_despatch', v_next_despatch
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_update_user_role(uuid, text, boolean, text[], boolean) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_update_user_role(uuid, text, boolean, text[], boolean) FROM PUBLIC, anon;

-- 7. Despatch Board Read RPC (guarded by can_access_despatch(), price-free operational data)
CREATE OR REPLACE FUNCTION public.rpc_get_despatch_board(p_no_order text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_technicians jsonb;
  v_jobs        jsonb;
  v_orders      jsonb;
BEGIN
  IF NOT public.can_access_despatch() THEN
    RAISE EXCEPTION 'Forbidden: role DESPATCHMENT atau akses despatchment diperlukan' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(t ORDER BY t.full_name ASC), '[]'::jsonb)
  INTO v_technicians
  FROM (
    SELECT
      id, full_name, email, role, ik_code, lingkup_code, lingkup_codes,
      auth_level, valid_until, daily_capacity_hours, title_label, avatar_color, is_active
    FROM public.personnel_authorizations
    WHERE role = 'TECHNICIAN' AND is_active = true
  ) t;

  SELECT coalesce(jsonb_agg(o ORDER BY o.order_date DESC NULLS LAST, o.no_order DESC), '[]'::jsonb)
  INTO v_orders
  FROM (
    SELECT no_order, source_month, order_date, po_number, po_company, cert_company, row_count, work_status
    FROM public.calibration_orders
    WHERE coalesce(upper(work_status), '') <> 'BTL'
  ) o;

  SELECT coalesce(jsonb_agg(j ORDER BY
    CASE j.priority WHEN 'URGENT' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'NORMAL' THEN 3 ELSE 4 END,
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
      o.po_number,
      o.po_company,
      o.cert_company,
      i.instrument_name,
      i.qty,
      i.unit,
      i.lab,
      i.sub_lab,
      i.lingkup_code,
      i.kan_status,
      i.location,
      i.ik_code,
      i.cert_no,
      i.lab_in_date,
      i.target_date,
      i.work_status,
      i.ledger_stage,
      i.assigned_technician_id,
      i.assigned_technician_name,
      i.assigned_at,
      i.assigned_by,
      i.estimated_hours,
      i.priority
    FROM public.calibration_order_items i
    JOIN public.calibration_orders o ON o.no_order = i.no_order
    WHERE (p_no_order IS NULL OR p_no_order = '' OR i.no_order = p_no_order)
      AND i.ledger_stage <> 'CANCELLED'
  ) j;

  RETURN jsonb_build_object(
    'ok', true,
    'technicians', v_technicians,
    'orders', v_orders,
    'jobs', v_jobs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_despatch_board(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_despatch_board(text) FROM PUBLIC, anon;

-- 8. Despatch Assignment RPC (Drag & Drop target -> persists + logs ALCOA+ audit event)
CREATE OR REPLACE FUNCTION public.rpc_assign_calibration_item(
  p_item_id       uuid,
  p_technician_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_name      text;
  v_actor_role      text;
  v_item            record;
  v_tech            record;
  v_next_stage      text;
  v_scope_matched   boolean := true;
  v_audit_id        bigint;
BEGIN
  IF NOT public.can_access_despatch() THEN
    RAISE EXCEPTION 'Forbidden: hanya role DESPATCHMENT atau user berizin despatchment yang dapat menugaskan pekerjaan' USING ERRCODE = '42501';
  END IF;

  SELECT full_name, role INTO v_actor_name, v_actor_role
  FROM public.user_profiles
  WHERE id = auth.uid();

  SELECT id, no_order, instrument_name, lingkup_code, ledger_stage, assigned_technician_id, assigned_technician_name
  INTO v_item
  FROM public.calibration_order_items
  WHERE id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Calibration job item tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  IF p_technician_id IS NULL THEN
    -- Unassign back to despatch queue
    v_next_stage := CASE
      WHEN v_item.ledger_stage = 'ASSIGNED' THEN 'RECEIVED'
      ELSE v_item.ledger_stage
    END;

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
      'JOB_UNASSIGNED',
      'calibration_order_items',
      p_item_id::text,
      v_item.no_order,
      coalesce(v_actor_name, auth.uid()::text),
      coalesce(v_actor_role, 'DESPATCHMENT'),
      'web_ui',
      jsonb_build_object(
        'instrument_name', v_item.instrument_name,
        'previous_technician', v_item.assigned_technician_name,
        'ledger_stage', v_next_stage
      )
    )
    RETURNING id INTO v_audit_id;

    RETURN jsonb_build_object(
      'ok', true,
      'action', 'unassigned',
      'item_id', p_item_id,
      'ledger_stage', v_next_stage,
      'audit_event_id', v_audit_id
    );
  ELSE
    SELECT id, full_name, ik_code, lingkup_code, lingkup_codes
    INTO v_tech
    FROM public.personnel_authorizations
    WHERE id = p_technician_id
      AND role = 'TECHNICIAN'
      AND is_active = true;

    IF v_tech.id IS NULL THEN
      RAISE EXCEPTION 'Teknisi aktif tidak ditemukan di personnel_authorizations' USING ERRCODE = 'P0002';
    END IF;

    IF v_item.lingkup_code IS NOT NULL AND array_length(v_tech.lingkup_codes, 1) > 0 THEN
      v_scope_matched := v_item.lingkup_code = ANY(v_tech.lingkup_codes);
    END IF;

    v_next_stage := CASE
      WHEN v_item.ledger_stage IN ('ORDER_CREATED', 'RECEIVED') THEN 'ASSIGNED'
      ELSE v_item.ledger_stage
    END;

    UPDATE public.calibration_order_items
    SET assigned_technician_id   = v_tech.id,
        assigned_technician_name = v_tech.full_name,
        assigned_at              = now(),
        assigned_by              = coalesce(v_actor_name, auth.uid()::text),
        ledger_stage             = v_next_stage
    WHERE id = p_item_id;

    INSERT INTO public.audit_ledger_events (
      event_type, entity_type, entity_id, no_order, actor_id, actor_role, source, payload
    )
    VALUES (
      'JOB_DISPATCHED',
      'calibration_order_items',
      p_item_id::text,
      v_item.no_order,
      coalesce(v_actor_name, auth.uid()::text),
      coalesce(v_actor_role, 'DESPATCHMENT'),
      'web_ui',
      jsonb_build_object(
        'instrument_name', v_item.instrument_name,
        'lingkup_code', v_item.lingkup_code,
        'technician_id', v_tech.id,
        'technician_name', v_tech.full_name,
        'previous_technician', v_item.assigned_technician_name,
        'competency_matched', v_scope_matched,
        'ledger_stage', v_next_stage
      )
    )
    RETURNING id INTO v_audit_id;

    RETURN jsonb_build_object(
      'ok', true,
      'action', 'assigned',
      'item_id', p_item_id,
      'technician_id', v_tech.id,
      'technician_name', v_tech.full_name,
      'competency_matched', v_scope_matched,
      'ledger_stage', v_next_stage,
      'audit_event_id', v_audit_id
    );
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_assign_calibration_item(uuid, uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_assign_calibration_item(uuid, uuid) FROM PUBLIC, anon;

-- 9. Realtime publication for personnel_authorizations
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'personnel_authorizations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.personnel_authorizations;
  END IF;
END;
$$;

-- ============================================================================
-- 10. SIMULATION SEED: 4 Fictional Technicians + 1 Fictional PO with 10 Jobs
-- ============================================================================

-- Seed 4 fictional technicians (deterministic UUIDs so migration is idempotent)
INSERT INTO public.personnel_authorizations (
  id, full_name, email, role, ik_code, lingkup_code, lingkup_codes,
  auth_level, valid_until, daily_capacity_hours, title_label, avatar_color, is_active
) VALUES
(
  '11111111-1111-4111-8111-000000000001',
  'Andi Pratama, S.T.',
  'andi.pratama@das-sim.local',
  'TECHNICIAN',
  'IK DAS MS01 / GY01',
  'MS',
  ARRAY['MS', 'GY'],
  'SENIOR_AUTHORIZED',
  '2027-12-31',
  8.0,
  'Teknisi Senior Massa & Gaya',
  '#0369a1',
  true
),
(
  '11111111-1111-4111-8111-000000000002',
  'Budi Santoso, A.Md.',
  'budi.santoso@das-sim.local',
  'TECHNICIAN',
  'IK DAS SH01 / PR01',
  'SH',
  ARRAY['SH', 'PR'],
  'AUTHORIZED',
  '2027-12-31',
  8.0,
  'Teknisi Suhu & Tekanan',
  '#0f766e',
  true
),
(
  '11111111-1111-4111-8111-000000000003',
  'Citra Lestari, S.Si.',
  'citra.lestari@das-sim.local',
  'TECHNICIAN',
  'IK DAS KL01 / WF01',
  'KL',
  ARRAY['KL', 'WF'],
  'SENIOR_AUTHORIZED',
  '2027-12-31',
  8.0,
  'Teknisi Kelistrikan & Waktu-Frek',
  '#6d28d9',
  true
),
(
  '11111111-1111-4111-8111-000000000004',
  'Dimas Wijaya, S.T.',
  'dimas.wijaya@das-sim.local',
  'TECHNICIAN',
  'IK DAS DM01 / VL01',
  'DM',
  ARRAY['DM', 'VL'],
  'AUTHORIZED',
  '2027-12-31',
  8.0,
  'Teknisi Dimensi & Volumetrik',
  '#b45309',
  true
)
ON CONFLICT (id) DO UPDATE SET
  full_name            = EXCLUDED.full_name,
  ik_code              = EXCLUDED.ik_code,
  lingkup_code         = EXCLUDED.lingkup_code,
  lingkup_codes        = EXCLUDED.lingkup_codes,
  daily_capacity_hours = EXCLUDED.daily_capacity_hours,
  title_label          = EXCLUDED.title_label,
  avatar_color         = EXCLUDED.avatar_color,
  is_active            = true;

-- Seed 1 fictional PO order (`DAS26,0001` / `PO/SIM-2026/001`) in 2026-01
INSERT INTO public.calibration_orders (
  no_order, source_month, seq_no, order_date,
  po_number, po_numbers, has_po,
  po_company, po_address, cert_company, cert_address,
  pic, phone, email, work_status, review_status,
  row_count, items_qty_sum, items_amount_sum, ppn_sum, sub_total, effective_value,
  labs, kan_statuses, locations, work_statuses
) VALUES (
  'DAS26,0001',
  '2026-01',
  1,
  '2026-01-12',
  'PO/SIM-2026/001',
  ARRAY['PO/SIM-2026/001'],
  true,
  'PT. Nusantara Presisi Manufaktur (Simulasi)',
  'Kawasan Industri MM2100 Blok J-12, Cikarang Barat, Bekasi',
  'PT. Nusantara Presisi Manufaktur',
  'Kawasan Industri MM2100 Blok J-12, Cikarang Barat, Bekasi',
  'Rina Kusuma (QA Lead)',
  '0812-8899-2026',
  'qa@nusantarapresisi.sim',
  'OPEN',
  'APPROVED',
  10,
  10,
  14250000,
  1567500,
  15817500,
  15817500,
  ARRAY['Massa','Suhu','Tekanan','Kelistrikan','Dimensi','Volumetrik','Gaya','Waktu & Frekuensi'],
  ARRAY['KAN'],
  ARRAY['INLAB','ONSITE'],
  ARRAY['OPEN']
)
ON CONFLICT (no_order) DO UPDATE SET
  po_number       = EXCLUDED.po_number,
  po_company      = EXCLUDED.po_company,
  row_count       = EXCLUDED.row_count,
  items_qty_sum   = EXCLUDED.items_qty_sum,
  effective_value = EXCLUDED.effective_value;

-- Seed 10 fictional Calibration Job Worksheets under DAS26,0001 (initially unassigned in Despatch sidebar)
INSERT INTO public.calibration_order_items (
  no_order, source_month, sheet_row_number, line_no, po_number,
  instrument_name, qty, unit, unit_price, amount, ppn,
  lab, sub_lab, lingkup_code, kan_status, location, ik_code,
  lab_in_date, target_date, work_status, ledger_stage,
  estimated_hours, priority
) VALUES
  ('DAS26,0001', '2026-01', 11, 1,  'PO/SIM-2026/001', 'Timbangan Analitik Mettler Toledo 220g (S/N MT-2601)',  1, 'Unit', 1250000, 1250000, 137500, 'Massa',             'Timbangan',  'MS', 'KAN', 'INLAB',  'IK DAS MS01', '2026-01-12', '2026-01-16', 'OPEN', 'RECEIVED', 2.5, 'URGENT'),
  ('DAS26,0001', '2026-01', 12, 2,  'PO/SIM-2026/001', 'Anak Timbangan Kelas F1 Set 1mg–500g (S/N AT-2602)',    1, 'Set',  1850000, 1850000, 203500, 'Massa',             'Anak Timb',  'MS', 'KAN', 'INLAB',  'IK DAS MS02', '2026-01-12', '2026-01-17', 'OPEN', 'RECEIVED', 3.0, 'HIGH'),
  ('DAS26,0001', '2026-01', 13, 3,  'PO/SIM-2026/001', 'Torque Wrench Digital Tohnichi 10–100 Nm (S/N TW-2603)',1, 'Unit', 1400000, 1400000, 154000, 'Gaya',              'Torsi',      'GY', 'KAN', 'INLAB',  'IK DAS GY01', '2026-01-12', '2026-01-18', 'OPEN', 'RECEIVED', 2.0, 'NORMAL'),
  ('DAS26,0001', '2026-01', 14, 4,  'PO/SIM-2026/001', 'Oven Laboratorium Memmert 250°C (S/N OV-2604)',         1, 'Unit', 1950000, 1950000, 214500, 'Suhu',              'Enclosure',  'SH', 'KAN', 'ONSITE', 'IK DAS SH01', '2026-01-12', '2026-01-16', 'OPEN', 'RECEIVED', 3.5, 'URGENT'),
  ('DAS26,0001', '2026-01', 15, 5,  'PO/SIM-2026/001', 'Pressure Gauge WIKA 0–16 Bar (S/N PG-2605)',            1, 'Unit',  950000,  950000, 104500, 'Tekanan',           'Manometer',  'PR', 'KAN', 'INLAB',  'IK DAS PR01', '2026-01-12', '2026-01-17', 'OPEN', 'RECEIVED', 1.5, 'NORMAL'),
  ('DAS26,0001', '2026-01', 16, 6,  'PO/SIM-2026/001', 'Digital Multimeter Fluke 87V (S/N FL-2606)',            1, 'Unit', 1600000, 1600000, 176000, 'Kelistrikan',       'DMM',        'KL', 'KAN', 'INLAB',  'IK DAS KL01', '2026-01-12', '2026-01-17', 'OPEN', 'RECEIVED', 2.5, 'HIGH'),
  ('DAS26,0001', '2026-01', 17, 7,  'PO/SIM-2026/001', 'Stopwatch Digital Casio HS-80TW (S/N SW-2607)',         1, 'Unit',  850000,  850000,  93500, 'Waktu & Frekuensi', 'Timer',      'WF', 'KAN', 'INLAB',  'IK DAS WF01', '2026-01-12', '2026-01-19', 'OPEN', 'RECEIVED', 1.0, 'LOW'),
  ('DAS26,0001', '2026-01', 18, 8,  'PO/SIM-2026/001', 'Vernier Caliper Mitutoyo 0–300 mm (S/N VC-2608)',       1, 'Unit', 1100000, 1100000, 121000, 'Dimensi',           'Panjang',    'DM', 'KAN', 'INLAB',  'IK DAS DM01', '2026-01-12', '2026-01-18', 'OPEN', 'RECEIVED', 1.5, 'NORMAL'),
  ('DAS26,0001', '2026-01', 19, 9,  'PO/SIM-2026/001', 'Micrometer Outside Mitutoyo 0–25 mm (S/N MC-2609)',     1, 'Unit', 1150000, 1150000, 126500, 'Dimensi',           'Mikrometer', 'DM', 'KAN', 'INLAB',  'IK DAS DM02', '2026-01-12', '2026-01-18', 'OPEN', 'RECEIVED', 1.5, 'NORMAL'),
  ('DAS26,0001', '2026-01', 20, 10, 'PO/SIM-2026/001', 'Mikropipet Eppendorf 100–1000 µL (S/N MP-2610)',        1, 'Unit', 2150000, 2150000, 236500, 'Volumetrik',        'Pipet',      'VL', 'KAN', 'INLAB',  'IK DAS VL01', '2026-01-12', '2026-01-16', 'OPEN', 'RECEIVED', 2.5, 'HIGH')
ON CONFLICT (no_order, sheet_row_number) DO UPDATE SET
  instrument_name = EXCLUDED.instrument_name,
  lingkup_code    = EXCLUDED.lingkup_code,
  ik_code         = EXCLUDED.ik_code,
  estimated_hours = EXCLUDED.estimated_hours,
  priority        = EXCLUDED.priority;
