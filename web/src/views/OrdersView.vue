<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useOrdersStore } from '@/stores/orders';
import {
  canSeePrices,
  canTriggerSync,
  type CalibrationOrder,
  type OrderLifecycleStatus,
} from '@/types/kalibrasi';
import {
  buildFmAdm02Html,
  formatDateId,
  formatRupiah,
} from '@/lib/fmAdm02Print';
import { buildInvoiceHtml } from '@/lib/invoicePrint';
import { N8N_WEBHOOK_BASE, supabase } from '@/lib/supabase';
import OrderIntakeModal, { type OrderIntakeCreatedPayload } from '@/components/OrderIntakeModal.vue';

const auth = useAuthStore();
const store = useOrdersStore();

const search = ref('');
const statusFilter = ref('ALL');
const sortBy = ref<'ORDER_ASC' | 'ORDER_DESC' | 'VALUE_DESC' | 'DUE_DESC'>('ORDER_ASC');
const expandedOrders = ref<Record<string, boolean>>({});
const loadingItems = ref<Record<string, boolean>>({});
const showAllSheetCols = ref(false);

function rawStr(raw: Record<string, unknown> | null | undefined, key: string): string {
  if (!raw) return '';
  const v = raw[key];
  return v === null || v === undefined ? '' : String(v).trim();
}

// FM-ADM-02 Print Modal state (always Pre-Filled)
const printDialogRef = ref<HTMLDialogElement | null>(null);
const printOrder = ref<CalibrationOrder | null>(null);
const printShowPrice = ref(true);
const printBlankRows = ref(10);

// Invoice Print & Lifecycle Modal state
const invoiceDialogRef = ref<HTMLDialogElement | null>(null);
const invoiceOrderNo = ref<string | null>(null);
const invoiceBusy = ref(false);
const invoiceFeedback = ref<string | null>(null);

const invoiceOrder = computed(() =>
  invoiceOrderNo.value ? store.orders.find((o) => o.no_order === invoiceOrderNo.value) || null : null
);

const intakeModalRef = ref<InstanceType<typeof OrderIntakeModal> | null>(null);
const pushingSheetOrderNo = ref<string | null>(null);
const intakeBanner = ref<{ text: string; sheetUrl?: string; isWarn?: boolean } | null>(null);

const showFinancials = computed(() => canSeePrices(auth.role));
const allowSync = computed(() => canTriggerSync(auth.role));
const showOrderIntakeButton = false;
const canCreateOrder = computed(() =>
  ['SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'ADMIN'].includes(auth.role || '')
);
const canManageInvoices = computed(() =>
  ['SUPER_ADMIN', 'ADMIN', 'FINANCE'].includes(auth.role || '')
);

function resolveLifecycle(order: CalibrationOrder): OrderLifecycleStatus {
  if (order.lifecycle_status) return order.lifecycle_status;
  const ws = (order.work_status || '').toUpperCase();
  if (ws === 'BTL') return 'BATAL';
  const ps = (order.payment_status || '').toUpperCase();
  if (['SL', 'PAID', 'LUNAS'].includes(ps)) return 'LUNAS';
  if (['INVOICED', 'DP', 'BILLED', 'PARTIAL'].includes(ps) || order.invoice_no) {
    return 'SEDANG_DITAGIHKAN';
  }
  if (ws === 'DONE') return 'SIAP_DITAGIHKAN';
  if ((order.items_assigned_count || 0) > 0) return 'DIKERJAKAN';
  return 'PLANNING';
}

function lifecycleBubbleMeta(status: OrderLifecycleStatus): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  switch (status) {
    case 'PLANNING':
      return {
        label: 'Planning',
        dotClass: 'bg-slate-400',
        pillClass: 'bg-slate-100 text-slate-700 border-slate-300',
      };
    case 'DIKERJAKAN':
      return {
        label: 'Dikerjakan',
        dotClass: 'bg-amber-500',
        pillClass: 'bg-amber-50 text-amber-800 border-amber-300',
      };
    case 'SIAP_DITAGIHKAN':
      return {
        label: 'Siap Ditagihkan',
        dotClass: 'bg-cyan-500',
        pillClass: 'bg-cyan-50 text-cyan-800 border-cyan-300',
      };
    case 'SEDANG_DITAGIHKAN':
      return {
        label: 'Sedang Ditagihkan',
        dotClass: 'bg-indigo-500',
        pillClass: 'bg-indigo-50 text-indigo-800 border-indigo-300',
      };
    case 'LUNAS':
      return {
        label: 'Lunas',
        dotClass: 'bg-emerald-500',
        pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-300',
      };
    case 'BATAL':
      return {
        label: 'Batal',
        dotClass: 'bg-rose-500',
        pillClass: 'bg-rose-50 text-rose-800 border-rose-300',
      };
  }
}

function isInvoiceReady(order: CalibrationOrder): boolean {
  const st = resolveLifecycle(order);
  return st === 'SIAP_DITAGIHKAN' || st === 'SEDANG_DITAGIHKAN' || st === 'LUNAS';
}

onMounted(() => {
  void store.fetchOrders();
});

const visibleOrders = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = store.filteredOrders.filter((o) => {
    if (statusFilter.value !== 'ALL') {
      if (resolveLifecycle(o) !== statusFilter.value) return false;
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

async function openFmAdm02(order: CalibrationOrder) {
  printOrder.value = order;
  printShowPrice.value = showFinancials.value;
  if (!store.itemsByOrder[order.no_order]) {
    await store.fetchOrderItems(order.no_order);
  }
  printDialogRef.value?.showModal();
}

const printPreviewHtml = computed(() => {
  if (!printOrder.value) return '';
  const items = store.itemsByOrder[printOrder.value.no_order] || [];
  return buildFmAdm02Html(printOrder.value, items, {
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

  if (printOrder.value) {
    const noOrder = printOrder.value.no_order;
    void supabase
      .rpc('rpc_mark_fm_adm02_printed', { p_no_order: noOrder })
      .then(async ({ error }) => {
        if (!error) {
          await store.fetchOrders();
        }
      });
  }
}

function statusPillClass(status: string | null | undefined): string {
  const s = (status || '').toUpperCase();
  if (s === 'DONE') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (s === 'BTL') return 'bg-rose-100 text-rose-800 border-rose-200';
  return 'bg-amber-100 text-amber-800 border-amber-200';
}

const invoicePreviewHtml = computed(() => {
  if (!invoiceOrder.value) return '';
  const items = store.itemsByOrder[invoiceOrder.value.no_order] || [];
  const fin = store.financeByOrder[invoiceOrder.value.no_order] || null;
  return buildInvoiceHtml(invoiceOrder.value, items, fin);
});

async function handleOrderCreated(payload: OrderIntakeCreatedPayload) {
  await store.fetchOrders();
  await store.fetchOrderItems(payload.noOrder, true);
  expandedOrders.value = { ...expandedOrders.value, [payload.noOrder]: true };
  if (payload.sheetPushed) {
    const rowInfo =
      payload.sheetRowStart && payload.sheetRowEnd
        ? payload.sheetRowStart === payload.sheetRowEnd
          ? `Baris #${payload.sheetRowStart}`
          : `Baris #${payload.sheetRowStart}–#${payload.sheetRowEnd}`
        : '';
    intakeBanner.value = {
      text: `✓ Order ${payload.noOrder} (${payload.itemCount} alat) tersimpan di Supabase & tertulis di ${payload.sheetName || 'Monitoring GSheet'} ${rowInfo}. Siap dicetak FM-ADM-02 / Stiker FM-TK-01 & di-despatch!`,
      sheetUrl: payload.sheetUrl,
      isWarn: false,
    };
  } else {
    intakeBanner.value = {
      text: `⚠ Order ${payload.noOrder} sudah tersimpan di Supabase, tetapi gagal ditulis ke Monitoring GSheet (${payload.sheetError || 'n8n belum terjangkau'}). Klik "↗ Push ke GSheet" pada order untuk mencoba lagi.`,
      isWarn: true,
    };
  }
}

async function retryPushToSheet(order: CalibrationOrder) {
  pushingSheetOrderNo.value = order.no_order;
  intakeBanner.value = null;
  try {
    const res = await fetch(`${N8N_WEBHOOK_BASE}/kalibrasi/orders/push-to-sheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ noOrder: order.no_order }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      sheetName?: string;
      sheetUrl?: string;
      sheetRowStart?: number;
      sheetRowEnd?: number;
      message?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.message || `HTTP ${res.status} dari n8n Sheet Writer`);
    }
    await store.fetchOrders();
    await store.fetchOrderItems(order.no_order, true);
    intakeBanner.value = {
      text: `✓ Order ${order.no_order} berhasil ditulis ke ${data.sheetName || 'Monitoring GSheet'} (Baris #${data.sheetRowStart}–#${data.sheetRowEnd}).`,
      sheetUrl: data.sheetUrl,
      isWarn: false,
    };
  } catch (err) {
    intakeBanner.value = {
      text: `⚠ Gagal push ${order.no_order} ke Monitoring GSheet: ${err instanceof Error ? err.message : String(err)}`,
      isWarn: true,
    };
  } finally {
    pushingSheetOrderNo.value = null;
  }
}

async function openInvoiceModal(order: CalibrationOrder) {
  if (!isInvoiceReady(order)) return;
  invoiceOrderNo.value = order.no_order;
  invoiceFeedback.value = null;
  if (!store.itemsByOrder[order.no_order]) {
    await store.fetchOrderItems(order.no_order);
  }
  invoiceDialogRef.value?.showModal();
}

function openInvoiceInNewTab() {
  const win = window.open('', '_blank');
  if (!win) return;
  win.document.open();
  win.document.write(invoicePreviewHtml.value);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
}

async function handleIssueInvoice() {
  if (!invoiceOrder.value) return;
  invoiceBusy.value = true;
  invoiceFeedback.value = null;
  try {
    const res = await store.issueOrderInvoice(invoiceOrder.value.no_order);
    invoiceFeedback.value = `✓ Invoice ${res.invoice_no} diterbitkan (Status: Sedang Ditagihkan) · Audit #${res.audit_event_id}`;
  } catch (err) {
    invoiceFeedback.value = `✕ ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    invoiceBusy.value = false;
  }
}

async function handleMarkPaid() {
  if (!invoiceOrder.value) return;
  invoiceBusy.value = true;
  invoiceFeedback.value = null;
  try {
    const res = await store.markInvoicePaid(invoiceOrder.value.no_order, 'TRANSFER');
    invoiceFeedback.value = `✓ Invoice ditandai LUNAS (SL) · Audit #${res.audit_event_id}`;
  } catch (err) {
    invoiceFeedback.value = `✕ ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    invoiceBusy.value = false;
  }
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
          v-if="showOrderIntakeButton && canCreateOrder"
          type="button"
          class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer"
          @click="intakeModalRef?.open()"
        >
          + Order Baru (PO Masuk)
        </button>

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
      v-if="intakeBanner"
      role="status"
      class="rounded-xl border px-4 py-2.5 text-xs font-medium flex flex-wrap items-center justify-between gap-2"
      :class="
        intakeBanner.isWarn
          ? 'border-amber-300 bg-amber-50 text-amber-950'
          : 'border-emerald-200 bg-emerald-50 text-emerald-900'
      "
    >
      <span>{{ intakeBanner.text }}</span>
      <div class="flex items-center gap-2">
        <a
          v-if="intakeBanner.sheetUrl"
          :href="intakeBanner.sheetUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
        >
          Buka Monitoring GSheet ↗
        </a>
        <button type="button" class="font-bold cursor-pointer" @click="intakeBanner = null">✕</button>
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
        aria-label="Filter status lifecycle order"
        class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 bg-white"
      >
        <option value="ALL">Semua Status Lifecycle</option>
        <option value="PLANNING">Planning</option>
        <option value="DIKERJAKAN">Dikerjakan</option>
        <option value="SIAP_DITAGIHKAN">Siap Ditagihkan</option>
        <option value="SEDANG_DITAGIHKAN">Sedang Ditagihkan</option>
        <option value="LUNAS">Lunas</option>
        <option value="BATAL">Batal (BTL)</option>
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
                <!-- 5-Stage Lifecycle Bubble (cross-checked with Monitoring GSheet SL/DP/DONE/BTL) -->
                <span
                  class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full border font-bold"
                  :class="lifecycleBubbleMeta(resolveLifecycle(order)).pillClass"
                >
                  <span
                    class="h-1.5 w-1.5 rounded-full"
                    :class="lifecycleBubbleMeta(resolveLifecycle(order)).dotClass"
                  />
                  {{ lifecycleBubbleMeta(resolveLifecycle(order)).label }}
                </span>

                <span
                  v-if="(order.items_total_active || 0) > 0 && (resolveLifecycle(order) === 'PLANNING' || resolveLifecycle(order) === 'DIKERJAKAN')"
                  class="text-[10.5px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-mono font-semibold"
                >
                  {{ order.items_completed_count ?? 0 }}/{{ order.items_total_active }} selesai
                </span>
                <span
                  v-if="order.fm_adm02_printed_at"
                  :title="`FM-ADM-02 dicetak pada ${formatDateId(order.fm_adm02_printed_at)}${order.fm_adm02_printed_by ? ' oleh ' + order.fm_adm02_printed_by : ''}`"
                  class="text-[10.5px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold"
                >
                  ✓ FM-ADM-02 Dicetak
                </span>
                <span
                  v-else
                  class="text-[10.5px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold"
                >
                  Belum Cetak FM-ADM-02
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
            <div class="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>Terakhir sync: <b>{{ formatDateId(order.synced_at) }}</b></span>
              <button
                v-if="showFinancials"
                type="button"
                class="px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer"
                :class="
                  showAllSheetCols
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                "
                @click="showAllSheetCols = !showAllSheetCols"
              >
                {{ showAllSheetCols ? 'Mode: Semua Kolom Sheet (E–BO)' : 'Mode: Ringkas (12 Kolom)' }}
              </button>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                :disabled="!isInvoiceReady(order)"
                :title="
                  isInvoiceReady(order)
                    ? 'Buka preview & cetak Draft / Official Invoice A4'
                    : `Menunggu seluruh alat pada PO ini selesai (${order.items_completed_count ?? 0}/${order.items_total_active ?? order.row_count} selesai)`
                "
                class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
                :class="
                  isInvoiceReady(order)
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                    : 'bg-slate-200 text-slate-400 border border-slate-300 cursor-not-allowed'
                "
                @click="openInvoiceModal(order)"
              >
                {{
                  isInvoiceReady(order)
                    ? '🧾 Cetak Invoice'
                    : `🧾 Cetak Invoice (${order.items_completed_count ?? 0}/${order.items_total_active ?? order.row_count})`
                }}
              </button>
              <button
                v-if="canCreateOrder && order.sheet_synced === false"
                type="button"
                :disabled="pushingSheetOrderNo === order.no_order"
                class="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:bg-amber-300 text-white text-xs font-semibold cursor-pointer"
                @click="retryPushToSheet(order)"
              >
                {{ pushingSheetOrderNo === order.no_order ? 'Menulis ke GSheet...' : '↗ Push ke GSheet' }}
              </button>
              <button
                type="button"
                class="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                @click="openFmAdm02(order)"
              >
                Cetak FM-ADM-02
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
            <!-- Ringkas Mode (Matches Monitoring GSheet 12 columns) -->
            <table v-else-if="!showAllSheetCols || !showFinancials" class="w-full text-xs text-left border-collapse">
              <thead class="bg-slate-100 text-slate-700 border-b border-slate-200">
                <tr>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Baris</th>
                  <th class="px-3 py-2 font-semibold min-w-[200px]">Nama Alat / Barang</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">Qty</th>
                  <th v-if="showFinancials" class="px-3 py-2 font-semibold text-right whitespace-nowrap">Harga Satuan</th>
                  <th v-if="showFinancials" class="px-3 py-2 font-semibold text-right whitespace-nowrap">Jumlah</th>
                  <th v-if="showFinancials" class="px-3 py-2 font-semibold text-right whitespace-nowrap">PPN / PPH</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Pelaksana</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">KAN / Lokasi</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Masuk / Target Lab</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Selesai Alat / Sert</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">No Sertifikat</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr v-for="item in store.itemsByOrder[order.no_order] || []" :key="item.id" class="hover:bg-slate-50 align-top">
                  <td class="px-3 py-2 font-mono text-slate-500 whitespace-nowrap">
                    #{{ item.sheet_row_number }}
                    <span v-if="item.line_no != null" class="text-[10px] text-slate-400">(L{{ item.line_no }})</span>
                  </td>
                  <td class="px-3 py-2">
                    <div class="font-semibold text-slate-900">{{ item.instrument_name }}</div>
                    <div
                      v-if="item.po_number && item.po_number !== order.po_number"
                      class="text-[10px] font-mono text-sky-700 mt-0.5"
                    >
                      PO Baris: {{ item.po_number }}
                    </div>
                  </td>
                  <td class="px-3 py-2 text-right whitespace-nowrap">
                    {{ item.qty != null ? `${item.qty} ${item.unit || ''}`.trim() : '-' }}
                  </td>
                  <td v-if="showFinancials" class="px-3 py-2 text-right font-mono whitespace-nowrap">
                    {{ formatRupiah(item.unit_price) }}
                  </td>
                  <td v-if="showFinancials" class="px-3 py-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {{ formatRupiah(item.amount) }}
                  </td>
                  <td v-if="showFinancials" class="px-3 py-2 text-right font-mono whitespace-nowrap">
                    <div>PPN: {{ formatRupiah(item.ppn) }}</div>
                    <div v-if="item.pph" class="text-[10px] text-slate-500">PPH: {{ formatRupiah(item.pph) }}</div>
                  </td>
                  <td class="px-3 py-2 whitespace-nowrap">
                    <div class="flex items-center gap-1">
                      <span
                        v-if="item.lingkup_code"
                        class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 font-mono text-[10px] font-semibold"
                      >
                        {{ item.lingkup_code }}
                      </span>
                      <span class="font-medium text-slate-800">{{ item.lab || '-' }}</span>
                    </div>
                    <div v-if="item.sub_lab" class="text-[10px] text-slate-500 mt-0.5">
                      Sub: {{ item.sub_lab }}
                    </div>
                  </td>
                  <td class="px-3 py-2 whitespace-nowrap">
                    <div class="flex flex-wrap gap-1">
                      <span
                        v-if="item.kan_status"
                        class="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-semibold"
                      >
                        {{ item.kan_status }}
                      </span>
                      <span
                        v-if="item.location"
                        class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-semibold"
                      >
                        {{ item.location }}
                      </span>
                      <span v-if="!item.kan_status && !item.location" class="text-slate-400">-</span>
                    </div>
                  </td>
                  <td class="px-3 py-2 whitespace-nowrap">
                    <div>In: {{ formatDateId(item.lab_in_date) }}</div>
                    <div class="text-[10px] text-slate-500">Target: {{ formatDateId(item.target_date) }}</div>
                  </td>
                  <td class="px-3 py-2 whitespace-nowrap">
                    <div>Alat: {{ formatDateId(item.equipment_done_date) }}</div>
                    <div class="text-[10px] text-slate-500">Sert: {{ formatDateId(item.cert_done_date) }}</div>
                  </td>
                  <td class="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                    {{ item.cert_no || '-' }}
                  </td>
                  <td class="px-3 py-2 whitespace-nowrap">
                    <span
                      class="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border"
                      :class="statusPillClass(item.work_status)"
                    >
                      {{ item.work_status || item.ledger_stage }}
                    </span>
                    <div v-if="rawStr(item.raw_row, 'statusAS')" class="text-[10px] text-slate-500 mt-0.5">
                      A-S: {{ rawStr(item.raw_row, 'statusAS') }}
                    </div>
                    <div v-if="rawStr(item.raw_row, 'lagDays')" class="text-[10px] text-slate-500">
                      Lag: {{ rawStr(item.raw_row, 'lagDays') }}
                    </div>
                    <div class="text-[10px] text-slate-400 font-mono mt-0.5">
                      {{ item.ledger_stage }}
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Full Sheet Columns Mode (E–BO, commercial roles only) -->
            <table v-else class="w-full text-xs text-left border-collapse">
              <thead class="bg-slate-100 text-slate-700 border-b border-slate-200">
                <tr>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Row</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">No Order (N)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">No PO (Z)</th>
                  <th class="px-3 py-2 font-semibold min-w-[180px]">Nama Alat (AA)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">Qty (AB-AC)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">Satuan (AD)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">Jumlah (AE)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">PPN (AF)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">PPH (AG)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">Transp (AH)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">Sub Total (AI)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">Terbayar (AJ)</th>
                  <th class="px-3 py-2 font-semibold text-right whitespace-nowrap">Sisa (AK)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Lab / Sub (AL-AM)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">KAN / Lokasi (AN-AO)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Masuk Lab (AP)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Target (AQ)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Selesai Alat (AS)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Selesai Sert (AT)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">No Sert (AU)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Status (R-T)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Invoice / Kwitansi (AV-AW)</th>
                  <th class="px-3 py-2 font-semibold whitespace-nowrap">Ket Batal (BO)</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr v-for="item in store.itemsByOrder[order.no_order] || []" :key="item.id" class="hover:bg-slate-50 align-top">
                  <td class="px-3 py-2 font-mono text-slate-500">#{{ item.sheet_row_number }}</td>
                  <td class="px-3 py-2 font-mono whitespace-nowrap">{{ item.no_order }}</td>
                  <td class="px-3 py-2 font-mono whitespace-nowrap">{{ item.po_number || '-' }}</td>
                  <td class="px-3 py-2 font-semibold text-slate-900">{{ item.instrument_name }}</td>
                  <td class="px-3 py-2 text-right whitespace-nowrap">{{ item.qty != null ? `${item.qty} ${item.unit || ''}`.trim() : '-' }}</td>
                  <td class="px-3 py-2 text-right font-mono whitespace-nowrap">{{ formatRupiah(item.unit_price) }}</td>
                  <td class="px-3 py-2 text-right font-mono whitespace-nowrap">{{ formatRupiah(item.amount) }}</td>
                  <td class="px-3 py-2 text-right font-mono whitespace-nowrap">{{ formatRupiah(item.ppn) }}</td>
                  <td class="px-3 py-2 text-right font-mono whitespace-nowrap">{{ formatRupiah(item.pph) }}</td>
                  <td class="px-3 py-2 text-right font-mono whitespace-nowrap">{{ formatRupiah(item.transport_fee) }}</td>
                  <td class="px-3 py-2 text-right font-mono whitespace-nowrap">{{ formatRupiah(item.sub_total) }}</td>
                  <td class="px-3 py-2 text-right font-mono whitespace-nowrap">{{ formatRupiah(item.total_paid) }}</td>
                  <td class="px-3 py-2 text-right font-mono whitespace-nowrap">{{ formatRupiah(item.balance_due) }}</td>
                  <td class="px-3 py-2 whitespace-nowrap">{{ [item.lab, item.sub_lab].filter(Boolean).join(' / ') || '-' }}</td>
                  <td class="px-3 py-2 whitespace-nowrap">{{ [item.kan_status, item.location].filter(Boolean).join(' · ') || '-' }}</td>
                  <td class="px-3 py-2 whitespace-nowrap">{{ formatDateId(item.lab_in_date) }}</td>
                  <td class="px-3 py-2 whitespace-nowrap">{{ formatDateId(item.target_date) }}</td>
                  <td class="px-3 py-2 whitespace-nowrap">{{ formatDateId(item.equipment_done_date) }}</td>
                  <td class="px-3 py-2 whitespace-nowrap">{{ formatDateId(item.cert_done_date) }}</td>
                  <td class="px-3 py-2 font-mono whitespace-nowrap">{{ item.cert_no || '-' }}</td>
                  <td class="px-3 py-2 whitespace-nowrap">
                    {{ [item.work_status, rawStr(item.raw_row, 'statusAS'), rawStr(item.raw_row, 'lagDays')].filter(Boolean).join(' · ') || '-' }}
                  </td>
                  <td class="px-3 py-2 font-mono whitespace-nowrap">
                    {{ [rawStr(item.raw_row, 'invoiceNo'), rawStr(item.raw_row, 'receiptNo')].filter(Boolean).join(' / ') || '-' }}
                  </td>
                  <td class="px-3 py-2">{{ item.cancel_reason || '-' }}</td>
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
            <label v-if="showFinancials" class="flex items-center gap-1.5 text-xs font-medium text-slate-700 px-2">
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

    <!-- Native <dialog> for Draft / Official Invoice Preview, Issue & Mark Paid -->
    <dialog
      ref="invoiceDialogRef"
      class="w-[95vw] max-w-5xl rounded-2xl border border-slate-200 p-0 shadow-2xl m-auto"
    >
      <div v-if="invoiceOrder" class="flex flex-col max-h-[90vh] bg-white">
        <div class="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="font-bold text-slate-900 text-sm">
                Invoice Penagihan — {{ invoiceOrder.no_order }}
              </h2>
              <span
                class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full border font-bold"
                :class="lifecycleBubbleMeta(resolveLifecycle(invoiceOrder)).pillClass"
              >
                <span
                  class="h-1.5 w-1.5 rounded-full"
                  :class="lifecycleBubbleMeta(resolveLifecycle(invoiceOrder)).dotClass"
                />
                {{ lifecycleBubbleMeta(resolveLifecycle(invoiceOrder)).label }}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              Seluruh alat pada PO telah ter-pooling selesai · {{ invoiceOrder.po_company || invoiceOrder.cert_company || '-' }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              v-if="canManageInvoices && resolveLifecycle(invoiceOrder) === 'SIAP_DITAGIHKAN'"
              type="button"
              :disabled="invoiceBusy"
              class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white text-xs font-semibold cursor-pointer"
              @click="handleIssueInvoice"
            >
              {{ invoiceBusy ? 'Menerbitkan...' : 'Terbitkan Tagihan → Sedang Ditagihkan' }}
            </button>
            <button
              v-if="canManageInvoices && resolveLifecycle(invoiceOrder) === 'SEDANG_DITAGIHKAN'"
              type="button"
              :disabled="invoiceBusy"
              class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white text-xs font-semibold cursor-pointer"
              @click="handleMarkPaid"
            >
              {{ invoiceBusy ? 'Menyimpan...' : '✓ Tandai Lunas (SL)' }}
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              @click="openInvoiceInNewTab"
            >
              Cetak / Save PDF A4
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
              @click="invoiceDialogRef?.close()"
            >
              Tutup
            </button>
          </div>
        </div>

        <div
          v-if="invoiceFeedback"
          class="px-5 py-2 text-xs font-semibold border-b"
          :class="invoiceFeedback.startsWith('✓') ? 'bg-emerald-50 text-emerald-900 border-emerald-200' : 'bg-rose-50 text-rose-900 border-rose-200'"
        >
          {{ invoiceFeedback }}
        </div>

        <div class="flex-1 bg-slate-200 p-4 overflow-auto">
          <iframe
            :srcdoc="invoicePreviewHtml"
            title="Preview Invoice A4"
            class="w-full h-[68vh] bg-white rounded-lg shadow border border-slate-300"
          />
        </div>
      </div>
    </dialog>
    <!-- Order Intake Modal (PO Masuk -> Supabase + Monitoring GSheet) -->
    <OrderIntakeModal
      ref="intakeModalRef"
      :registries="store.registries"
      @created="handleOrderCreated"
    />
  </div>
</template>
