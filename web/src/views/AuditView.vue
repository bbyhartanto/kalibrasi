<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { supabase } from '@/lib/supabase';
import type { AuditLedgerEvent } from '@/types/kalibrasi';

const events = ref<AuditLedgerEvent[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

async function fetchEvents() {
  loading.value = true;
  error.value = null;
  try {
    const { data, error: err } = await supabase
      .from('audit_ledger_events')
      .select('*')
      .order('id', { ascending: false })
      .limit(100);
    if (err) throw err;
    events.value = (data || []) as AuditLedgerEvent[];
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void fetchEvents();
});

const chainValid = computed(() => {
  if (events.value.length === 0) return true;
  const asc = [...events.value].reverse();
  for (let i = 1; i < asc.length; i++) {
    if (asc[i].prev_hash !== asc[i - 1].event_hash) {
      return false;
    }
  }
  return true;
});

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('id-ID');
}
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-bold text-slate-900">Audit Ledger ALCOA+ (Immutable)</h1>
        <p class="text-xs text-slate-500">
          Log append-only berantai SHA-256 (dilindungi trigger PostgreSQL `BEFORE UPDATE OR DELETE`). Hanya dapat diakses Super Admin, Manager Mutu, &amp; Penyelia.
        </p>
      </div>

      <div class="flex items-center gap-2">
        <span
          class="px-3 py-1.5 rounded-full text-xs font-bold border"
          :class="
            chainValid
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-red-50 text-red-800 border-red-200'
          "
        >
          {{ chainValid ? '✓ Rantai Hash SHA-256 Utuh' : '✕ Anomali Rantai Hash!' }}
        </span>
        <button
          type="button"
          class="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold hover:bg-slate-50 cursor-pointer"
          @click="fetchEvents"
        >
          Muat Ulang
        </button>
      </div>
    </div>

    <div v-if="error" class="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
      {{ error }}
    </div>

    <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
      <div v-if="loading" class="p-8 text-center text-sm text-slate-500">Memuat Audit Ledger...</div>
      <table v-else class="w-full text-xs text-left border-collapse">
        <thead class="bg-slate-100 text-slate-700 border-b border-slate-200">
          <tr>
            <th class="px-3 py-2.5">ID</th>
            <th class="px-3 py-2.5">Waktu</th>
            <th class="px-3 py-2.5">Event</th>
            <th class="px-3 py-2.5">Entitas</th>
            <th class="px-3 py-2.5">Aktor / Role</th>
            <th class="px-3 py-2.5">Prev → Event Hash</th>
            <th class="px-3 py-2.5">Ringkasan Payload</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="ev in events" :key="ev.id" class="hover:bg-slate-50 align-top">
            <td class="px-3 py-2.5 font-mono font-bold text-slate-700">#{{ ev.id }}</td>
            <td class="px-3 py-2.5 whitespace-nowrap text-slate-600">{{ formatTimestamp(ev.event_time) }}</td>
            <td class="px-3 py-2.5">
              <span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono text-[10px] font-semibold">
                {{ ev.event_type }}
              </span>
            </td>
            <td class="px-3 py-2.5 font-mono text-slate-800">{{ ev.entity_type }}:{{ ev.entity_id }}</td>
            <td class="px-3 py-2.5">
              <div class="font-semibold text-slate-800">{{ ev.actor_id }}</div>
              <div class="text-[10px] text-slate-500">{{ ev.actor_role }} · {{ ev.source }}</div>
            </td>
            <td class="px-3 py-2.5 font-mono text-[10px] text-slate-600">
              <div>prev: {{ (ev.prev_hash || '').slice(0, 12) }}</div>
              <div class="text-slate-900 font-semibold">curr: {{ ev.event_hash.slice(0, 12) }}</div>
            </td>
            <td class="px-3 py-2.5 font-mono text-[10px] text-slate-600 max-w-xs break-all space-y-1">
              <div v-if="typeof ev.payload?.pdf_drive_url === 'string'" class="flex flex-wrap items-center gap-1.5 font-sans">
                <a
                  :href="String(ev.payload.pdf_drive_url)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold"
                >
                  📄 Buka Sertifikat PDF ↗
                </a>
                <span v-if="typeof ev.payload?.sha256_hash === 'string'" class="text-[10px] font-mono text-slate-500">
                  SHA-256: {{ String(ev.payload.sha256_hash).slice(0, 12) }}…
                </span>
              </div>
              <div>{{ JSON.stringify(ev.payload) }}</div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
