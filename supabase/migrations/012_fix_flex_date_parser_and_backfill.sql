-- ============================================================================
-- n8n-kalibrasi | Migration 012: Flexible Date Parser (EN + ID Months, DD-Mon-YY)
-- & Backfill Historical 2021 Dates from calibration_order_items.raw_row
-- ============================================================================

CREATE OR REPLACE FUNCTION public.try_parse_date(p_val text)
RETURNS date
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_clean text;
  v_m     text[];
  v_day   integer;
  v_mon   integer;
  v_yr    integer;
  v_mon_s text;
BEGIN
  IF p_val IS NULL THEN RETURN NULL; END IF;
  v_clean := btrim(p_val);
  IF v_clean = '' OR v_clean = '-' THEN RETURN NULL; END IF;

  -- 1. ISO YYYY-MM-DD or YYYY-MM-DDTHH:MM...
  IF v_clean ~ '^\d{4}-\d{2}-\d{2}($|T|\s)' THEN
    RETURN left(v_clean, 10)::date;
  END IF;

  -- 2. DD-Mon-YY / DD-Mon-YYYY / DD Mon YYYY (English & Indonesian month names)
  v_m := regexp_match(v_clean, '^(\d{1,2})[\s\-/]+([A-Za-z]+)[\s\-/]+(\d{2,4})$');
  IF v_m IS NOT NULL THEN
    v_day   := v_m[1]::integer;
    v_mon_s := lower(v_m[2]);
    v_yr    := v_m[3]::integer;
    IF v_yr < 100 THEN
      v_yr := CASE WHEN v_yr >= 70 THEN 1900 + v_yr ELSE 2000 + v_yr END;
    END IF;

    v_mon := CASE
      WHEN v_mon_s IN ('jan', 'januari', 'january') THEN 1
      WHEN v_mon_s IN ('feb', 'peb', 'februari', 'february') THEN 2
      WHEN v_mon_s IN ('mar', 'maret', 'march') THEN 3
      WHEN v_mon_s IN ('apr', 'april') THEN 4
      WHEN v_mon_s IN ('may', 'mei') THEN 5
      WHEN v_mon_s IN ('jun', 'juni', 'june') THEN 6
      WHEN v_mon_s IN ('jul', 'juli', 'july') THEN 7
      WHEN v_mon_s IN ('aug', 'agt', 'agu', 'agustus', 'august') THEN 8
      WHEN v_mon_s IN ('sep', 'sept', 'september') THEN 9
      WHEN v_mon_s IN ('oct', 'okt', 'oktober', 'october') THEN 10
      WHEN v_mon_s IN ('nov', 'nop', 'november') THEN 11
      WHEN v_mon_s IN ('dec', 'des', 'desember', 'december') THEN 12
      ELSE NULL
    END;

    IF v_mon IS NOT NULL THEN
      RETURN make_date(v_yr, v_mon, v_day);
    END IF;
  END IF;

  -- 3. Indonesian numeric day-first DD/MM/YYYY or DD-MM-YYYY
  v_m := regexp_match(v_clean, '^(\d{1,2})[/\-](\d{1,2})[/\-](\d{2,4})$');
  IF v_m IS NOT NULL THEN
    v_day := v_m[1]::integer;
    v_mon := v_m[2]::integer;
    v_yr  := v_m[3]::integer;
    IF v_yr < 100 THEN
      v_yr := CASE WHEN v_yr >= 70 THEN 1900 + v_yr ELSE 2000 + v_yr END;
    END IF;
    IF v_mon BETWEEN 1 AND 12 AND v_day BETWEEN 1 AND 31 THEN
      RETURN make_date(v_yr, v_mon, v_day);
    END IF;
  END IF;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- Backfill item dates from raw_row where parsed columns are still NULL
UPDATE public.calibration_order_items
SET
  lab_in_date         = coalesce(lab_in_date, public.try_parse_date(raw_row->>'labInDate')),
  target_date         = coalesce(target_date, public.try_parse_date(raw_row->>'targetDate')),
  equipment_done_date = coalesce(equipment_done_date, public.try_parse_date(raw_row->>'equipmentDoneDate')),
  cert_done_date      = coalesce(cert_done_date, public.try_parse_date(raw_row->>'certDoneDate'))
WHERE raw_row IS NOT NULL
  AND (
    lab_in_date IS NULL
    OR target_date IS NULL
    OR equipment_done_date IS NULL
    OR cert_done_date IS NULL
  );

-- Backfill calibration_orders.order_date from raw_row->>'orderDate'
WITH order_dates AS (
  SELECT
    no_order,
    min(public.try_parse_date(raw_row->>'orderDate')) AS parsed_order_date
  FROM public.calibration_order_items
  WHERE raw_row IS NOT NULL
  GROUP BY no_order
)
UPDATE public.calibration_orders o
SET order_date = od.parsed_order_date
FROM order_dates od
WHERE o.no_order = od.no_order
  AND o.order_date IS NULL
  AND od.parsed_order_date IS NOT NULL;

-- Backfill finance_invoices dates from raw_row
WITH inv_dates AS (
  SELECT
    no_order,
    min(public.try_parse_date(raw_row->>'billingDate')) AS parsed_billing_date,
    min(public.try_parse_date(raw_row->>'dueDate'))     AS parsed_due_date,
    min(public.try_parse_date(raw_row->>'paidDate'))    AS parsed_paid_date
  FROM public.calibration_order_items
  WHERE raw_row IS NOT NULL
  GROUP BY no_order
)
UPDATE public.finance_invoices f
SET
  billing_date = coalesce(f.billing_date, idt.parsed_billing_date),
  due_date     = coalesce(f.due_date, idt.parsed_due_date),
  paid_date    = coalesce(f.paid_date, idt.parsed_paid_date)
FROM inv_dates idt
WHERE f.no_order = idt.no_order
  AND (f.billing_date IS NULL OR f.due_date IS NULL OR f.paid_date IS NULL);

-- Backfill shipments dates from raw_row
WITH ship_dates AS (
  SELECT
    no_order,
    min(public.try_parse_date(raw_row->>'pickupEquipDate')) AS parsed_pickup_equip,
    min(public.try_parse_date(raw_row->>'pickupCertDate'))  AS parsed_pickup_cert,
    min(public.try_parse_date(raw_row->>'shipEquipDate'))   AS parsed_ship_equip,
    min(public.try_parse_date(raw_row->>'shipCertDate'))    AS parsed_ship_cert
  FROM public.calibration_order_items
  WHERE raw_row IS NOT NULL
  GROUP BY no_order
)
UPDATE public.shipments s
SET
  pickup_equip_date = coalesce(s.pickup_equip_date, sd.parsed_pickup_equip),
  pickup_cert_date  = coalesce(s.pickup_cert_date, sd.parsed_pickup_cert),
  ship_equip_date   = coalesce(s.ship_equip_date, sd.parsed_ship_equip),
  ship_cert_date    = coalesce(s.ship_cert_date, sd.parsed_ship_cert)
FROM ship_dates sd
WHERE s.no_order = sd.no_order
  AND (
    s.pickup_equip_date IS NULL
    OR s.pickup_cert_date IS NULL
    OR s.ship_equip_date IS NULL
    OR s.ship_cert_date IS NULL
  );
