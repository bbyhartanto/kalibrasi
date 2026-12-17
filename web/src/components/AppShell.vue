<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useOrdersStore } from '@/stores/orders';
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
  badge?: string;
  visible: boolean;
}

const navItems = computed<NavItem[]>(() => {
  const r = auth.role as UserRole | null;
  return [
    { to: '/orders', label: 'Monitoring Order', badge: 'CP1', visible: true },
    { to: '/despatch', label: 'Despatch', badge: 'CP3', visible: auth.canDespatch },
    {
      to: '/receiving',
      label: 'Penerimaan & FM-TK-01',
      badge: 'CP2',
      visible: Boolean(r && ['SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT', 'ADMIN', 'RECEIVING', 'TECHNICIAN'].includes(r)),
    },
    { to: '/audit', label: 'Audit Ledger ALCOA+', badge: 'KAN', visible: canAccessAudit(r) },
    { to: '/users', label: 'RBAC & Personel', badge: '§6.2', visible: canManageUsers(r) },
  ].filter((item) => item.visible);
});

const roleInfo = computed(() => (auth.role ? ROLE_META[auth.role] : null));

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
            <span
              v-if="item.badge"
              class="text-[10px] px-1.5 py-0.5 rounded font-semibold"
              :class="
                route.path === item.to
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-200/80 text-slate-700'
              "
            >
              {{ item.badge }}
            </span>
          </router-link>
        </nav>

        <div class="flex items-center gap-2.5 shrink-0">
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
  </div>
</template>
