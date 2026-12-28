<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const tokenHash = computed(() =>
  typeof route.query.token_hash === 'string' ? route.query.token_hash.trim() : ''
);
const otpType = computed<'recovery' | 'invite'>(() =>
  route.query.type === 'invite' ? 'invite' : 'recovery'
);

const newPassword = ref('');
const confirmPassword = ref('');
const showNewPassword = ref(false);
const showConfirmPassword = ref(false);
const submitting = ref(false);
const hasRecoverySession = ref(false);
const checkingSession = ref(true);
const errorMsg = ref<string | null>(null);
const successMsg = ref<string | null>(null);

const isInviteFlow = computed(() => otpType.value === 'invite');
const canSubmitForm = computed(() => Boolean(tokenHash.value) || hasRecoverySession.value);

let unsubscribeAuth: (() => void) | null = null;

onMounted(async () => {
  try {
    // Support standard Supabase redirect callbacks (PKCE ?code=... or #access_token=...&type=recovery)
    const { data } = await supabase.auth.getSession();
    if (data.session) {
      hasRecoverySession.value = true;
    }

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' || (session && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION'))) {
        hasRecoverySession.value = true;
      }
    });
    unsubscribeAuth = () => listener.subscription.unsubscribe();
  } finally {
    checkingSession.value = false;
  }
});

onUnmounted(() => {
  unsubscribeAuth?.();
});

async function handleSubmit() {
  errorMsg.value = null;
  successMsg.value = null;

  if (newPassword.value.length < 8) {
    errorMsg.value = 'Password baru wajib minimal 8 karakter.';
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    errorMsg.value = 'Konfirmasi password tidak cocok.';
    return;
  }

  submitting.value = true;
  try {
    // Anti-email-scanner pattern: verify one-time token_hash only on explicit user form submit
    if (tokenHash.value) {
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        token_hash: tokenHash.value,
        type: otpType.value,
      });
      if (verifyErr) {
        throw new Error(
          'Tautan tidak valid atau sudah kedaluwarsa. Minta tautan reset password baru di halaman Login atau dari Super Admin.'
        );
      }
    }

    const { data: updated, error: updateErr } = await supabase.auth.updateUser({
      password: newPassword.value,
    });
    if (updateErr) {
      throw new Error(updateErr.message || 'Gagal menyimpan password baru.');
    }

    if (updated.user) {
      await auth.fetchProfile(updated.user.id);
    }

    successMsg.value = isInviteFlow.value
      ? 'Akun berhasil diaktifkan dan password telah disimpan! Mengalihkan ke Dashboard...'
      : 'Password baru berhasil disimpan! Mengalihkan ke Dashboard...';

    newPassword.value = '';
    confirmPassword.value = '';

    setTimeout(() => {
      void router.replace(auth.isAuthenticated ? '/orders' : '/login');
    }, 1500);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 via-slate-50 to-sky-50 px-4 py-10">
    <div class="w-full max-w-md bg-white rounded-2xl shadow-lg border border-slate-200 p-6 sm:p-8">
      <div class="flex items-center gap-3 mb-6">
        <img
          src="/das-logo.jpg"
          alt="Logo PT. Digital Akurasi Sistem"
          class="h-12 w-12 rounded-xl object-contain border border-slate-200 bg-white p-1"
        />
        <div>
          <h1 class="text-lg font-bold text-slate-900 leading-tight">
            {{ isInviteFlow ? 'Aktivasi Akun Personel' : 'Atur Ulang Password' }}
          </h1>
          <p class="text-xs text-slate-500">DAS Kalibrasi · ISO/IEC 17025 (KAN)</p>
        </div>
      </div>

      <div
        v-if="errorMsg"
        role="alert"
        class="mb-5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
      >
        {{ errorMsg }}
      </div>

      <div
        v-if="successMsg"
        role="status"
        class="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800"
      >
        {{ successMsg }}
      </div>

      <div v-if="checkingSession" class="py-8 text-center text-sm text-slate-500">
        Memeriksa tautan pemulihan akun...
      </div>

      <div
        v-else-if="!canSubmitForm && !successMsg"
        class="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
      >
        <p class="font-semibold">Tautan reset password tidak ditemukan atau sudah kedaluwarsa.</p>
        <p class="text-xs text-amber-800 leading-relaxed">
          Buka halaman ini langsung melalui tautan reset password dari email atau tautan yang diberikan Super Admin.
        </p>
        <router-link
          to="/login"
          class="inline-block rounded-xl bg-slate-900 text-white text-xs font-semibold px-4 py-2 hover:bg-slate-800"
        >
          Kembali ke Halaman Login
        </router-link>
      </div>

      <form v-else-if="!successMsg" class="space-y-4" @submit.prevent="handleSubmit">
        <p class="text-xs text-slate-600 leading-relaxed">
          {{
            isInviteFlow
              ? 'Tetapkan password pribadi Anda untuk mengaktifkan akun Web Dashboard & Chrome Extension.'
              : 'Masukkan password baru minimal 8 karakter untuk akun DAS Kalibrasi Anda.'
          }}
        </p>

        <div>
          <div class="flex items-center justify-between mb-1">
            <label for="new-password" class="block text-sm font-semibold text-slate-800">
              Password Baru
            </label>
            <button
              type="button"
              class="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              @click="showNewPassword = !showNewPassword"
            >
              {{ showNewPassword ? 'Sembunyikan' : 'Tampilkan' }}
            </button>
          </div>
          <input
            id="new-password"
            v-model="newPassword"
            name="new-password"
            :type="showNewPassword ? 'text' : 'password'"
            autocomplete="new-password"
            minlength="8"
            required
            placeholder="Minimal 8 karakter"
            class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
          />
        </div>

        <div>
          <div class="flex items-center justify-between mb-1">
            <label for="confirm-password" class="block text-sm font-semibold text-slate-800">
              Konfirmasi Password Baru
            </label>
            <button
              type="button"
              class="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              @click="showConfirmPassword = !showConfirmPassword"
            >
              {{ showConfirmPassword ? 'Sembunyikan' : 'Tampilkan' }}
            </button>
          </div>
          <input
            id="confirm-password"
            v-model="confirmPassword"
            name="confirm-password"
            :type="showConfirmPassword ? 'text' : 'password'"
            autocomplete="new-password"
            minlength="8"
            required
            placeholder="Ulangi password baru"
            class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
          />
        </div>

        <button
          type="submit"
          :disabled="submitting"
          class="w-full rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-semibold py-2.5 px-4 text-sm transition-colors cursor-pointer"
        >
          {{
            submitting
              ? 'Menyimpan password...'
              : isInviteFlow
                ? 'Aktifkan Akun & Simpan Password'
                : 'Simpan Password Baru'
          }}
        </button>

        <div class="text-center pt-1">
          <router-link to="/login" class="text-xs font-semibold text-slate-600 hover:text-slate-900">
            ← Kembali ke Login
          </router-link>
        </div>
      </form>
    </div>
  </div>
</template>
