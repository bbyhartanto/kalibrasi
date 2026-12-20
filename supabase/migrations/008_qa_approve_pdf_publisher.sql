-- ============================================================================
-- n8n-kalibrasi | Migration 008: Generic CP6 QA Approve & Final PDF Publisher
-- Config-driven across ALL 8 scopes (DM, GY, KL, MS, SH, PR, VL, WF) & 14+ IKs
-- Enforces:
--   - ISO/IEC 17025 §4.1 & §4.2 (Revoke tech access BEFORE Late-Binding Owner Inject)
--   - ISO/IEC 17025 §7.8 (Segregation of Duties + Official Certificate Numbering)
--   - ALCOA+ (SHA-256 PDF hash in item_evidences + immutable audit_ledger_events)
-- ============================================================================

-- 1. Config-driven sheet layout & PDF export config per IK method
ALTER TABLE public.calibration_methods
  ADD COLUMN IF NOT EXISTS sheet_config jsonb NOT NULL DEFAULT '{
    "header_tab": "worksheet data",
    "cert_no_cell": "AE4",
    "issue_date_cell": "I15",
    "owner_name_cell": "I16",
    "owner_address_cell": "I17",
    "pdf_tabs": ["Hal 1", "Hal 2"],
    "pdf_orientation": "portrait"
  }'::jsonb;

-- 2. Upgrade rpc_qa_review_job: auto-assign cert_no & cert_done_date on APPROVE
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
BEGIN
  SELECT id, email, full_name, role, personnel_auth_id, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL OR v_profile.role NOT IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR') THEN
    RAISE EXCEPTION 'Forbidden: hanya Manager Mutu / Penyelia / Super Admin yang berwenang melakukan QA Review' USING ERRCODE = '42501';
  END IF;

  IF upper(p_decision) NOT IN ('APPROVE', 'REVISION') THEN
    RAISE EXCEPTION 'Keputusan QA harus APPROVE atau REVISION' USING ERRCODE = '22023';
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
    'chrome_extension',
    jsonb_build_object(
      'iso_clause', 'ISO/IEC 17025 §7.8',
      'instrument_name', v_item.instrument_name,
      'ik_code', v_item.ik_code,
      'cert_no', v_cert_no,
      'technician_name', v_item.assigned_technician_name,
      'decision', upper(p_decision),
      'notes', nullif(btrim(coalesce(p_notes, '')), ''),
      'spreadsheet_id', v_item.worksheet_spreadsheet_id,
      'ledger_stage', v_next_stage
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'decision', upper(p_decision),
    'ledger_stage', v_next_stage,
    'cert_no', v_cert_no,
    'worksheet_spreadsheet_id', v_item.worksheet_spreadsheet_id,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_qa_review_job(uuid, text, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_qa_review_job(uuid, text, text) FROM PUBLIC, anon;

-- 3. Include cert_no, final_pdf_url, final_pdf_sha256 in QA queue of rpc_get_my_extension_jobs
CREATE OR REPLACE FUNCTION public.rpc_get_my_extension_jobs()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile record;
  v_my_jobs jsonb := '[]'::jsonb;
  v_qa_jobs jsonb := '[]'::jsonb;
BEGIN
  SELECT id, email, full_name, role, can_despatch, lingkup_codes, personnel_auth_id, is_active
  INTO v_profile
  FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL THEN
    RAISE EXCEPTION 'Authentication required or inactive user' USING ERRCODE = '42501';
  END IF;

  -- Technician view: STRICTLY BLIND (no owner name, no price — ISO 17025 §4.1 & §4.2)
  IF v_profile.role = 'TECHNICIAN' THEN
    SELECT coalesce(jsonb_agg(j ORDER BY j.target_date ASC NULLS LAST, j.sheet_row_number ASC), '[]'::jsonb)
    INTO v_my_jobs
    FROM (
      SELECT
        i.id,
        i.no_order,
        i.source_month,
        i.sheet_row_number,
        '[BLIND — ISO 17025 §4.1]'::text AS owner_display,
        i.instrument_name,
        i.qty,
        i.unit,
        i.lingkup_code,
        i.lab,
        i.ik_code,
        i.kan_status,
        i.location,
        i.lab_in_date,
        i.target_date,
        i.ledger_stage,
        i.worksheet_spreadsheet_id,
        i.assigned_technician_id,
        i.assigned_technician_name,
        i.assigned_at,
        m.template_spreadsheet_id
      FROM public.calibration_order_items i
      LEFT JOIN public.calibration_methods m ON m.ik_code = i.ik_code
      WHERE i.assigned_technician_id = v_profile.personnel_auth_id
        AND i.ledger_stage <> 'CANCELLED'
    ) j;
  END IF;

  -- QA / Supervisor / Super Admin view
  IF v_profile.role IN ('SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR') THEN
    SELECT coalesce(jsonb_agg(q ORDER BY
      CASE q.ledger_stage
        WHEN 'SUBMITTED_FOR_QA' THEN 1
        WHEN 'PRE_AUDIT_PASSED' THEN 2
        WHEN 'REVISION_REQUIRED' THEN 3
        WHEN 'IN_PROGRESS' THEN 4
        WHEN 'ASSIGNED' THEN 5
        ELSE 6
      END,
      q.target_date ASC NULLS LAST
    ), '[]'::jsonb)
    INTO v_qa_jobs
    FROM (
      SELECT
        i.id,
        i.no_order,
        i.source_month,
        i.sheet_row_number,
        coalesce(o.cert_company, o.po_company, '-') AS owner_display,
        o.po_number,
        i.instrument_name,
        i.qty,
        i.unit,
        i.lingkup_code,
        i.lab,
        i.ik_code,
        i.cert_no,
        i.kan_status,
        i.location,
        i.lab_in_date,
        i.target_date,
        i.ledger_stage,
        i.worksheet_spreadsheet_id,
        i.assigned_technician_id,
        i.assigned_technician_name,
        i.assigned_at,
        m.template_spreadsheet_id,
        pdf.drive_url AS final_pdf_url,
        pdf.sha256_hash AS final_pdf_sha256
      FROM public.calibration_order_items i
      JOIN public.calibration_orders o ON o.no_order = i.no_order
      LEFT JOIN public.calibration_methods m ON m.ik_code = i.ik_code
      LEFT JOIN LATERAL (
        SELECT e.drive_url, e.sha256_hash
        FROM public.item_evidences e
        WHERE e.order_item_id = i.id
          AND e.folder_category = '06_Sertifikat_Final'
          AND e.record_status = 'ACTIVE'
        ORDER BY e.created_at DESC
        LIMIT 1
      ) pdf ON true
      WHERE i.assigned_technician_id IS NOT NULL
        AND i.ledger_stage IN ('ASSIGNED', 'IN_PROGRESS', 'PRE_AUDIT_PASSED', 'SUBMITTED_FOR_QA', 'REVISION_REQUIRED', 'CERT_APPROVED')
    ) q;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'email', v_profile.email,
      'full_name', v_profile.full_name,
      'role', v_profile.role,
      'can_despatch', v_profile.can_despatch,
      'lingkup_codes', v_profile.lingkup_codes,
      'personnel_auth_id', v_profile.personnel_auth_id
    ),
    'my_jobs', v_my_jobs,
    'qa_jobs', v_qa_jobs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_my_extension_jobs() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rpc_get_my_extension_jobs() FROM PUBLIC, anon;

-- 4. Token-gated Late-Binding Fetcher for n8n QA Certificate Publisher
--    Strictly requires ledger_stage IN ('CERT_APPROVED','SHIPPED','DELIVERED')!
CREATE OR REPLACE FUNCTION public.rpc_get_item_for_qa_publish(
  p_item_id uuid,
  p_token   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor             text;
  v_row               record;
  v_fallback_registry record;
  v_cert_folder_id    text;
  v_existing_pdf      record;
  v_default_cfg       jsonb := '{
    "header_tab": "worksheet data",
    "cert_no_cell": "AE4",
    "issue_date_cell": "I15",
    "owner_name_cell": "I16",
    "owner_address_cell": "I17",
    "pdf_tabs": ["Hal 1", "Hal 2"],
    "pdf_orientation": "portrait"
  }'::jsonb;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');

  SELECT
    i.id,
    i.no_order,
    i.source_month,
    i.sheet_row_number,
    i.instrument_name,
    i.lingkup_code,
    i.ik_code,
    i.cert_no,
    i.cert_done_date,
    i.ledger_stage,
    i.worksheet_spreadsheet_id,
    i.assigned_technician_id,
    i.assigned_technician_name,
    coalesce(nullif(btrim(o.cert_company), ''), nullif(btrim(o.po_company), ''), '-') AS owner_name,
    coalesce(nullif(btrim(o.cert_address), ''), nullif(btrim(o.po_address), ''), '-') AS owner_address,
    p.email AS technician_email,
    m.sheet_config,
    r.subfolders
  INTO v_row
  FROM public.calibration_order_items i
  JOIN public.calibration_orders o ON o.no_order = i.no_order
  LEFT JOIN public.calibration_methods m ON m.ik_code = i.ik_code
  LEFT JOIN public.personnel_authorizations p ON p.id = i.assigned_technician_id
  LEFT JOIN public.monthly_drive_registry r ON r.year_month = i.source_month
  WHERE i.id = p_item_id;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'Calibration item tidak ditemukan: %', p_item_id USING ERRCODE = 'P0002';
  END IF;

  IF v_row.ledger_stage NOT IN ('CERT_APPROVED', 'SHIPPED', 'DELIVERED') THEN
    RAISE EXCEPTION 'Guardrail ISO 17025 §4.1 & §7.8: Late-Binding Pemilik & Export PDF hanya diizinkan setelah status CERT_APPROVED (status saat ini: %)', v_row.ledger_stage USING ERRCODE = '42501';
  END IF;

  IF nullif(btrim(coalesce(v_row.worksheet_spreadsheet_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Item belum memiliki worksheet_spreadsheet_id' USING ERRCODE = '22023';
  END IF;

  IF v_row.subfolders IS NOT NULL THEN
    v_cert_folder_id := nullif(v_row.subfolders -> '06_Sertifikat_Final' ->> 'id', '');
  END IF;

  IF v_cert_folder_id IS NULL THEN
    SELECT subfolders INTO v_fallback_registry
    FROM public.monthly_drive_registry
    WHERE is_active = true AND is_historical = false
    ORDER BY year_month DESC
    LIMIT 1;
    IF v_fallback_registry.subfolders IS NOT NULL THEN
      v_cert_folder_id := nullif(v_fallback_registry.subfolders -> '06_Sertifikat_Final' ->> 'id', '');
    END IF;
  END IF;

  SELECT id, file_name, drive_file_id, drive_url, sha256_hash
  INTO v_existing_pdf
  FROM public.item_evidences
  WHERE order_item_id = p_item_id
    AND folder_category = '06_Sertifikat_Final'
    AND record_status = 'ACTIVE'
  ORDER BY created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'actor', v_actor,
    'item', jsonb_build_object(
      'id', v_row.id,
      'no_order', v_row.no_order,
      'source_month', v_row.source_month,
      'sheet_row_number', v_row.sheet_row_number,
      'instrument_name', v_row.instrument_name,
      'lingkup_code', v_row.lingkup_code,
      'ik_code', v_row.ik_code,
      'cert_no', coalesce(nullif(btrim(v_row.cert_no), ''), to_char(CURRENT_DATE, 'YYYY') || '/DAS-' || coalesce(v_row.lingkup_code, 'LAB') || '/' || lpad(v_row.sheet_row_number::text, 3, '0') || '-' || replace(v_row.no_order, ',', '')),
      'cert_done_date', coalesce(v_row.cert_done_date, CURRENT_DATE),
      'ledger_stage', v_row.ledger_stage,
      'worksheet_spreadsheet_id', v_row.worksheet_spreadsheet_id,
      'assigned_technician_name', v_row.assigned_technician_name,
      'technician_email', v_row.technician_email,
      'owner_name', v_row.owner_name,
      'owner_address', v_row.owner_address,
      'sheet_config', coalesce(v_row.sheet_config, v_default_cfg),
      'cert_folder_id', v_cert_folder_id
    ),
    'existing_pdf', CASE WHEN v_existing_pdf.id IS NOT NULL THEN jsonb_build_object(
      'evidence_id', v_existing_pdf.id,
      'file_name', v_existing_pdf.file_name,
      'drive_file_id', v_existing_pdf.drive_file_id,
      'drive_url', v_existing_pdf.drive_url,
      'sha256_hash', v_existing_pdf.sha256_hash
    ) ELSE NULL END
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_item_for_qa_publish(uuid, text) TO anon, authenticated;

-- 5. Token-gated Final Certificate Recorder (item_evidences + ALCOA+ audit_ledger_events)
CREATE OR REPLACE FUNCTION public.rpc_record_final_certificate(
  p_item_id        uuid,
  p_pdf_file_id    text,
  p_pdf_file_name  text,
  p_pdf_drive_url  text,
  p_sha256_hash    text,
  p_cert_no        text DEFAULT NULL,
  p_revoked_email  text DEFAULT NULL,
  p_owner_injected boolean DEFAULT true,
  p_token          text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_actor       text;
  v_item        record;
  v_evidence_id uuid;
  v_audit_id    bigint;
BEGIN
  v_actor := public.verify_integration_token(p_token, 'reconciler');

  IF nullif(btrim(coalesce(p_pdf_file_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_pdf_file_id wajib diisi' USING ERRCODE = '22023';
  END IF;

  SELECT id, no_order, sheet_row_number, instrument_name, lingkup_code, ik_code,
         cert_no, worksheet_spreadsheet_id, assigned_technician_name
  INTO v_item
  FROM public.calibration_order_items
  WHERE id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Calibration item tidak ditemukan: %', p_item_id USING ERRCODE = 'P0002';
  END IF;

  -- Mark any older final PDFs for this item as SUPERSEDED
  UPDATE public.item_evidences
  SET record_status = 'SUPERSEDED'
  WHERE order_item_id = p_item_id
    AND folder_category = '06_Sertifikat_Final'
    AND drive_file_id <> btrim(p_pdf_file_id)
    AND record_status = 'ACTIVE';

  IF nullif(btrim(coalesce(p_cert_no, '')), '') IS NOT NULL THEN
    UPDATE public.calibration_order_items
    SET cert_no = btrim(p_cert_no),
        cert_done_date = coalesce(cert_done_date, CURRENT_DATE)
    WHERE id = p_item_id;
  END IF;

  INSERT INTO public.item_evidences (
    no_order,
    order_item_id,
    folder_category,
    file_name,
    drive_file_id,
    drive_url,
    mime_type,
    sha256_hash,
    record_status,
    created_by
  )
  VALUES (
    v_item.no_order,
    p_item_id,
    '06_Sertifikat_Final',
    coalesce(nullif(btrim(p_pdf_file_name), ''), coalesce(p_cert_no, v_item.no_order) || '.pdf'),
    btrim(p_pdf_file_id),
    coalesce(nullif(btrim(p_pdf_drive_url), ''), 'https://drive.google.com/file/d/' || btrim(p_pdf_file_id) || '/view'),
    'application/pdf',
    nullif(btrim(coalesce(p_sha256_hash, '')), ''),
    'ACTIVE',
    v_actor
  )
  ON CONFLICT (drive_file_id) DO UPDATE SET
    order_item_id = EXCLUDED.order_item_id,
    file_name     = EXCLUDED.file_name,
    drive_url     = EXCLUDED.drive_url,
    sha256_hash   = EXCLUDED.sha256_hash,
    record_status = 'ACTIVE'
  RETURNING id INTO v_evidence_id;

  INSERT INTO public.audit_ledger_events (
    event_type,
    entity_type,
    entity_id,
    no_order,
    actor_id,
    actor_role,
    source,
    payload
  )
  VALUES (
    'CERT_PDF_PUBLISHED',
    'calibration_order_items',
    p_item_id::text,
    v_item.no_order,
    v_actor,
    'N8N_QA_PUBLISHER',
    'n8n',
    jsonb_build_object(
      'iso_clause', 'ISO/IEC 17025 §4.1, §4.2 & §7.8',
      'sheet_row_number', v_item.sheet_row_number,
      'instrument_name', v_item.instrument_name,
      'lingkup_code', v_item.lingkup_code,
      'ik_code', v_item.ik_code,
      'cert_no', coalesce(nullif(btrim(p_cert_no), ''), v_item.cert_no),
      'worksheet_spreadsheet_id', v_item.worksheet_spreadsheet_id,
      'technician_access_revoked', p_revoked_email,
      'owner_late_bound', coalesce(p_owner_injected, true),
      'pdf_file_id', btrim(p_pdf_file_id),
      'pdf_file_name', p_pdf_file_name,
      'pdf_drive_url', p_pdf_drive_url,
      'sha256_hash', p_sha256_hash,
      'evidence_id', v_evidence_id
    )
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'no_order', v_item.no_order,
    'cert_no', coalesce(nullif(btrim(p_cert_no), ''), v_item.cert_no),
    'pdf_file_id', btrim(p_pdf_file_id),
    'sha256_hash', p_sha256_hash,
    'evidence_id', v_evidence_id,
    'audit_event_id', v_audit_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_record_final_certificate(uuid, text, text, text, text, text, text, boolean, text) TO anon, authenticated;
