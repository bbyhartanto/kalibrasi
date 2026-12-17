<script setup lang="ts">
import { useAuthStore } from '@/stores/auth';
import { ROLE_META } from '@/types/kalibrasi';

const auth = useAuthStore();
</script>

<template>
  <div class="max-w-lg mx-auto bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3 mt-10">
    <div class="inline-flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-700 font-bold text-lg">
      403
    </div>
    <h1 class="text-lg font-bold text-slate-900">Akses Dibatasi oleh RBAC</h1>
    <p class="text-sm text-slate-600">
      Role Anda saat ini adalah
      <b>{{ auth.role ? ROLE_META[auth.role].label : '-' }}</b>, sehingga tidak memiliki izin untuk membuka halaman ini
      sesuai kebijakan isolasi ISO/IEC 17025 (§4.2 &amp; §6.2).
    </p>
    <div class="pt-2">
      <router-link
        to="/orders"
        class="inline-flex items-center px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
      >
        Kembali ke Monitoring Order
      </router-link>
    </div>
  </div>
</template>
