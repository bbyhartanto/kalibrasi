<script setup lang="ts">
import { ref } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { requestPasswordReset } from '@/lib/authAdminApi';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

const mode = ref<'signin' | 'forgot'>('signin');

const email = ref('');
const password = ref('');
const showPassword = ref(false);
const emailInput = ref<HTMLInputElement | null>(null);
const passwordInput = ref<HTMLInputElement | null>(null);
const emailInvalid = ref(false);
const passwordInvalid = ref(false);
const liveAnnouncement = ref('');

// Forgot password state
const resetEmail = ref('');
const resetLoading = ref(false);
const resetError = ref<string | null>(null);
const resetSuccess = ref<string | null>(null);
const resetProvider = ref<string | null>(null);

function syncFieldValidity(el: HTMLInputElement | null, target: 'email' | 'password', announce = false) {
  if (!el) return;
  const invalid = !el.validity.valid;
  if (target === 'email') {
    emailInvalid.value = invalid;
    if (invalid && announce) {
      liveAnnouncement.value = 'Email tidak valid. Gunakan format nama@perusahaan.com.';
    }
  } else {
    passwordInvalid.value = invalid;
    if (invalid && announce) {
      liveAnnouncement.value = 'Password wajib diisi minimal 6 karakter.';
    }
  }
}

async function handleSubmit() {
  syncFieldValidity(emailInput.value, 'email', false);
  syncFieldValidity(passwordInput.value, 'password', false);

  if (emailInvalid.value) {
    emailInput.value?.focus();
    return;
  }
  if (passwordInvalid.value) {
    passwordInput.value?.focus();
    return;
  }

  const ok = await auth.signInWithPassword(email.value, password.value);
  if (ok) {
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/orders';
    await router.replace(redirect.startsWith('/') ? redirect : '/orders');
  } else if (auth.authError) {
    liveAnnouncement.value = auth.authError;
  }
}

function openForgotMode() {
  resetEmail.value = email.value.trim();
  resetError.value = null;
  resetSuccess.value = null;
  resetProvider.value = null;
  mode.value = 'forgot';
}

function backToSignIn() {
  mode.value = 'signin';
  resetError.value = null;
}

async function handleForgotSubmit() {
  resetError.value = null;
  resetSuccess.value = null;
  resetProvider.value = null;

  const target = resetEmail.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
    resetError.value = 'Masukkan alamat email akun yang valid.';
    return;
  }

  resetLoading.value = true;
  try {
    const res = await requestPasswordReset(target);
    resetSuccess.value =
      res.message ||
      'Jika email terdaftar dan aktif, tautan reset password telah dikirim. Periksa inbox atau folder spam Anda.';
    resetProvider.value = res.provider || null;
    liveAnnouncement.value = resetSuccess.value;
  } catch (err) {
    resetError.value = err instanceof Error ? err.message : String(err);
    liveAnnouncement.value = resetError.value;
  } finally {
    resetLoading.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 via-slate-50 to-sky-50 px-4 py-10">
    <div aria-live="polite" class="visually-hidden">{{ liveAnnouncement }}</div>

    <div class="w-full max-w-md bg-white rounded-2xl shadow-lg border border-slate-200 p-6 sm:p-8">
      <div class="flex items-center gap-3 mb-6">
        <img
          src="/das-logo.jpg"
          alt="Logo PT. Digital Akurasi Sistem"
          class="h-12 w-12 rounded-xl object-contain border border-slate-200 bg-white p-1"
        />
        <div>
          <h1 class="text-lg font-bold text-slate-900 leading-tight">DAS Kalibrasi</h1>
          <p class="text-xs text-slate-500">ISO/IEC 17025 (KAN) · Akses Terproteksi RBAC</p>
        </div>
      </div>

      <!-- SIGN IN MODE -->
      <template v-if="mode === 'signin'">
        <div
          v-if="auth.authError"
          role="alert"
          class="mb-5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
        >
          <span class="font-semibold">Gagal masuk:</span> {{ auth.authError }}
        </div>

        <form class="space-y-4" novalidate @submit.prevent="handleSubmit">
          <div>
            <label for="email" class="block text-sm font-semibold text-slate-800 mb-1">
              Email Akun Lab
            </label>
            <span id="email-hint" class="block text-xs text-slate-500 mb-1.5">
              Gunakan email resmi yang terdaftar di Supabase Auth (contoh: admin@das.co.id)
            </span>
            <input
              id="email"
              ref="emailInput"
              v-model="email"
              name="email"
              type="email"
              autocomplete="username"
              spellcheck="false"
              enterkeyhint="next"
              required
              :aria-invalid="emailInvalid ? 'true' : 'false'"
              :aria-describedby="emailInvalid ? 'email-hint email-error' : 'email-hint'"
              class="field-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
              :class="{ 'user-invalid-fallback': emailInvalid }"
              placeholder="nama@das.co.id"
              @blur="syncFieldValidity(emailInput, 'email', true)"
              @input="emailInvalid && syncFieldValidity(emailInput, 'email', false)"
            />
            <div id="email-error" class="field-error items-center gap-1.5 mt-1.5 text-xs text-red-700 font-medium">
              <span role="img" aria-label="Error">!</span>
              <span>Masukkan alamat email yang valid (format nama@perusahaan.com).</span>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <label for="current-password" class="block text-sm font-semibold text-slate-800">
                Password
              </label>
              <div class="flex items-center gap-3">
                <button
                  type="button"
                  class="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                  :aria-pressed="showPassword"
                  @click="showPassword = !showPassword"
                >
                  {{ showPassword ? 'Sembunyikan' : 'Tampilkan' }}
                </button>
                <button
                  type="button"
                  class="text-xs font-semibold text-sky-700 hover:text-sky-900 cursor-pointer"
                  @click="openForgotMode"
                >
                  Lupa password?
                </button>
              </div>
            </div>
            <input
              id="current-password"
              ref="passwordInput"
              v-model="password"
              name="password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              enterkeyhint="done"
              minlength="6"
              required
              :aria-invalid="passwordInvalid ? 'true' : 'false'"
              :aria-describedby="passwordInvalid ? 'password-error' : undefined"
              class="field-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
              :class="{ 'user-invalid-fallback': passwordInvalid }"
              placeholder="Masukkan password Anda"
              @blur="syncFieldValidity(passwordInput, 'password', true)"
              @input="passwordInvalid && syncFieldValidity(passwordInput, 'password', false)"
            />
            <div id="password-error" class="field-error items-center gap-1.5 mt-1.5 text-xs text-red-700 font-medium">
              <span role="img" aria-label="Error">!</span>
              <span>Password wajib diisi (minimal 6 karakter).</span>
            </div>
          </div>

          <button
            type="submit"
            :disabled="auth.loading"
            class="w-full rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-semibold py-2.5 px-4 text-sm transition-colors cursor-pointer"
          >
            {{ auth.loading ? 'Memverifikasi sesi RBAC...' : 'Sign In ke Dashboard' }}
          </button>
        </form>
      </template>

      <!-- FORGOT PASSWORD MODE -->
      <template v-else>
        <div class="mb-4">
          <h2 class="text-base font-bold text-slate-900">Lupa Password</h2>
          <p class="text-xs text-slate-500 mt-1">
            Masukkan email akun Anda. Kami akan mengirimkan tautan sekali pakai untuk mengatur ulang password.
          </p>
        </div>

        <div
          v-if="resetError"
          role="alert"
          class="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-800"
        >
          {{ resetError }}
        </div>

        <div
          v-if="resetSuccess"
          role="status"
          class="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs text-emerald-800 space-y-1"
        >
          <p class="font-semibold">Permintaan Reset Terkirim</p>
          <p>{{ resetSuccess }}</p>
          <p v-if="resetProvider === 'supabase_builtin_fallback'" class="text-[11px] text-emerald-700">
            Catatan: Email dikirim via fallback mailer Supabase (scaffolding Resend <code>noreply@tempa.dev</code> siap diaktifkan kapan saja).
          </p>
        </div>

        <form class="space-y-4" @submit.prevent="handleForgotSubmit">
          <div>
            <label for="reset-email" class="block text-sm font-semibold text-slate-800 mb-1">
              Email Terdaftar
            </label>
            <input
              id="reset-email"
              v-model="resetEmail"
              name="reset-email"
              type="email"
              autocomplete="email"
              required
              placeholder="nama@das.co.id"
              class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
            />
          </div>

          <button
            type="submit"
            :disabled="resetLoading"
            class="w-full rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-semibold py-2.5 px-4 text-sm transition-colors cursor-pointer"
          >
            {{ resetLoading ? 'Mengirim tautan reset...' : 'Kirim Tautan Reset Password' }}
          </button>

          <button
            type="button"
            class="w-full rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold py-2 px-4 text-xs transition-colors cursor-pointer"
            @click="backToSignIn"
          >
            ← Kembali ke Halaman Login
          </button>
        </form>
      </template>

      <div class="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 space-y-1.5">
        <p class="font-semibold text-slate-700">Keamanan Akses Terpadu (Web + Chrome Extension)</p>
        <p>
          Akun &amp; password ini menggunakan Supabase Auth + PostgreSQL RLS. Hak akses menu dan visibilitas harga
          otomatis mengikuti role personel ISO/IEC 17025 (§6.2).
        </p>
      </div>
    </div>
  </div>
</template>
