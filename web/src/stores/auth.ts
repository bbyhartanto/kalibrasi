import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { canAccessDespatch, type UserProfile, type UserRole } from '@/types/kalibrasi';

export const useAuthStore = defineStore('auth', () => {
  const session = ref<Session | null>(null);
  const user = ref<User | null>(null);
  const profile = ref<UserProfile | null>(null);
  const initialized = ref(false);
  const loading = ref(false);
  const authError = ref<string | null>(null);

  let initPromise: Promise<void> | null = null;
  let listenerRegistered = false;

  const isAuthenticated = computed(() => Boolean(session.value && user.value && profile.value?.is_active));
  const role = computed<UserRole | null>(() => profile.value?.role ?? null);
  const canDespatch = computed(() => canAccessDespatch(profile.value));
  const displayName = computed(
    () => profile.value?.full_name || user.value?.email?.split('@')[0] || 'User'
  );

  async function fetchProfile(userId: string) {
    const { data, error } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      console.error('[auth] failed to load user_profiles:', error);
      profile.value = null;
      authError.value = 'Gagal memuat profil RBAC user: ' + error.message;
      return null;
    }

    if (!data) {
      profile.value = null;
      authError.value = 'Profil RBAC belum terdaftar. Hubungi Super Admin.';
      return null;
    }

    if (!data.is_active) {
      profile.value = data as UserProfile;
      authError.value = 'Akun Anda sedang dinonaktifkan. Hubungi Super Admin / Manager Mutu.';
      return null;
    }

    profile.value = data as UserProfile;
    authError.value = null;
    return profile.value;
  }

  async function init() {
    if (initialized.value) return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      loading.value = true;
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        session.value = data.session;
        user.value = data.session?.user ?? null;
        if (user.value) {
          await fetchProfile(user.value.id);
        }

        if (!listenerRegistered) {
          listenerRegistered = true;
          supabase.auth.onAuthStateChange((_event, nextSession) => {
            session.value = nextSession;
            user.value = nextSession?.user ?? null;
            if (nextSession?.user) {
              void fetchProfile(nextSession.user.id);
            } else {
              profile.value = null;
            }
          });
        }
      } catch (err) {
        console.error('[auth] init error:', err);
        session.value = null;
        user.value = null;
        profile.value = null;
      } finally {
        loading.value = false;
        initialized.value = true;
      }
    })();

    return initPromise;
  }

  async function signInWithPassword(email: string, password: string) {
    loading.value = true;
    authError.value = null;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        authError.value =
          error.message === 'Invalid login credentials'
            ? 'Email atau password tidak sesuai. Periksa kembali kredensial akun Anda.'
            : error.message;
        return false;
      }

      session.value = data.session;
      user.value = data.user;

      if (data.user) {
        const loaded = await fetchProfile(data.user.id);
        if (!loaded) {
          await supabase.auth.signOut();
          session.value = null;
          user.value = null;
          return false;
        }
      }
      return true;
    } finally {
      loading.value = false;
    }
  }

  async function signOut() {
    loading.value = true;
    try {
      await supabase.auth.signOut();
    } finally {
      session.value = null;
      user.value = null;
      profile.value = null;
      authError.value = null;
      loading.value = false;
    }
  }

  function hasRole(allowedRoles?: UserRole[]): boolean {
    if (!allowedRoles || allowedRoles.length === 0) return isAuthenticated.value;
    return Boolean(role.value && allowedRoles.includes(role.value));
  }

  return {
    session,
    user,
    profile,
    initialized,
    loading,
    authError,
    isAuthenticated,
    role,
    canDespatch,
    displayName,
    init,
    fetchProfile,
    signInWithPassword,
    signOut,
    hasRole,
  };
});
