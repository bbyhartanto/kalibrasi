<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { formatDateId } from '@/lib/fmAdm02Print';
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

const selectedOrderNo = ref<string>('DAS26,0001');
const searchQuery = ref('');
const scopeFilter = ref<string>('ALL');

const loading = ref(false);
const busyItemId = ref<string | null>(null);
const submittingModal = ref(false);
const error = ref<string | null>(null);
const toast = ref<string | null>(null);

// Drag & Drop state
const draggingJobId = ref<string | null>(null);
const dropTargetId = ref<string | 'BACKLOG' | null>(null);

// Flow A Drop-Confirmation Modal state (ISO/IEC 17025 §7.2 Method + §6.2 Competency)
const modalRef = ref<HTMLDialogElement | null>(null);
const pendingJob = ref<DespatchJob | null>(null);
const pendingTechId = ref<string>('');
const formLingkup = ref<string>('');
const formIkCode = ref<string>('');
const formKanStatus = ref<'KAN' | 'NON KAN'>('KAN');
const formEstimatedHours = ref<number>(2.0);
const formPriority = ref<'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'>('NORMAL');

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

// Auto-update IK & defaults when Lingkup changes in modal
watch(formLingkup, (nextScope) => {
  if (!nextScope) return;
  const matching = methods.value.filter((m) => m.lingkup_code === nextScope);
  if (matching.length > 0 && !matching.some((m) => m.ik_code === formIkCode.value)) {
    formIkCode.value = matching[0].ik_code;
    formEstimatedHours.value = Number(matching[0].default_hours || 2.0);
    formKanStatus.value = matching[0].kan_accredited ? 'KAN' : 'NON KAN';
  }
});

// Auto-update default hours & KAN status when IK changes in modal
watch(formIkCode, (nextIk) => {
  const m = methods.value.find((x) => x.ik_code === nextIk);
  if (m) {
    formEstimatedHours.value = Number(m.default_hours || 2.0);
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

const modalProjectedLoad = computed(() => {
  if (!pendingTech.value || !pendingJob.value) return null;
  const current = techLoad(pendingTech.value);
  const alreadyHere = pendingJob.value.assigned_technician_id === pendingTech.value.id;
  const prevHours = alreadyHere ? Number(pendingJob.value.estimated_hours || 0) : 0;
  const nextHours = Number((current.hours - prevHours + Number(formEstimatedHours.value || 0)).toFixed(1));
  const nextPct = current.capacity > 0 ? Math.round((nextHours / current.capacity) * 100) : 0;
  return {
    currentHours: current.hours,
    nextHours,
    capacity: current.capacity,
    nextPct,
  };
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

const unassignedJobs = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return jobs.value.filter((j) => {
    if (j.assigned_technician_id) return false;
    if (scopeFilter.value === 'UNCLASSIFIED' && j.lingkup_code && j.ik_code) return false;
    if (scopeFilter.value !== 'ALL' && scopeFilter.value !== 'UNCLASSIFIED' && j.lingkup_code !== scopeFilter.value) {
      return false;
    }
    if (!q) return true;
    return [j.instrument_name, j.no_order, j.po_number, j.ik_code, j.lab, j.lingkup_code]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
});

function jobsForTech(techId: string): DespatchJob[] {
  return jobs.value.filter((j) => j.assigned_technician_id === techId);
}

function techLoad(tech: TechnicianProfile) {
  const list = jobsForTech(tech.id);
  const hours = list.reduce((acc, j) => acc + Number(j.estimated_hours || 0), 0);
  const cap = Number(tech.daily_capacity_hours || 8);
  const pct = cap > 0 ? Math.round((hours / cap) * 100) : 0;
  return {
    count: list.length,
    hours: Number(hours.toFixed(1)),
    capacity: cap,
    pct,
    barClass: pct > 85 ? 'bg-rose-500' : pct >= 60 ? 'bg-amber-500' : 'bg-emerald-500',
    badgeClass:
      pct > 85
        ? 'bg-rose-100 text-rose-800 border-rose-200'
        : pct >= 60
          ? 'bg-amber-100 text-amber-800 border-amber-200'
          : 'bg-emerald-100 text-emerald-800 border-emerald-200',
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
  const totalHours = jobs.value.reduce((acc, j) => acc + Number(j.estimated_hours || 0), 0);
  return {
    total,
    assigned,
    unassigned,
    totalHours: Number(totalHours.toFixed(1)),
  };
});

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

function priorityClass(p: string): string {
  if (p === 'URGENT') return 'bg-rose-100 text-rose-800 border-rose-200';
  if (p === 'HIGH') return 'bg-amber-100 text-amber-800 border-amber-200';
  if (p === 'LOW') return 'bg-slate-100 text-slate-600 border-slate-200';
  return 'bg-sky-50 text-sky-800 border-sky-200';
}

// Open Flow A Modal (pre-fills technician + smart default scope/IK)
function openDespatchModal(job: DespatchJob, tech: TechnicianProfile) {
  pendingJob.value = job;
  pendingTechId.value = tech.id;

  const defaultScope =
    job.lingkup_code ||
    (tech.lingkup_codes && tech.lingkup_codes[0]) ||
    tech.lingkup_code ||
    'MS';

  formLingkup.value = defaultScope;

  const scopeMethods = methods.value.filter((m) => m.lingkup_code === defaultScope);
  const existingIkValid = job.ik_code && methods.value.some((m) => m.ik_code === job.ik_code);

  formIkCode.value = existingIkValid
    ? (job.ik_code as string)
    : scopeMethods[0]?.ik_code || methods.value[0]?.ik_code || '';

  const chosen = methods.value.find((m) => m.ik_code === formIkCode.value);
  formKanStatus.value =
    (job.kan_status || '').toUpperCase() === 'NON KAN'
      ? 'NON KAN'
      : chosen && !chosen.kan_accredited
        ? 'NON KAN'
        : 'KAN';

  formEstimatedHours.value = Number(job.estimated_hours || chosen?.default_hours || 2.0);
  formPriority.value = job.priority || 'NORMAL';

  modalRef.value?.showModal();
}

function closeModal() {
  modalRef.value?.close();
  pendingJob.value = null;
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
      p_estimated_hours: Number(formEstimatedHours.value || 2.0),
      p_priority: formPriority.value,
    });
    if (rpcErr) throw rpcErr;

    const res = data as {
      lingkup_code?: string;
      lab?: string;
      ik_code?: string;
      kan_status?: string;
      estimated_hours?: number;
      priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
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
        estimated_hours: Number(res.estimated_hours ?? formEstimatedHours.value),
        priority: res.priority || formPriority.value,
        assigned_technician_id: tech.id,
        assigned_technician_name: tech.full_name,
        ledger_stage: res.ledger_stage || 'ASSIGNED',
      };
    }

    const warn = res.competency_matched === false ? ' (⚠ di luar SK §6.2)' : '';
    showToast(
      `✓ "${job.instrument_name}" ditetapkan [${formLingkup.value} · ${formIkCode.value}] → ${tech.full_name}${warn} · Audit #${res.audit_event_id ?? '-'}`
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
  // Flow A: always open quick confirmation modal so Technical Manager sets/verifies Scope + IK (§7.2)
  openDespatchModal(job, tech);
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

function handleQuickAssign(job: DespatchJob, techId: string) {
  const tech = technicians.value.find((t) => t.id === techId);
  if (!tech) return;
  openDespatchModal(job, tech);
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
          Tarik (<b>Drag &amp; Drop</b>) pekerjaan dari antrian kiri ke teknisi di kanan → Manager Teknik menetapkan <b>Lingkup &amp; Metode IK</b> langsung di jendela konfirmasi, lengkap dengan validasi SK &amp; beban kerja teknisi.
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

    <!-- Compact KPI Bar -->
    <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-semibold text-slate-500 uppercase">Total Calibration Jobs</div>
        <div class="text-2xl font-bold text-slate-900 mt-0.5">{{ boardStats.total }}</div>
        <div class="text-[11px] text-slate-500">Estimasi total {{ boardStats.totalHours }} jam</div>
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
              <p class="text-[11px] text-slate-500">Drag ke teknisi → pilih Lingkup &amp; IK</p>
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
            class="group rounded-xl border border-slate-200 bg-white hover:border-slate-400 hover:shadow-sm p-3 transition-all cursor-grab active:cursor-grabbing"
            :class="{
              'opacity-45 ring-2 ring-cyan-400': draggingJobId === job.id,
              'pointer-events-none opacity-60': busyItemId === job.id,
            }"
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
                  :class="priorityClass(job.priority)"
                >
                  {{ job.priority }}
                </span>
                <span
                  v-if="job.location"
                  class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium"
                >
                  {{ job.location }}
                </span>
              </div>
              <span class="text-[11px] font-mono font-bold text-slate-700 shrink-0">
                {{ job.estimated_hours }}j
              </span>
            </div>

            <div class="font-semibold text-slate-900 text-xs mt-1.5 leading-snug">
              {{ job.instrument_name }}
            </div>

            <div class="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
              <span class="font-mono text-slate-700">{{ job.no_order }}</span>
              <span v-if="job.po_number">· {{ job.po_number }}</span>
              <span v-if="job.ik_code" class="text-cyan-800 font-medium">· {{ job.ik_code }}</span>
              <span v-else class="italic text-slate-400">· IK dipilih saat drop</span>
            </div>

            <div class="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
              <span class="text-[10px] text-slate-500">
                Target: <b>{{ formatDateId(job.target_date) }}</b>
              </span>

              <!-- Accessible / touch fallback dropdown -->
              <select
                aria-label="Pilih teknisi untuk penugasan cepat"
                class="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                value=""
                @change="handleQuickAssign(job, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''"
              >
                <option value="" disabled>Tentukan IK &amp; Assign…</option>
                <option v-for="t in technicians" :key="t.id" :value="t.id">
                  {{ t.full_name }} ({{ (t.lingkup_codes || []).join('/') }})
                </option>
              </select>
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
            <!-- Technician Header + Load Meter -->
            <div class="p-4 border-b border-slate-100 space-y-3">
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
                  class="px-2 py-0.5 rounded-full text-[11px] font-bold border shrink-0"
                  :class="techLoad(tech).badgeClass"
                >
                  {{ techLoad(tech).count }} job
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

              <!-- Workload Progress Bar -->
              <div class="space-y-1">
                <div class="flex items-center justify-between text-[11px]">
                  <span class="text-slate-600 font-medium">Beban Kerja Harian</span>
                  <span class="font-mono font-bold text-slate-800">
                    {{ techLoad(tech).hours }} / {{ techLoad(tech).capacity }} jam ({{ techLoad(tech).pct }}%)
                  </span>
                </div>
                <div class="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    class="h-full rounded-full transition-all duration-300"
                    :class="techLoad(tech).barClass"
                    :style="{ width: `${Math.min(techLoad(tech).pct, 100)}%` }"
                  />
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
                class="rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300 p-2.5 transition-all cursor-grab active:cursor-grabbing"
                :class="{
                  'opacity-45 ring-2 ring-cyan-400': draggingJobId === job.id,
                  'pointer-events-none opacity-60': busyItemId === job.id,
                }"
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
                      class="px-1.5 py-0.5 rounded border text-[10px] font-bold"
                      :class="priorityClass(job.priority)"
                    >
                      {{ job.priority }}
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
                    <span class="text-[11px] font-mono font-bold text-slate-700">{{ job.estimated_hours }}j</span>
                    <button
                      type="button"
                      title="Ubah Lingkup / IK"
                      class="h-5 px-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 text-[10px] font-semibold cursor-pointer"
                      @click="openDespatchModal(job, tech)"
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      title="Kembalikan ke backlog"
                      class="h-5 w-5 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-700 flex items-center justify-center text-xs font-bold cursor-pointer"
                      @click="unassignJob(job)"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <div class="font-semibold text-slate-900 text-xs mt-1 leading-snug">
                  {{ job.instrument_name }}
                </div>

                <div class="text-[10px] text-slate-500 mt-1 flex flex-wrap items-center justify-between gap-1">
                  <span class="font-mono">{{ job.no_order }} · {{ job.kan_status || 'KAN' }} · {{ job.location || 'INLAB' }}</span>
                  <span>Target: {{ formatDateId(job.target_date) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- FLOW A MODAL: Technical Manager Confirms Scope + IK (§7.2) + Competency (§6.2) on Drop -->
    <dialog
      ref="modalRef"
      class="w-[95vw] max-w-lg rounded-2xl border border-slate-200 p-0 shadow-2xl m-auto"
    >
      <form v-if="pendingJob" class="bg-white" @submit.prevent="confirmDespatchModal">
        <div class="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div>
            <div class="text-[11px] font-bold uppercase tracking-wide text-cyan-700">
              Konfirmasi Manager Teknik · ISO/IEC 17025 §7.2 &amp; §6.2
            </div>
            <h2 class="text-base font-bold text-slate-900 mt-0.5">
              Tetapkan Lingkup, Metode IK &amp; Penugasan
            </h2>
          </div>
          <button
            type="button"
            class="text-slate-400 hover:text-slate-700 font-bold text-sm cursor-pointer"
            @click="closeModal"
          >
            ✕
          </button>
        </div>

        <div class="p-5 space-y-4 text-xs">
          <!-- Selected Job Summary -->
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
            <div class="text-[11px] text-slate-500 font-mono">
              {{ pendingJob.no_order }} · {{ pendingJob.po_number || 'Tanpa PO' }} · {{ pendingJob.location || 'INLAB' }}
            </div>
            <div class="text-sm font-bold text-slate-900">{{ pendingJob.instrument_name }}</div>
            <div class="text-[11px] text-slate-500">
              Pelanggan: {{ pendingJob.po_company || pendingJob.cert_company || '-' }} · Target: <b>{{ formatDateId(pendingJob.target_date) }}</b>
            </div>
          </div>

          <!-- Target Technician Selector + Projected Load -->
          <div>
            <label for="m-tech" class="block font-bold text-slate-700 mb-1">Teknisi Pelaksana</label>
            <select
              id="m-tech"
              v-model="pendingTechId"
              required
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              <option v-for="t in technicians" :key="t.id" :value="t.id">
                {{ t.full_name }} — SK: {{ (t.lingkup_codes || []).join(', ') }} ({{ techLoad(t).hours }}/{{ techLoad(t).capacity }}j)
              </option>
            </select>
            <div v-if="modalProjectedLoad" class="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
              <span>Proyeksi beban kerja harian:</span>
              <span
                class="font-mono font-bold"
                :class="modalProjectedLoad.nextPct > 85 ? 'text-rose-700' : 'text-slate-800'"
              >
                {{ modalProjectedLoad.currentHours }}j → {{ modalProjectedLoad.nextHours }} / {{ modalProjectedLoad.capacity }} jam ({{ modalProjectedLoad.nextPct }}%)
              </span>
            </div>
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
              <option v-for="sc in ALL_SCOPES" :key="sc.code" :value="sc.code">
                {{ sc.code }} — {{ sc.label }}
              </option>
            </select>
          </div>

          <!-- 2. Metode / IK (Filtered by Scope from Master IK) -->
          <div>
            <label for="m-ik" class="block font-bold text-slate-700 mb-1">
              2. Instruksi Kerja / Metode Kalibrasi (IK) <span class="text-rose-600">*</span>
            </label>
            <select
              id="m-ik"
              v-model="formIkCode"
              required
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              <option v-for="m in methodsForSelectedScope" :key="m.ik_code" :value="m.ik_code">
                {{ m.ik_code }} — {{ m.title }} ({{ m.default_hours }}j)
              </option>
            </select>
            <div v-if="selectedMethod?.template_spreadsheet_id" class="mt-1 text-[11px] text-emerald-700 font-semibold">
              ✓ Template Google Sheet aktif tersedia untuk {{ selectedMethod.ik_code }} (siap auto-generate)
            </div>
          </div>

          <!-- Live §6.2 Competency Guardrail Banner -->
          <div
            class="rounded-xl border px-3 py-2.5 text-xs font-medium"
            :class="
              modalCompetencyMatched
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-300 text-amber-900'
            "
          >
            <span v-if="modalCompetencyMatched">
              <b>✓ Kompetensi SK §6.2 Cocok:</b> {{ pendingTech?.full_name }} memiliki otorisasi aktif untuk <b>{{ formIkCode }}</b>.
            </span>
            <span v-else>
              <b>⚠ Peringatan Kompetensi §6.2:</b> <b>{{ formIkCode }}</b> berada di luar daftar SK utama {{ pendingTech?.full_name }}
              (<code>{{ (pendingTech?.authorized_ik_codes || []).join(', ') }}</code>). Penugasan tetap dapat dilanjutkan namun akan ditandai di Audit Ledger.
            </span>
          </div>

          <!-- 3. KAN Status, Priority, & Estimated Hours -->
          <div class="grid grid-cols-3 gap-2.5">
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
            <div>
              <label for="m-prio" class="block font-bold text-slate-700 mb-1">Prioritas</label>
              <select
                id="m-prio"
                v-model="formPriority"
                class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold"
              >
                <option value="URGENT">URGENT</option>
                <option value="HIGH">HIGH</option>
                <option value="NORMAL">NORMAL</option>
                <option value="LOW">LOW</option>
              </select>
            </div>
            <div>
              <label for="m-hours" class="block font-bold text-slate-700 mb-1">Estimasi (Jam)</label>
              <input
                id="m-hours"
                v-model.number="formEstimatedHours"
                type="number"
                min="0.5"
                max="24"
                step="0.5"
                required
                class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono font-semibold"
              />
            </div>
          </div>
        </div>

        <div class="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
            @click="closeModal"
          >
            Batal
          </button>
          <button
            type="submit"
            :disabled="submittingModal || !formLingkup || !formIkCode"
            class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold cursor-pointer"
          >
            {{ submittingModal ? 'Menyimpan...' : 'Konfirmasi & Despatch' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
