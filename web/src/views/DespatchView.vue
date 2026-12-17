<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { formatDateId } from '@/lib/fmAdm02Print';
import type {
  DespatchJob,
  DespatchOrderSummary,
  TechnicianProfile,
} from '@/types/kalibrasi';

const technicians = ref<TechnicianProfile[]>([]);
const orders = ref<DespatchOrderSummary[]>([]);
const jobs = ref<DespatchJob[]>([]);

const selectedOrderNo = ref<string>('DAS26,0001');
const searchQuery = ref('');
const scopeFilter = ref<string>('ALL');

const loading = ref(false);
const busyItemId = ref<string | null>(null);
const error = ref<string | null>(null);
const toast = ref<string | null>(null);

// Drag & Drop state
const draggingJobId = ref<string | null>(null);
const dropTargetId = ref<string | 'BACKLOG' | null>(null);

let channel: RealtimeChannel | null = null;
let toastTimer: number | null = null;

const SCOPE_LABELS: Record<string, string> = {
  DM: 'Dimensi',
  GY: 'Gaya',
  KL: 'Kelistrikan',
  MS: 'Massa',
  SH: 'Suhu',
  PR: 'Tekanan',
  VL: 'Volumetrik',
  WF: 'Waktu/Frek',
};

function showToast(msg: string) {
  toast.value = msg;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = null;
  }, 4000);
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
      orders?: DespatchOrderSummary[];
      jobs?: DespatchJob[];
    };
    technicians.value = payload.technicians || [];
    orders.value = payload.orders || [];
    jobs.value = payload.jobs || [];

    // Fallback to ALL if default simulation order isn't present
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

const availableScopes = computed(() => {
  const set = new Set<string>();
  for (const j of jobs.value) {
    if (j.lingkup_code) set.add(j.lingkup_code);
  }
  return Array.from(set).sort();
});

const unassignedJobs = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return jobs.value.filter((j) => {
    if (j.assigned_technician_id) return false;
    if (scopeFilter.value !== 'ALL' && j.lingkup_code !== scopeFilter.value) return false;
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
    barClass:
      pct > 85
        ? 'bg-rose-500'
        : pct >= 60
          ? 'bg-amber-500'
          : 'bg-emerald-500',
    badgeClass:
      pct > 85
        ? 'bg-rose-100 text-rose-800 border-rose-200'
        : pct >= 60
          ? 'bg-amber-100 text-amber-800 border-amber-200'
          : 'bg-emerald-100 text-emerald-800 border-emerald-200',
  };
}

function isCompetencyMatched(job: DespatchJob, tech: TechnicianProfile): boolean {
  if (!job.lingkup_code) return true;
  if (tech.lingkup_codes && tech.lingkup_codes.length > 0) {
    return tech.lingkup_codes.includes(job.lingkup_code);
  }
  return tech.lingkup_code === job.lingkup_code;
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

async function onDropToTech(event: DragEvent, tech: TechnicianProfile) {
  event.preventDefault();
  const itemId = draggingJobId.value || event.dataTransfer?.getData('text/plain') || '';
  draggingJobId.value = null;
  dropTargetId.value = null;
  if (!itemId) return;
  await assignJob(itemId, tech.id);
}

async function onDropToBacklog(event: DragEvent) {
  event.preventDefault();
  const itemId = draggingJobId.value || event.dataTransfer?.getData('text/plain') || '';
  draggingJobId.value = null;
  dropTargetId.value = null;
  if (!itemId) return;
  await assignJob(itemId, null);
}

async function assignJob(itemId: string, techId: string | null) {
  const idx = jobs.value.findIndex((j) => j.id === itemId);
  if (idx === -1) return;
  const current = jobs.value[idx];
  if (current.assigned_technician_id === techId) return;

  const tech = techId ? technicians.value.find((t) => t.id === techId) || null : null;
  const prevSnapshot = { ...current };

  // Optimistic update
  jobs.value[idx] = {
    ...current,
    assigned_technician_id: tech ? tech.id : null,
    assigned_technician_name: tech ? tech.full_name : null,
    ledger_stage: tech
      ? current.ledger_stage === 'RECEIVED' || current.ledger_stage === 'ORDER_CREATED'
        ? 'ASSIGNED'
        : current.ledger_stage
      : current.ledger_stage === 'ASSIGNED'
        ? 'RECEIVED'
        : current.ledger_stage,
  };

  busyItemId.value = itemId;
  error.value = null;

  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_assign_calibration_item', {
      p_item_id: itemId,
      p_technician_id: techId,
    });
    if (rpcErr) throw rpcErr;
    const res = data as { audit_event_id?: number; competency_matched?: boolean };
    if (tech) {
      const warn = res.competency_matched === false ? ' (⚠ lintas lingkup SK §6.2)' : '';
      showToast(`✓ "${current.instrument_name}" ditugaskan ke ${tech.full_name}${warn} · Audit #${res.audit_event_id ?? '-'}`);
    } else {
      showToast(`↩ "${current.instrument_name}" dikembalikan ke Antrian Backlog · Audit #${res.audit_event_id ?? '-'}`);
    }
  } catch (err) {
    // Rollback on failure
    jobs.value[idx] = prevSnapshot;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busyItemId.value = null;
  }
}

async function resetAllInOrder() {
  const assigned = jobs.value.filter((j) => Boolean(j.assigned_technician_id));
  if (assigned.length === 0) return;
  for (const job of assigned) {
    await assignJob(job.id, null);
  }
  showToast(`Seluruh ${assigned.length} pekerjaan dikembalikan ke antrian kiri.`);
}
</script>

<template>
  <div class="space-y-5">
    <!-- Header & Order Selector -->
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div>
        <div class="flex items-center gap-2">
          <h1 class="text-xl font-bold text-slate-900">Despatch — Penugasan &amp; Beban Kerja Teknisi</h1>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-100 text-cyan-800 border border-cyan-200">
            Role: DESPATCHMENT · CP3
          </span>
        </div>
        <p class="text-xs text-slate-500 mt-0.5">
          Pecah item pekerjaan kalibrasi (dari FM-ADM-02) ke masing-masing teknisi dengan <b>Drag &amp; Drop</b>, lengkap dengan validasi kompetensi ISO/IEC 17025 (§6.2) &amp; monitor beban kerja harian.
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
        <div class="text-[11px] text-slate-500">Siap di-drag ke teknisi</div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-semibold text-emerald-600 uppercase">Sudah Di-Despatch</div>
        <div class="text-2xl font-bold text-emerald-700 mt-0.5">{{ boardStats.assigned }}</div>
        <div class="text-[11px] text-slate-500">Tercatat di Audit Ledger</div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 p-3">
        <div class="text-[11px] font-semibold text-cyan-700 uppercase">Teknisi Aktif (§6.2)</div>
        <div class="text-2xl font-bold text-slate-900 mt-0.5">{{ technicians.length }}</div>
        <div class="text-[11px] text-slate-500">Kapasitas 8 jam / hari / teknisi</div>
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
              <p class="text-[11px] text-slate-500">Tarik kartu ke teknisi di kanan →</p>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
              {{ unassignedJobs.length }} job
            </span>
          </div>

          <input
            v-model="searchQuery"
            type="search"
            placeholder="Cari alat, S/N, IK, atau PO..."
            class="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900/15"
          />

          <div class="flex flex-wrap gap-1">
            <button
              type="button"
              class="px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer"
              :class="
                scopeFilter === 'ALL'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              "
              @click="scopeFilter = 'ALL'"
            >
              Semua
            </button>
            <button
              v-for="sc in availableScopes"
              :key="sc"
              type="button"
              class="px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer"
              :class="
                scopeFilter === sc
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              "
              @click="scopeFilter = sc"
            >
              {{ sc }}
            </button>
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
                @change="assignJob(job.id, ($event.target as HTMLSelectElement).value || null)"
              >
                <option value="" disabled>Assign cepat…</option>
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
                ? draggingJob && isCompetencyMatched(draggingJob, tech)
                  ? 'border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-200'
                  : 'border-amber-500 bg-amber-50/40 ring-2 ring-amber-200'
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
              class="mx-3 mt-3 rounded-xl border-2 border-dashed p-2.5 text-center text-xs font-semibold"
              :class="
                isCompetencyMatched(draggingJob, tech)
                  ? 'border-emerald-400 bg-emerald-50 text-emerald-800'
                  : 'border-amber-400 bg-amber-50 text-amber-800'
              "
            >
              <span v-if="isCompetencyMatched(draggingJob, tech)">
                ✓ Lepaskan untuk menugaskan ke {{ tech.full_name }} (Kompetensi SK §6.2 cocok)
              </span>
              <span v-else>
                ⚠ Lingkup {{ draggingJob.lingkup_code }} di luar SK utama {{ tech.full_name }} — tetap bisa ditugaskan (dicatat di Audit Ledger)
              </span>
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
                      class="px-1.5 py-0.5 rounded border text-[10px] font-bold"
                      :class="priorityClass(job.priority)"
                    >
                      {{ job.priority }}
                    </span>
                    <span
                      class="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                      :class="
                        isCompetencyMatched(job, tech)
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      "
                    >
                      {{ isCompetencyMatched(job, tech) ? '✓ SK §6.2' : '⚠ Lintas SK' }}
                    </span>
                  </div>

                  <div class="flex items-center gap-1.5 shrink-0">
                    <span class="text-[11px] font-mono font-bold text-slate-700">{{ job.estimated_hours }}j</span>
                    <button
                      type="button"
                      title="Kembalikan ke backlog"
                      class="h-5 w-5 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-700 flex items-center justify-center text-xs font-bold cursor-pointer"
                      @click="assignJob(job.id, null)"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <div class="font-semibold text-slate-900 text-xs mt-1 leading-snug">
                  {{ job.instrument_name }}
                </div>

                <div class="text-[10px] text-slate-500 mt-1 flex flex-wrap items-center justify-between gap-1">
                  <span class="font-mono">{{ job.no_order }} · {{ job.ik_code || job.lab }}</span>
                  <span>Target: {{ formatDateId(job.target_date) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
