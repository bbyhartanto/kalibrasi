<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useAuthStore } from '@/stores/auth';
import { supabase } from '@/lib/supabase';
import {
  buildFmTk01BatchHtml,
  formatDateId,
  type FmTk01Format,
} from '@/lib/fmAdm02Print';
import type { ReceivingJob } from '@/types/kalibrasi';

type ReadinessTab =
  | 'ALL'
  | 'INLAB_PENDING'
  | 'INLAB_RECEIVED'
  | 'ONSITE_READY'
  | 'UNPRINTED';

const auth = useAuthStore();

const jobs = ref<ReceivingJob[]>([]);
const loading = ref(false);
const busy = ref(false);
const includeDone = ref(false);
const activeTab = ref<ReadinessTab>('ALL');
const orderFilter = ref<string>('ALL');
const search = ref('');

const selectedIds = ref<Record<string, boolean>>({});
const blindMode = ref(true);
const printFormat = ref<FmTk01Format>('sticker_a4');

const toast = ref<string | null>(null);
const error = ref<string | null>(null);

// Detailed ISO 17025 §7.4 Inspection Modal
const inspectDialog = ref<HTMLDialogElement | null>(null);
const inspectTargetIds = ref<string[]>([]);
const inspectCondition = ref<'OK' | 'NOTE' | 'DAMAGED'>('OK');
const physicalOk = ref(true);
const functionOk = ref(true);
const sdmOk = ref(true);
const stdOk = ref(true);
const sealCondition = ref('Baik / Utuh');
const accessoriesNotes = ref('');

let channel: RealtimeChannel | null = null;
let toastTimer: number | null = null;

const canConfirmArrival = computed(
  () => Boolean(auth.role && auth.role !== 'TECHNICIAN')
);

function showToast(msg: string) {
  toast.value = msg;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = null;
  }, 4500);
}

async function fetchJobs(silent = false) {
  if (!silent) loading.value = true;
  error.value = null;
  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_get_receiving_jobs', {
      p_include_done: includeDone.value,
    });
    if (rpcErr) throw rpcErr;
    const payload = data as { jobs?: ReceivingJob[] };
    jobs.value = payload.jobs || [];

    // Drop stale selections for items no longer in list
    const valid = new Set(jobs.value.map((j) => j.id));
    const nextSel: Record<string, boolean> = {};
    for (const [id, checked] of Object.entries(selectedIds.value)) {
      if (checked && valid.has(id)) nextSel[id] = true;
    }
    selectedIds.value = nextSel;
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void fetchJobs();
  channel = supabase
    .channel('kalibrasi-receiving-jobs')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'calibration_order_items' },
      () => {
        void fetchJobs(true);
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

const distinctOrders = computed(() => {
  const map = new Map<string, { no_order: string; company: string; count: number }>();
  for (const j of jobs.value) {
    const cur = map.get(j.no_order);
    if (cur) {
      cur.count += 1;
    } else {
      map.set(j.no_order, {
        no_order: j.no_order,
        company: j.po_company || j.cert_company || '',
        count: 1,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    b.no_order.localeCompare(a.no_order, 'en', { numeric: true })
  );
});

const stats = computed(() => {
  const all = jobs.value;
  return {
    total: all.length,
    inlabPending: all.filter((j) => j.readiness_status === 'INLAB_PENDING').length,
    inlabReceived: all.filter((j) => j.readiness_status === 'INLAB_RECEIVED').length,
    onsiteReady: all.filter((j) => j.readiness_status === 'ONSITE_READY').length,
    unprinted: all.filter((j) => !j.fm_tk01_printed_at).length,
  };
});

const filteredJobs = computed(() => {
  const q = search.value.trim().toLowerCase();
  return jobs.value.filter((j) => {
    if (orderFilter.value !== 'ALL' && j.no_order !== orderFilter.value) return false;
    if (activeTab.value === 'INLAB_PENDING' && j.readiness_status !== 'INLAB_PENDING') return false;
    if (activeTab.value === 'INLAB_RECEIVED' && j.readiness_status !== 'INLAB_RECEIVED') return false;
    if (activeTab.value === 'ONSITE_READY' && j.readiness_status !== 'ONSITE_READY') return false;
    if (activeTab.value === 'UNPRINTED' && Boolean(j.fm_tk01_printed_at)) return false;

    if (!q) return true;
    const hay = [
      j.no_order,
      j.po_number,
      j.po_company,
      j.cert_company,
      j.instrument_name,
      j.lingkup_code,
      j.lab,
      j.location,
      j.ik_code,
      j.assigned_technician_name,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
});

const selectedJobs = computed(() =>
  jobs.value.filter((j) => Boolean(selectedIds.value[j.id]))
);

const selectedInlabPending = computed(() =>
  selectedJobs.value.filter((j) => j.readiness_status === 'INLAB_PENDING')
);

const allFilteredSelected = computed(() => {
  if (filteredJobs.value.length === 0) return false;
  return filteredJobs.value.every((j) => Boolean(selectedIds.value[j.id]));
});

function toggleSelectAllVisible() {
  const next = { ...selectedIds.value };
  const targetVal = !allFilteredSelected.value;
  for (const j of filteredJobs.value) {
    if (targetVal) {
      next[j.id] = true;
    } else {
      delete next[j.id];
    }
  }
  selectedIds.value = next;
}

function toggleSelectOne(id: string) {
  const next = { ...selectedIds.value };
  if (next[id]) delete next[id];
  else next[id] = true;
  selectedIds.value = next;
}

function clearSelection() {
  selectedIds.value = {};
}

async function quickConfirmArrival(itemIds: string[]) {
  if (!canConfirmArrival.value || itemIds.length === 0) return;
  busy.value = true;
  error.value = null;
  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_confirm_items_received', {
      p_item_ids: itemIds,
      p_condition: 'OK',
      p_notes: null,
      p_physical_ok: true,
      p_function_ok: true,
      p_sdm_ok: true,
      p_std_ok: true,
      p_seal_condition: 'Baik / Utuh',
      p_undo: false,
    });
    if (rpcErr) throw rpcErr;
    const res = data as { updated_count?: number; audit_event_id?: number };
    showToast(
      `✓ ${res.updated_count ?? itemIds.length} alat ditandai Tiba di Lab (Kondisi OK · §7.4) · Audit #${res.audit_event_id ?? '-'}`
    );
    clearSelection();
    await fetchJobs(true);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

async function revertArrival(itemIds: string[]) {
  if (!canConfirmArrival.value || itemIds.length === 0) return;
  busy.value = true;
  error.value = null;
  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_confirm_items_received', {
      p_item_ids: itemIds,
      p_undo: true,
    });
    if (rpcErr) throw rpcErr;
    const res = data as { updated_count?: number };
    showToast(`↩ Status kedatangan untuk ${res.updated_count ?? itemIds.length} alat dikembalikan ke Menunggu Tiba.`);
    await fetchJobs(true);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

function openInspectModal(itemIds: string[]) {
  if (!canConfirmArrival.value || itemIds.length === 0) return;
  inspectTargetIds.value = itemIds;
  const first = jobs.value.find((j) => j.id === itemIds[0]);
  inspectCondition.value = first?.receiving_condition || 'OK';
  physicalOk.value = inspectCondition.value !== 'DAMAGED';
  functionOk.value = inspectCondition.value !== 'DAMAGED';
  sdmOk.value = true;
  stdOk.value = true;
  sealCondition.value = 'Baik / Utuh';
  accessoriesNotes.value = first?.receiving_notes || '';
  inspectDialog.value?.showModal();
}

function closeInspectModal() {
  inspectDialog.value?.close();
}

async function submitInspectionModal() {
  if (inspectTargetIds.value.length === 0) return;
  busy.value = true;
  error.value = null;
  try {
    const { data, error: rpcErr } = await supabase.rpc('rpc_confirm_items_received', {
      p_item_ids: inspectTargetIds.value,
      p_condition: inspectCondition.value,
      p_notes: accessoriesNotes.value.trim() || null,
      p_physical_ok: physicalOk.value,
      p_function_ok: functionOk.value,
      p_sdm_ok: sdmOk.value,
      p_std_ok: stdOk.value,
      p_seal_condition: sealCondition.value.trim() || 'Baik / Utuh',
      p_undo: false,
    });
    if (rpcErr) throw rpcErr;
    const res = data as { updated_count?: number; audit_event_id?: number };
    closeInspectModal();
    clearSelection();
    showToast(
      `✓ Acceptance Test (§7.4) tersimpan untuk ${res.updated_count ?? inspectTargetIds.value.length} alat · Audit #${res.audit_event_id ?? '-'}`
    );
    await fetchJobs(true);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

async function printJobsFmTk01(targetJobs: ReceivingJob[]) {
  if (targetJobs.length === 0) return;
  const effectiveBlind = auth.role === 'TECHNICIAN' ? true : blindMode.value;
  const html = buildFmTk01BatchHtml(targetJobs, effectiveBlind, printFormat.value);

  const win = window.open('', '_blank');
  if (!win) {
    error.value = 'Popup diblokir browser. Izinkan popup untuk mencetak stiker/kartu FM-TK-01.';
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);

  const ids = targetJobs.map((j) => j.id);
  const { error: markErr } = await supabase.rpc('rpc_mark_fm_tk01_printed', {
    p_item_ids: ids,
  });
  if (!markErr) {
    showToast(`🖨️ ${targetJobs.length} label FM-TK-01 dicetak & tercatat di Ledger.`);
    await fetchJobs(true);
  }
}

function readinessBadge(job: ReceivingJob): { label: string; cls: string } {
  if (job.readiness_status === 'ONSITE_READY') {
    return {
      label: '🔵 Onsite · Siap Jadwal',
      cls: 'bg-sky-50 text-sky-800 border-sky-200',
    };
  }
  if (job.readiness_status === 'INLAB_RECEIVED') {
    if (job.receiving_condition === 'DAMAGED') {
      return {
        label: '⚠ Tiba · Ada Kerusakan',
        cls: 'bg-rose-50 text-rose-800 border-rose-200',
      };
    }
    if (job.receiving_condition === 'NOTE') {
      return {
        label: '🟢 Tiba · Ada Catatan',
        cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    }
    return {
      label: '🟢 Tiba di Lab',
      cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  return {
    label: '🟡 Menunggu Alat Tiba',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  };
}
</script>

<template>
  <div class="space-y-5">
    <!-- Header -->
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-bold text-slate-900">Penerimaan Alat &amp; Kartu Alat (FM-TK-01)</h1>
        <p class="text-xs text-slate-500">
          Daftar agregat seluruh Calibration Jobs dari semua PO masuk — konfirmasi kedatangan alat <b>In-Lab</b> (termasuk parsial),
          kelola job <b>Onsite</b>, dan cetak batch stiker/kartu <b>FM-TK-01</b> lintas PO (ISO/IEC 17025 §7.4).
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 cursor-pointer">
          <input v-model="includeDone" type="checkbox" @change="fetchJobs()" />
          <span>Tampilkan yang Selesai</span>
        </label>
        <button
          type="button"
          class="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
          @click="fetchJobs()"
        >
          Muat Ulang
        </button>
      </div>
    </div>

    <!-- Clickable KPI / Readiness Filter Cards -->
    <div class="grid grid-cols-2 md:grid-cols-5 gap-3">
      <button
        type="button"
        class="text-left rounded-xl border p-3 transition-all cursor-pointer"
        :class="
          activeTab === 'ALL'
            ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
            : 'bg-white text-slate-900 border-slate-200 hover:border-slate-400'
        "
        @click="activeTab = 'ALL'"
      >
        <div class="text-[11px] font-semibold uppercase" :class="activeTab === 'ALL' ? 'text-slate-300' : 'text-slate-500'">
          Semua Job Aktif
        </div>
        <div class="text-2xl font-bold mt-0.5">{{ stats.total }}</div>
        <div class="text-[11px]" :class="activeTab === 'ALL' ? 'text-slate-300' : 'text-slate-500'">
          Lintas {{ distinctOrders.length }} No Order
        </div>
      </button>

      <button
        type="button"
        class="text-left rounded-xl border p-3 transition-all cursor-pointer"
        :class="
          activeTab === 'INLAB_PENDING'
            ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
            : 'bg-white text-slate-900 border-slate-200 hover:border-amber-400'
        "
        @click="activeTab = 'INLAB_PENDING'"
      >
        <div class="text-[11px] font-semibold uppercase" :class="activeTab === 'INLAB_PENDING' ? 'text-amber-100' : 'text-amber-700'">
          In-Lab · Belum Tiba
        </div>
        <div class="text-2xl font-bold mt-0.5">{{ stats.inlabPending }}</div>
        <div class="text-[11px]" :class="activeTab === 'INLAB_PENDING' ? 'text-amber-100' : 'text-slate-500'">
          Menunggu barang masuk lab
        </div>
      </button>

      <button
        type="button"
        class="text-left rounded-xl border p-3 transition-all cursor-pointer"
        :class="
          activeTab === 'INLAB_RECEIVED'
            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
            : 'bg-white text-slate-900 border-slate-200 hover:border-emerald-400'
        "
        @click="activeTab = 'INLAB_RECEIVED'"
      >
        <div class="text-[11px] font-semibold uppercase" :class="activeTab === 'INLAB_RECEIVED' ? 'text-emerald-100' : 'text-emerald-700'">
          In-Lab · Sudah Tiba
        </div>
        <div class="text-2xl font-bold mt-0.5">{{ stats.inlabReceived }}</div>
        <div class="text-[11px]" :class="activeTab === 'INLAB_RECEIVED' ? 'text-emerald-100' : 'text-slate-500'">
          Siap dikalibrasi di lab
        </div>
      </button>

      <button
        type="button"
        class="text-left rounded-xl border p-3 transition-all cursor-pointer"
        :class="
          activeTab === 'ONSITE_READY'
            ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
            : 'bg-white text-slate-900 border-slate-200 hover:border-sky-400'
        "
        @click="activeTab = 'ONSITE_READY'"
      >
        <div class="text-[11px] font-semibold uppercase" :class="activeTab === 'ONSITE_READY' ? 'text-sky-100' : 'text-sky-700'">
          Onsite · Siap Jadwal
        </div>
        <div class="text-2xl font-bold mt-0.5">{{ stats.onsiteReady }}</div>
        <div class="text-[11px]" :class="activeTab === 'ONSITE_READY' ? 'text-sky-100' : 'text-slate-500'">
          Kalibrasi di lokasi klien
        </div>
      </button>

      <button
        type="button"
        class="text-left rounded-xl border p-3 transition-all cursor-pointer"
        :class="
          activeTab === 'UNPRINTED'
            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
            : 'bg-white text-slate-900 border-slate-200 hover:border-indigo-400'
        "
        @click="activeTab = 'UNPRINTED'"
      >
        <div class="text-[11px] font-semibold uppercase" :class="activeTab === 'UNPRINTED' ? 'text-indigo-100' : 'text-indigo-700'">
          Belum Cetak FM-TK-01
        </div>
        <div class="text-2xl font-bold mt-0.5">{{ stats.unprinted }}</div>
        <div class="text-[11px]" :class="activeTab === 'UNPRINTED' ? 'text-indigo-100' : 'text-slate-500'">
          Perlu label/stiker alat
        </div>
      </button>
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

    <!-- Filter & Print Controls Toolbar -->
    <div class="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div class="flex flex-wrap items-center gap-2 flex-1">
          <input
            v-model="search"
            type="search"
            placeholder="Cari alat, No Order, PO, klien, lingkup, atau teknisi..."
            class="w-full sm:w-72 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900/15"
          />

          <select
            v-model="orderFilter"
            aria-label="Filter berdasarkan No Order"
            class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 max-w-xs"
          >
            <option value="ALL">Semua Order ({{ jobs.length }} alat)</option>
            <option v-for="o in distinctOrders" :key="o.no_order" :value="o.no_order">
              {{ o.no_order }}{{ o.company ? ` — ${o.company}` : '' }} ({{ o.count }})
            </option>
          </select>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <select
            v-model="printFormat"
            aria-label="Format cetak FM-TK-01"
            class="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800"
          >
            <option value="sticker_a4">Stiker A4 (10 label · 95×52 mm)</option>
            <option value="sticker_thermal">Stiker Thermal (70×40 mm)</option>
            <option value="card_a4">Kartu Alat A4</option>
          </select>

          <label
            v-if="auth.role !== 'TECHNICIAN'"
            class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer"
          >
            <input v-model="blindMode" type="checkbox" />
            <span>Mode Blind (§4.1)</span>
          </label>
        </div>
      </div>

      <!-- Batch Selection Action Bar -->
      <div
        v-if="selectedJobs.length > 0"
        class="rounded-xl border border-slate-900 bg-slate-900 text-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
      >
        <div class="font-semibold">
          {{ selectedJobs.length }} alat dipilih
          <span v-if="selectedInlabPending.length > 0" class="text-amber-300 font-normal">
            ({{ selectedInlabPending.length }} In-Lab belum tiba)
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="canConfirmArrival && selectedInlabPending.length > 0"
            type="button"
            :disabled="busy"
            class="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 disabled:bg-emerald-300 text-white font-semibold cursor-pointer"
            @click="quickConfirmArrival(selectedInlabPending.map((j) => j.id))"
          >
            ✓ Tandai Tiba OK ({{ selectedInlabPending.length }})
          </button>
          <button
            v-if="canConfirmArrival"
            type="button"
            :disabled="busy"
            class="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold cursor-pointer"
            @click="openInspectModal(selectedJobs.map((j) => j.id))"
          >
            Cek Fisik &amp; Catatan (§7.4)
          </button>
          <button
            type="button"
            :disabled="busy"
            class="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white font-semibold cursor-pointer"
            @click="printJobsFmTk01(selectedJobs)"
          >
            Cetak Stiker / Kartu FM-TK-01 ({{ selectedJobs.length }})
          </button>
          <button
            type="button"
            class="px-2.5 py-1.5 rounded-lg text-slate-300 hover:text-white cursor-pointer"
            @click="clearSelection"
          >
            Batal
          </button>
        </div>
      </div>
    </div>

    <!-- Aggregate Jobs Table -->
    <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
      <div v-if="loading && jobs.length === 0" class="p-10 text-center text-sm text-slate-500">
        Memuat seluruh daftar alat dari order aktif...
      </div>
      <div v-else-if="filteredJobs.length === 0" class="p-10 text-center text-sm text-slate-500">
        Tidak ada alat yang cocok dengan filter saat ini.
      </div>
      <table v-else class="w-full text-xs text-left border-collapse">
        <thead class="bg-slate-100 text-slate-700 border-b border-slate-200">
          <tr>
            <th class="px-3 py-2.5 w-9">
              <input
                type="checkbox"
                aria-label="Pilih semua alat yang tampil"
                :checked="allFilteredSelected"
                class="cursor-pointer"
                @change="toggleSelectAllVisible"
              />
            </th>
            <th class="px-3 py-2.5">Order &amp; Klien</th>
            <th class="px-3 py-2.5">Alat Kalibrasi</th>
            <th class="px-3 py-2.5">Arah &amp; Status Kesiapan</th>
            <th class="px-3 py-2.5">Target &amp; Penugasan</th>
            <th class="px-3 py-2.5">FM-TK-01</th>
            <th class="px-3 py-2.5 text-right">Aksi Cepat</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr
            v-for="job in filteredJobs"
            :key="job.id"
            class="hover:bg-slate-50 transition-colors"
            :class="{ 'bg-sky-50/40': selectedIds[job.id] }"
          >
            <td class="px-3 py-3 align-top">
              <input
                type="checkbox"
                :checked="Boolean(selectedIds[job.id])"
                :aria-label="`Pilih ${job.instrument_name}`"
                class="cursor-pointer mt-0.5"
                @change="toggleSelectOne(job.id)"
              />
            </td>

            <td class="px-3 py-3 align-top whitespace-nowrap">
              <div class="font-mono font-bold text-slate-900">
                {{ job.no_order }}
                <span class="text-[10px] font-normal text-slate-400">#{{ job.sheet_row_number }}</span>
              </div>
              <div v-if="job.po_number" class="text-[11px] text-sky-700 font-medium">
                {{ job.po_number }}
              </div>
              <div v-if="auth.role !== 'TECHNICIAN'" class="text-[11px] text-slate-500 max-w-[190px] truncate" :title="job.po_company || job.cert_company || ''">
                {{ job.po_company || job.cert_company || '-' }}
              </div>
            </td>

            <td class="px-3 py-3 align-top max-w-xs">
              <div class="font-semibold text-slate-900 leading-snug">{{ job.instrument_name }}</div>
              <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-medium">
                  {{ job.qty ?? 1 }} {{ job.unit || 'Unit' }}
                </span>
                <span
                  v-if="job.lingkup_code"
                  class="px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono font-bold"
                >
                  {{ job.lingkup_code }}
                </span>
                <span v-if="job.ik_code" class="text-cyan-800 font-semibold">
                  {{ job.ik_code }}
                </span>
                <span v-if="job.kan_status" class="text-slate-500">
                  · {{ job.kan_status }}
                </span>
              </div>
            </td>

            <td class="px-3 py-3 align-top">
              <div class="flex flex-wrap items-center gap-1.5">
                <span
                  class="px-2 py-0.5 rounded-full border text-[10.5px] font-bold whitespace-nowrap"
                  :class="readinessBadge(job).cls"
                >
                  {{ readinessBadge(job).label }}
                </span>
              </div>
              <div v-if="job.received_at" class="text-[10.5px] text-slate-500 mt-1">
                Tiba: {{ formatDateId(job.received_at) }}
                <span v-if="job.received_by"> · {{ job.received_by }}</span>
              </div>
              <div v-if="job.receiving_notes" class="text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mt-1">
                Catatan: {{ job.receiving_notes }}
              </div>
            </td>

            <td class="px-3 py-3 align-top whitespace-nowrap">
              <div class="text-slate-700">
                Target: <b class="text-slate-900">{{ formatDateId(job.target_date) }}</b>
              </div>
              <div class="text-[11px] mt-0.5" :class="job.assigned_technician_name ? 'text-emerald-700 font-semibold' : 'text-slate-400'">
                {{ job.assigned_technician_name || 'Belum ditugaskan' }}
              </div>
              <div class="text-[10px] font-mono text-slate-400 mt-0.5">{{ job.ledger_stage }}</div>
            </td>

            <td class="px-3 py-3 align-top whitespace-nowrap">
              <span
                v-if="job.fm_tk01_printed_at"
                :title="`Dicetak ${formatDateId(job.fm_tk01_printed_at)}${job.fm_tk01_printed_by ? ' oleh ' + job.fm_tk01_printed_by : ''}`"
                class="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-semibold"
              >
                ✓ Dicetak
              </span>
              <span
                v-else
                class="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10.5px] font-medium"
              >
                Belum dicetak
              </span>
              <div v-if="job.fm_tk01_printed_at" class="text-[10px] text-slate-400 mt-0.5">
                {{ formatDateId(job.fm_tk01_printed_at) }}
              </div>
            </td>

            <td class="px-3 py-3 align-top text-right whitespace-nowrap">
              <div class="flex flex-wrap items-center justify-end gap-1.5">
                <button
                  v-if="canConfirmArrival && job.readiness_status === 'INLAB_PENDING'"
                  type="button"
                  :disabled="busy"
                  class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-300 text-white text-[11px] font-semibold cursor-pointer"
                  title="Tandai alat sudah tiba di lab (Kondisi OK)"
                  @click="quickConfirmArrival([job.id])"
                >
                  ✓ Tiba
                </button>
                <button
                  v-if="canConfirmArrival && !job.is_onsite"
                  type="button"
                  :disabled="busy"
                  class="px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                  title="Isi detail checklist fisik/aksesori §7.4"
                  @click="openInspectModal([job.id])"
                >
                  Cek §7.4
                </button>
                <button
                  v-if="canConfirmArrival && job.readiness_status === 'INLAB_RECEIVED' && !job.assigned_technician_id"
                  type="button"
                  :disabled="busy"
                  class="px-2 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-semibold cursor-pointer"
                  title="Batalkan status tiba"
                  @click="revertArrival([job.id])"
                >
                  ↩
                </button>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                  @click="printJobsFmTk01([job])"
                >
                  Cetak FM-TK-01
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- ISO/IEC 17025 §7.4 Acceptance Inspection Modal -->
    <dialog
      ref="inspectDialog"
      aria-labelledby="inspect-modal-title"
      class="m-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-900/50"
      @click.self="closeInspectModal"
    >
      <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 id="inspect-modal-title" class="text-base font-bold text-slate-900">
            Checklist Acceptance Test (§7.4)
          </h2>
          <p class="text-xs text-slate-500">
            Mencatat kedatangan &amp; kondisi fisik untuk {{ inspectTargetIds.length }} alat terpilih.
          </p>
        </div>
        <button
          type="button"
          class="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          aria-label="Tutup modal"
          @click="closeInspectModal"
        >
          ✕
        </button>
      </div>

      <form class="p-5 space-y-4 text-xs" @submit.prevent="submitInspectionModal">
        <div>
          <span class="block font-bold text-slate-700 mb-1.5">Status Kondisi Penerimaan</span>
          <div class="grid grid-cols-3 gap-2">
            <button
              type="button"
              class="rounded-lg border py-2 px-2 font-semibold cursor-pointer"
              :class="inspectCondition === 'OK' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-300'"
              @click="inspectCondition = 'OK'; physicalOk = true; functionOk = true"
            >
              OK / Utuh
            </button>
            <button
              type="button"
              class="rounded-lg border py-2 px-2 font-semibold cursor-pointer"
              :class="inspectCondition === 'NOTE' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-slate-700 border-slate-300'"
              @click="inspectCondition = 'NOTE'"
            >
              Ada Catatan
            </button>
            <button
              type="button"
              class="rounded-lg border py-2 px-2 font-semibold cursor-pointer"
              :class="inspectCondition === 'DAMAGED' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-700 border-slate-300'"
              @click="inspectCondition = 'DAMAGED'; physicalOk = false"
            >
              Rusak / Cacat
            </button>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <label class="flex items-center gap-2 p-2 rounded-lg border border-slate-200 cursor-pointer">
            <input v-model="physicalOk" type="checkbox" />
            <span>Kondisi Fisik OK</span>
          </label>
          <label class="flex items-center gap-2 p-2 rounded-lg border border-slate-200 cursor-pointer">
            <input v-model="functionOk" type="checkbox" />
            <span>Fungsi Dasar OK</span>
          </label>
          <label class="flex items-center gap-2 p-2 rounded-lg border border-slate-200 cursor-pointer">
            <input v-model="sdmOk" type="checkbox" />
            <span>SDM Kompeten OK</span>
          </label>
          <label class="flex items-center gap-2 p-2 rounded-lg border border-slate-200 cursor-pointer">
            <input v-model="stdOk" type="checkbox" />
            <span>Standar Acuan OK</span>
          </label>
        </div>

        <div>
          <label for="rec-seal" class="block font-semibold text-slate-700 mb-1">Kondisi Segel / Kemasan</label>
          <input
            id="rec-seal"
            v-model="sealCondition"
            type="text"
            class="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>

        <div>
          <label for="rec-notes" class="block font-semibold text-slate-700 mb-1">Catatan Kelengkapan / Aksesori</label>
          <textarea
            id="rec-notes"
            v-model="accessoriesNotes"
            rows="2"
            placeholder="Adaptor, kabel probe, hardcase, goresan fisik, dll."
            class="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            class="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            @click="closeInspectModal"
          >
            Batal
          </button>
          <button
            type="submit"
            :disabled="busy"
            class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold cursor-pointer"
          >
            {{ busy ? 'Menyimpan...' : 'Simpan & Tandai Tiba' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
