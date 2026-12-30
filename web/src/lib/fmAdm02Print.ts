import type { CalibrationOrder, CalibrationOrderItem } from '@/types/kalibrasi';

export function escapeHtml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatRupiah(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '-';
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(val));
}

const MONTHS_ID_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agt',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export function formatDateId(iso: string | null | undefined): string {
  if (!iso) return '-';
  const raw = String(iso).trim();
  if (!raw || raw === '-') return '-';

  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${day} ${MONTHS_ID_SHORT[month - 1]} ${year}`;
    }
  }

  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return `${d.getDate()} ${MONTHS_ID_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

export function terbilangRupiah(n: number): string {
  const num = Math.round(Number(n) || 0);
  if (num <= 0) return 'Nol Rupiah';
  const words = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const convert = (x: number): string => {
    if (x < 12) return words[x];
    if (x < 20) return convert(x - 10) + ' Belas';
    if (x < 100) return convert(Math.floor(x / 10)) + ' Puluh' + (x % 10 ? ' ' + convert(x % 10) : '');
    if (x < 200) return 'Seratus' + (x - 100 ? ' ' + convert(x - 100) : '');
    if (x < 1000) return convert(Math.floor(x / 100)) + ' Ratus' + (x % 100 ? ' ' + convert(x % 100) : '');
    if (x < 2000) return 'Seribu' + (x - 1000 ? ' ' + convert(x - 1000) : '');
    if (x < 1000000) return convert(Math.floor(x / 1000)) + ' Ribu' + (x % 1000 ? ' ' + convert(x % 1000) : '');
    if (x < 1000000000) return convert(Math.floor(x / 1000000)) + ' Juta' + (x % 1000000 ? ' ' + convert(x % 1000000) : '');
    return convert(Math.floor(x / 1000000000)) + ' Miliar' + (x % 1000000000 ? ' ' + convert(x % 1000000000) : '');
  };
  return convert(num).replace(/\s+/g, ' ').trim() + ' Rupiah';
}

export interface FmAdm02Options {
  showPrice: boolean;
  blankRows: number;
  logoUrl?: string;
}

export function buildFmAdm02Html(
  order: CalibrationOrder,
  items: CalibrationOrderItem[],
  opts: FmAdm02Options
): string {
  const logoUrl = opts.logoUrl || `${window.location.origin}/das-logo.jpg`;
  const showPrice = opts.showPrice;
  const rows = items;
  const totalLines = Math.max(rows.length, opts.blankRows || 10);

  const locs = (order.locations || []).map((x) => x.toUpperCase());
  const isInlab = locs.some((x) => x.includes('INLAB') || x.includes('IN-LAB') || x.includes('LAB'));
  const isOnsite = locs.some((x) => x.includes('ONSITE') || x.includes('ON-SITE') || x.includes('SITE'));

  const subTotal = Number(order.items_amount_sum || 0);
  const ppnTotal = Number(order.ppn_sum || 0);
  const grandTotal = Number(order.effective_value || subTotal + ppnTotal);

  let rowsHtml = '';
  for (let i = 0; i < totalLines; i++) {
    const it = rows[i];
    if (it) {
      rowsHtml += `
        <tr>
          <td class="c">${i + 1}</td>
          <td>${escapeHtml(it.instrument_name)}</td>
          <td class="c">${it.qty ?? 1}</td>
          <td class="c">${escapeHtml(it.unit || 'Unit')}</td>
          <td class="c">☐</td>
          <td class="c">☐</td>
          <td class="c">☐</td>
          <td class="c">☐</td>
          <td class="r">${showPrice ? escapeHtml(formatRupiah(it.unit_price)) : '-'}</td>
          <td class="r">${showPrice ? escapeHtml(formatRupiah(it.amount)) : '-'}</td>
        </tr>`;
    } else {
      rowsHtml += `
        <tr class="blank-row">
          <td class="c">${i + 1}</td>
          <td>&nbsp;</td>
          <td class="c">&nbsp;</td>
          <td class="c">&nbsp;</td>
          <td class="c">☐</td>
          <td class="c">☐</td>
          <td class="c">☐</td>
          <td class="c">☐</td>
          <td class="r">&nbsp;</td>
          <td class="r">&nbsp;</td>
        </tr>`;
    }
  }

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>FM-ADM-02 Job Order — ${escapeHtml(order.no_order)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; color: #111; margin: 0; padding: 12px; background: #fff; }
  .sheet { max-width: 190mm; margin: 0 auto; }
  .header { display: grid; grid-template-columns: 78px 1fr 165px; gap: 10px; align-items: center; border-bottom: 2px solid #0f294a; padding-bottom: 8px; margin-bottom: 8px; }
  .header img { width: 74px; height: auto; object-fit: contain; }
  .company h1 { margin: 0; font-size: 13pt; color: #0f294a; letter-spacing: .3px; }
  .company p { margin: 2px 0 0; font-size: 8pt; color: #334155; line-height: 1.35; }
  .doc-box { border: 1px solid #0f294a; font-size: 8pt; }
  .doc-box div { padding: 3px 6px; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; }
  .doc-box div:last-child { border-bottom: none; }
  .title { text-align: center; font-size: 12pt; font-weight: 700; letter-spacing: .5px; background: #0f294a; color: #fff; padding: 5px; margin-bottom: 8px; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; font-size: 8.5pt; }
  .meta-card { border: 1px solid #94a3b8; padding: 6px 8px; }
  .meta-row { display: grid; grid-template-columns: 112px 8px 1fr; margin-bottom: 3px; }
  .meta-row:last-child { margin-bottom: 0; }
  .meta-row b { color: #0f294a; }
  table { width: 100%; border-collapse: collapse; font-size: 8.2pt; margin-bottom: 8px; }
  th, td { border: 1px solid #334155; padding: 4px 5px; vertical-align: middle; }
  th { background: #e2e8f0; color: #0f172a; font-weight: 700; text-align: center; }
  .blank-row td { height: 22px; }
  .c { text-align: center; }
  .r { text-align: right; white-space: nowrap; }
  .terbilang { border: 1px solid #94a3b8; background: #f8fafc; padding: 5px 8px; font-size: 8.5pt; margin-bottom: 8px; }
  .clauses { border: 1px solid #94a3b8; padding: 6px 8px; font-size: 7.4pt; line-height: 1.35; margin-bottom: 10px; }
  .clauses h3 { margin: 0 0 4px; font-size: 8pt; color: #0f294a; text-transform: uppercase; }
  .clauses ol { margin: 0; padding-left: 16px; }
  .clauses li { margin-bottom: 2px; }
  .signs { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; text-align: center; font-size: 8.5pt; margin-top: 8px; }
  .sign-box { border: 1px solid #94a3b8; padding: 8px; }
  .sign-space { height: 52px; }
  .mode-tag { font-size: 7.5pt; font-weight: 600; color: #475569; text-align: right; margin-top: 4px; }
  @media print { body { padding: 0; } .no-print { display: none !important; } }
</style>
</head>
<body>
<div class="sheet">
  <div class="header">
    <img src="${escapeHtml(logoUrl)}" alt="Logo DAS" />
    <div class="company">
      <h1>PT. DIGITAL AKURASI SISTEM</h1>
      <p>Laboratorium Kalibrasi Terakreditasi KAN (ISO/IEC 17025:2017)<br/>Bukti Pesan &amp; Kaji Ulang Permintaan Kalibrasi (§7.1 &amp; §7.4)</p>
    </div>
    <div class="doc-box">
      <div><span>No. Form</span><b>FM-ADM-02</b></div>
      <div><span>No. Order</span><b>${escapeHtml(order.no_order)}</b></div>
      <div><span>Tanggal</span><b>${escapeHtml(formatDateId(order.order_date))}</b></div>
      <div><span>No. PO</span><b>${escapeHtml(order.po_number || '-')}</b></div>
    </div>
  </div>

  <div class="title">JOB ORDER / BUKTI PESAN KALIBRASI</div>

  <div class="meta-grid">
    <div class="meta-card">
      <div class="meta-row"><b>Pemesan (PO)</b><span>:</span><span>${escapeHtml(order.po_company || '-')}</span></div>
      <div class="meta-row"><b>Alamat PO</b><span>:</span><span>${escapeHtml(order.po_address || '-')}</span></div>
      <div class="meta-row"><b>PIC / Kontak</b><span>:</span><span>${escapeHtml(order.pic || '-')} ${order.phone ? `(${escapeHtml(order.phone)})` : ''}</span></div>
      <div class="meta-row"><b>Email</b><span>:</span><span>${escapeHtml(order.email || '-')}</span></div>
    </div>
    <div class="meta-card">
      <div class="meta-row"><b>Nama Sertifikat</b><span>:</span><span>${escapeHtml(order.cert_company || order.po_company || '-')}</span></div>
      <div class="meta-row"><b>Alamat Sertifikat</b><span>:</span><span>${escapeHtml(order.cert_address || order.po_address || '-')}</span></div>
      <div class="meta-row"><b>Lokasi Kalibrasi</b><span>:</span><span>${isInlab ? '☑' : '☐'} In-Lab &nbsp;&nbsp; ${isOnsite ? '☑' : '☐'} On-Site</span></div>
      <div class="meta-row"><b>Lingkup / KAN</b><span>:</span><span>${escapeHtml((order.labs || []).join(', ') || '-')} (${escapeHtml((order.kan_statuses || []).join('/') || '-')})</span></div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th rowspan="2" style="width:28px;">No</th>
        <th rowspan="2">Nama Alat / Spesifikasi / S/N</th>
        <th rowspan="2" style="width:34px;">Qty</th>
        <th rowspan="2" style="width:42px;">Sat</th>
        <th colspan="4">Acceptance Test (§7.1 / §7.4)</th>
        <th rowspan="2" style="width:82px;">Harga Satuan</th>
        <th rowspan="2" style="width:88px;">Jumlah</th>
      </tr>
      <tr>
        <th style="width:36px;">Fisik</th>
        <th style="width:38px;">Fungsi</th>
        <th style="width:34px;">SDM</th>
        <th style="width:34px;">STD</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
      ${
        showPrice
          ? `
      <tr>
        <td colspan="9" class="r"><b>Sub Total</b></td>
        <td class="r"><b>${escapeHtml(formatRupiah(subTotal))}</b></td>
      </tr>
      <tr>
        <td colspan="9" class="r"><b>PPN</b></td>
        <td class="r">${escapeHtml(formatRupiah(ppnTotal))}</td>
      </tr>
      <tr>
        <td colspan="9" class="r"><b>TOTAL BIAYA</b></td>
        <td class="r"><b>${escapeHtml(formatRupiah(grandTotal))}</b></td>
      </tr>`
          : ''
      }
    </tbody>
  </table>

  ${
    showPrice
      ? `<div class="terbilang"><b>Terbilang:</b> <i># ${escapeHtml(terbilangRupiah(grandTotal))} #</i></div>`
      : ''
  }

  <div class="clauses">
    <h3>Perjanjian Kerja &amp; Kaji Ulang Permintaan (ISO/IEC 17025)</h3>
    <ol>
      <li>Lokasi pelaksanaan kalibrasi: ${isInlab ? '<b>[X] In-Lab</b>' : '[ ] In-Lab'} / ${isOnsite ? '<b>[X] On-Site</b>' : '[ ] On-Site'} sesuai kesepakatan PO.</li>
      <li>Alat yang diterima diperiksa kelengkapan fisik, fungsi dasar, kesiapan SDM &amp; standar acuan (Acceptance Test di atas).</li>
      <li>Apabila alat dalam kondisi rusak/tidak laik kalibrasi saat pemeriksaan awal, laboratorium akan menginformasikan ke pelanggan sebelum tindakan lanjut.</li>
      <li>Metode kalibrasi menggunakan Instruksi Kerja (IK) tervalidasi PT. Digital Akurasi Sistem yang tertelusur ke SI / KAN.</li>
      <li>Sertifikat kalibrasi diterbitkan atas nama dan alamat pemilik sesuai kolom "Nama Sertifikat" di atas; koreksi pasca-terbit memerlukan permohonan tertulis.</li>
      <li>Pernyataan kesesuaian (Decision Rule) hanya dicantumkan apabila diminta secara tertulis oleh pelanggan sebelum pelaksanaan kalibrasi.</li>
      <li>Seluruh informasi dan data pengukuran dijaga kerahasiaannya sesuai klausul §4.2 ISO/IEC 17025:2017.</li>
      <li>Estimasi waktu penyelesaian mengikuti SLA yang disepakati sejak alat diterima lengkap di laboratorium.</li>
      <li>Pengambilan/pengiriman alat dan sertifikat wajib melampirkan Bukti Pesan / BAST serah terima resmi.</li>
      <li>Pembatalan sepihak setelah proses kalibrasi berjalan dapat dikenakan biaya administrasi/inspeksi sesuai ketentuan yang berlaku.</li>
    </ol>
  </div>

  <div class="signs">
    <div class="sign-box">
      <div><b>Pelanggan / Pemesan</b></div>
      <div class="sign-space"></div>
      <div>( ${escapeHtml(order.pic || '........................................')} )</div>
    </div>
    <div class="sign-box">
      <div><b>Diterima &amp; Dikaji Oleh (PT. DAS)</b></div>
      <div class="sign-space"></div>
      <div>( Admin / Penerimaan Lab )</div>
    </div>
  </div>
  <div class="mode-tag">Generated via DAS Kalibrasi Ledger · ${escapeHtml(order.source_month)} · Mode: Pre-Filled</div>
</div>
</body>
</html>`;
}

export type FmTk01Format = 'card_a4' | 'sticker_a4' | 'sticker_thermal';

export interface FmTk01JobLabel {
  id: string;
  no_order: string;
  sheet_row_number: number;
  instrument_name: string;
  qty?: number | null;
  unit?: string | null;
  lingkup_code?: string | null;
  lab?: string | null;
  location?: string | null;
  kan_status?: string | null;
  lab_in_date?: string | null;
  order_date?: string | null;
  target_date?: string | null;
  cert_no?: string | null;
  ledger_stage?: string | null;
  po_company?: string | null;
  cert_company?: string | null;
  receiving_notes?: string | null;
}

export function buildFmTk01BatchHtml(
  jobs: FmTk01JobLabel[],
  blindMode: boolean,
  format: FmTk01Format = 'sticker_a4'
): string {
  const logoUrl = `${window.location.origin}/das-logo.jpg`;
  const titleSuffix =
    jobs.length === 1
      ? `${jobs[0].no_order} #${jobs[0].sheet_row_number}`
      : `Batch ${jobs.length} Alat`;

  const ownerOf = (j: FmTk01JobLabel) =>
    blindMode ? '' : j.cert_company || j.po_company || '';

  if (format === 'sticker_thermal') {
    const labelsHtml = jobs
      .map(
        (it) => `
      <div class="sticker">
        <div class="st-head">
          <img src="${escapeHtml(logoUrl)}" alt="DAS" />
          <div class="st-brand">
            <div class="st-title">FM-TK-01 · KARTU ALAT</div>
            <div class="st-sub">PT. Digital Akurasi Sistem</div>
          </div>
          <div class="st-badge">${escapeHtml(it.no_order)} #${it.sheet_row_number}</div>
        </div>
        <div class="st-name">${escapeHtml(it.instrument_name)}</div>
        <div class="st-grid">
          <div><span>Pemilik:</span> <b>${ownerOf(it) ? escapeHtml(ownerOf(it)) : '&nbsp;'}</b></div>
          <div><span>Lingkup:</span> <b>${escapeHtml(it.lingkup_code || it.lab || '-')} · ${escapeHtml(it.location || 'INLAB')}</b></div>
          <div><span>Masuk:</span> <b>${escapeHtml(formatDateId(it.lab_in_date || it.order_date))}</b></div>
          <div><span>Target:</span> <b>${escapeHtml(formatDateId(it.target_date))}</b></div>
        </div>
        <div class="st-foot">
          <span>☐ Antre</span><span>☐ Kalibrasi</span><span>☐ Selesai</span>
          <span class="st-row">Row ${it.sheet_row_number}</span>
        </div>
      </div>`
      )
      .join('');

    return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>FM-TK-01 Stiker Thermal — ${escapeHtml(titleSuffix)}</title>
<style>
  @page { size: 70mm 40mm; margin: 1.5mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 0; padding: 0; background: #fff; }
  .sticker {
    width: 67mm;
    height: 37mm;
    border: 1px solid #0f294a;
    border-radius: 2mm;
    padding: 2mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-after: always;
    overflow: hidden;
  }
  .sticker:last-child { page-break-after: auto; }
  .st-head { display: grid; grid-template-columns: 11mm 1fr auto; gap: 1.5mm; align-items: center; border-bottom: 1px solid #0f294a; padding-bottom: 1.2mm; }
  .st-head img { width: 10.5mm; height: auto; object-fit: contain; }
  .st-title { font-weight: 700; font-size: 6.8pt; color: #0f294a; line-height: 1.1; }
  .st-sub { font-size: 5.5pt; color: #475569; }
  .st-badge { background: #0f294a; color: #fff; font-weight: 700; font-size: 6.2pt; padding: 1mm 1.5mm; border-radius: 1mm; white-space: nowrap; }
  .st-name { font-weight: 700; font-size: 7.5pt; line-height: 1.2; margin: 1mm 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .st-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.8mm 2mm; font-size: 6pt; color: #1e293b; }
  .st-grid span { color: #64748b; }
  .st-foot { display: flex; align-items: center; justify-content: space-between; border-top: 0.7px dashed #94a3b8; padding-top: 1mm; font-size: 5.8pt; color: #334155; }
  .st-row { font-family: monospace; font-weight: 700; }
</style>
</head>
<body>${labelsHtml || '<p>Belum ada item alat yang dipilih.</p>'}</body>
</html>`;
  }

  if (format === 'sticker_a4') {
    const stickersHtml = jobs
      .map(
        (it) => `
      <div class="sticker">
        <div class="st-head">
          <img src="${escapeHtml(logoUrl)}" alt="DAS" />
          <div class="st-brand">
            <div class="st-title">FM-TK-01 · KARTU IDENTITAS ALAT</div>
            <div class="st-sub">PT. Digital Akurasi Sistem</div>
          </div>
          <div class="st-badge">${escapeHtml(it.no_order)} #${it.sheet_row_number}</div>
        </div>
        <div class="st-name">${escapeHtml(it.instrument_name)}</div>
        <table class="st-tbl">
          <tr>
            <th>Pemilik</th><td colspan="3">${ownerOf(it) ? `<b>${escapeHtml(ownerOf(it))}</b>` : '&nbsp;'}</td>
          </tr>
          <tr>
            <th>Lingkup</th><td>${escapeHtml(it.lingkup_code || it.lab || '-')}</td>
            <th>Lokasi</th><td>${escapeHtml(it.location || 'INLAB')} (${escapeHtml(it.kan_status || 'KAN')})</td>
          </tr>
          <tr>
            <th>Masuk Lab</th><td>${escapeHtml(formatDateId(it.lab_in_date || it.order_date))}</td>
            <th>Target</th><td><b>${escapeHtml(formatDateId(it.target_date))}</b></td>
          </tr>
        </table>
        <div class="st-foot">
          <span>☐ Fisik OK &nbsp; ☐ Fungsi OK &nbsp; ☐ Selesai</span>
          <span class="st-row">Qty ${it.qty ?? 1} ${escapeHtml(it.unit || 'Unit')} · Row #${it.sheet_row_number}</span>
        </div>
      </div>`
      )
      .join('');

    return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>FM-TK-01 Stiker A4 — ${escapeHtml(titleSuffix)}</title>
<style>
  @page { size: A4 portrait; margin: 8mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 0; padding: 0; background: #fff; }
  .sheet-grid {
    display: grid;
    grid-template-columns: repeat(2, 95mm);
    gap: 4mm;
    justify-content: center;
  }
  .sticker {
    width: 95mm;
    height: 52mm;
    border: 1.2px solid #0f294a;
    border-radius: 2.5mm;
    padding: 3mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-inside: avoid;
    break-inside: avoid;
    background: #fff;
  }
  .st-head { display: grid; grid-template-columns: 12mm 1fr auto; gap: 2mm; align-items: center; border-bottom: 1.2px solid #0f294a; padding-bottom: 1.5mm; }
  .st-head img { width: 11.5mm; height: auto; object-fit: contain; }
  .st-title { font-weight: 700; font-size: 7.6pt; color: #0f294a; line-height: 1.15; }
  .st-sub { font-size: 6.4pt; color: #475569; }
  .st-badge { background: #0f294a; color: #fff; font-weight: 700; font-size: 7pt; padding: 1mm 2mm; border-radius: 1.2mm; white-space: nowrap; }
  .st-name { font-weight: 700; font-size: 8.5pt; color: #0f172a; line-height: 1.2; margin: 1.5mm 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  table.st-tbl { width: 100%; border-collapse: collapse; font-size: 6.8pt; }
  table.st-tbl th, table.st-tbl td { border: 0.7px solid #cbd5e1; padding: 1mm 1.5mm; text-align: left; }
  table.st-tbl th { background: #f1f5f9; color: #334155; width: 16mm; white-space: nowrap; }
  .st-foot { display: flex; align-items: center; justify-content: space-between; font-size: 6.4pt; color: #334155; padding-top: 1.2mm; }
  .st-row { font-family: monospace; font-weight: 700; color: #0f294a; }
  @media screen {
    body { padding: 12px; background: #e2e8f0; }
    .sticker { box-shadow: 0 1px 4px rgba(15, 23, 42, 0.12); }
  }
</style>
</head>
<body>
  <div class="sheet-grid">${stickersHtml || '<p>Belum ada item alat yang dipilih.</p>'}</div>
</body>
</html>`;
  }

  const cardsHtml = jobs
    .map(
      (it) => `
    <div class="card">
      <div class="card-head">
        <img src="${escapeHtml(logoUrl)}" alt="DAS" />
        <div>
          <div class="doc-title">FM-TK-01 · KARTU IDENTITAS ALAT</div>
          <div class="sub">PT. Digital Akurasi Sistem</div>
        </div>
        <div class="order-badge">${escapeHtml(it.no_order)} #${it.sheet_row_number}</div>
      </div>
      <table class="info">
        <tr><th>Pemilik / Klien</th><td colspan="3">${ownerOf(it) ? `<b>${escapeHtml(ownerOf(it))}</b>` : '&nbsp;'}</td></tr>
        <tr><th>Nama Alat</th><td colspan="3"><b>${escapeHtml(it.instrument_name)}</b></td></tr>
        <tr><th>No. Order / Baris</th><td>${escapeHtml(it.no_order)} (Row ${it.sheet_row_number})</td><th>Qty / Satuan</th><td>${it.qty ?? 1} ${escapeHtml(it.unit || 'Unit')}</td></tr>
        <tr><th>Lingkup / Lab</th><td>${escapeHtml(it.lingkup_code || '-')} / ${escapeHtml(it.lab || '-')}</td><th>Lokasi / KAN</th><td>${escapeHtml(it.location || 'INLAB')} / ${escapeHtml(it.kan_status || '-')}</td></tr>
        <tr><th>Tgl Masuk Lab</th><td>${escapeHtml(formatDateId(it.lab_in_date || it.order_date))}</td><th>Target Selesai</th><td>${escapeHtml(formatDateId(it.target_date))}</td></tr>
        <tr><th>No. Sertifikat</th><td>${escapeHtml(it.cert_no || '(Belum Terbit)')}</td><th>Tahap Ledger</th><td>${escapeHtml(it.ledger_stage || '-')}</td></tr>
        <tr><th>Cek Penerimaan</th><td colspan="3">${it.receiving_notes ? escapeHtml(it.receiving_notes) : '☐ Fisik Baik &nbsp; ☐ Fungsi Normal &nbsp; ☐ Kelengkapan / Aksesori: ______________________'}</td></tr>
      </table>
    </div>`
    )
    .join('');

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>FM-TK-01 Kartu Alat — ${escapeHtml(titleSuffix)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #111; margin: 0; padding: 12px; }
  .card { border: 1.5px solid #0f294a; padding: 10px; margin-bottom: 12px; page-break-inside: avoid; }
  .card-head { display: grid; grid-template-columns: 52px 1fr auto; gap: 10px; align-items: center; border-bottom: 1.5px solid #0f294a; padding-bottom: 6px; margin-bottom: 8px; }
  .card-head img { width: 48px; height: auto; }
  .doc-title { font-weight: 700; font-size: 10pt; color: #0f294a; }
  .sub { font-size: 7.5pt; color: #475569; }
  .order-badge { background: #0f294a; color: #fff; font-weight: 700; padding: 4px 8px; font-size: 8.5pt; border-radius: 3px; }
  table.info { width: 100%; border-collapse: collapse; font-size: 8.5pt; }
  table.info th, table.info td { border: 1px solid #94a3b8; padding: 4px 6px; text-align: left; }
  table.info th { background: #f1f5f9; width: 115px; color: #334155; }
</style>
</head>
<body>${cardsHtml || '<p>Belum ada item alat yang dipilih.</p>'}</body>
</html>`;
}

export function buildFmTk01Html(
  order: CalibrationOrder,
  items: CalibrationOrderItem[],
  blindMode: boolean,
  format: FmTk01Format = 'sticker_a4'
): string {
  const mapped: FmTk01JobLabel[] = items.map((it) => ({
    id: it.id,
    no_order: order.no_order,
    sheet_row_number: it.sheet_row_number,
    instrument_name: it.instrument_name,
    qty: it.qty,
    unit: it.unit,
    lingkup_code: it.lingkup_code,
    lab: it.lab,
    location: it.location,
    kan_status: it.kan_status,
    lab_in_date: it.lab_in_date,
    order_date: order.order_date,
    target_date: it.target_date,
    cert_no: it.cert_no,
    ledger_stage: it.ledger_stage,
    po_company: order.po_company,
    cert_company: order.cert_company,
  }));
  return buildFmTk01BatchHtml(mapped, blindMode, format);
}
