<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/auth';
import { ALL_ROLES, ROLE_META, type UserProfile, type UserRole } from '@/types/kalibrasi';

const auth = useAuthStore();
const users = ref<UserProfile[]>([]);
const loading = ref(false);
const savingId = ref<string | null>(null);
const message = ref<string | null>(null);
const error = ref<string | null>(null);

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

onMounted(() => {
  void fetchUsers();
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
    message.value = `RBAC untuk ${u.email} diperbarui: ${ROLE_META[nextRole].label} · Despatchment ${nextCanDespatch ? 'Aktif' : 'Nonaktif'} (${nextActive ? 'Aktif' : 'Nonaktif'}).`;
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
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-bold text-slate-900">RBAC &amp; Manajemen Personel (§6.2)</h1>
        <p class="text-xs text-slate-500">
          Role yang diubah di sini langsung berlaku di <b>Dashboard Web</b>, <b>PostgreSQL RLS</b>, dan <b>Chrome Extension</b>.
        </p>
      </div>
      <button
        type="button"
        class="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold hover:bg-slate-50 cursor-pointer"
        @click="fetchUsers"
      >
        Muat Ulang
      </button>
    </div>

    <div class="rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-900">
      <b>Cara menambah akun staf lab baru:</b> Buka <b>Supabase Dashboard → Authentication → Users → Add User</b> (masukkan Email &amp; Password).
      Akun baru otomatis muncul di tabel ini dengan role default <code>TECHNICIAN</code> (least-privilege), lalu Anda bisa menetapkan rolenya di bawah.
    </div>

    <div v-if="message" class="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
      {{ message }}
    </div>
    <div v-if="error" class="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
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
            <th class="px-4 py-2.5">Akses Despatchment</th>
            <th class="px-4 py-2.5">Status Akun</th>
            <th class="px-4 py-2.5">Deskripsi Hak Akses</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="u in users" :key="u.id" class="hover:bg-slate-50">
            <td class="px-4 py-3">
              <div class="font-semibold text-slate-900">{{ u.full_name }}</div>
              <div class="text-slate-500 font-mono text-[11px]">{{ u.email }}</div>
            </td>
            <td class="px-4 py-3">
              <span
                class="px-2 py-0.5 rounded border text-[11px] font-semibold"
                :class="ROLE_META[u.role]?.badgeClass"
              >
                {{ ROLE_META[u.role]?.label || u.role }}
              </span>
            </td>
            <td class="px-4 py-3">
              <select
                :value="u.role"
                :disabled="savingId === u.id || u.id === auth.user?.id"
                aria-label="Pilih role pengguna"
                class="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white disabled:opacity-50"
                @change="updateRole(u, ($event.target as HTMLSelectElement).value as UserRole, u.is_active, u.can_despatch)"
              >
                <option
                  v-for="r in ALL_ROLES"
                  :key="r"
                  :value="r"
                  :disabled="r === 'SUPER_ADMIN' && auth.role !== 'SUPER_ADMIN'"
                >
                  {{ ROLE_META[r].label }} ({{ r }})
                </option>
              </select>
            </td>
            <td class="px-4 py-3">
              <button
                type="button"
                :disabled="savingId === u.id || u.role === 'SUPER_ADMIN' || u.role === 'DESPATCHMENT'"
                class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-60"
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
                :disabled="savingId === u.id || u.id === auth.user?.id"
                class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-50"
                :class="
                  u.is_active
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-300'
                "
                @click="updateRole(u, u.role, !u.is_active, u.can_despatch)"
              >
                {{ u.is_active ? 'Aktif' : 'Nonaktif' }}
              </button>
            </td>
            <td class="px-4 py-3 text-slate-600 max-w-xs">
              {{ ROLE_META[u.role]?.desc }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
