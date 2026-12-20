import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

const SUPABASE_URL = 'https://dxbgvrvwjdrrhqmjwqqk.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_oVc9PIPFo70SMFTehqAHvQ_DdDMKx6B';

const googleDriveOAuthCred = {
  googleDriveOAuth2Api: {
    id: 'r6jnND27Q9V0h9af',
    name: 'Google Drive account',
  },
};

const googleServiceAccountCred = {
  googleApi: {
    id: '1AFOWeD24g4FkCgQ',
    name: 'Google Service Account account',
  },
};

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
    { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
  ],
};

const webhookProvision = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Provision Blind Worksheet',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/despatch/provision-worksheet',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { itemId: '', forceRecreate: false, sendEmail: true } }],
});

const parseRequest = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Provision Request',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const raw = $input.first().json || {};
const body = raw.body && typeof raw.body === 'object' ? raw.body : raw;
const itemId = String(body.itemId ?? body.item_id ?? '').trim();
const forceRecreate = Boolean(
  body.forceRecreate === true ||
  String(body.forceRecreate ?? '').toLowerCase() === 'true'
);
const sendEmail = body.sendEmail === false || String(body.sendEmail ?? '').toLowerCase() === 'false'
  ? false
  : true;

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!uuidRe.test(itemId)) {
  return [{
    json: {
      valid: false,
      httpStatus: 400,
      ok: false,
      status: 'error',
      message: 'itemId wajib berformat UUID valid.',
    },
  }];
}

return [{
  json: {
    valid: true,
    itemId,
    forceRecreate,
    sendEmail,
  },
}];`,
    },
  },
  output: [{ valid: true, itemId: '', forceRecreate: false, sendEmail: true }],
});

const ifValidRequest = ifElse({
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

const fetchItem = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Blind Item from Supabase',
    credentials: supabaseSyncCred,
    parameters: {
      method: 'POST',
      url: `${SUPABASE_URL}/rest/v1/rpc/rpc_get_item_for_provision`,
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
  output: [{ statusCode: 200, body: { ok: true, item: {} } }],
});

const buildCopyPlan = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Copy Plan',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const req = $('Parse Provision Request').first().json;
const res = $input.first().json || {};

if ((res.statusCode || 200) >= 400 || !res.body?.item) {
  return [{
    json: {
      shouldCopy: false,
      httpStatus: res.statusCode >= 400 ? res.statusCode : 404,
      ok: false,
      status: 'error',
      message: res.body?.message || 'Gagal membaca item kalibrasi dari Supabase.',
      detail: res.body || null,
    },
  }];
}

const item = res.body.item;
const existingId = String(item.worksheet_spreadsheet_id || '').trim();

if (existingId && !req.forceRecreate) {
  return [{
    json: {
      shouldCopy: false,
      httpStatus: 200,
      ok: true,
      status: 'existing',
      itemId: item.id,
      noOrder: item.no_order,
      sheetRowNumber: item.sheet_row_number,
      spreadsheetId: existingId,
      spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/' + existingId + '/edit',
      emailSent: false,
      message: 'Blind Worksheet sudah tersedia untuk item ini.',
    },
  }];
}

const DEFAULT_TEMPLATE_ID = '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s';
const FALLBACK_WORKSHEET_FOLDER = '1_vE4Zh8WVCGiH_5tN4EiTB1puQw98l0F';

const templateSpreadsheetId = String(item.template_spreadsheet_id || '').trim() || DEFAULT_TEMPLATE_ID;
const usedFallbackTemplate = !String(item.template_spreadsheet_id || '').trim();
const targetFolderId = String(item.target_folder_id || '').trim() || FALLBACK_WORKSHEET_FOLDER;
const targetFolderName = String(item.target_folder_name || '07_Worksheet').trim();

const safePart = (s, maxLen) => String(s || '')
  .replace(/[^a-zA-Z0-9,._-]+/g, '_')
  .replace(/_+/g, '_')
  .replace(/^_|_$/g, '')
  .slice(0, maxLen);

const ikSlug = safePart(item.ik_code || item.lingkup_code || 'WS', 24);
const alatSlug = safePart(item.instrument_name || 'Alat', 42);
const fileName = '[BLIND] ' + item.no_order + '_R' + item.sheet_row_number + '_' + ikSlug + '_' + alatSlug;

const formatIdDate = (iso) => {
  if (!iso) return '';
  const m = String(iso).match(/^(\\d{4})-(\\d{2})-(\\d{2})/);
  if (!m) return String(iso);
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  const monthIdx = Number(m[2]) - 1;
  return Number(m[3]) + ' ' + (months[monthIdx] || m[2]) + ' ' + m[1];
};

const snMatch = String(item.instrument_name || '').match(/\\(S\\/N\\s*([^)]+)\\)/i);
const extractedSn = snMatch ? snMatch[1].trim() : '';

const tab = "'worksheet data'";
const clearRanges = [
  tab + '!AE3:AF4',
  tab + '!I8:I10',
  tab + '!I13:I17',
  tab + '!AC7:AC11',
  tab + '!AC13',
  tab + '!G24',
  tab + '!D28:D32',
  tab + '!K28:K32',
  tab + '!V28:V32',
  tab + '!AC28:AC32',
  tab + '!L37:L46',
  tab + '!R37:R46',
  tab + '!AD37:AD46',
  tab + '!L51',
  tab + '!P51',
  tab + '!T51',
  tab + '!X51',
  tab + '!AB51',
];

const blindOwnerLabel = '[BLIND — ' + item.no_order + ' #' + item.sheet_row_number + ']';
const blindAddrLabel = '[BLIND — ISO/IEC 17025 §4.1 Impartiality]';
const tglTerima = formatIdDate(item.lab_in_date || item.order_date);
const tglTarget = formatIdDate(item.target_date);

const updateData = [
  { range: tab + '!AE3', values: [[item.no_order]] },
  { range: tab + '!I7', values: [[item.instrument_name]] },
  { range: tab + '!I16', values: [[blindOwnerLabel]] },
  { range: tab + '!I17', values: [[blindAddrLabel]] },
];
if (extractedSn) {
  updateData.push({ range: tab + '!I10', values: [[extractedSn]] });
}
if (tglTerima) {
  updateData.push({ range: tab + '!I13', values: [[tglTerima]] });
}
if (item.assigned_technician_name) {
  updateData.push({ range: tab + '!AC13', values: [[item.assigned_technician_name]] });
}

const techEmail = String(item.technician_email || '').trim().toLowerCase();
const isSimulatedDomain = /\\.(sim|local|test|example|invalid)$/i.test(techEmail);
const hasRealEmail = Boolean(techEmail && /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(techEmail) && !isSimulatedDomain);

return [{
  json: {
    shouldCopy: true,
    sendEmailRequested: req.sendEmail,
    itemId: item.id,
    noOrder: item.no_order,
    sheetRowNumber: item.sheet_row_number,
    instrumentName: item.instrument_name,
    lingkupCode: item.lingkup_code,
    ikCode: item.ik_code,
    ikTitle: item.ik_title || '',
    kanStatus: item.kan_status || 'KAN',
    location: item.location || 'INLAB',
    tglTerima,
    tglTarget,
    assignedTechnicianName: item.assigned_technician_name,
    technicianEmail: techEmail,
    shouldShare: hasRealEmail,
    shareSkipReason: hasRealEmail
      ? null
      : (techEmail ? 'Email simulasi (' + techEmail + ') dilewati dari Google Drive sharing' : 'Teknisi belum memiliki email'),
    templateSpreadsheetId,
    usedFallbackTemplate,
    targetFolderId,
    targetFolderName,
    fileName,
    copyPayload: {
      name: fileName,
      parents: [targetFolderId],
    },
    clearBody: { ranges: clearRanges },
    updateBody: {
      valueInputOption: 'USER_ENTERED',
      data: updateData,
    },
  },
}];`,
    },
  },
  output: [{ shouldCopy: true, templateSpreadsheetId: '', copyPayload: {} }],
});

const ifShouldCopy = ifElse({
  version: 2.4,
  config: {
    name: 'Should Copy Template?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'should-copy',
            leftValue: expr('{{ $json.shouldCopy }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const copyTemplateDrive = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy Template Sheet (Drive OAuth2)',
    credentials: googleDriveOAuthCred,
    parameters: {
      method: 'POST',
      url: expr('https://www.googleapis.com/drive/v3/files/{{ $json.templateSpreadsheetId }}/copy?fields=id,name,webViewLink,parents&supportsAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleDriveOAuth2Api',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.copyPayload) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 30000,
      },
    },
  },
  output: [{ statusCode: 200, body: { id: '', name: '', webViewLink: '' } }],
});

const prepareBlindHeader = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare Blind Header Batch',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Copy Plan').first().json;
const copyRes = $input.first().json || {};
const newId = String(copyRes.body?.id || '').trim();

if ((copyRes.statusCode || 200) >= 400 || !newId) {
  return [{
    json: {
      copyOk: false,
      httpStatus: copyRes.statusCode >= 400 ? copyRes.statusCode : 500,
      ok: false,
      status: 'error',
      message: 'Gagal menyalin template Google Sheet via Google Drive OAuth2.',
      driveStatus: copyRes.statusCode || 500,
      driveError: copyRes.body?.error || copyRes.body || null,
    },
  }];
}

const driveUrl = copyRes.body?.webViewLink || ('https://docs.google.com/spreadsheets/d/' + newId + '/edit');
return [{
  json: {
    copyOk: true,
    newSpreadsheetId: newId,
    fileName: copyRes.body?.name || plan.fileName,
    driveUrl,
    clearBody: plan.clearBody,
    updateBody: plan.updateBody,
  },
}];`,
    },
  },
  output: [{ copyOk: true, newSpreadsheetId: '' }],
});

const ifCopySucceeded = ifElse({
  version: 2.4,
  config: {
    name: 'Did Copy Succeed?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'copy-ok',
            leftValue: expr('{{ $json.copyOk }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const clearSampleData = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Clear Sample Data (Sheets API)',
    credentials: googleServiceAccountCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.newSpreadsheetId }}/values:batchClear'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.clearBody) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 20000,
      },
    },
  },
  output: [{ statusCode: 200, body: {} }],
});

const writeBlindHeader = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Write Blind Header (Sheets API)',
    credentials: googleServiceAccountCred,
    parameters: {
      method: 'POST',
      url: expr("https://sheets.googleapis.com/v4/spreadsheets/{{ $('Prepare Blind Header Batch').first().json.newSpreadsheetId }}/values:batchUpdate"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr("{{ JSON.stringify($('Prepare Blind Header Batch').first().json.updateBody) }}"),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 20000,
      },
    },
  },
  output: [{ statusCode: 200, body: {} }],
});

const evaluateShare = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Evaluate Optional Share',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Copy Plan').first().json;
const batch = $('Prepare Blind Header Batch').first().json;
const clearRes = $('Clear Sample Data (Sheets API)').first().json || {};
const updateRes = $input.first().json || {};

const clearOk = (clearRes.statusCode || 200) < 400;
const updateOk = (updateRes.statusCode || 200) < 400;
const blindHeaderApplied = clearOk && updateOk;

let blindHeaderWarning = null;
if (!blindHeaderApplied) {
  blindHeaderWarning =
    (!clearOk ? 'batchClear gagal (' + (clearRes.statusCode || 500) + '); ' : '') +
    (!updateOk ? 'batchUpdate gagal (' + (updateRes.statusCode || 500) + ')' : '');
}

return [{
  json: {
    isShareBranch: false,
    newSpreadsheetId: batch.newSpreadsheetId,
    fileName: batch.fileName,
    driveUrl: batch.driveUrl,
    shouldShare: plan.shouldShare,
    technicianEmail: plan.technicianEmail,
    shareSkipReason: plan.shareSkipReason,
    blindHeaderApplied,
    blindHeaderWarning,
    updatedCells: updateRes.body?.totalUpdatedCells || 0,
  },
}];`,
    },
  },
  output: [{ shouldShare: false, newSpreadsheetId: '' }],
});

const ifShouldShare = ifElse({
  version: 2.4,
  config: {
    name: 'Should Share With Technician?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'should-share',
            leftValue: expr('{{ $json.shouldShare }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const shareDriveFile = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Share Sheet With Technician (Drive OAuth2)',
    credentials: googleDriveOAuthCred,
    parameters: {
      method: 'POST',
      url: expr('https://www.googleapis.com/drive/v3/files/{{ $json.newSpreadsheetId }}/permissions?sendNotificationEmail=false&supportsAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleDriveOAuth2Api',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ type: "user", role: "writer", emailAddress: $json.technicianEmail }) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 200, body: { id: '' } }],
});

const buildLinkPayload = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Supabase Link Payload',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Copy Plan').first().json;
const evalRes = $('Evaluate Optional Share').first().json;
const incoming = $input.first().json || {};

let sharedWith = null;
let shareWarning = evalRes.shareSkipReason || null;

if (evalRes.shouldShare) {
  if ((incoming.statusCode || 200) < 400 && incoming.body?.id) {
    sharedWith = evalRes.technicianEmail;
    shareWarning = null;
  } else {
    shareWarning = 'Gagal share ke ' + evalRes.technicianEmail + ': ' + (incoming.body?.error?.message || incoming.statusCode || 'unknown');
  }
}

return [{
  json: {
    sharedWith,
    shareWarning,
    linkPayload: {
      p_item_id: plan.itemId,
      p_spreadsheet_id: evalRes.newSpreadsheetId,
      p_file_name: evalRes.fileName,
      p_drive_url: evalRes.driveUrl,
      p_folder_id: plan.targetFolderId,
      p_shared_with: sharedWith,
      p_template_id: plan.templateSpreadsheetId,
    },
  },
}];`,
    },
  },
  output: [{ linkPayload: {} }],
});

const linkInSupabase = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Link Worksheet in Supabase',
    credentials: supabaseSyncCred,
    parameters: {
      method: 'POST',
      url: `${SUPABASE_URL}/rest/v1/rpc/rpc_link_provisioned_worksheet`,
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
      jsonBody: expr('{{ JSON.stringify($json.linkPayload) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 200, body: { ok: true, audit_event_id: 1 } }],
});

const prepareDispatchEmail = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare Dispatch Email',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Copy Plan').first().json;
const evalRes = $('Evaluate Optional Share').first().json;
const linkMeta = $('Build Supabase Link Payload').first().json;
const linkRes = $input.first().json || {};

const linkedOk = (linkRes.statusCode || 200) < 400 && linkRes.body?.ok;
const shouldSendEmail = Boolean(linkedOk && plan.sendEmailRequested && plan.shouldShare && plan.technicianEmail);

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const sheetUrl = 'https://docs.google.com/spreadsheets/d/' + evalRes.newSpreadsheetId + '/edit';
const emailSubject = '[DAS Kalibrasi] Tiket Kerja ' + plan.noOrder + ' #' + plan.sheetRowNumber + ' — ' + (plan.ikCode || plan.lingkupCode || 'Worksheet');

const emailHtml =
  '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;background:#f8fafc;padding:24px;">' +
    '<div style="background:#0f294a;color:#ffffff;padding:20px 24px;border-radius:14px 14px 0 0;">' +
      '<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#7dd3fc;font-weight:700;">PT. DIGITAL AKURASI SISTEM · ISO/IEC 17025 §4.1 BLIND TICKET</div>' +
      '<h1 style="margin:6px 0 0;font-size:19px;line-height:1.3;">Penugasan Kalibrasi Baru</h1>' +
    '</div>' +
    '<div style="background:#ffffff;padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 14px 14px;">' +
      '<p style="margin:0 0 14px;font-size:14px;">Halo <b>' + esc(plan.assignedTechnicianName || 'Teknisi') + '</b>,</p>' +
      '<p style="margin:0 0 18px;font-size:13px;color:#475569;line-height:1.5;">Anda mendapatkan penugasan pekerjaan kalibrasi dari Manager Teknik. Blind Google Sheet Worksheet (lengkap dengan rumus <code>ANALISA</code> &amp; <code>cmc</code>) telah dibuat otomatis di folder <code>07_Worksheet/' + esc(plan.targetFolderName) + '</code> dan akses <b>Editor</b> sudah diberikan ke akun Google Anda.</p>' +
      '<table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">' +
        '<tr style="background:#f8fafc;"><td style="padding:9px 12px;color:#64748b;width:38%;border-bottom:1px solid #e2e8f0;">No Order / Baris</td><td style="padding:9px 12px;font-weight:700;font-family:monospace;border-bottom:1px solid #e2e8f0;">' + esc(plan.noOrder) + ' (Row #' + esc(plan.sheetRowNumber) + ')</td></tr>' +
        '<tr><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Nama Alat</td><td style="padding:9px 12px;font-weight:700;border-bottom:1px solid #e2e8f0;">' + esc(plan.instrumentName) + '</td></tr>' +
        '<tr style="background:#f8fafc;"><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Lingkup / Metode IK</td><td style="padding:9px 12px;font-weight:700;border-bottom:1px solid #e2e8f0;">' + esc(plan.lingkupCode || '-') + ' · ' + esc(plan.ikCode || '-') + (plan.ikTitle ? ' — ' + esc(plan.ikTitle) : '') + '</td></tr>' +
        '<tr><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Akreditasi / Lokasi</td><td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;"><b>' + esc(plan.kanStatus) + '</b> · ' + esc(plan.location) + '</td></tr>' +
        '<tr style="background:#f8fafc;"><td style="padding:9px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Target Selesai Lab</td><td style="padding:9px 12px;font-weight:700;color:#b45309;border-bottom:1px solid #e2e8f0;">' + esc(plan.tglTarget || '-') + '</td></tr>' +
        '<tr><td style="padding:9px 12px;color:#64748b;">Identitas Pemilik</td><td style="padding:9px 12px;color:#0f766e;font-weight:700;">[BLIND — Disensor sesuai ISO/IEC 17025 §4.1]</td></tr>' +
      '</table>' +
      '<div style="text-align:center;margin:22px 0;">' +
        '<a href="' + esc(sheetUrl) + '" style="display:inline-block;background:#0284c7;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">📄 Buka Blind Worksheet Google Sheet</a>' +
      '</div>' +
      '<div style="background:#f1f5f9;border-radius:10px;padding:12px 14px;font-size:12px;color:#475569;line-height:1.5;">' +
        '<b>Alur Kerja Teknisi:</b><br/>' +
        '1. Buka link Google Sheet di atas (<code>No Order</code> &amp; header blind sudah terisi otomatis).<br/>' +
        '2. Buka <b>Chrome Side Panel Extension DAS Kalibrasi</b> dan login menggunakan <code>' + esc(plan.technicianEmail) + '</code>.<br/>' +
        '3. Isi pengukuran di tab <code>worksheet data</code>, jalankan <b>Pre-Audit KAN</b> &amp; <b>Generate 8 Tab</b>, lalu klik <b>Submit ke Manager Mutu</b>.' +
      '</div>' +
      '<div style="margin-top:16px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;">' +
        'Audit Ledger Event #' + esc(linkRes.body?.audit_event_id ?? '-') + ' · Spreadsheet ID: ' + esc(evalRes.newSpreadsheetId) +
      '</div>' +
    '</div>' +
  '</div>';

return [{
  json: {
    linkedOk,
    linkResBody: linkRes.body || null,
    shouldSendEmail,
    emailTo: plan.technicianEmail || null,
    emailSubject,
    emailHtml,
    emailSkipReason: shouldSendEmail
      ? null
      : (!linkedOk
          ? 'Link ke Supabase gagal sehingga email dibatalkan'
          : (!plan.sendEmailRequested
              ? 'sendEmail dinonaktifkan pada request'
              : (plan.shareSkipReason || 'Teknisi belum memiliki email real'))),
    sharedWith: linkMeta.sharedWith,
    shareWarning: linkMeta.shareWarning,
  },
}];`,
    },
  },
  output: [{ shouldSendEmail: false, emailTo: '', emailSubject: '', emailHtml: '' }],
});

const ifShouldSendEmail = ifElse({
  version: 2.4,
  config: {
    name: 'Should Send Dispatch Email?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'should-email',
            leftValue: expr('{{ $json.shouldSendEmail }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const sendDispatchEmail = node({
  type: 'n8n-nodes-base.emailSend',
  version: 2.1,
  config: {
    name: 'Send Dispatch Email (SMTP)',
    credentials: smtpCred,
    parameters: {
      fromEmail: 'DAS Kalibrasi <work.bobbyhartanto@gmail.com>',
      toEmail: expr('{{ $json.emailTo }}'),
      subject: expr('{{ $json.emailSubject }}'),
      emailFormat: 'html',
      html: expr('{{ $json.emailHtml }}'),
      options: {
        appendAttribution: false,
      },
    },
  },
  output: [{ accepted: [], messageId: '' }],
});

const buildFinalResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Final Provision Response',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Copy Plan').first().json;
const evalRes = $('Evaluate Optional Share').first().json;
const emailPrep = $('Prepare Dispatch Email').first().json;
const incoming = $input.first().json || {};

let emailSent = false;
let emailMessageId = null;
let emailWarning = emailPrep.emailSkipReason || null;

if (emailPrep.shouldSendEmail) {
  if (incoming.error) {
    emailSent = false;
    emailWarning = 'Gagal kirim SMTP ke ' + emailPrep.emailTo + ': ' + (incoming.error.message || JSON.stringify(incoming.error));
  } else if (incoming.messageId || (Array.isArray(incoming.accepted) && incoming.accepted.length > 0)) {
    emailSent = true;
    emailMessageId = incoming.messageId || null;
    emailWarning = null;
  } else {
    emailSent = false;
    emailWarning = 'Respons SMTP tidak terduga: ' + JSON.stringify(incoming);
  }
}

const linkedOk = Boolean(emailPrep.linkedOk);

return [{
  json: {
    httpStatus: linkedOk ? 200 : 500,
    ok: linkedOk,
    status: linkedOk ? 'created' : 'partial_error',
    itemId: plan.itemId,
    noOrder: plan.noOrder,
    sheetRowNumber: plan.sheetRowNumber,
    instrumentName: plan.instrumentName,
    lingkupCode: plan.lingkupCode,
    ikCode: plan.ikCode,
    assignedTechnicianName: plan.assignedTechnicianName,
    spreadsheetId: evalRes.newSpreadsheetId,
    spreadsheetUrl: evalRes.driveUrl,
    fileName: evalRes.fileName,
    folderId: plan.targetFolderId,
    folderName: plan.targetFolderName,
    templateId: plan.templateSpreadsheetId,
    usedFallbackTemplate: plan.usedFallbackTemplate,
    blindHeaderApplied: evalRes.blindHeaderApplied,
    blindHeaderWarning: evalRes.blindHeaderWarning,
    updatedCells: evalRes.updatedCells,
    sharedWith: emailPrep.sharedWith,
    shareWarning: emailPrep.shareWarning,
    emailSent,
    emailTo: emailSent ? emailPrep.emailTo : null,
    emailMessageId,
    emailWarning,
    evidenceId: emailPrep.linkResBody?.evidence_id || null,
    auditEventId: emailPrep.linkResBody?.audit_event_id || null,
    linkError: linkedOk ? null : (emailPrep.linkResBody || null),
  },
}];`,
    },
  },
  output: [{ ok: true, status: 'created', spreadsheetId: '', emailSent: true }],
});

const respondJson = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Provision JSON',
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

export default workflow('KalWorksheetProv1', 'Kalibrasi Despatch Blind Worksheet Provisioner')
  .add(
    webhookProvision
      .to(parseRequest)
      .to(
        ifValidRequest
          .onTrue(
            fetchItem
              .to(buildCopyPlan)
              .to(
                ifShouldCopy
                  .onTrue(
                    copyTemplateDrive
                      .to(prepareBlindHeader)
                      .to(
                        ifCopySucceeded
                          .onTrue(
                            clearSampleData
                              .to(writeBlindHeader)
                              .to(evaluateShare)
                              .to(
                                ifShouldShare
                                  .onTrue(shareDriveFile.to(buildLinkPayload))
                                  .onFalse(buildLinkPayload)
                              )
                              .to(linkInSupabase)
                              .to(prepareDispatchEmail)
                              .to(
                                ifShouldSendEmail
                                  .onTrue(sendDispatchEmail.to(buildFinalResponse))
                                  .onFalse(buildFinalResponse)
                              )
                              .to(respondJson)
                          )
                          .onFalse(respondJson)
                      )
                  )
                  .onFalse(respondJson)
              )
          )
          .onFalse(respondJson)
      )
  );
