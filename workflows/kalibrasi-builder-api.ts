import { workflow, node, trigger, ifElse, merge, expr } from '@n8n/workflow-sdk';

const googleCred = {
  googleApi: {
    id: '1AFOWeD24g4FkCgQ',
    name: 'Google Service Account account',
  },
};

const corsHeaders = {
  entries: [
    { name: 'Access-Control-Allow-Origin', value: '*' },
    { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
    { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
  ],
};

const masterDocRl = {
  __rl: true,
  mode: 'id',
  value: '14VoZHWdxZ0hXiTOdL6Mgd-1LPR4-dWtUj0CuIsrP874',
  cachedResultName: 'Master Reference Kalibrasi',
};

const webhookInspect = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Inspect Sheet',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/builder/inspect',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { spreadsheetId: '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s' } }],
});

const fetchTargetMetaInspect = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Target Meta (Inspect)',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ ($json.body?.spreadsheetId ?? $json.spreadsheetId ?? "").trim() }}?fields=properties.title,sheets.properties(sheetId,title,index)'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: {
          response: {
            fullResponse: true,
            neverError: true,
          },
        },
      },
    },
  },
  output: [{ statusCode: 200, body: { properties: { title: 'Untitled' }, sheets: [] } }],
});

const readMasterMassaInspect = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Standar Massa (Inspect)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1145274473', cachedResultName: 'ref_standar_massa' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025, nama_standar: 'Anak Timbangan 1 mg - 500 g', is_active: true }],
});

const readMasterEnvInspect = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Alat Lingkungan (Inspect)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1670516698', cachedResultName: 'ref_alat_lingkungan' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ instrument_sn: 'TH2023-01', jenis_alat: 'Thermo Hygrometer', lokasi_penggunaan: 'INLAB' }],
});

const buildInspectPayload = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Inspect Payload',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const req = $('POST Inspect Sheet').first().json;
const body = req.body || req || {};
const spreadsheetId = String(body.spreadsheetId || '').trim();
const metaRes = $('Fetch Target Meta (Inspect)').first().json;
const statusCode = Number(metaRes.statusCode || 0);
const saEmail = 'n8n-tempa@scenic-flux-289903.iam.gserviceaccount.com';

if (!spreadsheetId) {
  return [{ json: { ok: false, code: 'MISSING_ID', message: 'Spreadsheet ID tidak ditemukan di URL tab aktif.' } }];
}

if (statusCode !== 200) {
  const errMsg = metaRes.body?.error?.message || 'Akses ditolak atau spreadsheet tidak ditemukan.';
  const isScopeIssue = errMsg.includes('Permission denied on the service') || errMsg.toLowerCase().includes('insufficient authentication scopes');
  if (isScopeIssue) {
    return [{
      json: {
        ok: false,
        code: 'CREDENTIAL_SCOPE_MISSING',
        statusCode,
        serviceAccountEmail: saEmail,
        requiredScopes: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive',
        message: 'Credential "Google Service Account account" di n8n perlu mengaktifkan "Set up for use in HTTP Request node" dengan Scope: https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive',
      },
    }];
  }
  return [{
    json: {
      ok: false,
      code: 'ACCESS_DENIED',
      statusCode,
      serviceAccountEmail: saEmail,
      message: 'Service Account belum memiliki akses ke spreadsheet ini. Pastikan file berada di folder Drive KALIBRASI atau share (Editor) ke ' + saEmail + '. (' + errMsg + ')',
    },
  }];
}

const metaBody = metaRes.body || {};
const sheets = (metaBody.sheets || []).map((s) => ({
  sheetId: s.properties.sheetId,
  title: s.properties.title,
  index: s.properties.index,
}));
const lowerTitles = sheets.map((s) => String(s.title || '').trim().toLowerCase());

const stdRows = $('Read Ref Standar Massa (Inspect)').all().map((i) => i.json);
const envRows = $('Read Ref Alat Lingkungan (Inspect)').all().map((i) => i.json);

const years = [...new Set(stdRows.map((r) => Number(r.tahun_sertifikat)).filter(Boolean))].sort((a, b) => b - a);
const standards = stdRows.map((r) => ({
  no_inv: String(r.no_inv || '').trim(),
  tahun_sertifikat: Number(r.tahun_sertifikat || 0),
  nama_standar: String(r.nama_standar || '').trim(),
  merk: String(r.merk || '').trim(),
  type_class: String(r.type_class || '').trim(),
  serial_no: String(r.serial_no || '').trim(),
  kapasitas: String(r.kapasitas || '').trim(),
  tanggal_kalibrasi: String(r.tanggal_kalibrasi || '').trim(),
  tertelusur: String(r.tertelusur || '').trim(),
  is_active: r.is_active === true || String(r.is_active).toUpperCase() === 'TRUE',
}));

const envInstruments = envRows.map((r) => ({
  instrument_sn: String(r.instrument_sn || '').trim(),
  jenis_alat: String(r.jenis_alat || '').trim(),
  merk: String(r.merk || '').trim(),
  tipe: String(r.tipe || '').trim(),
  lokasi_penggunaan: String(r.lokasi_penggunaan || '').trim(),
  u_suhu_c: r.u_suhu_c ?? null,
  u_rh_pct: r.u_rh_pct ?? null,
  u_tekanan_hpa: r.u_tekanan_hpa ?? null,
}));

return [{
  json: {
    ok: true,
    spreadsheetId,
    title: metaBody.properties?.title || 'Untitled Spreadsheet',
    serviceAccountEmail: saEmail,
    sheets,
    status: {
      hasWorksheetData: lowerTitles.includes('worksheet data'),
      hasReferenceData: lowerTitles.some((t) => t.startsWith('reference data') || t.startsWith('std sertifikat')),
      hasAnalisa: lowerTitles.includes('analisa'),
      hasCmc: lowerTitles.includes('cmc summary') || lowerTitles.includes('cmc'),
      hasHal1: lowerTitles.includes('hal 1'),
      hasHal2: lowerTitles.includes('hal 2'),
    },
    templates: [
      {
        id: 'timbangan_10_100g',
        name: '1. Timbangan Digital 10 - 100 g',
        category: 'Timbangan Digital',
        range: '10 - 100 g',
        resolution: '0.0001 g',
        procedure: 'IK DAS MS01',
        recommendedStd: 'SM 001',
      },
    ],
    referenceCatalog: {
      years,
      standards,
      envInstruments,
    },
  },
}];`,
    },
  },
  output: [{ ok: true, spreadsheetId: '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s', title: 'Test Sheet' }],
});

const respondInspect = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Inspect',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: {
        responseCode: 200,
        responseHeaders: corsHeaders,
      },
    },
  },
  output: [{ ok: true }],
});

const webhookCreateWorksheet = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Create Worksheet',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/builder/worksheet',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { spreadsheetId: 'test', templateId: 'timbangan_10_100g', overwrite: false } }],
});

const fetchTargetMetaWs = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Target Meta (WS)',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ ($json.body?.spreadsheetId ?? $json.spreadsheetId ?? "").trim() }}?fields=properties.title,sheets.properties(sheetId,title,index)'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: {
          response: {
            fullResponse: true,
            neverError: true,
          },
        },
      },
    },
  },
  output: [{ statusCode: 200, body: { properties: { title: 'Test' }, sheets: [] } }],
});

const validateWsRequest = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Validate WS Request',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const req = $('POST Create Worksheet').first().json;
const body = req.body || req || {};
const spreadsheetId = String(body.spreadsheetId || '').trim();
const templateId = String(body.templateId || 'timbangan_10_100g').trim();
const overwrite = body.overwrite === true || String(body.overwrite).toLowerCase() === 'true';

const metaRes = $('Fetch Target Meta (WS)').first().json;
const statusCode = Number(metaRes.statusCode || 0);
const saEmail = 'n8n-tempa@scenic-flux-289903.iam.gserviceaccount.com';

if (!spreadsheetId) {
  return [{ json: { canProceed: false, ok: false, code: 'MISSING_ID', message: 'Spreadsheet ID wajib diisi.' } }];
}
if (statusCode !== 200) {
  return [{
    json: {
      canProceed: false,
      ok: false,
      code: 'ACCESS_DENIED',
      message: 'Tidak dapat mengakses spreadsheet. Pastikan file ada di folder Drive KALIBRASI atau share Editor ke ' + saEmail,
    },
  }];
}

const templates = {
  timbangan_10_100g: {
    templateSpreadsheetId: '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s',
    templateSheetId: 1556718909,
    label: '1. Timbangan Digital 10 - 100 g',
    targetTabName: 'worksheet data',
  },
};
const tpl = templates[templateId] || templates.timbangan_10_100g;
const sheets = (metaRes.body?.sheets || []).map((s) => s.properties);
const existingWs = sheets.find((s) => String(s.title || '').trim().toLowerCase() === 'worksheet data');

if (existingWs && !overwrite) {
  return [{
    json: {
      canProceed: false,
      ok: false,
      code: 'TAB_EXISTS',
      message: 'Tab "worksheet data" sudah ada di spreadsheet ini. Aktifkan opsi "Timpa tab jika sudah ada" untuk membuat ulang.',
    },
  }];
}

return [{
  json: {
    canProceed: true,
    spreadsheetId,
    templateId,
    templateSpreadsheetId: tpl.templateSpreadsheetId,
    templateSheetId: tpl.templateSheetId,
    templateLabel: tpl.label,
    targetTabName: tpl.targetTabName,
    existingSheetIdToDelete: existingWs ? existingWs.sheetId : null,
  },
}];`,
    },
  },
  output: [{ canProceed: true, spreadsheetId: 'test', templateSpreadsheetId: '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s', templateSheetId: 1556718909, targetTabName: 'worksheet data' }],
});

const ifWsReady = ifElse({
  version: 2.4,
  config: {
    name: 'Can Copy Worksheet?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'ws-can-proceed',
            leftValue: expr('{{ $json.canProceed }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const respondWsError = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond WS Error',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: false, message: 'Error' }],
});

const copyTemplateWorksheet = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy Template Worksheet Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.templateSpreadsheetId }}/sheets/{{ $json.templateSheetId }}:copyTo'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 123456, title: 'Copy of worksheet data' }],
});

const prepareWsRenameAndClear = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare WS Rename & Clear',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Validate WS Request').first().json;
const copied = $input.first().json;
const copiedSheetId = copied.sheetId;

const requests = [];
if (plan.existingSheetIdToDelete !== null && plan.existingSheetIdToDelete !== undefined) {
  requests.push({ deleteSheet: { sheetId: plan.existingSheetIdToDelete } });
}
requests.push({
  updateSheetProperties: {
    properties: {
      sheetId: copiedSheetId,
      title: plan.targetTabName,
      index: 0,
      tabColorStyle: { rgbColor: { red: 0.11, green: 0.45, blue: 0.91 } },
    },
    fields: 'title,index,tabColorStyle',
  },
});

const tab = "'" + plan.targetTabName + "'";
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

return [{
  json: {
    spreadsheetId: plan.spreadsheetId,
    copiedSheetId,
    targetTabName: plan.targetTabName,
    templateLabel: plan.templateLabel,
    renameBody: { requests },
    clearBody: { ranges: clearRanges },
  },
}];`,
    },
  },
  output: [{ spreadsheetId: 'test', copiedSheetId: 123456, targetTabName: 'worksheet data', renameBody: {}, clearBody: {} }],
});

const renameWorksheetTab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Rename Worksheet Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.renameBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [] }],
});

const clearWorksheetInputCells = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Clear Sample Input Cells',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Prepare WS Rename & Clear").item.json.spreadsheetId }}/values:batchClear'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($("Prepare WS Rename & Clear").item.json.clearBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', clearedRanges: [] }],
});

const formatWsResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format WS Success',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const prep = $('Prepare WS Rename & Clear').first().json;
const cleared = $input.first().json;
return [{
  json: {
    ok: true,
    action: 'create_worksheet',
    spreadsheetId: prep.spreadsheetId,
    sheetId: prep.copiedSheetId,
    tabName: prep.targetTabName,
    templateLabel: prep.templateLabel,
    clearedRangesCount: (cleared.clearedRanges || []).length,
    message: 'Tab "' + prep.targetTabName + '" (' + prep.templateLabel + ') berhasil dibuat kosong dan siap diisi.',
  },
}];`,
    },
  },
  output: [{ ok: true, tabName: 'worksheet data', message: 'Success' }],
});

const respondWsSuccess = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond WS Success',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: true }],
});

const webhookCreateRef = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Create Reference',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/builder/reference',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { spreadsheetId: 'test', year: 2025, standardInvs: ['SM 001'], includeDriftYear: true, includeEnv: true, envLocation: 'INLAB', overwrite: true } }],
});

const fetchTargetMetaRef = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Target Meta (Ref)',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ ($json.body?.spreadsheetId ?? $json.spreadsheetId ?? "").trim() }}?fields=properties.title,sheets.properties(sheetId,title,index)'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: {
          response: {
            fullResponse: true,
            neverError: true,
          },
        },
      },
    },
  },
  output: [{ statusCode: 200, body: { properties: { title: 'Test' }, sheets: [] } }],
});

const readMasterMassaRef = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Standar Massa (Ref)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1145274473', cachedResultName: 'ref_standar_massa' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025 }],
});

const readMasterTitikRef = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Standar Titik (Ref)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '2004140431', cachedResultName: 'ref_standar_massa_titik' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025, label_keping: '10', nominal_g: 10, koreksi_g: -0.0000352, u95_mg: 0.0083 }],
});

const readMasterEnvRef = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Alat Lingkungan (Ref)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1670516698', cachedResultName: 'ref_alat_lingkungan' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ instrument_sn: 'TH2023-01', jenis_alat: 'Thermo Hygrometer', lokasi_penggunaan: 'INLAB' }],
});

const readMasterEnvCorrRef = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Alat Koreksi (Ref)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '880819222', cachedResultName: 'ref_alat_lingkungan_koreksi' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ instrument_sn: 'TH2023-01', parameter: 'suhu_c', nilai_nominal: 20, koreksi: -0.2 }],
});

const buildRefSheetPlan = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Reference Tab Plan',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const req = $('POST Create Reference').first().json;
const body = req.body || req || {};
const spreadsheetId = String(body.spreadsheetId || '').trim();
const year = Number(body.year || 2025);
const standardInvsRaw = Array.isArray(body.standardInvs) && body.standardInvs.length > 0 ? body.standardInvs : ['SM 001'];
const standardInvs = standardInvsRaw.map((s) => String(s).trim());
const includeDriftYear = body.includeDriftYear !== false;
const includeEnv = body.includeEnv !== false;
const envLocation = String(body.envLocation || 'INLAB').toUpperCase();
const overwrite = body.overwrite !== false;

const metaRes = $('Fetch Target Meta (Ref)').first().json;
const statusCode = Number(metaRes.statusCode || 0);
const saEmail = 'n8n-tempa@scenic-flux-289903.iam.gserviceaccount.com';

if (!spreadsheetId) {
  return [{ json: { canProceed: false, ok: false, code: 'MISSING_ID', message: 'Spreadsheet ID wajib diisi.' } }];
}
if (statusCode !== 200) {
  return [{
    json: {
      canProceed: false,
      ok: false,
      code: 'ACCESS_DENIED',
      message: 'Tidak dapat mengakses spreadsheet. Pastikan file berada di folder KALIBRASI atau share Editor ke ' + saEmail,
    },
  }];
}

const tabName = 'Reference Data ' + year;
const sheets = (metaRes.body?.sheets || []).map((s) => s.properties);
const existingTab = sheets.find((s) => String(s.title || '').trim().toLowerCase() === tabName.toLowerCase());

if (existingTab && !overwrite) {
  return [{
    json: {
      canProceed: false,
      ok: false,
      code: 'TAB_EXISTS',
      message: 'Tab "' + tabName + '" sudah ada. Aktifkan opsi timpa untuk memperbarui.',
    },
  }];
}

const stdMassa = $('Read Ref Standar Massa (Ref)').all().map((i) => i.json);
const stdTitik = $('Read Ref Standar Titik (Ref)').all().map((i) => i.json);
const envAlat = $('Read Ref Alat Lingkungan (Ref)').all().map((i) => i.json);
const envCorr = $('Read Ref Alat Koreksi (Ref)').all().map((i) => i.json);

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const allYears = [...new Set(stdTitik.map((t) => Number(t.tahun_sertifikat)).filter(Boolean))].sort((a, b) => b - a);
const prevYear = allYears.find((y) => y < year) || null;

const selectedStds = stdMassa.filter(
  (s) => standardInvs.includes(str(s.no_inv)) && Number(s.tahun_sertifikat) === year
);
const selectedTitik = stdTitik.filter(
  (t) => standardInvs.includes(str(t.no_inv)) && Number(t.tahun_sertifikat) === year
);

const prevMap = {};
if (includeDriftYear && prevYear) {
  for (const t of stdTitik) {
    if (standardInvs.includes(str(t.no_inv)) && Number(t.tahun_sertifikat) === prevYear) {
      prevMap[str(t.no_inv) + '__' + str(t.label_keping)] = t;
    }
  }
}

const rows = [];
const sectionHeaderRows = [];
const tableHeaderRows = [];

rows.push(['MASTER REFERENCE KALIBRASI — STANDAR MASSA (' + year + ')', '', '', '', '', '', '', '', '', '']);
rows.push(['Sumber Live: Master Reference Kalibrasi', '', 'Standar Dipilih: ' + standardInvs.join(', '), '', '', 'Lokasi Env: ' + envLocation, '', 'Disinkronkan: ' + new Date().toISOString(), '', '']);
rows.push([]);

sectionHeaderRows.push(rows.length);
rows.push(['1. IDENTITAS STANDAR MASSA AKTIF (' + year + ')']);
tableHeaderRows.push(rows.length);
rows.push(['No. Inv', 'Tahun', 'Nama Standar', 'Merk', 'Type / Class', 'Serial No', 'Kapasitas', 'Tanggal Kalibrasi', 'Tertelusur', 'Aktif']);
for (const s of selectedStds) {
  rows.push([
    str(s.no_inv),
    Number(s.tahun_sertifikat),
    str(s.nama_standar),
    str(s.merk),
    str(s.type_class),
    str(s.serial_no),
    str(s.kapasitas),
    str(s.tanggal_kalibrasi),
    str(s.tertelusur),
    s.is_active === true || str(s.is_active).toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE',
  ]);
}
rows.push([]);

sectionHeaderRows.push(rows.length);
const driftLabel = includeDriftYear && prevYear ? ' & Drift vs ' + prevYear : '';
rows.push(['2. DATA KEPING & KOREKSI STANDAR (' + year + driftLabel + ')']);
tableHeaderRows.push(rows.length);
rows.push(['No. Inv', 'Label Keping', 'Nominal (g)', 'Satuan Asli', 'Konvensional (g)', 'Koreksi ' + year + ' (g)', 'U95% ' + year + ' (mg)', prevYear ? 'U95% ' + prevYear + ' (mg)' : 'U95% Prev (mg)', 'Drift (mg)']);
for (const t of selectedTitik) {
  const key = str(t.no_inv) + '__' + str(t.label_keping);
  const prev = prevMap[key];
  const uCurr = num(t.u95_mg);
  const uPrev = prev ? num(prev.u95_mg) : '';
  const drift = prev ? Math.round((Math.abs(uCurr - num(prev.u95_mg)) / 2) * 1e8) / 1e8 : '';
  rows.push([
    str(t.no_inv),
    str(t.label_keping),
    num(t.nominal_g),
    str(t.satuan_asli),
    num(t.konvensional_g),
    num(t.koreksi_g),
    uCurr,
    uPrev,
    drift,
  ]);
}

if (includeEnv) {
  rows.push([]);
  sectionHeaderRows.push(rows.length);
  rows.push(['3. ALAT LINGKUNGAN (' + envLocation + ' + BAROMETER)']);
  tableHeaderRows.push(rows.length);
  rows.push(['Instrument SN', 'Jenis Alat', 'Merk', 'Tipe', 'Lokasi', 'U Suhu (°C)', 'U RH (%RH)', 'U Tekanan (hPa)']);
  const selectedEnv = envAlat.filter(
    (a) => str(a.lokasi_penggunaan).toUpperCase() === envLocation || str(a.jenis_alat).toLowerCase().includes('barometer')
  );
  const selectedEnvSns = new Set(selectedEnv.map((a) => str(a.instrument_sn)));
  for (const a of selectedEnv) {
    rows.push([
      str(a.instrument_sn),
      str(a.jenis_alat),
      str(a.merk),
      str(a.tipe),
      str(a.lokasi_penggunaan),
      a.u_suhu_c ?? '',
      a.u_rh_pct ?? '',
      a.u_tekanan_hpa ?? '',
    ]);
  }
  rows.push([]);
  sectionHeaderRows.push(rows.length);
  rows.push(['4. TABEL KOREKSI ALAT LINGKUNGAN']);
  tableHeaderRows.push(rows.length);
  rows.push(['Instrument SN', 'Parameter', 'Nominal', 'Aktual', 'Koreksi', 'Satuan']);
  for (const c of envCorr) {
    if (!selectedEnvSns.has(str(c.instrument_sn))) continue;
    rows.push([
      str(c.instrument_sn),
      str(c.parameter),
      num(c.nilai_nominal),
      num(c.nilai_aktual),
      num(c.koreksi),
      str(c.satuan),
    ]);
  }
}

const createRequests = [];
if (existingTab) {
  createRequests.push({ deleteSheet: { sheetId: existingTab.sheetId } });
}
createRequests.push({
  addSheet: {
    properties: {
      title: tabName,
      tabColorStyle: { rgbColor: { red: 0.05, green: 0.58, blue: 0.53 } },
      gridProperties: { rowCount: Math.max(60, rows.length + 10), columnCount: 12 },
    },
  },
});

return [{
  json: {
    canProceed: true,
    spreadsheetId,
    tabName,
    year,
    prevYear,
    standardInvs,
    envLocation,
    piecesCount: selectedTitik.length,
    standardsCount: selectedStds.length,
    createBody: { requests: createRequests },
    rows,
    sectionHeaderRows,
    tableHeaderRows,
  },
}];`,
    },
  },
  output: [{ canProceed: true, spreadsheetId: 'test', tabName: 'Reference Data 2025', createBody: {}, rows: [] }],
});

const ifRefReady = ifElse({
  version: 2.4,
  config: {
    name: 'Can Create Reference?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'ref-can-proceed',
            leftValue: expr('{{ $json.canProceed }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const respondRefError = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Ref Error',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: false, message: 'Error' }],
});

const createRefTab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Create Reference Sheet Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.createBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [{ addSheet: { properties: { sheetId: 99999 } } }] }],
});

const buildRefValuesAndStyles = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare Ref Values & Styles',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Reference Tab Plan').first().json;
const createRes = $input.first().json;
const addReply = (createRes.replies || []).find((r) => r && r.addSheet);
const newSheetId = addReply?.addSheet?.properties?.sheetId;

const valuesBody = {
  valueInputOption: 'USER_ENTERED',
  data: [
    {
      range: "'" + plan.tabName + "'!A1",
      values: plan.rows,
    },
  ],
};

const styleRequests = [
  {
    repeatCell: {
      range: { sheetId: newSheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 10 },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.06, green: 0.15, blue: 0.30 },
          textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 12 },
          verticalAlignment: 'MIDDLE',
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment)',
    },
  },
  {
    repeatCell: {
      range: { sheetId: newSheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 10 },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.93, green: 0.96, blue: 0.99 },
          textFormat: { italic: true, fontSize: 9, foregroundColor: { red: 0.25, green: 0.33, blue: 0.45 } },
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat)',
    },
  },
];

for (const rIdx of plan.sectionHeaderRows || []) {
  styleRequests.push({
    repeatCell: {
      range: { sheetId: newSheetId, startRowIndex: rIdx, endRowIndex: rIdx + 1, startColumnIndex: 0, endColumnIndex: 10 },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.88, green: 0.95, blue: 0.94 },
          textFormat: { bold: true, fontSize: 10, foregroundColor: { red: 0.05, green: 0.35, blue: 0.32 } },
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat)',
    },
  });
}

for (const rIdx of plan.tableHeaderRows || []) {
  styleRequests.push({
    repeatCell: {
      range: { sheetId: newSheetId, startRowIndex: rIdx, endRowIndex: rIdx + 1, startColumnIndex: 0, endColumnIndex: 10 },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.12, green: 0.24, blue: 0.40 },
          textFormat: { bold: true, fontSize: 10, foregroundColor: { red: 1, green: 1, blue: 1 } },
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat)',
    },
  });
}

styleRequests.push({
  autoResizeDimensions: {
    dimensions: { sheetId: newSheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 10 },
  },
});

return [{
  json: {
    spreadsheetId: plan.spreadsheetId,
    newSheetId,
    tabName: plan.tabName,
    year: plan.year,
    prevYear: plan.prevYear,
    standardInvs: plan.standardInvs,
    standardsCount: plan.standardsCount,
    piecesCount: plan.piecesCount,
    valuesBody,
    styleBody: { requests: styleRequests },
  },
}];`,
    },
  },
  output: [{ spreadsheetId: 'test', newSheetId: 99999, tabName: 'Reference Data 2025', valuesBody: {}, styleBody: {} }],
});

const writeRefTabValues = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Write Reference Data Values',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.spreadsheetId }}/values:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.valuesBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', totalUpdatedCells: 120 }],
});

const styleRefTab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Style Reference Sheet Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Prepare Ref Values & Styles").item.json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($("Prepare Ref Values & Styles").item.json.styleBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [] }],
});

const formatRefResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Ref Success',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const prep = $('Prepare Ref Values & Styles').first().json;
return [{
  json: {
    ok: true,
    action: 'create_reference',
    spreadsheetId: prep.spreadsheetId,
    sheetId: prep.newSheetId,
    tabName: prep.tabName,
    year: prep.year,
    prevYear: prep.prevYear,
    standardInvs: prep.standardInvs,
    standardsCount: prep.standardsCount,
    piecesCount: prep.piecesCount,
    message: 'Tab "' + prep.tabName + '" berhasil dibuat dengan ' + prep.standardsCount + ' set standar (' + prep.piecesCount + ' keping) dari Master Reference Kalibrasi.',
  },
}];`,
    },
  },
  output: [{ ok: true, tabName: 'Reference Data 2025', message: 'Success' }],
});

const respondRefSuccess = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Ref Success',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: true }],
});

const webhookGenerateCert = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Generate Certificate',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/builder/generate',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { spreadsheetId: 'test', envLocation: 'INLAB', overwrite: true } }],
});

const fetchTargetMetaGen = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Target Meta (Gen)',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ ($json.body?.spreadsheetId ?? $json.spreadsheetId ?? "").trim() }}?fields=properties.title,sheets.properties(sheetId,title,index)'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: {
          response: {
            fullResponse: true,
            neverError: true,
          },
        },
      },
    },
  },
  output: [{ statusCode: 200, body: { properties: { title: 'Test' }, sheets: [] } }],
});

const readTargetWsGen = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Target Worksheet (Gen)',
    onError: 'continueRegularOutput',
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: {
        __rl: true,
        mode: 'id',
        value: expr('{{ ($("POST Generate Certificate").first().json.body?.spreadsheetId ?? $("POST Generate Certificate").first().json.spreadsheetId ?? "").trim() }}'),
      },
      sheetName: { __rl: true, mode: 'name', value: 'worksheet data' },
      options: {
        dataLocationOnSheet: { values: { rangeDefinition: 'specifyRangeA1', range: 'A1:AF60' } },
        outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } },
      },
    },
  },
  output: [{ row_number: 7, col_9: 'Timbangan Digital' }],
});

const readMasterMassaGen = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Standar Massa (Gen)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1145274473', cachedResultName: 'ref_standar_massa' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025 }],
});

const readMasterTitikGen = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Standar Titik (Gen)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '2004140431', cachedResultName: 'ref_standar_massa_titik' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025, label_keping: '10', nominal_g: 10, koreksi_g: -0.0000352, u95_mg: 0.0083 }],
});

const readMasterEnvGen = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Ref Alat Lingkungan (Gen)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1670516698', cachedResultName: 'ref_alat_lingkungan' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ instrument_sn: 'TH2023-01', jenis_alat: 'Thermo Hygrometer', lokasi_penggunaan: 'INLAB', u_suhu_c: 1.03, u_rh_pct: 2.7 }],
});

const computeMetrologyPlan = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Compute Metrology Plan',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const req = $('POST Generate Certificate').first().json;
const body = req.body || req || {};
const spreadsheetId = String(body.spreadsheetId || '').trim();
const envLocation = String(body.envLocation || 'INLAB').toUpperCase();
const overwrite = body.overwrite !== false;

const metaRes = $('Fetch Target Meta (Gen)').first().json;
const statusCode = Number(metaRes.statusCode || 0);
if (!spreadsheetId || statusCode !== 200) {
  return [{ json: { canProceed: false, ok: false, code: 'ACCESS_DENIED', message: 'Tidak dapat mengakses spreadsheet target.' } }];
}

const existingSheets = (metaRes.body?.sheets || []).map((s) => s.properties);
const hasWs = existingSheets.some((s) => String(s.title || '').trim().toLowerCase() === 'worksheet data');
if (!hasWs) {
  return [{ json: { canProceed: false, ok: false, code: 'NO_WORKSHEET', message: 'Tab "worksheet data" belum ditemukan. Jalankan Step 1 terlebih dahulu.' } }];
}

const wsRows = $('Read Target Worksheet (Gen)').all().map((i) => i.json).filter((r) => r && r.row_number !== undefined);
if (wsRows.length === 0) {
  return [{ json: { canProceed: false, ok: false, code: 'WS_READ_ERROR', message: 'Gagal membaca data dari tab "worksheet data".' } }];
}

const stdMassa = $('Read Ref Standar Massa (Gen)').all().map((i) => i.json);
const stdTitik = $('Read Ref Standar Titik (Gen)').all().map((i) => i.json);
const envAlat = $('Read Ref Alat Lingkungan (Gen)').all().map((i) => i.json);

const byRow = {};
for (const r of wsRows) byRow[r.row_number] = r;

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const hasVal = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const r8 = (v) => Math.round(v * 1e8) / 1e8;

const stdev = (arr) => {
  if (arr.length < 2) return 0;
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  const variance = arr.reduce((sum, x) => sum + Math.pow(x - mean, 2), 0) / (arr.length - 1);
  return Math.sqrt(variance);
};

const logGamma = (z) => {
  const p = [0.99999999999980993,676.5203681218851,-1259.1392167224028,771.32342877765313,-176.61502916214059,12.507343278686905,-0.13857109526572012,9.9843695780195716e-6,1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = p[0];
  for (let i = 1; i < p.length; i++) x += p[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
};
const betacf = (a, b, x) => {
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return h;
};
const betai = (a, b, x) => {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
  return 1 - bt * betacf(b, a, 1 - x) / b;
};
const tinv95 = (dfRaw) => {
  const df = Math.max(1, Math.floor(dfRaw));
  if (df > 10000) return 1.9599639845;
  let lo = 1.9, hi = 20.0;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const pTwoTail = betai(df / 2, 0.5, df / (df + mid * mid));
    if (pTwoTail > 0.05) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
};

const sourceSpreadsheetName = str(metaRes.body?.properties?.title || 'Untitled');
const noOrder = str(byRow[3]?.col_31);
const noSertifikat = str(byRow[4]?.col_31);
const jobKey = noOrder || noSertifikat || spreadsheetId;

const rentangUkur = num(byRow[11]?.col_9);
const satuanUkur = str(byRow[11]?.col_11) || 'g';
const unitMultToG = satuanUkur.toLowerCase() === 'kg' ? 1000 : 1;
const rentangG = rentangUkur * unitMultToG;
const resolusi = num(byRow[12]?.col_9);
const resolusiMg = resolusi * unitMultToG * 1000;

const suhuAwal = num(byRow[7]?.col_29);
const suhuAkhir = num(byRow[8]?.col_29);
const rhAwal = num(byRow[9]?.col_29);
const rhAkhir = num(byRow[10]?.col_29);
const tekananMmHg = num(byRow[11]?.col_29) || 756;

const standarNoInv = rentangG <= 500 ? 'SM 001' : (rentangG <= 5000 ? 'SM 002' : 'SM 004');
const activeStd = stdMassa.find(
  (s) => str(s.no_inv) === standarNoInv && (s.is_active === true || str(s.is_active).toUpperCase() === 'TRUE')
) || stdMassa.find((s) => str(s.no_inv) === standarNoInv) || {};

const yearsForStd = [...new Set(
  stdTitik.filter((t) => str(t.no_inv) === standarNoInv).map((t) => Number(t.tahun_sertifikat))
)].sort((a, b) => b - a);
const latestYear = yearsForStd[0] || 2025;
const prevYear = yearsForStd[1] || latestYear;

const titikLatest = {};
const titikPrev = {};
const availablePieces = [];
for (const t of stdTitik) {
  if (str(t.no_inv) !== standarNoInv) continue;
  const lbl = str(t.label_keping);
  const yr = Number(t.tahun_sertifikat);
  if (yr === latestYear) {
    titikLatest[lbl] = t;
    availablePieces.push({ lbl, nominal_g: num(t.nominal_g) });
  }
  if (yr === prevYear) {
    titikPrev[lbl] = t;
  }
}
availablePieces.sort((a, b) => b.nominal_g - a.nominal_g);

const autoComposePieces = (targetG) => {
  let rem = Math.round(targetG * 10000) / 10000;
  const chosen = [];
  for (const piece of availablePieces) {
    if (piece.nominal_g <= rem + 1e-9) {
      chosen.push(piece.lbl);
      rem = Math.round((rem - piece.nominal_g) * 10000) / 10000;
    }
    if (rem <= 1e-9) break;
  }
  return chosen;
};

const lookupCombo = (comboRaw, nominalG) => {
  const parts = hasVal(comboRaw)
    ? str(comboRaw).split('~').map((p) => p.trim()).filter(Boolean)
    : autoComposePieces(nominalG);
  let koreksi = 0;
  let uLatest = 0;
  let uPrev = 0;
  for (const p of parts) {
    const tL = titikLatest[p];
    const tP = titikPrev[p];
    if (tL) {
      koreksi += num(tL.koreksi_g);
      uLatest += num(tL.u95_mg);
    }
    if (tP) {
      uPrev += num(tP.u95_mg);
    }
  }
  return {
    kombinasi_standar: parts.join(' ~ '),
    koreksi_standar_g: r8(koreksi),
    u_standar_2025_mg: r8(uLatest),
    u_standar_2023_mg: r8(uPrev),
    drift_mg: r8(Math.abs(uLatest - uPrev) / 2),
  };
};

let repStart = 28, repEnd = 32, readStart = 37, readEnd = 46, eccRow = 51;
for (const r of wsRows) {
  const b = str(r.col_2).toLowerCase();
  if (b.startsWith('1. repeatability')) repStart = r.row_number + 3;
  if (b.startsWith('2. reading error')) {
    repEnd = r.row_number - 1;
    readStart = r.row_number + 4;
  }
  if (b.startsWith('3. eccentricity')) {
    readEnd = r.row_number - 2;
    eccRow = r.row_number + 3;
  }
}

const repHeaderRow = byRow[repStart - 2] || {};
const repNom1 = num(repHeaderRow.col_10) * unitMultToG;
const repNom2 = num(repHeaderRow.col_28) * unitMultToG;
const repeatability = [];
const diffs1 = [];
const diffs2 = [];
for (let row = repStart; row <= repEnd; row++) {
  const r = byRow[row];
  if (!r) continue;
  const u1 = num(r.col_2);
  if (u1 > 0 && repNom1 > 0 && hasVal(r.col_11)) {
    const z = num(r.col_4);
    const m = num(r.col_11);
    const diff = r8(m - z);
    diffs1.push(diff);
    repeatability.push({
      record_key: jobKey + '__' + repNom1 + '__' + u1,
      job_key: jobKey,
      nominal_g: repNom1,
      satuan: satuanUkur,
      urutan: u1,
      nilai_z: z,
      nilai_m: m,
      selisih_m_z: diff,
    });
  }
  const u2 = num(r.col_20);
  if (u2 > 0 && repNom2 > 0 && hasVal(r.col_29)) {
    const z = num(r.col_22);
    const m = num(r.col_29);
    const diff = r8(m - z);
    diffs2.push(diff);
    repeatability.push({
      record_key: jobKey + '__' + repNom2 + '__' + u2,
      job_key: jobKey,
      nominal_g: repNom2,
      satuan: satuanUkur,
      urutan: u2,
      nilai_z: z,
      nilai_m: m,
      selisih_m_z: diff,
    });
  }
}

const stdevMax = r8(Math.max(stdev(diffs1), stdev(diffs2)));
const stdevMaxMg = stdevMax * unitMultToG * 1000;

const thSelected = envAlat.find(
  (a) => str(a.lokasi_penggunaan).toUpperCase() === envLocation && str(a.jenis_alat).toLowerCase().includes('thermo')
) || envAlat.find((a) => str(a.instrument_sn) === 'TH2023-01') || envAlat[0] || {};
const baroRef = envAlat.find((a) => str(a.jenis_alat).toLowerCase().includes('barometer')) || {};
const uBaro = num(baroRef.u_tekanan_hpa) || 0.58;
const uHygro = num(thSelected.u_rh_pct) || 2.7;
const uThermo = num(thSelected.u_suhu_c) || 1.03;

const tAir = suhuAwal || 20.5;
const hrAir = rhAkhir || rhAwal || 59;
const pAir = tekananMmHg;
const rhoU_kgm3 = (0.34848 * pAir * 1.3332 - (0.009 * hrAir * 0.061 * tAir)) / (273.15 + tAir);
const rhoU_gcm3 = rhoU_kgm3 / 1000;
const rhoS_mgcm3 = 8000.0;

const uCiBaro = (uBaro / 2) * (0.464554 / (273.15 + tAir));
const uCiHygro = (uHygro / 2) * ((0.020582 - 0.00252 * hrAir) / (273.15 + hrAir));
const uCiThermo = (uThermo / 2) * ((-0.00252 * hrAir * (273.15 + tAir) - (0.464554 * pAir - hrAir * (0.00252 * tAir - 0.020582))) / Math.pow(273.15 + 23, 2));
const sumAir2 = Math.pow(uCiBaro, 2) + Math.pow(uCiHygro, 2) + Math.pow(uCiThermo, 2);
const sumAir4 = (Math.pow(uCiBaro, 4) + Math.pow(uCiHygro, 4) + Math.pow(uCiThermo, 4)) / 20;
const ucAir = Math.sqrt(sumAir2);
const veffAir = sumAir4 > 0 ? Math.pow(ucAir, 4) / sumAir4 : 1000;
const uRhoU = tinv95(veffAir) * ucAir;

const readingErrors = [];
const cmcDetails = [];
for (let row = readStart; row <= readEnd; row++) {
  const wsRow = byRow[row];
  if (!wsRow || !hasVal(wsRow.col_2) || !hasVal(wsRow.col_18)) continue;
  const nominalVal = num(wsRow.col_2);
  const nominalG = nominalVal * unitMultToG;
  const ref = lookupCombo(wsRow.col_9, nominalG);

  const z1 = num(wsRow.col_12);
  const m1 = num(wsRow.col_18);
  const z2 = num(wsRow.col_30);
  const diffR1Z1 = r8(m1 - z1);
  const koreksiAlatG = r8(nominalVal + ref.koreksi_standar_g / unitMultToG - diffR1Z1);
  const pembacaanTerkoreksiG = r8(nominalVal - koreksiAlatG);

  const u1 = (ref.u_standar_2025_mg / 2) * (1 + rhoU_gcm3 / rhoS_mgcm3);
  const u2 = (resolusiMg / 2) / Math.sqrt(3);
  const u3 = stdevMaxMg / Math.sqrt(2);
  const bVal = nominalVal / rhoS_mgcm3 / uRhoU / 1000;
  const u4 = bVal / Math.sqrt(3);
  const u5 = ref.drift_mg;
  const u6 = (resolusiMg / 2) / (2 * Math.sqrt(3));

  const sumSq = u1*u1 + u2*u2 + u3*u3 + u4*u4 + u5*u5 + u6*u6;
  const sum4Nu =
    Math.pow(u1, 4) / 20 +
    Math.pow(u2, 4) / 20 +
    Math.pow(u3, 4) / 9 +
    Math.pow(u4, 4) / 20 +
    Math.pow(u5, 4) / 20 +
    Math.pow(u6, 4) / 1000;
  const uc = Math.sqrt(sumSq);
  const veff = sum4Nu > 0 ? Math.pow(uc, 4) / sum4Nu : 1000;
  const kFactor = tinv95(veff);
  const u95Mg = r8(kFactor * uc);

  readingErrors.push({
    record_key: jobKey + '__' + nominalG,
    job_key: jobKey,
    nominal_g: nominalG,
    kombinasi_standar: ref.kombinasi_standar,
    koreksi_standar_g: ref.koreksi_standar_g,
    u_standar_2025_mg: ref.u_standar_2025_mg,
    u_standar_2023_mg: ref.u_standar_2023_mg,
    drift_mg: ref.drift_mg,
    z1,
    m1,
    z2,
    diff_r1_z1: diffR1Z1,
    koreksi_alat_g: koreksiAlatG,
    pembacaan_terkoreksi_g: pembacaanTerkoreksiG,
    u95_mg: u95Mg,
  });

  cmcDetails.push({
    nominal_g: nominalG,
    kombinasi_standar: ref.kombinasi_standar,
    koreksi_standar_g: ref.koreksi_standar_g,
    u1: r8(u1),
    u2: r8(u2),
    u3: r8(u3),
    u4: r8(u4),
    u5: r8(u5),
    u6: r8(u6),
    uc: r8(uc),
    veff: r8(veff),
    k: r8(kFactor),
    u95_mg: u95Mg,
  });
}

if (repeatability.length === 0) {
  return [{
    json: {
      canProceed: false,
      ok: false,
      code: 'EMPTY_REPEATABILITY',
      message: 'Data 1. Repeatability (baris 28-32) di tab "worksheet data" masih kosong. Isi minimal 1 titik uji repeatability terlebih dahulu.',
    },
  }];
}

if (readingErrors.length === 0) {
  return [{
    json: {
      canProceed: false,
      ok: false,
      code: 'EMPTY_MEASUREMENTS',
      message: 'Data pengukuran Reading Error (kolom M1 baris 37-46) di tab "worksheet data" masih kosong. Isi angka pengukuran terlebih dahulu.',
    },
  }];
}

const rEcc = byRow[eccRow] || {};
const eccNominal = num(rEcc.col_2) * unitMultToG;
const eccVals = [
  num(rEcc.col_12),
  num(rEcc.col_16),
  num(rEcc.col_20),
  num(rEcc.col_24),
  num(rEcc.col_28),
];
const eccMaxDiff = r8(Math.max(...eccVals) - Math.min(...eccVals));
const eccentricity = {
  job_key: jobKey,
  nominal_g: eccNominal,
  tengah: eccVals[0],
  depan_kiri: eccVals[1],
  belakang_kiri: eccVals[2],
  belakang_kanan: eccVals[3],
  depan_kanan: eccVals[4],
  perbedaan_maks: eccMaxDiff,
};

const preCalNom = num(byRow[24]?.col_2);
const preCalPen = num(byRow[24]?.col_7);
const maxKoreksi = Math.max(...readingErrors.map((e) => e.koreksi_alat_g));
const maxU95 = Math.max(...readingErrors.map((e) => e.u95_mg));
const limitOfPerformance = r8(Math.abs(maxKoreksi) + maxU95 * 0.001);
const identitasPemilik = str(byRow[16]?.col_9);
const suhuRata2 = r8((suhuAwal + suhuAkhir) / 2);
const rhRata2 = r8((rhAwal + rhAkhir) / 2);

const job = {
  job_key: jobKey,
  source_spreadsheet_id: spreadsheetId,
  source_spreadsheet_name: sourceSpreadsheetName,
  no_order: noOrder,
  no_sertifikat: noSertifikat,
  nama_alat: str(byRow[7]?.col_9),
  merk: str(byRow[8]?.col_9),
  type_alat: str(byRow[9]?.col_9),
  serial_nomor: str(byRow[10]?.col_9),
  rentang_ukur: rentangUkur,
  satuan_ukur: satuanUkur,
  resolusi,
  tanggal_terima: str(byRow[13]?.col_9),
  tanggal_kalibrasi: str(byRow[14]?.col_9),
  tanggal_terbit: str(byRow[15]?.col_9),
  identitas_pemilik: identitasPemilik,
  alamat: str(byRow[17]?.col_9),
  lokasi_kalibrasi: str(byRow[18]?.col_9) || identitasPemilik,
  prosedur_acuan: str(byRow[12]?.col_29),
  id_teknisi: str(byRow[13]?.col_29),
  standar_no_inv: standarNoInv,
  standar_nama: str(activeStd.nama_standar),
  standar_serial: str(activeStd.serial_no),
  suhu_awal_c: suhuAwal,
  suhu_akhir_c: suhuAkhir,
  suhu_rata2_c: suhuRata2,
  rh_awal_pct: rhAwal,
  rh_akhir_pct: rhAkhir,
  rh_rata2_pct: rhRata2,
  tekanan_udara_mmhg: tekananMmHg,
  pre_cal_nominal_g: preCalNom,
  pre_cal_penunjukan_g: preCalPen,
  pre_cal_koreksi_g: r8(preCalNom - preCalPen),
  stdev_max_g: stdevMax,
  eccentricity_nominal_g: eccNominal,
  eccentricity_max_diff_g: eccMaxDiff,
  limit_of_performance_g: limitOfPerformance,
  synced_at: new Date().toISOString(),
};

const targetsToDelete = [];
const managedNames = ['analisa', 'cmc summary', 'hal 1', 'hal 2'];
for (const s of existingSheets) {
  if (managedNames.includes(String(s.title || '').trim().toLowerCase())) {
    if (!overwrite) {
      return [{
        json: {
          canProceed: false,
          ok: false,
          code: 'TAB_EXISTS',
          message: 'Tab "' + s.title + '" sudah ada. Aktifkan opsi timpa untuk generate ulang.',
        },
      }];
    }
    targetsToDelete.push(s.sheetId);
  }
}

return [{
  json: {
    canProceed: true,
    spreadsheetId,
    templateSpreadsheetId: '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s',
    targetsToDelete,
    envLocation,
    activeStd: {
      no_inv: standarNoInv,
      nama_standar: str(activeStd.nama_standar),
      merk: str(activeStd.merk),
      type_class: str(activeStd.type_class),
      serial_no: str(activeStd.serial_no),
      tertelusur: str(activeStd.tertelusur),
    },
    envSummary: {
      suhuRata2,
      rhRata2,
      uThermo,
      uHygro,
      uBaro,
      rhoU_kgm3: r8(rhoU_kgm3),
      uRhoU: r8(uRhoU),
      instrument_sn: str(thSelected.instrument_sn),
    },
    cmcDetails,
    jobs: [job],
    repeatability,
    reading_errors: readingErrors,
    eccentricities: [eccentricity],
  },
}];`,
    },
  },
  output: [{ canProceed: true, spreadsheetId: 'test', templateSpreadsheetId: '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s', jobs: [], repeatability: [], reading_errors: [], eccentricities: [] }],
});

const ifGenReady = ifElse({
  version: 2.4,
  config: {
    name: 'Can Generate Cert?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'gen-can-proceed',
            leftValue: expr('{{ $json.canProceed }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const respondGenError = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Gen Error',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: false, message: 'Error' }],
});

const copyTemplateAnalisa = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy Template ANALISA',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://sheets.googleapis.com/v4/spreadsheets/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/sheets/1950223475:copyTo',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Compute Metrology Plan").item.json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 201 }],
});

const copyTemplateHal1 = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy Template Hal 1',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://sheets.googleapis.com/v4/spreadsheets/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/sheets/590543686:copyTo',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Compute Metrology Plan").item.json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 202 }],
});

const copyTemplateHal2 = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy Template Hal 2',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://sheets.googleapis.com/v4/spreadsheets/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/sheets/942976099:copyTo',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Compute Metrology Plan").item.json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 203 }],
});

const prepareGenTabsBatch = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare Gen Tab Structure',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Compute Metrology Plan').first().json;
const analisaId = $('Copy Template ANALISA').first().json.sheetId;
const hal1Id = $('Copy Template Hal 1').first().json.sheetId;
const hal2Id = $('Copy Template Hal 2').first().json.sheetId;

const requests = [];
for (const delId of plan.targetsToDelete || []) {
  requests.push({ deleteSheet: { sheetId: delId } });
}
requests.push({
  updateSheetProperties: {
    properties: {
      sheetId: analisaId,
      title: 'ANALISA',
      tabColorStyle: { rgbColor: { red: 0.96, green: 0.62, blue: 0.04 } },
    },
    fields: 'title,tabColorStyle',
  },
});
requests.push({
  addSheet: {
    properties: {
      title: 'CMC Summary',
      tabColorStyle: { rgbColor: { red: 0.49, green: 0.23, blue: 0.93 } },
      gridProperties: { rowCount: 40, columnCount: 14 },
    },
  },
});
requests.push({
  updateSheetProperties: {
    properties: {
      sheetId: hal1Id,
      title: 'Hal 1',
      tabColorStyle: { rgbColor: { red: 0.09, green: 0.64, blue: 0.29 } },
    },
    fields: 'title,tabColorStyle',
  },
});
requests.push({
  updateSheetProperties: {
    properties: {
      sheetId: hal2Id,
      title: 'Hal 2',
      tabColorStyle: { rgbColor: { red: 0.09, green: 0.64, blue: 0.29 } },
    },
    fields: 'title,tabColorStyle',
  },
});

return [{
  json: {
    spreadsheetId: plan.spreadsheetId,
    analisaId,
    hal1Id,
    hal2Id,
    batchBody: { requests },
  },
}];`,
    },
  },
  output: [{ spreadsheetId: 'test', batchBody: {} }],
});

const applyGenTabStructure = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Apply Gen Tab Structure',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.batchBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [{ addSheet: { properties: { sheetId: 204 } } }] }],
});

const prepareGenValuesAndStyles = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare Gen Values & Styles',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Compute Metrology Plan').first().json;
const structRes = $input.first().json;
const addReply = (structRes.replies || []).find((r) => r && r.addSheet);
const cmcSheetId = addReply?.addSheet?.properties?.sheetId;
const job = plan.jobs[0];
const std = plan.activeStd;
const env = plan.envSummary;

const analisaKoreksiCol = [];
const hal2U95Col = [];
for (let i = 0; i < 10; i++) {
  const re = plan.reading_errors[i];
  analisaKoreksiCol.push([re ? re.koreksi_standar_g : '']);
  hal2U95Col.push([re ? re.u95_mg : '']);
}

const cmcRows = [
  ['UNCERTAINTY BUDGET SUMMARY (CMC — GENERATIVE ENGINE IK DAS MS01)'],
  ['Job Key: ' + job.job_key, '', 'Alat: ' + job.nama_alat, '', 'Standar: ' + std.no_inv + ' (' + std.nama_standar + ')', '', 'Env: ' + plan.envLocation + ' (' + env.instrument_sn + ')'],
  [],
  ['1. PARAMETER LINGKUNGAN & DENSITAS UDARA'],
  ['Suhu Rata-rata (°C)', 'RH Rata-rata (%RH)', 'Tekanan (mmHg)', 'U Thermo (°C)', 'U Hygro (%RH)', 'U Baro (hPa)', 'Densitas Udara ρu (kg/m3)', 'Uρu (mg/cm3)', 'STDEV Max (g)', 'Limit of Performance (g)'],
  [env.suhuRata2, env.rhRata2, job.tekanan_udara_mmhg, env.uThermo, env.uHygro, env.uBaro, env.rhoU_kgm3, env.uRhoU, job.stdev_max_g, job.limit_of_performance_g],
  [],
  ['2. 6-COMPONENT UNCERTAINTY BUDGET PER TITIK NOMINAL (mg)'],
  ['Nominal (g)', 'Kombinasi Standar', 'Koreksi Std (g)', 'u1 Standar', 'u2 Resolusi', 'u3 Repeat', 'u4 Buoyancy', 'u5 Drift', 'u6 Rounding', 'uc (mg)', 'νeff', 'k (95%)', 'U95% (mg)'],
];
for (const c of plan.cmcDetails) {
  cmcRows.push([
    c.nominal_g,
    c.kombinasi_standar,
    c.koreksi_standar_g,
    c.u1,
    c.u2,
    c.u3,
    c.u4,
    c.u5,
    c.u6,
    c.uc,
    c.veff,
    c.k,
    c.u95_mg,
  ]);
}

const valuesBody = {
  valueInputOption: 'USER_ENTERED',
  data: [
    { range: "'ANALISA'!I22:I31", values: analisaKoreksiCol },
    { range: "'Hal 1'!I15", values: [[std.nama_standar]] },
    { range: "'Hal 1'!I17", values: [[std.merk]] },
    { range: "'Hal 1'!I19", values: [[std.type_class + ' / ' + std.serial_no]] },
    { range: "'Hal 1'!J32", values: [[env.suhuRata2]] },
    { range: "'Hal 1'!K32", values: [['± ' + String(env.uThermo).replace('.', ',')]] },
    { range: "'Hal 1'!Q32", values: [[env.rhRata2]] },
    { range: "'Hal 1'!R32", values: [['± ' + String(env.uHygro).replace('.', ',')]] },
    { range: "'Hal 2'!AA31:AA40", values: hal2U95Col },
    { range: "'Hal 2'!W46", values: [['=ANALISA!X36']] },
    { range: "'CMC Summary'!A1", values: cmcRows },
  ],
};

const styleBody = {
  requests: [
    {
      repeatCell: {
        range: { sheetId: cmcSheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 13 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.24, green: 0.13, blue: 0.48 },
            textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 12 },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    },
    {
      repeatCell: {
        range: { sheetId: cmcSheetId, startRowIndex: 4, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: 10 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.12, green: 0.24, blue: 0.40 },
            textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 10 },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    },
    {
      repeatCell: {
        range: { sheetId: cmcSheetId, startRowIndex: 8, endRowIndex: 9, startColumnIndex: 0, endColumnIndex: 13 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.12, green: 0.24, blue: 0.40 },
            textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 10 },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    },
    {
      autoResizeDimensions: {
        dimensions: { sheetId: cmcSheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 13 },
      },
    },
  ],
};

return [{
  json: {
    spreadsheetId: plan.spreadsheetId,
    cmcSheetId,
    valuesBody,
    styleBody,
    jobs: plan.jobs,
    repeatability: plan.repeatability,
    reading_errors: plan.reading_errors,
    eccentricities: plan.eccentricities,
  },
}];`,
    },
  },
  output: [{ spreadsheetId: 'test', valuesBody: {}, styleBody: {}, jobs: [], repeatability: [], reading_errors: [], eccentricities: [] }],
});

const writeGenTabValues = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Write Analisa CMC Hal 1 & 2',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.spreadsheetId }}/values:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.valuesBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', totalUpdatedCells: 180 }],
});

const styleCmcSummaryTab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Style CMC Summary Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Prepare Gen Values & Styles").item.json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($("Prepare Gen Values & Styles").item.json.styleBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [] }],
});

const emitDbPayload = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Emit Data Table Records',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Compute Metrology Plan').first().json;
return [{
  json: {
    jobs: plan.jobs,
    repeatability: plan.repeatability,
    reading_errors: plan.reading_errors,
    eccentricities: plan.eccentricities,
  },
}];`,
    },
  },
  output: [{ jobs: [{ job_key: 'demo' }], repeatability: [{ record_key: 'demo__50__1' }], reading_errors: [{ record_key: 'demo__10' }], eccentricities: [{ job_key: 'demo' }] }],
});

const splitJobGen = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1.1,
  config: {
    name: 'Split Job (Gen)',
    parameters: { fieldToSplitOut: 'jobs', include: 'noOtherFields' },
  },
  output: [{ job_key: 'demo' }],
});

const upsertJobGen = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Upsert kalibrasi_job (Gen)',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: { __rl: true, mode: 'list', value: 'GuI8ZbSEj72f9g97', cachedResultName: 'kalibrasi_job' },
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'job_key', condition: 'eq', keyValue: expr('{{ $json.job_key }}') }] },
      columns: { mappingMode: 'autoMapInputData', value: {} },
    },
  },
  output: [{ job_key: 'demo' }],
});

const splitRepGen = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1.1,
  config: {
    name: 'Split Repeatability (Gen)',
    parameters: { fieldToSplitOut: 'repeatability', include: 'noOtherFields' },
  },
  output: [{ record_key: 'demo__50__1' }],
});

const upsertRepGen = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Upsert kalibrasi_repeatability (Gen)',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: { __rl: true, mode: 'list', value: 'qOK2JTxSP284XxX2', cachedResultName: 'kalibrasi_repeatability' },
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'record_key', condition: 'eq', keyValue: expr('{{ $json.record_key }}') }] },
      columns: { mappingMode: 'autoMapInputData', value: {} },
    },
  },
  output: [{ record_key: 'demo__50__1' }],
});

const splitReadErrGen = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1.1,
  config: {
    name: 'Split Reading Error (Gen)',
    parameters: { fieldToSplitOut: 'reading_errors', include: 'noOtherFields' },
  },
  output: [{ record_key: 'demo__10' }],
});

const upsertReadErrGen = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Upsert kalibrasi_reading_error (Gen)',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: { __rl: true, mode: 'list', value: 'mUWxcumVt3Wzyhjs', cachedResultName: 'kalibrasi_reading_error' },
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'record_key', condition: 'eq', keyValue: expr('{{ $json.record_key }}') }] },
      columns: { mappingMode: 'autoMapInputData', value: {} },
    },
  },
  output: [{ record_key: 'demo__10' }],
});

const splitEccGen = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1.1,
  config: {
    name: 'Split Eccentricity (Gen)',
    parameters: { fieldToSplitOut: 'eccentricities', include: 'noOtherFields' },
  },
  output: [{ job_key: 'demo' }],
});

const upsertEccGen = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Upsert kalibrasi_eccentricity (Gen)',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: { __rl: true, mode: 'list', value: 'EzceNUHy4GpW0D92', cachedResultName: 'kalibrasi_eccentricity' },
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'job_key', condition: 'eq', keyValue: expr('{{ $json.job_key }}') }] },
      columns: { mappingMode: 'autoMapInputData', value: {} },
    },
  },
  output: [{ job_key: 'demo' }],
});

const waitAllGenUpserts = merge({
  version: 3.2,
  config: {
    name: 'Wait All Gen Upserts',
    parameters: {
      mode: 'chooseBranch',
      numberInputs: 4,
      chooseBranchMode: 'waitForAll',
      output: 'specifiedInput',
      useDataOfInput: '1',
    },
  },
});

const formatGenResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Gen Success',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Compute Metrology Plan').first().json;
const job = plan.jobs[0];
const maxU95 = Math.max(...plan.reading_errors.map((e) => e.u95_mg));
return [{
  json: {
    ok: true,
    action: 'generate_certificate',
    spreadsheetId: plan.spreadsheetId,
    jobKey: job.job_key,
    noOrder: job.no_order,
    noSertifikat: job.no_sertifikat,
    standarNoInv: job.standar_no_inv,
    standarNama: job.standar_nama,
    createdTabs: ['ANALISA', 'CMC Summary', 'Hal 1', 'Hal 2'],
    summary: {
      pointsComputed: plan.reading_errors.length,
      stdevMaxG: job.stdev_max_g,
      eccentricityMaxDiffG: job.eccentricity_max_diff_g,
      maxU95Mg: maxU95,
      limitOfPerformanceG: job.limit_of_performance_g,
      bookedToDataTables: true,
    },
    message: 'Tab ANALISA, CMC Summary, Hal 1, dan Hal 2 berhasil dibuat & dibukukan ke 4 n8n Data Tables.',
  },
}];`,
    },
  },
  output: [{ ok: true, createdTabs: ['ANALISA', 'CMC Summary', 'Hal 1', 'Hal 2'] }],
});

const respondGenSuccess = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Gen Success',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: true }],
});

export default workflow('kalibrasi-sheet-builder-api', 'Kalibrasi Sheet Builder API (Chrome Extension)', {
  settings: {
    timezone: 'Asia/Jakarta',
    executionOrder: 'v1',
  },
})
  .add(webhookInspect)
  .to(fetchTargetMetaInspect)
  .to(readMasterMassaInspect)
  .to(readMasterEnvInspect)
  .to(buildInspectPayload)
  .to(respondInspect)
  .add(webhookCreateWorksheet)
  .to(fetchTargetMetaWs)
  .to(validateWsRequest)
  .to(
    ifWsReady
      .onTrue(
        copyTemplateWorksheet
          .to(prepareWsRenameAndClear)
          .to(renameWorksheetTab)
          .to(clearWorksheetInputCells)
          .to(formatWsResponse)
          .to(respondWsSuccess)
      )
      .onFalse(respondWsError)
  )
  .add(webhookCreateRef)
  .to(fetchTargetMetaRef)
  .to(readMasterMassaRef)
  .to(readMasterTitikRef)
  .to(readMasterEnvRef)
  .to(readMasterEnvCorrRef)
  .to(buildRefSheetPlan)
  .to(
    ifRefReady
      .onTrue(
        createRefTab
          .to(buildRefValuesAndStyles)
          .to(writeRefTabValues)
          .to(styleRefTab)
          .to(formatRefResponse)
          .to(respondRefSuccess)
      )
      .onFalse(respondRefError)
  )
  .add(webhookGenerateCert)
  .to(fetchTargetMetaGen)
  .to(readTargetWsGen)
  .to(readMasterMassaGen)
  .to(readMasterTitikGen)
  .to(readMasterEnvGen)
  .to(computeMetrologyPlan)
  .to(
    ifGenReady
      .onTrue(
        copyTemplateAnalisa
          .to(copyTemplateHal1)
          .to(copyTemplateHal2)
          .to(prepareGenTabsBatch)
          .to(applyGenTabStructure)
          .to(prepareGenValuesAndStyles)
          .to(writeGenTabValues)
          .to(styleCmcSummaryTab)
          .to(emitDbPayload)
      )
      .onFalse(respondGenError)
  )
  .add(emitDbPayload)
  .to(splitJobGen.to(upsertJobGen).to(waitAllGenUpserts.input(0)))
  .add(emitDbPayload)
  .to(splitRepGen.to(upsertRepGen).to(waitAllGenUpserts.input(1)))
  .add(emitDbPayload)
  .to(splitReadErrGen.to(upsertReadErrGen).to(waitAllGenUpserts.input(2)))
  .add(emitDbPayload)
  .to(splitEccGen.to(upsertEccGen).to(waitAllGenUpserts.input(3)))
  .add(waitAllGenUpserts)
  .to(formatGenResponse)
  .to(respondGenSuccess)
  .group(
    'Route 1 - Inspect Sheet & Catalog',
    [fetchTargetMetaInspect, readMasterMassaInspect, readMasterEnvInspect, buildInspectPayload, respondInspect],
    { description: 'Checks Service Account access, lists tabs, and loads live Master Reference catalog' }
  )
  .group(
    'Route 2 - Step 1 Create Worksheet Data',
    [
      fetchTargetMetaWs,
      validateWsRequest,
      ifWsReady,
      respondWsError,
      copyTemplateWorksheet,
      prepareWsRenameAndClear,
      renameWorksheetTab,
      clearWorksheetInputCells,
      formatWsResponse,
      respondWsSuccess,
    ],
    { description: 'Copies blank worksheet data template into active Google Sheet and clears sample inputs' }
  )
  .group(
    'Route 3 - Step 2 Create Reference Tab',
    [
      fetchTargetMetaRef,
      readMasterMassaRef,
      readMasterTitikRef,
      readMasterEnvRef,
      readMasterEnvCorrRef,
      buildRefSheetPlan,
      ifRefReady,
      respondRefError,
      createRefTab,
      buildRefValuesAndStyles,
      writeRefTabValues,
      styleRefTab,
      formatRefResponse,
      respondRefSuccess,
    ],
    { description: 'Pulls selected standard year and env instruments from Master Reference into a new tab' }
  )
  .group(
    'Route 4 - Step 3 Generate Cert & Bookkeep',
    [
      fetchTargetMetaGen,
      readTargetWsGen,
      readMasterMassaGen,
      readMasterTitikGen,
      readMasterEnvGen,
      computeMetrologyPlan,
      ifGenReady,
      respondGenError,
      copyTemplateAnalisa,
      copyTemplateHal1,
      copyTemplateHal2,
      prepareGenTabsBatch,
      applyGenTabStructure,
      prepareGenValuesAndStyles,
      writeGenTabValues,
      styleCmcSummaryTab,
      emitDbPayload,
      splitJobGen,
      upsertJobGen,
      splitRepGen,
      upsertRepGen,
      splitReadErrGen,
      upsertReadErrGen,
      splitEccGen,
      upsertEccGen,
      waitAllGenUpserts,
      formatGenResponse,
      respondGenSuccess,
    ],
    { description: 'Computes U95% metrology, generates ANALISA, CMC Summary, Hal 1 & 2, and upserts Data Tables' }
  );
