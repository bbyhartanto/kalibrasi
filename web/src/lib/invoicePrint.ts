import type { CalibrationOrder, CalibrationOrderItem, FinanceInvoice } from '@/types/kalibrasi';
import { escapeHtml, formatDateId, formatRupiah, terbilangRupiah } from './fmAdm02Print';

export function buildInvoiceHtml(
  order: CalibrationOrder,
  items: CalibrationOrderItem[],
  finance?: FinanceInvoice | null
): string {
  const activeItems = items.filter((i) => i.ledger_stage !== 'CANCELLED');
  const isDraft =
    !finance?.invoice_no &&
    !order.invoice_no &&
    (order.lifecycle_status === 'SIAP_DITAGIHKAN' || !order.lifecycle_status);
  const isPaid =
    order.lifecycle_status === 'LUNAS' ||
    ['SL', 'PAID', 'LUNAS'].includes((finance?.payment_status || order.payment_status || '').toUpperCase());

  const invoiceNo = finance?.invoice_no || order.invoice_no || 'DRAFT — BELUM DITERBITKAN';
  const billingDate = formatDateId(finance?.billing_date || new Date().toISOString().slice(0, 10));
  const dueDate = finance?.due_date ? formatDateId(finance.due_date) : '30 hari sejak tanggal invoice';

  const dppSum = activeItems.reduce((acc, it) => acc + Number(it.amount || 0), 0);
  const ppnSum = activeItems.reduce((acc, it) => acc + Number(it.ppn || 0), 0);
  const pphSum = activeItems.reduce((acc, it) => acc + Number(it.pph || 0), 0);
  const transportSum = activeItems.reduce((acc, it) => acc + Number(it.transport_fee || 0), 0);
  const computedSub = dppSum + ppnSum + transportSum - pphSum;

  const grandTotal =
    Number(finance?.sub_total || 0) ||
    Number(order.effective_value || 0) ||
    Number(order.sub_total || 0) ||
    computedSub;

  const totalPaid = Number(finance?.total_paid ?? order.total_paid ?? 0);
  const balanceDue = isPaid ? 0 : Math.max(0, Number(finance?.balance_due ?? grandTotal - totalPaid));

  const rowsHtml = activeItems
    .map((it, idx) => {
      const qty = Number(it.qty ?? 1);
      const unitPrice = Number(it.unit_price || 0);
      const amount = Number(it.amount || unitPrice * qty);
      return `
        <tr>
          <td class="c">${idx + 1}</td>
          <td>
            <div class="item-name">${escapeHtml(it.instrument_name)}</div>
            <div class="item-sub">
              ${escapeHtml(it.ik_code || it.lab || '-')} · ${escapeHtml(it.kan_status || 'KAN')} · ${escapeHtml(it.location || 'INLAB')}
              ${it.cert_no ? ` · Sert: <strong>${escapeHtml(it.cert_no)}</strong>` : ''}
            </div>
          </td>
          <td class="c">${qty} ${escapeHtml(it.unit || 'Unit')}</td>
          <td class="r">${formatRupiah(unitPrice)}</td>
          <td class="r"><strong>${formatRupiah(amount)}</strong></td>
        </tr>`;
    })
    .join('');

  const watermark = isPaid
    ? '<div class="stamp stamp-paid">LUNAS</div>'
    : isDraft
      ? '<div class="stamp stamp-draft">DRAFT INVOICE</div>'
      : '';

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>Invoice ${escapeHtml(invoiceNo)} — ${escapeHtml(order.no_order)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm 14mm 14mm 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f172a;
      font-size: 11.5px;
      line-height: 1.45;
      background: #ffffff;
      position: relative;
    }
    .sheet { max-width: 780px; margin: 0 auto; position: relative; }
    .stamp {
      position: fixed;
      top: 42%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-24deg);
      font-size: 54px;
      font-weight: 900;
      letter-spacing: 0.14em;
      padding: 10px 26px;
      border-radius: 12px;
      border: 6px solid;
      opacity: 0.14;
      pointer-events: none;
      z-index: 0;
    }
    .stamp-draft { color: #0284c7; border-color: #0284c7; }
    .stamp-paid { color: #059669; border-color: #059669; }

    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2.5px solid #0f294a;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .company-left { display: flex; gap: 12px; align-items: center; }
    .logo { width: 58px; height: 58px; object-fit: contain; border-radius: 6px; }
    .co-name { font-size: 16px; font-weight: 800; color: #0f294a; letter-spacing: 0.02em; }
    .co-sub { font-size: 10.5px; color: #475569; max-width: 340px; }
    .inv-title { text-align: right; }
    .inv-title h1 { margin: 0; font-size: 22px; color: #0f294a; letter-spacing: 0.08em; }
    .inv-no { font-family: ui-monospace, Menlo, monospace; font-size: 12px; font-weight: 700; color: #0284c7; margin-top: 3px; }
    .inv-badge {
      display: inline-block;
      margin-top: 5px;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
    }
    .badge-draft { background: #e0f2fe; color: #0369a1; border: 1px solid #7dd3fc; }
    .badge-billed { background: #e0e7ff; color: #3730a3; border: 1px solid #a5b4fc; }
    .badge-paid { background: #dcfce7; color: #166534; border: 1px solid #86efac; }

    .meta-grid {
      display: grid;
      grid-template-columns: 1.25fr 1fr;
      gap: 14px;
      margin-bottom: 16px;
    }
    .meta-box {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .meta-kicker {
      font-size: 9.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #64748b;
      margin-bottom: 4px;
    }
    .meta-row { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 2px; }
    .meta-row span:first-child { color: #64748b; }
    .meta-row strong { color: #0f172a; }

    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 9px; vertical-align: top; }
    th {
      background: #0f294a;
      color: #ffffff;
      font-size: 10.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .c { text-align: center; }
    .r { text-align: right; white-space: nowrap; }
    .item-name { font-weight: 700; color: #0f172a; }
    .item-sub { font-size: 10px; color: #475569; margin-top: 2px; }

    .bottom-grid {
      display: grid;
      grid-template-columns: 1.25fr 1fr;
      gap: 14px;
      align-items: start;
    }
    .terbilang {
      border: 1px dashed #94a3b8;
      background: #f8fafc;
      border-radius: 8px;
      padding: 9px 12px;
      font-size: 11px;
    }
    .terbilang strong { display: block; font-size: 9.5px; color: #64748b; text-transform: uppercase; margin-bottom: 3px; }
    .bank-box {
      margin-top: 10px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 9px 12px;
      font-size: 10.8px;
    }
    .totals { width: 100%; border-collapse: collapse; }
    .totals td { border: 1px solid #cbd5e1; padding: 6px 9px; }
    .totals .grand td { background: #0f294a; color: #ffffff; font-weight: 800; font-size: 12.5px; }
    .totals .due td { background: #fef2f2; color: #991b1b; font-weight: 800; }
    .totals .paid td { background: #f0fdf4; color: #166534; font-weight: 800; }

    .sign-row {
      margin-top: 24px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .sign-note { font-size: 10px; color: #64748b; max-width: 380px; }
    .sign-box { text-align: center; width: 220px; }
    .sign-space { height: 58px; }
    .sign-line { border-top: 1px solid #334155; padding-top: 4px; font-weight: 700; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  ${watermark}
  <div class="sheet">
    <div class="header">
      <div class="company-left">
        <img src="${window.location.origin}/das-logo.jpg" alt="Logo DAS" class="logo" onerror="this.style.display='none'" />
        <div>
          <div class="co-name">PT. DIGITAL AKURASI SISTEM</div>
          <div class="co-sub">
            Laboratorium Kalibrasi Terakreditasi KAN (ISO/IEC 17025)<br/>
            Email: finance@das.co.id · Web: das.tempa.dev
          </div>
        </div>
      </div>
      <div class="inv-title">
        <h1>${isDraft ? 'DRAFT INVOICE' : 'INVOICE'}</h1>
        <div class="inv-no">${escapeHtml(invoiceNo)}</div>
        <span class="inv-badge ${isPaid ? 'badge-paid' : isDraft ? 'badge-draft' : 'badge-billed'}">
          ${isPaid ? '✓ LUNAS (SL)' : isDraft ? 'SIAP DITAGIHKAN' : 'SEDANG DITAGIHKAN'}
        </span>
      </div>
    </div>

    <div class="meta-grid">
      <div class="meta-box">
        <div class="meta-kicker">Ditagihkan Kepada (Bill To)</div>
        <div style="font-size:13px;font-weight:800;color:#0f172a;">${escapeHtml(order.po_company || order.cert_company || '-')}</div>
        <div style="color:#475569;margin-top:2px;">${escapeHtml(order.po_address || order.cert_address || '-')}</div>
        ${order.pic ? `<div style="margin-top:4px;color:#334155;">Attn: <strong>${escapeHtml(order.pic)}</strong> ${order.phone ? `(${escapeHtml(order.phone)})` : ''}</div>` : ''}
        ${finance?.npwp_no ? `<div style="margin-top:2px;color:#475569;">NPWP: <strong>${escapeHtml(finance.npwp_no)}</strong></div>` : ''}
      </div>

      <div class="meta-box">
        <div class="meta-kicker">Referensi Order &amp; Penagihan</div>
        <div class="meta-row"><span>No Order:</span><strong>${escapeHtml(order.no_order)}</strong></div>
        <div class="meta-row"><span>No PO Klien:</span><strong>${escapeHtml(order.po_number || 'Tanpa PO')}</strong></div>
        <div class="meta-row"><span>Tanggal Invoice:</span><strong>${escapeHtml(billingDate)}</strong></div>
        <div class="meta-row"><span>Jatuh Tempo:</span><strong>${escapeHtml(dueDate)}</strong></div>
        <div class="meta-row"><span>Kelengkapan Alat:</span><strong>${order.items_completed_count ?? activeItems.length} / ${order.items_total_active ?? activeItems.length} Selesai</strong></div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:36px;" class="c">No</th>
          <th>Deskripsi Jasa Kalibrasi &amp; Nomor Sertifikat</th>
          <th style="width:74px;" class="c">Qty</th>
          <th style="width:116px;" class="r">Harga Satuan</th>
          <th style="width:124px;" class="r">Jumlah</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="5" class="c">Tidak ada item kalibrasi.</td></tr>'}
      </tbody>
    </table>

    <div class="bottom-grid">
      <div>
        <div class="terbilang">
          <strong>Terbilang</strong>
          <em># ${escapeHtml(terbilangRupiah(grandTotal))} #</em>
        </div>
        <div class="bank-box">
          <div class="meta-kicker">Instruksi Pembayaran</div>
          <div><strong>Bank Mandiri / BCA — a.n. PT. Digital Akurasi Sistem</strong></div>
          <div style="color:#475569;margin-top:2px;">Cantumkan No Order <strong>${escapeHtml(order.no_order)}</strong> atau No Invoice pada berita transfer dan kirim bukti bayar ke Finance DAS.</div>
        </div>
      </div>

      <table class="totals">
        <tbody>
          ${dppSum > 0 ? `<tr><td>DPP / Jasa Kalibrasi</td><td class="r">${formatRupiah(dppSum)}</td></tr>` : ''}
          ${transportSum > 0 ? `<tr><td>Akomodasi / Transport</td><td class="r">${formatRupiah(transportSum)}</td></tr>` : ''}
          ${ppnSum > 0 ? `<tr><td>PPN (11%)</td><td class="r">${formatRupiah(ppnSum)}</td></tr>` : ''}
          ${pphSum > 0 ? `<tr><td>Potongan PPh 23</td><td class="r">- ${formatRupiah(pphSum)}</td></tr>` : ''}
          <tr class="grand"><td>TOTAL TAGIHAN</td><td class="r">${formatRupiah(grandTotal)}</td></tr>
          ${totalPaid > 0 ? `<tr class="paid"><td>Sudah Dibayar</td><td class="r">${formatRupiah(totalPaid)}</td></tr>` : ''}
          <tr class="${balanceDue > 0 ? 'due' : 'paid'}"><td>${balanceDue > 0 ? 'Sisa Tagihan' : 'Status Pelunasan'}</td><td class="r">${balanceDue > 0 ? formatRupiah(balanceDue) : 'LUNAS (Rp 0)'}</td></tr>
        </tbody>
      </table>
    </div>

    <div class="sign-row">
      <div class="sign-note">
        Dokumen ini diterbitkan oleh Audit Ledger PT. Digital Akurasi Sistem setelah 100% pekerjaan kalibrasi pada PO <strong>${escapeHtml(order.no_order)}</strong> disetujui (ISO/IEC 17025 §7.8).
      </div>
      <div class="sign-box">
        <div>Hormat Kami,</div>
        <div style="font-weight:700;color:#0f294a;">PT. Digital Akurasi Sistem</div>
        <div class="sign-space"></div>
        <div class="sign-line">Finance &amp; Administration</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}
