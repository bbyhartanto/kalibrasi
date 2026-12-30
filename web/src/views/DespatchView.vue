<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { N8N_WEBHOOK_BASE, supabase } from '@/lib/supabase';
import { buildFmTk01BatchHtml, formatDateId } from '@/lib/fmAdm02Print';
import type {
  CalibrationMethod,
  DespatchJob,
  DespatchOrderSummary,
  TechnicianProfile,
} from '@/types/kalibrasi';

const technicians = ref<TechnicianProfile[]>([]);
const methods = ref<CalibrationMethod[]>([]);
const orders = ref<DespatchOrderSummary[]>([]);
const jobs = ref<DespatchJob[]>([]);

const selectedOrderNo = ref<string>('ALL');
const searchQuery = ref('');
const scopeFilter = ref<string>('ALL');
const readinessFilter = ref<'ALL' | 'READY' | 'INLAB_PENDING' | 'ONSITE'>('ALL');

const loading = ref(false);
const busyItemId = ref<string | null>(null);
const provisioningItemId = ref<string | null>(null);
const approvingItemId = ref<string | null>(null);
const submittingModal = ref(false);
const reviewNotes = ref('');
const showRevisionForm = ref(false);
const revisionError = ref<string | null>(null);
const error = ref<string | null>(null);
const toast = ref<string | null>(null);

// Drag & Drop state
const draggingJobId = ref<string | null>(null);
const dropTargetId = ref<string | 'BACKLOG' | null>(null);

// Job Overview & Despatch Modal state (ISO/IEC 17025 §7.2 Method + §6.2 Competency)
const modalRef = ref<HTMLDialogElement | null>(null);
const pendingJob = ref<DespatchJob | null>(null);
const pendingTechId = ref<string>('');
const formLingkup = ref<string>('');
const formIkCode = ref<string>('');
const formKanStatus = ref<'KAN' | 'NON KAN'>('KAN');
const autoProvisionSheet = ref<boolean>(true);

let channel: RealtimeChannel | null = null;
let toastTimer: number | null = null;

const ALL_SCOPES: { code: string; label: string }[] = [
  { code: 'DM', label: 'Dimensi' },
  { code: 'GY', label: 'Gaya' },
  { code: 'KL', label: 'Kelistrikan' },
  { code: 'MS', label: 'Massa' },
  { code: 'SH', label: 'Suhu' },
  { code: 'PR', label: 'Tekanan' },
  { code: 'VL', label: 'Volumetrik' },
  { code: 'WF', label: 'Waktu & Frekuensi' },
];

const SCOPE_LABELS: Record<string, string> = Object.fromEntries(
  ALL_SCOPES.map((s) => [s.code, s.label])
);

function showToast(msg: string) {
  toast.value = msg;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = null;
  }, 4500);
}

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const localIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${formatDateId(localIso)}, ${hh}:${mm}`;
}

// Compute real day countdown relative to today (local date)
function daysUntilTarget(targetDate: string | null | undefined): number | null {
  if (!targetDate) return null;
  const iso = targetDate.slice(0, 10);
  const target = new Date(iso + 'T00:00:00');
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function targetCountdownMeta(targetDate: string | null | undefined): {
  label: string;
  days: number | null;
  badgeClass: string;
} {
  const days = daysUntilTarget(targetDate);
  if (days === null) {
    return {
      label: 'Tanpa target',
      days: null,
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  }
  if (days < 0) {
    return {
      label: `Terlambat ${Math.abs(days)} hari`,
      days,
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
    };
  }
  if (days === 0) {
    return {
      label: 'Target hari ini',
      days,
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
    };
  }
  if (days <= 2) {
    return {
      label: `${days} hari lagi`,
      days,
      badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
    };
  }
  if (days <= 7) {
    return {
      label: `${days} hari lagi`,
      days,
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    };
  }
  return {
    label: `${days} hari lagi`,
    days,
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  };
}

function sortByTargetDate(list: DespatchJob[]): DespatchJob[] {
  return [...list].sort((a, b) => {
    const da = daysUntilTarget(a.target_date);
    const db = daysUntilTarget(b.target_date);
    const va = da === null ? 999999 : da;
    const vb = db === null ? 999999 : db;
    if (va !== vb) return va - vb;
    return a.sheet_row_number - b.sheet_row_number;
  });
}

async function fetchBoard(silent = false) {
  if (!silent) loading.value = true;
  error.value = null;
  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_get_despatch_board', {
      p_no_order: selectedOrderNo.value === 'ALL' ? null : selectedOrderNo.value,
    });
    if (rpcErr) throw rpcErr;
    const payload = data as {
      technicians?: TechnicianProfile[];
      methods?: CalibrationMethod[];
      orders?: DespatchOrderSummary[];
      jobs?: DespatchJob[];
    };
    technicians.value = payload.technicians || [];
    methods.value = payload.methods || [];
    orders.value = payload.orders || [];
    jobs.value = payload.jobs || [];

    if (
      selectedOrderNo.value === 'DAS26,0001' &&
      orders.value.length > 0 &&
      !orders.value.some((o) => o.no_order === 'DAS26,0001')
    ) {
      selectedOrderNo.value = 'ALL';
      await fetchBoard(true);
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void fetchBoard();
  channel = supabase
    .channel('kalibrasi-despatch-board')
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'calibration_order_items' },
      () => {
        void fetchBoard(true);
      }
    )
    .subscribe();
});

onUnmounted(() => {
  if (channel) {
    void supabase.removeChannel(channel);
    channel = null;
  }
  if (toastTimer) window.clearTimeout(toastTimer);
});

const draggingJob = computed(() =>
  draggingJobId.value ? jobs.value.find((j) => j.id === draggingJobId.value) || null : null
);

const pendingTech = computed(() =>
  technicians.value.find((t) => t.id === pendingTechId.value) || null
);

const methodsForSelectedScope = computed(() =>
  methods.value.filter((m) => !formLingkup.value || m.lingkup_code === formLingkup.value)
);

const selectedMethod = computed(() =>
  methods.value.find((m) => m.ik_code === formIkCode.value) || null
);

// Auto-update IK & KAN default when Lingkup changes in modal
watch(formLingkup, (nextScope) => {
  if (!nextScope) return;
  const matching = methods.value.filter((m) => m.lingkup_code === nextScope);
  if (matching.length > 0 && !matching.some((m) => m.ik_code === formIkCode.value)) {
    formIkCode.value = matching[0].ik_code;
    formKanStatus.value = matching[0].kan_accredited ? 'KAN' : 'NON KAN';
  }
});

watch(formIkCode, (nextIk) => {
  const m = methods.value.find((x) => x.ik_code === nextIk);
  if (m) {
    formKanStatus.value = m.kan_accredited ? 'KAN' : 'NON KAN';
  }
});

const modalCompetencyMatched = computed(() => {
  if (!pendingTech.value || !formIkCode.value) return true;
  if (pendingTech.value.authorized_ik_codes?.length) {
    return pendingTech.value.authorized_ik_codes.includes(formIkCode.value);
  }
  if (pendingTech.value.lingkup_codes?.length && formLingkup.value) {
    return pendingTech.value.lingkup_codes.includes(formLingkup.value);
  }
  return true;
});

const availableScopes = computed(() => {
  const set = new Set<string>();
  for (const j of jobs.value) {
    if (j.lingkup_code) set.add(j.lingkup_code);
  }
  return Array.from(set).sort();
});

const unassignedAllCount = computed(() =>
  jobs.value.filter((j) => !j.assigned_technician_id).length
);

const unclassifiedCount = computed(() =>
  jobs.value.filter((j) => !j.assigned_technician_id && (!j.lingkup_code || !j.ik_code)).length
);

function jobReadinessStatus(job: DespatchJob): 'INLAB_PENDING' | 'INLAB_RECEIVED' | 'ONSITE_READY' {
  if (job.readiness_status) return job.readiness_status;
  const loc = (job.location || 'INLAB').toUpperCase();
  if (loc.includes('ONSITE') || loc.includes('ON SITE')) return 'ONSITE_READY';
  return job.received_at ? 'INLAB_RECEIVED' : 'INLAB_PENDING';
}

function jobReadinessBadge(job: DespatchJob): { label: string; cls: string } {
  const st = jobReadinessStatus(job);
  if (st === 'ONSITE_READY') {
    return { label: '🔵 Onsite', cls: 'bg-sky-50 text-sky-800 border-sky-200' };
  }
  if (st === 'INLAB_RECEIVED') {
    return { label: '🟢 Tiba', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  }
  return { label: '🟡 Belum Tiba', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
}

async function quickMarkArrivedFromModal(job: DespatchJob) {
  busyItemId.value = job.id;
  error.value = null;
  try {
    const { error: rpcErr } = await supabase.rpc('rpc_confirm_items_received', {
      p_item_ids: [job.id],
      p_condition: 'OK',
      p_undo: false,
    });
    if (rpcErr) throw rpcErr;
    const nowIso = new Date().toISOString();
    const idx = jobs.value.findIndex((j) => j.id === job.id);
    if (idx !== -1) {
      jobs.value[idx] = {
        ...jobs.value[idx],
        received_at: nowIso,
        readiness_status: 'INLAB_RECEIVED',
      };
    }
    if (pendingJob.value?.id === job.id) {
      pendingJob.value = {
        ...pendingJob.value,
        received_at: nowIso,
        readiness_status: 'INLAB_RECEIVED',
      };
    }
    showToast(`✓ "${job.instrument_name}" ditandai Tiba di Lab (§7.4).`);
    await fetchBoard(true);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busyItemId.value = null;
  }
}

async function quickPrintFmTk01(job: DespatchJob) {
  const html = buildFmTk01BatchHtml([job], true, 'sticker_a4');
  const win = window.open('', '_blank');
  if (!win) {
    error.value = 'Popup diblokir browser. Izinkan popup untuk mencetak stiker FM-TK-01.';
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);

  const { error: markErr } = await supabase.rpc('rpc_mark_fm_tk01_printed', {
    p_item_ids: [job.id],
  });
  if (!markErr) {
    const nowIso = new Date().toISOString();
    const idx = jobs.value.findIndex((j) => j.id === job.id);
    if (idx !== -1) {
      jobs.value[idx] = { ...jobs.value[idx], fm_tk01_printed_at: nowIso };
    }
    if (pendingJob.value?.id === job.id) {
      pendingJob.value = { ...pendingJob.value, fm_tk01_printed_at: nowIso };
    }
    showToast(`🖨️ Stiker FM-TK-01 (Mode Blind) dicetak untuk ${job.no_order} #${job.sheet_row_number}.`);
  }
}

const unassignedJobs = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const filtered = jobs.value.filter((j) => {
    if (j.assigned_technician_id) return false;
    const st = jobReadinessStatus(j);
    if (readinessFilter.value === 'READY' && st === 'INLAB_PENDING') return false;
    if (readinessFilter.value === 'INLAB_PENDING' && st !== 'INLAB_PENDING') return false;
    if (readinessFilter.value === 'ONSITE' && st !== 'ONSITE_READY') return false;
    if (scopeFilter.value === 'UNCLASSIFIED' && j.lingkup_code && j.ik_code) return false;
    if (
      scopeFilter.value !== 'ALL' &&
      scopeFilter.value !== 'UNCLASSIFIED' &&
      j.lingkup_code !== scopeFilter.value
    ) {
      return false;
    }
    if (!q) return true;
    return [j.instrument_name, j.no_order, j.po_number, j.ik_code, j.lab, j.lingkup_code]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
  return sortByTargetDate(filtered);
});

function jobsForTech(techId: string): DespatchJob[] {
  return sortByTargetDate(jobs.value.filter((j) => j.assigned_technician_id === techId));
}

function techSummary(tech: TechnicianProfile) {
  const list = jobsForTech(tech.id);
  const count = list.length;
  const nearest = list.find((j) => daysUntilTarget(j.target_date) !== null) || null;
  const nearestMeta = nearest ? targetCountdownMeta(nearest.target_date) : null;
  const onsiteCount = list.filter((j) => (j.location || '').toUpperCase() === 'ONSITE').length;
  const inlabCount = count - onsiteCount;
  const revisionCount = list.filter((j) => j.ledger_stage === 'REVISION_REQUIRED').length;

  const badgeClass =
    count >= 5
      ? 'bg-rose-100 text-rose-800 border-rose-200'
      : count >= 3
        ? 'bg-amber-100 text-amber-900 border-amber-200'
        : count > 0
          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
          : 'bg-slate-100 text-slate-600 border-slate-200';

  return {
    count,
    inlabCount,
    onsiteCount,
    revisionCount,
    nearestMeta,
    badgeClass,
  };
}

function isJobCompetentForTech(job: DespatchJob, tech: TechnicianProfile): boolean {
  if (job.ik_code && tech.authorized_ik_codes?.length) {
    return tech.authorized_ik_codes.includes(job.ik_code);
  }
  if (job.lingkup_code && tech.lingkup_codes?.length) {
    return tech.lingkup_codes.includes(job.lingkup_code);
  }
  return true;
}

const boardStats = computed(() => {
  const total = jobs.value.length;
  const assigned = jobs.value.filter((j) => Boolean(j.assigned_technician_id)).length;
  const unassigned = total - assigned;
  const dueSoon = jobs.value.filter((j) => {
    const d = daysUntilTarget(j.target_date);
    return d !== null && d <= 2;
  }).length;
  return { total, assigned, unassigned, dueSoon };
});

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

// Open Job Overview & Despatch Modal (works both from Card Click AND Drag-and-Drop!)
function openJobModal(job: DespatchJob, preselectedTech?: TechnicianProfile | null) {
  pendingJob.value = job;

  const chosenTech =
    preselectedTech ||
    (job.assigned_technician_id
      ? technicians.value.find((t) => t.id === job.assigned_technician_id) || null
      : null);

  pendingTechId.value = chosenTech?.id || '';

  const defaultScope =
    job.lingkup_code ||
    (chosenTech?.lingkup_codes && chosenTech.lingkup_codes[0]) ||
    chosenTech?.lingkup_code ||
    '';

  formLingkup.value = defaultScope;

  const scopeMethods = defaultScope
    ? methods.value.filter((m) => m.lingkup_code === defaultScope)
    : [];
  const existingIkValid = job.ik_code && methods.value.some((m) => m.ik_code === job.ik_code);

  formIkCode.value = existingIkValid
    ? (job.ik_code as string)
    : scopeMethods[0]?.ik_code || '';

  const chosenMethod = methods.value.find((m) => m.ik_code === formIkCode.value);
  formKanStatus.value =
    (job.kan_status || '').toUpperCase() === 'NON KAN'
      ? 'NON KAN'
      : chosenMethod && !chosenMethod.kan_accredited
        ? 'NON KAN'
        : 'KAN';

  autoProvisionSheet.value = !job.worksheet_spreadsheet_id;
  reviewNotes.value = '';
  showRevisionForm.value = false;
  revisionError.value = null;

  modalRef.value?.showModal();
}

function closeModal() {
  modalRef.value?.close();
  pendingJob.value = null;
  showRevisionForm.value = false;
  revisionError.value = null;
}

function sheetUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
}

async function provisionBlindWorksheet(
  job: DespatchJob,
  silentToast = false
): Promise<{
  ok: boolean;
  status?: string;
  spreadsheetId?: string;
  folderName?: string;
  sharedWith?: string | null;
  emailSent?: boolean;
  emailTo?: string | null;
  message?: string;
}> {
  provisioningItemId.value = job.id;
  try {
    const res = await fetch(`${N8N_WEBHOOK_BASE}/kalibrasi/despatch/provision-worksheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: job.id, sendEmail: true }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: string;
      spreadsheetId?: string;
      folderName?: string;
      fileName?: string;
      sharedWith?: string | null;
      emailSent?: boolean;
      emailTo?: string | null;
      message?: string;
      driveError?: { message?: string };
    };
    if (!res.ok || !data.ok || !data.spreadsheetId) {
      const msg =
        data.message ||
        data.driveError?.message ||
        `HTTP ${res.status} dari n8n Worksheet Provisioner`;
      if (!silentToast) error.value = `Gagal membuat Blind Sheet: ${msg}`;
      return { ok: false, message: msg };
    }

    const idx = jobs.value.findIndex((j) => j.id === job.id);
    if (idx !== -1) {
      jobs.value[idx] = {
        ...jobs.value[idx],
        worksheet_spreadsheet_id: data.spreadsheetId,
      };
    }
    if (pendingJob.value?.id === job.id) {
      pendingJob.value = {
        ...pendingJob.value,
        worksheet_spreadsheet_id: data.spreadsheetId,
      };
    }

    if (!silentToast) {
      const extraParts: string[] = [];
      if (data.sharedWith) extraParts.push(`Share Drive → ${data.sharedWith}`);
      if (data.emailSent && data.emailTo) extraParts.push(`Email terkirim → ${data.emailTo}`);
      const extra = extraParts.length ? ` · ${extraParts.join(' · ')}` : '';
      showToast(
        data.status === 'existing'
          ? `📄 Blind Sheet sudah tersedia untuk ${job.no_order} #${job.sheet_row_number}.`
          : `✓ Blind Sheet dibuat (${data.folderName || '07_Worksheet'})${extra}`
      );
    }
    return {
      ok: true,
      status: data.status,
      spreadsheetId: data.spreadsheetId,
      folderName: data.folderName,
      sharedWith: data.sharedWith,
      emailSent: data.emailSent,
      emailTo: data.emailTo,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!silentToast) error.value = `Koneksi ke n8n Provisioner gagal (${msg}).`;
    return { ok: false, message: msg };
  } finally {
    provisioningItemId.value = null;
  }
}

async function reviewAndPublishJob(job: DespatchJob, decision: 'APPROVE' | 'REVISION') {
  const trimmedNotes = reviewNotes.value.trim();
  if (decision === 'REVISION' && !trimmedNotes) {
    showRevisionForm.value = true;
    revisionError.value =
      'Alasan / catatan revisi wajib diisi agar teknisi mengetahui bagian yang harus diperbaiki (ISO/IEC 17025 §7.10).';
    return;
  }

  approvingItemId.value = job.id;
  error.value = null;
  revisionError.value = null;
  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_qa_review_job', {
      p_item_id: job.id,
      p_decision: decision,
      p_notes: trimmedNotes || null,
    });
    if (rpcErr) throw rpcErr;

    const res = data as {
      ledger_stage?: string;
      cert_no?: string;
      reviewer_name?: string;
      revision_count?: number;
      revision_notes?: string | null;
      revision_requested_at?: string | null;
      revision_requested_by?: string | null;
      order_lifecycle_status?: string;
      order_completed_count?: number;
      order_total_active?: number;
      audit_event_id?: number;
    };

    let pdfNote = '';
    let revMailNote = '';
    let finalPdfUrl = job.final_pdf_url || null;
    if (decision === 'APPROVE' && job.worksheet_spreadsheet_id) {
      try {
        const pubRes = await fetch(`${N8N_WEBHOOK_BASE}/kalibrasi/qa/publish-certificate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemId: job.id }),
        });
        const pub = (await pubRes.json().catch(() => ({}))) as {
          ok?: boolean;
          pdfDriveUrl?: string;
          revokedEmail?: string | null;
          message?: string;
        };
        if (pubRes.ok && pub.ok) {
          finalPdfUrl = pub.pdfDriveUrl || finalPdfUrl;
          pdfNote = ` · PDF Final terbit${pub.revokedEmail ? ` (akses ${pub.revokedEmail} dicabut)` : ''}`;
        } else {
          pdfNote = ` · ⚠ Approve tersimpan, PDF n8n: ${pub.message || 'gagal'}`;
        }
      } catch (pubErr) {
        pdfNote = ` · ⚠ Approve tersimpan, n8n PDF belum terjangkau (${pubErr instanceof Error ? pubErr.message : String(pubErr)})`;
      }
    } else if (decision === 'REVISION') {
      try {
        const revRes = await fetch(`${N8N_WEBHOOK_BASE}/kalibrasi/tech/notify-revision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            itemId: job.id,
            notes: trimmedNotes,
            reviewerName: res.reviewer_name || undefined,
          }),
        });
        const revData = (await revRes.json().catch(() => ({}))) as {
          ok?: boolean;
          emailSent?: boolean;
          emailTo?: string | null;
          message?: string;
        };
        if (revRes.ok && revData.emailSent && revData.emailTo) {
          revMailNote = ` · 📧 Email catatan revisi terkirim ke ${revData.emailTo}`;
        } else {
          revMailNote = ` · ℹ Revisi tersimpan (${revData.message || 'email teknisi tidak dikirim'})`;
        }
      } catch (revErr) {
        revMailNote = ` · ⚠ Revisi tersimpan, email teknisi gagal (${revErr instanceof Error ? revErr.message : String(revErr)})`;
      }
      showRevisionForm.value = false;
      reviewNotes.value = '';
    }

    const idx = jobs.value.findIndex((j) => j.id === job.id);
    if (idx !== -1) {
      jobs.value[idx] = {
        ...jobs.value[idx],
        ledger_stage: res.ledger_stage || (decision === 'APPROVE' ? 'CERT_APPROVED' : 'REVISION_REQUIRED'),
        cert_no: res.cert_no || jobs.value[idx].cert_no,
        revision_count: res.revision_count ?? jobs.value[idx].revision_count,
        revision_notes: res.revision_notes !== undefined ? res.revision_notes : jobs.value[idx].revision_notes,
        revision_requested_at:
          res.revision_requested_at !== undefined
            ? res.revision_requested_at
            : jobs.value[idx].revision_requested_at,
        revision_requested_by:
          res.revision_requested_by !== undefined
            ? res.revision_requested_by
            : jobs.value[idx].revision_requested_by,
        final_pdf_url: finalPdfUrl,
      };
    }
    if (pendingJob.value?.id === job.id) {
      pendingJob.value = {
        ...pendingJob.value,
        ledger_stage: res.ledger_stage || (decision === 'APPROVE' ? 'CERT_APPROVED' : 'REVISION_REQUIRED'),
        cert_no: res.cert_no || pendingJob.value.cert_no,
        revision_count: res.revision_count ?? pendingJob.value.revision_count,
        revision_notes:
          res.revision_notes !== undefined ? res.revision_notes : pendingJob.value.revision_notes,
        revision_requested_at:
          res.revision_requested_at !== undefined
            ? res.revision_requested_at
            : pendingJob.value.revision_requested_at,
        revision_requested_by:
          res.revision_requested_by !== undefined
            ? res.revision_requested_by
            : pendingJob.value.revision_requested_by,
        final_pdf_url: finalPdfUrl,
      };
    }

    const poolNote =
      res.order_lifecycle_status === 'SIAP_DITAGIHKAN'
        ? ` · 🎉 Seluruh alat PO ${job.no_order} (${res.order_completed_count}/${res.order_total_active}) SELESAI! Draft Invoice otomatis siap dicetak di Monitoring Order.`
        : res.order_total_active
          ? ` · Progress PO: ${res.order_completed_count}/${res.order_total_active}`
          : '';

    showToast(
      decision === 'APPROVE'
        ? `✓ "${job.instrument_name}" APPROVED (${res.cert_no || '-'}, §7.8)${pdfNote}${poolNote}`
        : `↩ "${job.instrument_name}" dikembalikan ke teknisi untuk REVISI${revMailNote} · Audit #${res.audit_event_id ?? '-'}`
    );
    await fetchBoard(true);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    approvingItemId.value = null;
  }
}

async function confirmDespatchModal() {
  if (!pendingJob.value || !pendingTechId.value || !formLingkup.value || !formIkCode.value) {
    return;
  }
  const job = pendingJob.value;
  const tech = technicians.value.find((t) => t.id === pendingTechId.value);
  if (!tech) return;

  submittingModal.value = true;
  error.value = null;
  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_despatch_assign_job', {
      p_item_id: job.id,
      p_technician_id: tech.id,
      p_lingkup_code: formLingkup.value,
      p_ik_code: formIkCode.value,
      p_kan_status: formKanStatus.value,
    });
    if (rpcErr) throw rpcErr;

    const res = data as {
      lingkup_code?: string;
      lab?: string;
      ik_code?: string;
      kan_status?: string;
      ledger_stage?: string;
      competency_matched?: boolean;
      audit_event_id?: number;
    };

    const idx = jobs.value.findIndex((j) => j.id === job.id);
    if (idx !== -1) {
      jobs.value[idx] = {
        ...jobs.value[idx],
        lingkup_code: res.lingkup_code || formLingkup.value,
        lab: res.lab || SCOPE_LABELS[formLingkup.value] || null,
        ik_code: res.ik_code || formIkCode.value,
        kan_status: res.kan_status || formKanStatus.value,
        assigned_technician_id: tech.id,
        assigned_technician_name: tech.full_name,
        ledger_stage: res.ledger_stage || 'ASSIGNED',
      };
    }

    let sheetNote = '';
    if (autoProvisionSheet.value && !job.worksheet_spreadsheet_id) {
      const prov = await provisionBlindWorksheet(job, true);
      if (prov.ok) {
        const delivery: string[] = [`Blind Sheet siap (${prov.folderName || '07_Worksheet'})`];
        if (prov.sharedWith) delivery.push(`Share Drive → ${prov.sharedWith}`);
        if (prov.emailSent && prov.emailTo) delivery.push(`Email terkirim → ${prov.emailTo}`);
        sheetNote = ` · ${delivery.join(' · ')}`;
      } else {
        sheetNote = ' · ⚠ Blind Sheet gagal dibuat otomatis (klik "+ Buat Blind Sheet" pada kartu)';
        error.value = `Penugasan tersimpan, tetapi auto-provision Blind Sheet gagal: ${prov.message}`;
      }
    }

    const warn = res.competency_matched === false ? ' (⚠ di luar SK §6.2)' : '';
    showToast(
      `✓ "${job.instrument_name}" ditetapkan [${formLingkup.value} · ${formIkCode.value}] → ${tech.full_name}${warn}${sheetNote} · Audit #${res.audit_event_id ?? '-'}`
    );
    closeModal();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    submittingModal.value = false;
  }
}

async function unassignJob(job: DespatchJob) {
  if (!job.assigned_technician_id) return;
  const idx = jobs.value.findIndex((j) => j.id === job.id);
  if (idx === -1) return;
  const prev = { ...jobs.value[idx] };

  jobs.value[idx] = {
    ...jobs.value[idx],
    assigned_technician_id: null,
    assigned_technician_name: null,
    ledger_stage: jobs.value[idx].ledger_stage === 'ASSIGNED' ? 'RECEIVED' : jobs.value[idx].ledger_stage,
  };
  busyItemId.value = job.id;
  error.value = null;

  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_despatch_assign_job', {
      p_item_id: job.id,
      p_technician_id: null,
    });
    if (rpcErr) throw rpcErr;
    const res = data as { audit_event_id?: number };
    showToast(`↩ "${job.instrument_name}" dikembalikan ke Antrian Backlog · Audit #${res.audit_event_id ?? '-'}`);
    if (pendingJob.value?.id === job.id) {
      closeModal();
    }
  } catch (err) {
    jobs.value[idx] = prev;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busyItemId.value = null;
  }
}

// Drag & Drop handlers
function onDragStart(event: DragEvent, job: DespatchJob) {
  draggingJobId.value = job.id;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', job.id);
  }
}

function onDragEnd() {
  draggingJobId.value = null;
  dropTargetId.value = null;
}

function onDragOver(event: DragEvent, target: string | 'BACKLOG') {
  event.preventDefault();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'move';
  }
  dropTargetId.value = target;
}

function onDragLeave(target: string | 'BACKLOG') {
  if (dropTargetId.value === target) {
    dropTargetId.value = null;
  }
}

function onDropToTech(event: DragEvent, tech: TechnicianProfile) {
  event.preventDefault();
  const itemId = draggingJobId.value || event.dataTransfer?.getData('text/plain') || '';
  draggingJobId.value = null;
  dropTargetId.value = null;
  const job = jobs.value.find((j) => j.id === itemId);
  if (!job) return;
  openJobModal(job, tech);
}

async function onDropToBacklog(event: DragEvent) {
  event.preventDefault();
  const itemId = draggingJobId.value || event.dataTransfer?.getData('text/plain') || '';
  draggingJobId.value = null;
  dropTargetId.value = null;
  const job = jobs.value.find((j) => j.id === itemId);
  if (!job || !job.assigned_technician_id) return;
  await unassignJob(job);
}

async function resetAllInOrder() {
  const assigned = jobs.value.filter((j) => Boolean(j.assigned_technician_id));
  if (assigned.length === 0) return;
  for (const job of assigned) {
    await unassignJob(job);
  }
  showToast(`Seluruh ${assigned.length} pekerjaan dikembalikan ke antrian kiri.`);
}
</script>

<template>
  <div class="space-y-5">
    <!-- Header & Order Selector -->
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="text-xl font-bold text-slate-900">Despatch — Klasifikasi IK &amp; Penugasan Teknisi</h1>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-100 text-cyan-800 border border-cyan-200">
            Role: DESPATCHMENT · ISO 17025 §7.2 &amp; §6.2
          </span>
        </div>
        <p class="text-xs text-slate-500 mt-0.5">
          <b>Klik kartu</b> untuk membuka Overview &amp; menetapkan Lingkup/IK/Teknisi, atau <b>Drag &amp; Drop</b> langsung ke container teknisi di kanan. Urutan otomatis berdasarkan <b>target selesai terdekat</b>.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <select
          v-model="selectedOrderNo"
          aria-label="Filter PO / No Order"
          class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 max-w-xs"
          @change="fetchBoard()"
        >
          <option value="ALL">Semua Order Aktif</option>
          <option v-for="o in orders" :key="o.no_order" :value="o.no_order">
            {{ o.no_order }} — {{ o.po_number || 'Tanpa PO' }} ({{ o.po_company || '-' }})
          </option>
        </select>

        <button
          v-if="boardStats.assigned > 0"
          type="button"
          class="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
          @click="resetAllInOrder"
        >
          Reset ke Backlog
        </button>

        <button
          type="button"
          class="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
          @click="fetchBoard()"
        >
          Muat Ulang
        </button>
      </div>
    </div>

    <!-- Compact KPI Bar (Time & Job Count Based — No Estimated Hours) -->
    <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-semibold text-slate-500 uppercase">Total Calibration Jobs</div>
        <div class="text-2xl font-bold text-slate-900 mt-0.5">{{ boardStats.total }}</div>
        <div class="text-[11px] text-slate-500">{{ boardStats.dueSoon }} job target ≤ 2 hari</div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-semibold text-amber-600 uppercase">Antrian (Unassigned)</div>
        <div class="text-2xl font-bold text-amber-700 mt-0.5">{{ boardStats.unassigned }}</div>
        <div class="text-[11px] text-slate-500">{{ unclassifiedCount }} belum ditetapkan Lingkup/IK</div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-semibold text-emerald-600 uppercase">Sudah Di-Despatch</div>
        <div class="text-2xl font-bold text-emerald-700 mt-0.5">{{ boardStats.assigned }}</div>
        <div class="text-[11px] text-slate-500">Metode IK &amp; SK tercatat di Ledger</div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-semibold text-cyan-700 uppercase">Teknisi Aktif (§6.2)</div>
        <div class="text-2xl font-bold text-slate-900 mt-0.5">{{ technicians.length }}</div>
        <div class="text-[11px] text-slate-500">{{ methods.length }} Master IK tersedia</div>
      </div>
    </div>

    <!-- Feedback Banners -->
    <div
      v-if="toast"
      role="status"
      class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 flex items-center justify-between"
    >
      <span>{{ toast }}</span>
      <button type="button" class="font-bold cursor-pointer" @click="toast = null">✕</button>
    </div>

    <div
      v-if="error"
      role="alert"
      class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
    >
      {{ error }}
    </div>

    <!-- MAIN BOARD: Left Sidebar (Calibration Jobs) + Right 2-Column Grid (Technicians) -->
    <div class="flex flex-col lg:flex-row gap-5 items-start">
      <!-- LEFT SIDEBAR: Unassigned Calibration Job Queue -->
      <aside
        class="w-full lg:w-[365px] xl:w-[395px] shrink-0 bg-white rounded-2xl border-2 transition-colors flex flex-col max-h-[calc(100vh-140px)] lg:sticky lg:top-20"
        :class="
          dropTargetId === 'BACKLOG'
            ? 'border-amber-500 bg-amber-50/40 ring-2 ring-amber-200'
            : 'border-slate-200'
        "
        @dragover="onDragOver($event, 'BACKLOG')"
        @dragleave="onDragLeave('BACKLOG')"
        @drop="onDropToBacklog"
      >
        <div class="p-4 border-b border-slate-200 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Antrian Calibration Job</h2>
              <p class="text-[11px] text-slate-500">Klik untuk overview atau drag ke teknisi →</p>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
              {{ unassignedJobs.length }} job
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
            <input
              v-model="searchQuery"
              type="search"
              placeholder="Cari alat, S/N, IK, atau PO..."
              class="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />

            <select
              v-model="scopeFilter"
              aria-label="Filter lingkup kalibrasi"
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            >
              <option value="ALL">Semua Lingkup ({{ unassignedAllCount }} job)</option>
              <option value="UNCLASSIFIED">Belum Diklasifikasi ({{ unclassifiedCount }} job)</option>
              <option v-for="sc in availableScopes" :key="sc" :value="sc">
                {{ sc }} — {{ SCOPE_LABELS[sc] || sc }}
              </option>
            </select>

            <select
              v-model="readinessFilter"
              aria-label="Filter kesiapan fisik alat"
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            >
              <option value="ALL">Semua Kesiapan (Tiba · Belum Tiba · Onsite)</option>
              <option value="READY">Siap Kerja (In-Lab Tiba + Onsite)</option>
              <option value="INLAB_PENDING">In-Lab · Belum Tiba</option>
              <option value="ONSITE">Onsite · Di Lokasi Klien</option>
            </select>
          </div>
        </div>

        <div class="p-3 overflow-y-auto space-y-2.5 flex-1">
          <div
            v-if="dropTargetId === 'BACKLOG' && draggingJob?.assigned_technician_id"
            class="rounded-xl border-2 border-dashed border-amber-400 bg-amber-50 p-3 text-center text-xs font-semibold text-amber-800"
          >
            Lepaskan di sini untuk mengembalikan job ke antrian backlog
          </div>

          <div v-if="loading && jobs.length === 0" class="py-10 text-center text-xs text-slate-500">
            Memuat daftar calibration job...
          </div>

          <div
            v-else-if="unassignedJobs.length === 0"
            class="py-10 px-4 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl"
          >
            🎉 Semua pekerjaan pada filter ini sudah ditugaskan ke teknisi!
            <div class="text-[11px] text-slate-400 mt-1">
              Anda bisa menarik kartu dari teknisi kembali ke kotak ini untuk melepas penugasan.
            </div>
          </div>

          <div
            v-for="job in unassignedJobs"
            :key="job.id"
            draggable="true"
            role="button"
            tabindex="0"
            class="group rounded-xl border border-slate-200 bg-white hover:border-slate-400 hover:shadow-sm p-3 transition-all cursor-pointer active:cursor-grabbing"
            :class="{
              'opacity-45 ring-2 ring-cyan-400': draggingJobId === job.id,
              'pointer-events-none opacity-60': busyItemId === job.id,
            }"
            @click="openJobModal(job)"
            @keydown.enter.prevent="openJobModal(job)"
            @dragstart="onDragStart($event, job)"
            @dragend="onDragEnd"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-slate-400 select-none text-xs" title="Drag ke teknisi">⠿</span>
                <span
                  v-if="job.lingkup_code"
                  class="px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[10px] font-bold"
                >
                  {{ job.lingkup_code }}
                </span>
                <span
                  v-else
                  class="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold"
                >
                  Belum Diklasifikasi
                </span>
                <span
                  class="px-1.5 py-0.5 rounded border text-[10px] font-bold"
                  :class="jobReadinessBadge(job).cls"
                >
                  {{ jobReadinessBadge(job).label }}
                </span>
                <span
                  v-if="job.fm_tk01_printed_at"
                  class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold"
                  title="Stiker/Kartu FM-TK-01 sudah dicetak"
                >
                  ✓ FM-TK-01
                </span>
              </div>

              <!-- Time-based Target Days Countdown -->
              <span
                class="px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0"
                :class="targetCountdownMeta(job.target_date).badgeClass"
              >
                {{ targetCountdownMeta(job.target_date).label }}
              </span>
            </div>

            <div class="font-semibold text-slate-900 text-xs mt-1.5 leading-snug group-hover:text-cyan-900">
              {{ job.instrument_name }}
            </div>

            <div class="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
              <span class="font-mono text-slate-700">{{ job.no_order }}</span>
              <span v-if="job.po_number">· {{ job.po_number }}</span>
              <span v-if="job.ik_code" class="text-cyan-800 font-medium">· {{ job.ik_code }}</span>
            </div>

            <div class="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[10px]">
              <span class="text-slate-500">
                Target: <b class="text-slate-700">{{ formatDateId(job.target_date) }}</b>
              </span>
              <span class="font-semibold text-cyan-700 group-hover:underline">
                Overview &amp; Assign →
              </span>
            </div>
          </div>
        </div>
      </aside>

      <!-- RIGHT AREA: 2-Column Grid of Technician Containers -->
      <section class="flex-1 w-full">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div
            v-for="tech in technicians"
            :key="tech.id"
            class="bg-white rounded-2xl border-2 transition-all flex flex-col min-h-[340px]"
            :class="
              dropTargetId === tech.id
                ? 'border-cyan-500 bg-cyan-50/40 ring-2 ring-cyan-200'
                : 'border-slate-200'
            "
            @dragover="onDragOver($event, tech.id)"
            @dragleave="onDragLeave(tech.id)"
            @drop="onDropToTech($event, tech)"
          >
            <!-- Technician Header + Job Count & Nearest Target -->
            <div class="p-4 border-b border-slate-100 space-y-2.5">
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <div
                    class="h-10 w-10 rounded-xl text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-xs"
                    :style="{ backgroundColor: tech.avatar_color || '#0f294a' }"
                  >
                    {{ initials(tech.full_name) }}
                  </div>
                  <div class="min-w-0">
                    <h3 class="text-sm font-bold text-slate-900 truncate">{{ tech.full_name }}</h3>
                    <div class="text-[11px] text-slate-500 truncate">
                      {{ tech.title_label || tech.ik_code || 'Teknisi Kalibrasi' }}
                    </div>
                  </div>
                </div>

                <span
                  class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0"
                  :class="techSummary(tech).badgeClass"
                >
                  {{ techSummary(tech).count }} job
                </span>
              </div>

              <!-- Competency Scope Pills (§6.2) -->
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-[10px] font-semibold text-slate-400 uppercase">Lingkup SK §6.2:</span>
                <span
                  v-for="sc in tech.lingkup_codes?.length ? tech.lingkup_codes : tech.lingkup_code ? [tech.lingkup_code] : []"
                  :key="sc"
                  class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-200 text-[10px] font-bold"
                >
                  {{ sc }} · {{ SCOPE_LABELS[sc] || sc }}
                </span>
              </div>

              <!-- Compact Load & Nearest Deadline Strip -->
              <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 text-slate-600">
                <span>
                  <span v-if="techSummary(tech).count > 0">
                    In-Lab: <b>{{ techSummary(tech).inlabCount }}</b>
                    <span v-if="techSummary(tech).onsiteCount > 0"> · On-Site: <b>{{ techSummary(tech).onsiteCount }}</b></span>
                  </span>
                  <span v-else class="text-slate-400">Belum ada beban aktif</span>
                </span>

                <div class="flex items-center gap-1.5 flex-wrap">
                  <span
                    v-if="techSummary(tech).revisionCount > 0"
                    class="px-2 py-0.5 rounded-full border border-amber-300 bg-amber-100 text-amber-950 text-[10px] font-bold"
                  >
                    ↩ {{ techSummary(tech).revisionCount }} sedang revisi
                  </span>
                  <span
                    v-if="techSummary(tech).nearestMeta"
                    class="px-2 py-0.5 rounded-full border text-[10px] font-bold"
                    :class="techSummary(tech).nearestMeta?.badgeClass"
                  >
                    Terdekat: {{ techSummary(tech).nearestMeta?.label }}
                  </span>
                </div>
              </div>
            </div>

            <!-- Drop Zone Hint when Dragging Over -->
            <div
              v-if="dropTargetId === tech.id && draggingJob"
              class="mx-3 mt-3 rounded-xl border-2 border-dashed border-cyan-400 bg-cyan-50 p-2.5 text-center text-xs font-semibold text-cyan-900"
            >
              Lepaskan di sini untuk menetapkan <b>Lingkup &amp; IK (§7.2)</b> ke {{ tech.full_name }}
            </div>

            <!-- Assigned Calibration Job Cards -->
            <div class="p-3 space-y-2 flex-1">
              <div
                v-if="jobsForTech(tech.id).length === 0"
                class="h-full min-h-[140px] rounded-xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-center p-4 text-xs text-slate-400"
              >
                <div class="font-semibold text-slate-500">Belum ada job ditugaskan</div>
                <div class="text-[11px] mt-0.5">Drag &amp; drop calibration job dari sidebar kiri ke kotak ini</div>
              </div>

              <div
                v-for="job in jobsForTech(tech.id)"
                :key="job.id"
                draggable="true"
                role="button"
                tabindex="0"
                class="rounded-xl border p-2.5 transition-all cursor-pointer active:cursor-grabbing"
                :class="[
                  job.ledger_stage === 'REVISION_REQUIRED'
                    ? 'border-amber-400 bg-amber-50/75 hover:bg-amber-50 hover:border-amber-500'
                    : 'border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300',
                  {
                    'opacity-45 ring-2 ring-cyan-400': draggingJobId === job.id,
                    'pointer-events-none opacity-60': busyItemId === job.id,
                  },
                ]"
                @click="openJobModal(job, tech)"
                @keydown.enter.prevent="openJobModal(job, tech)"
                @dragstart="onDragStart($event, job)"
                @dragend="onDragEnd"
              >
                <div class="flex items-start justify-between gap-2">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-slate-400 text-xs select-none">⠿</span>
                    <span
                      v-if="job.lingkup_code"
                      class="px-1.5 py-0.5 rounded bg-slate-800 text-white font-mono text-[10px] font-bold"
                    >
                      {{ job.lingkup_code }}
                    </span>
                    <span
                      v-if="job.ik_code"
                      class="px-1.5 py-0.5 rounded bg-cyan-50 text-cyan-900 border border-cyan-200 font-mono text-[10px] font-bold"
                    >
                      {{ job.ik_code }}
                    </span>
                    <span
                      class="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                      :class="
                        isJobCompetentForTech(job, tech)
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      "
                    >
                      {{ isJobCompetentForTech(job, tech) ? '✓ SK §6.2' : '⚠ Lintas SK' }}
                    </span>
                  </div>

                  <div class="flex items-center gap-1 shrink-0">
                    <span
                      class="px-2 py-0.5 rounded-full border text-[10px] font-bold"
                      :class="targetCountdownMeta(job.target_date).badgeClass"
                    >
                      {{ targetCountdownMeta(job.target_date).label }}
                    </span>
                    <button
                      type="button"
                      title="Kembalikan ke backlog"
                      class="h-5 w-5 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-700 flex items-center justify-center text-xs font-bold cursor-pointer"
                      @click.stop="unassignJob(job)"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <div class="font-semibold text-slate-900 text-xs mt-1.5 leading-snug">
                  {{ job.instrument_name }}
                </div>

                <div class="text-[10px] text-slate-500 mt-1 flex flex-wrap items-center justify-between gap-1">
                  <span class="font-mono">{{ job.no_order }} · {{ job.kan_status || 'KAN' }} · {{ job.location || 'INLAB' }}</span>
                  <span>Target: {{ formatDateId(job.target_date) }}</span>
                </div>

                <!-- Recorded Revision Status Callout inside Technician Card (§7.10) -->
                <div
                  v-if="job.ledger_stage === 'REVISION_REQUIRED'"
                  class="mt-2 rounded-lg border border-amber-300 bg-amber-100/80 px-2.5 py-1.5 text-[10.5px] text-amber-950 space-y-0.5"
                >
                  <div class="flex items-center justify-between gap-2 font-bold">
                    <span>↩ Sedang Revisi{{ job.revision_count ? ` (Ke-${job.revision_count})` : '' }}</span>
                    <span v-if="job.revision_requested_at" class="text-[9.5px] font-normal text-amber-800">
                      {{ formatDateTimeShort(job.revision_requested_at) }}
                    </span>
                  </div>
                  <div v-if="job.revision_notes" class="text-amber-900 leading-snug line-clamp-2">
                    "{{ job.revision_notes }}"
                  </div>
                  <div v-if="job.revision_requested_by" class="text-[9.5px] text-amber-800/90">
                    Diminta oleh: {{ job.revision_requested_by }}
                  </div>
                </div>

                <!-- Blind Google Sheet & Manager Approval Strip -->
                <div class="mt-2 pt-1.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span
                      v-if="job.ledger_stage === 'CERT_APPROVED'"
                      class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold"
                    >
                      ✓ APPROVED
                    </span>
                    <span
                      v-else-if="job.ledger_stage === 'SUBMITTED_FOR_QA'"
                      class="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold"
                    >
                      🔔 Siap Approve
                    </span>
                    <span
                      v-else-if="job.ledger_stage === 'REVISION_REQUIRED'"
                      class="px-1.5 py-0.5 rounded bg-amber-200/90 text-amber-950 border border-amber-400 font-bold"
                    >
                      ↩ Sedang Revisi{{ job.revision_count ? ` #${job.revision_count}` : '' }}
                    </span>

                    <a
                      v-if="job.final_pdf_url"
                      :href="job.final_pdf_url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                      @click.stop
                    >
                      📄 PDF Sertifikat ↗
                    </a>
                    <a
                      v-else-if="job.worksheet_spreadsheet_id"
                      :href="sheetUrl(job.worksheet_spreadsheet_id)"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold"
                      @click.stop
                    >
                      📄 Buka Sheet ↗
                    </a>
                    <button
                      v-else
                      type="button"
                      :disabled="provisioningItemId === job.id"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-50 hover:bg-cyan-100 text-cyan-900 border border-cyan-200 font-semibold cursor-pointer disabled:opacity-60"
                      @click.stop="provisionBlindWorksheet(job)"
                    >
                      {{ provisioningItemId === job.id ? '⏳ Membuat Sheet...' : '+ Buat Blind Sheet' }}
                    </button>

                    <button
                      v-if="job.ledger_stage === 'SUBMITTED_FOR_QA' || job.ledger_stage === 'PRE_AUDIT_PASSED'"
                      type="button"
                      :disabled="approvingItemId === job.id"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                      @click.stop="reviewAndPublishJob(job, 'APPROVE')"
                    >
                      {{ approvingItemId === job.id ? '⏳ Memproses...' : '✓ Approve' }}
                    </button>
                  </div>
                  <span class="text-slate-400 font-mono">Row #{{ job.sheet_row_number }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- JOB OVERVIEW & DESPATCH MODAL (ISO/IEC 17025 §7.2 Method + §6.2 Technician Assignment) -->
    <dialog
      ref="modalRef"
      class="w-[95vw] max-w-xl rounded-2xl border border-slate-200 p-0 shadow-2xl m-auto"
    >
      <form v-if="pendingJob" class="bg-white" @submit.prevent="confirmDespatchModal">
        <div class="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[11px] font-bold uppercase tracking-wide text-cyan-700">
                Overview Calibration Job · ISO/IEC 17025 §7.2 &amp; §6.2
              </span>
              <span
                class="px-2 py-0.5 rounded-full border text-[10px] font-bold"
                :class="targetCountdownMeta(pendingJob.target_date).badgeClass"
              >
                {{ targetCountdownMeta(pendingJob.target_date).label }}
              </span>
            </div>
            <h2 class="text-base font-bold text-slate-900 mt-1 leading-snug">
              {{ pendingJob.instrument_name }}
            </h2>
          </div>
          <button
            type="button"
            class="text-slate-400 hover:text-slate-700 font-bold text-sm cursor-pointer shrink-0"
            @click="closeModal"
          >
            ✕
          </button>
        </div>

        <div class="p-5 space-y-4 text-xs">
          <!-- Full Calibration Job Overview Grid -->
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3.5 grid grid-cols-2 gap-x-4 gap-y-2">
            <div>
              <div class="text-[10px] uppercase font-semibold text-slate-400">No Order / Baris</div>
              <div class="font-mono font-bold text-slate-900">
                {{ pendingJob.no_order }} <span class="text-slate-500 font-normal">(Row #{{ pendingJob.sheet_row_number }})</span>
              </div>
            </div>
            <div>
              <div class="text-[10px] uppercase font-semibold text-slate-400">No PO</div>
              <div class="font-mono font-semibold text-slate-800">{{ pendingJob.po_number || 'Tanpa PO' }}</div>
            </div>
            <div class="col-span-2">
              <div class="text-[10px] uppercase font-semibold text-slate-400">Pemesan / Nama Sertifikat</div>
              <div class="font-semibold text-slate-900">
                {{ pendingJob.po_company || '-' }}
                <span v-if="pendingJob.cert_company && pendingJob.cert_company !== pendingJob.po_company" class="text-slate-500 font-normal">
                  (Sertifikat: {{ pendingJob.cert_company }})
                </span>
              </div>
            </div>
            <div>
              <div class="text-[10px] uppercase font-semibold text-slate-400">Masuk Lab → Target Selesai</div>
              <div class="font-semibold text-slate-800">
                {{ formatDateId(pendingJob.lab_in_date) }} → <b>{{ formatDateId(pendingJob.target_date) }}</b>
              </div>
            </div>
            <div>
              <div class="text-[10px] uppercase font-semibold text-slate-400">Qty / Lokasi / Tahap</div>
              <div class="font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                <span>{{ pendingJob.qty ?? 1 }} {{ pendingJob.unit || 'Unit' }}</span>
                <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold" :class="jobReadinessBadge(pendingJob).cls">
                  {{ jobReadinessBadge(pendingJob).label }}
                </span>
                <span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">{{ pendingJob.ledger_stage }}</span>
              </div>
            </div>
            <div class="col-span-2 pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div class="text-[11px] text-slate-600">
                Kartu / Stiker FM-TK-01:
                <b :class="pendingJob.fm_tk01_printed_at ? 'text-emerald-700' : 'text-slate-500'">
                  {{ pendingJob.fm_tk01_printed_at ? `✓ Dicetak (${formatDateId(pendingJob.fm_tk01_printed_at)})` : 'Belum dicetak' }}
                </b>
              </div>
              <button
                type="button"
                class="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[11px] font-semibold cursor-pointer"
                @click="quickPrintFmTk01(pendingJob)"
              >
                🖨️ Cetak Stiker FM-TK-01
              </button>
            </div>
          </div>

          <!-- Soft-Warning Banner when INLAB job has not yet been confirmed arrived -->
          <div
            v-if="jobReadinessStatus(pendingJob) === 'INLAB_PENDING'"
            class="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900"
          >
            <div>
              <b>⚠ Alat In-Lab Belum Ditandai Tiba:</b> Anda tetap dapat melakukan pra-penugasan sekarang, atau konfirmasi kedatangan alat jika fisik sudah di lab.
            </div>
            <button
              type="button"
              :disabled="busyItemId === pendingJob.id"
              class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-300 text-white text-[11px] font-semibold cursor-pointer shrink-0"
              @click="quickMarkArrivedFromModal(pendingJob)"
            >
              ✓ Tandai Tiba Sekarang
            </button>
          </div>

          <!-- Technical Manager Decisions (§7.2 Scope & IK + §6.2 Technician) -->
          <div class="space-y-3 pt-1">
            <div class="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Keputusan Manager Teknik (Klasifikasi &amp; Penugasan)
            </div>

            <!-- 1. Lingkup Kalibrasi -->
            <div>
              <label for="m-lingkup" class="block font-bold text-slate-700 mb-1">
                1. Lingkup Kalibrasi <span class="text-rose-600">*</span>
              </label>
              <select
                id="m-lingkup"
                v-model="formLingkup"
                required
                class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                <option value="" disabled>— Pilih Lingkup Kalibrasi —</option>
                <option v-for="sc in ALL_SCOPES" :key="sc.code" :value="sc.code">
                  {{ sc.code }} — {{ sc.label }}
                </option>
              </select>
            </div>

            <!-- 2. Metode / IK -->
            <div>
              <label for="m-ik" class="block font-bold text-slate-700 mb-1">
                2. Instruksi Kerja / Metode Kalibrasi (IK) <span class="text-rose-600">*</span>
              </label>
              <select
                id="m-ik"
                v-model="formIkCode"
                :disabled="!formLingkup"
                required
                class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 disabled:bg-slate-100"
              >
                <option value="" disabled>— Pilih Metode / IK —</option>
                <option v-for="m in methodsForSelectedScope" :key="m.ik_code" :value="m.ik_code">
                  {{ m.ik_code }} — {{ m.title }}
                </option>
              </select>
              <div v-if="selectedMethod?.template_spreadsheet_id" class="mt-1 text-[11px] text-emerald-700 font-semibold">
                ✓ Template Google Sheet aktif tersedia untuk {{ selectedMethod.ik_code }}
              </div>
            </div>

            <!-- 3. Teknisi Pelaksana & Akreditasi -->
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div class="sm:col-span-2">
                <label for="m-tech" class="block font-bold text-slate-700 mb-1">
                  3. Tugaskan ke Teknisi (§6.2) <span class="text-rose-600">*</span>
                </label>
                <select
                  id="m-tech"
                  v-model="pendingTechId"
                  required
                  class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                >
                  <option value="" disabled>— Pilih Teknisi Pelaksana —</option>
                  <option v-for="t in technicians" :key="t.id" :value="t.id">
                    {{ t.full_name }} ({{ techSummary(t).count }} job · SK: {{ (t.lingkup_codes || []).join('/') }})
                  </option>
                </select>
              </div>

              <div>
                <label for="m-kan" class="block font-bold text-slate-700 mb-1">Akreditasi</label>
                <select
                  id="m-kan"
                  v-model="formKanStatus"
                  class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold"
                >
                  <option value="KAN">KAN</option>
                  <option value="NON KAN">NON KAN</option>
                </select>
              </div>
            </div>

            <!-- Live §6.2 Competency Guardrail Banner -->
            <div
              v-if="pendingTech && formIkCode"
              class="rounded-xl border px-3 py-2.5 text-xs font-medium"
              :class="
                modalCompetencyMatched
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              "
            >
              <span v-if="modalCompetencyMatched">
                <b>✓ Kompetensi SK §6.2 Cocok:</b> {{ pendingTech.full_name }} memiliki otorisasi aktif untuk <b>{{ formIkCode }}</b>.
              </span>
              <span v-else>
                <b>⚠ Peringatan Kompetensi §6.2:</b> <b>{{ formIkCode }}</b> di luar daftar SK utama {{ pendingTech.full_name }}
                (<code>{{ (pendingTech.authorized_ik_codes || []).join(', ') }}</code>). Penugasan tetap dapat disimpan dan akan ditandai di Audit Ledger.
              </span>
            </div>

            <!-- Blind Google Sheet Provisioning Control (§4.1) -->
            <div class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 space-y-1.5">
              <div v-if="pendingJob.worksheet_spreadsheet_id" class="flex flex-wrap items-center justify-between gap-2">
                <div class="text-xs text-slate-700">
                  <b class="text-emerald-800">✓ Blind Worksheet Google Sheet Aktif</b>
                  <div class="text-[11px] text-slate-500 font-mono truncate max-w-xs">
                    ID: {{ pendingJob.worksheet_spreadsheet_id }}
                  </div>
                </div>
                <div class="flex items-center gap-1.5">
                  <a
                    :href="sheetUrl(pendingJob.worksheet_spreadsheet_id)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                  >
                    Buka Sheet ↗
                  </a>
                </div>
              </div>
              <label v-else class="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  v-model="autoProvisionSheet"
                  type="checkbox"
                  class="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <span class="block font-bold text-slate-800">
                    Otomatis buat Blind Google Sheet, Share Editor &amp; kirim Email Tiket Kerja (n8n)
                  </span>
                  <span class="block text-[11px] text-slate-500">
                    Menyalin template IK lengkap (<code>worksheet data</code>, <code>ANALISA</code>, <code>cmc</code>) ke <code>07_Worksheet/&lt;Lingkup&gt;</code>, mengisi <code>No Order</code> + header <b>[BLIND]</b> (§4.1), share Editor &amp; kirim email ke teknisi.
                  </span>
                </span>
              </label>
            </div>

            <!-- Manager Teknik / QA Approval Panel (ISO/IEC 17025 §7.8 + Auto-Pooling Invoice) -->
            <div
              v-if="pendingJob.assigned_technician_id"
              class="rounded-xl border px-3.5 py-3 space-y-2"
              :class="
                pendingJob.ledger_stage === 'CERT_APPROVED'
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : pendingJob.ledger_stage === 'REVISION_REQUIRED'
                    ? 'border-amber-300 bg-amber-50/70'
                    : pendingJob.ledger_stage === 'SUBMITTED_FOR_QA'
                      ? 'border-indigo-300 bg-indigo-50/70'
                      : 'border-slate-200 bg-white'
              "
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                  Approval Pekerjaan Manager Teknik (§7.8)
                </div>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-900 text-white font-mono">
                  {{ pendingJob.ledger_stage }}
                </span>
              </div>

              <!-- Active Recorded Revision Banner (§7.10) -->
              <div
                v-if="pendingJob.ledger_stage === 'REVISION_REQUIRED'"
                class="rounded-lg border border-amber-300 bg-amber-100/80 px-3 py-2 text-xs text-amber-950 space-y-1"
              >
                <div class="flex flex-wrap items-center justify-between gap-2 font-bold">
                  <span>↩ Status: Sedang Revisi{{ pendingJob.revision_count ? ` (Revisi ke-${pendingJob.revision_count})` : '' }}</span>
                  <span v-if="pendingJob.revision_requested_at" class="text-[10.5px] font-normal text-amber-800">
                    {{ formatDateTimeShort(pendingJob.revision_requested_at) }}
                  </span>
                </div>
                <div v-if="pendingJob.revision_notes" class="text-[11.5px] text-amber-950 whitespace-pre-line">
                  {{ pendingJob.revision_notes }}
                </div>
                <div v-if="pendingJob.revision_requested_by" class="text-[10.5px] text-amber-800">
                  Diminta oleh: <b>{{ pendingJob.revision_requested_by }}</b>
                </div>
              </div>

              <div v-if="pendingJob.ledger_stage === 'CERT_APPROVED'" class="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <b class="text-emerald-800">✓ Pekerjaan Disetujui</b>
                  <div v-if="pendingJob.cert_no" class="font-mono text-[11px] text-slate-600">
                    No Sertifikat: {{ pendingJob.cert_no }}
                  </div>
                </div>
                <a
                  v-if="pendingJob.final_pdf_url"
                  :href="pendingJob.final_pdf_url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                >
                  📄 Buka Sertifikat PDF ↗
                </a>
              </div>

              <div v-else class="space-y-2.5">
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    :disabled="approvingItemId === pendingJob.id"
                    class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white text-xs font-semibold cursor-pointer"
                    @click="reviewAndPublishJob(pendingJob, 'APPROVE')"
                  >
                    {{ approvingItemId === pendingJob.id ? 'Memproses Approve & PDF...' : '✓ Approve & Terbitkan PDF (§7.8)' }}
                  </button>
                  <button
                    type="button"
                    :disabled="approvingItemId === pendingJob.id"
                    class="px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors"
                    :class="
                      showRevisionForm
                        ? 'border-amber-500 bg-amber-100 text-amber-950'
                        : 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                    "
                    @click="
                      showRevisionForm = !showRevisionForm;
                      revisionError = null;
                    "
                  >
                    {{ showRevisionForm ? '✕ Tutup Form Revisi' : '↩ Minta Revisi' }}
                  </button>
                </div>

                <!-- Mandatory Revision Notes Drawer (§7.10) -->
                <div
                  v-if="showRevisionForm"
                  class="rounded-xl border border-amber-300 bg-amber-50/80 p-3 space-y-2"
                >
                  <label for="m-revision-notes" class="block text-[11px] font-bold text-amber-950">
                    Alasan / Catatan Revisi untuk Teknisi (Wajib — ISO/IEC 17025 §7.10)
                    <span class="text-rose-600">*</span>
                  </label>
                  <textarea
                    id="m-revision-notes"
                    v-model="reviewNotes"
                    rows="3"
                    required
                    placeholder="Contoh: Ulangi pengukuran titik 100g (deviasi melebihi MPE), lengkapi suhu ruang pada sel AC7..."
                    class="w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400"
                    :class="revisionError ? 'border-rose-400 ring-1 ring-rose-300' : 'border-amber-300'"
                    @input="revisionError = null"
                  />
                  <div v-if="revisionError" class="text-[11px] font-semibold text-rose-700">
                    ⚠ {{ revisionError }}
                  </div>
                  <div class="text-[10.5px] text-amber-900/80">
                    Catatan ini dicatat permanen di Audit Ledger dan langsung dikirim via email (Mode Blind §4.1) beserta link Google Sheet ke teknisi pelaksana.
                  </div>
                  <div class="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      :disabled="!reviewNotes.trim() || approvingItemId === pendingJob.id"
                      class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-amber-300 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer"
                      @click="reviewAndPublishJob(pendingJob, 'REVISION')"
                    >
                      {{
                        approvingItemId === pendingJob.id
                          ? 'Mengirim Email Revisi...'
                          : '📧 Kirim Permintaan Revisi ke Teknisi'
                      }}
                    </button>
                    <button
                      type="button"
                      :disabled="approvingItemId === pendingJob.id"
                      class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                      @click="
                        showRevisionForm = false;
                        revisionError = null;
                      "
                    >
                      Batal
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <button
              v-if="pendingJob.assigned_technician_id"
              type="button"
              class="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-800 cursor-pointer"
              @click="unassignJob(pendingJob)"
            >
              Lepas ke Backlog
            </button>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
              @click="closeModal"
            >
              Tutup
            </button>
            <button
              type="submit"
              :disabled="submittingModal || !formLingkup || !formIkCode || !pendingTechId"
              class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold cursor-pointer"
            >
              {{
                submittingModal
                  ? provisioningItemId
                    ? 'Membuat Blind Sheet...'
                    : 'Menyimpan...'
                  : 'Simpan & Despatch'
              }}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  </div>
</template>
