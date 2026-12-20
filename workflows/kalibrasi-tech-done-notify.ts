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

const webhookNotify = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Notify Manager Teknik',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/tech/notify-submitted',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { itemId: '' } }],
});

const parseReq = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Notify Request',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const raw = $input.first().json || {};
const body = raw.body && typeof raw.body === 'object' ? raw.body : raw;
const itemId = String(body.itemId ?? body.item_id ?? '').trim();
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!uuidRe.test(itemId)) {
  return [{ json: { valid: false, httpStatus: 400, ok: false, message: 'itemId wajib UUID valid.' } }];
}
return [{ json: { valid: true, itemId } }];`,
    },
  },
  output: [{ valid: true, itemId: '' }],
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

const fetchSubmitCtx = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Item & Managers (Supabase)',
    credentials: supabaseSyncCred,
    parameters: {
      method: 'POST',
      url: `${SUPABASE_URL}/rest/v1/rpc/rpc_get_item_for_tech_submit`,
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
  output: [{ statusCode: 200, body: { ok: true, item: {}, managers: [] } }],
});

const buildEmail = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Manager Review Email',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const res = $input.first().json || {};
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
const managers = Array.isArray(res.body.managers) ? res.body.managers : [];
const isRealEmail = (e) => {
  const s = String(e || '').trim().toLowerCase();
  return Boolean(s && /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(s) && !/\\.(sim|local|test|example|invalid)$/i.test(s));
};

// Prefer real DESPATCHMENT / QUALITY_MANAGER email, fallback to real SUPER_ADMIN email (prototype)
const realManagers = managers.filter((m) => isRealEmail(m.email));
const targetMgr =
  realManagers.find((m) => m.role === 'DESPATCHMENT') ||
  realManagers.find((m) => m.role === 'QUALITY_MANAGER') ||
  realManagers[0] ||
  null;

if (!targetMgr) {
  return [{
    json: {
      shouldSend: false,
      httpStatus: 200,
      ok: true,
      emailSent: false,
      message: 'Tidak ada Manager Teknik dengan alamat email real.',
    },
  }];
}

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const approveUrl = 'https://das.tempa.dev/despatch';
const sheetUrl = item.worksheet_spreadsheet_id
  ? 'https://docs.google.com/spreadsheets/d/' + item.worksheet_spreadsheet_id + '/edit'
  : null;

const subject = '[DAS Kalibrasi] Siap Approve: ' + item.no_order + ' #' + item.sheet_row_number + ' — ' + (item.ik_code || item.lingkup_code || 'Alat');
const html =
  '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;background:#f8fafc;padding:24px;">' +
    '<div style="background:#0f294a;color:#ffffff;padding:20px 24px;border-radius:14px 14px 0 0;">' +
      '<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#34d399;font-weight:700;">PT. DIGITAL AKURASI SISTEM · PERMINTAAN APPROVAL (§7.8)</div>' +
      '<h1 style="margin:6px 0 0;font-size:19px;">Pekerjaan Kalibrasi Selesai &amp; Siap Di-Approve</h1>' +
    '</div>' +
    '<div style="background:#ffffff;padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 14px 14px;">' +
      '<p style="margin:0 0 14px;font-size:14px;">Halo <b>' + esc(targetMgr.full_name || 'Manager Teknik') + '</b>,</p>' +
      '<p style="margin:0 0 18px;font-size:13px;color:#475569;line-height:1.5;">Teknisi <b>' + esc(item.assigned_technician_name || '-') + '</b> telah menyelesaikan pekerjaan kalibrasi berikut dan mengirimkannya untuk verifikasi &amp; approval Anda di Web App.</p>' +
      '<table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px;border:1px solid #e2e8f0;">' +
        '<tr style="background:#f8fafc;"><td style="padding:9px 12px;color:#64748b;width:38%;border-bottom:1px solid #e2e8f0;">No Order / PO</td><td style="padding:9px 12px;font-weight:700;font-family:monospace;border-bottom:1px solid #e2e8f0;">' + esc(item.no_order) + ' (Row #' + esc(item.sheet_row_number) + ')' + (item.po_number ? ' · ' + esc(item.po_number) : '') + '</td></tr>' +
        '<tr><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Perusahaan / Pemilik</td><td style="padding:9px 12px;font-weight:700;border-bottom:1px solid #e2e8f0;">' + esc(item.cert_company || item.po_company || '-') + '</td></tr>' +
        '<tr style="background:#f8fafc;"><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Nama Alat</td><td style="padding:9px 12px;font-weight:700;border-bottom:1px solid #e2e8f0;">' + esc(item.instrument_name) + '</td></tr>' +
        '<tr><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Lingkup / Metode IK</td><td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;"><b>' + esc(item.lingkup_code || '-') + '</b> · ' + esc(item.ik_code || '-') + '</td></tr>' +
        '<tr style="background:#f8fafc;"><td style="padding:9px 12px;color:#64748b;">Progress PO (Pooling)</td><td style="padding:9px 12px;font-weight:700;color:#0369a1;">' + esc(item.items_completed_count) + ' / ' + esc(item.items_total_active) + ' alat selesai · Status: ' + esc(item.lifecycle_status) + '</td></tr>' +
      '</table>' +
      '<div style="text-align:center;margin:22px 0;">' +
        '<a href="' + esc(approveUrl) + '" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;margin-right:8px;">✓ Buka Web App &amp; Approve</a>' +
        (sheetUrl ? '<a href="' + esc(sheetUrl) + '" style="display:inline-block;background:#e2e8f0;color:#0f172a;text-decoration:none;font-weight:700;font-size:13px;padding:12px 18px;border-radius:10px;">📄 Lihat Worksheet</a>' : '') +
      '</div>' +
      '<div style="font-size:11.5px;color:#64748b;line-height:1.5;border-top:1px solid #e2e8f0;padding-top:12px;">' +
        'Begitu Anda mengklik <b>Approve &amp; Terbitkan PDF (§7.8)</b>, sistem otomatis mencabut akses teknisi, melakukan Late-Binding pemilik, mengekspor PDF final ber-SHA-256, dan menerbitkan <b>Draft Invoice</b> begitu seluruh alat pada PO <code>' + esc(item.no_order) + '</code> selesai.' +
      '</div>' +
    '</div>' +
  '</div>';

return [{
  json: {
    shouldSend: true,
    emailTo: targetMgr.email,
    managerName: targetMgr.full_name,
    subject,
    html,
    itemId: item.id,
    noOrder: item.no_order,
  },
}];`,
    },
  },
  output: [{ shouldSend: true, emailTo: '', subject: '', html: '' }],
});

const ifShouldSend = ifElse({
  version: 2.4,
  config: {
    name: 'Should Send Email?',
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
    name: 'Send Manager Review Email (SMTP)',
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
    name: 'Build Notify Response',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const prep = $('Build Manager Review Email').first().json;
const res = $input.first().json || {};
const sent = Boolean(!res.error && (res.messageId || (Array.isArray(res.accepted) && res.accepted.length > 0)));
return [{
  json: {
    httpStatus: 200,
    ok: true,
    emailSent: sent,
    emailTo: sent ? prep.emailTo : null,
    managerName: prep.managerName,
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
    name: 'Respond Notify JSON',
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

export default workflow('KalTechDoneMail1', '[CORE] Technician Completion Email to Manager Teknik')
  .add(
    webhookNotify
      .to(parseReq)
      .to(
        ifValid
          .onTrue(
            fetchSubmitCtx
              .to(buildEmail)
              .to(
                ifShouldSend
                  .onTrue(sendEmail.to(buildResp).to(respondJson))
                  .onFalse(respondJson)
              )
          )
          .onFalse(respondJson)
      )
  );
