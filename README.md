# n8n Kalibrasi — Sheet Builder & Metrology Automation

Sistem eksperimen otomasi kalibrasi **Timbangan Digital (`IK DAS MS01`)** berbasis **Chrome Side Panel Extension + n8n Webhook Backend + Google Sheets + n8n Data Tables**.

Teknisi cukup membuka **Google Sheet kosong baru** di folder Drive **`KALIBRASI`**, lalu menggunakan Side Panel Chrome Extension untuk membentuk lembar kerja langkah-demi-langkah (*one-click*):

1. **Step 1 — Create New Worksheet Data:** Membuat tab `worksheet data` kosong siap isi (disalin dari template resmi tanpa menyentuh rumus atau layout).
2. **Step 2 — Create Reference & Koreksi Suhu Ruang:** Membuat tab **`STD Sertifikat 2023`**, **`STD Sertifikat 2025`**, dan **`koreksi suhu ruang`** dengan format asli yang tersinkron *live* dari **`Master Reference Kalibrasi`**.
3. **Step 3 — Generate Analisa, CMC & Sertifikat (100% Rumus Live Google Sheets) + Bukukan:** Setelah `worksheet data` diisi, n8n memasang rumus keping standar otomatis (`AF27:AJ36` & `AH23:AH32`), membuat tab **`ANALISA`**, **`cmc`** (format asli 10 blok, 549 baris), **`Hal 1`**, dan **`Hal 2`** (termasuk perbaikan `Hal 2!W46 =ANALISA!X36`) dalam urutan dependensi (*DAG order*), sekaligus membukukan permanen ke **4 n8n Data Tables**.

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
│   └── kalibrasi-builder-api.ts      # Backend API 4-route untuk Chrome Extension
└── docs/                             # Dokumentasi arsitektur & validasi metrologi
    ├── timbangan-digital-workflow.md
    └── timbangan-digital-workflow.html
```

---

## Resource & Workflow n8n Terkait

| Komponen | Nama | Link / ID |
|---|---|---|
| **n8n Builder API (Live)** | `Kalibrasi Sheet Builder API (Chrome Extension)` | [Buka di n8n](https://n8n.tempa.dev/workflow/Xg09PVRfewKR1HIi) (`Xg09PVRfewKR1HIi`) |
| **n8n Batch Sync Workflow** | `Timbangan Digital Workflow (Generative Loop)` | [Buka di n8n](https://n8n.tempa.dev/workflow/5IbDJYX9eThP9YUZ) (`5IbDJYX9eThP9YUZ`) |
| **Folder Drive Target** | `KALIBRASI` | [Buka Folder Drive](https://drive.google.com/drive/folders/1eg0sQ88ZaPKejhIbJ6c-It8EjlASyzTm) |
| **Master Reference Sheet** | `Master Reference Kalibrasi` | [Buka Google Sheet](https://docs.google.com/spreadsheets/d/14VoZHWdxZ0hXiTOdL6Mgd-1LPR4-dWtUj0CuIsrP874/edit) |
| **Template Sumber** | `1. Timbangan Digital 10 - 100 g` | [Buka Google Sheet](https://docs.google.com/spreadsheets/d/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/edit) |

### Endpoint Webhook n8n (Base URL: `https://n8n.tempa.dev/webhook/kalibrasi/builder`)

- `POST /inspect` — Cek akses Service Account, deteksi tab aktif, dan muat katalog standar dari `Master Reference Kalibrasi`.
- `POST /worksheet` — Copy tab `worksheet data` dari template lalu mengosongkan sel input sampel.
- `POST /reference` — Membuat tab `Reference Data <tahun>` dari `Master Reference Kalibrasi`.
- `POST /generate` — Menghitung metrologi (`IK DAS MS01`), membuat `ANALISA`, `CMC Summary`, `Hal 1`, `Hal 2`, dan *upsert* ke 4 n8n Data Tables (`kalibrasi_job`, `kalibrasi_repeatability`, `kalibrasi_reading_error`, `kalibrasi_eccentricity`).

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
