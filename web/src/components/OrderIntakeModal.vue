<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { N8N_WEBHOOK_BASE, supabase } from '@/lib/supabase';
import { formatDateId, formatRupiah } from '@/lib/fmAdm02Print';
import type { MonthlyDriveRegistry } from '@/types/kalibrasi';

export interface OrderIntakeCreatedPayload {
  noOrder: string;
  sourceMonth: string;
  itemCount: number;
  sheetPushed: boolean;
  sheetName?: string;
  sheetUrl?: string;
  sheetRowStart?: number;
  sheetRowEnd?: number;
  sheetError?: string;
}

interface DraftItem {
  instrument_name: string;
  qty: number;
  unit: string;
  unit_price: number;
  kan_status: 'KAN' | 'NON KAN';
  location: 'INLAB' | 'ONSITE';
  lab_in_date: string;
  target_date: string;
}

const props = defineProps<{
  registries: MonthlyDriveRegistry[];
}>();

const emit = defineEmits<{
  created: [payload: OrderIntakeCreatedPayload];
}>();

const dialogRef = ref<HTMLDialogElement | null>(null);

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysIso(baseIso: string, days: number): string {
  const m = baseIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return baseIso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

const activeMonths = computed(() =>
  props.registries.filter((r) => !r.is_historical && r.is_active)
);

const sourceMonth = ref('2026-01');
const orderDate = ref(todayIso());
const poNumber = ref('');
const poCompany = ref('');
const poAddress = ref('');
const sameAsPoCompany = ref(true);
const certCompany = ref('');
const certAddress = ref('');
const pic = ref('');
const phone = ref('');
const email = ref('');
const includePpn = ref(true);

const items = ref<DraftItem[]>([]);

const previewNoOrder = ref<string>('...');
const previewSheetName = ref<string>('');
const loadingPreview = ref(false);
const submitting = ref(false);
const submitStage = ref<string>('');
const formError = ref<string | null>(null);

function createBlankItem(): DraftItem {
  const base = orderDate.value || todayIso();
  return {
    instrument_name: '',
    qty: 1,
    unit: 'Unit',
    unit_price: 0,
    kan_status: 'KAN',
    location: 'INLAB',
    lab_in_date: base,
    target_date: addDaysIso(base, 5),
  };
}

async function refreshOrderNoPreview() {
  if (!sourceMonth.value) return;
  loadingPreview.value = true;
  try {
    const { data, error } = await supabase.rpc('rpc_get_next_order_no_preview', {
      p_source_month: sourceMonth.value,
    });
    if (error) throw error;
    const res = data as {
      next_no_order?: string;
      monitoring_sheet_name?: string;
    };
    previewNoOrder.value = res.next_no_order || '-';
    previewSheetName.value = res.monitoring_sheet_name || '';
  } catch {
    previewNoOrder.value = '(auto)';
  } finally {
    loadingPreview.value = false;
  }
}

watch(sourceMonth, () => {
  if (dialogRef.value?.open) {
    void refreshOrderNoPreview();
  }
});

const totals = computed(() => {
  let qty = 0;
  let amount = 0;
  for (const it of items.value) {
    const q = Math.max(Number(it.qty) || 0, 0);
    const p = Math.max(Number(it.unit_price) || 0, 0);
    qty += q;
    amount += q * p;
  }
  const ppn = includePpn.value ? Math.round(amount * 0.11) : 0;
  return {
    rows: items.value.length,
    qty,
    amount,
    ppn,
    grandTotal: amount + ppn,
  };
});

function addItemRow() {
  items.value.push(createBlankItem());
}

function duplicateItemRow(idx: number) {
  const src = items.value[idx];
  if (!src) return;
  items.value.splice(idx + 1, 0, { ...src });
}

function removeItemRow(idx: number) {
  if (items.value.length <= 1) return;
  items.value.splice(idx, 1);
}

function resetForm() {
  const defaultReg = activeMonths.value[0];
  sourceMonth.value = defaultReg?.year_month || '2026-01';
  orderDate.value = todayIso();
  poNumber.value = '';
  poCompany.value = '';
  poAddress.value = '';
  sameAsPoCompany.value = true;
  certCompany.value = '';
  certAddress.value = '';
  pic.value = '';
  phone.value = '';
  email.value = '';
  includePpn.value = true;
  items.value = [createBlankItem()];
  formError.value = null;
  submitStage.value = '';
}

function open() {
  resetForm();
  dialogRef.value?.showModal();
  void refreshOrderNoPreview();
}

function close() {
  if (submitting.value) return;
  dialogRef.value?.close();
}

async function handleSubmit() {
  formError.value = null;
  if (!poCompany.value.trim()) {
    formError.value = 'Nama perusahaan pemesan (Pemilik PO) wajib diisi.';
    return;
  }
  const cleanItems = items.value.map((it) => ({
    instrument_name: it.instrument_name.trim(),
    qty: Math.max(Number(it.qty) || 1, 1),
    unit: it.unit.trim() || 'Unit',
    unit_price: Math.max(Number(it.unit_price) || 0, 0),
    kan_status: it.kan_status,
    location: it.location,
    lab_in_date: it.lab_in_date || orderDate.value,
    target_date: it.target_date || addDaysIso(it.lab_in_date || orderDate.value, 5),
  }));

  if (cleanItems.length === 0 || cleanItems.some((it) => !it.instrument_name)) {
    formError.value = 'Pastikan seluruh baris alat memiliki Nama Alat yang terisi.';
    return;
  }

  submitting.value = true;
  submitStage.value = 'Menyimpan ke Supabase & membuat No Order...';

  try {
    const payload = {
      source_month: sourceMonth.value,
      order_date: orderDate.value,
      po_number: poNumber.value.trim() || null,
      po_company: poCompany.value.trim(),
      po_address: poAddress.value.trim() || null,
      cert_company: sameAsPoCompany.value
        ? poCompany.value.trim()
        : certCompany.value.trim() || poCompany.value.trim(),
      cert_address: sameAsPoCompany.value
        ? poAddress.value.trim() || null
        : certAddress.value.trim() || poAddress.value.trim() || null,
      pic: pic.value.trim() || null,
      phone: phone.value.trim() || null,
      email: email.value.trim() || null,
      ppn_rate: includePpn.value ? 0.11 : 0,
      items: cleanItems,
    };

    const { data, error: rpcErr } = await supabase.rpc('rpc_create_order_intake', {
      p_payload: payload,
    });
    if (rpcErr) throw rpcErr;

    const created = data as {
      ok?: boolean;
      no_order?: string;
      source_month?: string;
      item_count?: number;
      monitoring_sheet_name?: string;
    };
    const noOrder = created.no_order || '';

    // Step 2: Immediately dual-write to Monitoring_Order_YYYY_MM via n8n
    submitStage.value = `Menulis ${noOrder} ke ${created.monitoring_sheet_name || 'Monitoring GSheet'}...`;
    let sheetPushed = false;
    let sheetName = created.monitoring_sheet_name || '';
    let sheetUrl = '';
    let sheetRowStart: number | undefined;
    let sheetRowEnd: number | undefined;
    let sheetError: string | undefined;

    try {
      const pushRes = await fetch(`${N8N_WEBHOOK_BASE}/kalibrasi/orders/push-to-sheet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ noOrder }),
      });
      const pushData = (await pushRes.json().catch(() => ({}))) as {
        ok?: boolean;
        sheetName?: string;
        sheetUrl?: string;
        sheetRowStart?: number;
        sheetRowEnd?: number;
        message?: string;
      };
      if (pushRes.ok && pushData.ok) {
        sheetPushed = true;
        sheetName = pushData.sheetName || sheetName;
        sheetUrl = pushData.sheetUrl || '';
        sheetRowStart = pushData.sheetRowStart;
        sheetRowEnd = pushData.sheetRowEnd;
      } else {
        sheetError = pushData.message || `HTTP ${pushRes.status} dari n8n Sheet Writer`;
      }
    } catch (pushErr) {
      sheetError = pushErr instanceof Error ? pushErr.message : String(pushErr);
    }

    dialogRef.value?.close();
    emit('created', {
      noOrder,
      sourceMonth: created.source_month || sourceMonth.value,
      itemCount: created.item_count || cleanItems.length,
      sheetPushed,
      sheetName,
      sheetUrl,
      sheetRowStart,
      sheetRowEnd,
      sheetError,
    });
  } catch (err) {
    formError.value = err instanceof Error ? err.message : String(err);
  } finally {
    submitting.value = false;
    submitStage.value = '';
  }
}

defineExpose({ open, close });
</script>

<template>
  <dialog
    ref="dialogRef"
    class="w-[96vw] max-w-5xl rounded-2xl border border-slate-200 p-0 shadow-2xl m-auto"
  >
    <form class="flex flex-col max-h-[92vh] bg-white" @submit.prevent="handleSubmit">
      <!-- Header -->
      <div class="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-base font-bold text-slate-900">Order Baru — Input PO Masuk (§7.1)</h2>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-slate-900 text-white">
              {{ loadingPreview ? 'Menghitung...' : previewNoOrder }}
            </span>
          </div>
          <p class="text-xs text-slate-500 mt-0.5">
            Otomatis tersimpan ke <b>Supabase</b> sekaligus tertulis ke Google Sheet
            <b class="font-mono text-slate-700">{{ previewSheetName || `Monitoring_Order_${sourceMonth}` }}</b>
            (tanpa menimpa kolom rumus).
          </p>
        </div>
        <button
          type="button"
          :disabled="submitting"
          class="text-slate-400 hover:text-slate-700 font-bold text-sm cursor-pointer disabled:opacity-50"
          @click="close"
        >
          ✕
        </button>
      </div>

      <!-- Body -->
      <div class="p-5 overflow-y-auto space-y-5 text-xs">
        <div
          v-if="formError"
          role="alert"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
        >
          ⚠ {{ formError }}
        </div>

        <!-- Section 1: Bulan Monitoring & Header PO -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 rounded-xl border border-slate-200 p-4">
          <div>
            <label for="oi-month" class="block font-bold text-slate-700 mb-1">
              Bulan Monitoring <span class="text-rose-600">*</span>
            </label>
            <select
              id="oi-month"
              v-model="sourceMonth"
              required
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              <option v-for="reg in activeMonths" :key="reg.year_month" :value="reg.year_month">
                {{ reg.year_month }} — {{ reg.label }}
              </option>
            </select>
          </div>

          <div>
            <label for="oi-date" class="block font-bold text-slate-700 mb-1">
              Tanggal Order <span class="text-slate-400 font-normal">({{ formatDateId(orderDate) }})</span>
            </label>
            <input
              id="oi-date"
              v-model="orderDate"
              type="date"
              required
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900"
            />
          </div>

          <div>
            <label for="oi-po" class="block font-bold text-slate-700 mb-1">Nomor PO Pelanggan</label>
            <input
              id="oi-po"
              v-model="poNumber"
              type="text"
              placeholder="Contoh: 26/PO-PTX/0012 (opsional)"
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>

          <div class="md:col-span-2">
            <label for="oi-company" class="block font-bold text-slate-700 mb-1">
              Perusahaan Pemesan (Pemilik PO) <span class="text-rose-600">*</span>
            </label>
            <input
              id="oi-company"
              v-model="poCompany"
              type="text"
              required
              placeholder="Contoh: PT. Nusantara Presisi Manufaktur"
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </div>

          <div>
            <label for="oi-pic" class="block font-bold text-slate-700 mb-1">Nama PIC</label>
            <input
              id="oi-pic"
              v-model="pic"
              type="text"
              placeholder="Bapak / Ibu..."
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            />
          </div>

          <div class="md:col-span-2">
            <label for="oi-addr" class="block font-bold text-slate-700 mb-1">Alamat PO / Pemesan</label>
            <input
              id="oi-addr"
              v-model="poAddress"
              type="text"
              placeholder="Kawasan Industri / Kota..."
              class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            />
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div>
              <label for="oi-phone" class="block font-bold text-slate-700 mb-1">Telepon / WA</label>
              <input
                id="oi-phone"
                v-model="phone"
                type="text"
                placeholder="0812..."
                class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
              />
            </div>
            <div>
              <label for="oi-email" class="block font-bold text-slate-700 mb-1">Email</label>
              <input
                id="oi-email"
                v-model="email"
                type="email"
                placeholder="pic@klien.co.id"
                class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
              />
            </div>
          </div>

          <div class="md:col-span-3 pt-1">
            <label class="inline-flex items-center gap-2 cursor-pointer select-none font-semibold text-slate-700">
              <input v-model="sameAsPoCompany" type="checkbox" class="rounded border-slate-300" />
              <span>Nama &amp; Alamat Sertifikat sama dengan Perusahaan Pemesan</span>
            </label>
          </div>

          <template v-if="!sameAsPoCompany">
            <div class="md:col-span-1">
              <label for="oi-cert-co" class="block font-bold text-slate-700 mb-1">Atas Nama Sertifikat</label>
              <input
                id="oi-cert-co"
                v-model="certCompany"
                type="text"
                placeholder="Nama pemilik pada sertifikat"
                class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div class="md:col-span-2">
              <label for="oi-cert-addr" class="block font-bold text-slate-700 mb-1">Alamat Sertifikat</label>
              <input
                id="oi-cert-addr"
                v-model="certAddress"
                type="text"
                placeholder="Alamat yang dicetak pada sertifikat"
                class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
          </template>
        </div>

        <!-- Section 2: Daftar Alat Kalibrasi -->
        <div class="space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-bold text-slate-900">Daftar Alat Kalibrasi ({{ items.length }} baris)</h3>
              <p class="text-[11px] text-slate-500">
                Lingkup &amp; Instruksi Kerja (IK) akan ditetapkan oleh Manager Teknik di halaman <b>Despatch</b>.
              </p>
            </div>
            <div class="flex items-center gap-3">
              <label class="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input v-model="includePpn" type="checkbox" class="rounded border-slate-300" />
                <span>Hitung PPN 11%</span>
              </label>
              <button
                type="button"
                class="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-semibold cursor-pointer"
                @click="addItemRow"
              >
                + Tambah Alat
              </button>
            </div>
          </div>

          <div class="border border-slate-200 rounded-xl overflow-x-auto">
            <table class="w-full text-xs text-left border-collapse">
              <thead class="bg-slate-100 text-slate-700 border-b border-slate-200">
                <tr>
                  <th class="px-2 py-2 text-center w-8">#</th>
                  <th class="px-2 py-2 min-w-[230px]">Nama Alat / Merk / S/N <span class="text-rose-600">*</span></th>
                  <th class="px-2 py-2 w-16 text-right">Qty</th>
                  <th class="px-2 py-2 w-20">Satuan</th>
                  <th class="px-2 py-2 w-32 text-right">Harga Satuan (Rp)</th>
                  <th class="px-2 py-2 w-24">KAN</th>
                  <th class="px-2 py-2 w-24">Lokasi</th>
                  <th class="px-2 py-2 w-32">Tgl Masuk Lab</th>
                  <th class="px-2 py-2 w-32">Target Selesai</th>
                  <th class="px-2 py-2 w-28 text-right">Jumlah</th>
                  <th class="px-2 py-2 w-16 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 bg-white">
                <tr v-for="(it, idx) in items" :key="idx" class="align-middle">
                  <td class="px-2 py-2 text-center font-mono text-slate-500">{{ idx + 1 }}</td>
                  <td class="px-2 py-1.5">
                    <input
                      v-model="it.instrument_name"
                      type="text"
                      required
                      placeholder="Contoh: Timbangan Digital Mettler 100g (S/N ...)"
                      class="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </td>
                  <td class="px-2 py-1.5">
                    <input
                      v-model.number="it.qty"
                      type="number"
                      min="1"
                      step="1"
                      required
                      class="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs text-right font-mono"
                    />
                  </td>
                  <td class="px-2 py-1.5">
                    <select
                      v-model="it.unit"
                      class="w-full rounded-md border border-slate-300 bg-white px-1.5 py-1.5 text-xs"
                    >
                      <option value="Unit">Unit</option>
                      <option value="Pcs">Pcs</option>
                      <option value="Set">Set</option>
                      <option value="Titik">Titik</option>
                    </select>
                  </td>
                  <td class="px-2 py-1.5">
                    <input
                      v-model.number="it.unit_price"
                      type="number"
                      min="0"
                      step="5000"
                      class="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs text-right font-mono"
                    />
                  </td>
                  <td class="px-2 py-1.5">
                    <select
                      v-model="it.kan_status"
                      class="w-full rounded-md border border-slate-300 bg-white px-1.5 py-1.5 text-xs font-semibold"
                    >
                      <option value="KAN">KAN</option>
                      <option value="NON KAN">NON KAN</option>
                    </select>
                  </td>
                  <td class="px-2 py-1.5">
                    <select
                      v-model="it.location"
                      class="w-full rounded-md border border-slate-300 bg-white px-1.5 py-1.5 text-xs font-semibold"
                    >
                      <option value="INLAB">INLAB</option>
                      <option value="ONSITE">ONSITE</option>
                    </select>
                  </td>
                  <td class="px-2 py-1.5">
                    <input
                      v-model="it.lab_in_date"
                      type="date"
                      class="w-full rounded-md border border-slate-300 px-1.5 py-1.5 text-xs"
                    />
                  </td>
                  <td class="px-2 py-1.5">
                    <input
                      v-model="it.target_date"
                      type="date"
                      class="w-full rounded-md border border-slate-300 px-1.5 py-1.5 text-xs"
                    />
                  </td>
                  <td class="px-2 py-1.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {{ formatRupiah((Number(it.qty) || 0) * (Number(it.unit_price) || 0)) }}
                  </td>
                  <td class="px-2 py-1.5 text-center whitespace-nowrap">
                    <button
                      type="button"
                      title="Duplikat baris"
                      class="px-1.5 py-1 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                      @click="duplicateItemRow(idx)"
                    >
                      ⧉
                    </button>
                    <button
                      type="button"
                      title="Hapus baris"
                      :disabled="items.length <= 1"
                      class="px-1.5 py-1 rounded hover:bg-rose-100 text-rose-600 disabled:opacity-30 cursor-pointer"
                      @click="removeItemRow(idx)"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Totals Bar -->
          <div class="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div class="text-xs text-slate-600">
              Total: <b>{{ totals.rows }} baris</b> ({{ totals.qty }} unit) · Estimasi Nilai Order:
            </div>
            <div class="flex flex-wrap items-center gap-4 text-xs">
              <span>Subtotal: <b class="font-mono text-slate-900">{{ formatRupiah(totals.amount) }}</b></span>
              <span v-if="includePpn">PPN 11%: <b class="font-mono text-slate-900">{{ formatRupiah(totals.ppn) }}</b></span>
              <span class="text-sm font-bold text-emerald-700 font-mono">
                Total: {{ formatRupiah(totals.grandTotal) }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div class="text-[11px] text-slate-500">
          <span v-if="submitStage" class="font-semibold text-cyan-800">⏳ {{ submitStage }}</span>
          <span v-else>Setelah disimpan, order otomatis muncul di <b>/orders</b>, <b>/receiving</b>, <b>/despatch</b> &amp; <b>Monitoring GSheet</b>.</span>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            :disabled="submitting"
            class="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
            @click="close"
          >
            Batal
          </button>
          <button
            type="submit"
            :disabled="submitting || activeMonths.length === 0"
            class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white text-xs font-semibold cursor-pointer"
          >
            {{ submitting ? 'Menyimpan & Push GSheet...' : '✓ Simpan Order & Tulis ke Monitoring GSheet' }}
          </button>
        </div>
      </div>
    </form>
  </dialog>
</template>
