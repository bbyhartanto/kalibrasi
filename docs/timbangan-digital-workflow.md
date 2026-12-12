# Sistem Otomasi Kalibrasi — Timbangan Digital (Generative Loop)

Dokumentasi arsitektur, alur data metrologi (`IK DAS MS01`), skema database, dan workflow n8n untuk eksperimen otomasi kalibrasi **Timbangan Digital**.

---

## 1. Ringkasan Arsitektur

Desain sistem memisahkan **Data Reference (Master Acuan)** di Google Sheets dari **Data Transaksi Kalibrasi** di n8n Data Tables, sehingga:

- Tim Metrologi/Mutu cukup memperbarui **1 file Google Sheet** (`Master Reference Kalibrasi`) setiap kali anak timbangan atau alat lingkungan dikalibrasi ulang.
- Workflow n8n membaca reference secara *live* di awal eksekusi, men-scan semua file Google Sheet timbangan di folder Drive `KALIBRASI`, lalu me-loop tiap file dan menghitung seluruh analisis & ketidakpastian ($U_{95\%}$) secara **generatif** tanpa bergantung pada tab olahan Excel (`ANALISA`, `cmc`, `Hal 1`, `Hal 2`).

### Resource & ID Terkait

| Komponen | Nama | ID / Link |
|---|---|---|
| Google Drive Folder | `KALIBRASI` | [Buka Folder Drive](https://drive.google.com/drive/folders/1eg0sQ88ZaPKejhIbJ6c-It8EjlASyzTm) (`1eg0sQ88ZaPKejhIbJ6c-It8EjlASyzTm`) |
| Master Reference Sheet | `Master Reference Kalibrasi` | [Buka Google Sheet](https://docs.google.com/spreadsheets/d/14VoZHWdxZ0hXiTOdL6Mgd-1LPR4-dWtUj0CuIsrP874/edit) (`14VoZHWdxZ0hXiTOdL6Mgd-1LPR4-dWtUj0CuIsrP874`) |
| Contoh Target Sheet | `1. Timbangan Digital 10 - 100 g` | [Buka Google Sheet](https://docs.google.com/spreadsheets/d/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/edit) (`17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s`) |
| n8n Workflow | `Timbangan Digital Workflow (Generative Loop)` | [Buka Canvas n8n](https://n8n.tempa.dev/workflow/5IbDJYX9eThP9YUZ) (`5IbDJYX9eThP9YUZ`) · Tag: `timbangan-digital` |
| n8n Credential | `Google Service Account account` (`googleApi`) | `1AFOWeD24g4FkCgQ` (`n8n-tempa@scenic-flux-289903.iam.gserviceaccount.com`) |

---

## 2. Alur Workflow (Generatif & Looped)

```mermaid
flowchart TD
    T["Start Calibration Sync (Manual Trigger)"] --> G1_1

    subgraph G1["Group 1: Load References and Files (1x di awal)"]
        G1_1["Read Master Standar Massa"] --> G1_2["Read Master Standar Titik"]
        G1_2 --> G1_3["Read Master MPE"]
        G1_3 --> G1_4["Read Master Alat Lingkungan"]
        G1_4 --> G1_5["List Calibration Sheets (Folder KALIBRASI)"]
        G1_5 --> G1_6["Filter Target Sheets (Exclude Master Reference)"]
    end

    G1_6 --> LOOP

    subgraph G2["Group 2: Loop and Compute Calibration (1 file / batch)"]
        LOOP["Loop Calibration Files (Split In Batches, batchSize: 1)"]
        LOOP -- "onEachBatch" --> READ["Read Target Worksheet (tab: worksheet data)"]
        READ --> ENG["Generative Metrology Engine (Komparasi, Diff, Drift, U95%, LoP)"]

        ENG --> SJ["Split Job Record"] --> UJ["Upsert kalibrasi_job"] --> M["Wait All Upserts (Merge 4 inputs)"]
        ENG --> SR["Split Repeatability Rows"] --> UR["Upsert kalibrasi_repeatability"] --> M
        ENG --> SE["Split Reading Error Rows"] --> UE["Upsert kalibrasi_reading_error"] --> M
        ENG --> SC["Split Eccentricity Record"] --> UC["Upsert kalibrasi_eccentricity"] --> M

        M --> LOOP
    end

    LOOP -- "onDone" --> SUM["Sync Summary (status, files_processed, completed_at)"]
```

### Penjelasan Mekanisme Loop
1. **Load sekali saja (`executeOnce: true`):** Ke-4 tab reference (`ref_standar_massa`, `ref_standar_massa_titik`, `ref_mpe_anak_timbang`, `ref_alat_lingkungan`) dan daftar file di folder `KALIBRASI` hanya di-fetch sekali di awal eksekusi.
2. **Filter file target:** `Filter Target Sheets` menyaring keluar file `Master Reference Kalibrasi` sehingga hanya file-file kalibrasi timbangan yang masuk loop.
3. **Batch 1 file per iterasi:** `Loop Calibration Files` (`Split In Batches`, `batchSize: 1`) memproses satu file Google Sheet per iterasi dan membaca tab `worksheet data` secara dinamis dengan `documentId = {{ $json.id }}`.
4. **Sinkronisasi 4 cabang paralel:** `Wait All Upserts` (`Merge` mode `chooseBranch` dengan `waitForAll` pada 4 input) memastikan seluruh 4 Data Table selesai di-upsert sebelum memicu iterasi berikutnya (`nextBatch`).
5. **Idempoten (anti-duplikat):** Seluruh operasi tulis memakai `Upsert` berbasis `job_key` dan `record_key`, sehingga menjalankan ulang workflow pada file yang sama akan memperbarui record yang sudah ada tanpa membuat duplikat.

---

## 3. Logika Metrologi: Komparasi Target vs Reference & Perhitungan Diff

Seluruh perhitungan dilakukan oleh node **`Generative Metrology Engine`** berdasarkan metode kalibrasi **`IK DAS MS01`**.

### Step A — Pemilihan Standar & Dekomposisi Keping Anak Timbangan
1. Engine membaca `rentang_ukur`, `satuan_ukur` (`g`/`kg`), dan `resolusi` ($d$) dari `worksheet data`.
2. Berdasarkan `rentang_ukur` (dinormalisasi ke gram):
   - `<= 500 g` → `SM 001` (Anak Timbangan `1 mg - 500 g`, Class F1)
   - `<= 5000 g` → `SM 002` (Anak Timbangan `1 kg - 5 kg`, Class F1)
   - `> 5000 g` → `SM 004` (Anak Timbangan `10 kg`, Class F1)
3. Engine mengambil 2 versi sertifikat terbaru untuk standar tersebut dari `ref_standar_massa_titik`:
   - **Sertifikat aktif (2025):** untuk `koreksi_g` dan `u95_mg` aktif.
   - **Sertifikat historis (2023):** untuk perhitungan **drift**.
4. Di tiap titik nominal $N$:
   - Jika teknisi mengisi kolom `Standar` (mis. `10 ~ 20`, `20 ~ *20`, `50 ~ 20 ~ *20`), engine mem-parse label keping (termasuk keping kembar bertanda `*`).
   - Jika kolom `Standar` dikosongkan, engine menjalankan algoritma **greedy auto-composition** menggunakan keping tersedia di `ref_standar_massa_titik`.

### Step B — Komparasi Target Timbangan vs Reference (Diff & Koreksi)
Untuk setiap titik nominal $N$ pada bagian **2. Reading Error of Indicator**:

$$\text{Koreksi Standar: } c_{\text{std}}(N) = \sum_{k \in \text{keping}} c_{k,\text{2025}} \quad (\text{g})$$

$$\text{Massa Standar Sebenarnya: } m_{\text{std}}(N) = N + c_{\text{std}}(N)$$

$$\text{Diff Pembacaan Target Timbangan: } \text{Diff} = M_1 - Z_1$$

$$\text{Koreksi Alat (Selisih Reference vs Target): } K(N) = m_{\text{std}}(N) - \text{Diff} = (N + c_{\text{std}}) - (M_1 - Z_1)$$

$$\text{Pembacaan Terkoreksi (Sertifikat): } I_{\text{corr}}(N) = N - K(N)$$

$$\text{Ketidakpastian Standar: } U_{\text{std,2025}}(N) = \sum_{k \in \text{keping}} U_{k,\text{2025}} \quad (\text{mg})$$

$$\text{Drift Standar: } \text{Drift}(N) = \frac{\left|U_{\text{std,2025}}(N) - U_{\text{std,2023}}(N)\right|}{2} \quad (\text{mg})$$

#### Contoh Perhitungan Nyata — Titik Nominal `30 g` (`10 ~ 20`)
- Keping standar yang dipakai: `10 g` + `20 g` (set `SM 001`)
- $c_{\text{std}} = -0.0000352 + (-0.000039) = \mathbf{-0.0000742\text{ g}}$
- $m_{\text{std}} = 30 + (-0.0000742) = \mathbf{29.9999258\text{ g}}$
- Pembacaan target timbangan: $Z_1 = 0$, $M_1 = 29.9998$ → $\text{Diff} = \mathbf{29.9998\text{ g}}$
- **Koreksi Alat:** $K = 29.9999258 - 29.9998 = \mathbf{+0.0001258\text{ g}}$
- **Pembacaan Terkoreksi:** $I_{\text{corr}} = 30 - 0.0001258 = \mathbf{29.9998742\text{ g}}$
- **U Standar 2025:** $0.0083 + 0.01 = \mathbf{0.0183\text{ mg}}$ · **U Standar 2023:** $0.008 + 0.011 = \mathbf{0.019\text{ mg}}$
- **Drift:** $|0.0183 - 0.019| / 2 = \mathbf{0.00035\text{ mg}}$

### Step C — Repeatability & Eccentricity
- **Repeatability:** Untuk setiap titik uji (50% dan 100% kapasitas), hitung selisih $d_i = M_i - Z_i$ dan sample standard deviation $s$. Diambil nilai maksimum:
  $$s_{\max} = \max(s_{50\%}, s_{100\%})$$
- **Eccentricity:** Dari 5 posisi pan (`Tengah`, `Depan Kiri`, `Belakang Kiri`, `Belakang Kanan`, `Depan Kanan`):
  $$\text{Perbedaan Maks} = \max(\text{5 posisi}) - \min(\text{5 posisi})$$

### Step D — Budget Ketidakpastian ($U_{95\%}$) Generatif & Limit of Performance
1. **Densitas Udara ($\rho_u$) & Ketidakpastiannya ($U_{\rho_u}$):**
   Dihitung dari suhu awal ($t$), kelembaban akhir ($hr$), dan tekanan udara ($p$ mmHg), digabungkan dengan ketidakpastian alat lingkungan (`Barometer = 0.58 hPa`, `Hygrometer = 2.7 %RH`, `Termometer = 1.03 °C`) dari tab `ref_alat_lingkungan`.
2. **6 Komponen Budget Ketidakpastian per Titik Nominal (satuan mg):**

| # | Komponen | Distribusi | Rumus $u_i c_i$ | Derajat Bebas ($\nu_i$) |
|---|---|---|---|---:|
| 1 | Standar Massa | Normal ($k=2$) | $(U_{\text{std,2025}} / 2) \cdot (1 + \rho_u / \rho_s)$ | `20` |
| 2 | Resolusi | Segi-4 ($\sqrt{3}$) | $(d_{\text{mg}} / 2) / \sqrt{3}$ | `20` |
| 3 | Repeatability | Normal ($\sqrt{2}$) | $s_{\max,\text{mg}} / \sqrt{2}$ | `9` |
| 4 | Buoyancy Udara ($b$) | Segi-4 ($\sqrt{3}$) | $(N / \rho_s / U_{\rho_u} / 1000) / \sqrt{3}$ | `20` |
| 5 | Drift | Segi-4 ($1$) | $\text{Drift}(N)$ | `20` |
| 6 | Rounding | Segi-4 ($2\sqrt{3}$) | $(d_{\text{mg}} / 2) / (2\sqrt{3})$ | `1000` |

3. **Gabungan & Bentangan (CL 95%):**
   - $u_c = \sqrt{\sum (u_i c_i)^2}$
   - Welch-Satterthwaite: $\nu_{\text{eff}} = \dfrac{u_c^4}{\sum \frac{(u_i c_i)^4}{\nu_i}}$
   - Faktor cakupan: $k = \text{TINV}(0.05, \lfloor \nu_{\text{eff}} \rfloor)$ *(diimplementasikan dalam pure JavaScript via regularized incomplete beta)*
   - **Ketidakpastian Bentangan:** $U_{95\%} = k \cdot u_c$ (mg)
   - **Limit of Performance (LoP):** $\text{LoP} = |\max(K)| + \max(U_{95\%}) \times 0.001$ (g)

---

## 4. Skema Data

### A. Master Reference (Google Sheets: `Master Reference Kalibrasi`)

| Tab | GID | Baris | Kolom Utama |
|---|---:|---:|---|
| `ref_standar_massa` | `1145274473` | 11 | `no_inv`, `tahun_sertifikat`, `nama_standar`, `merk`, `type_class`, `serial_no`, `kapasitas`, `tanggal_kalibrasi`, `tertelusur`, `is_active` |
| `ref_standar_massa_titik` | `2004140431` | 35 | `no_inv`, `tahun_sertifikat`, `label_keping`, `nominal_g`, `satuan_asli`, `is_bintang`, `konvensional_g`, `koreksi_g`, `u95_mg` |
| `ref_mpe_anak_timbang` | `237104508` | 30 | `nominal_label`, `nominal_g`, `class_e1_mg` s/d `class_m3_mg` |
| `ref_alat_lingkungan` | `1670516698` | 4 | `instrument_sn`, `jenis_alat`, `merk`, `tipe`, `lokasi_penggunaan`, `u_suhu_c`, `u_rh_pct`, `u_tekanan_hpa` |
| `ref_alat_lingkungan_koreksi` | `880819222` | 41 | `instrument_sn`, `parameter`, `nilai_nominal`, `nilai_aktual`, `koreksi`, `satuan` |

### B. Data Transaksi Kalibrasi (n8n Data Tables)

| Data Table | Table ID | Key Upsert | Deskripsi |
|---|---|---|---|
| `kalibrasi_job` | `GuI8ZbSEj72f9g97` | `job_key` | Header order/sertifikat, identitas UUT & pemilik, standar aktif, kondisi lingkungan, pre-cal, `stdev_max_g`, `eccentricity_max_diff_g`, `limit_of_performance_g` |
| `kalibrasi_repeatability` | `qOK2JTxSP284XxX2` | `record_key` | Data ulangan daya ulang baca (`nominal_g`, `urutan`, `nilai_z`, `nilai_m`, `selisih_m_z`) |
| `kalibrasi_reading_error` | `mUWxcumVt3Wzyhjs` | `record_key` | Hasil komparasi per titik nominal (`kombinasi_standar`, `koreksi_standar_g`, `u_standar_2025_mg`, `u_standar_2023_mg`, `drift_mg`, `z1`, `m1`, `z2`, `diff_r1_z1`, `koreksi_alat_g`, `pembacaan_terkoreksi_g`, `u95_mg`) |
| `kalibrasi_eccentricity` | `EzceNUHy4GpW0D92` | `job_key` | Uji sudut pan (`nominal_g`, `tengah`, `depan_kiri`, `belakang_kiri`, `belakang_kanan`, `depan_kanan`, `perbedaan_maks`) |

---

## 5. Hasil Verifikasi Live (Excel `cmc` vs Generatif n8n)

Diuji pada `1. Timbangan Digital 10 - 100 g` (eksekusi `#15`, status `success`, `files_processed: 1`) **tanpa membaca tab `ANALISA`, `cmc`, atau `Hal 2`**:

| Nominal | Kombinasi Standar | Koreksi Standar (g) | Koreksi Alat (g) | Drift (mg) | `U95%` Excel `cmc` (mg) | `U95%` Generatif n8n (mg) |
|---:|---|---:|---:|---:|---:|---:|
| `10 g` | `10` | `-0.0000352` | `0.0001648` | `0.00015` | `0.09280324` | `0.09280187` |
| `20 g` | `20` | `-0.0000390` | `0.0001610` | `0.00050` | `0.09298489` | `0.09298352` |
| `30 g` | `10 ~ 20` | `-0.0000742` | `0.0001258` | `0.00035` | `0.09415962` | `0.09415827` |
| `40 g` | `20 ~ *20` | `-0.0000800` | `0.0000200` | `0.00100` | `0.09441432` | `0.09441298` |
| `50 g` | `50` | `0.0001320` | `0.0002320` | `0.00000` | `0.09462201` | `0.09462067` |
| `60 g` | `50 ~ 10` | `0.0000968` | `0.0001968` | `0.00015` | `0.09654907` | `0.09654777` |
| `70 g` | `50 ~ 20` | `0.0000930` | `0.0001930` | `0.00050` | `0.09700419` | `0.09700290` |
| `80 g` | `50 ~ 10 ~ 20` | `0.0000578` | `0.0002578` | `0.00035` | `0.09977723` | `0.09977598` |
| `90 g` | `50 ~ 20 ~ *20` | `0.0000520` | `0.0002520` | `0.00100` | `0.10041625` | `0.10041501` |
| `100 g` | `100` | `0.0000630` | `0.0002630` | `0.01400` | `0.10715028` | `0.10714913` |

- `stdev_max_g`: `0.00004472 g`
- `eccentricity_max_diff_g`: `0.0001 g`
- `limit_of_performance_g`: `0.00037015 g`

---

## 6. Cara Menambah File Kalibrasi Baru

1. Taruh file **native Google Sheet** baru di dalam folder Drive **`KALIBRASI`**.
2. Pastikan memiliki tab bernama **`worksheet data`** dengan format template yang sama (kolom `Standar` boleh diisi manual atau dibiarkan kosong untuk auto-compose).
3. Jalankan **`Timbangan Digital Workflow (Generative Loop)`** — semua file target akan diproses berurutan dan di-upsert otomatis ke 4 n8n Data Tables.

## 7. Ide Pengembangan Berikutnya

- **Auto-pilih alat lingkungan (`INLAB` vs `ONSITE`)** + interpolasi koreksi suhu/RH dari tab `ref_alat_lingkungan_koreksi`.
- **Validasi MPE otomatis** terhadap `ref_mpe_anak_timbang` (OIML R111) untuk status kelayakan standar / alat.
- **Auto-generate Sertifikat Kalibrasi** (`Hal 1` & `Hal 2` ke Google Docs / PDF) langsung dari hasil `kalibrasi_job` + `kalibrasi_reading_error`.
- **Trigger otomatis** menggunakan `Schedule Trigger` atau `Google Drive Trigger` saat file baru masuk ke folder `KALIBRASI`.
- **Keamanan repo:** tambahkan `*.json` key Service Account (mis. `scenic-flux-*.json`) ke `.gitignore` sebelum push ke GitHub.
