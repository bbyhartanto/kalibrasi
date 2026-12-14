# Panduan Failover: Menjalankan n8n Kalibrasi Secara Lokal di Mac

> **Konteks:** Dibuat sebagai panduan cepat (*failover*) untuk menjalankan backend **n8n Kalibrasi** secara lokal di **macOS** saat server Biznet (`https://n8n.tempa.dev`) sedang *down*, sehingga demo Chrome Extension & KAN Audit Register tetap berjalan 100% normal.

---

## Ringkasan Cepat (Estimasi 5–10 Menit)

1. Clone repo GitHub ini di Mac.
2. Jalankan n8n lokal di port `5678` (via **Docker** atau **Node.js `npx`**).
3. Salin file kunci **Google Service Account** (`scenic-flux-*.json`) secara manual (AirDrop/USB — **JANGAN lewat Git**) lalu buat credential di n8n.
4. Buat **4 n8n Data Tables** (kolom lengkap di bawah).
5. Import 2 file workflow JSON siap pakai (`workflows/json/*.json`), sambungkan credential & Data Tables, lalu **Publish/Activate**.
6. Arahkan Chrome Extension (`⚙ Pengaturan`) ke `http://localhost:5678/webhook/kalibrasi/builder`.

---

## Langkah 1 — Clone Repo & Jalankan n8n di Mac

```bash
git clone https://github.com/bbyhartanto/kalibrasi.git
cd kalibrasi
```

Pilih salah satu cara menjalankan n8n di Mac:

### Opsi A — Docker Desktop / OrbStack *(Direkomendasikan — paling stabil & selalu versi terbaru)*
```bash
docker compose -f docker-compose.local-n8n.yml up -d
```
Cek log:
```bash
docker logs -f n8n-kalibrasi-local
```
Untuk menghentikan nanti:
```bash
docker compose -f docker-compose.local-n8n.yml down
```

### Opsi B — Tanpa Docker (Node.js ≥ 20 via Homebrew)
```bash
# Jika belum ada Node.js:
brew install node@22

# Jalankan n8n lokal:
GENERIC_TIMEZONE=Asia/Jakarta \
TZ=Asia/Jakarta \
WEBHOOK_URL=http://localhost:5678/ \
N8N_SECURE_COOKIE=false \
npx n8n@latest start
```

Setelah jalan, buka browser di Mac: **[http://localhost:5678](http://localhost:5678)** lalu buat akun owner lokal (bebas untuk local).

---

## Langkah 2 — Setup Credential Google Service Account (WAJIB)

> **Peringatan Keamanan:** File `scenic-flux-289903-*.json` sengaja tidak ada di GitHub (`.gitignore`). Transfer file JSON tersebut dari PC Windows Anda ke Mac lewat **AirDrop / USB / private transfer** saja.

Di n8n lokal (`http://localhost:5678`):
1. Buka **Credentials** → **Add Credential** → cari **Google Service Account API** (`googleApi`).
2. Beri nama persis: **`Google Service Account account`**.
3. Isi dari file `scenic-flux-*.json`:
   - **Service Account Email:** `n8n-tempa@scenic-flux-289903.iam.gserviceaccount.com`
   - **Private Key:** salin isi field `"private_key"` (termasuk `-----BEGIN PRIVATE KEY-----` sampai `-----END PRIVATE KEY-----`; jika masih ada `\n` literal, ubah menjadi baris baru atau paste langsung sesuai tampilan n8n).
4. **SANGAT PENTING (Agar HTTP Request ke Google Sheets API tidak 403):**
   - Aktifkan toggle **Set up for use in HTTP Request node** → **ON**.
   - Pada kolom **Scope(s)**, isi persis:
     ```text
     https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive
     ```
5. Klik **Save**.

---

## Langkah 3 — Buat 4 n8n Data Tables

Di sidebar kiri n8n lokal, buka menu **Data tables** lalu buat 4 tabel berikut (nama tabel & nama kolom harus persis, tipe data bisa `String` / `Number`):

### 1. `kalibrasi_job`
| Kolom | Tipe |
|---|---|
| `job_key` | String |
| `source_spreadsheet_id` | String |
| `source_spreadsheet_name` | String |
| `no_order` | String |
| `no_sertifikat` | String |
| `nama_alat` | String |
| `merk` | String |
| `type_alat` | String |
| `serial_nomor` | String |
| `rentang_ukur` | Number |
| `satuan_ukur` | String |
| `resolusi` | Number |
| `tanggal_terima` | String |
| `tanggal_kalibrasi` | String |
| `tanggal_terbit` | String |
| `identitas_pemilik` | String |
| `alamat` | String |
| `lokasi_kalibrasi` | String |
| `prosedur_acuan` | String |
| `id_teknisi` | String |
| `standar_no_inv` | String |
| `standar_nama` | String |
| `standar_serial` | String |
| `suhu_awal_c` | Number |
| `suhu_akhir_c` | Number |
| `suhu_rata2_c` | Number |
| `rh_awal_pct` | Number |
| `rh_akhir_pct` | Number |
| `rh_rata2_pct` | Number |
| `tekanan_udara_mmhg` | Number |
| `pre_cal_nominal_g` | Number |
| `pre_cal_penunjukan_g` | Number |
| `pre_cal_koreksi_g` | Number |
| `stdev_max_g` | Number |
| `eccentricity_nominal_g` | Number |
| `eccentricity_max_diff_g` | Number |
| `limit_of_performance_g` | Number |
| `synced_at` | String |

### 2. `kalibrasi_repeatability`
`record_key` (String), `job_key` (String), `nominal_g` (Number), `satuan` (String), `urutan` (Number), `nilai_z` (Number), `nilai_m` (Number), `selisih_m_z` (Number).

### 3. `kalibrasi_reading_error`
`record_key` (String), `job_key` (String), `nominal_g` (Number), `kombinasi_standar` (String), `koreksi_standar_g` (Number), `u_standar_2025_mg` (Number), `u_standar_2023_mg` (Number), `drift_mg` (Number), `z1` (Number), `m1` (Number), `z2` (Number), `diff_r1_z1` (Number), `koreksi_alat_g` (Number), `pembacaan_terkoreksi_g` (Number), `u95_mg` (Number).

### 4. `kalibrasi_eccentricity`
`job_key` (String), `nominal_g` (Number), `tengah` (Number), `depan_kiri` (Number), `belakang_kiri` (Number), `belakang_kanan` (Number), `depan_kanan` (Number), `perbedaan_maks` (Number).

---

## Langkah 4 — Import 2 Workflow JSON Siap Pakai

Repo ini sudah menyediakan file **n8n Workflow JSON** standar (hasil ekspor dari source SDK `.ts`) di folder `workflows/json/`:
1. `workflows/json/kalibrasi-builder-api.json` *(64 node — 4 route Builder API)*
2. `workflows/json/kalibrasi-audit-pack.json` *(15 node — Pre-Audit Check & KAN Audit Register)*

Untuk **masing-masing file**:
1. Di n8n lokal, klik **Create Workflow** → klik menu titik tiga (`⋯`) di kanan atas → **Import from File...** → pilih file JSON di atas.
2. **Re-bind Credential:** Cek node Google Sheets / HTTP Request — jika bertanda kuning/merah, pilih credential **`Google Service Account account`** yang baru Anda buat di Langkah 2.
3. **Re-bind Data Tables (4 node di masing-masing workflow):** Karena ID Data Table lokal baru, buka 4 node Data Table lalu pilih ulang tabelnya dari dropdown (`kalibrasi_job`, `kalibrasi_repeatability`, `kalibrasi_reading_error`, `kalibrasi_eccentricity`).
4. Klik **Save**, lalu klik **Publish / Activate** (toggle ON).

---

## Langkah 5 — Arahkan Chrome Extension ke n8n Lokal Mac

1. Buka `chrome://extensions` di Chrome Mac → nyalakan **Developer mode** → **Load unpacked** → pilih folder `kalibrasi/extension/` *(pastikan versi `v0.3.1` agar izin `http://localhost:5678/*` aktif)*.
2. Buka Google Sheet di folder **`KALIBRASI`**, lalu buka Side Panel **Kalibrasi Builder**.
3. Klik ikon **`⚙` (Pengaturan Webhook)** di kanan atas Side Panel.
4. Ubah **Base URL Webhook** menjadi:
   ```text
   http://localhost:5678/webhook/kalibrasi/builder
   ```
5. Klik **Simpan**.
   - Otomatis seluruh tombol Step 1–3, **Pre-Audit Check** (`/webhook/kalibrasi/audit/check`), dan link **`📋 Audit`** (`/webhook/kalibrasi/audit/register`) akan ikut mengarah ke `http://localhost:5678`!

---

## Opsional — Jika Ingin Demo dari Laptop/Chrome Lain (Remote Tunnel dari Mac)

Kalau n8n jalan di Mac Anda, tapi Anda ingin mengaksesnya dari laptop lain / Chrome peserta demo via HTTPS, pakai **Cloudflare Quick Tunnel** (gratis, tanpa daftar akun):

```bash
brew install cloudflared
cloudflared tunnel --url http://localhost:5678
```

Cloudflare akan memberi URL sementara seperti:
`https://nama-acak-contoh.trycloudflare.com`

Cukup masukkan ke **`⚙ Pengaturan`** Chrome Extension di laptop mana pun:
```text
https://nama-acak-contoh.trycloudflare.com/webhook/kalibrasi/builder
```
*(Domain `https://*.trycloudflare.com/*` dan `https://*.ngrok-free.app/*` sudah diizinkan di `extension/manifest.json` v0.3.1!)*

---

## Langkah 6 — Verifikasi Cepat via Terminal Mac

```bash
# 1. Tes Inspect Sheet (Builder API)
curl -s -X POST http://localhost:5678/webhook/kalibrasi/builder/inspect \
  -H "Content-Type: application/json" \
  -d '{"spreadsheetId":"17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s"}' | head -c 300

# 2. Tes Pre-Audit Check (KAN)
curl -s -X POST http://localhost:5678/webhook/kalibrasi/audit/check \
  -H "Content-Type: application/json" \
  -d '{"spreadsheetId":"17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s","envLocation":"INLAB"}' | head -c 300

# 3. Buka KAN Audit Register di browser Mac:
open http://localhost:5678/webhook/kalibrasi/audit/register
```

---

## Kembali ke Server Biznet Setelah Pulih

Jika `https://n8n.tempa.dev` sudah kembali online, cukup buka **`⚙ Pengaturan`** di Side Panel Chrome Extension lalu klik **Reset Default** (kembali ke `https://n8n.tempa.dev/webhook/kalibrasi/builder`).
