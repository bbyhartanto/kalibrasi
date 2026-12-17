-- ============================================================================
-- n8n-kalibrasi | Migration 001: Core ISO/IEC 17025 (KAN) & Monthly Reconciler
-- Target: Supabase PostgreSQL (PT. Digital Akurasi Sistem — DAS)
-- Tables (11 public + 1 private):
--   1.  monthly_drive_registry       — 12-month Google Drive folder & sheet map
--   2.  calibration_orders           — Master No Order (1 Order = 1 PO ideal)
--   3.  customer_instruments         — Permanent Kartu Alat (cross-year history)
--   4.  calibration_order_items      — 1 row = 1 asset/item line, 10-stage state machine
--   5.  receiving_inspections        — CP2 Acceptance Test (Fisik/Fungsi/SDM/STD)
--   6.  calibration_results_summary  — CP4-5 Structured metrology summary
--   7.  personnel_authorizations     — ISO 17025 §6.2 competency matrix
--   8.  item_evidences               — Google Drive PDF & worksheet index (+ SHA-256)
--   9.  shipments                    — Pickup, courier, tracking & BAST
--   10. finance_invoices             — Invoice, Kwitansi, Faktur Pajak & NPWP
--   11. audit_ledger_events          — APPEND-ONLY / IMMUTABLE ALCOA+ hash chain
--   +   private.integration_tokens   — SHA-256 hashed tokens for scoped n8n RPCs
-- ============================================================================

-- 1. Private schema for scoped machine-to-machine integration tokens
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS private.integration_tokens (
  token_name   text PRIMARY KEY,
  token_hash   text NOT NULL,
  scope        text NOT NULL DEFAULT 'reconciler',
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

REVOKE ALL ON TABLE private.integration_tokens FROM PUBLIC, anon, authenticated;

-- 2. Utility functions (updated_at, safe date/numeric parsing, scope mapping)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.try_parse_date(p_val text)
RETURNS date
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_clean text;
BEGIN
  IF p_val IS NULL THEN
    RETURN NULL;
  END IF;
  v_clean := btrim(p_val);
  IF v_clean = '' OR v_clean = '-' THEN
    RETURN NULL;
  END IF;
  IF v_clean ~ '^\d{4}-\d{2}-\d{2}$' THEN
    RETURN v_clean::date;
  END IF;
  IF v_clean ~ '^\d{4}-\d{2}-\d{2}T' THEN
    RETURN left(v_clean, 10)::date;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.map_lab_to_lingkup(p_lab text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_lab text := upper(coalesce(btrim(p_lab), ''));
BEGIN
  IF v_lab = '' THEN RETURN NULL; END IF;
  IF v_lab ~ '(DIMENSI|LENGTH|PANJANG|DM)' THEN RETURN 'DM'; END IF;
  IF v_lab ~ '(GAYA|FORCE|TORSI|TORQUE|GY)' THEN RETURN 'GY'; END IF;
  IF v_lab ~ '(LISTRIK|KELISTRIKAN|ELECTR|KL)' THEN RETURN 'KL'; END IF;
  IF v_lab ~ '(MASSA|MASS|TIMBANGAN|BALANCE|MS)' THEN RETURN 'MS'; END IF;
  IF v_lab ~ '(SUHU|TEMP|KELEMBAB|HUMID|SH)' THEN RETURN 'SH'; END IF;
  IF v_lab ~ '(TEKANAN|PRESSURE|VACUUM|PR)' THEN RETURN 'PR'; END IF;
  IF v_lab ~ '(VOLUM|FLOW|ALIR|VL)' THEN RETURN 'VL'; END IF;
  IF v_lab ~ '(WAKTU|FREK|TIME|FREQ|WF)' THEN RETURN 'WF'; END IF;
  RETURN NULL;
END;
$$;

-- ============================================================================
-- TABLE 1: monthly_drive_registry
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.monthly_drive_registry (
  year_month              text PRIMARY KEY, -- e.g. '2026-01', '2021-ALL'
  year                    integer NOT NULL CHECK (year BETWEEN 2015 AND 2100),
  month                   integer NOT NULL CHECK (month BETWEEN 0 AND 12), -- 0 = full-year historical archive
  label                   text NOT NULL,
  is_active               boolean NOT NULL DEFAULT true,
  is_historical           boolean NOT NULL DEFAULT false,
  root_folder_id          text,
  year_folder_id          text,
  month_folder_name       text,
  month_folder_id         text,
  month_folder_url        text,
  monitoring_sheet_name   text,
  monitoring_sheet_id     text UNIQUE,
  monitoring_sheet_url    text,
  monitoring_sheet_gid    text DEFAULT 'DATA ORDER',
  subfolders              jsonb NOT NULL DEFAULT '{}'::jsonb,
  worksheet_scopes        jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_modified_time      timestamptz,
  last_synced_at          timestamptz,
  last_sync_status        text NOT NULL DEFAULT 'PENDING',
  last_sync_summary       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_monthly_drive_registry_updated_at ON public.monthly_drive_registry;
CREATE TRIGGER trg_monthly_drive_registry_updated_at
  BEFORE UPDATE ON public.monthly_drive_registry
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TABLE 2: calibration_orders (Master PK = no_order, ideal 1 Order = 1 PO)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.calibration_orders (
  no_order                text PRIMARY KEY, -- e.g. 'DAS21,0001', 'DAS26,0001'
  source_month            text NOT NULL REFERENCES public.monthly_drive_registry(year_month),
  source_spreadsheet_id   text,
  seq_no                  integer,
  order_date              date,
  po_number               text,             -- nullable (ideal 1 Order = 1 PO)
  po_numbers              text[] NOT NULL DEFAULT '{}'::text[],
  has_po                  boolean NOT NULL DEFAULT false,
  po_company              text,
  po_address              text,
  cert_company            text,
  cert_address            text,
  pic                     text,
  phone                   text,
  email                   text,
  work_status             text,
  status_as               text,
  lag_days                text,
  cancel_reason           text,
  review_status           text NOT NULL DEFAULT 'APPROVED'
                          CHECK (review_status IN ('PENDING', 'APPROVED', 'REJECTED')),
  sla_target_date         date,
  row_count               integer NOT NULL DEFAULT 0,
  items_qty_sum           numeric(14,2) NOT NULL DEFAULT 0,
  items_amount_sum        numeric(18,2) NOT NULL DEFAULT 0,
  ppn_sum                 numeric(18,2) NOT NULL DEFAULT 0,
  pph_sum                 numeric(18,2) NOT NULL DEFAULT 0,
  sub_total               numeric(18,2) NOT NULL DEFAULT 0,
  effective_value         numeric(18,2) NOT NULL DEFAULT 0,
  total_paid              numeric(18,2) NOT NULL DEFAULT 0,
  balance_due             numeric(18,2) NOT NULL DEFAULT 0,
  labs                    text[] NOT NULL DEFAULT '{}'::text[],
  kan_statuses            text[] NOT NULL DEFAULT '{}'::text[],
  locations               text[] NOT NULL DEFAULT '{}'::text[],
  work_statuses           text[] NOT NULL DEFAULT '{}'::text[],
  invoice_no              text,
  receipt_no              text,
  payment_status          text,
  tb_status               text,
  raw_snapshot            jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at               timestamptz NOT NULL DEFAULT now(),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_calibration_orders_source_month ON public.calibration_orders (source_month);
CREATE INDEX IF NOT EXISTS idx_calibration_orders_po_number ON public.calibration_orders (po_number);
CREATE INDEX IF NOT EXISTS idx_calibration_orders_order_date ON public.calibration_orders (order_date DESC);
CREATE INDEX IF NOT EXISTS idx_calibration_orders_work_status ON public.calibration_orders (work_status);
CREATE INDEX IF NOT EXISTS idx_calibration_orders_payment_status ON public.calibration_orders (payment_status);

DROP TRIGGER IF EXISTS trg_calibration_orders_updated_at ON public.calibration_orders;
CREATE TRIGGER trg_calibration_orders_updated_at
  BEFORE UPDATE ON public.calibration_orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TABLE 3: customer_instruments (Permanent Kartu Alat — cross-year history)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.customer_instruments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_company       text NOT NULL,
  instrument_name     text NOT NULL,
  brand               text,
  model_type          text,
  serial_number       text,
  capacity_range      text,
  resolution          text,
  lingkup_code        text CHECK (lingkup_code IS NULL OR lingkup_code IN ('DM','GY','KL','MS','SH','PR','VL','WF')),
  last_calibrated_at  date,
  next_due_at         date,
  metadata            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_instruments_owner_sn ON public.customer_instruments (owner_company, serial_number);

DROP TRIGGER IF EXISTS trg_customer_instruments_updated_at ON public.customer_instruments;
CREATE TRIGGER trg_customer_instruments_updated_at
  BEFORE UPDATE ON public.customer_instruments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TABLE 4: calibration_order_items (1 row = 1 asset/line item + 10-stage FSM)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.calibration_order_items (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  no_order                 text NOT NULL REFERENCES public.calibration_orders(no_order) ON DELETE CASCADE,
  instrument_id            uuid REFERENCES public.customer_instruments(id) ON DELETE SET NULL,
  source_month             text NOT NULL REFERENCES public.monthly_drive_registry(year_month),
  sheet_row_number         integer NOT NULL,
  helper_line_code         text,
  helper_order_code        text,
  line_no                  integer,
  po_number                text,
  instrument_name          text NOT NULL,
  qty                      numeric(12,2),
  unit                     text,
  unit_price               numeric(18,2),
  amount                   numeric(18,2),
  ppn                      numeric(18,2),
  pph                      numeric(18,2),
  transport_fee            numeric(18,2),
  sub_total                numeric(18,2),
  total_paid               numeric(18,2),
  balance_due              numeric(18,2),
  lab                      text,
  sub_lab                  text,
  lingkup_code             text CHECK (lingkup_code IS NULL OR lingkup_code IN ('DM','GY','KL','MS','SH','PR','VL','WF')),
  kan_status               text,
  location                 text,
  ik_code                  text,
  cert_no                  text,
  worksheet_spreadsheet_id text,
  qr_code_id               text UNIQUE,
  lab_in_date              date,
  target_date              date,
  equipment_done_date      date,
  cert_done_date           date,
  work_status              text,
  ledger_stage             text NOT NULL DEFAULT 'ORDER_CREATED'
                           CHECK (ledger_stage IN (
                             'ORDER_CREATED', 'RECEIVED', 'ASSIGNED', 'IN_PROGRESS',
                             'PRE_AUDIT_PASSED', 'SUBMITTED_FOR_QA', 'CERT_APPROVED',
                             'SHIPPED', 'DELIVERED', 'REVISION_REQUIRED', 'CANCELLED'
                           )),
  cancel_reason            text,
  raw_row                  jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at                timestamptz NOT NULL DEFAULT now(),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_calibration_order_items_order_row UNIQUE (no_order, sheet_row_number)
);

CREATE INDEX IF NOT EXISTS idx_order_items_no_order ON public.calibration_order_items (no_order);
CREATE INDEX IF NOT EXISTS idx_order_items_source_month ON public.calibration_order_items (source_month);
CREATE INDEX IF NOT EXISTS idx_order_items_lingkup ON public.calibration_order_items (lingkup_code);
CREATE INDEX IF NOT EXISTS idx_order_items_ledger_stage ON public.calibration_order_items (ledger_stage);
CREATE INDEX IF NOT EXISTS idx_order_items_cert_no ON public.calibration_order_items (cert_no);

DROP TRIGGER IF EXISTS trg_calibration_order_items_updated_at ON public.calibration_order_items;
CREATE TRIGGER trg_calibration_order_items_updated_at
  BEFORE UPDATE ON public.calibration_order_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TABLE 5: receiving_inspections (CP2 ISO 17025 §7.4 Acceptance Test)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.receiving_inspections (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  no_order          text NOT NULL REFERENCES public.calibration_orders(no_order) ON DELETE CASCADE,
  order_item_id     uuid REFERENCES public.calibration_order_items(id) ON DELETE CASCADE,
  physical_ok       boolean,
  function_ok       boolean,
  sdm_ok            boolean,
  std_ok            boolean,
  accessories_notes text,
  seal_condition    text,
  photo_urls        text[] NOT NULL DEFAULT '{}'::text[],
  inspected_by      text,
  inspected_at      timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_receiving_inspections_order ON public.receiving_inspections (no_order);

-- ============================================================================
-- TABLE 6: calibration_results_summary (CP4-5 Structured Metrology Copy)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.calibration_results_summary (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id       uuid NOT NULL REFERENCES public.calibration_order_items(id) ON DELETE CASCADE,
  spreadsheet_id      text NOT NULL,
  ik_code             text NOT NULL,
  standard_codes      text[] NOT NULL DEFAULT '{}'::text[],
  temp_c              numeric(6,2),
  rh_pct              numeric(6,2),
  max_error           numeric(18,6),
  u95_max             numeric(18,6),
  pre_audit_passed    boolean NOT NULL DEFAULT false,
  pre_audit_findings  jsonb NOT NULL DEFAULT '[]'::jsonb,
  technician_id       text,
  approved_by         text,
  approved_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_segregation_of_duties CHECK (
    approved_by IS NULL OR technician_id IS NULL OR approved_by <> technician_id
  )
);

CREATE INDEX IF NOT EXISTS idx_cal_results_item ON public.calibration_results_summary (order_item_id);

DROP TRIGGER IF EXISTS trg_calibration_results_summary_updated_at ON public.calibration_results_summary;
CREATE TRIGGER trg_calibration_results_summary_updated_at
  BEFORE UPDATE ON public.calibration_results_summary
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TABLE 7: personnel_authorizations (ISO 17025 §6.2 Competency Matrix)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.personnel_authorizations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name     text NOT NULL,
  email         text,
  role          text NOT NULL CHECK (role IN (
                  'ADMIN', 'RECEIVING', 'TECHNICIAN', 'SUPERVISOR',
                  'QUALITY_MANAGER', 'SHIPPING', 'FINANCE'
                )),
  ik_code       text,
  lingkup_code  text CHECK (lingkup_code IS NULL OR lingkup_code IN ('DM','GY','KL','MS','SH','PR','VL','WF')),
  auth_level    text NOT NULL DEFAULT 'AUTHORIZED',
  valid_until   date,
  sk_file_id    text,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_personnel_authorizations_updated_at ON public.personnel_authorizations;
CREATE TRIGGER trg_personnel_authorizations_updated_at
  BEFORE UPDATE ON public.personnel_authorizations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TABLE 8: item_evidences (Google Drive PDF & Worksheet File Index + SHA-256)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.item_evidences (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  no_order         text NOT NULL REFERENCES public.calibration_orders(no_order) ON DELETE CASCADE,
  order_item_id    uuid REFERENCES public.calibration_order_items(id) ON DELETE SET NULL,
  folder_category  text NOT NULL CHECK (folder_category IN (
                     '00_PO_Masuk', '01_Job_Order', '02_Invoice', '03_Kwitansi',
                     '04_Faktur_Pajak', '05_Tanda_Terima_&_Kartu_Alat',
                     '06_Sertifikat_Final', '07_Worksheet'
                   )),
  file_name        text NOT NULL,
  drive_file_id    text UNIQUE,
  drive_url        text,
  mime_type        text,
  sha256_hash      text,
  created_by       text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_item_evidences_order ON public.item_evidences (no_order);
CREATE INDEX IF NOT EXISTS idx_item_evidences_category ON public.item_evidences (folder_category);

-- ============================================================================
-- TABLE 9: shipments (Pickup, Courier, Tracking & BAST)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shipments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  no_order          text NOT NULL REFERENCES public.calibration_orders(no_order) ON DELETE CASCADE,
  shipment_seq      integer NOT NULL DEFAULT 1,
  pickup_equip_date date,
  pickup_cert_date  date,
  pickup_name       text,
  ship_equip_date   date,
  ship_cert_date    date,
  courier           text,
  tracking_no       text,
  shipping_address  text,
  bast_file_id      text,
  status            text NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'READY', 'PARTIAL', 'SHIPPED', 'DELIVERED')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_shipments_order_seq UNIQUE (no_order, shipment_seq)
);

CREATE INDEX IF NOT EXISTS idx_shipments_order ON public.shipments (no_order);

DROP TRIGGER IF EXISTS trg_shipments_updated_at ON public.shipments;
CREATE TRIGGER trg_shipments_updated_at
  BEFORE UPDATE ON public.shipments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TABLE 10: finance_invoices (1:1 default, 1:N ready for progress billing)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.finance_invoices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  no_order           text NOT NULL REFERENCES public.calibration_orders(no_order) ON DELETE CASCADE,
  invoice_seq        integer NOT NULL DEFAULT 1,
  invoice_no         text,
  receipt_no         text,
  billing_date       date,
  due_date           date,
  payment_status     text,
  tb_status          text,
  paid_date          date,
  payment_method     text,
  sub_total          numeric(18,2) NOT NULL DEFAULT 0,
  total_paid         numeric(18,2) NOT NULL DEFAULT 0,
  balance_due        numeric(18,2) NOT NULL DEFAULT 0,
  npwp_name          text,
  npwp_address       text,
  npwp_no            text,
  tax_invoice_serial text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_finance_invoices_order_seq UNIQUE (no_order, invoice_seq)
);

CREATE INDEX IF NOT EXISTS idx_finance_invoices_order ON public.finance_invoices (no_order);
CREATE INDEX IF NOT EXISTS idx_finance_invoices_invoice_no ON public.finance_invoices (invoice_no);
CREATE INDEX IF NOT EXISTS idx_finance_invoices_payment_status ON public.finance_invoices (payment_status);

DROP TRIGGER IF EXISTS trg_finance_invoices_updated_at ON public.finance_invoices;
CREATE TRIGGER trg_finance_invoices_updated_at
  BEFORE UPDATE ON public.finance_invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TABLE 11: audit_ledger_events (APPEND-ONLY / IMMUTABLE ALCOA+ HASH CHAIN)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.audit_ledger_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_time  timestamptz NOT NULL DEFAULT now(),
  event_type  text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text NOT NULL,
  no_order    text,
  actor_id    text NOT NULL DEFAULT 'system',
  actor_role  text NOT NULL DEFAULT 'SYSTEM',
  source      text NOT NULL DEFAULT 'n8n_reconciler',
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash   text,
  event_hash  text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_ledger_no_order ON public.audit_ledger_events (no_order);
CREATE INDEX IF NOT EXISTS idx_audit_ledger_event_type ON public.audit_ledger_events (event_type);
CREATE INDEX IF NOT EXISTS idx_audit_ledger_event_time ON public.audit_ledger_events (event_time DESC);

CREATE OR REPLACE FUNCTION public.compute_audit_ledger_hash()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_prev text;
BEGIN
  SELECT event_hash INTO v_prev
  FROM public.audit_ledger_events
  ORDER BY id DESC
  LIMIT 1;

  NEW.prev_hash := coalesce(v_prev, 'GENESIS');
  NEW.event_hash := encode(
    extensions.digest(
      coalesce(NEW.prev_hash, '') || '|' ||
      coalesce(NEW.event_time::text, '') || '|' ||
      coalesce(NEW.event_type, '') || '|' ||
      coalesce(NEW.entity_type, '') || '|' ||
      coalesce(NEW.entity_id, '') || '|' ||
      coalesce(NEW.actor_id, '') || '|' ||
      coalesce(NEW.payload::text, '{}'),
      'sha256'
    ),
    'hex'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_ledger_compute_hash ON public.audit_ledger_events;
CREATE TRIGGER trg_audit_ledger_compute_hash
  BEFORE INSERT ON public.audit_ledger_events
  FOR EACH ROW EXECUTE FUNCTION public.compute_audit_ledger_hash();

CREATE OR REPLACE FUNCTION public.prevent_audit_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'ALCOA+ violation: audit_ledger_events is strictly append-only (UPDATE and DELETE are prohibited)';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_ledger_immutable ON public.audit_ledger_events;
CREATE TRIGGER trg_audit_ledger_immutable
  BEFORE UPDATE OR DELETE ON public.audit_ledger_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_ledger_mutation();

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) — Read-only for anon/authenticated, scoped write RPC
-- ============================================================================
ALTER TABLE public.monthly_drive_registry       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calibration_orders           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_instruments         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calibration_order_items      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receiving_inspections        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calibration_results_summary  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personnel_authorizations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_evidences               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipments                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_invoices             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_ledger_events          ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'monthly_drive_registry',
    'calibration_orders',
    'customer_instruments',
    'calibration_order_items',
    'receiving_inspections',
    'calibration_results_summary',
    'personnel_authorizations',
    'item_evidences',
    'shipments',
    'finance_invoices',
    'audit_ledger_events'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS "allow_read_%s" ON public.%I', t, t);
    EXECUTE format(
      'CREATE POLICY "allow_read_%s" ON public.%I FOR SELECT TO anon, authenticated USING (true)',
      t, t
    );
  END LOOP;
END;
$$;

-- ============================================================================
-- SUPABASE REALTIME PUBLICATION
-- ============================================================================
DO $$
DECLARE
  t text;
  rt_tables text[] := ARRAY[
    'monthly_drive_registry',
    'calibration_orders',
    'calibration_order_items',
    'finance_invoices',
    'shipments',
    'audit_ledger_events'
  ];
BEGIN
  FOREACH t IN ARRAY rt_tables LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END;
$$;

-- ============================================================================
-- ATOMIC RECONCILER RPC (Scoped least-privilege token verification)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.verify_integration_token(p_token text DEFAULT NULL, p_scope text DEFAULT 'reconciler')
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_raw_token text;
  v_headers   jsonb;
  v_hash      text;
  v_name      text;
BEGIN
  v_raw_token := nullif(btrim(coalesce(p_token, '')), '');

  IF v_raw_token IS NULL THEN
    BEGIN
      v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
      v_raw_token := nullif(btrim(coalesce(v_headers->>'x-kalibrasi-token', '')), '');
    EXCEPTION WHEN OTHERS THEN
      v_raw_token := NULL;
    END;
  END IF;

  IF v_raw_token IS NULL THEN
    RAISE EXCEPTION 'Missing integration token (provide p_token or X-Kalibrasi-Token header)' USING ERRCODE = '42501';
  END IF;

  v_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');

  SELECT token_name INTO v_name
  FROM private.integration_tokens
  WHERE token_hash = v_hash
    AND is_active = true
    AND (scope = p_scope OR scope = 'admin')
  LIMIT 1;

  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Invalid or inactive integration token' USING ERRCODE = '42501';
  END IF;

  UPDATE private.integration_tokens
  SET last_used_at = now()
  WHERE token_name = v_name;

  RETURN v_name;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_upsert_monthly_registry(
  p_record jsonb,
  p_token  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor      text;
  v_year_month text;
  v_audit_id   bigint;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');
  v_year_month := nullif(btrim(p_record->>'year_month'), '');

  IF v_year_month IS NULL THEN
    RAISE EXCEPTION 'year_month is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.monthly_drive_registry (
    year_month, year, month, label, is_active, is_historical,
    root_folder_id, year_folder_id, month_folder_name, month_folder_id, month_folder_url,
    monitoring_sheet_name, monitoring_sheet_id, monitoring_sheet_url, monitoring_sheet_gid,
    subfolders, worksheet_scopes
  )
  VALUES (
    v_year_month,
    coalesce((p_record->>'year')::int, 2026),
    coalesce((p_record->>'month')::int, 1),
    coalesce(nullif(p_record->>'label', ''), p_record->>'month_folder_name', v_year_month),
    coalesce((p_record->>'is_active')::boolean, true),
    coalesce((p_record->>'is_historical')::boolean, false),
    nullif(p_record->>'root_folder_id', ''),
    nullif(p_record->>'year_folder_id', ''),
    nullif(p_record->>'month_folder_name', ''),
    nullif(p_record->>'month_folder_id', ''),
    nullif(p_record->>'month_folder_url', ''),
    nullif(p_record->>'monitoring_sheet_name', ''),
    nullif(p_record->>'monitoring_sheet_id', ''),
    nullif(p_record->>'monitoring_sheet_url', ''),
    coalesce(nullif(p_record->>'monitoring_sheet_gid', ''), 'DATA ORDER'),
    coalesce(p_record->'subfolders', '{}'::jsonb),
    coalesce(p_record->'worksheet_scopes', '{}'::jsonb)
  )
  ON CONFLICT (year_month) DO UPDATE SET
    label                 = EXCLUDED.label,
    is_active             = EXCLUDED.is_active,
    root_folder_id        = coalesce(EXCLUDED.root_folder_id, public.monthly_drive_registry.root_folder_id),
    year_folder_id        = coalesce(EXCLUDED.year_folder_id, public.monthly_drive_registry.year_folder_id),
    month_folder_name     = coalesce(EXCLUDED.month_folder_name, public.monthly_drive_registry.month_folder_name),
    month_folder_id       = coalesce(EXCLUDED.month_folder_id, public.monthly_drive_registry.month_folder_id),
    month_folder_url      = coalesce(EXCLUDED.month_folder_url, public.monthly_drive_registry.month_folder_url),
    monitoring_sheet_name = coalesce(EXCLUDED.monitoring_sheet_name, public.monthly_drive_registry.monitoring_sheet_name),
    monitoring_sheet_id   = coalesce(EXCLUDED.monitoring_sheet_id, public.monthly_drive_registry.monitoring_sheet_id),
    monitoring_sheet_url  = coalesce(EXCLUDED.monitoring_sheet_url, public.monthly_drive_registry.monitoring_sheet_url),
    subfolders            = CASE WHEN EXCLUDED.subfolders <> '{}'::jsonb THEN EXCLUDED.subfolders ELSE public.monthly_drive_registry.subfolders END,
    worksheet_scopes      = CASE WHEN EXCLUDED.worksheet_scopes <> '{}'::jsonb THEN EXCLUDED.worksheet_scopes ELSE public.monthly_drive_registry.worksheet_scopes END;

  INSERT INTO public.audit_ledger_events (
    event_type, entity_type, entity_id, actor_id, actor_role, source, payload
  )
  VALUES (
    'MONTHLY_REGISTRY_UPSERTED',
    'monthly_drive_registry',
    v_year_month,
    v_actor,
    'SYSTEM',
    'n8n_provisioner',
    jsonb_build_object(
      'year_month', v_year_month,
      'monitoring_sheet_id', p_record->>'monitoring_sheet_id',
      'month_folder_id', p_record->>'month_folder_id'
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'year_month', v_year_month,
    'audit_event_id', v_audit_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_reconcile_monthly_sheet(
  p_payload jsonb,
  p_token   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor             text;
  v_source_month      text;
  v_spreadsheet_id    text;
  v_modified_time     timestamptz;
  v_ord               jsonb;
  v_row               jsonb;
  v_no_order          text;
  v_stage             text;
  v_ship_status       text;
  v_orders_upserted   integer := 0;
  v_items_upserted    integer := 0;
  v_invoices_upserted integer := 0;
  v_shipments_upserted integer := 0;
  v_audit_id          bigint;
  v_has_finance       boolean;
  v_has_shipping      boolean;
  v_summary           jsonb;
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
    IF v_no_order IS NULL THEN
      CONTINUE;
    END IF;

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
      v_no_order,
      v_source_month,
      v_spreadsheet_id,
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

    -- Upsert item lines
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
          CASE
            WHEN public.try_parse_date(v_row->>'labInDate') IS NOT NULL THEN 'IN_PROGRESS'
            ELSE 'ORDER_CREATED'
          END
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
        v_no_order,
        v_source_month,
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
        cert_no             = EXCLUDED.cert_no,
        lab_in_date         = EXCLUDED.lab_in_date,
        target_date         = EXCLUDED.target_date,
        equipment_done_date = EXCLUDED.equipment_done_date,
        cert_done_date      = EXCLUDED.cert_done_date,
        work_status         = EXCLUDED.work_status,
        ledger_stage        = CASE
          WHEN public.calibration_order_items.ledger_stage IN ('PRE_AUDIT_PASSED','SUBMITTED_FOR_QA') AND EXCLUDED.ledger_stage = 'IN_PROGRESS'
            THEN public.calibration_order_items.ledger_stage
          ELSE EXCLUDED.ledger_stage
        END,
        cancel_reason       = EXCLUDED.cancel_reason,
        raw_row             = EXCLUDED.raw_row,
        synced_at           = now();

      v_items_upserted := v_items_upserted + 1;
    END LOOP;

    -- Upsert finance_invoices (invoice_seq = 1 mirror from DATA ORDER)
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
        v_no_order,
        1,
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

    -- Upsert shipments (shipment_seq = 1 mirror from DATA ORDER)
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
        v_no_order,
        1,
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
$$;

GRANT EXECUTE ON FUNCTION public.rpc_upsert_monthly_registry(jsonb, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_reconcile_monthly_sheet(jsonb, text) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.verify_integration_token(text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.compute_audit_ledger_hash() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.prevent_audit_ledger_mutation() FROM PUBLIC, anon, authenticated;
