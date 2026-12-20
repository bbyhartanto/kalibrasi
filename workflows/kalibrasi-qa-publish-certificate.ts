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

const corsHeaders = {
  entries: [
    { name: 'Access-Control-Allow-Origin', value: '*' },
    { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
    { name: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization' },
  ],
};

// Generic CP6 Workflow for ALL 8 DAS Scopes & 14+ IK Methods (driven by calibration_methods.sheet_config)
const webhookPublish = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Publish QA Certificate',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/qa/publish-certificate',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { itemId: '', forceRegenerate: false } }],
});

const parseRequest = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Publish Request',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const raw = $input.first().json || {};
const body = raw.body && typeof raw.body === 'object' ? raw.body : raw;
const itemId = String(body.itemId ?? body.item_id ?? '').trim();
const forceRegenerate = Boolean(
  body.forceRegenerate === true ||
  String(body.forceRegenerate ?? '').toLowerCase() === 'true'
);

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

return [{ json: { valid: true, itemId, forceRegenerate } }];`,
    },
  },
  output: [{ valid: true, itemId: '', forceRegenerate: false }],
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

const fetchApprovedItem = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Approved Item (Supabase)',
    credentials: supabaseSyncCred,
    parameters: {
      method: 'POST',
      url: `${SUPABASE_URL}/rest/v1/rpc/rpc_get_item_for_qa_publish`,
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

const buildPublishPlan = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Publish Plan',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const req = $('Parse Publish Request').first().json;
const res = $input.first().json || {};

if ((res.statusCode || 200) >= 400 || !res.body?.item) {
  return [{
    json: {
      shouldPublish: false,
      httpStatus: res.statusCode >= 400 ? res.statusCode : 400,
      ok: false,
      status: 'error',
      message: res.body?.message || 'Gagal membaca item ter-approve dari Supabase.',
      detail: res.body || null,
    },
  }];
}

const item = res.body.item;
const existingPdf = res.body.existing_pdf || null;

if (existingPdf && existingPdf.drive_file_id && !req.forceRegenerate) {
  return [{
    json: {
      shouldPublish: false,
      httpStatus: 200,
      ok: true,
      status: 'existing',
      itemId: item.id,
      noOrder: item.no_order,
      certNo: item.cert_no,
      pdfFileId: existingPdf.drive_file_id,
      pdfFileName: existingPdf.file_name,
      pdfDriveUrl: existingPdf.drive_url,
      sha256Hash: existingPdf.sha256_hash,
      evidenceId: existingPdf.evidence_id,
      message: 'Sertifikat PDF final sudah diterbitkan sebelumnya.',
    },
  }];
}

const cfg = item.sheet_config || {};
const headerTab = String(cfg.header_tab || 'worksheet data').trim();
const tabRef = "'" + headerTab.replace(/'/g, "''") + "'";
const certNoCell = String(cfg.cert_no_cell || 'AE4').trim();
const issueDateCell = String(cfg.issue_date_cell || 'I15').trim();
const ownerNameCell = String(cfg.owner_name_cell || 'I16').trim();
const ownerAddressCell = String(cfg.owner_address_cell || 'I17').trim();
const pdfTabs = Array.isArray(cfg.pdf_tabs) && cfg.pdf_tabs.length > 0 ? cfg.pdf_tabs : ['Hal 1', 'Hal 2'];
const isPortrait = String(cfg.pdf_orientation || 'portrait').toLowerCase() !== 'landscape';

const formatIdDate = (iso) => {
  if (!iso) return '';
  const m = String(iso).match(/^(\\d{4})-(\\d{2})-(\\d{2})/);
  if (!m) return String(iso);
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  return Number(m[3]) + ' ' + (months[Number(m[2]) - 1] || m[2]) + ' ' + m[1];
};

const safePart = (s, maxLen) => String(s || '')
  .replace(/[^a-zA-Z0-9,._-]+/g, '_')
  .replace(/_+/g, '_')
  .replace(/^_|_$/g, '')
  .slice(0, maxLen);

const certNo = String(item.cert_no || '').trim();
const issueDateId = formatIdDate(item.cert_done_date || new Date().toISOString().slice(0, 10));
const ownerName = String(item.owner_name || '-').trim();
const ownerAddress = String(item.owner_address || '-').trim();

const certSlug = safePart(certNo, 36);
const alatSlug = safePart(item.instrument_name, 36);
const pdfFileName = 'SERTIFIKAT_' + certSlug + '_' + alatSlug + '.pdf';

const FALLBACK_CERT_FOLDER = '1uhvtrOGaezqazovO2Yt-QnjIr4NYNgJV';
const certFolderId = String(item.cert_folder_id || '').trim() || FALLBACK_CERT_FOLDER;
const spreadsheetId = String(item.worksheet_spreadsheet_id || '').trim();

const lateBindData = [
  { range: tabRef + '!' + certNoCell, values: [[certNo]] },
  { range: tabRef + '!' + issueDateCell, values: [[issueDateId]] },
  { range: tabRef + '!' + ownerNameCell, values: [[ownerName]] },
  { range: tabRef + '!' + ownerAddressCell, values: [[ownerAddress]] },
];

const exportPdfUrl =
  'https://docs.google.com/spreadsheets/d/' + spreadsheetId +
  '/export?format=pdf&size=A4&portrait=' + (isPortrait ? 'true' : 'false') +
  '&fitw=true&sheetnames=false&printtitle=false&pagenumbers=false&gridlines=false&fzr=false' +
  '&top_margin=0.35&bottom_margin=0.35&left_margin=0.35&right_margin=0.35';

return [{
  json: {
    shouldPublish: true,
    itemId: item.id,
    noOrder: item.no_order,
    sheetRowNumber: item.sheet_row_number,
    instrumentName: item.instrument_name,
    lingkupCode: item.lingkup_code,
    ikCode: item.ik_code,
    certNo,
    issueDateId,
    ownerName,
    ownerAddress,
    spreadsheetId,
    technicianEmail: String(item.technician_email || '').trim().toLowerCase(),
    certFolderId,
    pdfFileName,
    pdfTabs,
    isPortrait,
    exportPdfUrl,
    lateBindBody: {
      valueInputOption: 'USER_ENTERED',
      data: lateBindData,
    },
  },
}];`,
    },
  },
  output: [{ shouldPublish: true, spreadsheetId: '', certFolderId: '' }],
});

const ifShouldPublish = ifElse({
  version: 2.4,
  config: {
    name: 'Should Publish PDF?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'should-pub',
            leftValue: expr('{{ $json.shouldPublish }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const listPermissions = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'List File Permissions (Drive OAuth2)',
    credentials: googleDriveOAuthCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files/{{ $json.spreadsheetId }}/permissions?fields=permissions(id,emailAddress,role)&supportsAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleDriveOAuth2Api',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 200, body: { permissions: [] } }],
});

const findTechPerm = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Find Technician Permission',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Publish Plan').first().json;
const res = $input.first().json || {};
const perms = Array.isArray(res.body?.permissions) ? res.body.permissions : [];
const targetEmail = plan.technicianEmail;

const matched = targetEmail
  ? perms.find((p) => String(p.emailAddress || '').trim().toLowerCase() === targetEmail && p.role !== 'owner')
  : null;

return [{
  json: {
    spreadsheetId: plan.spreadsheetId,
    technicianEmail: targetEmail,
    hasTechPermission: Boolean(matched?.id),
    techPermissionId: matched?.id || null,
    techPermissionRole: matched?.role || null,
  },
}];`,
    },
  },
  output: [{ hasTechPermission: false, techPermissionId: null }],
});

const ifHasTechPerm = ifElse({
  version: 2.4,
  config: {
    name: 'Has Technician Permission?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'has-tech-perm',
            leftValue: expr('{{ $json.hasTechPermission }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const revokeTechAccess = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Revoke Technician Access (Drive OAuth2)',
    credentials: googleDriveOAuthCred,
    parameters: {
      method: 'DELETE',
      url: expr('https://www.googleapis.com/drive/v3/files/{{ $json.spreadsheetId }}/permissions/{{ $json.techPermissionId }}?supportsAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleDriveOAuth2Api',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 204, body: '' }],
});

const evalRevoke = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Evaluate Revoke & Prepare Inject',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Publish Plan').first().json;
const permCheck = $('Find Technician Permission').first().json;
const incoming = $input.first().json || {};

let revokedEmail = null;
let revokeWarning = null;

if (permCheck.hasTechPermission) {
  if ((incoming.statusCode || 200) < 400) {
    revokedEmail = permCheck.technicianEmail;
  } else {
    revokeWarning = 'Gagal mencabut izin ' + permCheck.technicianEmail + ' (HTTP ' + (incoming.statusCode || 500) + ')';
  }
} else {
  revokeWarning = permCheck.technicianEmail
    ? 'Tidak ada permission aktif untuk ' + permCheck.technicianEmail + ' (sudah dicabut atau belum pernah di-share)'
    : 'Teknisi tidak memiliki email';
}

return [{
  json: {
    spreadsheetId: plan.spreadsheetId,
    lateBindBody: plan.lateBindBody,
    revokedEmail,
    revokeWarning,
  },
}];`,
    },
  },
  output: [{ spreadsheetId: '', revokedEmail: null }],
});

const lateBindOwner = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Late-Bind Owner & Cert No (Sheets API)',
    credentials: googleServiceAccountCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.spreadsheetId }}/values:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.lateBindBody) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 20000,
      },
    },
  },
  output: [{ statusCode: 200, body: {} }],
});

const inspectTabs = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Inspect Sheet Tabs (Sheets API)',
    credentials: googleServiceAccountCred,
    parameters: {
      method: 'GET',
      url: expr("https://sheets.googleapis.com/v4/spreadsheets/{{ $('Build Publish Plan').first().json.spreadsheetId }}?fields=properties.title,sheets.properties(sheetId,title,hidden)"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 200, body: { sheets: [] } }],
});

const buildTabVisibilityPlan = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Tab Visibility Plan',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Publish Plan').first().json;
const injectRes = $('Late-Bind Owner & Cert No (Sheets API)').first().json || {};
const metaRes = $input.first().json || {};
const sheets = Array.isArray(metaRes.body?.sheets) ? metaRes.body.sheets : [];

const wantSet = new Set((plan.pdfTabs || ['Hal 1', 'Hal 2']).map((t) => String(t).trim().toLowerCase()));
const matchedSheets = sheets.filter((s) => wantSet.has(String(s.properties?.title || '').trim().toLowerCase()));

const hideRequests = [];
const restoreRequests = [];

if (matchedSheets.length > 0 && sheets.length > matchedSheets.length) {
  for (const s of sheets) {
    const sid = s.properties?.sheetId;
    if (sid === undefined || sid === null) continue;
    const origHidden = Boolean(s.properties?.hidden);
    const shouldShow = wantSet.has(String(s.properties?.title || '').trim().toLowerCase());
    const targetHidden = !shouldShow;

    if (origHidden !== targetHidden) {
      hideRequests.push({
        updateSheetProperties: {
          properties: { sheetId: sid, hidden: targetHidden },
          fields: 'hidden',
        },
      });
    }
    restoreRequests.push({
      updateSheetProperties: {
        properties: { sheetId: sid, hidden: false },
        fields: 'hidden',
      },
    });
  }
}

return [{
  json: {
    spreadsheetId: plan.spreadsheetId,
    ownerInjected: (injectRes.statusCode || 200) < 400,
    ownerInjectCells: injectRes.body?.totalUpdatedCells || 0,
    exportedTabs: matchedSheets.map((s) => s.properties?.title),
    hasVisibilityChanges: hideRequests.length > 0,
    hideBody: { requests: hideRequests },
    restoreBody: { requests: restoreRequests },
  },
}];`,
    },
  },
  output: [{ spreadsheetId: '', hasVisibilityChanges: true }],
});

const hideNonCertTabs = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Hide Non-Certificate Tabs (Sheets API)',
    credentials: googleServiceAccountCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.hideBody) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 20000,
      },
    },
  },
  output: [{ statusCode: 200, body: {} }],
});

const exportMultiTabPdf = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Export Multi-Tab PDF (Drive OAuth2)',
    credentials: googleDriveOAuthCred,
    parameters: {
      method: 'GET',
      url: expr("={{ $('Build Publish Plan').first().json.exportPdfUrl }}"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleDriveOAuth2Api',
      options: {
        response: {
          response: {
            responseFormat: 'file',
            outputPropertyName: 'data',
          },
        },
        timeout: 45000,
      },
    },
  },
  output: [{ ok: true }],
});

const computeSha256 = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Compute PDF SHA-256 & Prep Upload',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Publish Plan').first().json;
const item = $input.first();
const buf = await this.helpers.getBinaryDataBuffer(0, 'data');

if (!buf || buf.length < 100) {
  throw new Error('Hasil ekspor PDF kosong atau terlalu kecil (' + (buf ? buf.length : 0) + ' bytes).');
}

// Pure-JS FIPS 180-4 SHA-256 (works inside any n8n JS sandbox without crypto module)
function sha256Hex(bytes) {
  const K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);
  const len = bytes.length;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const msg = new Uint8Array(paddedLen);
  msg.set(bytes);
  msg[len] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
}

const sha256Hash = sha256Hex(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
const isPdfHeader = buf.slice(0, 4).toString('utf8') === '%PDF';

return [{
  json: {
    pdfFileName: plan.pdfFileName,
    certFolderId: plan.certFolderId,
    sha256Hash,
    pdfSizeBytes: buf.length,
    isPdfHeader,
  },
  binary: item.binary,
}];`,
    },
  },
  output: [{ pdfFileName: '', certFolderId: '', sha256Hash: '', pdfSizeBytes: 0 }],
});

const uploadFinalPdf = node({
  type: 'n8n-nodes-base.googleDrive',
  version: 3,
  config: {
    name: 'Upload Final PDF to Drive',
    credentials: googleDriveOAuthCred,
    parameters: {
      authentication: 'oAuth2',
      resource: 'file',
      operation: 'upload',
      inputDataFieldName: 'data',
      name: expr('={{ $json.pdfFileName }}'),
      driveId: {
        __rl: true,
        mode: 'list',
        value: 'My Drive',
      },
      folderId: {
        __rl: true,
        mode: 'id',
        value: expr('={{ $json.certFolderId }}'),
      },
      options: {},
    },
  },
  output: [{ id: '', name: '', webViewLink: '' }],
});

const restoreTabVisibility = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Restore Tab Visibility (Sheets API)',
    credentials: googleServiceAccountCred,
    parameters: {
      method: 'POST',
      url: expr("https://sheets.googleapis.com/v4/spreadsheets/{{ $('Build Tab Visibility Plan').first().json.spreadsheetId }}:batchUpdate"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr("{{ JSON.stringify($('Build Tab Visibility Plan').first().json.restoreBody) }}"),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 20000,
      },
    },
  },
  output: [{ statusCode: 200, body: {} }],
});

const buildRecordPayload = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Supabase Cert Record Payload',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Publish Plan').first().json;
const rev = $('Evaluate Revoke & Prepare Inject').first().json;
const vis = $('Build Tab Visibility Plan').first().json;
const hashMeta = $('Compute PDF SHA-256 & Prep Upload').first().json;
const uploaded = $('Upload Final PDF to Drive').first().json || {};

const pdfFileId = String(uploaded.id || '').trim();
const pdfDriveUrl = uploaded.webViewLink || ('https://drive.google.com/file/d/' + pdfFileId + '/view');

return [{
  json: {
    pdfFileId,
    pdfFileName: uploaded.name || plan.pdfFileName,
    pdfDriveUrl,
    sha256Hash: hashMeta.sha256Hash,
    pdfSizeBytes: hashMeta.pdfSizeBytes,
    recordPayload: {
      p_item_id: plan.itemId,
      p_pdf_file_id: pdfFileId,
      p_pdf_file_name: uploaded.name || plan.pdfFileName,
      p_pdf_drive_url: pdfDriveUrl,
      p_sha256_hash: hashMeta.sha256Hash,
      p_cert_no: plan.certNo,
      p_revoked_email: rev.revokedEmail,
      p_owner_injected: vis.ownerInjected,
    },
  },
}];`,
    },
  },
  output: [{ recordPayload: {} }],
});

const recordFinalCert = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Record Final Certificate (Supabase)',
    credentials: supabaseSyncCred,
    parameters: {
      method: 'POST',
      url: `${SUPABASE_URL}/rest/v1/rpc/rpc_record_final_certificate`,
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
      jsonBody: expr('{{ JSON.stringify($json.recordPayload) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 200, body: { ok: true } }],
});

const buildFinalResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Final Publish Response',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Publish Plan').first().json;
const rev = $('Evaluate Revoke & Prepare Inject').first().json;
const vis = $('Build Tab Visibility Plan').first().json;
const meta = $('Build Supabase Cert Record Payload').first().json;
const recRes = $input.first().json || {};

const recordedOk = (recRes.statusCode || 200) < 400 && recRes.body?.ok;

return [{
  json: {
    httpStatus: recordedOk ? 200 : 500,
    ok: Boolean(recordedOk),
    status: recordedOk ? 'published' : 'partial_error',
    itemId: plan.itemId,
    noOrder: plan.noOrder,
    sheetRowNumber: plan.sheetRowNumber,
    instrumentName: plan.instrumentName,
    lingkupCode: plan.lingkupCode,
    ikCode: plan.ikCode,
    certNo: plan.certNo,
    ownerNameInjected: plan.ownerName,
    ownerInjected: vis.ownerInjected,
    revokedEmail: rev.revokedEmail,
    revokeWarning: rev.revokeWarning,
    exportedTabs: vis.exportedTabs,
    pdfFileId: meta.pdfFileId,
    pdfFileName: meta.pdfFileName,
    pdfDriveUrl: meta.pdfDriveUrl,
    pdfSizeBytes: meta.pdfSizeBytes,
    sha256Hash: meta.sha256Hash,
    certFolderId: plan.certFolderId,
    evidenceId: recRes.body?.evidence_id || null,
    auditEventId: recRes.body?.audit_event_id || null,
    recordError: recordedOk ? null : (recRes.body || null),
  },
}];`,
    },
  },
  output: [{ ok: true, status: 'published' }],
});

const respondJson = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Publish JSON',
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

export default workflow('KalQaApprovePdf1', 'Kalibrasi QA Approve & Final PDF Publisher (Generic)')
  .add(
    webhookPublish
      .to(parseRequest)
      .to(
        ifValidRequest
          .onTrue(
            fetchApprovedItem
              .to(buildPublishPlan)
              .to(
                ifShouldPublish
                  .onTrue(
                    listPermissions
                      .to(findTechPerm)
                      .to(
                        ifHasTechPerm
                          .onTrue(revokeTechAccess.to(evalRevoke))
                          .onFalse(evalRevoke)
                      )
                      .to(lateBindOwner)
                      .to(inspectTabs)
                      .to(buildTabVisibilityPlan)
                      .to(hideNonCertTabs)
                      .to(exportMultiTabPdf)
                      .to(computeSha256)
                      .to(uploadFinalPdf)
                      .to(restoreTabVisibility)
                      .to(buildRecordPayload)
                      .to(recordFinalCert)
                      .to(buildFinalResponse)
                      .to(respondJson)
                  )
                  .onFalse(respondJson)
              )
          )
          .onFalse(respondJson)
      )
  );
