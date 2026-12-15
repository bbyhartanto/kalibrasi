# Strategi Shipping Multi-Lab, Struktur Google Drive & End-to-End Traceable Audit Flow

> **Status:** Architecture & Product Shipping Blueprint (v1.0)  
> **Tanggal:** 2026-12-15  
> **Cakupan:** Multi-Lab Shipping Strategy · Kepatuhan ISO/IEC 17025 (§4.2 & §7.11) · Validasi Global Workflow (PO → Finance) · Struktur Google Drive · Arsitektur Hybrid (Google Sheets + PostgreSQL + n8n + Extension/Web UI)

---

## 1. Strategi Shipping Produk (Multi-Lab & Isolasi Data ISO/IEC 17025)

### 1.1 Model Deployment Bertahap

| Fase | Model Deployment | Arsitektur | Kapan Dipakai |
|---|---|---|---|
| **Fase 1 (Klien 1–10 Lab)** ⭐ *Direkomendasikan* | **Managed Single-Tenant (Dedicated Container per Lab)** | 1 kontainer Docker `n8n` + 1 database PostgreSQL terpisah (atau schema/DB terpisah) + **1 Google Service Account terpisah** per lab (`laba.tempa.dev`, `labb.tempa.dev`). | Paling cepat dijual, isolasi data fisik/logis 100% meyakinkan Manager Mutu & Asesor KAN, dan kuota API Google (`60 req/mnt`) eksklusif per lab. |
| **Fase 2 (> 10–15 Lab)** | **Multi-Tenant SaaS + Dedicated Service Account per Lab** | 1 Backend API + PostgreSQL dengan **Row-Level Security (RLS)** ketat berbasis `tenant_id`, namun tetap mempertahankan **1 Google Service Account per lab**. | Saat jumlah lab sudah besar sehingga operasional 1 codebase lebih efisien, sambil tetap menjaga isolasi Google Drive dan kuota API tiap lab. |
| **Opsi Enterprise / BUMN** | **On-Premise / Self-Hosted VPS Klien** | Paket `docker-compose` yang sama di-deploy di VPS/server milik klien sendiri (mis. Hostinger VPS KVM 1/2 atau server lokal lab). | Klien dengan kebijakan internal ketat yang mewajibkan seluruh database berada di infrastruktur milik mereka. |

### 1.2 Jawaban Kritis: n8n, Google Auth & Distribusi Extension
- **Apakah tiap klien harus host n8n sendiri?** **Tidak wajib.** Vendor mengelola kontainer Docker per lab (*Managed Dedicated*). 1 VPS 8 GB RAM dapat menjalankan 4–6 kontainer lab secara terisolasi.
- **Apakah teknisi klien perlu Google Auth (OAuth)?** **Tidak.** Teknisi cukup memasang Chrome Extension tanpa login Google OAuth (menghindari kewajiban *Google OAuth CASA Tier 2 Security Audit*).
- **Isolasi Akses Google Drive:** Setiap lab dibuatkan **1 Service Account khusus** (gratis di Google Cloud, mis. `bot-lab-a@...`, `bot-lab-b@...`). Admin lab hanya perlu **1× Share Editor** pada 1 folder root Drive milik mereka. Secara teknis di sisi Google Drive sendiri, bot Lab A mustahil membaca file milik Lab B (`403 Forbidden`).
- **Distribusi Chrome Extension:** Publish ke **Chrome Web Store** mode **`Unlisted`** (biaya developer $5 sekali seumur hidup). Klien tinggal klik 1 tautan → *Add to Chrome* (auto-update tanpa kirim ZIP). Di menu `⚙`, admin lab memasukkan **Lab Endpoint URL + `X-Lab-API-Key`**.

### 1.3 Kepatuhan ISO/IEC 17025:2017 (Multi-Lab Compliance)
1. **Klausul 4.2 (*Confidentiality* / Kerahasiaan):**
   - Seluruh file Google Sheets (raw data, analisa, sertifikat) **tetap tinggal di Google Drive milik klien sendiri** — klien memegang kedaulatan penuh dan dapat mencabut akses Service Account kapan saja dalam 1 klik.
   - Isolasi 3 lapis (*Defense-in-Depth*): (1) 1 Service Account per lab, (2) DB/Schema terpisah atau PostgreSQL RLS per `tenant_id`, (3) validasi header `X-Lab-API-Key` + verifikasi bahwa `spreadsheetId` berada di dalam folder root resmi klien (*parent folder check*).
   - Lengkapi kontrak dengan **NDA + Data Processing Agreement (DPA)** (1–2 halaman) sebagai bukti pengendalian penyedia layanan TI eksternal (§4.2 & §6.6).
2. **Klausul 7.11 (*Control of Data & Information Management*):**
   - Karena rumus perhitungan akhir tetap **100% rumus live Google Sheets dari IK tervalidasi milik lab**, validasi software (§7.11.2) cukup dibuktikan dengan **Berita Acara Validasi (UAT)** membandingkan 3 contoh sertifikat manual vs hasil sistem (selisih = `0.000000`), ditandatangani Manager Mutu.
   - Proteksi perubahan tidak sah (§7.11.3): auto-lock/protect tab `worksheet data`, `ANALISA`, `cmc`, `Hal 1`, `Hal 2` setelah disetujui Manager Mutu + hash `SHA-256` pada PDF final + backup harian otomatis PostgreSQL.

### 1.4 Ceklis Onboarding Klien Baru (5 Item — Target Go-Live 3–7 Hari)
1. **Google Drive Klien:** Buat 1 folder root `KALIBRASI_<NAMA_LAB>` → Share Editor ke Service Account khusus lab.
2. **Master Data Awal (1× isi):** Sertifikat standar acuan terbaru & tahun sebelumnya (untuk *drift*), data alat lingkungan (`INLAB`/`ONSITE`), serta daftar teknisi/penyelia + otorisasi IK (§6.2).
3. **Template Resmi Lab per Kode IK:** File Excel/Sheets tervalidasi yang saat ini dipakai lab + format kop surat, logo, nomor akreditasi `LK-xxx-IDN`, dan tanda tangan sertifikat.
4. **Parameter Mutu Internal:** Batas suhu/RH ruang lab, target SLA penerbitan, dan interval re-kalibrasi standar.
5. **Browser Chrome Teknisi:** Install Extension lewat link *Unlisted* + input URL & `X-Lab-API-Key`.

---

## 2. Validasi Global Workflow (Hulu ke Hilir: PO → Finance)

Berikut evaluasi menyeluruh atas asumsi alur kerja global yang diajukan, beserta **5 penyempurnaan kunci** agar alur audit benar-benar *traceable*, bebas *double-entry*, dan selaras dengan praktik nyata laboratorium ISO/IEC 17025.

### 2.1 Validasi Setiap Asumsi Utama

| Asumsi Workflow Anda | Hasil Validasi | Penyempurnaan Arsitektur yang Direkomendasikan |
|---|---|---|
| **1. PO masuk → dipecah jadi Nomor Order (apakah per alat?)** | **Perlu struktur 3-level agar Admin, Teknisi, dan Finance sama-sama rapi.** | Pisahkan menjadi **3 entitas**: **(a) `PO / Order` (`ORD-2026-0142`)** = 1 nomor order per PO klien (memudahkan Finance menerbitkan 1 Invoice per PO & 1 Kaji Ulang §7.1); **(b) `Order Item / Job` (`ORD-2026-0142-01`, `-02`)** = 1 baris per unit alat (**1 Item = 1 QR = 1 Tiket Kerja = 1 Google Sheet = 1 Sertifikat**); **(c) `Kartu Alat / Asset Card` (`customer_instruments`)** = identitas permanen berdasarkan `Pemilik + Merk + Tipe + Serial Number` agar histori kalibrasi lintas-tahun (2025, 2026, 2027) menempel ke alat yang sama! |
| **2. Begitu alat diterima → record kondisi penerimaan & log** | **100% Tepat (Wajib ISO 17025 §7.4).** | Saat alat tiba fisik, bagian Penerimaan scan/buat `Order Item`, isi kondisi fisik (normal/cacat/aksesori lengkap/segel), ambil **foto bukti penerimaan**, dan cetak label QR. Semua log masuk ke `receiving_inspections` + `audit_ledger_events`. |
| **3. Penyelia/Manager pilih IK & tugaskan teknisi → sistem kirim Email Tiket Kerja** | **100% Tepat (Wajib ISO 17025 §6.2).** | Tambahkan **guardrail matriks kompetensi**: dropdown teknisi hanya menandai hijau teknisi yang punya SK aktif untuk IK terpilih. Begitu klik *Assign*, n8n otomatis **membuat Google Sheet kerja + pre-fill header** (`No Order`, `Alat`, `S/N`, `Pemilik`, `IK`, `Teknisi`) lalu mengirim **Email Tiket Kerja** yang langsung berisi tautan ke Google Sheet tersebut. |
| **4. Teknisi isi Google Form & lapor selesai di Extension** | **⚠️ Saran perbaikan: hindari *double-entry* Google Form.** | Karena teknisi sudah mengisi raw data di tab `worksheet data` Google Sheets, **tidak perlu mengisi Google Form lagi untuk data pengukuran**. Teknisi cukup: buka link Sheet dari email → isi `worksheet data` → klik **Pre-Audit Check** & **Generate** di Chrome Extension → klik **1 tombol `Submit ke Manager Mutu`** langsung di Extension. *(Form ringan/web form lebih tepat dipakai oleh petugas Penerimaan/Shipping di HP, bukan oleh teknisi kalibrasi.)* |
| **5. Manager Mutu terima laporan & periksa di Extension → Verified → Cetak & Kirim (Shipping) + Finance siapkan Invoice** | **100% Tepat (Wajib ISO 17025 §7.8.1.1).** | Tambahkan **2 otomasi kunci** saat Manager Mutu klik *Approve*: **(a) Segregation of Duties** (`approver_id ≠ technician_id`); **(b) Auto-Lock + PDF Export + SHA-256** → otomatis memicu 2 jalur paralel: **Notifikasi Shipping** (cetak/kirim sertifikat + alat, catat resi/BAST) dan **Notifikasi Finance** (ringkasan PO, status item selesai `3/3`, nilai tagihan, siap buat Invoice & masuk Buku Laporan). |
| **6. Sistem Hybrid (Google Sheets + PostgreSQL + Web Dashboard/Extension) dengan Ledger & Aggregator PO/Order** | **100% Tepat — Arsitektur Terbaik untuk Lab Indonesia.** | **PostgreSQL** bertindak sebagai *System of Record* & *Aggregator* (menghitung total PO, Order, Item, SLA, status Finance, serta menyimpan *Append-Only Audit Ledger*), sedangkan **Google Sheets** bertindak sebagai *Transparent Calculation Workbench* (rumus live 100% terbuka untuk Asesor KAN). |

---

## 3. End-to-End Traceable Audit Flow (Hulu ke Hilir)

### 3.1 Diagram Alur Kerja Global (Hybrid System)

```mermaid
flowchart LR
    subgraph HULU["1. Intake & Penerimaan (Web UI + Postgres)"]
        direction TB
        PO["PO Masuk (Klien)"] --> ORD["Buat Order (ORD-2026-xxxx)<br/>& Kaji Ulang §7.1"]
        ORD --> SPLIT["Pecah ke Order Items<br/>(1 Item = 1 Unit Alat)"]
        SPLIT --> ASSET["Link / Buat Kartu Alat<br/>(Histori S/N Lintas-Tahun)"]
        ASSET --> RECV["Penerimaan Fisik §7.4<br/>(Kondisi, Foto, Label QR)"]
    end

    subgraph ASSIGN["2. Penugasan & Provisioning (Web UI + n8n)"]
        direction TB
        PICK["Penyelia Pilih IK & Teknisi<br/>(Cek Otorisasi SK §6.2)"] --> PROV["n8n Auto-Create GSheet<br/>+ Pre-fill Header & Standar"]
        PROV --> MAIL["Kirim Email Tiket Kerja<br/>(Link GSheet + Deadline SLA)"]
    end

    subgraph LAB["3. Eksekusi Lab & Verifikasi (GSheet + Extension)"]
        direction TB
        TECH["Teknisi Isi worksheet data<br/>(Google Sheets)"] --> PRE["Pre-Audit 8 Guardrail<br/>(Chrome Extension)"]
        PRE -->|"Perlu Koreksi"| TECH
        PRE -->|"Lolos 8/8"| GEN["Generate ANALISA, CMC, Hal 1/2<br/>+ Submit ke Manager Mutu"]
        GEN --> QA["Manager Mutu Verifikasi<br/>di Extension (§7.8.1.1)"]
        QA -->|"Revisi"| TECH
        QA -->|"Verified / Approved"| LOCK["n8n Lock Sheet + Export PDF<br/>+ Hash SHA-256"]
    end

    subgraph HILIR["4. Shipping, Finance & Audit Ledger"]
        direction TB
        SHIP["Bagian Shipping / Admin<br/>Cetak & Kirim Sertifikat + BAST"]
        FIN["Bagian Finance<br/>Rekap Buku & Terbitkan Invoice"]
        LEDGER[("PostgreSQL Ledger & Aggregator<br/>(PO, Order, Item, Asset, Event, Invoice)")]
        DASH["Dashboard Manajemen &<br/>KAN Vertical Audit (<10 dtk)"]
    end

    RECV --> PICK
    MAIL --> TECH
    LOCK --> SHIP
    LOCK --> FIN

    ORD -.->|"ORDER_CREATED"| LEDGER
    RECV -.->|"ITEM_RECEIVED"| LEDGER
    PICK -.->|"WORK_ASSIGNED"| LEDGER
    GEN -.->|"SUBMITTED_QA"| LEDGER
    LOCK -.->|"CERT_APPROVED"| LEDGER
    SHIP -.->|"SHIPPED / DELIVERED"| LEDGER
    FIN -.->|"INVOICED / PAID"| LEDGER
    LEDGER --> DASH
```

### 3.2 State Machine Per `Order Item` (Jejak Status Audit)
Setiap 1 unit alat (`calibration_order_items`) bergerak melalui state deterministik berikut — setiap transisi wajib menulis 1 baris *immutable* ke `audit_ledger_events`:

1. `ORDER_CREATED` — PO dicatat, Kaji Ulang §7.1 lulus, item terhubung ke `instrument_id` (Kartu Alat).
2. `RECEIVED` — Alat diterima fisik, kondisi & foto penerimaan tercatat (§7.4).
3. `ASSIGNED` — Penyelia menetapkan IK & Teknisi berotorisasi (§6.2), Google Sheet terbuat, email tiket terkirim.
4. `IN_PROGRESS` — Teknisi mulai mengisi raw data di Google Sheet.
5. `PRE_AUDIT_PASSED` — Seluruh 8 guardrail ISO 17025 lulus (`8/8 sesuai`).
6. `SUBMITTED_FOR_QA` — Teknisi mengirim laporan selesai via tombol di Chrome Extension; notifikasi masuk ke Manager Mutu.
7. `REVISION_REQUIRED` *(opsional loop)* — Manager Mutu menolak dengan catatan koreksi; kembali ke teknisi.
8. `CERT_APPROVED` — Manager Mutu menyetujui (*Segregation of Duties*), Sheet dikunci (*Read-Only*), PDF final ter-export + tersimpan dengan hash `SHA-256`.
9. `SHIPPED` → `DELIVERED` — Bagian Shipping mencetak/mengirim sertifikat & alat, melampirkan nomor resi / BAST.
10. `INVOICED` → `PAID` *(level PO/Order)* — Finance menerima trigger pekerjaan selesai, mencatat ke buku laporan, menerbitkan invoice, dan menandai lunas.

---

## 4. Anjuran Struktur Folder Google Drive (Per Lab)

Desain ini menjaga seluruh file rapi berdasarkan **tahap siklus hidup** dan **partisi tahun/bulan** agar mudah diaudit KAN, cepat dicari manusia, dan aman dari penumpukan ribuan file di 1 folder.

```text
📁 KALIBRASI_<NAMA_LAB>/                         ← 1 Folder Root (di-Share Editor ke Service Account khusus lab)
│
├── 📁 00_MASTER_REFERENCE/                      ← Proteksi ketat: hanya Manager Mutu & Service Account
│   ├── 📊 Master_Reference_Kalibrasi            ← Single source of truth (Standar Massa, Titik, MPE, Alat Lingkungan)
│   └── 📁 Sertifikat_Standar_Acuan_PDF/         ← Arsip PDF sertifikat kalibrasi anak timbang/alat acuan dari SNSU/KAN
│       ├── 📁 2025/
│       └── 📁 2026/
│
├── 📁 01_TEMPLATES_IK/                          ← Proteksi Read-Only bagi teknisi; sumber copy otomatis oleh n8n
│   ├── 📊 IK_DAS_MS01_Timbangan_10-100g
│   ├── 📊 IK_DAS_MS02_Timbangan_500g
│   └── 📊 IK_DAS_SH01_Termometer_Digital
│
├── 📁 02_PO_DAN_PENERIMAAN/                     ← Bukti Hulu (CP1 & CP2) — dikelompokkan per Tahun / Order
│   └── 📁 2026/
│       └── 📁 ORD-2026-0142_PT-Farma-Medika/
│           ├── 📄 PO_FM-2026-088.pdf
│           ├── 📷 Terima_ORD-2026-0142-01_SN9042.jpg
│           └── 📄 Tanda_Terima_Alat_ORD-2026-0142.pdf
│
├── 📁 03_WORKSHEET_KALIBRASI/                   ← Area Kerja Teknisi (dipisah Tahun/Bulan agar tidak berat)
│   └── 📁 2026/
│       └── 📁 03_Maret/
│           ├── 📊 ORD-2026-0142-01_SERT-2026-0142-01_Sartorius_SN9042
│           └── 📊 ORD-2026-0142-02_SERT-2026-0142-02_Mettler_SN881
│
├── 📁 04_SERTIFIKAT_FINAL_PDF/                  ← Output Resmi (Auto-generated oleh n8n saat Manager Mutu Approve)
│   └── 📁 2026/
│       └── 📁 03_Maret/
│           ├── 📄 SERT-2026-0142-01_PT-Farma-Medika_VERIFIED.pdf
│           └── 📄 SERT-2026-0142-02_PT-Farma-Medika_VERIFIED.pdf
│
└── 📁 05_SHIPPING_DAN_FINANCE/                  ← Bukti Hilir (BAST, Resi, Invoice, Buku Rekap Export)
    └── 📁 2026/
        └── 📁 ORD-2026-0142_PT-Farma-Medika/
            ├── 📄 BAST_Resi_ORD-2026-0142.pdf
            └── 📄 INV-2026-0142_PT-Farma-Medika.pdf
```

### Konvensi Penamaan Wajib (Agar *Human-Readable* & *Machine-Traceable*)
- **Folder Order:** `ORD-<TAHUN>-<4DIGIT>_<Nama-Klien-Singkat>` → contoh `ORD-2026-0142_PT-Farma-Medika`
- **File Worksheet GSheet:** `<ORDER_ITEM_CODE>_<NO_SERTIFIKAT>_<Merk>_<SN>` → contoh `ORD-2026-0142-01_SERT-2026-0142-01_Sartorius_SN9042`
- **File Sertifikat PDF Final:** `<NO_SERTIFIKAT>_<Nama-Klien>_VERIFIED.pdf`
- **Aturan Emas:** Seluruh `drive_file_id` & `drive_folder_id` disimpan di tabel PostgreSQL (`item_evidences` & `calibration_order_items`). Jadi meskipun suatu saat file dipindah folder, tautan telusur vertikal di Dashboard **tidak pernah putus**.

---

## 5. Arsitektur Data Hybrid: Pembagian Peran & Skema PostgreSQL

### 5.1 Pembagian Tanggung Jawab (Clean Separation of Concerns)

| Lapisan | Peran Utama | Yang Disimpan di Sini |
|---|---|---|
| **Google Sheets** | *Transparent Metrology Workbench* | Raw data penimbangan (`worksheet data`), rumus live (`ANALISA`, `cmc`, `koreksi suhu ruang`), layout cetak sertifikat (`Hal 1`, `Hal 2`), dan *Master Reference*. |
| **PostgreSQL (Supabase / VPS)** | *System of Record, Aggregator & Immutable Ledger* | Master PO, Order, Item, Kartu Alat (histori lintas-tahun), Penerimaan, Penugasan, Otorisasi Teknisi, Ringkasan Hasil Kalibrasi, Shipping, Invoice Finance, dan *Append-Only Audit Ledger*. |
| **n8n** | *Automation & Integration Orchestrator* | Provisioning folder/sheet Drive, Pre-Audit Engine, Generate 8 Tab, Email Tiket Kerja, Lock Sheet + Export PDF + SHA-256, dan notifikasi ke QA/Shipping/Finance. |
| **Chrome Extension** | *In-Sheet Operator & QA Tool* | Dipakai **Teknisi** (Step 1–3, Pre-Audit, Submit) dan **Manager Mutu** (Review cepat & tombol Verify/Approve langsung di samping Google Sheet). |
| **Web Dashboard (Next.js)** | *Management, Operational & Audit Portal* | Dipakai **Admin CS** (PO/Order), **Penerimaan** (Foto + QR), **Penyelia** (Assign IK & Teknisi), **Shipping**, **Finance** (Buku Rekap & Invoice), dan **Asesor KAN** (Audit Register & Telusur Vertikal). |

### 5.2 Skema Database Inti PostgreSQL (10 Tabel)

1. **`calibration_orders` (Header PO & Order)**
   - `id`, `order_no` (`ORD-2026-0142`), `po_number`, `po_date`, `customer_name`, `customer_address`, `contact_email`, `contract_review_ok` (§7.1), `sla_due_date`, `po_file_id`, `total_items`, `order_status`, `created_by`, `created_at`.
2. **`customer_instruments` (Kartu Alat / Asset Registry Permanen)**
   - `id`, `asset_code` (`AST-000182`), `customer_name`, `instrument_name`, `brand`, `model_type`, `serial_number`, `capacity_range`, `unit`, `resolution`, `default_ik_code`, `last_calibrated_at`, `next_due_date`, `notes`.
   - *Unique key:* `(customer_name, brand, serial_number)` → seluruh riwayat order lintas tahun mengacu ke `instrument_id` ini.
3. **`calibration_order_items` (Unit Kerja / Job — 1 Baris = 1 Alat = 1 Sheet = 1 Sertifikat)**
   - `id`, `order_id` (FK), `instrument_id` (FK Kartu Alat), `item_code` (`ORD-2026-0142-01`), `qr_code`, `certificate_no`, `ik_code`, `assigned_technician_id`, `assigned_by`, `spreadsheet_id`, `spreadsheet_url`, `final_pdf_file_id`, `final_pdf_sha256`, `status` (state machine 10 status), `pre_audit_status`, `approved_by`, `approved_at`, `created_at`.
4. **`receiving_inspections` (Log Penerimaan Alat — §7.4)**
   - `id`, `order_item_id` (FK), `received_at`, `received_by`, `physical_condition` (`GOOD` / `MINOR_DEFECT` / `DAMAGED`), `accessories_list`, `seal_intact`, `condition_notes`, `photo_file_id`, `photo_sha256`.
5. **`calibration_results_summary` (Copy Data Hasil Metrologi dari GSheet untuk Aggregator & KAN Register)**
   - `order_item_id` (PK/FK), `standard_no_inv`, `suhu_rata2_c`, `rh_rata2_pct`, `tekanan_mmhg`, `stdev_max_g`, `eccentricity_max_diff_g`, `max_u95_mg`, `limit_of_performance_g`, `reading_points_json`, `repeatability_json`, `eccentricity_json`, `synced_at`.
6. **`personnel_authorizations` (Matriks Kompetensi — §6.2)**
   - `id`, `user_id`, `full_name`, `email`, `role` (`ADMIN`, `RECEIVING`, `SUPERVISOR`, `TECHNICIAN`, `QUALITY_MANAGER`, `SHIPPING`, `FINANCE`), `ik_code`, `auth_level` (`AUTHORIZED`, `TRAINEE`, `APPROVER`), `valid_until`, `sk_file_id`.
7. **`item_evidences` (Indeks Semua Lampiran & Hash SHA-256)**
   - `id`, `order_id`, `order_item_id`, `evidence_type` (`PO_PDF`, `RECEIVING_PHOTO`, `WORKSHEET_GSHEET`, `FINAL_CERT_PDF`, `SHIPPING_BAST`, `INVOICE_PDF`), `drive_file_id`, `sha256_hash`, `uploaded_by`, `created_at`.
8. **`shipments` (Log Pengiriman Sertifikat & Alat)**
   - `id`, `order_id`, `order_item_id`, `delivery_method` (`KURIR_INTERNAL`, `EKSPEDISI`, `AMBIL_SENDIRI`, `SOFTCOPY_EMAIL`), `tracking_no`, `recipient_name`, `shipped_at`, `delivered_at`, `bast_file_id`, `handled_by`.
9. **`finance_invoices` (Buku Laporan & Penagihan Finance)**
   - `id`, `order_id` (FK), `invoice_no`, `po_number`, `subtotal`, `tax_ppn`, `total_amount`, `billing_status` (`READY_TO_BILL`, `INVOICED`, `PAID`), `invoiced_at`, `paid_at`, `invoice_file_id`, `bookkeeping_ref`, `handled_by`.
10. **`audit_ledger_events` *(APPEND-ONLY / IMMUTABLE — ALCOA+)* **
    - `id`, `event_time`, `order_id`, `order_item_id`, `instrument_id`, `event_type`, `actor_id`, `actor_role`, `payload_json`, `prev_hash`, `event_hash`.
    - Dilindungi PostgreSQL trigger `BEFORE UPDATE OR DELETE → RAISE EXCEPTION` sehingga jejak audit tidak dapat diubah/dihapus siapa pun.

### 5.3 Cara Tracing Data Hulu ke Hilir (Vertical & Horizontal Traceability)
Dari **1 kunci apa pun** (`PO Number`, `Order No`, `No Sertifikat`, `Serial Number Alat`, atau `Nama Klien`), Dashboard langsung menampilkan rantai bukti utuh:

```text
PO-FM-2026-088 (PDF PO)
 └─► ORD-2026-0142 (Kaji Ulang §7.1 · SLA 5 hari)
      ├─► ORD-2026-0142-01 ──► Kartu Alat AST-000182 (Sartorius S/N 9042 · Histori 2024, 2025, 2026)
      │     ├─► Penerimaan §7.4 (Foto + Kondisi + QR)
      │     ├─► Penugasan §6.2 (IK DAS MS01 · TEK-01 · SK Aktif · Email Tiket)
      │     ├─► Google Sheet Live (worksheet data + STD 2023/2025 + ANALISA + cmc + Hal 1/2)
      │     ├─► Pre-Audit Log (8/8 Sesuai)
      │     ├─► Verifikasi Manager Mutu §7.8 (Approved ≠ Teknisi · Sheet Locked)
      │     ├─► Sertifikat Final PDF (SERT-2026-0142-01 · SHA-256 Verified)
      │     └─► Shipping (Resi/BAST · Delivered)
      └─► Finance Invoice INV-2026-0142 (Ready → Invoiced → Paid · Rekap Buku Laporan)
```

---

## 6. Checklist Pengamanan Produksi Sebelum Go-Live Klien Pertama

1. **Auth Extension (`X-Lab-API-Key`):** Semua endpoint webhook n8n wajib memverifikasi header token khusus lab + identitas user (teknisi vs Manager Mutu).
2. **Drive Parent-Folder Guard:** n8n memverifikasi via Drive API bahwa `spreadsheetId` target benar-benar berada di dalam pohon folder `KALIBRASI_<NAMA_LAB>` sebelum melakukan aksi apa pun.
3. **Migrasi DB dari SQLite ke PostgreSQL:** Pindahkan pembukuan dari n8n Data Tables (SQLite lokal) ke PostgreSQL + trigger *immutable ledger* + backup harian terenkripsi.
4. **Auto-Lock & PDF Export:** Aktifkan endpoint `POST /kalibrasi/audit/approve` yang mengunci tab Sheet (*Protected Ranges*), mengekspor `Hal 1` & `Hal 2` ke PDF di `04_SERTIFIKAT_FINAL_PDF/`, menghitung `SHA-256`, dan memicu notifikasi paralel ke Shipping & Finance.
5. **Berita Acara Validasi (§7.11) + NDA/DPA (§4.2):** Siapkan paket dokumen legal & validasi UAT siap tanda tangan untuk onboarding tiap lab baru.
