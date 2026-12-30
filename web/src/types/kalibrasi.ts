export type UserRole =
  | 'SUPER_ADMIN'
  | 'QUALITY_MANAGER'
  | 'SUPERVISOR'
  | 'DESPATCHMENT'
  | 'ADMIN'
  | 'RECEIVING'
  | 'TECHNICIAN'
  | 'FINANCE'
  | 'SHIPPING';

export const ALL_ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'QUALITY_MANAGER',
  'SUPERVISOR',
  'DESPATCHMENT',
  'ADMIN',
  'RECEIVING',
  'TECHNICIAN',
  'FINANCE',
  'SHIPPING',
];

export const ROLE_META: Record<UserRole, { label: string; badgeClass: string; desc: string }> = {
  SUPER_ADMIN: {
    label: 'Super Admin',
    badgeClass: 'bg-purple-100 text-purple-800 border-purple-200',
    desc: 'Akses penuh sistem, kelola user & role RBAC, dan Audit Ledger',
  },
  QUALITY_MANAGER: {
    label: 'Manager Mutu',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    desc: 'Approval CP6–7 (SoD), Audit Ledger ALCOA+, dan kompetensi personel §6.2',
  },
  SUPERVISOR: {
    label: 'Penyelia Lab',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
    desc: 'Penugasan Teknisi & IK (CP3), monitoring lab, dan review Pre-Audit',
  },
  DESPATCHMENT: {
    label: 'Despatchment',
    badgeClass: 'bg-cyan-100 text-cyan-800 border-cyan-200',
    desc: 'Pecah & assign job kalibrasi ke teknisi (CP3) serta pantau beban kerja teknisi',
  },
  ADMIN: {
    label: 'Admin Order',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    desc: 'Intake PO/Order (CP1), Monitoring Order, & cetak FM-ADM-02',
  },
  RECEIVING: {
    label: 'Penerimaan Alat',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
    desc: 'Acceptance Test CP2 & Kartu Alat FM-TK-01 (tanpa data harga)',
  },
  TECHNICIAN: {
    label: 'Teknisi Kalibrasi',
    badgeClass: 'bg-teal-100 text-teal-800 border-teal-200',
    desc: 'Workbench kalibrasi CP4–5 (mode Blind ISO 17025, tanpa harga)',
  },
  FINANCE: {
    label: 'Finance',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
    desc: 'Penagihan Invoice, Kwitansi, Faktur Pajak, & status pembayaran',
  },
  SHIPPING: {
    label: 'Shipping & BAST',
    badgeClass: 'bg-orange-100 text-orange-800 border-orange-200',
    desc: 'Pengiriman/pengambilan alat & sertifikat (tanpa data harga)',
  },
};

export const PRICE_ALLOWED_ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'QUALITY_MANAGER',
  'SUPERVISOR',
  'ADMIN',
  'FINANCE',
];

export const SYNC_ALLOWED_ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'QUALITY_MANAGER',
  'SUPERVISOR',
  'ADMIN',
];

export const AUDIT_ALLOWED_ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'QUALITY_MANAGER',
  'SUPERVISOR',
];

export const USER_MGMT_ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'QUALITY_MANAGER',
];

export function canSeePrices(role: UserRole | null | undefined): boolean {
  return Boolean(role && PRICE_ALLOWED_ROLES.includes(role));
}

export function canTriggerSync(role: UserRole | null | undefined): boolean {
  return Boolean(role && SYNC_ALLOWED_ROLES.includes(role));
}

export function canAccessAudit(role: UserRole | null | undefined): boolean {
  return Boolean(role && AUDIT_ALLOWED_ROLES.includes(role));
}

export function canManageUsers(role: UserRole | null | undefined): boolean {
  return Boolean(role && USER_MGMT_ROLES.includes(role));
}

export function canAccessDespatch(profile: UserProfile | null | undefined): boolean {
  if (!profile || !profile.is_active) return false;
  return (
    profile.can_despatch === true ||
    profile.role === 'SUPER_ADMIN' ||
    profile.role === 'QUALITY_MANAGER' ||
    profile.role === 'DESPATCHMENT'
  );
}

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  lingkup_codes: string[];
  is_active: boolean;
  can_despatch: boolean;
  created_at: string;
  updated_at: string;
}

export interface TechnicianProfile {
  id: string;
  full_name: string;
  email: string | null;
  role: string;
  ik_code: string | null;
  lingkup_code: string | null;
  lingkup_codes: string[];
  authorized_ik_codes: string[];
  auth_level: string;
  valid_until: string | null;
  daily_capacity_hours: number;
  title_label: string | null;
  avatar_color: string | null;
  is_active: boolean;
}

export interface CalibrationMethod {
  ik_code: string;
  title: string;
  lingkup_code: string;
  kan_accredited: boolean;
  default_hours: number;
  template_spreadsheet_id: string | null;
}

export type OrderLifecycleStatus =
  | 'PLANNING'
  | 'DIKERJAKAN'
  | 'SIAP_DITAGIHKAN'
  | 'SEDANG_DITAGIHKAN'
  | 'LUNAS'
  | 'BATAL';

export interface DespatchOrderSummary {
  no_order: string;
  source_month: string;
  order_date: string | null;
  po_number: string | null;
  po_company: string | null;
  cert_company: string | null;
  row_count: number;
  work_status: string | null;
  lifecycle_status?: OrderLifecycleStatus;
  items_completed_count?: number;
  items_total_active?: number;
}

export type JobReadinessStatus = 'INLAB_PENDING' | 'INLAB_RECEIVED' | 'ONSITE_READY';

export interface ReceivingJob {
  id: string;
  no_order: string;
  source_month: string;
  sheet_row_number: number;
  line_no: number | null;
  order_date: string | null;
  po_number: string | null;
  po_company: string | null;
  cert_company: string | null;
  instrument_name: string;
  qty: number | null;
  unit: string | null;
  lab: string | null;
  sub_lab: string | null;
  lingkup_code: string | null;
  kan_status: string | null;
  location: string;
  is_onsite: boolean;
  readiness_status: JobReadinessStatus;
  ik_code: string | null;
  cert_no: string | null;
  lab_in_date: string | null;
  target_date: string | null;
  work_status: string | null;
  ledger_stage: string;
  assigned_technician_id: string | null;
  assigned_technician_name: string | null;
  received_at: string | null;
  received_by: string | null;
  receiving_condition: 'OK' | 'NOTE' | 'DAMAGED' | null;
  receiving_notes: string | null;
  fm_tk01_printed_at: string | null;
  fm_tk01_printed_by: string | null;
}

export interface DespatchJob {
  id: string;
  no_order: string;
  source_month: string;
  sheet_row_number: number;
  line_no: number | null;
  order_date?: string | null;
  po_number: string | null;
  po_company: string | null;
  cert_company: string | null;
  instrument_name: string;
  qty: number | null;
  unit: string | null;
  lab: string | null;
  sub_lab: string | null;
  lingkup_code: string | null;
  kan_status: string | null;
  location: string | null;
  is_onsite?: boolean;
  readiness_status?: JobReadinessStatus;
  ik_code: string | null;
  cert_no: string | null;
  worksheet_spreadsheet_id: string | null;
  final_pdf_url?: string | null;
  final_pdf_sha256?: string | null;
  lab_in_date: string | null;
  target_date: string | null;
  work_status: string | null;
  ledger_stage: string;
  revision_count?: number;
  revision_notes?: string | null;
  revision_requested_at?: string | null;
  revision_requested_by?: string | null;
  received_at?: string | null;
  received_by?: string | null;
  receiving_condition?: 'OK' | 'NOTE' | 'DAMAGED' | null;
  receiving_notes?: string | null;
  fm_tk01_printed_at?: string | null;
  fm_tk01_printed_by?: string | null;
  assigned_technician_id: string | null;
  assigned_technician_name: string | null;
  assigned_at: string | null;
  assigned_by: string | null;
  estimated_hours: number;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
}

export interface MonthlyDriveRegistry {
  year_month: string;
  year: number;
  month: number;
  label: string;
  is_active: boolean;
  is_historical: boolean;
  month_folder_name: string | null;
  month_folder_url: string | null;
  monitoring_sheet_name: string | null;
  monitoring_sheet_id: string | null;
  monitoring_sheet_url: string | null;
  last_modified_time: string | null;
  last_synced_at: string | null;
  last_sync_status: string;
  last_sync_summary: Record<string, unknown>;
}

export interface CalibrationOrder {
  no_order: string;
  source_month: string;
  seq_no: number | null;
  order_date: string | null;
  po_number: string | null;
  po_numbers?: string[];
  has_po: boolean;
  po_company: string | null;
  po_address?: string | null;
  cert_company: string | null;
  cert_address?: string | null;
  pic: string | null;
  phone: string | null;
  email?: string | null;
  work_status: string | null;
  status_as: string | null;
  lag_days: string | null;
  cancel_reason?: string | null;
  review_status: string;
  row_count: number;
  items_qty_sum: number;
  items_amount_sum?: number;
  ppn_sum?: number;
  pph_sum?: number;
  sub_total?: number;
  effective_value?: number;
  total_paid?: number;
  balance_due?: number;
  labs: string[];
  kan_statuses: string[];
  locations: string[];
  work_statuses: string[];
  items_total_active?: number;
  items_assigned_count?: number;
  items_completed_count?: number;
  lifecycle_status?: OrderLifecycleStatus;
  invoice_no?: string | null;
  receipt_no?: string | null;
  payment_status?: string | null;
  tb_status?: string | null;
  sheet_synced?: boolean;
  sheet_row_start?: number | null;
  sheet_row_end?: number | null;
  fm_adm02_printed_at?: string | null;
  fm_adm02_printed_by?: string | null;
  synced_at: string;
}

export interface CalibrationOrderItem {
  id: string;
  no_order: string;
  source_month: string;
  sheet_row_number: number;
  line_no: number | null;
  po_number?: string | null;
  instrument_name: string;
  qty: number | null;
  unit: string | null;
  unit_price?: number | null;
  amount?: number | null;
  ppn?: number | null;
  pph?: number | null;
  transport_fee?: number | null;
  sub_total?: number | null;
  total_paid?: number | null;
  balance_due?: number | null;
  lab: string | null;
  sub_lab: string | null;
  lingkup_code: string | null;
  kan_status: string | null;
  location: string | null;
  ik_code: string | null;
  cert_no: string | null;
  worksheet_spreadsheet_id: string | null;
  qr_code_id: string | null;
  lab_in_date: string | null;
  target_date: string | null;
  equipment_done_date: string | null;
  cert_done_date: string | null;
  work_status: string | null;
  ledger_stage: string;
  cancel_reason: string | null;
  raw_row?: Record<string, unknown> | null;
}

export interface FinanceInvoice {
  id: string;
  no_order: string;
  invoice_seq: number;
  invoice_no: string | null;
  receipt_no: string | null;
  billing_date: string | null;
  due_date: string | null;
  payment_status: string | null;
  tb_status: string | null;
  paid_date: string | null;
  payment_method: string | null;
  sub_total: number;
  total_paid: number;
  balance_due: number;
  npwp_name: string | null;
  npwp_address: string | null;
  npwp_no: string | null;
  tax_invoice_serial: string | null;
}

export interface ShipmentRecord {
  id: string;
  no_order: string;
  shipment_seq: number;
  pickup_equip_date: string | null;
  pickup_cert_date: string | null;
  pickup_name: string | null;
  ship_equip_date: string | null;
  ship_cert_date: string | null;
  courier: string | null;
  tracking_no: string | null;
  shipping_address: string | null;
  status: string;
}

export interface AuditLedgerEvent {
  id: number;
  event_time: string;
  event_type: string;
  entity_type: string;
  entity_id: string;
  no_order: string | null;
  actor_id: string;
  actor_role: string;
  source: string;
  payload: Record<string, unknown>;
  prev_hash: string | null;
  event_hash: string;
}
