import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import type { UserRole } from '@/types/kalibrasi';

declare module 'vue-router' {
  interface RouteMeta {
    requiresAuth?: boolean;
    requiresDespatch?: boolean;
    guestOnly?: boolean;
    roles?: UserRole[];
    title?: string;
  }
}

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { guestOnly: true, title: 'Masuk — DAS Kalibrasi' },
    },
    {
      path: '/reset-password',
      name: 'reset-password',
      component: () => import('@/views/ResetPasswordView.vue'),
      meta: { title: 'Atur Ulang Password — DAS Kalibrasi' },
    },
    {
      path: '/',
      redirect: '/orders',
    },
    {
      path: '/orders',
      name: 'orders',
      component: () => import('@/views/OrdersView.vue'),
      meta: {
        requiresAuth: true,
        roles: ['SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT', 'ADMIN', 'RECEIVING', 'TECHNICIAN', 'FINANCE', 'SHIPPING'],
        title: 'Monitoring Order — DAS Kalibrasi',
      },
    },
    {
      path: '/despatch',
      name: 'despatch',
      component: () => import('@/views/DespatchView.vue'),
      meta: {
        requiresAuth: true,
        requiresDespatch: true,
        title: 'Despatch & Penugasan Teknisi — DAS Kalibrasi',
      },
    },
    {
      path: '/receiving',
      name: 'receiving',
      component: () => import('@/views/ReceivingView.vue'),
      meta: {
        requiresAuth: true,
        roles: ['SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'DESPATCHMENT', 'ADMIN', 'RECEIVING', 'TECHNICIAN'],
        title: 'Penerimaan Alat & FM-TK-01 — DAS Kalibrasi',
      },
    },
    {
      path: '/audit',
      name: 'audit',
      component: () => import('@/views/AuditView.vue'),
      meta: {
        requiresAuth: true,
        roles: ['SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR'],
        title: 'Audit Ledger ALCOA+ — DAS Kalibrasi',
      },
    },
    {
      path: '/users',
      name: 'users',
      component: () => import('@/views/UsersView.vue'),
      meta: {
        requiresAuth: true,
        roles: ['SUPER_ADMIN', 'QUALITY_MANAGER'],
        title: 'RBAC & Personel — DAS Kalibrasi',
      },
    },
    {
      path: '/forbidden',
      name: 'forbidden',
      component: () => import('@/views/ForbiddenView.vue'),
      meta: { requiresAuth: true, title: 'Akses Ditolak (403)' },
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/orders',
    },
  ],
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (!auth.initialized) {
    await auth.init();
  }

  if (to.meta.title) {
    document.title = to.meta.title;
  }

  if (to.meta.guestOnly && auth.isAuthenticated) {
    return { name: 'orders' };
  }

  if (to.meta.requiresAuth && !auth.isAuthenticated) {
    return {
      name: 'login',
      query: { redirect: to.fullPath },
    };
  }

  if (to.meta.requiresDespatch && !auth.canDespatch) {
    return { name: 'forbidden' };
  }

  if (to.meta.roles && to.meta.roles.length > 0 && !auth.hasRole(to.meta.roles)) {
    return { name: 'forbidden' };
  }

  return true;
});

export default router;
