# Kalibrasi Sheet Builder — Chrome Extension

Chrome Side Panel Extension (Manifest V3, tanpa build step) untuk membangun lembar kerja kalibrasi di Google Sheets secara *one-click* melalui backend n8n.

## Cara Install di Chrome / Edge

1. Buka browser Chrome dan akses `chrome://extensions/`.
2. Aktifkan **Developer mode** (pojok kanan atas).
3. Klik **Load unpacked**.
4. Pilih folder `extension/` di dalam repositori ini:
   `C:\Users\BOBBY\Documents\GitHub\n8n-kalibrasi\extension`
5. Pin ikon **Kalibrasi Sheet Builder** di toolbar Chrome.

## Cara Menggunakan

1. Buat **Google Sheet kosong baru** di dalam folder Drive **`KALIBRASI`** (atau share Editor ke `n8n-tempa@scenic-flux-289903.iam.gserviceaccount.com`).
2. Klik ikon **Kalibrasi Sheet Builder** di toolbar Chrome untuk membuka Side Panel di sisi kanan Google Sheet.
3. Ikuti 3 langkah di panel:
   - **Step 1:** Pilih template (mis. `1. Timbangan Digital 10 - 100 g`) → klik **+ Create New Worksheet Data**.
   - **Step 2:** Pilih tahun (`STD Sertifikat 2025`), centang standar massa (mis. `SM 001`), pilih lokasi alat lingkungan (`INLAB` / `ONSITE`) → klik **+ Create Reference Data Tab**.
   - *(Isi hasil pengukuran di tab `worksheet data`)*
   - **Step 3:** Klik **Generate Analisa & Sertifikat + Bukukan** → tab `ANALISA`, `CMC Summary`, `Hal 1`, `Hal 2` otomatis terbentuk dan dibukukan ke 4 n8n Data Tables.
