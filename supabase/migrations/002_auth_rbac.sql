-- ============================================================================
-- n8n-kalibrasi | Migration 002: Unified Supabase Auth & 7-Role RBAC (ISO 17025)
-- Protects BOTH Vue 3 Dashboard (`web/`) AND Chrome Extension (`extension/`)
-- Roles:
--   1. SUPER_ADMIN      — Full access + user/role management
--   2. QUALITY_MANAGER  — Full read + CP6-7 Approval (SoD) + Audit Ledger
--   3. SUPERVISOR       — Operational read + CP3 Assignment + Pre-Audit review
--   4. ADMIN            — CP1 PO/Order intake + FM-ADM-02 (with pricing)
--   5. RECEIVING        — CP2 Acceptance Test + FM-TK-01 (NO commercial pricing)
--   6. TECHNICIAN       — CP4-5 Workbench (NO commercial pricing, NO approval)
--   7. FINANCE          — Orders + finance_invoices (Invoice/Kwitansi/Faktur)
--   8. SHIPPING         — Orders (no price) + shipments (BAST/Kurir/Resi)
-- ============================================================================

-- 1. User Profiles table linked 1:1 with auth.users
CREATE TABLE IF NOT EXISTS public.user_profiles (
  id                uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email             text NOT NULL,
  full_name         text NOT NULL,
  role              text NOT NULL DEFAULT 'TECHNICIAN' CHECK (role IN (
                      'SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR',
                      'ADMIN', 'RECEIVING', 'TECHNICIAN', 'FINANCE', 'SHIPPING'
                    )),
  lingkup_codes     text[] NOT NULL DEFAULT '{}'::text[],
  is_active         boolean NOT NULL DEFAULT true,
  personnel_auth_id uuid REFERENCES public.personnel_authorizations(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_role ON public.user_profiles (role);
CREATE INDEX IF NOT EXISTS idx_user_profiles_email ON public.user_profiles (email);

CREATE OR REPLACE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Auto-create user_profiles row on Supabase Auth signup / admin user creation
-- Safety: the VERY FIRST registered user becomes SUPER_ADMIN automatically;
-- all subsequent users default to least-privilege TECHNICIAN until promoted by SUPER_ADMIN.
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
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.user_profiles) INTO v_has_any_profile;

  IF NOT v_has_any_profile THEN
    v_role := 'SUPER_ADMIN';
  ELSE
    v_role := coalesce(
      nullif(upper(btrim(NEW.raw_app_meta_data->>'role')), ''),
      'TECHNICIAN'
    );
    IF v_role NOT IN ('SUPER_ADMIN','QUALITY_MANAGER','SUPERVISOR','ADMIN','RECEIVING','TECHNICIAN','FINANCE','SHIPPING') THEN
      v_role := 'TECHNICIAN';
    END IF;
  END IF;

  v_full_name := coalesce(
    nullif(btrim(NEW.raw_user_meta_data->>'full_name'), ''),
    nullif(btrim(NEW.raw_user_meta_data->>'name'), ''),
    split_part(coalesce(NEW.email, 'user'), '@', 1)
  );

  INSERT INTO public.user_profiles (id, email, full_name, role, is_active)
  VALUES (NEW.id, coalesce(NEW.email, ''), v_full_name, v_role, true)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

-- Backfill profiles for any auth.users that already exist
INSERT INTO public.user_profiles (id, email, full_name, role, is_active)
SELECT
  u.id,
  coalesce(u.email, ''),
  coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), split_part(coalesce(u.email, 'admin'), '@', 1)),
  CASE WHEN row_number() OVER (ORDER BY u.created_at ASC) = 1 THEN 'SUPER_ADMIN' ELSE 'TECHNICIAN' END,
  true
FROM auth.users u
WHERE NOT EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.id = u.id);

-- 2. RBAC Helper Functions (STABLE SECURITY DEFINER for clean RLS evaluation)
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.user_profiles
  WHERE id = auth.uid()
    AND is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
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
  );
$$;

GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_active_user() FROM PUBLIC, anon;

-- 3. Price-Masked Operational Views for RECEIVING / TECHNICIAN / SHIPPING (ISO 17025 §4.2)
-- Uses security_invoker = false (owner view) gated strictly by authenticated active user check
CREATE OR REPLACE FUNCTION public.rpc_get_orders_operational(p_source_month text DEFAULT NULL)
RETURNS TABLE (
  no_order       text,
  source_month   text,
  seq_no         integer,
  order_date     date,
  po_number      text,
  has_po         boolean,
  po_company     text,
  cert_company   text,
  pic            text,
  phone          text,
  work_status    text,
  status_as      text,
  lag_days       text,
  review_status  text,
  row_count      integer,
  items_qty_sum  numeric,
  labs           text[],
  kan_statuses   text[],
  locations      text[],
  work_statuses  text[],
  synced_at      timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    o.no_order, o.source_month, o.seq_no, o.order_date,
    o.po_number, o.has_po,
    CASE WHEN public.current_user_role() = 'TECHNICIAN' THEN '[BLIND — ISO 17025]' ELSE o.po_company END,
    CASE WHEN public.current_user_role() = 'TECHNICIAN' THEN '[BLIND — ISO 17025]' ELSE o.cert_company END,
    CASE WHEN public.current_user_role() = 'TECHNICIAN' THEN NULL ELSE o.pic END,
    CASE WHEN public.current_user_role() = 'TECHNICIAN' THEN NULL ELSE o.phone END,
    o.work_status, o.status_as, o.lag_days, o.review_status,
    o.row_count, o.items_qty_sum, o.labs, o.kan_statuses, o.locations, o.work_statuses,
    o.synced_at
  FROM public.calibration_orders o
  WHERE p_source_month IS NULL OR o.source_month = p_source_month
  ORDER BY o.no_order ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_get_order_items_operational(p_no_order text)
RETURNS TABLE (
  id                       uuid,
  no_order                 text,
  source_month             text,
  sheet_row_number         integer,
  line_no                  integer,
  instrument_name          text,
  qty                      numeric,
  unit                     text,
  lab                      text,
  sub_lab                  text,
  lingkup_code             text,
  kan_status               text,
  location                 text,
  ik_code                  text,
  cert_no                  text,
  worksheet_spreadsheet_id text,
  qr_code_id               text,
  lab_in_date              date,
  target_date              date,
  equipment_done_date      date,
  cert_done_date           date,
  work_status              text,
  ledger_stage             text,
  cancel_reason            text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    i.id, i.no_order, i.source_month, i.sheet_row_number, i.line_no,
    i.instrument_name, i.qty, i.unit, i.lab, i.sub_lab, i.lingkup_code,
    i.kan_status, i.location, i.ik_code, i.cert_no,
    i.worksheet_spreadsheet_id, i.qr_code_id,
    i.lab_in_date, i.target_date, i.equipment_done_date, i.cert_done_date,
    i.work_status, i.ledger_stage, i.cancel_reason
  FROM public.calibration_order_items i
  WHERE i.no_order = p_no_order
  ORDER BY i.sheet_row_number ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_orders_operational(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_order_items_operational(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_orders_operational(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_get_order_items_operational(text) FROM PUBLIC, anon;

-- 4. Token-gated Registry Read RPC for n8n Monthly Reconciler (replaces anon GET)
CREATE OR REPLACE FUNCTION public.rpc_list_active_registries(p_token text DEFAULT NULL)
RETURNS SETOF public.monthly_drive_registry
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
BEGIN
  PERFORM public.verify_integration_token(p_token, 'reconciler');
  RETURN QUERY
  SELECT *
  FROM public.monthly_drive_registry
  WHERE is_active = true
  ORDER BY year_month ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_list_active_registries(text) TO anon, authenticated;

-- 5. Admin RPC to update user role & log immutable ALCOA+ event
CREATE OR REPLACE FUNCTION public.rpc_update_user_role(
  p_target_user_id uuid,
  p_new_role       text,
  p_is_active      boolean DEFAULT true,
  p_lingkup_codes  text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role text;
  v_old_role    text;
  v_target_mail text;
BEGIN
  v_caller_role := public.current_user_role();
  IF v_caller_role NOT IN ('SUPER_ADMIN', 'QUALITY_MANAGER') THEN
    RAISE EXCEPTION 'Forbidden: only SUPER_ADMIN or QUALITY_MANAGER can manage roles' USING ERRCODE = '42501';
  END IF;

  IF p_new_role NOT IN ('SUPER_ADMIN','QUALITY_MANAGER','SUPERVISOR','ADMIN','RECEIVING','TECHNICIAN','FINANCE','SHIPPING') THEN
    RAISE EXCEPTION 'Invalid role: %', p_new_role USING ERRCODE = '22023';
  END IF;

  IF p_new_role = 'SUPER_ADMIN' AND v_caller_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Forbidden: only SUPER_ADMIN can grant SUPER_ADMIN role' USING ERRCODE = '42501';
  END IF;

  SELECT role, email INTO v_old_role, v_target_mail
  FROM public.user_profiles
  WHERE id = p_target_user_id;

  IF v_target_mail IS NULL THEN
    RAISE EXCEPTION 'User profile not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.user_profiles
  SET role          = p_new_role,
      is_active     = coalesce(p_is_active, is_active),
      lingkup_codes = coalesce(p_lingkup_codes, lingkup_codes)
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
      'is_active', p_is_active
    )
  );

  RETURN jsonb_build_object('ok', true, 'user_id', p_target_user_id, 'role', p_new_role);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_update_user_role(uuid, text, boolean, text[]) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_update_user_role(uuid, text, boolean, text[]) FROM PUBLIC, anon;

-- 6. DROP old permissive anon SELECT policies from Migration 001
DROP POLICY IF EXISTS "allow_read_monthly_drive_registry"      ON public.monthly_drive_registry;
DROP POLICY IF EXISTS "allow_read_calibration_orders"          ON public.calibration_orders;
DROP POLICY IF EXISTS "allow_read_customer_instruments"        ON public.customer_instruments;
DROP POLICY IF EXISTS "allow_read_calibration_order_items"     ON public.calibration_order_items;
DROP POLICY IF EXISTS "allow_read_receiving_inspections"       ON public.receiving_inspections;
DROP POLICY IF EXISTS "allow_read_calibration_results_summary" ON public.calibration_results_summary;
DROP POLICY IF EXISTS "allow_read_personnel_authorizations"    ON public.personnel_authorizations;
DROP POLICY IF EXISTS "allow_read_item_evidences"              ON public.item_evidences;
DROP POLICY IF EXISTS "allow_read_shipments"                   ON public.shipments;
DROP POLICY IF EXISTS "allow_read_finance_invoices"            ON public.finance_invoices;
DROP POLICY IF EXISTS "allow_read_audit_ledger_events"         ON public.audit_ledger_events;

-- 7. Strict RBAC RLS Policies (Authenticated Active Users ONLY)
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

-- user_profiles: users see own profile; SUPER_ADMIN / QUALITY_MANAGER / SUPERVISOR see all
CREATE POLICY "rbac_user_profiles_select" ON public.user_profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR')
  );

-- monthly_drive_registry: all active authenticated roles can read folder/month list
CREATE POLICY "rbac_registry_select" ON public.monthly_drive_registry
  FOR SELECT TO authenticated
  USING (public.is_active_user());

-- calibration_orders (contains pricing columns): commercial & management roles only
-- (RECEIVING, TECHNICIAN, SHIPPING use rpc_get_orders_operational without prices)
CREATE POLICY "rbac_orders_select" ON public.calibration_orders
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'ADMIN', 'FINANCE'));

CREATE POLICY "rbac_orders_write" ON public.calibration_orders
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'ADMIN'))
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'ADMIN'));

-- calibration_order_items (contains unit_price/amount): commercial & management roles only
CREATE POLICY "rbac_items_select" ON public.calibration_order_items
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'ADMIN', 'FINANCE'));

CREATE POLICY "rbac_items_write" ON public.calibration_order_items
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'))
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'));

-- customer_instruments (no prices): all active roles
CREATE POLICY "rbac_instruments_select" ON public.customer_instruments
  FOR SELECT TO authenticated
  USING (public.is_active_user());

CREATE POLICY "rbac_instruments_write" ON public.customer_instruments
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'ADMIN', 'RECEIVING', 'SUPERVISOR'))
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'ADMIN', 'RECEIVING', 'SUPERVISOR'));

-- receiving_inspections (CP2): read for active ops, write for RECEIVING / ADMIN / SUPERVISOR / SUPER_ADMIN
CREATE POLICY "rbac_receiving_select" ON public.receiving_inspections
  FOR SELECT TO authenticated
  USING (public.is_active_user());

CREATE POLICY "rbac_receiving_write" ON public.receiving_inspections
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'RECEIVING', 'ADMIN', 'SUPERVISOR', 'QUALITY_MANAGER'));

-- calibration_results_summary (CP4-5): technical & quality roles
CREATE POLICY "rbac_results_select" ON public.calibration_results_summary
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'TECHNICIAN', 'ADMIN'));

CREATE POLICY "rbac_results_write" ON public.calibration_results_summary
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'TECHNICIAN'))
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'TECHNICIAN'));

-- personnel_authorizations (§6.2): active authenticated read; SUPER_ADMIN / QUALITY_MANAGER manage
CREATE POLICY "rbac_personnel_select" ON public.personnel_authorizations
  FOR SELECT TO authenticated
  USING (public.is_active_user());

CREATE POLICY "rbac_personnel_write" ON public.personnel_authorizations
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER'))
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER'));

-- item_evidences: finance PDFs restricted to finance/admin/management; technical PDFs to active users
CREATE POLICY "rbac_evidences_select" ON public.item_evidences
  FOR SELECT TO authenticated
  USING (
    CASE
      WHEN folder_category IN ('02_Invoice', '03_Kwitansi', '04_Faktur_Pajak')
        THEN public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'ADMIN', 'FINANCE')
      ELSE public.is_active_user()
    END
  );

CREATE POLICY "rbac_evidences_insert" ON public.item_evidences
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_user());

-- shipments: active ops read; SHIPPING / ADMIN / SUPER_ADMIN write
CREATE POLICY "rbac_shipments_select" ON public.shipments
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'ADMIN', 'SHIPPING', 'FINANCE'));

CREATE POLICY "rbac_shipments_write" ON public.shipments
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'SHIPPING', 'ADMIN'))
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'SHIPPING', 'ADMIN'));

-- finance_invoices: strictly FINANCE / ADMIN / QUALITY_MANAGER / SUPER_ADMIN
CREATE POLICY "rbac_finance_select" ON public.finance_invoices
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'ADMIN', 'FINANCE'));

CREATE POLICY "rbac_finance_write" ON public.finance_invoices
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'FINANCE'))
  WITH CHECK (public.current_user_role() IN ('SUPER_ADMIN', 'FINANCE'));

-- audit_ledger_events (APPEND-ONLY): read strictly for QUALITY_MANAGER / SUPER_ADMIN / SUPERVISOR
CREATE POLICY "rbac_audit_select" ON public.audit_ledger_events
  FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR'));

-- Realtime for user_profiles too (so role changes reflect cleanly)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'user_profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_profiles;
  END IF;
END;
$$;
