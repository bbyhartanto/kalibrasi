# How to Run Local — `n8n-kalibrasi` (macOS Native, Tanpa Docker)

Panduan cepat harian untuk menjalankan backend **n8n Kalibrasi** secara lokal di Mac (dari terminal **VS Code**, **Antigravity / `agy`**, atau Terminal macOS) beserta koneksi ke **Chrome Extension**.

> Untuk setup awal dari nol di mesin baru (install Node 24 / Docker, skema 4 Data Tables, atau Cloudflare Tunnel), lihat juga [`docs/LOCAL_N8N_MAC_SETUP.md`](./LOCAL_N8N_MAC_SETUP.md).

---

## 1. Folder yang Dibuka di VS Code / Antigravity (`agy`)

Buka folder root repository lokal:

```text
/Users/bobhartanto/Documents/GitHub/n8n-automation
```

- **Buka di VS Code:**
  ```bash
  code /Users/bobhartanto/Documents/GitHub/n8n-automation
  ```
- **Buka di Antigravity (`agy`):**
  ```bash
  cd /Users/bobhartanto/Documents/GitHub/n8n-automation && agy
  ```

---

## 2. Jalankan `n8n` Lokal via CLI

Jalankan perintah berikut di terminal (bisa dari folder mana saja karena database, credential, 4 Data Tables, dan 2 workflow tersimpan permanen di `~/.n8n/database.sqlite`):

```bash
PATH="$HOME/.local/node24/bin:$HOME/.local/n8n/bin:$PATH" \
GENERIC_TIMEZONE=Asia/Jakarta \
TZ=Asia/Jakarta \
N8N_HOST=localhost \
N8N_PORT=5678 \
N8N_PROTOCOL=http \
WEBHOOK_URL=http://localhost:5678/ \
N8N_SECURE_COOKIE=false \
n8n start
```

> **Kenapa perlu `PATH="$HOME/.local/node24/bin:$HOME/.local/n8n/bin:$PATH"`?**  
> Node.js global di Mac ini versi `v25.x`, sedangkan modul native `n8n` (`isolated-vm`) membutuhkan **Node 24 LTS**. Oleh karena itu, `n8n v2.50.9` dipasang terisolasi di `~/.local/n8n` menggunakan runtime Node `v24.24.0` di `~/.local/node24` tanpa mengganggu Node global Anda.

Tunggu sampai log menampilkan:
```text
Editor is now accessible via:
http://localhost:5678
```
dan `Finished building workflow dependency index. Processed 0 draft workflows, 2 published workflows`.

### URL Penting Saat Lokal Menyala
- **n8n Editor:** `http://localhost:5678`
- **Builder API Base URL (untuk Chrome Extension):** `http://localhost:5678/webhook/kalibrasi/builder`
- **KAN Audit Register (Dashboard HTML):** `http://localhost:5678/webhook/kalibrasi/audit/register`

---

## 3. Menghentikan atau Restart `n8n` Lokal

- Jika dijalankan di foreground terminal: tekan `Ctrl + C`.
- Jika masih ada proses lama di background (port `5678` terpakai):
  ```bash
  # Cek proses di port 5678
  lsof -nP -iTCP:5678 -sTCP:LISTEN

  # Matikan proses n8n yang sedang jalan
  pkill -f "n8n start"
  ```
  Setelah mati, jalankan ulang perintah `n8n start` pada Bagian 2.

---

## 4. Hubungkan Chrome Extension ke n8n Lokal

1. Buka `chrome://extensions` di Chrome:
   - Aktifkan **Developer mode**.
   - Pastikan **Kalibrasi Sheet Builder** versi **`0.3.1`** terpasang dari folder `extension/` di repo ini *(klik **Reload ↻** atau **Load unpacked** → pilih `/Users/bobhartanto/Documents/GitHub/n8n-automation/extension`)*.
2. Buka Google Sheet di folder Drive **KALIBRASI**, lalu buka Side Panel **Kalibrasi Builder**.
3. Klik ikon **`⚙` (Pengaturan Webhook)** di kanan atas Side Panel.
4. Isi **Base URL Webhook** persis:
   ```text
   http://localhost:5678/webhook/kalibrasi/builder
   ```
5. Klik **Simpan** → seluruh tombol Step 1–3, **Pre-Audit Check**, dan link **`📋 Audit`** otomatis mengarah ke `http://localhost:5678`.

> **Kembali ke server utama (`n8n.tempa.dev`):** saat server Biznet sudah online kembali, klik ikon **`⚙`** → klik **Reset Default**.

---

## 5. Verifikasi Cepat (Smoke Test via Terminal)

Jalankan perintah berikut untuk memastikan seluruh webhook, autentikasi Google Sheets, dan 4 Data Tables bekerja normal:

```bash
# 1. Health check n8n
curl -s http://localhost:5678/healthz

# 2. Tes Builder API (Inspect Sheet)
curl -s -X POST http://localhost:5678/webhook/kalibrasi/builder/inspect \
  -H "Content-Type: application/json" \
  -d '{"spreadsheetId":"17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s"}' | head -c 300

# 3. Tes KAN Pre-Audit Check (8 Guardrail ISO/IEC 17025)
curl -s -X POST http://localhost:5678/webhook/kalibrasi/audit/check \
  -H "Content-Type: application/json" \
  -d '{"spreadsheetId":"17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s","envLocation":"INLAB"}' | head -c 300

# 4. Buka KAN Audit Register di browser
open http://localhost:5678/webhook/kalibrasi/audit/register
```

---

## 6. Lokasi Data Lokal & Catatan Keamanan

- **Runtime Node 24 & binary n8n:** `~/.local/node24/` dan `~/.local/n8n/`
- **Database n8n lokal (workflows, credentials terenkripsi, 4 Data Tables):** `~/.n8n/database.sqlite`
- **Workflow aktif yang terpasang:**
  1. `Kalibrasi Sheet Builder API (Chrome Extension)` (64 node — 4 route `/builder/*`)
  2. `Kalibrasi KAN Pre-Audit & Register Dashboard` (15 node — 2 route `/audit/*`)
- **Keamanan Kredensial:** File kunci Google Service Account (`scenic-flux-*.json`) berada di luar repo dan **tidak boleh** dimasukkan atau di-commit ke Git.
