<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useOrdersStore } from '@/stores/orders';
import { supabase } from '@/lib/supabase';
import { buildFmTk01Html, type FmTk01Format } from '@/lib/fmAdm02Print';

const auth = useAuthStore();
const store = useOrdersStore();

const selectedNoOrder = ref('');
const blindMode = ref(true);
const printFormat = ref<FmTk01Format>('sticker_a4');
const physicalOk = ref(true);
const functionOk = ref(true);
const sdmOk = ref(true);
const stdOk = ref(true);
const accessoriesNotes = ref('');
const sealCondition = ref('Baik / Utuh');
const saving = ref(false);
const feedback = ref<string | null>(null);

onMounted(async () => {
  if (store.orders.length === 0) {
    await store.fetchOrders();
  }
  if (!selectedNoOrder.value && store.orders.length > 0) {
    selectedNoOrder.value = store.orders[0].no_order;
    await store.fetchOrderItems(selectedNoOrder.value);
  }
});

const selectedOrder = computed(() =>
  store.orders.find((o) => o.no_order === selectedNoOrder.value) || null
);

const selectedItems = computed(() =>
  selectedNoOrder.value ? store.itemsByOrder[selectedNoOrder.value] || [] : []
);

async function handleOrderChange() {
  feedback.value = null;
  if (selectedNoOrder.value) {
    await store.fetchOrderItems(selectedNoOrder.value);
  }
}

function printFmTk01() {
  if (!selectedOrder.value) return;
  const html = buildFmTk01Html(
    selectedOrder.value,
    selectedItems.value,
    auth.role === 'TECHNICIAN' ? true : blindMode.value,
    printFormat.value
  );
  const win = window.open('', '_blank');
  if (!win) return;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
}

async function submitInspection() {
  if (!selectedNoOrder.value) return;
  saving.value = true;
  feedback.value = null;
  try {
    const { error } = await supabase.from('receiving_inspections').insert({
      no_order: selectedNoOrder.value,
      physical_ok: physicalOk.value,
      function_ok: functionOk.value,
      sdm_ok: sdmOk.value,
      std_ok: stdOk.value,
      accessories_notes: accessoriesNotes.value.trim() || null,
      seal_condition: sealCondition.value.trim() || null,
      inspected_by: auth.displayName,
    });
    if (error) throw error;
    feedback.value = `Hasil Acceptance Test (§7.4) untuk ${selectedNoOrder.value} tersimpan di Supabase.`;
    accessoriesNotes.value = '';
  } catch (err) {
    feedback.value = 'Gagal menyimpan inspeksi: ' + (err instanceof Error ? err.message : String(err));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-5">
    <div>
      <h1 class="text-xl font-bold text-slate-900">Penerimaan Alat &amp; Kartu Alat (FM-TK-01)</h1>
      <p class="text-xs text-slate-500">
        Checkpoint 2 (ISO/IEC 17025 §7.4) — Acceptance Test Fisik/Fungsi/SDM/STD &amp; cetak Kartu Identitas Alat (tanpa harga).
      </p>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <!-- Left: Order selector + Acceptance Form -->
      <div class="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
        <div>
          <label for="rec-order" class="block text-xs font-bold text-slate-700 mb-1">Pilih No Order</label>
          <select
            id="rec-order"
            v-model="selectedNoOrder"
            class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            @change="handleOrderChange"
          >
            <option v-for="o in store.orders" :key="o.no_order" :value="o.no_order">
              {{ o.no_order }} — {{ o.po_company || o.cert_company || '-' }}
            </option>
          </select>
        </div>

        <form class="space-y-3 border-t border-slate-100 pt-3" @submit.prevent="submitInspection">
          <div class="text-xs font-bold text-slate-900">Checklist Acceptance Test (§7.4)</div>
          <div class="grid grid-cols-2 gap-2 text-xs">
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
            <label for="seal" class="block text-xs font-semibold text-slate-700 mb-1">Kondisi Segel / Kemasan</label>
            <input
              id="seal"
              v-model="sealCondition"
              type="text"
              class="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label for="acc" class="block text-xs font-semibold text-slate-700 mb-1">Catatan Kelengkapan / Aksesori</label>
            <textarea
              id="acc"
              v-model="accessoriesNotes"
              rows="2"
              placeholder="Adaptor, kabel probe, hardcase, dll."
              class="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <button
            v-if="auth.role !== 'TECHNICIAN'"
            type="submit"
            :disabled="saving || !selectedNoOrder"
            class="w-full rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold py-2.5 cursor-pointer"
          >
            {{ saving ? 'Menyimpan...' : 'Simpan Log Acceptance Test' }}
          </button>

          <div v-if="feedback" class="text-xs rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 p-2.5">
            {{ feedback }}
          </div>
        </form>
      </div>

      <!-- Right: FM-TK-01 Kartu Alat Preview & Print -->
      <div class="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-4 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-sm font-bold text-slate-900">
              Cetak FM-TK-01 (Kartu / Stiker Alat) — {{ selectedOrder?.no_order || '-' }}
            </h2>
            <p class="text-xs text-slate-500">
              {{ selectedItems.length }} baris alat · Mode Blind mengosongkan kolom pemilik pada label.
            </p>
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
            <label v-if="auth.role !== 'TECHNICIAN'" class="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <input v-model="blindMode" type="checkbox" />
              <span>Kosongkan Pemilik (Blind)</span>
            </label>
            <button
              type="button"
              :disabled="!selectedOrder"
              class="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              @click="printFmTk01"
            >
              Cetak Stiker / Kartu
            </button>
          </div>
        </div>

        <div class="overflow-x-auto border border-slate-200 rounded-lg">
          <table class="w-full text-xs text-left border-collapse">
            <thead class="bg-slate-100 text-slate-700 border-b border-slate-200">
              <tr>
                <th class="px-3 py-2">#</th>
                <th class="px-3 py-2">Nama Alat</th>
                <th class="px-3 py-2">Qty</th>
                <th class="px-3 py-2">Lingkup</th>
                <th class="px-3 py-2">Lokasi</th>
                <th class="px-3 py-2">Tahap Ledger</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="(it, idx) in selectedItems" :key="it.id">
                <td class="px-3 py-2 font-mono text-slate-500">{{ idx + 1 }}</td>
                <td class="px-3 py-2 font-medium text-slate-900">{{ it.instrument_name }}</td>
                <td class="px-3 py-2">{{ it.qty ?? 1 }} {{ it.unit || '' }}</td>
                <td class="px-3 py-2 font-mono">{{ it.lingkup_code || it.lab || '-' }}</td>
                <td class="px-3 py-2">{{ it.location || '-' }}</td>
                <td class="px-3 py-2">
                  <span class="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-semibold">
                    {{ it.ledger_stage }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>
