<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useOrdersStore } from '@/stores/orders';
import { supabase } from '@/lib/supabase';
import {
  ROLE_META,
  canAccessAudit,
  canManageUsers,
  canSeePrices,
  type UserRole,
} from '@/types/kalibrasi';

const auth = useAuthStore();
const ordersStore = useOrdersStore();
const router = useRouter();
const route = useRoute();

interface NavItem {
  to: string;
  label: string;
  visible: boolean;
}

const navItems = computed<NavItem[]>(() => {
  const r = auth.role as UserRole | null;
  return [
    { to: '/orders', label: 'Orders', visible: true },
    { to: '/despatch', label: 'Despatch', visible: auth.canDespatch },
    {
      to: '/receiving',
      label: 'Penerimaan & FM-TK-01',
      visible: Boolean(r && ['SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT', 'ADMIN', 'RECEIVING', 'TECHNICIAN'].includes(r)),
    },
    { to: '/audit', label: 'Audit Ledger ALCOA+', visible: canAccessAudit(r) },
    { to: '/users', label: 'RBAC & Personel', visible: canManageUsers(r) },
  ].filter((item) => item.visible);
});

const roleInfo = computed(() => (auth.role ? ROLE_META[auth.role] : null));

// Change own password modal
const passwordDialog = ref<HTMLDialogElement | null>(null);
const newPassword = ref('');
const confirmPassword = ref('');
const showPass = ref(false);
const passSaving = ref(false);
const passError = ref<string | null>(null);
const passSuccess = ref<string | null>(null);

function openPasswordModal() {
  newPassword.value = '';
  confirmPassword.value = '';
  showPass.value = false;
  passError.value = null;
  passSuccess.value = null;
  passwordDialog.value?.showModal();
}

function closePasswordModal() {
  passwordDialog.value?.close();
}

async function handleChangeOwnPassword() {
  passError.value = null;
  passSuccess.value = null;

  if (newPassword.value.length < 8) {
    passError.value = 'Password baru wajib minimal 8 karakter.';
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    passError.value = 'Konfirmasi password tidak cocok.';
    return;
  }

  passSaving.value = true;
  try {
    const { error } = await supabase.auth.updateUser({
      password: newPassword.value,
    });
    if (error) throw error;
    passSuccess.value = 'Password Anda berhasil diperbarui.';
    newPassword.value = '';
    confirmPassword.value = '';
  } catch (err) {
    passError.value = err instanceof Error ? err.message : String(err);
  } finally {
    passSaving.value = false;
  }
}

onMounted(() => {
  if (auth.isAuthenticated) {
    ordersStore.subscribeRealtime();
  }
});

onUnmounted(() => {
  ordersStore.unsubscribeRealtime();
});

async function handleSignOut() {
  ordersStore.reset();
  await auth.signOut();
  await router.replace({ name: 'login' });
}
</script>

<template>
  <div class="min-h-screen flex flex-col bg-slate-50">
    <header class="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <div class="flex items-center gap-3 min-w-0">
          <img
            src="/das-logo.jpg"
            alt="Logo PT. Digital Akurasi Sistem"
            class="h-9 w-9 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shrink-0"
          />
          <div class="min-w-0">
            <div class="font-bold text-slate-900 text-sm sm:text-base truncate leading-tight">
              DAS Kalibrasi Ledger
            </div>
            <div class="text-[11px] text-slate-500 truncate">
              ISO/IEC 17025 (KAN) · Supabase + n8n
            </div>
          </div>
        </div>

        <nav aria-label="Navigasi utama" class="hidden md:flex items-center gap-1">
          <router-link
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            class="px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5"
            :class="
              route.path === item.to
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            "
          >
            <span>{{ item.label }}</span>
          </router-link>
        </nav>

        <div class="flex items-center gap-2 shrink-0">
          <span
            class="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border"
            :class="
              ordersStore.realtimeStatus === 'SUBSCRIBED'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            "
            :title="`Supabase Realtime: ${ordersStore.realtimeStatus}`"
          >
            <span
              class="h-2 w-2 rounded-full"
              :class="
                ordersStore.realtimeStatus === 'SUBSCRIBED'
                  ? 'bg-emerald-500 animate-pulse'
                  : 'bg-slate-400'
              "
            />
            <span>{{ ordersStore.realtimeStatus === 'SUBSCRIBED' ? 'Realtime' : 'Offline' }}</span>
          </span>

          <div class="hidden sm:flex flex-col items-end text-right leading-tight">
            <span class="text-xs font-semibold text-slate-800 max-w-[140px] truncate">
              {{ auth.displayName }}
            </span>
            <span
              v-if="roleInfo"
              class="text-[10px] px-1.5 py-0.5 rounded border font-semibold mt-0.5"
              :class="roleInfo.badgeClass"
            >
              {{ roleInfo.label }}
            </span>
          </div>

          <button
            type="button"
            class="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Ubah password akun Anda"
            @click="openPasswordModal"
          >
            Password
          </button>

          <button
            type="button"
            class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            @click="handleSignOut"
          >
            Keluar
          </button>
        </div>
      </div>

      <!-- Mobile navigation strip -->
      <div class="md:hidden border-t border-slate-100 px-3 py-2 flex items-center gap-1.5 overflow-x-auto">
        <router-link
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap"
          :class="
            route.path === item.to
              ? 'bg-slate-900 text-white'
              : 'bg-slate-100 text-slate-700'
          "
        >
          {{ item.label }}
        </router-link>
      </div>
    </header>

    <div
      v-if="auth.role && !canSeePrices(auth.role)"
      class="bg-amber-50 border-b border-amber-200 text-amber-900 text-xs py-1.5 px-4 text-center"
    >
      Mode Operasional ISO/IEC 17025 (§4.2): data harga &amp; penagihan disembunyikan secara otomatis di level database untuk role
      <b>{{ roleInfo?.label }}</b>.
    </div>

    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
      <slot />
    </main>

    <!-- Self-service Change Password Dialog -->
    <dialog
      ref="passwordDialog"
      aria-labelledby="own-password-title"
      class="m-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-900/50"
      @click.self="closePasswordModal"
    >
      <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 id="own-password-title" class="text-base font-bold text-slate-900">Ganti Password Saya</h2>
          <p class="text-xs text-slate-500">{{ auth.user?.email }}</p>
        </div>
        <button
          type="button"
          class="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          aria-label="Tutup modal"
          @click="closePasswordModal"
        >
          ✕
        </button>
      </div>

      <form class="p-5 space-y-4" @submit.prevent="handleChangeOwnPassword">
        <div
          v-if="passError"
          role="alert"
          class="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
        >
          {{ passError }}
        </div>
        <div
          v-if="passSuccess"
          role="status"
          class="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800"
        >
          {{ passSuccess }}
        </div>

        <div>
          <div class="flex items-center justify-between mb-1">
            <label for="self-new-pass" class="text-xs font-semibold text-slate-700">Password Baru</label>
            <button
              type="button"
              class="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              @click="showPass = !showPass"
            >
              {{ showPass ? 'Sembunyikan' : 'Tampilkan' }}
            </button>
          </div>
          <input
            id="self-new-pass"
            v-model="newPassword"
            :type="showPass ? 'text' : 'password'"
            autocomplete="new-password"
            minlength="8"
            required
            placeholder="Minimal 8 karakter"
            class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
          />
        </div>

        <div>
          <label for="self-confirm-pass" class="block text-xs font-semibold text-slate-700 mb-1">
            Konfirmasi Password Baru
          </label>
          <input
            id="self-confirm-pass"
            v-model="confirmPassword"
            :type="showPass ? 'text' : 'password'"
            autocomplete="new-password"
            minlength="8"
            required
            placeholder="Ulangi password baru"
            class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
          />
        </div>

        <div class="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            class="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            @click="closePasswordModal"
          >
            Tutup
          </button>
          <button
            type="submit"
            :disabled="passSaving"
            class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold cursor-pointer"
          >
            {{ passSaving ? 'Menyimpan...' : 'Simpan Password' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
