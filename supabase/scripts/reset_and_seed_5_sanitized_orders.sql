-- ============================================================================
-- n8n-kalibrasi | One-Click Prototype Reset + Seed 5 Sanitized Orders
-- Jalankan di Supabase SQL Editor:
--   https://supabase.com/dashboard/project/dxbgvrvwjdrrhqmjwqqk/sql/new
--
-- Apa yang dilakukan skrip ini:
--   1. Menonaktifkan arsip 2021-ALL agar KalReconciler001 tidak menarik balik data 2021.
--   2. Membersihkan tabel transaksi + reset audit_ledger_events mulai lagi dari #1
--      (master data user_profiles, personnel_authorizations, calibration_methods,
--       dan monthly_drive_registry TETAP AMAN).
--   3. Membuat 5 order fiktif sanitized (DAS26,0001 s.d. DAS26,0005) melalui
--      rpc_create_order_intake resmi:
--        - Tgl Order & Masuk Lab : 21 Des 2026 (2026-12-21)
--        - Target Selesai        : 5 Jan 2027  (2027-01-05)
--        - Status Lifecycle      : PLANNING (paling awal)
--        - Tahap Ledger          : ORDER_CREATED (belum di-despatch / belum diklasifikasi IK)
--        - Status FM-ADM-02      : Belum Cetak (fm_adm02_printed_at = NULL)
-- ============================================================================

UPDATE public.monthly_drive_registry
SET is_active = false
WHERE year_month = '2021-ALL';

TRUNCATE TABLE
  public.calibration_results_summary,
  public.receiving_inspections,
  public.item_evidences,
  public.finance_invoices,
  public.shipments,
  public.calibration_order_items,
  public.calibration_orders,
  public.customer_instruments
RESTART IDENTITY CASCADE;

ALTER TABLE public.audit_ledger_events DISABLE TRIGGER trg_audit_ledger_immutable;
TRUNCATE TABLE public.audit_ledger_events RESTART IDENTITY;
ALTER TABLE public.audit_ledger_events ENABLE TRIGGER trg_audit_ledger_immutable;

DO $$
BEGIN
  -- Act as SUPER_ADMIN (work.bobbyhartanto@gmail.com) so Audit Ledger records real actor
  PERFORM set_config('request.jwt.claim.sub', 'bf76e237-2eb3-46d8-a695-1e93511d702f', true);
  PERFORM set_config('request.jwt.claims', '{"sub":"bf76e237-2eb3-46d8-a695-1e93511d702f","role":"authenticated"}', true);

  -- 1. DAS26,0001 — Massa (3 alat)
  PERFORM public.rpc_create_order_intake('{
    "source_month": "2026-01",
    "order_date": "2026-12-21",
    "po_number": "26/PO-SPN/0101",
    "po_company": "PT. Sinar Presisi Nusantara",
    "po_address": "Kawasan Industri Cikarang Blok A-12, Bekasi",
    "pic": "Bapak Hendra Wijaya",
    "phone": "081210001101",
    "email": "qc@sinarpresisi.sim",
    "ppn_rate": 0.11,
    "items": [
      {"instrument_name": "Timbangan Digital Sartorius 100g (S/N SPN-M01)", "qty": 1, "unit": "Unit", "unit_price": 750000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"},
      {"instrument_name": "Timbangan Analitik Mettler Toledo 220g (S/N SPN-M02)", "qty": 1, "unit": "Unit", "unit_price": 950000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"},
      {"instrument_name": "Anak Timbangan Kelas F1 1g - 100g Set (S/N SPN-M03)", "qty": 1, "unit": "Set", "unit_price": 1250000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"}
    ]
  }'::jsonb);

  -- 2. DAS26,0002 — Suhu (2 alat)
  PERFORM public.rpc_create_order_intake('{
    "source_month": "2026-01",
    "order_date": "2026-12-21",
    "po_number": "26/PO-MIS/0204",
    "po_company": "PT. Medika Instrumen Sejahtera",
    "po_address": "Jl. Raya Serpong KM 8, Tangerang Selatan",
    "pic": "Ibu Ratna Dewi",
    "phone": "081210002204",
    "email": "qa@medikainstrumen.sim",
    "ppn_rate": 0.11,
    "items": [
      {"instrument_name": "Digital Thermometer Fluke 52 II (S/N MIS-S01)", "qty": 1, "unit": "Unit", "unit_price": 650000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"},
      {"instrument_name": "Oven Laboratorium Memmert UN55 250C (S/N MIS-S02)", "qty": 1, "unit": "Unit", "unit_price": 1400000, "kan_status": "KAN", "location": "ONSITE", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"}
    ]
  }'::jsonb);

  -- 3. DAS26,0003 — Dimensi (2 alat)
  PERFORM public.rpc_create_order_intake('{
    "source_month": "2026-01",
    "order_date": "2026-12-21",
    "po_number": "26/PO-KLM/0088",
    "po_company": "PT. Karya Logam Mandiri",
    "po_address": "Kawasan Industri KIIC Lot C-5, Karawang",
    "pic": "Bapak Agus Santoso",
    "phone": "081210003088",
    "email": "metrologi@karyalogam.sim",
    "ppn_rate": 0.11,
    "items": [
      {"instrument_name": "Digital Caliper Mitutoyo 0 - 150 mm (S/N KLM-D01)", "qty": 1, "unit": "Unit", "unit_price": 450000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"},
      {"instrument_name": "Outside Micrometer Mitutoyo 0 - 25 mm (S/N KLM-D02)", "qty": 1, "unit": "Unit", "unit_price": 500000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"}
    ]
  }'::jsonb);

  -- 4. DAS26,0004 — Tekanan & Kelistrikan (2 alat)
  PERFORM public.rpc_create_order_intake('{
    "source_month": "2026-01",
    "order_date": "2026-12-21",
    "po_number": "26/PO-EDT/0319",
    "po_company": "PT. Energi Dinamika Teknik",
    "po_address": "Kawasan Industri MM2100 Blok J-9, Cibitung",
    "pic": "Bapak Fajar Pratama",
    "phone": "081210004319",
    "email": "maintenance@energidinamika.sim",
    "ppn_rate": 0.11,
    "items": [
      {"instrument_name": "Pressure Gauge WIKA 0 - 10 Bar (S/N EDT-P01)", "qty": 1, "unit": "Unit", "unit_price": 550000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"},
      {"instrument_name": "Digital Multimeter Fluke 87V (S/N EDT-K01)", "qty": 1, "unit": "Unit", "unit_price": 850000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"}
    ]
  }'::jsonb);

  -- 5. DAS26,0005 — Massa & Volumetrik (2 alat)
  PERFORM public.rpc_create_order_intake('{
    "source_month": "2026-01",
    "order_date": "2026-12-21",
    "po_number": "26/PO-PBI/0512",
    "po_company": "PT. Pangan Berkualitas Indonesia",
    "po_address": "Jl. Raya Bogor KM 31, Depok",
    "pic": "Ibu Nadya Kartika",
    "phone": "081210005512",
    "email": "lab@panganberkualitas.sim",
    "ppn_rate": 0.11,
    "items": [
      {"instrument_name": "Timbangan Bench Scale AND 30 kg (S/N PBI-M01)", "qty": 1, "unit": "Unit", "unit_price": 800000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"},
      {"instrument_name": "Pipet Volumetrik Kelas A 10 mL (S/N PBI-V01)", "qty": 1, "unit": "Pcs", "unit_price": 400000, "kan_status": "KAN", "location": "INLAB", "lab_in_date": "2026-12-21", "target_date": "2027-01-05"}
    ]
  }'::jsonb);
END $$;

-- Verifikasi hasil bersih
SELECT
  no_order,
  po_number,
  po_company,
  row_count,
  order_date,
  lifecycle_status,
  fm_adm02_printed_at,
  sheet_synced
FROM public.calibration_orders
ORDER BY no_order ASC;
