# Architecture Status & Living Project Dossier — `n8n-kalibrasi`

> **Terakhir Diperbarui:** 2026-12-17  
> **Repositori:** `https://github.com/bbyhartanto/kalibrasi`  
> **Status Umum:** Prototype **v0.6.0 Live** (Supabase 13-Tabel + Unified Email/Password Auth & 9-Role RBAC + n8n Monthly Reconciler + **Vue 3 Web App `https://das.tempa.dev` + Board `Despatch` Alur A** + **Chrome Extension `v0.4.0` RBAC + Blind Technician Tickets §4.1 & QA Approval §7.8**) | Next: n8n Auto-Create Blind Worksheet & Late-Binding PDF Export

---

## 1. Visi & Posisi Produk

Membangun **Spreadsheet-Native Calibration Automation & ISO/IEC 17025 (KAN) Audit Ledger** untuk laboratorium kalibrasi terakreditasi KAN (`LK-xxx-IDN`):
- **Teknisi (*Zero Re-Learning*):** Tetap bekerja di Google Sheets dengan **100% rumus live Google Sheets** (transparan & dapat diaudit sel-per-sel oleh asesor KAN).
- **Admin, Penerimaan, Penyelia & Manager Mutu:** Terhubung lewat **Audit Ledger** yang mencatat seluruh *chain of evidence* (ALCOA+) dari hulu ke hilir (Checkpoint 1–7).

---

## 2. Status Komponen Live Saat Ini (v0.6.0)

| Komponen | Lokasi / ID | Status | Catatan Teknis |
|---|---|---|---|
| **Chrome Extension (Side Panel MV3 RBAC)** | `extension/` (`v0.4.0`) | **Live (Unified RBAC)** | Zero-build Vanilla ES Modules MV3. **Login Email + Password Supabase Auth** (`chrome.storage.local` auto-refresh + header `Authorization: Bearer <jwt>` ke n8n), **Custom Pages berdasarkan Role**: **`TECHNICIAN`** (Tab `Tiket Saya` **Mode Blind ISO 17025 §4.1** tanpa nama pemilik/harga + Tab `Workbench` + tombol real `Submit ke Manager Mutu`), **`QUALITY_MANAGER` / `SUPERVISOR` / `SUPER_ADMIN`** (Tab `Antrian QA` dengan guardrail **Segregation of Duties §7.8** + Tab `Workbench`), dan **`DESPATCHMENT` / Non-Teknis** (`Portal Role` dengan shortcut ke `https://das.tempa.dev`). |
| **Importable n8n Workflow JSON** | `workflows/json/*.json` | **Ready** | Ekspor JSON standar siap *Import from File* untuk instalasi n8n lokal di macOS (saat Biznet server down) + `docker-compose.local-n8n.yml`. |
| **n8n Builder API** | `Xg09PVRfewKR1HIi` (`workflows/kalibrasi-builder-api.ts`) | **Published Live (v2.1)** | 4 route `POST /webhook/kalibrasi/builder/{inspect,worksheet,reference,generate}`. Menghasilkan 8 tab identik template dengan 100% rumus live + upsert 4 n8n Data Tables. |
| **n8n KAN Audit Pack** | `XRodax9rhyrDLmBA` (`workflows/kalibrasi-audit-pack.ts`) | **Published Live (v1.0)** | `POST /webhook/kalibrasi/audit/check` (8 guardrail deterministik ISO 17025) & `GET /webhook/kalibrasi/audit/register` (HTML Dashboard + Radar Standar + CSV Export + Vertical Audit Modal). |
| **n8n Monitoring Orders API** | `LM7TqApUli29OnVC` lokal (`workflows/kalibrasi-monitoring-po-api.ts`) | **Published Live (Local)** | `GET /webhook/kalibrasi/monitoring/po-orders` — membaca live tab `DATA ORDER` dari Google Sheet **`Monitoring Order`** (`15wttY0-IM3178qF9pq8UNIv3orrK40Mw2wa6dO0z5wA`, `gid=626804793`), menormalisasi 67 kolom (`E`–`BO`), dan mengelompokkan + mengurutkan secara natural per **`No Order`** (`36` order unik, `1 No Order = 1 PO` ideal, `228` baris item). |
| **n8n Monthly Drive Provisioner** | `n6lfcZPuWVkylT0Q` lokal (`workflows/kalibrasi-monthly-drive-provisioner.ts`) | **Published Live (Local)** | `POST /webhook/kalibrasi/drive/provision-month` — membuat struktur folder bulanan secara idempoten di Google Drive `KALIBRASI` (`2026/01_January` live: `18` folder meliputi 7 arsip PDF, `07_Worksheet`, & 8 subfolder lingkup kalibrasi resmi DAS) + output JSON `monthly_drive_registry` siap masuk Supabase. *(Catatan: pembuatan file Google Sheet baru oleh Service Account di personal Gmail Drive terkena batas kuota 0 GB Google; untuk auto-create file gunakan Google Workspace Shared Drive atau credential OAuth2 Drive).* |
| **n8n Monitoring Template Manager** | `69BowWCtr95ytDzy` lokal (`workflows/kalibrasi-monitoring-template-manager.ts`) | **Published Live (Local)** | 3 route: `POST /webhook/kalibrasi/drive/setup-master` (`00_MASTER_REFERENCE/Master_Template_Monitoring_Order` `1m1Qda7w6Oj7H9w6poQSnoLoOt3NPk69PJsMysDMFgck`), `POST /webhook/kalibrasi/drive/populate-monitoring` (menyalin tab `DATA ORDER` bersih via `sheets.copyTo` + rename & pindah ke folder bulan — sudah live mem-populate **`2026/01_January/Monitoring_Order_2026_01`** `10-njX7QaBJEvfzpin25HQWJokMkhDycjB0o4cIzyC_g`, `19/19` resource verified `0` warning), & `GET /webhook/kalibrasi/drive/list`. |
| **Supabase PostgreSQL, Auth RBAC & Realtime Ledger** | Project `dxbgvrvwjdrrhqmjwqqk` (`supabase/migrations/001`–`004`) | **Live (Run 2 + RBAC + Despatch Flow A)** | **13 tabel inti** (12 tabel + **`calibration_methods` Master 14 IK DAS**) + `private.integration_tokens`. **RLS ketat 13/13 tabel** (`anon` diblokir total → `[]`; 9 role RBAC termasuk `DESPATCHMENT` + toggle `can_despatch`), RPC **`rpc_get_despatch_board` & `rpc_despatch_assign_job`** yang mewajibkan Manager Teknik menetapkan **Lingkup + Metode IK (§7.2)** & mengecek `authorized_ik_codes` teknisi (§6.2) sambil mencatat `JOB_DISPATCHED` ke Audit Ledger ALCOA+, **Realtime** aktif di 8 tabel, dan 10 job simulasi **`DAS26,0001`** dalam status *Unclassified* siap didespatch. |
| **n8n Monthly Reconciler (`Drive -> Supabase`)** | `KalReconciler001` lokal (`workflows/kalibrasi-monthly-reconciler.ts` & `json`) | **Published Live (Local)** | Dual trigger: **Schedule tiap 5 menit** + **`POST /webhook/kalibrasi/reconcile/run`** (`{ yearMonth?, force?, includeHistorical? }`). Membaca registry via RPC bertoken `rpc_list_active_registries`, mengecek `modifiedTime` Drive (skip otomatis saat tidak ada perubahan → `0` read Sheets), mem-parse 67 kolom `DATA ORDER`, lalu melakukan *upsert* atomik via `rpc_reconcile_monthly_sheet` (credential n8n `KalSupaSyncAuth1`). Terverifikasi live di bawah RLS ketat: **`36` order, `228` item, `32` invoice, `23` shipment** (`Rp 255.646.548,10` cocok 100%) + **`2026-01`** tersinkronisasi, dan re-run kedua `syncedCount: 0, skippedCount: 2`. |
| **Vue 3 + Vite + Supabase RBAC Web App** | `web/` (`v0.5.0`, **Live:** `https://das.tempa.dev` · Lokal: `http://127.0.0.1:5174/`) | **Live Production (Cloudflare Workers)** | SPA **Vue 3 (`<script setup>`) + Vite 6 + TypeScript + Pinia + Vue Router + Tailwind CSS v4 + `@supabase/supabase-js`** ter-deploy di Cloudflare Workers Static Assets (`das-kalibrasi`, `web/wrangler.jsonc`, custom domain HTTPS `https://das.tempa.dev`): halaman `/login` (Email + Password), Navigation Guard RBAC, `/orders` (Monitoring lintas bulan + 12 kolom setara Monitoring GSheet + toggle Semua Kolom `E–BO` + Supabase Realtime + cetak 2-mode **`FM-ADM-02`** A4 + tombol **Sync Drive Sekarang**), **`/despatch`** (Board CP3 dijaga role **`DESPATCHMENT`** / `can_despatch`: sidebar kiri antrian job + grid **2 kolom** 4 teknisi dengan **Drag & Drop**, validasi kompetensi SK §6.2, & *workload meter* harian), `/receiving` (Acceptance Test §7.4 + cetak **`FM-TK-01`** mode *Blind* & *Full*), `/audit` (Audit Ledger ALCOA+ + verifikasi rantai hash SHA-256), & `/users` (Manajemen Role RBAC + toggle **`Akses Despatchment`**). |
| **Monitoring Order per No Order (Standalone HTML)** | `monitoring-po-orders.html` + `assets/das-logo.jpg` | **Live (Zero-Build)** | Halaman HTML standalone (`http://localhost:8080/monitoring-po-orders.html`) terhubung live ke n8n lokal (`CORS *`): KPI strip, dropdown pengurutan (`No Order A→Z / Z→A / Nilai / Sisa Bayar`), pencarian & filter multi-kriteria, accordion Master **`No Order`** (`<details>`/`<summary>`) dengan chip `No PO` yang dapat diperluas langsung ke tombol **Cetak `FM-ADM-02` (Job Order)** 2 mode (**Full Pre-Filled** & **Blanko Header Tulis Tangan**, kop logo resmi DAS, 9 kolom + 4 sub-kolom Acceptance Test, Terbilang otomatis, 10 pasal Perjanjian Kerja, toggle Harga, & Print/Save PDF A4), 4 panel metadata lengkap, seluruh baris item (Ringkas & Semua Kolom Sheet), Export CSV, serta modal `<dialog>` pengaturan endpoint & preset Spreadsheet ID. |
| **Master Reference Kalibrasi** | Google Sheet `14VoZHWdxZ0hXiTOdL6Mgd-1LPR4-dWtUj0CuIsrP874` | **Live** | Single source of truth untuk `SM 001`, `SM 002`, `SM 004`, titik koreksi, MPE, dan alat lingkungan (`INLAB`/`ONSITE`). |
| **Template Aktif** | `1. Timbangan Digital 10 - 100 g` (`17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s`) | **Live** | Metode `IK DAS MS01` (8 tab lengkap, termasuk fix `Hal 2!W46 =ANALISA!X36` & `cmc!B40..B535`). |
| **Database Sementara** | 4 n8n Data Tables | **Live** | `kalibrasi_job` (`GuI8ZbSEj72f9g97`), `kalibrasi_reading_error` (`mUWxcumVt3Wzyhjs`), `kalibrasi_repeatability` (`qOK2JTxSP284XxX2`), `kalibrasi_eccentricity` (`EzceNUHy4GpW0D92`). |

---

## 3. Target Architecture Plan: Checkpoint 1–3 & Audit Ledger

### 3.1 Koreksi Desain Utama & Validasi Global Workflow (PO → Finance)
1. **Hierarki 3-Level (`1 No Order = 1 PO` Ideal → `Order Item` → `Kartu Alat`):** `No Order` (`DAS26,xxxx`) adalah Primary Key internal lab (ideal `1 No Order = 1 PO`, namun `po_number` tetap *nullable* untuk order tanpa PO awal). Admin input PO/Order → langsung dapat cetak **`FM-ADM-02` (Job Order)** dalam **2 Mode** (**Full Pre-Filled** untuk batch lengkap atau **Blanko Header Tulis Tangan** untuk penerimaan parsial/penjemputan), lalu dipecah menjadi N `calibration_order_items` (`1 Item = 1 S/N = 1 QR = 1 Google Sheet = 1 Sertifikat`) dan `FM-TK-01` (Kartu Alat versi *Blind* & *Full*).
2. **Struktur Folder Google Drive Bulanan (`YYYY/MM_Month/`) & Reconcile 12 Bulan → Supabase:**
   - Setiap bulan memiliki 1 folder mandiri berisi **1 Google Sheet `Monitoring_Order_YYYY_MM`** (ringan, tanpa duplikasi lintas bulan — 1 `No Order` menetap di bulan `Tanggal Masuk`), subfolder **PDF-only** (`00_PO_Masuk/`, `01_Job_Order/`, `02_Invoice/`, `03_Kwitansi/`, `04_Faktur_Pajak/`, `05_Tanda_Terima_&_Kartu_Alat/`, `06_Sertifikat_Final/`), serta **`07_Worksheet/`** dengan **8 subfolder lingkup kalibrasi resmi DAS** (`01_Dimensi`, `02_Gaya`, `03_Kelistrikan`, `04_Massa`, `05_Suhu`, `06_Tekanan`, `07_Volumetrik`, `08_Waktu_Frekuensi`).
   - **n8n** menjalankan *smart reconciliation* berbasis `modifiedTime` ke seluruh `Monitoring_Order_YYYY_MM` yang berubah lalu *upsert* (`ON CONFLICT (no_order)`) ke **Supabase** (termasuk auto-provisioning folder bulan baru tiap tanggal 1).
3. **Hapus Double-Entry Google Form di Teknisi:** Saat Penyelia menugaskan IK & Teknisi (§6.2), n8n auto-create Google Sheet langsung di subfolder lingkup yang sesuai (`YYYY/MM_Month/07_Worksheet/<Lingkup>/`) + pre-fill header lalu kirim **Email Tiket Kerja**. Teknisi langsung mengisi `worksheet data`, menjalankan Pre-Audit + Generate, lalu klik **Submit ke Manager Mutu** dari Extension.
4. **Verifikasi Manager Mutu → Trigger Paralel Shipping & Finance:** Saat Manager Mutu klik Approve (`approver_id ≠ technician_id`), n8n mengunci Sheet (*Read-Only*), mengekspor PDF final (`SHA-256`) ke `06_Sertifikat_Final/`, lalu otomatis memicu **Shipping** (cetak/kirim + BAST/resi) dan **Finance** (buku laporan + PDF `02_Invoice/`, `03_Kwitansi/`, `04_Faktur_Pajak/`).
5. **Strategi Shipping Multi-Lab & Isolasi ISO 17025 (§4.2 & §7.11):** Untuk 1–10 lab pertama memakai **Managed Single-Tenant** (1 kontainer Docker n8n + 1 DB + **1 Google Service Account terpisah per lab** + 1 folder root `KALIBRASI_<LAB>` di Drive klien sendiri) dan distribusi Extension via **Chrome Web Store Unlisted** + `X-Lab-API-Key`. Detail lengkap lihat `docs/SHIPPING_AND_E2E_TRACEABILITY_STRATEGY.md`.

### 3.2 Suggested Tech Stack (Sweet Spot Produksi — Confirmed)
- **Web App (SPA Ringan, Desktop + Mobile Camera/QR):** **Vue 3 (`<script setup>`) + Vite + TypeScript + Pinia + Tailwind CSS + `@supabase/supabase-js`** (deploy statis di Cloudflare Pages / Vercel / Nginx VPS).
  1. `/orders` — CP1: Monitoring Lintas Bulan (reconciled dari 12 GSheet), PO/Order Intake, & Cetak 2-Mode **`FM-ADM-02`** (`ISO 17025 §7.1`)
  2. `/receiving` — CP2: *Acceptance Test* Fisik/Fungsi, Foto Kamera HP, Print Label QR & **`FM-TK-01`** (*Blind* & *Full*) (`§7.4`)
  3. `/assignments` — CP3: Board Penugasan + Guardrail Matriks Kompetensi Teknisi (§6.2) → auto-create GSheet di `07_Worksheet/<Lingkup>/`
  4. `/audit` — CP6–7: Approval Manager Mutu (*Segregation of Duties*), Lock Sheet, KAN Audit Register & Vertical Audit Pack (`§7.8`)
- **Database, Auth & Storage:** **Supabase** (PostgreSQL + Auth RBAC 4 role + Realtime WebSocket + Private Evidence Storage).
- **Orkestrator:** **n8n (`n8n.tempa.dev` / lokal `localhost:5678`)** — jembatan Google Drive/Sheets API, *reconciler* 12 Sheet bulanan → Supabase, auto-provisioning folder bulanan, PDF export ke subfolder bulan, Lock Sheet, & notifikasi WA/Email.
- **Workbench Teknisi (CP4–5):** **Google Sheets + Chrome Side Panel Extension** (`v0.3.1` → `v0.4.0` dengan badge status Ledger & tombol *Submit for Approval*).

### 3.3 Skema Database Inti (11 Tabel PostgreSQL — Hulu ke Hilir)
1. `monthly_drive_registry` — Peta otomatis `year`, `month`, `month_folder_id`, `monitoring_sheet_id`, ID subfolder PDF & 8 subfolder lingkup `07_Worksheet`, `last_modified_time`, & `last_synced_at` untuk *smart reconciliation* n8n.
2. `calibration_orders` — Header `No Order` (PK) & `No PO` (`1 No Order = 1 PO` ideal, *nullable*), `source_month` (`YYYY-MM`), hasil kaji ulang §7.1, SLA target, total item.
3. `customer_instruments` — **Kartu Alat permanen** (`Pemilik + Merk + Tipe + Serial Number`) untuk histori & tren kalibrasi lintas-tahun.
4. `calibration_order_items` — 1 baris = 1 unit alat, QR ID, `spreadsheet_id`, `lingkup_code`, `no_sertifikat`, `ik_code`, state machine 10 status: `ORDER_CREATED → RECEIVED → ASSIGNED → IN_PROGRESS → PRE_AUDIT_PASSED → SUBMITTED_FOR_QA → CERT_APPROVED → SHIPPED → DELIVERED` (+ `REVISION_REQUIRED`).
5. `receiving_inspections` — Log kondisi penerimaan fisik, aksesori, segel, & foto bukti penerimaan (§7.4).
6. `calibration_results_summary` — Copy data terstruktur hasil kalibrasi (standar, suhu/RH, 10 titik reading error + U95%, repeatability, eccentricity, LoP) untuk aggregator & KAN Register.
7. `personnel_authorizations` — Matriks kompetensi teknisi, penyelia, Manager Mutu, shipping & finance (§6.2: `ik_code`, `auth_level`, `valid_until`, `sk_file_id`).
8. `item_evidences` — Indeks lampiran PDF & file Google Drive (`00_PO_Masuk`, `01_Job_Order`, `02_Invoice`, `03_Kwitansi`, `04_Faktur_Pajak`, `05_Tanda_Terima_&_Kartu_Alat`, `06_Sertifikat_Final`, `07_Worksheet`) + `drive_file_id` + `sha256_hash`.
9. `shipments` — Pencatatan cetak/pengiriman sertifikat & alat, kurir/ekspedisi, nomor resi, dan BAST serah terima.
10. `finance_invoices` — Rekap buku laporan & status penagihan (`READY_TO_BILL → INVOICED → PAID`) berbasis `No Order` (`1:1` default, siap `1:N` untuk termin).
11. `audit_ledger_events` *(APPEND-ONLY / IMMUTABLE)* — Dilindungi trigger PostgreSQL `BEFORE UPDATE OR DELETE → RAISE EXCEPTION` (ALCOA+).

### 3.4 Rencana Eksekusi Bertahap
- **Fase 0 (1–2 hari):** Observasi lapangan memakai 5 pertanyaan discovery di `docs/blueprint-checkpoint-1-3-audit-ledger.html`.
- **Fase 1 (Minggu 1):** Setup Supabase + SQL 7 tabel + trigger immutable ledger + endpoint n8n `/kalibrasi/builder/provision`.
- **Fase 2 (Minggu 2):** Bangun Thin Web App CP 1–3 (`/orders`, `/receiving`, `/assignments`) dan uji *end-to-end* hingga auto-create Google Sheet terisi header.
- **Fase 3 (Minggu 3):** Tutup loop CP 5–7 (Pre-Audit baca `audit_rules_config` + tulis ke Ledger, halaman `/audit` Approval + Lock Sheet + Export PDF ber-hash).

### 3.5 Agentic Workflow Diagram (Hybrid Deterministic + AI Agents)

```mermaid
flowchart LR
    subgraph CP13["1. Hulu: Intake & Penugasan (CP 1-3)"]
        direction TB
        A["Klien: PO / Email / WA"] --> B["Agent 1: Intake & Kaji Ulang (7.1)"]
        B -->|"Ekstrak PO + Cek Ruang Lingkup & Standar"| C["Admin CS: Konfirmasi Order"]
        C --> D["Penerimaan: Foto HP + QR Label (7.4)"]
        D --> E["Penyelia: Assign + Cek SK Teknisi (6.2)"]
        E --> F["n8n: Auto-Create GSheet + Pre-fill Header"]
    end

    subgraph CP45["2. Meja Lab: Ukur & Pre-Audit (CP 4-5)"]
        direction TB
        G["Teknisi: Isi worksheet data (GSheet + Ext)"] --> H["Deterministic: 8 Guardrail ISO 17025"]
        H --> I["Agent 2: AI Quality Reviewer (SOP + Drift)"]
        I --> J{"Verdict?"}
        J -->|"REJECT"| G
        J -->|"PASS"| K["n8n: Generate 8 Tab (100% Rumus Live)"]
    end

    subgraph CP67["3. Hilir: Approval & Ledger (CP 6-7)"]
        direction TB
        L["Penyelia / Mgr Mutu: Approve (7.8)"]
        L -->|"Approved"| M["n8n: Lock Sheet + PDF (SHA-256)"]
        M --> N[("PostgreSQL Append-Only Ledger (ALCOA+)")]
    end

    subgraph AUDIT["4. KAN Audit & Watchdog"]
        direction TB
        O["Agent 3: KAN Audit Co-Pilot"]
        O --> Q["Asesor KAN: Vertical Audit < 10 Detik"]
        P["Watchdog Agent: Expiry Standar & SK"]
        P --> R["Alert WA / Email Mgr Mutu"]
    end

    F --> G
    K --> L
    L -->|"Revisi"| G
    C -.->|"ORDER_REVIEWED"| N
    D -.->|"ITEM_RECEIVED"| N
    E -.->|"ASSIGNED"| N
    J -.->|"PRE_AUDIT_LOG"| N
    N --> O
    N --> P
```

> **Prinsip Keamanan Metrologi:** AI Agent **tidak pernah** menghitung koreksi atau ketidakpastian (U95% / CMC). Seluruh perhitungan angka & batas toleransi tetap 100% deterministik (rumus live Google Sheets + rigid rules), sementara AI bekerja di lapisan konteks, ekstraksi dokumen, deteksi drift historis, dan *audit query*.

---

## 4. Indeks Dokumen Proyek (`docs/`)

- `docs/shipping-and-e2e-traceability-strategy.html` & `docs/SHIPPING_AND_E2E_TRACEABILITY_STRATEGY.md` — Dokumen handover interaktif (dengan sidebar kiri *jump-to-context* + scrollspy, drawer mobile, diagram 4 fase, & checklist Go-Live) untuk strategi shipping multi-lab, kepatuhan ISO 17025 (§4.2 & §7.11), validasi global workflow PO → Kartu Alat → Shipping/Finance, struktur folder Google Drive, dan skema 10 tabel PostgreSQL hybrid.
- `docs/gas-realtime-update-cost-simulation.html` — Simulasi & analisis biaya interaktif **Google Apps Script Real-Time Update** (`UrlFetch`, runtime trigger, concurrent limits, & maintenance multi-file) dibandingkan dengan `Drive modifiedTime` Auto-Sync, `Drive files.watch` + Supabase Realtime, dan Web UI First, lengkap dengan kalkulator slider & snippet `Code.gs` siap pakai.
- `docs/gsheet-usage-bandwidth.html` — Laporan visual & kalkulator interaktif **Gsheet Usage Bandwidth** (rincian pemakaian Read/Write Google Sheets API per 1 IK kalibrasi, perbandingan 8 limit resmi Google, kapasitas SLA klien, dan strategi scale-up 5×–10×).
- `docs/how-to-run-local.md` — Runbook harian cara menjalankan n8n lokal (macOS native tanpa Docker via Node 24 di `~/.local/node24` & `~/.local/n8n`), folder kerja VS Code/`agy`, koneksi Chrome Extension, dan smoke test.
- `docs/LOCAL_N8N_MAC_SETUP.md` — Panduan failover instalasi & import n8n lokal di macOS (Docker / `npx`, skema 4 Data Tables, Cloudflare Tunnel, & switch Chrome Extension) saat server Biznet down.
- `docs/ARCHITECTURE_STATUS.md` — Dokumen living status & arsitektur ini (selalu diperbarui otomatis tiap perubahan teknis / rencana arsitektur).
- `docs/demo-scenario-kan-audit.html` — Playbook demo live 3 babak (4–5 menit) dengan input copyable & cheatsheet Q&A Asesor KAN.
- `docs/blueprint-checkpoint-1-3-audit-ledger.html` — Hipotesis Before/After Checkpoint 1–3, perbandingan 3 opsi stack, & 5 pertanyaan discovery interaktif.
- `docs/project-specs-and-economics-brief.md` — Dossier lengkap spesifikasi, tujuan, COGS, value drivers, & pertanyaan diskusi ekonomi/bisnis.
- `docs/timbangan-digital-workflow.md` & `.html` — Dokumentasi validasi metrologi & rumus `IK DAS MS01`.

---

## 5. Chronological Change Log

| Tanggal | Ringkasan Perubahan |
|---|---|
| 2026-12-18 | **Menghubungkan akun simulasi RBAC (`mt@das.sim` → `DESPATCHMENT`, `anditeknisi@das.sim` → `TECHNICIAN` tertaut ke `Andi Pratama, S.T.`) & merilis Chrome Extension `v0.4.0` (`extension/`, `005_extension_workbench_rpcs.sql`):** menambahkan RPC `rpc_get_my_extension_jobs` (Mode Blind §4.1 ketat untuk Teknisi + Antrian QA untuk Manager Mutu/Penyelia), `rpc_technician_update_job_stage`, & `rpc_qa_review_job` (enforcing ISO 17025 §7.8 *Segregation of Duties*), membangun `extension/src/supabaseAuth.js` (Email+Password login, auto-refresh di `chrome.storage.local`, kirim JWT ke n8n), serta UI Custom Pages per Role di `sidepanel.{html,css,js}` (`Tiket Saya` Blind, `Antrian QA`, `Workbench Sheet`, & `Portal Role`). |
| 2026-12-18 | Menyempurnakan **`DespatchView.vue`** berdasarkan validasi ISO/IEC 17025: mengganti tag prioritas manual (`URGENT/HIGH`) dengan **countdown waktu nyata berbasis `target_date`** (`1 hari lagi`, `7 hari lagi`, `Terlambat X hari`, diurutkan dari deadline terdekat), menyembunyikan estimasi jam kerja (karena bukan persyaratan ISO 17025 — beban teknisi tampil sebagai jumlah job + deadline terdekat + split In-Lab/On-Site), dan menjadikan setiap kartu Calibration Job **dapat diklik untuk membuka Modal Overview + Pemilihan Lingkup/IK (§7.2) + Penugasan Teknisi (§6.2)** sekaligus tetap mendukung Drag & Drop. |
| 2026-12-18 | **Menerapkan Alur A (ISO/IEC 17025 §7.2 Pemilihan Metode di `/despatch`, `004_calibration_methods_and_despatch_modal.sql`):** menambahkan tabel **`public.calibration_methods` (Master 14 IK DAS lintas 8 lingkup)**, kolom `authorized_ik_codes` per teknisi (§6.2), RPC `rpc_despatch_assign_job` (wajib memilih Lingkup + IK saat menugaskan), mereset 10 job simulasi `DAS26,0001` menjadi status realistis **`Belum Diklasifikasi`** (dari input PO Admin), serta membangun modal `<dialog>` konfirmasi cepat saat drop di **`DespatchView.vue`** (pilih Lingkup, pilih IK tersaring Master IK, guardrail SK §6.2 live, proyeksi beban jam kerja, status KAN/Non-KAN, prioritas, & tombol edit IK `✎`). |
| 2026-12-18 | Menyederhanakan filter lingkup pada sidebar antrian **`DespatchView.vue`** dari deretan tombol pill menjadi 1 dropdown `<select>` (`Semua Lingkup`, `DM — Dimensi`, dst.) agar tampilan antrian lebih bersih dan ringkas. |
| 2026-12-18 | **Menambahkan Modul `Despatch` (`/despatch`, CP3) & Role RBAC `DESPATCHMENT` (`003_despatch_rbac_and_seed.sql`):** menambah role **`DESPATCHMENT`** + toggle `can_despatch` di RBAC (`/users`), kolom penugasan & beban kerja di `calibration_order_items`, RPC `rpc_get_despatch_board` & `rpc_assign_calibration_item` (tercatat otomatis sebagai `JOB_DISPATCHED` / `JOB_UNASSIGNED` di `audit_ledger_events`), seed simulasi **4 teknisi fiktif** (`Andi Pratama`, `Budi Santoso`, `Citra Lestari`, `Dimas Wijaya`) + **1 PO fiktif `DAS26,0001` (`PO/SIM-2026/001`)** berisi **10 Calibration Job Worksheets**, serta UI **`web/src/views/DespatchView.vue`** dengan sidebar antrian job di kiri + grid **2 kolom** container teknisi di kanan (Drag & Drop + fallback dropdown, validasi kompetensi SK §6.2, & progress bar beban kerja harian). |
| 2026-12-18 | **Live Production Custom Domain `https://das.tempa.dev` aktif:** memindahkan DNS `tempa.dev` ke Cloudflare (`sonia/patryk.ns.cloudflare.com`), mengikat Custom Domain `das.tempa.dev` ke Cloudflare Worker `das-kalibrasi`, dan memverifikasi HTTP `200 OK` over HTTPS/HTTP3 pada `/` dan `/login` (SPA fallback berjalan mulus). |
| 2026-12-18 | Menghapus `web/public/_redirects` yang memicu error loop `100324` di Cloudflare Workers Static Assets karena SPA fallback sudah ditangani langsung oleh `web/wrangler.jsonc` (`not_found_handling: "single-page-application"`). |
| 2026-12-18 | Menambahkan `web/wrangler.jsonc` (Cloudflare Workers Static Assets + `not_found_handling: "single-page-application"` untuk `./dist`) & `web/vercel.json` (Vercel) agar `web/` siap deploy langsung dari monorepo (`Path: /web`). |
| 2026-12-17 | Melengkapi tabel item per alat pada Vue 3 **`web/src/views/OrdersView.vue`** agar 100% setara dengan Monitoring GSheet (`Baris`, `Nama Alat`, `Qty`, `Harga Satuan`, `Jumlah`, `PPN / PPH`, `Pelaksana` + `Sub Lab`, `KAN / Lokasi`, `Masuk / Target Lab`, `Selesai Alat / Sert`, `No Sertifikat`, & `Status` lengkap `work_status`/`A-S`/`Lag`/`ledger_stage`) ditambah toggle **Mode Ringkas (12 Kolom)** vs **Semua Kolom Sheet (E–BO)** dengan tetap mematuhi masking harga RBAC. |
| 2026-12-17 | **Menyelesaikan Migrasi RBAC Ketat (`002_auth_rbac.sql`) & Run 3 (`web/` Vue 3 + Vite + Supabase Realtime Web App):** menambahkan tabel `public.user_profiles` (8 role RBAC ISO 17025, auto-promote user pertama menjadi `SUPER_ADMIN`), mencabut seluruh akses `anon` (`[]`) dan memperketat RLS 12/12 tabel (termasuk pemisahan data harga & mode *Blind* lewat `rpc_get_orders_operational` / `rpc_get_order_items_operational`), memperbarui **`Kalibrasi Monthly Reconciler`** (`KalReconciler001`) untuk memakai `rpc_list_active_registries` bertoken (`0` error di bawah RLS ketat), serta membangun & memverifikasi SPA **`web/`** (Email+Password `/login`, RBAC Route Guard, `/orders` Realtime + 2-mode `FM-ADM-02` + Sync Drive, `/receiving` Acceptance Test + `FM-TK-01` Blind/Full, `/audit` ALCOA+ Hash Chain, & `/users` Manajemen Role). |
| 2026-12-17 | **Menyelesaikan Run 2 (Supabase Core Schema + n8n Monthly Reconciler Live):** menerapkan migrasi **`supabase/migrations/001_kalibrasi_core.sql`** ke project Supabase **`dxbgvrvwjdrrhqmjwqqk`** (11 tabel inti + `private.integration_tokens`, RLS 11/11 tabel, Supabase Realtime 6 tabel, trigger ALCOA+ immutable + rantai hash SHA-256, & RPC atomik `rpc_reconcile_monthly_sheet` + `rpc_upsert_monthly_registry`), mengisi `monthly_drive_registry` untuk `2026-01` (18 folder IDs + `Monitoring_Order_2026_01`) dan `2021-ALL` (`Monitoring Order`), serta membangun & mem-publish **`Kalibrasi Monthly Reconciler (Drive -> Supabase)`** (`KalReconciler001`, `workflows/kalibrasi-monthly-reconciler.ts` & `json`, Schedule 5 menit + `POST /webhook/kalibrasi/reconcile/run`). Terverifikasi live: `36` order, `228` item, `32` invoice, `23` shipment (`Rp 255.646.548,10`), `3` audit ledger event berantai hash, dan skip otomatis `unchanged_modified_time` (`0` Sheets read saat tidak ada edit). |
| 2026-12-17 | Memperbaiki pembersihan template di **`Kalibrasi Monitoring Template Manager`** (`69BowWCtr95ytDzy`): ikut membersihkan `AI11:AJ320` (sel `TOTAL BAYAR` input manual 2021 + anomali angka hardcoded `AI39 = 12919500`) dan `AK126` (hardcoded `24840000`) lalu memulihkan rumus `AK126 =AI126-AJ126`, serta menyinkronkan ulang **`Master_Template_Monitoring_Order`** dan **`Monitoring_Order_2026_01`** (`gid=93736005`, terverifikasi `0` angka tersisa). |
| 2026-12-17 | Menambahkan Route 3 (`GET /webhook/kalibrasi/drive/list`) + auto-move ke folder bulan pada `POST /webhook/kalibrasi/drive/populate-monitoring` (`69BowWCtr95ytDzy`), serta berhasil mem-populate & memindahkan **`Monitoring_Order_2026_01`** (`10-njX7QaBJEvfzpin25HQWJokMkhDycjB0o4cIzyC_g`, tab `DATA ORDER` bersih `TAHUN 2026 — JANUARI`) ke `KALIBRASI/2026/01_January/` (verifikasi `provision-month`: `19/19` resource lengkap, `0` warning). |
| 2026-12-17 | Membangun & mem-publish workflow n8n **`Kalibrasi Monitoring Template Manager`** (`69BowWCtr95ytDzy`, `workflows/kalibrasi-monitoring-template-manager.ts` & `json`): berhasil membuat folder **`KALIBRASI/00_MASTER_REFERENCE/`** (`1d4f7jlz0qvVp7m6xUZbPMKzdzE16iTdQ`), memindahkan & mengganti nama `Copy of Monitoring Order` menjadi **`Master_Template_Monitoring_Order`** (`1m1Qda7w6Oj7H9w6poQSnoLoOt3NPk69PJsMysDMFgck`), membersihkan 5 blok kolom input 2021 tanpa menyentuh 11 kolom rumus, serta menyediakan endpoint `POST /webhook/kalibrasi/drive/populate-monitoring` untuk menyalin tab `DATA ORDER` bersih ke Google Sheet bulanan mana pun via `sheets.copyTo` (bebas batas kuota Service Account). |
| 2026-12-17 | Membangun, mem-publish, dan menguji live workflow n8n **`Kalibrasi Monthly Drive Provisioner`** (`n6lfcZPuWVkylT0Q`, `workflows/kalibrasi-monthly-drive-provisioner.ts` & `workflows/json/kalibrasi-monthly-drive-provisioner.json`) pada `POST /webhook/kalibrasi/drive/provision-month`: berhasil membuat **18 folder** `KALIBRASI/2026/01_January/` (termasuk 7 arsip PDF + `07_Worksheet/` dengan 8 lingkup kalibrasi resmi DAS) secara idempoten (`createdCount: 0, existingCount: 18` pada re-run) dan mengembalikan `registryRecord` siap Supabase; mencatat batasan kuota storage 0 GB Service Account pada personal Gmail Drive untuk pembuatan file baru (solusi: Shared Drive Workspace atau OAuth2 Drive). |
| 2026-12-17 | Mengunci pembaruan **Target Architecture Plan** di `docs/ARCHITECTURE_STATUS.md`: frontend ditetapkan ke **Vue 3 + Vite + Supabase**, struktur folder Google Drive bulanan **`YYYY/MM_Month/`** (1 `Monitoring_Order_YYYY_MM` + 7 subfolder arsip PDF-only + **`07_Worksheet/`** terbagi menjadi **8 subfolder lingkup kalibrasi resmi DAS**: Dimensi, Gaya, Kelistrikan, Massa, Suhu, Tekanan, Volumetrik, Waktu & Frekuensi), serta penambahan tabel **`monthly_drive_registry`** untuk *smart reconciliation* 12 bulan ke Supabase. |
| 2026-12-17 | Menambahkan generator & preview cetak **`FM-ADM-02` (Bukti Pesan / Job Order)** langsung di dalam setiap Order ID overview pada **`monitoring-po-orders.html`** (sesuai layout resmi `JOB ORDER` PT. Digital Akurasi Sistem lengkap dengan logo `assets/das-logo.jpg`, tabel 9 kolom + 4 sub-kolom *Acceptance Test* `Fisik/Fungsi/SDM/STD`, **Terbilang otomatis**, 10 pasal `PERJANJIAN KERJA` dengan auto-check `Inlab/Onsite`, dan 2 blok tanda tangan), mendukung **2 Mode** (**Full Pre-Filled** & **Blanko Header Tulis Tangan**), toggle tampilkan harga, baris kosong cadangan, buka di tab baru, dan cetak PDF A4. |
| 2026-12-17 | Mengubah pengelompokan & pengurutan utama **`monitoring-po-orders.html`** dan workflow n8n **`Kalibrasi Monitoring PO Orders API`** (`LM7TqApUli29OnVC`, `workflows/kalibrasi-monitoring-po-api.ts` & `json`) dari Master PO menjadi **Master & Sort per `No Order`** (`DAS21,0001`–`DAS21,0036`, selaras dengan konfirmasi aturan ideal `1 No Order = 1 PO`) lengkap dengan dropdown urutan (`No Order A→Z`, `Z→A`, `Nilai Tertinggi`, `Sisa Bayar Tertinggi`) dan chip `No PO` langsung di baris master. |
| 2026-12-17 | Menambahkan simulator & analisis biaya interaktif **`docs/gas-realtime-update-cost-simulation.html`** (*Google Apps Script Real-Time Update Simulation & Cost*): kalkulator kuota `UrlFetch`/runtime/concurrency GAS, perbandingan biaya bulanan 4 arsitektur real-time (GAS `onEdit`, `Drive modifiedTime` Auto-Sync, `Drive files.watch` + Supabase Realtime, dan Web UI First), analisis risiko operasional & ISO 17025, serta snippet `Code.gs` ber-debounce siap salin. |
| 2026-12-16 | Membangun workflow n8n **`Kalibrasi Monitoring PO Orders API`** (`workflows/kalibrasi-monitoring-po-api.ts` + `workflows/json/kalibrasi-monitoring-po-api.json`, published live di n8n lokal `LM7TqApUli29OnVC` pada `GET /webhook/kalibrasi/monitoring/po-orders`) yang membaca tab `DATA ORDER` dari Google Sheet native **`Monitoring Order`** (`15wttY0-IM3178qF9pq8UNIv3orrK40Mw2wa6dO0z5wA`) dan mengelompokkan seluruh baris Order ID di bawah Master Nomor PO, plus halaman standalone **`monitoring-po-orders.html`** (zero-build HTML/CSS/JS) dengan KPI ringkasan, pencarian/filter, accordion Master PO expandable dengan seluruh informasi Order & baris item, Export CSV, dan modal pengaturan sumber Sheet. |
| 2026-12-15 | Membangun versi HTML handover interaktif `docs/shipping-and-e2e-traceability-strategy.html` lengkap dengan menu sidebar kiri (*jump-to-context* + native scrollspy/fallback), drawer mobile, visual diagram alur 4 fase, pohon folder Google Drive, 10 kartu skema PostgreSQL, checklist Go-Live persisten, dan mode cetak PDF. |
| 2026-12-15 | Merancang & menyimpan `docs/SHIPPING_AND_E2E_TRACEABILITY_STRATEGY.md` (strategi shipping multi-lab Managed Single-Tenant + isolasi ISO 17025 §4.2/§7.11, validasi global workflow PO → Order → Kartu Alat → Penerimaan → Email Tiket → Verifikasi Mutu → Shipping & Finance, struktur folder Google Drive 6-tier, dan perluasan skema hybrid menjadi 10 tabel PostgreSQL) serta memperbarui `docs/ARCHITECTURE_STATUS.md`. |
| 2026-12-14 | Menambahkan laporan HTML interaktif `docs/gsheet-usage-bandwidth.html` (*Gsheet Usage Bandwidth*) berisi rincian aktual Read/Write Google Sheets API per 1 IK (26–30 Read, 18 Write, 0 Apps Script), kalkulator simulasi kapasitas teknisi & volume harian, matriks komitmen SLA klien, dan opsi optimasi 5×–10×. |
| 2026-12-14 | Menambahkan tombol dummy demo `Kirim Sertifikat as PDF ke Manager` (`href="#"`) pada Step 3 Side Panel Chrome Extension (`extension/src/sidepanel.html`). |
| 2026-12-14 | Menyederhanakan tampilan hasil Pre-Audit KAN di Chrome Extension (`extension/src/sidepanel.js`) dan workflow Audit Pack (`workflows/kalibrasi-audit-pack.ts` + `workflows/json/kalibrasi-audit-pack.json`): mengganti format persentase `Skor X% (✓/!/✕)` & pembedaan WARN/FAIL menjadi bahasa yang mudah dipahami (`X sesuai · Y perlu koreksi`, badge `SESUAI` vs `PERLU KOREKSI`, dan narasi `Terdapat Y temuan yang perlu dikoreksi`). |
| 2026-12-14 | Menambahkan runbook harian `docs/how-to-run-local.md` untuk menjalankan n8n lokal macOS native (tanpa Docker, memakai Node 24 + `n8n v2.50.9` di `~/.local/n8n`), perintah buka repo di VS Code/`agy`, konfigurasi Chrome Extension ke `localhost:5678`, serta verifikasi live failover end-to-end. |
| 2026-12-14 | Menambahkan paket failover n8n lokal untuk macOS (akibat server Biznet down): panduan `docs/LOCAL_N8N_MAC_SETUP.md`, `docker-compose.local-n8n.yml`, ekspor workflow JSON siap import (`workflows/json/kalibrasi-builder-api.json` & `kalibrasi-audit-pack.json`), dan update Chrome Extension `v0.3.1` dengan izin `localhost:5678` & tunnel. |
| 2026-12-14 | Mengubah orientasi diagram Mermaid Agentic Workflow di `docs/ARCHITECTURE_STATUS.md` menjadi kiri-ke-kanan (`flowchart LR` dengan 4 kolom fase) agar lebih rapi untuk slide presentasi. |
| 2026-12-14 | Menambahkan diagram Mermaid **Agentic Workflow (Hybrid Deterministic + AI Agents)** pada `docs/ARCHITECTURE_STATUS.md` (3 agen: Intake, Hybrid Quality Reviewer, KAN Audit Co-Pilot & Watchdog). |
| 2026-12-14 | Menetapkan standing rule (`AGENTS.md`) untuk auto-update `docs/ARCHITECTURE_STATUS.md` + auto commit/push; merampungkan Tech Stack & Architecture Plan Checkpoint 1–3 (7 tabel Postgres + 4 fase build). |
| 2026-12-12 | Merilis KAN Audit Demo (`v0.3.0`): workflow n8n `XRodax9rhyrDLmBA` (8 guardrail ISO 17025 + KAN Audit Register live), update Chrome Extension `v0.3.0`, playbook `demo-scenario-kan-audit.html`, `blueprint-checkpoint-1-3-audit-ledger.html`, dan `project-specs-and-economics-brief.md`. |
| 2026-12-12 | Merilis `Kalibrasi Sheet Builder API` v2.1 (`Xg09PVRfewKR1HIi`) dengan 100% rumus live Google Sheets (8 tab lengkap, DAG copy/rename order) + Chrome Extension `v0.2.0`. |
