<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useOrdersStore } from '@/stores/orders';
import {
  canSeePrices,
  canTriggerSync,
  type CalibrationOrder,
} from '@/types/kalibrasi';
import {
  buildFmAdm02Html,
  formatDateId,
  formatRupiah,
} from '@/lib/fmAdm02Print';

const auth = useAuthStore();
const store = useOrdersStore();

const search = ref('');
const statusFilter = ref('ALL');
const sortBy = ref<'ORDER_ASC' | 'ORDER_DESC' | 'VALUE_DESC' | 'DUE_DESC'>('ORDER_ASC');
const expandedOrders = ref<Record<string, boolean>>({});
const loadingItems = ref<Record<string, boolean>>({});

// FM-ADM-02 Print Modal state
const printDialogRef = ref<HTMLDialogElement | null>(null);
const printOrder = ref<CalibrationOrder | null>(null);
const printMode = ref<'full' | 'blanko'>('full');
const printShowPrice = ref(true);
const printBlankRows = ref(10);

const showFinancials = computed(() => canSeePrices(auth.role));
const allowSync = computed(() => canTriggerSync(auth.role));

onMounted(() => {
  void store.fetchOrders();
});

const visibleOrders = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = store.filteredOrders.filter((o) => {
    if (statusFilter.value !== 'ALL') {
      const ws = (o.work_status || '').toUpperCase();
      if (statusFilter.value === 'DONE' && ws !== 'DONE') return false;
      if (statusFilter.value === 'BTL' && ws !== 'BTL') return false;
      if (statusFilter.value === 'OPEN' && ['DONE', 'BTL'].includes(ws)) return false;
    }
    if (!q) return true;
    const hay = [
      o.no_order,
      o.po_number,
      o.po_company,
      o.cert_company,
      o.pic,
      o.invoice_no,
      o.source_month,
      ...(o.labs || []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  const sorted = [...list];
  if (sortBy.value === 'ORDER_ASC') {
    sorted.sort((a, b) => a.no_order.localeCompare(b.no_order, 'en', { numeric: true }));
  } else if (sortBy.value === 'ORDER_DESC') {
    sorted.sort((a, b) => b.no_order.localeCompare(a.no_order, 'en', { numeric: true }));
  } else if (sortBy.value === 'VALUE_DESC') {
    sorted.sort((a, b) => Number(b.effective_value || 0) - Number(a.effective_value || 0));
  } else if (sortBy.value === 'DUE_DESC') {
    sorted.sort((a, b) => Number(b.balance_due || 0) - Number(a.balance_due || 0));
  }
  return sorted;
});

const kpi = computed(() => {
  const list = visibleOrders.value;
  return {
    orders: list.length,
    withPo: list.filter((o) => o.has_po).length,
    rows: list.reduce((a, o) => a + Number(o.row_count || 0), 0),
    units: list.reduce((a, o) => a + Number(o.items_qty_sum || 0), 0),
    value: list.reduce((a, o) => a + Number(o.effective_value || 0), 0),
    paid: list.reduce((a, o) => a + Number(o.total_paid || 0), 0),
    due: list.reduce((a, o) => a + Number(o.balance_due || 0), 0),
  };
});

async function toggleOrder(order: CalibrationOrder) {
  const next = !expandedOrders.value[order.no_order];
  expandedOrders.value = { ...expandedOrders.value, [order.no_order]: next };
  if (next && !store.itemsByOrder[order.no_order]) {
    loadingItems.value = { ...loadingItems.value, [order.no_order]: true };
    try {
      await store.fetchOrderItems(order.no_order);
    } finally {
      loadingItems.value = { ...loadingItems.value, [order.no_order]: false };
    }
  }
}

async function openFmAdm02(order: CalibrationOrder, mode: 'full' | 'blanko') {
  printOrder.value = order;
  printMode.value = mode;
  printShowPrice.value = showFinancials.value && mode === 'full';
  if (!store.itemsByOrder[order.no_order]) {
    await store.fetchOrderItems(order.no_order);
  }
  printDialogRef.value?.showModal();
}

const printPreviewHtml = computed(() => {
  if (!printOrder.value) return '';
  const items = store.itemsByOrder[printOrder.value.no_order] || [];
  return buildFmAdm02Html(printOrder.value, items, {
    mode: printMode.value,
    showPrice: showFinancials.value && printShowPrice.value,
    blankRows: printBlankRows.value,
  });
});

function openPrintInNewTab() {
  const win = window.open('', '_blank');
  if (!win) return;
  win.document.open();
  win.document.write(printPreviewHtml.value);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
}

function statusPillClass(status: string | null | undefined): string {
  const s = (status || '').toUpperCase();
  if (s === 'DONE') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (s === 'BTL') return 'bg-rose-100 text-rose-800 border-rose-200';
  return 'bg-amber-100 text-amber-800 border-amber-200';
}
</script>

<template>
  <div class="space-y-5">
    <!-- Top Header & Actions -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-bold text-slate-900">Monitoring Order Kalibrasi</h1>
        <p class="text-xs text-slate-500">
          Sumber data ter-reconcile dari Google Drive bulanan → Supabase PostgreSQL (Master <b>No Order</b>, ideal 1 Order = 1 PO).
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <select
          v-model="store.selectedMonth"
          aria-label="Filter bulan sumber"
          class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
        >
          <option value="ALL">Semua Bulan ({{ store.orders.length }} Order)</option>
          <option v-for="reg in store.registries" :key="reg.year_month" :value="reg.year_month">
            {{ reg.year_month }} — {{ reg.label }}
          </option>
        </select>

        <button
          v-if="allowSync"
          type="button"
          :disabled="store.syncing"
          class="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold transition-colors cursor-pointer"
          @click="store.triggerReconcile({ includeHistorical: store.selectedMonth === '2021-ALL' || store.selectedMonth === 'ALL' })"
        >
          {{ store.syncing ? 'Menyinkronkan Drive...' : 'Sync Drive Sekarang' }}
        </button>
      </div>
    </div>

    <div
      v-if="store.lastSyncMessage"
      class="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 flex items-center justify-between"
    >
      <span>{{ store.lastSyncMessage }}</span>
      <button type="button" class="font-bold cursor-pointer" @click="store.lastSyncMessage = null">✕</button>
    </div>

    <div
      v-if="store.error"
      role="alert"
      class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
    >
      {{ store.error }}
    </div>

    <!-- KPI Strip -->
    <div class="grid grid-cols-2 lg:grid-cols-5 gap-3">
      <div class="bg-white rounded-xl border border-slate-200 p-3.5">
        <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total No Order</div>
        <div class="text-2xl font-bold text-slate-900 mt-1">{{ kpi.orders }}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">{{ kpi.withPo }} dengan No PO</div>
      </div>

      <div class="bg-white rounded-xl border border-slate-200 p-3.5">
        <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Baris / Unit</div>
        <div class="text-2xl font-bold text-slate-900 mt-1">{{ kpi.rows }}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">{{ kpi.units }} unit alat</div>
      </div>

      <template v-if="showFinancials">
        <div class="bg-white rounded-xl border border-slate-200 p-3.5">
          <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Nilai Order</div>
          <div class="text-lg font-bold text-slate-900 mt-1 truncate">{{ formatRupiah(kpi.value) }}</div>
          <div class="text-[11px] text-slate-500 mt-0.5">Nilai efektif ter-reconcile</div>
        </div>

        <div class="bg-white rounded-xl border border-slate-200 p-3.5">
          <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Terbayar</div>
          <div class="text-lg font-bold text-emerald-700 mt-1 truncate">{{ formatRupiah(kpi.paid) }}</div>
          <div class="text-[11px] text-slate-500 mt-0.5">Rekap finance_invoices</div>
        </div>

        <div class="bg-white rounded-xl border border-slate-200 p-3.5">
          <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Sisa Piutang</div>
          <div class="text-lg font-bold text-rose-700 mt-1 truncate">{{ formatRupiah(kpi.due) }}</div>
          <div class="text-[11px] text-slate-500 mt-0.5">Belum lunas</div>
        </div>
      </template>

      <div
        v-else
        class="col-span-2 lg:col-span-3 bg-slate-100 rounded-xl border border-dashed border-slate-300 p-3.5 flex items-center text-xs text-slate-600"
      >
        Kolom nilai komersial, invoice, dan piutang dibatasi oleh RBAC PostgreSQL (ISO/IEC 17025 §4.2).
      </div>
    </div>

    <!-- Search & Filter Bar -->
    <div class="bg-white rounded-xl border border-slate-200 p-3 flex flex-col sm:flex-row gap-2.5">
      <input
        v-model="search"
        type="search"
        enterkeyhint="search"
        placeholder="Cari No Order, No PO, perusahaan, PIC, invoice, atau lab..."
        class="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/15"
      />

      <select
        v-model="statusFilter"
        aria-label="Filter status pengerjaan"
        class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 bg-white"
      >
        <option value="ALL">Semua Status</option>
        <option value="OPEN">On Progress / Open</option>
        <option value="DONE">DONE</option>
        <option value="BTL">BTL (Batal)</option>
      </select>

      <select
        v-model="sortBy"
        aria-label="Urutkan daftar order"
        class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 bg-white"
      >
        <option value="ORDER_ASC">No Order (A → Z)</option>
        <option value="ORDER_DESC">No Order (Z → A)</option>
        <option v-if="showFinancials" value="VALUE_DESC">Nilai Tertinggi</option>
        <option v-if="showFinancials" value="DUE_DESC">Sisa Bayar Tertinggi</option>
      </select>
    </div>

    <!-- Orders Accordion List -->
    <div v-if="store.loading && visibleOrders.length === 0" class="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
      Memuat data order dari Supabase...
    </div>

    <div v-else-if="visibleOrders.length === 0" class="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
      Belum ada order pada filter / bulan ini.
    </div>

    <div v-else class="space-y-2.5">
      <article
        v-for="order in visibleOrders"
        :key="order.no_order"
        class="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs"
      >
        <button
          type="button"
          class="w-full text-left px-4 py-3.5 hover:bg-slate-50/80 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3 cursor-pointer"
          :aria-expanded="Boolean(expandedOrders[order.no_order])"
          @click="toggleOrder(order)"
        >
          <div class="flex items-start gap-3 min-w-0">
            <span class="mt-0.5 text-slate-400 text-xs font-mono">
              {{ expandedOrders[order.no_order] ? '▼' : '▶' }}
            </span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-bold text-slate-900 font-mono text-sm">{{ order.no_order }}</span>
                <span class="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-medium">
                  {{ order.source_month }}
                </span>
                <span
                  v-if="order.po_number"
                  class="text-[11px] px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 font-medium"
                >
                  PO: {{ order.po_number }}
                </span>
                <span
                  v-else
                  class="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium"
                >
                  Tanpa PO
                </span>
                <span
                  class="text-[11px] px-2 py-0.5 rounded-full border font-semibold"
                  :class="statusPillClass(order.work_status)"
                >
                  {{ order.work_status || 'OPEN' }}
                </span>
              </div>
              <div class="text-sm font-semibold text-slate-800 mt-1 truncate">
                {{ order.po_company || order.cert_company || '-' }}
              </div>
              <div class="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                <span>Tgl Order: {{ formatDateId(order.order_date) }}</span>
                <span>{{ order.row_count }} baris · {{ order.items_qty_sum }} unit</span>
                <span v-if="order.labs?.length">Lab: {{ order.labs.join(', ') }}</span>
              </div>
            </div>
          </div>

          <div v-if="showFinancials" class="flex items-center gap-4 shrink-0 pl-6 lg:pl-0">
            <div class="text-right">
              <div class="text-sm font-bold text-slate-900">{{ formatRupiah(order.effective_value) }}</div>
              <div class="text-[11px] text-slate-500">
                <span v-if="Number(order.balance_due || 0) > 0" class="text-rose-700 font-semibold">
                  Sisa {{ formatRupiah(order.balance_due) }}
                </span>
                <span v-else class="text-emerald-700 font-semibold">
                  {{ order.payment_status || 'Lunas / Rp 0' }}
                </span>
              </div>
            </div>
          </div>
        </button>

        <!-- Expanded Detail Drawer -->
        <div v-if="expandedOrders[order.no_order]" class="border-t border-slate-200 bg-slate-50/70 p-4 space-y-4">
          <!-- Action Toolbar -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-xs text-slate-600">
              Terakhir sync: <b>{{ formatDateId(order.synced_at) }}</b>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                @click="openFmAdm02(order, 'full')"
              >
                Cetak FM-ADM-02 (Full Pre-Filled)
              </button>
              <button
                type="button"
                class="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-semibold cursor-pointer"
                @click="openFmAdm02(order, 'blanko')"
              >
                Cetak FM-ADM-02 (Blanko Header)
              </button>
            </div>
          </div>

          <!-- Metadata Grid -->
          <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div class="bg-white rounded-lg border border-slate-200 p-3 space-y-1">
              <div class="font-bold text-slate-900 mb-1.5">Pemesan &amp; Sertifikat</div>
              <div><span class="text-slate-500">Pemesan:</span> {{ order.po_company || '-' }}</div>
              <div><span class="text-slate-500">Sertifikat:</span> {{ order.cert_company || '-' }}</div>
              <div><span class="text-slate-500">PIC:</span> {{ order.pic || '-' }} {{ order.phone ? `(${order.phone})` : '' }}</div>
              <div><span class="text-slate-500">Lokasi:</span> {{ (order.locations || []).join(', ') || '-' }}</div>
            </div>

            <div v-if="showFinancials" class="bg-white rounded-lg border border-slate-200 p-3 space-y-1">
              <div class="font-bold text-slate-900 mb-1.5">Finance &amp; Penagihan</div>
              <div><span class="text-slate-500">Invoice:</span> {{ store.financeByOrder[order.no_order]?.invoice_no || order.invoice_no || '-' }}</div>
              <div><span class="text-slate-500">Kwitansi:</span> {{ store.financeByOrder[order.no_order]?.receipt_no || order.receipt_no || '-' }}</div>
              <div><span class="text-slate-500">Status Bayar:</span> {{ store.financeByOrder[order.no_order]?.payment_status || order.payment_status || '-' }}</div>
              <div><span class="text-slate-500">Faktur Pajak:</span> {{ store.financeByOrder[order.no_order]?.tax_invoice_serial || '-' }}</div>
            </div>

            <div class="bg-white rounded-lg border border-slate-200 p-3 space-y-1">
              <div class="font-bold text-slate-900 mb-1.5">Shipping &amp; Serah Terima</div>
              <div><span class="text-slate-500">Status:</span> {{ store.shipmentByOrder[order.no_order]?.status || '-' }}</div>
              <div><span class="text-slate-500">Ambil Alat/Sert:</span> {{ formatDateId(store.shipmentByOrder[order.no_order]?.pickup_equip_date) }} / {{ formatDateId(store.shipmentByOrder[order.no_order]?.pickup_cert_date) }}</div>
              <div><span class="text-slate-500">Kurir:</span> {{ store.shipmentByOrder[order.no_order]?.courier || '-' }}</div>
              <div><span class="text-slate-500">Pengambil:</span> {{ store.shipmentByOrder[order.no_order]?.pickup_name || '-' }}</div>
            </div>
          </div>

          <!-- Items Table -->
          <div class="bg-white rounded-lg border border-slate-200 overflow-x-auto">
            <div v-if="loadingItems[order.no_order]" class="p-4 text-xs text-slate-500">
              Memuat daftar alat...
            </div>
            <table v-else class="w-full text-xs text-left border-collapse">
              <thead class="bg-slate-100 text-slate-700 border-b border-slate-200">
                <tr>
                  <th class="px-3 py-2 font-semibold">Row</th>
                  <th class="px-3 py-2 font-semibold">Nama Alat</th>
                  <th class="px-3 py-2 font-semibold text-center">Qty</th>
                  <th class="px-3 py-2 font-semibold">Lingkup / Lab</th>
                  <th class="px-3 py-2 font-semibold">No Sertifikat</th>
                  <th class="px-3 py-2 font-semibold">Tahap Ledger</th>
                  <th v-if="showFinancials" class="px-3 py-2 font-semibold text-right">Jumlah</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr v-for="item in store.itemsByOrder[order.no_order] || []" :key="item.id" class="hover:bg-slate-50">
                  <td class="px-3 py-2 font-mono text-slate-500">{{ item.sheet_row_number }}</td>
                  <td class="px-3 py-2 font-medium text-slate-900">{{ item.instrument_name }}</td>
                  <td class="px-3 py-2 text-center">{{ item.qty ?? 1 }} {{ item.unit || '' }}</td>
                  <td class="px-3 py-2">
                    <span v-if="item.lingkup_code" class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 font-mono text-[10px] mr-1">
                      {{ item.lingkup_code }}
                    </span>
                    {{ item.lab || '-' }}
                  </td>
                  <td class="px-3 py-2 font-mono text-slate-700">{{ item.cert_no || '-' }}</td>
                  <td class="px-3 py-2">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                      {{ item.ledger_stage }}
                    </span>
                  </td>
                  <td v-if="showFinancials" class="px-3 py-2 text-right font-mono">
                    {{ formatRupiah(item.amount) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </article>
    </div>

    <!-- Native <dialog> for FM-ADM-02 Preview & Print -->
    <dialog
      ref="printDialogRef"
      class="w-[95vw] max-w-5xl rounded-2xl border border-slate-200 p-0 shadow-2xl m-auto"
    >
      <div class="flex flex-col max-h-[90vh] bg-white">
        <div class="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="font-bold text-slate-900 text-sm">
              Preview Cetak FM-ADM-02 (Job Order) — {{ printOrder?.no_order }}
            </h2>
            <p class="text-xs text-slate-500">Format A4 PT. Digital Akurasi Sistem (ISO/IEC 17025 §7.1 &amp; §7.4)</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select
              v-model="printMode"
              aria-label="Mode formulir FM-ADM-02"
              class="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
            >
              <option value="full">Mode Full Pre-Filled</option>
              <option value="blanko">Mode Blanko Header (Tulis Tangan)</option>
            </select>

            <label v-if="showFinancials && printMode === 'full'" class="flex items-center gap-1.5 text-xs font-medium text-slate-700 px-2">
              <input v-model="printShowPrice" type="checkbox" class="rounded" />
              <span>Tampilkan Harga</span>
            </label>

            <button
              type="button"
              class="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              @click="openPrintInNewTab"
            >
              Cetak / Save PDF A4
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
              @click="printDialogRef?.close()"
            >
              Tutup
            </button>
          </div>
        </div>

        <div class="flex-1 bg-slate-200 p-4 overflow-auto">
          <iframe
            :srcdoc="printPreviewHtml"
            title="Preview FM-ADM-02"
            class="w-full h-[70vh] bg-white rounded-lg shadow border border-slate-300"
          />
        </div>
      </div>
    </dialog>
  </div>
</template>
