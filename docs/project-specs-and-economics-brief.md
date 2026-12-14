# Project Dossier: Kalibrasi Automation & ISO/IEC 17025 (KAN) Audit Readiness Platform

> **Tujuan Dokumen:** Ringkasan komprehensif mengenai *background*, *evolusi ide*, *spesifikasi teknis aktual*, *arsitektur target*, *value proposition*, dan *kerangka diskusi ekonomi/bisnis* dari proyek **n8n-kalibrasi**. Dokumen ini dirancang agar dapat langsung dibagikan ke **Gemini** (atau mitra bisnis/investor) untuk membedah aspek **unit economics, pricing model, ROI laboratorium, TAM/SAM/SOM, dan strategi go-to-market (GTM)**.

---

## 1. Executive Summary & Core Thesis

Laboratorium kalibrasi terakreditasi **ISO/IEC 17025** (di Indonesia diaudit oleh **KAN — Komite Akreditasi Nasional**, berkode `LK-xxx-IDN`) menghadapi dua masalah besar setiap hari:
1. **Operasional Harian (Spreadsheet Chaos):** Teknisi masih menyalin file Excel/Google Sheet lama secara manual, mengetik ulang identitas alat dari kertas/WhatsApp, mencocokkan nilai koreksi sertifikat standar acuan secara manual, dan rentan merusak rumus perhitungan ketidakpastian (*U95%* / *CMC*).
2. **Beban Audit Tahunan KAN (Audit Tax):** Menjelang surveilan tahunan atau re-akreditasi KAN, lab menghabiskan banyak jam kerja untuk mengumpulkan rekap sertifikat 1 tahun, memeriksa masa berlaku standar acuan, serta melakukan **Telusur Vertikal (*Vertical Audit*)** dari sertifikat jadi kembali ke order, kondisi fisik alat, otorisasi teknisi, suhu ruang, *raw data*, dan *uncertainty budget*.

**Tesis Produk (*The Wedge*):**
Alih-alih memaksa laboratorium membuang spreadsheet dan bermigrasi ke software LIMS (*Laboratory Information Management System*) enterprise yang mahal, kaku, dan butuh validasi ulang berat (`ISO 17025 §7.11`), proyek ini membangun **lapisan otomasi & Audit Ledger di atas Google Sheets**:
- **Zero Re-Learning untuk Teknisi:** Tampilan lembar kerja dan **100% rumus perhitungan tetap live di Google Sheets** (transparan & dapat diaudit sel-per-sel oleh asesor KAN, bukan *black box*).
- **Automated Audit Trail by Default:** Setiap pekerjaan harian teknisi secara otomatis melewati *pre-audit guardrails* ISO/IEC 17025 dan terbukukan ke **Audit Ledger** sehingga kesiapan audit KAN terjadi otomatis sebagai efek samping kerja harian.

---

## 2. Evolusi Ide (Ringkasan Percakapan & Keputusan Desain)

Proyek ini berevolusi melalui 4 fase pemikiran utama:

1. **Fase 1 — Otomasi Batch Sertifikat:** Awalnya berupa workflow n8n (`Timbangan Digital Workflow`) yang membaca Google Sheet template `1. Timbangan Digital 10 - 100 g` (`IK DAS MS01`), menghitung metrologi di backend, dan menyimpan hasil ke 4 n8n Data Tables.
2. **Fase 2 — Interactive Chrome Side Panel Extension + 100% Rumus Live:**
   - Muncul ide agar teknisi cukup membuka **Google Sheet kosong baru**, lalu lewat **Chrome Extension (one-click)** membangun lembar kerja bertahap (Step 1 Worksheet → Step 2 Reference Data live dari *Master Reference* → Step 3 Analisa, CMC, Sertifikat).
   - **Keputusan desain krusial:** Seluruh perhitungan di `ANALISA`, `koreksi suhu ruang`, `cmc` (10 blok, 549 baris), dan `Hal 1/2` **wajib berupa rumus live Google Sheets** dengan layout identik format asli lab (*zero re-learning*). n8n hanya membangun struktur dalam urutan dependensi (*DAG order*), memasang rumus pencocokan keping standar, memperbaiki bug template (mis. `Hal 2!W46` & `cmc!B480`), dan membukukan ringkasan ke database.
3. **Fase 3 — Pertanyaan Kunci: "Apa Bedanya dengan Copy-Paste Manual?" → Pivot ke Audit KAN:**
   - Diskusi mengerucut pada nilai strategis sesungguhnya: bukan sekadar membuat sheet lebih cepat, melainkan **Single Source of Truth standar acuan** (mencegah pemakaian sertifikat standar *expired*), **Pre-Audit Guardrails** (mencegah kesalahan teknisi sebelum sertifikat terbit), dan **Audit Readiness KAN** (Register 1 tahun + Telusur Vertikal < 10 detik).
   - Dibangunlah prototype **KAN Audit Demo (A Glimpse)** lengkap dengan 8 guardrail deterministik ISO 17025, dashboard live *KAN Audit Register*, dan playbook demo HTML.
4. **Fase 4 — Memperluas Dampak Audit ke Hulu (Checkpoint 1–3) & Audit Ledger:**
   - Disadari bahwa inti audit ISO/IEC 17025 adalah **rantai bukti yang tidak terputus (*unbroken chain of evidence*, prinsip ALCOA+)** dari hulu ke hilir.
   - Diputuskan untuk **tidak buru-buru memperluas banyak besaran alat dulu** (Suhu, Gaya, Tekan), melainkan **memperdalam dampak pada proses audit** dengan mengorkestrasi **Checkpoint 1–3** (Order & Kaji Ulang → Penerimaan & Foto/QR → Penugasan & Otorisasi Teknisi) yang terhubung ke **Append-Only Audit Ledger (PostgreSQL)** dan otomatis membuatkan Google Sheet terisi header untuk teknisi (*zero double-entry*).

---

## 3. Spesifikasi Prototype Saat Ini (Sudah Live & Teruji)

Repo GitHub: `https://github.com/bbyhartanto/kalibrasi`

### 3.1 Komponen Teknis Aktif
| Komponen | Teknologi | Fungsi Utama | Status |
|---|---|---|---|
| **Workbench UI** | Chrome Extension Manifest V3 (Side Panel, `v0.3.0`, zero-build Vanilla JS) | Deteksi Google Sheet aktif, kontrol Step 1–3, tombol **Pre-Audit Check (KAN)**, & pintasan **KAN Audit Register** | Live & Verified |
| **Builder Backend** | n8n Workflow (`Kalibrasi Sheet Builder API`, 4 Webhook POST) | `/inspect`, `/worksheet`, `/reference`, `/generate` — menyalin tab template dalam urutan DAG, sinkron *Master Reference*, pasang rumus keping otomatis, upsert 4 Data Tables | Live & Verified |
| **KAN Audit Backend** | n8n Workflow (`Kalibrasi KAN Pre-Audit & Register Dashboard`, 2 Webhook) | `POST /audit/check` (8 guardrail deterministik ISO/IEC 17025) & `GET /audit/register` (Dashboard HTML interaktif + Radar Standar + CSV Export + Modal *Vertical Audit Pack*) | Live & Verified |
| **Master Reference** | Google Sheets (`Master Reference Kalibrasi`) | Single source of truth untuk anak timbang standar (`SM 001`, `SM 002`, `SM 004`), titik koreksi, MPE, dan alat lingkungan (`INLAB`/`ONSITE`) | Live |
| **Database Sementara** | 4 n8n Data Tables | `kalibrasi_job`, `kalibrasi_reading_error`, `kalibrasi_repeatability`, `kalibrasi_eccentricity` | Live |
| **Template Aktif** | Google Sheets (`1. Timbangan Digital 10 - 100 g`, `IK DAS MS01`) | 8 tab lengkap: `STD Sertifikat 2023`, `STD Sertifikat 2025`, `worksheet data`, `ANALISA`, `koreksi suhu ruang`, `cmc`, `Hal 1`, `Hal 2` | Live |
| **Playbook & Docs** | Standalone HTML (`docs/`) | Skenario demo 3 babak (4–5 menit) & blueprint hipotesis Checkpoint 1–3 + checklist observasi lab | Siap pakai |

### 3.2 Cara Kerja Pre-Audit Saat Ini (Transparansi Teknis)
- **100% Rigid Deterministic Logic (JavaScript di n8n), BELUM memakai LLM**, dan tidak menginstal teks PDF ISO.
- Mengecek 8 guardrail secara pasti (nol halusinasi):
  1. Kelengkapan Identitas Sertifikat (`ISO 17025 §7.8`)
  2. Urutan Tanggal & SLA Layanan (`§7.1`)
  3. Masa Berlaku Standar Acuan 1 Tahun (`§6.5`)
  4. Kondisi Lingkungan Lab/Onsite & Drift Suhu (`§6.3`)
  5. Integritas Data Repeatability (`§7.5`)
  6. Deteksi Anomali Outlier Reading Error (`§7.5`)
  7. Kepatuhan Lantai CMC & Estimasi U95% (`§7.6`)
  8. Kelengkapan & Deviasi Uji Eccentricity 5 Posisi Pan (`§7.5`)

### 3.3 Yang Sengaja Belum Dibangun (Scope Boundary Saat Ini)
- **Lock Sheet / Protected Ranges** via Google Sheets API (sudah diverifikasi didukung API, ditunda ke fase produksi).
- **Katalog Besaran Lain** (Suhu, Tekanan, Gaya, Dimensi, Listrik) — sengaja ditahan di 1 template dulu agar fokus pada kedalaman proses audit.
- **PostgreSQL Append-Only Ledger & Checkpoint 1–3** (masih tahap blueprint & menunggu validasi observasi lapangan).
- **Hybrid AI / LLM Layer** (direncanakan sebagai lapisan *Quality Reviewer Naratif* & *Audit Co-Pilot* di atas Postgres Ledger, bukan pengganti perhitungan).

---

## 4. Arsitektur Target (Production / Audit-Grade Vision)

Untuk menjawab kebutuhan audit KAN dari ujung ke ujung (*end-to-end*), target arsitektur menghubungkan **7 Checkpoint** ke dalam **1 Append-Only Audit Ledger**:

| Checkpoint | Klausul ISO 17025 | Aktor | Output / Evidence ke Ledger |
|---|---|---|---|
| **1. Order & Kaji Ulang** | §7.1 | Admin CS | PO/Permintaan, verifikasi ruang lingkup & ketersediaan standar aktif, estimasi SLA, `No Order` |
| **2. Penerimaan & QR** | §7.4 | Petugas Penerimaan | Ceklis kondisi fisik, **foto kamera HP** (tersimpan di Drive + hash), **stiker QR ID**, tanda terima digital (argo SLA mulai) |
| **3. Penugasan & Otorisasi** | §6.2 | Penyelia | Validasi otomatis ke **Matriks Kompetensi Teknisi** → **auto-create Google Sheet kerja dengan header identitas sudah terisi** (*zero double-entry*) |
| **4. Pengambilan Standar & Ukur** | §6.3, §6.4, §6.5 | Teknisi | Snapshot beku versi standar acuan hari-H + data lingkungan + input *raw data* di Google Sheets |
| **5. Pre-Audit Guardrails** | §7.5, §7.6 | Teknisi / Sistem | Riwayat setiap run Pre-Audit (`FAIL`/`WARN`/`PASS`) tercatat *append-only* (tidak menimpa sejarah) |
| **6. Review & Approval** | §7.8 | Penyelia / Manager Mutu | *Segregation of duties* (Teknisi ≠ Approver), **Lock Sheet read-only**, export PDF final + hash `SHA-256` |
| **7. Audit Register & Amandemen** | §7.8.8, Audit KAN | Manager Mutu / Asesor | Register 1 tahun + *Vertical Audit Pack* siap cetak/PDF; revisi sertifikat tercatat sebagai `Rev 1` tanpa menghapus versi lama |

### Rekomendasi Stack Produksi (*Sweet Spot*)
- **Thin Web App (Next.js / React + Tailwind — hanya 4 halaman):** Order & Kaji Ulang, Meja Penerimaan (Mobile Camera + QR), Board Penugasan & Kompetensi Teknisi, serta Approval & KAN Audit Register.
- **Database & Auth:** **Supabase (PostgreSQL Audit Ledger + Role-Based Auth + Evidence Storage)**.
- **Orkestrator:** **n8n** (pembuatan Google Sheet, pengisian header, sinkron Master Reference, Lock Sheet, export PDF, notifikasi WhatsApp/Email, cron pengingat *expiry* standar & kompetensi).
- **Workbench Teknisi:** Tetap **Google Sheets + Chrome Extension** (*zero re-learning*, rumus live).
- **Optional AI Layer (Phase 2):** LLM tipis di atas Postgres Ledger (dengan *context injection* SOP/IK lab) untuk *narrative anomaly review* & *natural language audit query*.

---

## 5. Kerangka Diskusi Ekonomi & Bisnis (Untuk Dibedah Bersama Gemini)

Bagian ini merangkum parameter ekonomi, hipotesis *cost*, *value drivers*, dan *monetization* untuk didiskusikan lebih dalam.

### 5.1 Profil Target Pelanggan (ICP — Ideal Customer Profile)
- **Primer:** Laboratorium kalibrasi swasta / independen terakreditasi KAN (`LK-xxx-IDN`) skala **kecil–menengah** di Indonesia (tim 5–30 teknisi, volume 100–1.500 sertifikat/bulan) yang saat ini bergantung pada Excel/Google Sheets dan belum mampu/enggan membeli LIMS enterprise.
- **Sekunder:** Laboratorium kalibrasi internal pabrik (manufaktur, farmasi, F&B, otomotif, alat kesehatan) yang rutin diaudit ISO 17025 / ISO 9001 / CPOB / IATF 16949.

### 5.2 Hipotesis Struktur Biaya (*Cost Structure / COGS*)
| Komponen Biaya | Estimasi Tahap Awal (MVP / 1–5 Lab) | Karakteristik Skala (*Scaling*) |
|---|---|---|
| **n8n Orchestrator** | Self-hosted VPS (~$10–$30/bln) atau n8n Cloud | Sangat rendah; 1 instance bisa melayani ribuan webhook/hari |
| **PostgreSQL + Auth + Storage** | Supabase Free → Pro ($25/bln per cluster/multi-tenant) | Biaya marginal per sertifikat hampir $0 |
| **Google Sheets / Drive API** | $0 (menggunakan Google Workspace milik lab klien via Service Account / OAuth) | Lab menanggung storage Drive sendiri (*asset-light* untuk vendor!) |
| **Chrome Extension Distribution** | $5 sekali daftar Chrome Web Store (atau unlisted/enterprise deploy) | $0 marginal cost |
| **Notifikasi WhatsApp (Opsional)** | WA Business API (~Rp 300–600/pesan) atau Email ($0) | Proporsional terhadap jumlah order |
| **AI / LLM Audit Co-Pilot (Opsional)** | Token API (~$0.002–$0.02 per sertifikat/review jika pakai model *flash/mini*) | Sangat murah karena rigid rules sudah memfilter sebagian besar data |
| **Biaya Terbesar (Non-Infra):** *Onboarding & Template Mapping* | Engineering / Metrology setup per jenis template alat baru | **Bottleneck utama skala!** Harus dipikirkan apakah jadi jasa *setup fee* atau dibuat *self-serve template builder* |

### 5.3 Pendorong Nilai & ROI untuk Laboratorium (*Value Drivers*)
1. **Penghematan Waktu Teknisi & Admin (Direct Labor Savings):**
   - Menghilangkan pengetikan ulang identitas (CP 1–3 → Sheet), copy-paste file, cek manual koreksi anak timbang, dan perbaikan rumus rusak (estimasi penghematan 10–25 menit per sertifikat × ratusan sertifikat/bulan).
2. **Penghematan Persiapan Audit Tahunan KAN:**
   - Mengurangi waktu persiapan audit surveilan/re-akreditasi dari **1–2 minggu kerja lembur tim mutu** menjadi **real-time / hitungan menit**.
3. **Mitigasi Risiko Finansial & Reputasi (Risk Avoidance):**
   - Mencegah **LKS Mayor/Minor KAN** (yang dapat menunda akreditasi atau membekukan ruang lingkup), mencegah penarikan ulang sertifikat (*certificate recall*) akibat typo / outlier / standar *expired*, dan mencegah sengketa kerusakan alat klien berkat foto penerimaan ber-timestamp.
4. **Zero Switching Cost & Validasi Ringan:**
   - Tidak perlu mengganti cara kerja teknisi di spreadsheet → adopsi jauh lebih cepat dibanding proyek LIMS tradisional (yang sering gagal adopsi meski sudah bayar ratusan juta).

### 5.4 Hipotesis Model Bisnis & Monetisasi (Untuk Diuji)
1. **Model A — Hybrid SaaS + Setup Fee *(Paling Realistis untuk B2B Lab Indonesia)*:**
   - *One-time Onboarding / Template Migration Fee* (berdasarkan jumlah ruang lingkup/template alat yang didigitalisasi).
   - *Monthly / Annual SaaS Subscription* berjenjang (berdasarkan jumlah ruang lingkup aktif atau kuota sertifikat/bulan, mis. Starter / Growth / Enterprise Lab).
2. **Model B — Usage-Based (Per Sertifikat / Per Order):**
   - Biaya sangat kecil per sertifikat terbit (mis. Rp 2.000–Rp 5.000/sertifikat) — selaras dengan pendapatan lab, tetapi mungkin membuat lab sensitif terhadap biaya variabel jika volume tinggi.
3. **Model C — Audit-Readiness Add-On / Productized Consulting:**
   - Menjual paket *"KAN Audit Readiness System"* bekerja sama dengan **konsultan ISO/IEC 17025** sebagai kanal distribusi (*channel partner / revenue share*).

---

## 6. Pertanyaan Spesifik untuk Diskusi Ekonomi Bersama Gemini

Saat membagikan dokumen ini ke Gemini, fokus pertanyaan berikut sangat direkomendasikan untuk dibedah:

1. **Market Sizing (Indonesia & SEA):** Berapa estimasi jumlah laboratorium kalibrasi terakreditasi KAN (`LK`) + lab internal industri di Indonesia, dan seberapa realistis TAM / SAM / SOM untuk solusi *Spreadsheet-Native Audit Ledger* ini?
2. **Willingness to Pay (WTP) & Pricing Benchmark:** Berapa harga langganan bulanan + *setup fee* yang masuk akal untuk lab kalibrasi kecil-menengah di Indonesia (dibandingkan gaji 1 admin/staff mutu atau biaya konsultan audit KAN per tahun)?
3. **Unit Economics & Template Scaling Bottleneck:** Karena setiap lab punya variasi template Excel untuk berbagai besaran (Massa, Suhu, Tekanan, Gaya, Listrik, Dimensi), bagaimana strategi harga dan arsitektur produk agar **biaya onboarding template tidak memakan margin SaaS** (*services trap*)?
4. **Build vs Buy & Competitive Moat:** Jika ada kompetitor LIMS tradisional (atau lab mencoba bikin sendiri pakai Apps Script), di mana letak *defensible moat* dari kombinasi **Google Sheets + Chrome Extension + n8n + Postgres Audit Ledger**?
5. **Go-To-Market (GTM) Tercepat:** Mana jalur akuisisi pelanggan dengan CAC (*Customer Acquisition Cost*) terendah: jual langsung ke Direktur/Manager Mutu Lab, bermitra dengan konsultan ISO 17025, atau strategi *Freemium Chrome Extension* untuk 1 besaran (Timbangan)?
6. **ROI Calculator untuk Sales Pitch:** Bagaimana menyusun simulasi angka ROI konkret (sebelum vs sesudah) yang paling meyakinkan untuk pemilik lab kalibrasi saat sesi demo 5 menit?
