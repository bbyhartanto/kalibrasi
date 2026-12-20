import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

const SUPABASE_URL = 'https://dxbgvrvwjdrrhqmjwqqk.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_oVc9PIPFo70SMFTehqAHvQ_DdDMKx6B';

const supabaseSyncCred = {
  httpHeaderAuth: {
    id: 'KalSupaSyncAuth1',
    name: 'Kalibrasi Supabase Reconciler Auth',
  },
};

const smtpCred = {
  smtp: {
    id: '0d6DmjmZNgFwOyLb',
    name: 'SMTP account',
  },
};

const corsHeaders = {
  entries: [
    { name: 'Access-Control-Allow-Origin', value: '*' },
    { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
    { name: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization' },
  ],
};

const webhookRev = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Notify Technician Revision',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/tech/notify-revision',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { itemId: '', notes: '', reviewerName: '' } }],
});

const parseReq = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Revision Notify Request',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const raw = $input.first().json || {};
const body = raw.body && typeof raw.body === 'object' ? raw.body : raw;
const itemId = String(body.itemId ?? body.item_id ?? '').trim();
const notes = String(body.notes ?? '').trim();
const reviewerName = String(body.reviewerName ?? '').trim();
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!uuidRe.test(itemId)) {
  return [{ json: { valid: false, httpStatus: 400, ok: false, message: 'itemId wajib UUID valid.' } }];
}
return [{ json: { valid: true, itemId, notes, reviewerName } }];`,
    },
  },
  output: [{ valid: true, itemId: '', notes: '', reviewerName: '' }],
});

const ifValid = ifElse({
  version: 2.4,
  config: {
    name: 'Is Request Valid?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'req-valid',
            leftValue: expr('{{ $json.valid }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const fetchRevCtx = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Blind Revision Context (Supabase)',
    credentials: supabaseSyncCred,
    parameters: {
      method: 'POST',
      url: `${SUPABASE_URL}/rest/v1/rpc/rpc_get_item_for_revision_email`,
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: 'apikey', value: SUPABASE_PUBLISHABLE_KEY },
          { name: 'Content-Type', value: 'application/json' },
          { name: 'Accept', value: 'application/json' },
        ],
      },
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ p_item_id: $json.itemId }) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 200, body: { ok: true, item: {}, revision: {} } }],
});

const buildRevEmail = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Technician Revision Email',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const req = $('Parse Revision Notify Request').first().json;
const res = $input.first().json || {};
if ((res.statusCode || 200) >= 400 || !res.body?.item) {
  return [{
    json: {
      shouldSend: false,
      httpStatus: res.statusCode >= 400 ? res.statusCode : 404,
      ok: false,
      message: res.body?.message || 'Item tidak ditemukan di Supabase.',
    },
  }];
}

const item = res.body.item;
const rev = res.body.revision || {};
const revisionNotes = req.notes || String(rev.notes || '').trim();
const reviewerName = req.reviewerName || String(rev.reviewer_name || 'Manager Teknik').trim();

if (!revisionNotes) {
  return [{
    json: {
      shouldSend: false,
      httpStatus: 400,
      ok: false,
      message: 'Catatan revisi wajib diisi sebelum mengirim email revisi.',
    },
  }];
}

const techEmail = String(item.technician_email || '').trim().toLowerCase();
const isSimulated = /\\.(sim|local|test|example|invalid)$/i.test(techEmail);
const isRealEmail = Boolean(techEmail && /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(techEmail) && !isSimulated);

if (!isRealEmail) {
  return [{
    json: {
      shouldSend: false,
      httpStatus: 200,
      ok: true,
      emailSent: false,
      message: techEmail ? 'Email simulasi (' + techEmail + ') dilewati.' : 'Teknisi belum memiliki alamat email.',
    },
  }];
}

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const sheetUrl = item.worksheet_spreadsheet_id
  ? 'https://docs.google.com/spreadsheets/d/' + item.worksheet_spreadsheet_id + '/edit'
  : null;

const subject = '[DAS Kalibrasi] PERLU REVISI: ' + item.no_order + ' #' + item.sheet_row_number + ' — ' + (item.ik_code || item.lingkup_code || 'Worksheet');
const html =
  '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;background:#f8fafc;padding:24px;">' +
    '<div style="background:#9a3412;color:#ffffff;padding:20px 24px;border-radius:14px 14px 0 0;">' +
      '<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#fed7aa;font-weight:700;">PT. DIGITAL AKURASI SISTEM · PERMINTAAN REVISI (ISO/IEC 17025 §7.10 &amp; §4.1 BLIND)</div>' +
      '<h1 style="margin:6px 0 0;font-size:19px;">Pekerjaan Kalibrasi Memerlukan Revisi</h1>' +
    '</div>' +
    '<div style="background:#ffffff;padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 14px 14px;">' +
      '<p style="margin:0 0 14px;font-size:14px;">Halo <b>' + esc(item.assigned_technician_name || 'Teknisi') + '</b>,</p>' +
      '<p style="margin:0 0 16px;font-size:13px;color:#475569;line-height:1.5;"><b>' + esc(reviewerName) + '</b> meminta revisi terhadap hasil kalibrasi Anda sebelum dapat disetujui. Mohon perbaiki sesuai catatan berikut:</p>' +
      '<div style="background:#fffbeb;border:2px solid #f59e0b;border-radius:10px;padding:14px 16px;margin-bottom:20px;">' +
        '<div style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.05em;color:#b45309;margin-bottom:6px;">📌 Catatan Revisi dari ' + esc(reviewerName) + '</div>' +
        '<div style="font-size:14px;font-weight:600;color:#78350f;line-height:1.55;white-space:pre-wrap;">' + esc(revisionNotes) + '</div>' +
      '</div>' +
      '<table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px;border:1px solid #e2e8f0;">' +
        '<tr style="background:#f8fafc;"><td style="padding:9px 12px;color:#64748b;width:38%;border-bottom:1px solid #e2e8f0;">No Order / Baris</td><td style="padding:9px 12px;font-weight:700;font-family:monospace;border-bottom:1px solid #e2e8f0;">' + esc(item.no_order) + ' (Row #' + esc(item.sheet_row_number) + ')</td></tr>' +
        '<tr><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Nama Alat</td><td style="padding:9px 12px;font-weight:700;border-bottom:1px solid #e2e8f0;">' + esc(item.instrument_name) + '</td></tr>' +
        '<tr style="background:#f8fafc;"><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Lingkup / Metode IK</td><td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;"><b>' + esc(item.lingkup_code || '-') + '</b> · ' + esc(item.ik_code || '-') + '</td></tr>' +
        '<tr><td style="padding:9px 12px;color:#64748b;">Identitas Pemilik</td><td style="padding:9px 12px;color:#0f766e;font-weight:700;">[BLIND — Disensor sesuai ISO/IEC 17025 §4.1]</td></tr>' +
      '</table>' +
      (sheetUrl
        ? '<div style="text-align:center;margin:22px 0;"><a href="' + esc(sheetUrl) + '" style="display:inline-block;background:#d97706;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">📄 Buka Blind Worksheet untuk Revisi</a></div>'
        : '') +
      '<div style="font-size:11.5px;color:#64748b;line-height:1.5;border-top:1px solid #e2e8f0;padding-top:12px;">' +
        'Setelah koreksi selesai pada tab <code>worksheet data</code>, jalankan ulang <b>Pre-Audit KAN</b> &amp; <b>Generate 8 Tab</b> melalui Chrome Extension, lalu klik <b>✓ Selesai &amp; Kirim Email ke Manager Teknik</b>.' +
      '</div>' +
    '</div>' +
  '</div>';

return [{
  json: {
    shouldSend: true,
    emailTo: techEmail,
    technicianName: item.assigned_technician_name,
    reviewerName,
    revisionNotes,
    subject,
    html,
  },
}];`,
    },
  },
  output: [{ shouldSend: true, emailTo: '', subject: '', html: '' }],
});

const ifShouldSend = ifElse({
  version: 2.4,
  config: {
    name: 'Should Send Revision Email?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'should-send',
            leftValue: expr('{{ $json.shouldSend }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const sendEmail = node({
  type: 'n8n-nodes-base.emailSend',
  version: 2.1,
  config: {
    name: 'Send Revision Email (SMTP)',
    credentials: smtpCred,
    parameters: {
      fromEmail: 'DAS Kalibrasi <work.bobbyhartanto@gmail.com>',
      toEmail: expr('{{ $json.emailTo }}'),
      subject: expr('{{ $json.subject }}'),
      emailFormat: 'html',
      html: expr('{{ $json.html }}'),
      options: { appendAttribution: false },
    },
  },
  output: [{ accepted: [], messageId: '' }],
});

const buildResp = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Revision Notify Response',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const prep = $('Build Technician Revision Email').first().json;
const res = $input.first().json || {};
const sent = Boolean(!res.error && (res.messageId || (Array.isArray(res.accepted) && res.accepted.length > 0)));
return [{
  json: {
    httpStatus: 200,
    ok: true,
    emailSent: sent,
    emailTo: sent ? prep.emailTo : null,
    technicianName: prep.technicianName,
    reviewerName: prep.reviewerName,
    revisionNotes: prep.revisionNotes,
    messageId: res.messageId || null,
    error: res.error ? (res.error.message || JSON.stringify(res.error)) : null,
  },
}];`,
    },
  },
  output: [{ ok: true, emailSent: true }],
});

const respondJson = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Revision Notify JSON',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: {
        responseCode: expr('={{ $json.httpStatus || 200 }}'),
        responseHeaders: corsHeaders,
      },
    },
  },
  output: [{ ok: true }],
});

export default workflow('KalTechRevMail1', '[CORE] Revision Request Email to Technician')
  .add(
    webhookRev
      .to(parseReq)
      .to(
        ifValid
          .onTrue(
            fetchRevCtx
              .to(buildRevEmail)
              .to(
                ifShouldSend
                  .onTrue(sendEmail.to(buildResp).to(respondJson))
                  .onFalse(respondJson)
              )
          )
          .onFalse(respondJson)
      )
  );
