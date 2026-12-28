<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { supabase } from '@/lib/supabase';
import { callAdminUserMgmt } from '@/lib/authAdminApi';
import { useAuthStore } from '@/stores/auth';
import { ALL_ROLES, ROLE_META, type UserProfile, type UserRole } from '@/types/kalibrasi';

const auth = useAuthStore();
const users = ref<UserProfile[]>([]);
const loading = ref(false);
const savingId = ref<string | null>(null);
const message = ref<string | null>(null);
const error = ref<string | null>(null);

// Resend scaffolding status from Edge Function
const resendConfigured = ref<boolean | null>(null);
const resendFrom = ref<string>('DAS Kalibrasi <noreply@tempa.dev>');
const showResendGuide = ref(false);

// Copyable manual action link banner (when Resend is in scaffold mode)
const generatedLinkInfo = ref<{ label: string; email: string; url: string } | null>(null);
const linkCopied = ref(false);

// Create Account modal
const createDialog = ref<HTMLDialogElement | null>(null);
const createFullName = ref('');
const createEmail = ref('');
const createRole = ref<UserRole>('TECHNICIAN');
const createCanDespatch = ref(false);
const createMode = ref<'password' | 'invite'>('password');
const createPassword = ref('');
const createShowPassword = ref(false);
const createSubmitting = ref(false);
const createError = ref<string | null>(null);

// Reset / Set Password modal
const resetDialog = ref<HTMLDialogElement | null>(null);
const resetTarget = ref<UserProfile | null>(null);
const resetMode = ref<'link' | 'direct'>('link');
const resetDirectPassword = ref('');
const resetShowDirectPass = ref(false);
const resetSubmitting = ref(false);
const resetModalError = ref<string | null>(null);

// Delete Account modal (SUPER_ADMIN only)
const deleteDialog = ref<HTMLDialogElement | null>(null);
const deleteTarget = ref<UserProfile | null>(null);
const deleteConfirmEmail = ref('');
const deleteSubmitting = ref(false);
const deleteModalError = ref<string | null>(null);

const isSuperAdmin = computed(() => auth.role === 'SUPER_ADMIN');

async function fetchUsers() {
  loading.value = true;
  error.value = null;
  try {
    const { data, error: err } = await supabase
      .from('user_profiles')
      .select('*')
      .order('created_at', { ascending: true });
    if (err) throw err;
    users.value = (data || []) as UserProfile[];
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

async function fetchMailerStatus() {
  try {
    const res = await callAdminUserMgmt({ action: 'status' });
    resendConfigured.value = Boolean(res.resendConfigured);
    if (res.resendFrom) resendFrom.value = res.resendFrom;
  } catch {
    // Non-blocking status check
  }
}

onMounted(() => {
  void fetchUsers();
  void fetchMailerStatus();
});

async function updateRole(u: UserProfile, nextRole: UserRole, nextActive: boolean, nextCanDespatch: boolean) {
  savingId.value = u.id;
  message.value = null;
  error.value = null;
  try {
    const { error: rpcErr } = await supabase.rpc('rpc_update_user_role', {
      p_target_user_id: u.id,
      p_new_role: nextRole,
      p_is_active: nextActive,
      p_can_despatch: nextCanDespatch,
    });
    if (rpcErr) throw rpcErr;
    message.value = `RBAC untuk ${u.email} diperbarui: ${ROLE_META[nextRole].label} · Despatchment ${nextCanDespatch ? 'Aktif' : 'Nonaktif'}.`;
    await fetchUsers();
    if (u.id === auth.user?.id) {
      await auth.fetchProfile(u.id);
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    savingId.value = null;
  }
}

async function toggleActiveStatus(u: UserProfile) {
  savingId.value = u.id;
  message.value = null;
  error.value = null;
  try {
    const res = await callAdminUserMgmt({
      action: 'toggle_active',
      userId: u.id,
      isActive: !u.is_active,
    });
    message.value = res.message || `Status akun ${u.email} diperbarui.`;
    await fetchUsers();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    savingId.value = null;
  }
}

function openCreateModal() {
  createFullName.value = '';
  createEmail.value = '';
  createRole.value = 'TECHNICIAN';
  createCanDespatch.value = false;
  createMode.value = 'password';
  createPassword.value = '';
  createShowPassword.value = false;
  createError.value = null;
  createDialog.value?.showModal();
}

function closeCreateModal() {
  createDialog.value?.close();
}

function generateTempPassword(target: 'create' | 'reset') {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  const generated = Array.from(arr, (n) => chars[n % chars.length]).join('');
  if (target === 'create') {
    createPassword.value = generated;
    createShowPassword.value = true;
  } else {
    resetDirectPassword.value = generated;
    resetShowDirectPass.value = true;
  }
}

async function handleCreateUser() {
  createError.value = null;
  if (createFullName.value.trim().length < 2) {
    createError.value = 'Nama lengkap minimal 2 karakter.';
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(createEmail.value.trim())) {
    createError.value = 'Format email tidak valid.';
    return;
  }
  if (createMode.value === 'password' && createPassword.value.length < 8) {
    createError.value = 'Password awal wajib minimal 8 karakter.';
    return;
  }

  createSubmitting.value = true;
  try {
    const res = await callAdminUserMgmt({
      action: 'create_user',
      fullName: createFullName.value.trim(),
      email: createEmail.value.trim(),
      role: createRole.value,
      canDespatch: createCanDespatch.value,
      mode: createMode.value,
      password: createMode.value === 'password' ? createPassword.value : undefined,
    });

    message.value = res.message || `Akun ${createEmail.value} berhasil dibuat.`;
    if (res.manualActionLink) {
      generatedLinkInfo.value = {
        label: 'Tautan Aktivasi Akun Baru',
        email: createEmail.value.trim(),
        url: res.manualActionLink,
      };
      linkCopied.value = false;
    }
    closeCreateModal();
    await fetchUsers();
  } catch (err) {
    createError.value = err instanceof Error ? err.message : String(err);
  } finally {
    createSubmitting.value = false;
  }
}

function openResetModal(u: UserProfile) {
  resetTarget.value = u;
  resetMode.value = 'link';
  resetDirectPassword.value = '';
  resetShowDirectPass.value = false;
  resetModalError.value = null;
  resetDialog.value?.showModal();
}

function closeResetModal() {
  resetDialog.value?.close();
}

async function handleResetSubmit() {
  if (!resetTarget.value) return;
  resetModalError.value = null;

  if (resetMode.value === 'direct' && resetDirectPassword.value.length < 8) {
    resetModalError.value = 'Password baru wajib minimal 8 karakter.';
    return;
  }

  resetSubmitting.value = true;
  try {
    if (resetMode.value === 'link') {
      const res = await callAdminUserMgmt({
        action: 'send_reset_link',
        userId: resetTarget.value.id,
      });
      message.value = res.message || `Tautan reset untuk ${resetTarget.value.email} berhasil dibuat.`;
      if (res.manualActionLink) {
        generatedLinkInfo.value = {
          label: 'Tautan Reset Password',
          email: resetTarget.value.email,
          url: res.manualActionLink,
        };
        linkCopied.value = false;
      }
    } else {
      const res = await callAdminUserMgmt({
        action: 'set_password',
        userId: resetTarget.value.id,
        password: resetDirectPassword.value,
      });
      message.value = res.message || `Password untuk ${resetTarget.value.email} berhasil diperbarui.`;
    }
    closeResetModal();
  } catch (err) {
    resetModalError.value = err instanceof Error ? err.message : String(err);
  } finally {
    resetSubmitting.value = false;
  }
}

function openDeleteModal(u: UserProfile) {
  deleteTarget.value = u;
  deleteConfirmEmail.value = '';
  deleteModalError.value = null;
  deleteDialog.value?.showModal();
}

function closeDeleteModal() {
  deleteDialog.value?.close();
}

async function handleDeleteUser() {
  if (!deleteTarget.value) return;
  deleteModalError.value = null;

  if (deleteConfirmEmail.value.trim().toLowerCase() !== deleteTarget.value.email.toLowerCase()) {
    deleteModalError.value = 'Ketik ulang alamat email persis sesuai akun yang akan dihapus.';
    return;
  }

  deleteSubmitting.value = true;
  try {
    const res = await callAdminUserMgmt({
      action: 'delete_user',
      userId: deleteTarget.value.id,
      confirmEmail: deleteConfirmEmail.value.trim(),
    });
    message.value = res.message || `Akun ${deleteTarget.value.email} berhasil dihapus permanen.`;
    closeDeleteModal();
    await fetchUsers();
  } catch (err) {
    deleteModalError.value = err instanceof Error ? err.message : String(err);
  } finally {
    deleteSubmitting.value = false;
  }
}

async function copyGeneratedLink() {
  if (!generatedLinkInfo.value) return;
  try {
    await navigator.clipboard.writeText(generatedLinkInfo.value.url);
    linkCopied.value = true;
  } catch {
    error.value = 'Gagal menyalin otomatis. Salin tautan secara manual dari kotak teks.';
  }
}
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-bold text-slate-900">RBAC &amp; Manajemen Personel (§6.2)</h1>
        <p class="text-xs text-slate-500">
          Kelola akun staf, role RBAC, reset password, dan status aktif langsung dari sini — sinkron ke
          <b>Dashboard Web</b>, <b>PostgreSQL RLS</b>, dan <b>Chrome Extension</b>.
        </p>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
          @click="openCreateModal"
        >
          + Tambah Akun Baru
        </button>
        <button
          type="button"
          class="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold hover:bg-slate-50 cursor-pointer"
          @click="fetchUsers"
        >
          Muat Ulang
        </button>
      </div>
    </div>

    <!-- Resend Scaffolding Status Strip -->
    <div
      class="rounded-xl border p-3.5 text-xs space-y-2"
      :class="
        resendConfigured
          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
          : 'border-slate-200 bg-white text-slate-700'
      "
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span
            class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold border"
            :class="
              resendConfigured
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            "
          >
            {{ resendConfigured ? '● Resend Aktif' : '○ Resend Scaffolding Siap' }}
          </span>
          <span>
            Pengirim target: <code class="font-mono font-semibold">{{ resendFrom }}</code>
          </span>
        </div>
        <button
          v-if="!resendConfigured"
          type="button"
          class="text-sky-700 hover:text-sky-900 font-semibold underline cursor-pointer"
          @click="showResendGuide = !showResendGuide"
        >
          {{ showResendGuide ? 'Sembunyikan panduan aktivasi' : 'Cara aktifkan Resend nanti' }}
        </button>
      </div>

      <p v-if="!resendConfigured" class="text-[11px] text-slate-600">
        Semua fitur <b>Tambah Akun</b>, <b>Reset Password</b>, <b>Nonaktifkan</b>, dan <b>Hapus Akun</b> sudah aktif penuh sekarang.
        Saat Anda memilih mode <i>Link Undangan / Link Reset</i>, sistem membuat tautan sekali-pakai siap salin (dan otomatis mengirim email HTML dari
        <code>noreply@tempa.dev</code> begitu <code>RESEND_API_KEY</code> dipasang).
      </p>

      <div
        v-if="showResendGuide && !resendConfigured"
        class="rounded-lg bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-700 space-y-1.5"
      >
        <p class="font-semibold text-slate-900">Langkah Aktivasi Resend Domain <code>tempa.dev</code> (Nol Ubah Kode):</p>
        <ol class="list-decimal pl-4 space-y-1">
          <li>Buka <b>Resend Dashboard → Domains → Add Domain</b>, masukkan <code>tempa.dev</code>.</li>
          <li>Pasang record DNS (<b>SPF</b>, <b>DKIM</b>, <b>DMARC</b>) di <b>Cloudflare DNS</b> dengan status <b>DNS Only</b> hingga terverifikasi.</li>
          <li>Buat API Key di Resend (<code>re_...</code>), lalu simpan sebagai Secret <code>RESEND_API_KEY</code> di <b>Supabase Dashboard → Edge Functions → Secrets</b> (opsional: <code>RESEND_FROM_EMAIL</code>).</li>
          <li>Selesai — seluruh email Lupa Password, Undangan Staf, &amp; Admin Reset langsung terkirim otomatis dari <code>noreply@tempa.dev</code>.</li>
        </ol>
      </div>
    </div>

    <!-- Generated Copyable Action Link Box (Scaffold Mode) -->
    <div
      v-if="generatedLinkInfo"
      class="rounded-xl border border-sky-300 bg-sky-50 p-4 text-xs text-sky-950 space-y-2.5"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="font-bold">{{ generatedLinkInfo.label }}</span> untuk
          <code class="font-mono font-semibold">{{ generatedLinkInfo.email }}</code>
        </div>
        <button
          type="button"
          class="text-sky-700 hover:text-sky-900 font-semibold cursor-pointer"
          @click="generatedLinkInfo = null"
        >
          Tutup ✕
        </button>
      </div>
      <div class="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          readonly
          :value="generatedLinkInfo.url"
          class="flex-1 rounded-lg border border-sky-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-800"
          @focus="($event.target as HTMLInputElement).select()"
        />
        <button
          type="button"
          class="px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold whitespace-nowrap cursor-pointer"
          @click="copyGeneratedLink"
        >
          {{ linkCopied ? '✓ Tautan Tersalin' : 'Salin Tautan' }}
        </button>
      </div>
      <p class="text-[11px] text-sky-800">
        Kirim tautan sekali-pakai ini via WhatsApp / email ke staf. Saat dibuka, staf langsung diarahkan ke halaman penetapan password baru.
      </p>
    </div>

    <div v-if="message" role="status" class="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
      {{ message }}
    </div>
    <div v-if="error" role="alert" class="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
      {{ error }}
    </div>

    <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
      <div v-if="loading" class="p-8 text-center text-sm text-slate-500">Memuat daftar pengguna...</div>
      <table v-else class="w-full text-xs text-left border-collapse">
        <thead class="bg-slate-100 text-slate-700 border-b border-slate-200">
          <tr>
            <th class="px-4 py-2.5">Nama &amp; Email</th>
            <th class="px-4 py-2.5">Role Saat Ini</th>
            <th class="px-4 py-2.5">Ubah Role</th>
            <th class="px-4 py-2.5">Despatchment</th>
            <th class="px-4 py-2.5">Status Akun</th>
            <th class="px-4 py-2.5">Aksi Akun</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="u in users" :key="u.id" class="hover:bg-slate-50">
            <td class="px-4 py-3">
              <div class="font-semibold text-slate-900 flex items-center gap-1.5">
                <span>{{ u.full_name }}</span>
                <span
                  v-if="u.id === auth.user?.id"
                  class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold"
                >
                  Anda
                </span>
              </div>
              <div class="text-slate-500 font-mono text-[11px]">{{ u.email }}</div>
            </td>
            <td class="px-4 py-3">
              <span
                class="px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap"
                :class="ROLE_META[u.role]?.badgeClass"
              >
                {{ ROLE_META[u.role]?.label || u.role }}
              </span>
            </td>
            <td class="px-4 py-3">
              <select
                :value="u.role"
                :disabled="savingId === u.id || u.id === auth.user?.id || (u.role === 'SUPER_ADMIN' && !isSuperAdmin)"
                aria-label="Pilih role pengguna"
                class="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white disabled:opacity-50"
                @change="updateRole(u, ($event.target as HTMLSelectElement).value as UserRole, u.is_active, u.can_despatch)"
              >
                <option
                  v-for="r in ALL_ROLES"
                  :key="r"
                  :value="r"
                  :disabled="r === 'SUPER_ADMIN' && !isSuperAdmin"
                >
                  {{ ROLE_META[r].label }} ({{ r }})
                </option>
              </select>
            </td>
            <td class="px-4 py-3">
              <button
                type="button"
                :disabled="savingId === u.id || u.role === 'SUPER_ADMIN' || u.role === 'DESPATCHMENT'"
                class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-60 whitespace-nowrap"
                :class="
                  u.can_despatch || u.role === 'SUPER_ADMIN' || u.role === 'DESPATCHMENT'
                    ? 'bg-cyan-50 text-cyan-800 border-cyan-200'
                    : 'bg-slate-100 text-slate-600 border-slate-300'
                "
                @click="updateRole(u, u.role, u.is_active, !u.can_despatch)"
              >
                {{ u.can_despatch || u.role === 'SUPER_ADMIN' || u.role === 'DESPATCHMENT' ? '✓ Enabled' : 'Disabled' }}
              </button>
            </td>
            <td class="px-4 py-3">
              <button
                type="button"
                :disabled="savingId === u.id || u.id === auth.user?.id || (u.role === 'SUPER_ADMIN' && !isSuperAdmin)"
                class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-50 whitespace-nowrap"
                :class="
                  u.is_active
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
                "
                @click="toggleActiveStatus(u)"
              >
                {{ u.is_active ? 'Aktif' : 'Nonaktif' }}
              </button>
            </td>
            <td class="px-4 py-3">
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  :disabled="u.role === 'SUPER_ADMIN' && !isSuperAdmin"
                  class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  @click="openResetModal(u)"
                >
                  Reset Password
                </button>
                <button
                  v-if="isSuperAdmin"
                  type="button"
                  :disabled="u.id === auth.user?.id"
                  class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  @click="openDeleteModal(u)"
                >
                  Hapus
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- MODAL 1: CREATE NEW ACCOUNT -->
    <dialog
      ref="createDialog"
      aria-labelledby="create-user-title"
      class="m-auto w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-900/50"
      @click.self="closeCreateModal"
    >
      <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 id="create-user-title" class="text-base font-bold text-slate-900">Tambah Akun Staf Baru</h2>
          <p class="text-xs text-slate-500">Akun langsung terdaftar di Supabase Auth &amp; tabel RBAC.</p>
        </div>
        <button
          type="button"
          class="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          aria-label="Tutup modal"
          @click="closeCreateModal"
        >
          ✕
        </button>
      </div>

      <form class="p-5 space-y-4" @submit.prevent="handleCreateUser">
        <div
          v-if="createError"
          role="alert"
          class="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
        >
          {{ createError }}
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="new-user-name" class="block text-xs font-semibold text-slate-700 mb-1">
              Nama Lengkap
            </label>
            <input
              id="new-user-name"
              v-model="createFullName"
              type="text"
              required
              placeholder="Contoh: Budi Santoso, S.T."
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
            />
          </div>
          <div>
            <label for="new-user-email" class="block text-xs font-semibold text-slate-700 mb-1">
              Email Akun
            </label>
            <input
              id="new-user-email"
              v-model="createEmail"
              type="email"
              required
              placeholder="nama@das.co.id"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
            />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <label for="new-user-role" class="block text-xs font-semibold text-slate-700 mb-1">
              Role RBAC
            </label>
            <select
              id="new-user-role"
              v-model="createRole"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white text-slate-900"
            >
              <option
                v-for="r in ALL_ROLES"
                :key="r"
                :value="r"
                :disabled="r === 'SUPER_ADMIN' && !isSuperAdmin"
              >
                {{ ROLE_META[r].label }} ({{ r }})
              </option>
            </select>
          </div>
          <label class="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 cursor-pointer">
            <input
              v-model="createCanDespatch"
              type="checkbox"
              :disabled="createRole === 'SUPER_ADMIN' || createRole === 'DESPATCHMENT' || createRole === 'QUALITY_MANAGER'"
              class="rounded border-slate-300"
            />
            <span>Berikan akses menu <b>Despatch</b></span>
          </label>
        </div>

        <div>
          <span class="block text-xs font-semibold text-slate-700 mb-1.5">Metode Aktivasi Akun</span>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              class="rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer"
              :class="
                createMode === 'password'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              "
              @click="createMode = 'password'"
            >
              <div class="font-bold">Set Password Langsung</div>
              <div class="text-[11px] opacity-80">Akun langsung aktif &amp; siap login</div>
            </button>
            <button
              type="button"
              class="rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer"
              :class="
                createMode === 'invite'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              "
              @click="createMode = 'invite'"
            >
              <div class="font-bold">Tautan Undangan</div>
              <div class="text-[11px] opacity-80">
                {{ resendConfigured ? 'Kirim via Resend' : 'Buat link siap salin' }}
              </div>
            </button>
          </div>
        </div>

        <div v-if="createMode === 'password'">
          <div class="flex items-center justify-between mb-1">
            <label for="new-user-password" class="text-xs font-semibold text-slate-700">
              Password Awal (min. 8 karakter)
            </label>
            <div class="flex items-center gap-3">
              <button
                type="button"
                class="text-xs font-semibold text-sky-700 hover:text-sky-900 cursor-pointer"
                @click="generateTempPassword('create')"
              >
                Generate acak
              </button>
              <button
                type="button"
                class="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                @click="createShowPassword = !createShowPassword"
              >
                {{ createShowPassword ? 'Sembunyikan' : 'Tampilkan' }}
              </button>
            </div>
          </div>
          <input
            id="new-user-password"
            v-model="createPassword"
            :type="createShowPassword ? 'text' : 'password'"
            autocomplete="new-password"
            minlength="8"
            required
            placeholder="Minimal 8 karakter"
            class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
          />
        </div>

        <div
          v-else
          class="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-900"
        >
          {{
            resendConfigured
              ? `Email undangan aktivasi akan dikirim otomatis dari ${resendFrom} agar staf dapat menentukan password sendiri.`
              : 'Karena Resend masih dalam mode scaffolding, sistem akan membuat tautan aktivasi sekali-pakai yang bisa langsung Anda salin dan kirim ke staf.'
          }}
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            class="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            @click="closeCreateModal"
          >
            Batal
          </button>
          <button
            type="submit"
            :disabled="createSubmitting"
            class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold cursor-pointer"
          >
            {{ createSubmitting ? 'Memproses...' : createMode === 'password' ? 'Buat Akun' : 'Buat & Hasilkan Undangan' }}
          </button>
        </div>
      </form>
    </dialog>

    <!-- MODAL 2: ADMIN RESET / SET PASSWORD -->
    <dialog
      ref="resetDialog"
      aria-labelledby="reset-user-title"
      class="m-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-900/50"
      @click.self="closeResetModal"
    >
      <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 id="reset-user-title" class="text-base font-bold text-slate-900">Reset Password Akun</h2>
          <p class="text-xs text-slate-500 font-mono">{{ resetTarget?.email }}</p>
        </div>
        <button
          type="button"
          class="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          aria-label="Tutup modal"
          @click="closeResetModal"
        >
          ✕
        </button>
      </div>

      <form class="p-5 space-y-4" @submit.prevent="handleResetSubmit">
        <div
          v-if="resetModalError"
          role="alert"
          class="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
        >
          {{ resetModalError }}
        </div>

        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            class="rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer"
            :class="
              resetMode === 'link'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            "
            @click="resetMode = 'link'"
          >
            <div class="font-bold">Tautan Reset</div>
            <div class="text-[11px] opacity-80">
              {{ resendConfigured ? 'Kirim via Resend' : 'Buat link siap salin' }}
            </div>
          </button>
          <button
            type="button"
            class="rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer"
            :class="
              resetMode === 'direct'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            "
            @click="resetMode = 'direct'"
          >
            <div class="font-bold">Set Langsung</div>
            <div class="text-[11px] opacity-80">Tetapkan password baru</div>
          </button>
        </div>

        <div
          v-if="resetMode === 'link'"
          class="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-900"
        >
          {{
            resendConfigured
              ? `Sistem akan mengirim tautan reset sekali-pakai ke ${resetTarget?.email} dari ${resendFrom}.`
              : 'Sistem akan membuat tautan reset sekali-pakai yang langsung bisa Anda salin dan kirim ke pemilik akun.'
          }}
        </div>

        <div v-else>
          <div class="flex items-center justify-between mb-1">
            <label for="admin-set-pass" class="text-xs font-semibold text-slate-700">
              Password Baru (min. 8 karakter)
            </label>
            <div class="flex items-center gap-3">
              <button
                type="button"
                class="text-xs font-semibold text-sky-700 hover:text-sky-900 cursor-pointer"
                @click="generateTempPassword('reset')"
              >
                Generate acak
              </button>
              <button
                type="button"
                class="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                @click="resetShowDirectPass = !resetShowDirectPass"
              >
                {{ resetShowDirectPass ? 'Sembunyikan' : 'Tampilkan' }}
              </button>
            </div>
          </div>
          <input
            id="admin-set-pass"
            v-model="resetDirectPassword"
            :type="resetShowDirectPass ? 'text' : 'password'"
            autocomplete="new-password"
            minlength="8"
            required
            placeholder="Minimal 8 karakter"
            class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
          />
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            class="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            @click="closeResetModal"
          >
            Batal
          </button>
          <button
            type="submit"
            :disabled="resetSubmitting"
            class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold cursor-pointer"
          >
            {{
              resetSubmitting
                ? 'Memproses...'
                : resetMode === 'link'
                  ? resendConfigured
                    ? 'Kirim Email Reset'
                    : 'Buat Tautan Reset'
                  : 'Simpan Password Baru'
            }}
          </button>
        </div>
      </form>
    </dialog>

    <!-- MODAL 3: GUARDED HARD DELETE ACCOUNT (SUPER_ADMIN ONLY) -->
    <dialog
      ref="deleteDialog"
      aria-labelledby="delete-user-title"
      class="m-auto w-full max-w-md rounded-2xl border border-red-200 bg-white p-0 shadow-2xl backdrop:bg-slate-900/50"
      @click.self="closeDeleteModal"
    >
      <div class="px-5 py-4 border-b border-red-100 bg-red-50 flex items-center justify-between">
        <div>
          <h2 id="delete-user-title" class="text-base font-bold text-red-900">Hapus Akun Permanen</h2>
          <p class="text-xs text-red-700 font-mono">{{ deleteTarget?.email }}</p>
        </div>
        <button
          type="button"
          class="rounded-lg px-2 py-1 text-red-700 hover:bg-red-100 cursor-pointer"
          aria-label="Tutup modal"
          @click="closeDeleteModal"
        >
          ✕
        </button>
      </div>

      <form class="p-5 space-y-4" @submit.prevent="handleDeleteUser">
        <div
          v-if="deleteModalError"
          role="alert"
          class="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
        >
          {{ deleteModalError }}
        </div>

        <div class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
          <p class="font-bold">Guardrail ISO/IEC 17025 (ALCOA+)</p>
          <p>
            Penghapusan permanen hanya diizinkan untuk akun tanpa riwayat operasional/audit (mis. akun salah input).
            Untuk staf yang pernah memproses kalibrasi, gunakan tombol <b>Nonaktifkan</b>.
          </p>
        </div>

        <div>
          <label for="confirm-delete-email" class="block text-xs font-semibold text-slate-700 mb-1">
            Ketik ulang email <code class="font-mono text-red-700">{{ deleteTarget?.email }}</code> untuk konfirmasi:
          </label>
          <input
            id="confirm-delete-email"
            v-model="deleteConfirmEmail"
            type="email"
            required
            :placeholder="deleteTarget?.email"
            class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
          />
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            class="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            @click="closeDeleteModal"
          >
            Batal
          </button>
          <button
            type="submit"
            :disabled="deleteSubmitting"
            class="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-red-300 text-white text-xs font-semibold cursor-pointer"
          >
            {{ deleteSubmitting ? 'Menghapus...' : 'Hapus Permanen' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
