# Laporan Implementasi Sistem Autentikasi, RBAC & Manajemen Akun (`n8n-kalibrasi`)

> **Versi Dokumen:** 1.0  
> **Tanggal:** 30 Desember 2026  
> **Rilis Sistem:** `v0.9.1`  
> **Lingkup Kepatuhan:** ISO/IEC 17025:2017 §4.1 (Ketidakberpihakan / *Blind Mode*), §4.2 (Kerahasiaan Data Komersial), §6.2 (Personel & Otorisasi), §7.8 (*Segregation of Duties*), & Prinsip ALCOA+ (*Immutable Audit Trail*)  
> **Komponen Terkait:** Supabase Project `dxbgvrvwjdrrhqmjwqqk` (Auth, PostgreSQL RLS, 2 Edge Functions), Vue 3 SPA (`https://das.tempa.dev`), Chrome Extension MV3 (`extension/v0.4.4`), & Scaffolding Resend (`noreply@tempa.dev`)

---

## 1. Ringkasan Eksekutif

Sistem autentikasi `n8n-kalibrasi` dibangun dengan prinsip **Unified Identity & Database-Enforced RBAC**: satu akun email/password di **Supabase Auth** digunakan bersama untuk **Dashboard Web (`https://das.tempa.dev`)** dan **Chrome Extension Teknisi/QA**, sementara seluruh pembatasan hak akses ditegakkan langsung di level **PostgreSQL Row Level Security (RLS)** dan fungsi **RPC**.

Pada rilis **`v0.9.1`**, seluruh siklus hidup akun dan password — mulai dari **Lupa Password**, **Reset Password**, **Ganti Password Mandiri**, hingga **Tambah/Undang Akun, Reset Password oleh Admin, Nonaktifkan + Auth Ban, dan Hapus Permanen ber-guardrail ISO 17025** — telah beroperasi penuh langsung dari frontend Web App tanpa harus membuka Supabase Dashboard. Pengiriman email domain kustom (`noreply@tempa.dev`) sudah disiapkan melalui **scaffolding Resend HTTP API** yang dapat diaktifkan kapan saja hanya dengan memasang secret `RESEND_API_KEY` (nol perubahan kode).

---

## 2. Arsitektur End-to-End Autentikasi & Manajemen Akun

```mermaid
flowchart TB
    subgraph CLIENTS["1. Klien Frontend"]
        WEB["Vue 3 Web App\n(https://das.tempa.dev)\n/login · /reset-password · /users · Header"]
        EXT["Chrome Extension MV3\n(extension/v0.4.4)\nchrome.storage.local JWT Auto-Refresh"]
    end

    subgraph SUPA_AUTH["2. Supabase Auth & Edge Functions"]
        AUTH["Supabase Auth (GoTrue)\nauth.users · JWT + Refresh Token"]
        EF_RESET["Edge Function: auth-password-reset\n(Public Self-Service · Anti-Enumeration)"]
        EF_ADMIN["Edge Function: admin-user-management\n(Bearer JWT + SUPER_ADMIN / QUALITY_MANAGER)"]
        RESEND_MOD["_shared/resend.ts\nTemplate HTML ID + Resend HTTP API"]
    end

    subgraph DB["3. Supabase PostgreSQL (RLS 13/13 Tabel)"]
        PROFILES["public.user_profiles\n9 Role RBAC · is_active · can_despatch"]
        RLS["RLS Policies & Blind RPCs\ncurrent_user_role() · is_active_user()"]
        AUDIT[("audit_ledger_events\nAppend-Only · SHA-256 Chain")]
    end

    subgraph MAIL["4. Pengiriman Email & Fallback"]
        RESEND["Resend API\nnoreply@tempa.dev\n(Aktif saat RESEND_API_KEY terpasang)"]
        FALLBACK["Fallback Aktif Sekarang\n• Self-service: Supabase Built-in Mailer\n• Admin: Link sekali-pakai siap salin"]
    end

    WEB -->|"signInWithPassword / updateUser / verifyOtp"| AUTH
    EXT -->|"POST /auth/v1/token"| AUTH
    AUTH -->|"Trigger on_auth_user_created"| PROFILES
    WEB -->|"POST /functions/v1/auth-password-reset"| EF_RESET
    WEB -->|"POST /functions/v1/admin-user-management\n(Authorization: Bearer JWT)"| EF_ADMIN
    EF_RESET -->|"service_role: generateLink / fallback"| AUTH
    EF_ADMIN -->|"service_role: createUser / generateLink /\nupdateUserById / deleteUser"| AUTH
    EF_RESET --> RESEND_MOD
    EF_ADMIN --> RESEND_MOD
    RESEND_MOD -->|"RESEND_API_KEY ada"| RESEND
    RESEND_MOD -->|"Mode Scaffolding"| FALLBACK
    EF_RESET -.->|"PASSWORD_RESET_REQUESTED"| AUDIT
    EF_ADMIN -.->|"USER_CREATED / INVITED / STATUS / DELETED"| AUDIT
    WEB -->|"JWT Bearer → PostgREST & RPC"| RLS
    EXT -->|"JWT Bearer → RPC"| RLS
    RLS --- PROFILES
```

### Pemisahan Kewenangan Kunci Keamanan
- **Browser (`web/` & `extension/`):** Hanya menggunakan `SUPABASE_PUBLISHABLE_KEY` (kunci publik) + JWT sesi pengguna. Tidak pernah menyimpan atau mengakses `SUPABASE_SERVICE_ROLE_KEY`.
- **Supabase Edge Functions:** Berjalan di lingkungan server terisolasi Supabase Cloud 24/7 (independen dari n8n lokal), mengakses `SUPABASE_SERVICE_ROLE_KEY` secara internal untuk operasi Admin Auth (`auth.admin.*`) setelah memverifikasi identitas & role RBAC pemanggil.

---

## 3. Matriks 9 Role RBAC & Pengendalian ISO/IEC 17025

Role disimpan di `public.user_profiles.role` (1:1 dengan `auth.users.id`, `ON DELETE CASCADE`) dan diperiksa di database melalui `public.current_user_role()`, `public.is_active_user()`, dan `public.can_access_despatch()`.

| Role RBAC | Modul Web App | Akses Chrome Extension | Visibilitas Harga (§4.2) & Pemilik (§4.1) | Otoritas Manajemen Akun (`/users`) |
|---|---|---|---|---|
| **`SUPER_ADMIN`** | Semua modul (`/orders`, `/despatch`, `/receiving`, `/audit`, `/users`) | Antrian QA + Workbench + Portal | Penuh (Harga + Pemilik) | Penuh: Tambah semua role (termasuk `SUPER_ADMIN`), Ubah Role, Reset/Set Password, Nonaktifkan+Ban, & **Hapus Permanen** (ber-guardrail ALCOA+) |
| **`QUALITY_MANAGER`** | `/orders`, `/despatch`, `/receiving`, `/audit`, `/users` | Antrian QA (SoD §7.8) + Workbench | Penuh (Harga + Pemilik) | Tambah/Ubah/Reset/Nonaktifkan akun **non-`SUPER_ADMIN`** (tidak dapat membuat/mengubah `SUPER_ADMIN` atau hard-delete) |
| **`SUPERVISOR`** | `/orders`, `/receiving`, `/audit` (+ `/despatch` jika `can_despatch=true`) | Antrian QA + Workbench | Penuh | Tidak ada (hanya melihat daftar staf di operasi lab) |
| **`DESPATCHMENT`** | `/orders`, `/despatch`, `/receiving` | Portal Role | **Harga disembunyikan** (`rpc_get_orders_operational_v2`) | Tidak ada |
| **`ADMIN`** | `/orders`, `/receiving` | Portal Role | Penuh (Intake PO & `FM-ADM-02`) | Tidak ada |
| **`RECEIVING`** | `/orders`, `/receiving` | Portal Role | **Harga disembunyikan** (Mode Operasional) | Tidak ada |
| **`TECHNICIAN`** | `/orders`, `/receiving` (terbatas) | **Tiket Saya (Mode Blind §4.1)** + Workbench | **BLIND:** Nama pemilik & harga disembunyikan di DB | Tidak ada |
| **`FINANCE`** | `/orders` | Portal Role | Penuh (Invoice, Kwitansi, Pembayaran) | Tidak ada |
| **`SHIPPING`** | `/orders` | Portal Role | **Harga disembunyikan** | Tidak ada |

> **Aturan Default (*Least-Privilege*):** Trigger `handle_new_auth_user()` di `supabase/migrations/003_despatch_rbac_and_seed.sql` secara otomatis memberi role `SUPER_ADMIN` hanya untuk user pertama yang terdaftar; seluruh user berikutnya otomatis masuk sebagai `TECHNICIAN` kecuali ditetapkan secara eksplisit oleh Admin lewat `app_metadata.role`.

---

## 4. Rincian Implementasi Backend (Supabase)

### 4.1 Database & RLS (`supabase/migrations/`)
1. **`002_auth_rbac.sql`:** Membuat tabel `public.user_profiles`, trigger `on_auth_user_created`, fungsi helper `current_user_role()` & `is_active_user()`, mencabut seluruh policy `anon` (`[]`), mengaktifkan RLS ketat pada 12 tabel, menyediakan RPC operasional tanpa harga (`rpc_get_orders_operational`, `rpc_get_order_items_operational`), dan menambahkan `rpc_update_user_role`.
2. **`003_despatch_rbac_and_seed.sql`:** Menambahkan role ke-9 (`DESPATCHMENT`), kolom toggle `can_despatch`, helper `can_access_despatch()`, serta memperbarui `handle_new_auth_user()` dan `rpc_update_user_role(..., p_can_despatch)`.
3. **`005_extension_workbench_rpcs.sql` & `007_active_tab_guardrail.sql`:** Menambahkan RPC khusus Extension (`rpc_get_my_extension_jobs` Mode Blind §4.1, `rpc_technician_update_job_stage`, `rpc_qa_review_job` dengan *Segregation of Duties* `approver_id ≠ technician_id`, & `rpc_verify_active_worksheet`).

### 4.2 Edge Function 1: `auth-password-reset`
- **Lokasi Kode:** `supabase/functions/auth-password-reset/index.ts`
- **Status Deploy:** `ACTIVE` (`v1`, `verify_jwt: false` karena endpoint self-service publik sebelum login)
- **Endpoint:** `POST https://dxbgvrvwjdrrhqmjwqqk.supabase.co/functions/v1/auth-password-reset`
- **Payload:** `{ "email": "user@das.co.id", "redirectBaseUrl": "https://das.tempa.dev" }`
- **Alur Eksekusi:**
  1. Validasi format email dan filter `redirectBaseUrl` terhadap *allowlist* (`https://das.tempa.dev` dan `localhost`/`127.0.0.1` dev ports) untuk mencegah *open redirect*.
  2. Cek keberadaan & status `is_active = true` di `public.user_profiles`. Jika tidak ditemukan atau nonaktif, tetap mengembalikan HTTP `200` dengan pesan generik (**Anti-User-Enumeration**).
  3. **Jalur A (Resend Aktif — `RESEND_API_KEY` terpasang):** Memanggil `auth.admin.generateLink({ type: 'recovery', email })`, menyusun URL `${safeBaseUrl}/reset-password?token_hash=<hashed_token>&type=recovery`, lalu mengirim email HTML Bahasa Indonesia via Resend (`noreply@tempa.dev`).
  4. **Jalur B (Mode Scaffolding — `RESEND_API_KEY` belum dipasang):** Otomatis *fallback* memanggil `supabasePublic.auth.resetPasswordForEmail(email, { redirectTo })` memakai mailer bawaan Supabase agar fitur *Lupa Password* langsung dapat digunakan hari ini.
  5. Mencatat event `PASSWORD_RESET_REQUESTED` ke `public.audit_ledger_events`.

### 4.3 Edge Function 2: `admin-user-management`
- **Lokasi Kode:** `supabase/functions/admin-user-management/index.ts`
- **Status Deploy:** `ACTIVE` (`v1`, verifikasi JWT dilakukan ketat di dalam fungsi via `supabaseAdmin.auth.getUser(jwt)` agar kompatibel dengan CORS preflight & kunci JWT ES256/HS256)
- **Endpoint:** `POST https://dxbgvrvwjdrrhqmjwqqk.supabase.co/functions/v1/admin-user-management`
- **Header Wajib:** `Authorization: Bearer <access_token_admin>`
- **Daftar Aksi (`body.action`):**

| Action | Role Diizinkan | Mekanisme Teknis | Event Audit ALCOA+ |
|---|---|---|---|
| `status` | `SUPER_ADMIN`, `QUALITY_MANAGER` | Mengembalikan status kesiapan Resend (`resendConfigured`, `resendFrom`). | — |
| `create_user` | `SUPER_ADMIN`, `QUALITY_MANAGER` *(role `SUPER_ADMIN` hanya oleh `SUPER_ADMIN`)* | Mode `password`: `auth.admin.createUser({ email_confirm: true })` + upsert `user_profiles`. Mode `invite`: `auth.admin.generateLink({ type: 'invite' })` + kirim Resend atau kembalikan `manualActionLink`. | `USER_CREATED` / `USER_INVITED` |
| `send_reset_link` | `SUPER_ADMIN`, `QUALITY_MANAGER` *(non-`SUPER_ADMIN`)* | `auth.admin.generateLink({ type: 'recovery' })` → kirim Resend atau kembalikan `manualActionLink` siap salin. | `ADMIN_PASSWORD_RESET_LINK_CREATED` |
| `set_password` | `SUPER_ADMIN`, `QUALITY_MANAGER` *(non-`SUPER_ADMIN`)* | `auth.admin.updateUserById(userId, { password })` (minimal 8 karakter). | `ADMIN_PASSWORD_CHANGED` |
| `toggle_active` | `SUPER_ADMIN`, `QUALITY_MANAGER` *(tidak bisa ke diri sendiri)* | Sinkron 2 lapis: `auth.admin.updateUserById(userId, { ban_duration: '876000h' \| 'none' })` **dan** `user_profiles.is_active`. Memutus kemampuan refresh sesi seketika. | `USER_STATUS_UPDATED` |
| `delete_user` | **`SUPER_ADMIN` saja** *(tidak bisa ke diri sendiri)* | Wajib cocok `confirmEmail`. **Guardrail ALCOA+:** memeriksa `audit_ledger_events` (`actor_id`) dan `calibration_order_items` (`assigned_technician_id`). Jika punya histori operasional, menolak dengan HTTP `409 (HAS_AUDIT_HISTORY)` dan mengarahkan ke *Nonaktifkan*. Jika bersih, memanggil `auth.admin.deleteUser(userId)`. | `USER_DELETED` |

### 4.4 Modul Scaffolding Resend (`_shared/resend.ts` & `_shared/cors.ts`)
- Menyediakan helper `isResendConfigured()`, `getResendFromEmail()` (default `DAS Kalibrasi <noreply@tempa.dev>`), `getResendReplyTo()`, `sendPasswordResetEmail()`, dan `sendAccountInviteEmail()`.
- Menggunakan HTML email responsif (tabel inline-CSS aman untuk Gmail/Outlook) + versi *plain text* fallback, lengkap dengan *HTML escaping* (`escapeHtml`) untuk mencegah injeksi konten.

---

## 5. Rincian Implementasi Frontend (`web/` & `extension/`)

### 5.1 Klien Supabase, Store & Route Guard
- **`web/src/lib/supabase.ts`:** Mengaktifkan `persistSession: true`, `autoRefreshToken: true`, dan `detectSessionInUrl: true` agar callback recovery/invite standar Supabase juga otomatis terdeteksi.
- **`web/src/lib/authAdminApi.ts`:** Wrapper bertipe TypeScript (`requestPasswordReset`, `callAdminUserMgmt`) yang otomatis melampirkan `apikey`, `Authorization: Bearer <jwt>`, dan `redirectBaseUrl: window.location.origin`.
- **`web/src/stores/auth.ts`:** Pinia store `useAuthStore` mengelola `session`, `user`, `profile`, `role`, `canDespatch`, dan memblokir login secara otomatis (`signOut()`) apabila `user_profiles.is_active = false`.
- **`web/src/router/index.ts`:** Menjaga seluruh route privat via `router.beforeEach` (cek `requiresAuth`, `requiresDespatch`, `roles`) dan membuka route `/reset-password` agar bisa diakses baik saat belum login maupun saat membawa sesi recovery.

### 5.2 Fitur UI yang Telah Berjalan Penuh
1. **Halaman Login & Lupa Password (`web/src/views/LoginView.vue`):**
   - Form Email + Password dengan validasi aksesibel (`aria-invalid`, `aria-live`), toggle tampilkan password, dan tombol **"Lupa password?"** yang membuka panel permintaan reset password tanpa pindah halaman.
2. **Halaman Reset Password & Aktivasi Akun (`web/src/views/ResetPasswordView.vue` — `/reset-password`):**
   - Menangani 2 mode (`type=recovery` untuk reset password dan `type=invite` untuk aktivasi akun personel baru).
   - **Pola Anti-Email-Scanner:** Saat tautan membawa `?token_hash=...&type=...`, pemanggilan `supabase.auth.verifyOtp()` **tidak dijalankan pada `GET` saat halaman dibuka**, melainkan baru dijalankan saat pengguna menekan tombol **Simpan Password Baru** — mencegah *security scanner* (Outlook SafeLinks / antivirus email) menghabiskan token sekali-pakai sebelum pengguna sempat mengkliknya.
   - Juga mendukung sesi recovery standar (`onAuthStateChange('PASSWORD_RECOVERY')`) dari mailer bawaan Supabase.
3. **Ganti Password Mandiri (`web/src/components/AppShell.vue`):**
   - Setiap pengguna yang sedang login dapat mengklik tombol **Password** di header atas untuk membuka modal `<dialog>` native dan mengubah passwordnya sendiri melalui `supabase.auth.updateUser({ password })` (minimal 8 karakter + konfirmasi).
4. **Manajemen Akun & RBAC Penuh (`web/src/views/UsersView.vue` — `/users`):**
   - **`+ Tambah Akun Baru` (`<dialog>`):** Input Nama Lengkap, Email, Role RBAC, checkbox Akses Despatchment, pilihan metode aktivasi (*Set Password Langsung* + tombol **Generate acak** berbasis `crypto.getRandomValues`, atau *Tautan Undangan*).
   - **Banner Tautan Siap Salin:** Muncul otomatis saat mode scaffolding ketika Admin membuat tautan undangan/reset, dilengkapi tombol 1-klik **Salin Tautan**.
   - **Status Strip Scaffolding Resend:** Menampilkan status live (`○ Resend Scaffolding Siap` vs `● Resend Aktif`) dan panduan aktivasi domain `tempa.dev` yang bisa dibuka/tutup.
   - **Aksi per Baris:** Ubah Role (`rpc_update_user_role`), toggle Akses Despatchment, toggle **Aktif / Nonaktif** (`toggle_active` + Auth ban), tombol **Reset Password** (modal 2 mode: *Tautan Reset* atau *Set Langsung*), dan tombol **Hapus** (khusus `SUPER_ADMIN` dengan konfirmasi ketik ulang email + penjelasan guardrail ISO 17025).
5. **Chrome Extension (`extension/src/supabaseAuth.js`):**
   - Menggunakan akun Supabase Auth yang sama persis (`POST /auth/v1/token`), menyimpan sesi di `chrome.storage.local` dengan auto-refresh 60 detik sebelum kedaluwarsa, dan meneruskan `Authorization: Bearer <jwt>` ke RPC Supabase serta webhook n8n.

---

## 6. Kontrol Keamanan & Jejak Audit (ISO/IEC 17025 ALCOA+)

| Kontrol Keamanan | Implementasi Nyata |
|---|---|
| **Zero Secret Exposure** | `SUPABASE_SERVICE_ROLE_KEY` dan `RESEND_API_KEY` hanya ada di runtime Edge Function Supabase, tidak pernah masuk ke bundle Vite atau repositori Git. |
| **Anti-User-Enumeration** | `auth-password-reset` selalu mengembalikan pesan sukses seragam (HTTP `200`) baik email terdaftar maupun tidak. |
| **Open-Redirect Protection** | `resolveSafeRedirectBase()` hanya mengizinkan origin terdaftar (`https://das.tempa.dev` dan localhost dev). |
| **Anti-Scanner Recovery Link** | Verifikasi `verifyOtp({ token_hash, type })` dipicu pada submit form eksplisit di `/reset-password`. |
| **Immediate Session Revocation** | Menonaktifkan akun lewat `/users` memperbarui `user_profiles.is_active = false` **sekaligus** menetapkan `ban_duration: '876000h'` di Supabase Auth. |
| **ALCOA+ Non-Destructive History** | Penghapusan permanen (`delete_user`) diblokir otomatis (`HTTP 409`) jika akun memiliki catatan `actor_id` di `audit_ledger_events` atau penugasan di `calibration_order_items`. |
| **Immutable Audit Trail** | Seluruh aksi auth/admin (`USER_CREATED`, `USER_INVITED`, `USER_ROLE_UPDATED`, `USER_STATUS_UPDATED`, `USER_DELETED`, `PASSWORD_RESET_REQUESTED`, `ADMIN_PASSWORD_RESET_LINK_CREATED`, `ADMIN_PASSWORD_CHANGED`) tertulis di `audit_ledger_events` dengan rantai hash `SHA-256`. |

---

## 7. Panduan Aktivasi Resend (`noreply@tempa.dev`) Saat Siap Produksi

Saat ini seluruh fitur sudah bekerja penuh tanpa Resend. Ketika Anda siap menghubungkan domain **`tempa.dev`** ke **Resend**, lakukan 4 langkah berikut (**tanpa mengubah atau men-deploy ulang kode**):

### Langkah 1 — Verifikasi Domain di Resend & Cloudflare DNS
1. Buka **Resend Dashboard → Domains → Add Domain**, masukkan `tempa.dev` (atau subdomain seperti `mail.tempa.dev` bila ingin memisahkan reputasi root domain).
2. Tambahkan seluruh record DNS yang diberikan Resend ke **Cloudflare DNS** dengan status **DNS Only (awan abu-abu)**:
   - **`TXT` (SPF):** sesuai instruksi Resend (bila root domain sudah memiliki SPF Hostinger, gabungkan dalam 1 record `v=spf1 include:... ~all` — jangan buat 2 record SPF terpisah).
   - **`TXT` / `CNAME` (DKIM):** `resend._domainkey` (sesuai nilai dari Resend).
   - **`TXT` (DMARC):** `_dmarc` → `v=DMARC1; p=quarantine; pct=100` (atau `p=none` saat masa pemanasan awal).
3. Tunggu hingga status domain di Resend berubah menjadi **Verified**.

### Langkah 2 — Pasang Edge Function Secrets di Supabase
Buka **Supabase Dashboard (`dxbgvrvwjdrrhqmjwqqk`) → Edge Functions → Secrets** dan tambahkan:

| Nama Secret | Wajib? | Contoh Nilai | Keterangan |
|---|---|---|---|
| `RESEND_API_KEY` | **Wajib** | `re_xxxxxxxxxxxxx` | Begitu dipasang, kedua Edge Function langsung aktif mengirim via Resend. |
| `RESEND_FROM_EMAIL` | Opsional | `DAS Kalibrasi <noreply@tempa.dev>` | Default sudah `DAS Kalibrasi <noreply@tempa.dev>`. |
| `RESEND_REPLY_TO` | Opsional | `admin@tempa.dev` | Alamat tujuan jika penerima membalas email. |
| `APP_BASE_URL` | Opsional | `https://das.tempa.dev` | Fallback URL aplikasi jika `redirectBaseUrl` tidak dikirim. |

### Langkah 3 — Pastikan Redirect URL Supabase (Untuk Fallback Mailer)
Di **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs**, pastikan tercantum:
- `https://das.tempa.dev/reset-password`
- `http://127.0.0.1:5174/reset-password` *(opsional untuk testing lokal)*

### Langkah 4 — Verifikasi
Buka `/users` di `https://das.tempa.dev`: badge status di bagian atas otomatis berubah dari **`○ Resend Scaffolding Siap`** menjadi **`● Resend Aktif`**.

---

## 8. Inventaris File & Status Verifikasi

| Area | File | Peran |
|---|---|---|
| **Edge Functions** | `supabase/functions/_shared/cors.ts` | Header CORS & allowlist `resolveSafeRedirectBase()` |
| **Edge Functions** | `supabase/functions/_shared/resend.ts` | Scaffolding Resend HTTP API + template HTML Reset & Invite |
| **Edge Functions** | `supabase/functions/auth-password-reset/index.ts` | Self-service lupa password (Resend + fallback Supabase Mailer) |
| **Edge Functions** | `supabase/functions/admin-user-management/index.ts` | 6 aksi manajemen akun admin + verifikasi JWT/RBAC + guardrail ALCOA+ |
| **Database** | `supabase/migrations/002_auth_rbac.sql`, `003_despatch_rbac_and_seed.sql` | `user_profiles`, trigger auto-profile, RLS 13/13 tabel, RPC RBAC |
| **Frontend API/Store** | `web/src/lib/supabase.ts`, `web/src/lib/authAdminApi.ts`, `web/src/stores/auth.ts`, `web/src/router/index.ts` | Sesi Supabase, client Edge Function, route guard RBAC & `/reset-password` |
| **Frontend UI** | `web/src/views/LoginView.vue`, `web/src/views/ResetPasswordView.vue`, `web/src/components/AppShell.vue`, `web/src/views/UsersView.vue` | Login + Lupa Password, Reset/Aktivasi Password, Ganti Password Mandiri, & Manajemen Akun Penuh |
| **Chrome Extension** | `extension/src/supabaseAuth.js` | Login Email+Password, `chrome.storage.local` auto-refresh, & JWT Bearer |

### Hasil Verifikasi Teknis
- **Supabase Edge Functions Deploy:** `auth-password-reset` (`77da11bb-...`) dan `admin-user-management` (`d924ee19-...`) berstatus **`ACTIVE`**.
- **Typecheck & Production Build:** `cd web && npm run build` (`vue-tsc --noEmit && vite build`) lulus **`0` error** (termasuk chunk `ResetPasswordView`, `LoginView`, `UsersView`, dan `authAdminApi`).
- **GitHub Sync:** Seluruh perubahan telah tercatat di `docs/ARCHITECTURE_STATUS.md` dan di-push ke `origin main` (commit `a431074`).

### Checklist Uji Fungsional yang Disarankan (End-to-End QA)
1. **Tambah Akun (Mode Password):** Di `/users`, buat akun uji (mis. `uji.staf@das.sim`, role `TECHNICIAN`) → verifikasi muncul di tabel & dapat langsung login di `/login`.
2. **Ganti Password Mandiri:** Login sebagai akun uji → klik tombol **Password** di header → simpan password baru → logout & login ulang dengan password baru.
3. **Admin Reset Link (Mode Scaffolding):** Login sebagai `SUPER_ADMIN` → di `/users`, klik **Reset Password** → pilih **Tautan Reset** → salin tautan dari banner biru → buka di jendela Incognito → tetapkan password baru di `/reset-password`.
4. **Nonaktifkan + Auth Ban:** Di `/users`, klik **Aktif → Nonaktif** pada akun uji → pastikan login akun uji ditolak.
5. **Hapus Permanen (Guardrail ALCOA+):** Di `/users` sebagai `SUPER_ADMIN`, uji **Hapus** pada akun uji tanpa transaksi (berhasil terhapus) dan uji pada akun yang sudah punya log audit (ditolak dengan pesan ISO 17025 ALCOA+).
