# n8n Kalibrasi — Sheet Builder & Metrology Automation

Sistem eksperimen otomasi kalibrasi **Timbangan Digital (`IK DAS MS01`)** berbasis **Chrome Side Panel Extension + n8n Webhook Backend + Google Sheets + n8n Data Tables**.

Teknisi cukup membuka **Google Sheet kosong baru** di folder Drive **`KALIBRASI`**, lalu menggunakan Side Panel Chrome Extension untuk membentuk lembar kerja langkah-demi-langkah (*one-click*):

1. **Step 1 — Create New Worksheet Data:** Membuat tab `worksheet data` kosong siap isi (disalin dari template resmi tanpa menyentuh rumus atau layout).
2. **Step 2 — Create Reference & Koreksi Suhu Ruang:** Membuat tab **`STD Sertifikat 2023`**, **`STD Sertifikat 2025`**, dan **`koreksi suhu ruang`** dengan format asli yang tersinkron *live* dari **`Master Reference Kalibrasi`**.
3. **Pre-Audit Check (KAN / ISO/IEC 17025):** Menjalankan **8 guardrail deterministik** (kelengkapan identitas §7.8, urutan tanggal & SLA §7.1, masa berlaku standar §6.5, kondisi lingkungan §6.3, integritas repeatability, deteksi outlier reading error §7.5, lantai CMC §7.6, dan eccentricity 5 posisi) sebelum sertifikat diterbitkan.
4. **Step 3 — Generate Analisa, CMC & Sertifikat (100% Rumus Live Google Sheets) + Bukukan:** Setelah `worksheet data` diisi, n8n memasang rumus keping standar otomatis (`AF27:AJ36` & `AH23:AH32`), membuat tab **`ANALISA`**, **`cmc`** (format asli 10 blok, 549 baris), **`Hal 1`**, dan **`Hal 2`** (termasuk perbaikan `Hal 2!W46 =ANALISA!X36`) dalam urutan dependensi (*DAG order*), sekaligus membukukan permanen ke **4 n8n Data Tables**.
5. **KAN Audit Register & Telusur Vertikal (1-Klik):** Dashboard HTML interaktif yang menampilkan **Radar Masa Berlaku Standar**, buku register sertifikat siap *search* & *Export CSV*, serta modal **Vertical Audit Pack** dengan tautan langsung ke Google Sheet asli.

---

## Struktur Repositori

```text
n8n-kalibrasi/
├── .gitignore                        # Menjaga file key Service Account (*.json) agar tidak ter-commit
├── README.md                         # Panduan utama proyek ini
├── extension/                        # Chrome Extension (Manifest V3, zero-build)
│   ├── manifest.json
│   ├── icons/                        # Ikon extension (16, 48, 128 px)
│   ├── src/
│   │   ├── background.js             # Service worker Side Panel & listener pergantian tab
│   │   ├── api.js                    # Client Webhook n8n & pengaturan URL
│   │   ├── sidepanel.html            # UI 3-step builder
│   │   ├── sidepanel.css             # Styling Side Panel
│   │   └── sidepanel.js              # State, deteksi Google Sheet aktif, & interaksi API
│   └── README.md                     # Panduan instalasi Chrome (Load Unpacked)
├── workflows/                        # Source n8n Workflow SDK (version-controlled)
│   ├── kalibrasi-builder-api.ts      # Backend API 4-route untuk Chrome Extension
│   ├── kalibrasi-audit-pack.ts       # Companion KAN Pre-Audit API & Audit Register Dashboard
│   └── audit-register-template.html  # Template HTML KAN Audit Register & Vertical Audit Pack
└── docs/                             # Dokumentasi arsitektur, validasi & skenario demo
    ├── demo-scenario-kan-audit.html  # Playbook interaktif skenario demo live KAN Audit (4-5 menit)
    ├── timbangan-digital-workflow.md
    └── timbangan-digital-workflow.html
```

---

## Resource & Workflow n8n Terkait

| Komponen | Nama | Link / ID |
|---|---|---|
| **n8n Builder API (Live)** | `Kalibrasi Sheet Builder API (Chrome Extension)` | [Buka di n8n](https://n8n.tempa.dev/workflow/Xg09PVRfewKR1HIi) (`Xg09PVRfewKR1HIi`) |
| **n8n KAN Audit Pack (Live)** | `Kalibrasi KAN Pre-Audit & Register Dashboard` | [Buka di n8n](https://n8n.tempa.dev/workflow/XRodax9rhyrDLmBA) (`XRodax9rhyrDLmBA`) |
| **KAN Audit Register (Live UI)** | Dashboard 1-Halaman & Telusur Vertikal | [Buka Audit Register](https://n8n.tempa.dev/webhook/kalibrasi/audit/register) |
| **n8n Batch Sync Workflow** | `Timbangan Digital Workflow (Generative Loop)` | [Buka di n8n](https://n8n.tempa.dev/workflow/5IbDJYX9eThP9YUZ) (`5IbDJYX9eThP9YUZ`) |
| **Folder Drive Target** | `KALIBRASI` | [Buka Folder Drive](https://drive.google.com/drive/folders/1eg0sQ88ZaPKejhIbJ6c-It8EjlASyzTm) |
| **Master Reference Sheet** | `Master Reference Kalibrasi` | [Buka Google Sheet](https://docs.google.com/spreadsheets/d/14VoZHWdxZ0hXiTOdL6Mgd-1LPR4-dWtUj0CuIsrP874/edit) |
| **Template Sumber** | `1. Timbangan Digital 10 - 100 g` | [Buka Google Sheet](https://docs.google.com/spreadsheets/d/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/edit) |

### Endpoint Webhook n8n

#### 1. Builder API (`https://n8n.tempa.dev/webhook/kalibrasi/builder`)
- `POST /inspect` — Cek akses Service Account, deteksi tab aktif, dan muat katalog standar dari `Master Reference Kalibrasi`.
- `POST /worksheet` — Copy tab `worksheet data` dari template lalu mengosongkan sel input sampel.
- `POST /reference` — Copy & sinkron live tab `STD Sertifikat 2023`, `STD Sertifikat 2025`, dan `koreksi suhu ruang` dari `Master Reference Kalibrasi`.
- `POST /generate` — Memasang rumus keping standar otomatis, menyalin `ANALISA`, `cmc` (10 blok, 549 baris), `Hal 1`, `Hal 2` dalam urutan DAG (100% rumus live Google Sheets), dan *upsert* ke 4 n8n Data Tables (`kalibrasi_job`, `kalibrasi_repeatability`, `kalibrasi_reading_error`, `kalibrasi_eccentricity`).

#### 2. KAN Pre-Audit & Register (`https://n8n.tempa.dev/webhook/kalibrasi/audit`)
- `POST /check` — Menjalankan 8 cek pra-audit ISO/IEC 17025 & `IK DAS MS01` pada `worksheet data` aktif dan mengembalikan `verdict` (`PASS` / `WARNING` / `REJECT`), skor, dan saran perbaikan.
- `GET /register` — Menyajikan halaman HTML interaktif **KAN Audit Register & Vertical Audit Pack** (Radar Masa Berlaku Standar, pencarian register 1 tahun, Export CSV, dan modal Telusur Vertikal).

### Playbook Demo Live
Buka [`docs/demo-scenario-kan-audit.html`](docs/demo-scenario-kan-audit.html) langsung di browser untuk mengikuti skenario demo 3 babak (4–5 menit) lengkap dengan *copyable test inputs*, *checklist* persiapan, dan *cheatsheet* Q&A Asesor KAN.

---

## Prasyarat Setup (Sekali Saja)

### 1. Aktifkan Scope HTTP Request di Credential n8n
Karena backend menggunakan Google Sheets API (`copyTo` & `batchUpdate`) lewat node **HTTP Request** dengan credential **`Google Service Account account`**:
1. Buka n8n → **Credentials** → **`Google Service Account account`** (`1AFOWeD24g4FkCgQ`).
2. Aktifkan toggle **Set up for use in HTTP Request node** → **ON**.
3. Pada kolom **Scope(s)**, isi:
   ```text
   https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive
   ```
4. Klik **Save**.

### 2. Pasang Chrome Extension (Load Unpacked)
Lihat panduan singkat di [`extension/README.md`](extension/README.md).

---

## Keamanan Repositori

File key Google Service Account lokal (mis. `scenic-flux-*.json`) sudah dikecualikan di `.gitignore`. **Jangan pernah** men-commit file JSON kunci Service Account ke GitHub.
