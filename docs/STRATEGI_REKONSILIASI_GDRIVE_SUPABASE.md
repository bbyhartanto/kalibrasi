# Strategi Rekonsiliasi Google Drive ↔ Supabase & Anti-Shadow Copy (`n8n-kalibrasi`)

> **Versi Dokumen:** 1.0  
> **Tanggal:** 20 Desember 2026  
> **Lingkup Kepatuhan:** ISO/IEC 17025:2017 §4.1 (Ketidakberpihakan), §7.5 (Rekaman Teknis), §7.8 (Pelaporan Hasil), §8.3 (Pengendalian Dokumen Sistem Manajemen), & Prinsip ALCOA+  
> **Sistem Terkait:** Supabase PostgreSQL (`dxbgvrvwjdrrhqmjwqqk`), n8n Workflows (`KalReconciler001`, `KalWorksheetProv1`, `Kalibrasi Sheet Builder API`), Web App (`https://das.tempa.dev`), Chrome Extension (`extension/v0.4.0+`)

---

## 1. Masalah Inti: Skenario Duplikasi & Drift di Google Drive

Karena teknisi laboratorium bekerja langsung di **Google Sheets (*Zero Re-Learning*)**, terdapat risiko bawaan ketika pengguna melakukan aksi manual di Google Drive — contoh paling umum:

> **Skenario Uji:** Seseorang membuka folder `KALIBRASI/2026/01_January/07_Worksheet/04_Massa/`, lalu klik kanan **Make a copy** (*Duplikat*) pada file `[BLIND] DAS26,0001_R11_IK_DAS_MS01_Timbangan_Analitik...`.

### Bagaimana Sistem Saat Ini (`v0.6.6`) Bereaksi?

| Komponen | Reaksi Saat Ini | Risiko / Celah |
|---|---|---|
| **Supabase (`calibration_order_items`)** | **Tidak membuat data ganda.** Constraint `UNIQUE (no_order, sheet_row_number)` menjaga 1 item hanya memiliki tepat **1 `worksheet_spreadsheet_id` aktif** (`17m__jBW...`). File kopian baru (`1XYZ...`) tidak dikenal Supabase. | Aman dari duplikasi baris DB, **namun** file kopian di Drive berubah menjadi ***Shadow / Uncontrolled Copy*** tanpa pengawasan. |
| **Chrome Extension — Tab `Tiket Saya`** | **Aman.** Tombol *"Buka Sheet & Kerja"* selalu membuka `worksheet_spreadsheet_id` resmi dari Supabase. | Tidak terpengaruh kecuali teknisi membuka file kopian langsung dari Google Drive. |
| **Chrome Extension — Tab `Workbench`** | Membaca `spreadsheetId` dari URL tab browser aktif **tanpa memverifikasi** apakah ID tersebut terdaftar di Supabase. | **Celah kritis:** jika teknisi tidak sengaja membuka file kopian (`1XYZ...`) lalu klik **Generate 8 Tab**, n8n Builder akan membaca sel `AE3` (`DAS26,0001`) dari file liar tersebut — melanggar pengendalian rekaman ISO 17025 §7.5 & §8.3. |
| **Google Drive Folder `07_Worksheet/*`** | File asli & file kopian berdampingan di folder yang sama dengan nama hampir identik. | Berisiko menimbulkan temuan asesor KAN saat audit vertikal (*uncontrolled duplicate technical record*). |

---

## 2. Prinsip Single Source of Truth (SSOT) Dual-Domain

Strategi rekonsiliasi `n8n-kalibrasi` membedakan secara tegas **2 arah otoritas data** antara Google Drive dan Supabase:

| Domain File di Google Drive | Arah Otoritas (SSOT) | Mekanisme Sinkronisasi | Kunci Identitas |
|---|---|---|---|
| **A. Buku Monitoring Bulanan** (`YYYY/MM_Month/Monitoring_Order_YYYY_MM`) | **Google Sheet → Supabase** (*Sheet-as-Input* untuk Admin) | **`KalReconciler001`** (live: cek `modifiedTime` tiap 5 menit + atomic upsert `rpc_reconcile_monthly_sheet`). | `no_order` + `sheet_row_number` (`UNIQUE`) |
| **B. Worksheet Kalibrasi & Arsip PDF** (`07_Worksheet/<Lingkup>/*`, `06_Sertifikat_Final/*`) | **Supabase → Google Drive** (*Ledger-as-Authority*) | **`KalWorksheetProv1`** (provisioning) + **Extension Guardrail** + **Drive Watchdog** (verifikasi periodik). | `calibration_order_items.worksheet_spreadsheet_id` + `item_evidences.drive_file_id` (`UNIQUE`) |

**Aturan Emas Domain B:**
1. **Identitas file adalah `drive_file_id` (`spreadsheetId`), BUKAN nama file dan BUKAN sel `AE3` (`No Order`).**
2. **1 Calibration Order Item = tepat 1 `worksheet_spreadsheet_id` berstatus `ACTIVE`.**
3. **Setiap file di `07_Worksheet/*` yang `drive_file_id`-nya tidak terdaftar di Supabase = `UNCONTROLLED_COPY` (tidak sah untuk sertifikasi).**

---

## 3. Arsitektur Pertahanan 4 Lapis (*4-Layer Sync & Guardrail*)

```mermaid
flowchart TD
    A["Aksi di Google Drive / Despatch"] --> L4["Lapis 4: Pencegahan Hulu (Shared Drive Least-Privilege)"]
    L4 --> L1["Lapis 1: Single Active ID + Auto-Supersede (KalWorksheetProv1)"]
    L1 --> DB[("Supabase SSOT: calibration_order_items + item_evidences + audit_ledger_events")]
    DB --> L2["Lapis 2: Active-Tab Guardrail (Chrome Extension v0.4.1)"]
    DB --> L3["Lapis 3: Scheduled Drive Watchdog (n8n Reconciliation)"]

    L2 -->|"ID Cocok & ACTIVE"| OK["Izinkan Pre-Audit, Generate 8 Tab, & Submit QA"]
    L2 -->|"ID Tidak Terdaftar"| BLK["BLOKIR Aksi + Banner UNCONTROLLED COPY + Link Sheet Resmi"]
    L2 -->|"SUPERSEDED / APPROVED"| RO["Mode Read-Only (Terkunci)"]

    L3 -->|"File Liar di Drive"| F1["Flag UNCONTROLLED_COPY + Opsional Pindah ke 99_Orphan_Quarantine"]
    L3 -->|"File Resmi Hilang/Trash"| F2["Alert MISSING_EVIDENCE ke Manager Mutu (/audit)"]
    L3 -->|"Edit Pasca Approve"| F3["Alert TAMPER_DETECTED (ALCOA+) ke Audit Ledger"]
```

---

### Lapis 1 — Single Active ID & Auto-Supersede (`KalWorksheetProv1`)

Berlaku setiap kali Manager Teknik menekan **"Buat Ulang"** (`forceRecreate: true`) pada job yang sudah memiliki Blind Worksheet sebelumnya:

1. **Baca `previous_spreadsheet_id`** dari `calibration_order_items`.
2. **Buat Blind Sheet baru** di `07_Worksheet/<Lingkup>/` dan tautkan ID barunya ke `calibration_order_items.worksheet_spreadsheet_id`.
3. **Otomatis Supersede file lama** (jika `previous_spreadsheet_id` ada dan berbeda dari ID baru):
   - **Rename file lama di Google Drive** menambahkan prefix **`[SUPERSEDED]`** (mis. `[SUPERSEDED] [BLIND] DAS26,0001_R11_...`).
   - **Downgrade permission teknisi** pada file lama dari `writer` → `reader` (atau hapus akses tulis) agar teknisi tidak bisa lagi mengedit versi usang.
   - **Update `item_evidences.record_status = 'SUPERSEDED'`** (jangan dihapus dari DB demi jejak audit ALCOA+).
   - **Catat event `WORKSHEET_SUPERSEDED`** ke `audit_ledger_events` dengan referensi `old_spreadsheet_id` → `new_spreadsheet_id`.

> **Hasil:** Di Google Drive maupun Supabase tidak pernah ada 2 versi worksheet yang sama-sama berstatus `ACTIVE` untuk 1 item alat.

---

### Lapis 2 — Active-Tab Verification Guardrail di Chrome Extension (`v0.4.1`)

Ini adalah pertahanan **real-time paling efektif** terhadap kesalahan manusia (*human error*) saat teknisi membuka file hasil duplikasi manual:

1. **RPC Baru di Supabase: `public.rpc_verify_active_worksheet(p_spreadsheet_id text)`**
   - Mengecek `p_spreadsheet_id` terhadap `calibration_order_items.worksheet_spreadsheet_id` dan `item_evidences.drive_file_id`.
   - Mengembalikan salah satu dari **4 verdict deterministik**:

| Verdict | Kondisi | Reaksi UI di Chrome Extension (`sidepanel.js`) |
|---|---|---|
| **`VERIFIED_ACTIVE`** | `spreadsheetId` terdaftar sebagai `worksheet_spreadsheet_id` aktif & tahap masih `ASSIGNED / IN_PROGRESS / PRE_AUDIT_PASSED / REVISION_REQUIRED` & milik teknisi yang login (atau QA/Admin). | 🟢 Banner hijau *"Worksheet Resmi Terverifikasi (`DAS26,0001 #11`)"*. Semua tombol **Pre-Audit**, **Generate 8 Tab**, & **Submit QA** aktif. |
| **`UNCONTROLLED_COPY`** | `spreadsheetId` **tidak terdaftar** di Supabase (mis. hasil manual *Make a copy* di Google Drive atau Sheet pribadi baru). | 🔴 Banner merah **"DUPLIKAT / UNCONTROLLED COPY — File ini tidak terdaftar di Audit Ledger"**. Tombol **Generate 8 Tab** & **Submit QA dikunci (`disabled`)**. Jika sel `AE3` berisi `No Order` yang punya tiket aktif milik teknisi, tampilkan tombol 1-klik **"Buka Sheet Resmi"**. |
| **`SUPERSEDED_OR_LOCKED`** | `spreadsheetId` terdaftar di `item_evidences` sebagai `SUPERSEDED`, atau item sudah berstatus `CERT_APPROVED / SHIPPED / DELIVERED`. | 🟡 Banner kuning *"Versi Usang / Sudah Disetujui Manager Mutu (Read-Only)"*. Tombol ubah/generate/submit dikunci, tampilkan link ke Sheet aktif terbaru atau PDF sertifikat final. |
| **`WRONG_TECHNICIAN`** | `spreadsheetId` terdaftar aktif, namun ditugaskan ke teknisi lain (bukan `personnel_auth_id` user yang login, dan bukan role QA/Admin). | 🟠 Banner oranye *"Tiket ini ditugaskan ke teknisi lain — Akses Workbench dibatasi (§4.1 & §6.2)"*. |

2. **Server-Side Enforcement di n8n Builder API (Tahap Lanjutan):**
   - Selain guardrail di sisi Extension, `POST /webhook/kalibrasi/builder/generate` juga dapat memverifikasi `spreadsheetId` via RPC sebelum mengizinkan *write* ke `kalibrasi_job` — sehingga tidak bisa dilewati meski dipanggil langsung via API.

---

### Lapis 3 — Scheduled Drive Reconciliation Watchdog (`KalDriveWatchdog`)

Mirip **`KalReconciler001`** yang sudah live untuk menyinkronkan `Monitoring_Order_YYYY_MM`, kita menambahkan workflow n8n terjadwal (mis. setiap **30 menit** pada jam kerja atau **1× harian** pukul `22:00 WIB`, plus tombol manual di halaman `/audit`):

#### Algoritma Rekonsiliasi
1. Ambil daftar folder aktif dari `monthly_drive_registry` (`is_active = true`, seluruh 8 subfolder `worksheet_scopes` di `07_Worksheet/`).
2. Panggil Google Drive API (`files.list` dengan `fields=files(id,name,parents,trashed,modifiedTime,lastModifyingUser,owners)`).
3. Ambil daftar resmi dari Supabase: semua `calibration_order_items` (`worksheet_spreadsheet_id`, `ledger_stage`, `updated_at`) & `item_evidences` (`drive_file_id`, `record_status`, `approved_at`).
4. Lakukan **Set Difference (Himpunan Drive vs. Himpunan Supabase)** untuk mendeteksi **4 kategori anomali**:

| Kode Anomali | Kondisi Deteksi | Dampak Audit | Tindakan Otomatis / Disarankan |
|---|---|---|---|
| **`UNCONTROLLED_COPY`** | `drive_file_id` ada di folder `07_Worksheet/*` (`trashed = false`), **tetapi tidak ada** di `calibration_order_items` maupun `item_evidences`. | Pelanggaran ISO 17025 §8.3 (dokumen duplikat tidak terkendali). | Catat temuan ke `drive_reconciliation_findings` + tampilkan di `/audit`. *(Opsional mode ketat)*: pindahkan file otomatis ke folder `99_Orphan_Quarantine/` & kirim notifikasi ke Manager Mutu. |
| **`MISSING_EVIDENCE`** | `worksheet_spreadsheet_id` tercatat aktif di Supabase, **tetapi tidak ditemukan / `trashed = true`** di Google Drive. | Kehilangan rekaman teknis (§7.5 / ALCOA+ *Enduring*). | Alert merah di `/audit` + email/WA ke Manager Mutu & Admin agar segera di-*restore* dari Trash Drive (maks. 30 hari). |
| **`TAMPER_DETECTED`** | Item sudah berstatus `CERT_APPROVED / SHIPPED / DELIVERED`, **tetapi `Drive.modifiedTime > approved_at + 2 menit`**. | Indikasi perubahan rekaman pasca-approval (pelanggaran ALCOA+ *Original / Accurate*). | Append event `TAMPER_DETECTED` (dengan `lastModifyingUser.emailAddress`) ke `audit_ledger_events` + alert kritis ke Manager Mutu. |
| **`MISPLACED_FILE`** | File terdaftar di Supabase untuk lingkup `MS` (`04_Massa`), tetapi `parents` di Drive berpindah ke folder lingkup lain atau luar `07_Worksheet`. | Kerapian arsip & integritas folder bulanan. | Log peringatan atau otomatis kembalikan ke folder lingkup resmi (`files.update` `addParents`/`removeParents`). |

#### Biaya Kuota API Watchdog
- 1 kali scan 8 subfolder lingkup = hanya **8 panggilan `drive.files.list`** (ringan, < 2 detik, jauh di bawah limit Google Drive API 12.000 req/menit).
- Tidak membaca isi sel Google Sheets sama sekali (`0` Google Sheets API read).

---

### Lapis 4 — Pencegahan di Hulu (Google Workspace Shared Drive — Level Produksi)

Pada level produksi menggunakan **Google Workspace Business Standard (Shared Drive `KALIBRASI_DAS`)**, sebagian besar masalah duplikasi dicegah sejak level izin Google Drive:

1. **No Folder-Level Writer untuk Teknisi:**
   - Teknisi **tidak diberi akses Editor** ke folder induk `07_Worksheet/` maupun subfolder `04_Massa/`.
   - Teknisi **hanya** menerima izin `writer` pada **1 file Blind Sheet spesifik** yang diberikan oleh Service Account (`Content Manager`) saat Despatch.
   - **Efeknya:** Teknisi tidak bisa membuat file baru atau menaruh hasil *Make a copy* ke dalam folder resmi `07_Worksheet/04_Massa/`.
2. **Pembatasan Copy/Print/Download untuk Viewer:**
   - Setelah Manager Mutu klik **Approve**, n8n mengubah akses teknisi `writer → reader` dan mengaktifkan flag `copyRequiresWriterPermission: true` pada metadata file Drive.
3. **Kepemilikan File oleh Organisasi:**
   - Seluruh file berada di bawah Shared Drive organisasi — tidak dapat dihapus permanen (*permanent delete*) oleh teknisi maupun staf biasa (hanya *Manager* Shared Drive yang berhak, dengan audit log penuh Google Workspace).

---

## 4. Matriks Reaksi Sistem terhadap 7 Skenario Insiden Nyata

| # | Skenario di Lapangan | Yang Terjadi di Supabase | Yang Terjadi di Extension & Web | Penanganan Rekonsiliasi |
|---|---|---|---|---|
| 1 | **Duplikasi manual (`Make a copy`)** file worksheet di Drive | Tidak ada baris ganda (`UNIQUE` tetap 1 ID resmi). | Extension memblokir tab file duplikat (**`UNCONTROLLED_COPY`**) & mengarahkan ke Sheet resmi. | Watchdog mendeteksi file liar & menandainya di `/audit` (atau karantina ke `99_Orphan_Quarantine/`). |
| 2 | **Rename file** resmi secara manual di Drive | Tetap terhubung 100% karena referensi memakai `spreadsheetId` (bukan nama file). | Tetap **`VERIFIED_ACTIVE`** tanpa error. | Watchdog opsional menyinkronkan `item_evidences.file_name` terbaru & mencatat perubahan nama. |
| 3 | **File resmi dipindah folder** secara tidak sengaja | Tetap terhubung 100% via `spreadsheetId`. | Tetap **`VERIFIED_ACTIVE`**. | Watchdog mendeteksi **`MISPLACED_FILE`** dan mengembalikannya ke folder lingkup resmi. |
| 4 | **File resmi dihapus (masuk Trash)** di Drive | Baris item & Audit Ledger tetap utuh (immutable). | Extension/Web tidak bisa membuka Sheet. | Watchdog segera membunyikan **`MISSING_EVIDENCE`** agar segera di-*restore* dari Trash (< 30 hari). |
| 5 | **Manager Teknik klik "Buat Ulang"** (`forceRecreate`) | `worksheet_spreadsheet_id` diperbarui ke ID baru; ID lama ditandai `SUPERSEDED` di `item_evidences` + Audit Ledger. | File lama otomatis masuk mode **`SUPERSEDED_OR_LOCKED`**; tombol Web & Extension langsung mengarah ke ID baru. | File lama di-rename `[SUPERSEDED]` & akses tulis teknisi dicabut otomatis oleh `KalWorksheetProv1`. |
| 6 | **File resmi diedit setelah `CERT_APPROVED`** | Status tetap `CERT_APPROVED`; hash PDF lama tetap tersimpan. | Extension mengunci tombol (`Read-Only`). | Watchdog mendeteksi `modifiedTime > approved_at` → mencatat **`TAMPER_DETECTED`** (pelaku & timestamp) ke `audit_ledger_events`. |
| 7 | **Admin mengedit `Monitoring_Order_YYYY_MM`** di Drive | `KalReconciler001` mendeteksi `modifiedTime` berubah → atomic upsert ke `calibration_orders` & `calibration_order_items` tanpa menimpa `worksheet_spreadsheet_id` atau penugasan teknisi yang sudah berjalan. | Web App `/orders` & `/despatch` update otomatis via **Supabase Realtime**. | Sudah **LIVE** di `KalReconciler001` (terverifikasi `unchanged_modified_time` skip saat tidak ada edit). |

---

## 4A. Kebijakan Zero-Trust Manager Teknik & Business Continuity (*System Shutdown Fallback*)

### 1. Zero-Trust untuk Manager Teknik (`DESPATCHMENT`)
- **Tanpa Tombol "Buat Ulang" di UI `/despatch`:** 1 item alat = 1 Blind Google Sheet resmi (*idempotent*). Menghilangkan tombol *recreate* mencegah pembuatan file ganda/usang oleh manusia.
- **Tanpa Akses Folder Google Drive Master (`KALIBRASI`):** Email Manager Teknik **tidak pernah** dapat memicu pembuatan dokumen langsung di Drive master (seluruh pembuatan file dilakukan oleh robot n8n / Service Account).
- **Navigasi 100% melalui Web App (`das.tempa.dev`):**
  - Pemantauan antrian, beban teknisi, countdown target, & status progres (`ASSIGNED → IN_PROGRESS → SUBMITTED_FOR_QA → CERT_APPROVED`) dilakukan di `/despatch` & `/orders`.
  - Peninjauan angka hasil kalibrasi & 8 guardrail Pre-Audit KAN ditampilkan dari `calibration_results_summary` / preview PDF (atau izin **`reader` / `commenter` per-file** jika diperlukan — tanpa akses folder induk).

### 2. Business Continuity / Graceful Degradation (Jika n8n atau Supabase Shutdown)
Keunggulan strategis arsitektur **Spreadsheet-Native** `n8n-kalibrasi` adalah **Zero Vendor Lock-in** dan ketahanan operasional 100% saat terjadi gangguan sistem (*Disaster Recovery*):
- **Tetap Beroperasi Manual 100% di Google Drive:** Karena Super Admin / Organisasi adalah pemilik penuh Google Drive (`KALIBRASI` / Shared Drive `KALIBRASI_DAS`), apabila VPS n8n, Supabase, atau Cloudflare suatu saat *shutdown*, **Super Admin tetap dapat membuat worksheet dari nol secara manual langsung di Google Drive**:
  1. Salin master template IK dari `00_MASTER_REFERENCE/` ke `YYYY/MM_Month/07_Worksheet/<Lingkup>/`.
  2. Bagikan akses Editor ke teknisi — seluruh **100% rumus live Google Sheets** (`worksheet data`, `ANALISA`, `cmc`, `Hal 1`, `Hal 2`) tetap berjalan penuh tanpa bergantung pada n8n.
  3. Cetak/ekspor PDF sertifikat manual ke `06_Sertifikat_Final/` dan catat di `Monitoring_Order_YYYY_MM`.
- **Rekonsiliasi Otomatis Saat Sistem Pulih (*Recovery*):**
  1. Begitu n8n aktif kembali, `KalReconciler001` otomatis menyinkronkan seluruh baris baru/edit dari `Monitoring_Order_YYYY_MM` ke Supabase.
  2. File worksheet yang dibuat manual oleh Super Admin selama downtime akan terdeteksi oleh `KalDriveWatchdog`, lalu Super Admin cukup memilih aksi **"Adopt / Tautkan ke Order Item"** di `/audit` agar file tersebut resmi masuk `calibration_order_items.worksheet_spreadsheet_id` & `audit_ledger_events` (dicatat dengan sumber `manual_recovery`).

---

## 5. Rencana Implementasi Bertahap (Prioritas P0 → P2)

| Prioritas | Lingkup Implementasi | File / Komponen Target | Estimasi |
|---|---|---|---|
| **P0 (Segera — Dampak Tertinggi)** | • Tambah kolom `record_status` (`ACTIVE`, `SUPERSEDED`, `ARCHIVED`) di `item_evidences`.<br>• Buat RPC `rpc_verify_active_worksheet(p_spreadsheet_id)` di Supabase.<br>• Tambah **Active-Tab Guardrail Banner & Lock** di Chrome Extension `v0.4.1`.<br>• Tambah **Auto-Supersede** (rename `[SUPERSEDED]` + downgrade permission file lama) di `KalWorksheetProv1`. | `supabase/migrations/007_reconciliation_guardrails.sql`<br>`extension/src/sidepanel.{html,css,js}`<br>`workflows/kalibrasi-despatch-worksheet-provisioner.{ts,json}` | 1 sesi (~1–2 jam) |
| **P1 (Pra-Go-Live)** | • Bangun workflow n8n **`KalDriveWatchdog`** (scan `07_Worksheet/*` tiap 30 menit / on-demand).<br>• Tambah tabel `drive_reconciliation_findings` + panel **"Rekonsiliasi Drive & Anomali"** di halaman `/audit` Web App. | `workflows/kalibrasi-drive-watchdog.{ts,json}`<br>`web/src/views/AuditView.vue` | 1 sesi (~2 jam) |
| **P2 (Production Workspace)** | • Migrasikan folder `KALIBRASI` ke **Google Workspace Shared Drive**.<br>• Terapkan **Least-Privilege** (teknisi tanpa akses folder, hanya per-file `writer` + auto-lock pasca `CERT_APPROVED`).<br>• Tambah validasi `spreadsheetId` langsung di `Kalibrasi Sheet Builder API`. | Google Workspace Admin + `KalWorksheetProv1` + `Kalibrasi Sheet Builder API` | Saat aktivasi Workspace |

---

## 6. Referensi Dokumen Terkait

- [ARCHITECTURE_STATUS.md](./ARCHITECTURE_STATUS.md) — Dossier status komponen live & log perubahan proyek.
- [auth-smtp-drive-architecture.html](./auth-smtp-drive-architecture.html) — Dokumentasi visual arsitektur Auth RBAC, SMTP/Resend/Hostinger, dan Google Drive Ownership (Prototype vs. Production).
- [SHIPPING_AND_E2E_TRACEABILITY_STRATEGY.md](./SHIPPING_AND_E2E_TRACEABILITY_STRATEGY.md) — Strategi multi-lab, struktur folder Drive bulanan, dan traceability ISO/IEC 17025 hulu ke hilir.
