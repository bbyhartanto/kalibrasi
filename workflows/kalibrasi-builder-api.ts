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

const hasStd2023 = lowerTitles.includes('std sertifikat 2023');
const hasStd2025 = lowerTitles.includes('std sertifikat 2025');
const hasKoreksiRuang = lowerTitles.includes('koreksi suhu ruang');

return [{
  json: {
    ok: true,
    spreadsheetId,
    title: metaBody.properties?.title || 'Untitled Spreadsheet',
    serviceAccountEmail: saEmail,
    sheets,
    status: {
      hasWorksheetData: lowerTitles.includes('worksheet data'),
      hasStd2023,
      hasStd2025,
      hasKoreksiRuang,
      hasReferenceData: hasStd2025 && hasStd2023 && hasKoreksiRuang,
      hasAnalisa: lowerTitles.includes('analisa'),
      hasCmc: lowerTitles.includes('cmc'),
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
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Prepare WS Rename & Clear").first().json.spreadsheetId }}/values:batchClear'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($("Prepare WS Rename & Clear").first().json.clearBody) }}'),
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
  output: [{ body: { spreadsheetId: 'test', overwrite: true } }],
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
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025, label_keping: '10', nominal_g: 10, konvensional_g: 9.9999648, u95_mg: 0.0083 }],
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
  output: [{ instrument_sn: 'TH2023-01', jenis_alat: 'Thermo Hygrometer', lokasi_penggunaan: 'INLAB', u_suhu_c: 1.03, u_rh_pct: 2.7 }],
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

const existingSheets = (metaRes.body?.sheets || []).map((s) => s.properties);
const managedNames = ['std sertifikat 2023', 'std sertifikat 2025', 'koreksi suhu ruang'];
const deleteIds = [];
for (const s of existingSheets) {
  if (managedNames.includes(String(s.title || '').trim().toLowerCase())) {
    if (!overwrite) {
      return [{
        json: {
          canProceed: false,
          ok: false,
          code: 'TAB_EXISTS',
          message: 'Tab "' + s.title + '" sudah ada. Aktifkan opsi timpa untuk memperbarui.',
        },
      }];
    }
    deleteIds.push(s.sheetId);
  }
}

const stdMassa = $('Read Ref Standar Massa (Ref)').all().map((i) => i.json);
const stdTitik = $('Read Ref Standar Titik (Ref)').all().map((i) => i.json);
const envAlat = $('Read Ref Alat Lingkungan (Ref)').all().map((i) => i.json);

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const findTitik = (inv, yr, lbl) =>
  stdTitik.find((t) => str(t.no_inv) === inv && Number(t.tahun_sertifikat) === yr && str(t.label_keping) === lbl);

const findStd = (inv, yr) =>
  stdMassa.find((s) => str(s.no_inv) === inv && Number(s.tahun_sertifikat) === yr);

const syncData = [];

const sm1_25_labels = ['10', '20', '*20', '50', '100', '200', '*200', '500'];
const sm1_25_konv = [];
const sm1_25_u95 = [];
for (const lbl of sm1_25_labels) {
  const t = findTitik('SM 001', 2025, lbl);
  sm1_25_konv.push([t ? num(t.konvensional_g) : '']);
  sm1_25_u95.push([t ? num(t.u95_mg) : '']);
}
syncData.push({ range: "'STD Sertifikat 2025'!G13:G20", values: sm1_25_konv });
syncData.push({ range: "'STD Sertifikat 2025'!P13:P20", values: sm1_25_u95 });

const sm1_25_meta = findStd('SM 001', 2025);
if (sm1_25_meta) {
  syncData.push({
    range: "'STD Sertifikat 2025'!I3:I10",
    values: [
      [str(sm1_25_meta.nama_standar)],
      [str(sm1_25_meta.merk)],
      [str(sm1_25_meta.type_class)],
      [str(sm1_25_meta.serial_no)],
      [str(sm1_25_meta.no_inv)],
      [str(sm1_25_meta.kapasitas)],
      [str(sm1_25_meta.tanggal_kalibrasi)],
      [str(sm1_25_meta.tertelusur)],
    ],
  });
}

const sm2_25_labels = ['1000', '2000', '*2000', '5000'];
const sm2_25_konv = [];
const sm2_25_u95 = [];
for (const lbl of sm2_25_labels) {
  const t = findTitik('SM 002', 2025, lbl);
  sm2_25_konv.push([t ? num(t.konvensional_g) : '']);
  sm2_25_u95.push([t ? num(t.u95_mg) : '']);
}
syncData.push({ range: "'STD Sertifikat 2025'!Z13:Z16", values: sm2_25_konv });
syncData.push({ range: "'STD Sertifikat 2025'!AM13:AM16", values: sm2_25_u95 });

const sm1_23_labels = ['1', '2', '*2', '5', '10', '20', '*20', '50', '100', '200', '*200', '500'];
const sm1_23_konv = [];
const sm1_23_u95 = [];
for (const lbl of sm1_23_labels) {
  const t = findTitik('SM 001', 2023, lbl);
  sm1_23_konv.push([t ? num(t.konvensional_g) : '']);
  sm1_23_u95.push([t ? num(t.u95_mg) : '']);
}
syncData.push({ range: "'STD Sertifikat 2023'!G13:G24", values: sm1_23_konv });
syncData.push({ range: "'STD Sertifikat 2023'!P13:P24", values: sm1_23_u95 });

const w27Formulas = [];
const y23Formulas = [];
for (let i = 0; i < 10; i++) {
  w27Formulas.push(["='worksheet data'!B" + (37 + i)]);
  y23Formulas.push(["='STD Sertifikat 2025'!W" + (27 + i)]);
}
syncData.push({ range: "'STD Sertifikat 2025'!W27:W36", values: w27Formulas });
syncData.push({ range: "'STD Sertifikat 2023'!Y23:Y32", values: y23Formulas });

const thInlab = envAlat.find((a) => str(a.instrument_sn) === 'TH2023-01');
const baro = envAlat.find((a) => str(a.jenis_alat).toLowerCase().includes('barometer'));
const thOn1 = envAlat.find((a) => str(a.instrument_sn) === 'TH2023-05');
const thOn2 = envAlat.find((a) => str(a.instrument_sn) === 'TH2023-04');
if (thInlab) {
  syncData.push({ range: "'koreksi suhu ruang'!C26", values: [[num(thInlab.u_suhu_c)]] });
  syncData.push({ range: "'koreksi suhu ruang'!F26", values: [[num(thInlab.u_rh_pct)]] });
}
if (baro) {
  syncData.push({ range: "'koreksi suhu ruang'!I25", values: [[num(baro.u_tekanan_hpa)]] });
}
if (thOn1) {
  syncData.push({ range: "'koreksi suhu ruang'!C51", values: [[num(thOn1.u_suhu_c)]] });
  syncData.push({ range: "'koreksi suhu ruang'!F51", values: [[num(thOn1.u_rh_pct)]] });
}
if (thOn2) {
  syncData.push({ range: "'koreksi suhu ruang'!C76", values: [[num(thOn2.u_suhu_c)]] });
  syncData.push({ range: "'koreksi suhu ruang'!F76", values: [[num(thOn2.u_rh_pct)]] });
}

return [{
  json: {
    canProceed: true,
    spreadsheetId,
    deleteIds,
    syncBody: {
      valueInputOption: 'USER_ENTERED',
      data: syncData,
    },
  },
}];`,
    },
  },
  output: [{ canProceed: true, spreadsheetId: 'test', deleteIds: [], syncBody: {} }],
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

const copyStd2023 = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy STD Sertifikat 2023',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://sheets.googleapis.com/v4/spreadsheets/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/sheets/1351073284:copyTo',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Build Reference Tab Plan").first().json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 301 }],
});

const copyStd2025 = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy STD Sertifikat 2025',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://sheets.googleapis.com/v4/spreadsheets/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/sheets/45280003:copyTo',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Build Reference Tab Plan").first().json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 302 }],
});

const copyKoreksiRuang = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy koreksi suhu ruang',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://sheets.googleapis.com/v4/spreadsheets/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/sheets/1105172461:copyTo',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Build Reference Tab Plan").first().json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 303 }],
});

const prepareRefRenameBatch = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare Ref Rename Batch',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Build Reference Tab Plan').first().json;
const id23 = $('Copy STD Sertifikat 2023').first().json.sheetId;
const id25 = $('Copy STD Sertifikat 2025').first().json.sheetId;
const idEnv = $('Copy koreksi suhu ruang').first().json.sheetId;

const requests = [];
for (const delId of plan.deleteIds || []) {
  requests.push({ deleteSheet: { sheetId: delId } });
}
requests.push({
  updateSheetProperties: {
    properties: {
      sheetId: id23,
      title: 'STD Sertifikat 2023',
      index: 0,
      tabColorStyle: { rgbColor: { red: 0.45, green: 0.55, blue: 0.65 } },
    },
    fields: 'title,index,tabColorStyle',
  },
});
requests.push({
  updateSheetProperties: {
    properties: {
      sheetId: id25,
      title: 'STD Sertifikat 2025',
      index: 1,
      tabColorStyle: { rgbColor: { red: 0.05, green: 0.58, blue: 0.53 } },
    },
    fields: 'title,index,tabColorStyle',
  },
});
requests.push({
  updateSheetProperties: {
    properties: {
      sheetId: idEnv,
      title: 'koreksi suhu ruang',
      tabColorStyle: { rgbColor: { red: 0.02, green: 0.62, blue: 0.78 } },
    },
    fields: 'title,tabColorStyle',
  },
});

return [{
  json: {
    spreadsheetId: plan.spreadsheetId,
    renameBody: { requests },
    syncBody: plan.syncBody,
  },
}];`,
    },
  },
  output: [{ spreadsheetId: 'test', renameBody: {}, syncBody: {} }],
});

const renameRefTabs = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Rename Reference Tabs',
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

const syncRefValuesLive = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Sync Live Master Reference Values',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Prepare Ref Rename Batch").first().json.spreadsheetId }}/values:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($("Prepare Ref Rename Batch").first().json.syncBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', totalUpdatedCells: 60 }],
});

const formatRefResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Ref Success',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const prep = $('Prepare Ref Rename Batch').first().json;
return [{
  json: {
    ok: true,
    action: 'create_reference',
    spreadsheetId: prep.spreadsheetId,
    createdTabs: ['STD Sertifikat 2023', 'STD Sertifikat 2025', 'koreksi suhu ruang'],
    message: 'Tab "STD Sertifikat 2023", "STD Sertifikat 2025", dan "koreksi suhu ruang" berhasil dibuat (format asli + nilai tersinkron live dari Master Reference Kalibrasi).',
  },
}];`,
    },
  },
  output: [{ ok: true, createdTabs: ['STD Sertifikat 2023', 'STD Sertifikat 2025', 'koreksi suhu ruang'] }],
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
    name: 'Compute Metrology & Formula Plan',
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
const findSheet = (name) => existingSheets.find((s) => String(s.title || '').trim().toLowerCase() === name.toLowerCase());

if (!findSheet('worksheet data')) {
  return [{ json: { canProceed: false, ok: false, code: 'NO_WORKSHEET', message: 'Tab "worksheet data" belum ditemukan. Jalankan Step 1 terlebih dahulu.' } }];
}
if (!findSheet('STD Sertifikat 2025') || !findSheet('STD Sertifikat 2023') || !findSheet('koreksi suhu ruang')) {
  return [{
    json: {
      canProceed: false,
      ok: false,
      code: 'NO_REFERENCE',
      message: 'Tab referensi ("STD Sertifikat 2023", "STD Sertifikat 2025", "koreksi suhu ruang") belum lengkap. Jalankan Step 2 terlebih dahulu agar seluruh rumus Google Sheets tersambung live.',
    },
  }];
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

const rowMap25_SM001 = { '10': 13, '20': 14, '*20': 15, '50': 16, '100': 17, '200': 18, '*200': 19, '500': 20 };
const rowMap23_SM001 = { '1': 13, '2': 14, '*2': 15, '5': 16, '10': 17, '20': 18, '*20': 19, '50': 20, '100': 21, '200': 22, '*200': 23, '500': 24 };
const rowMap25_SM002 = { '1000': 13, '2000': 14, '*2000': 15, '5000': 16 };
const rowMap23_SM002 = { '1000': 13, '2000': 14, '*2000': 15, '5000': 16 };

const buildPieceFormula = (parts, rowMap, colLetter, fallbackNum) => {
  if (!parts.length) return fallbackNum;
  const refs = [];
  for (const p of parts) {
    const r = rowMap[p];
    if (!r) return fallbackNum;
    refs.push(colLetter + r);
  }
  return '=' + refs.join('+');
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
  const map25 = standarNoInv === 'SM 002' ? rowMap25_SM002 : rowMap25_SM001;
  const map23 = standarNoInv === 'SM 002' ? rowMap23_SM002 : rowMap23_SM001;
  const korCol25 = standarNoInv === 'SM 002' ? 'AE' : 'L';
  const uCol25 = standarNoInv === 'SM 002' ? 'AM' : 'P';
  const uCol23 = standarNoInv === 'SM 002' ? 'AI' : 'P';

  return {
    parts,
    kombinasi_standar: parts.join(' ~ '),
    koreksi_standar_g: r8(koreksi),
    u_standar_2025_mg: r8(uLatest),
    u_standar_2023_mg: r8(uPrev),
    drift_mg: r8(Math.abs(uLatest - uPrev) / 2),
    formulaKoreksi25: buildPieceFormula(parts, map25, korCol25, r8(koreksi)),
    formulaU95_25: buildPieceFormula(parts, map25, uCol25, r8(uLatest)),
    formulaU95_23: buildPieceFormula(parts, map23, uCol23, r8(uPrev)),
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
const std25W = [];
const std25AF = [];
const std25AJ = [];
const std23Y = [];
const std23AH = [];

for (let i = 0; i < 10; i++) {
  const row = readStart + i;
  const wsRow = byRow[row];
  std25W.push(["='worksheet data'!B" + row]);
  std23Y.push(["='STD Sertifikat 2025'!W" + (27 + i)]);
  if (!wsRow || !hasVal(wsRow.col_2) || !hasVal(wsRow.col_18)) {
    std25AF.push(['']);
    std25AJ.push(['']);
    std23AH.push(['']);
    continue;
  }
  const nominalVal = num(wsRow.col_2);
  const nominalG = nominalVal * unitMultToG;
  const ref = lookupCombo(wsRow.col_9, nominalG);

  std25AF.push([ref.formulaKoreksi25]);
  std25AJ.push([ref.formulaU95_25]);
  std23AH.push([ref.formulaU95_23]);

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

const oldAnalisa = findSheet('ANALISA');
const oldCmc = findSheet('cmc');
const oldCmcSummary = findSheet('CMC Summary');
const oldHal1 = findSheet('Hal 1');
const oldHal2 = findSheet('Hal 2');
for (const existing of [oldAnalisa, oldCmc, oldCmcSummary, oldHal1, oldHal2]) {
  if (existing && !overwrite) {
    return [{
      json: {
        canProceed: false,
        ok: false,
        code: 'TAB_EXISTS',
        message: 'Tab "' + existing.title + '" sudah ada. Aktifkan opsi timpa untuk generate ulang.',
      },
    }];
  }
}

const stdFormulasBody = {
  valueInputOption: 'USER_ENTERED',
  data: [
    { range: "'STD Sertifikat 2025'!W27:W36", values: std25W },
    { range: "'STD Sertifikat 2025'!AF27:AF36", values: std25AF },
    { range: "'STD Sertifikat 2025'!AJ27:AJ36", values: std25AJ },
    { range: "'STD Sertifikat 2023'!Y23:Y32", values: std23Y },
    { range: "'STD Sertifikat 2023'!AH23:AH32", values: std23AH },
  ],
};

const postFormulaData = [
  { range: "'Hal 2'!W46", values: [['=ANALISA!X36']] },
];

const bRows = [40, 95, 150, 205, 260, 315, 370, 425, 480, 535];
for (let i = 0; i < bRows.length; i++) {
  postFormulaData.push({
    range: "'cmc'!B" + bRows[i],
    values: [["='STD Sertifikat 2025'!AJ" + (27 + i) + '*3*1000']],
  });
}

if (standarNoInv === 'SM 002') {
  postFormulaData.push({ range: "'Hal 1'!I15", values: [["='STD Sertifikat 2025'!AB3"]] });
  postFormulaData.push({ range: "'Hal 1'!I17", values: [["='STD Sertifikat 2025'!AB4"]] });
  postFormulaData.push({ range: "'Hal 1'!I19", values: [['=CONCATENATE(' + "'STD Sertifikat 2025'!AB5" + '," / ",' + "'STD Sertifikat 2025'!AB6)"]] });
} else if (standarNoInv === 'SM 004') {
  postFormulaData.push({ range: "'Hal 1'!I15", values: [["='STD Sertifikat 2025'!AX17"]] });
  postFormulaData.push({ range: "'Hal 1'!I17", values: [["='STD Sertifikat 2025'!AX18"]] });
  postFormulaData.push({ range: "'Hal 1'!I19", values: [['=CONCATENATE(' + "'STD Sertifikat 2025'!AX19" + '," / ",' + "'STD Sertifikat 2025'!AX20)"]] });
}

if (envLocation === 'ONSITE') {
  postFormulaData.push({ range: "'Hal 1'!J32", values: [["='koreksi suhu ruang'!D32"]] });
  postFormulaData.push({ range: "'Hal 1'!K32", values: [["='koreksi suhu ruang'!F38"]] });
  postFormulaData.push({ range: "'Hal 1'!Q32", values: [["='koreksi suhu ruang'!I32"]] });
  postFormulaData.push({ range: "'Hal 1'!R32", values: [["='koreksi suhu ruang'!F39"]] });
  postFormulaData.push({ range: "'cmc'!D23", values: [["='koreksi suhu ruang'!F51"]] });
  postFormulaData.push({ range: "'cmc'!D24", values: [["='koreksi suhu ruang'!C51"]] });
}

return [{
  json: {
    canProceed: true,
    spreadsheetId,
    envLocation,
    oldIds: {
      analisa: oldAnalisa ? oldAnalisa.sheetId : null,
      cmc: oldCmc ? oldCmc.sheetId : null,
      cmcSummary: oldCmcSummary ? oldCmcSummary.sheetId : null,
      hal1: oldHal1 ? oldHal1.sheetId : null,
      hal2: oldHal2 ? oldHal2.sheetId : null,
    },
    stdFormulasBody,
    postFormulasBody: {
      valueInputOption: 'USER_ENTERED',
      data: postFormulaData,
    },
    jobs: [job],
    repeatability,
    reading_errors: readingErrors,
    eccentricities: [eccentricity],
  },
}];`,
    },
  },
  output: [{ canProceed: true, spreadsheetId: 'test', stdFormulasBody: {}, postFormulasBody: {}, jobs: [], repeatability: [], reading_errors: [], eccentricities: [] }],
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

const writeStdFormulas = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Write Live STD Piece Formulas',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.spreadsheetId }}/values:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.stdFormulasBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', totalUpdatedCells: 50 }],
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
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Compute Metrology & Formula Plan").first().json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 201 }],
});

const renameAnalisaTab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Rename ANALISA Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Compute Metrology & Formula Plan").first().json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ requests: [...($("Compute Metrology & Formula Plan").first().json.oldIds.analisa !== null ? [{ deleteSheet: { sheetId: $("Compute Metrology & Formula Plan").first().json.oldIds.analisa } }] : []), { updateSheetProperties: { properties: { sheetId: $json.sheetId, title: "ANALISA", tabColorStyle: { rgbColor: { red: 0.96, green: 0.62, blue: 0.04 } } }, fields: "title,tabColorStyle" } }] }) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [] }],
});

const copyTemplateCmc = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy Template cmc',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://sheets.googleapis.com/v4/spreadsheets/17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s/sheets/1190319111:copyTo',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Compute Metrology & Formula Plan").first().json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 202 }],
});

const renameCmcTab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Rename cmc Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Compute Metrology & Formula Plan").first().json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ requests: [...($("Compute Metrology & Formula Plan").first().json.oldIds.cmc !== null ? [{ deleteSheet: { sheetId: $("Compute Metrology & Formula Plan").first().json.oldIds.cmc } }] : []), ...($("Compute Metrology & Formula Plan").first().json.oldIds.cmcSummary !== null ? [{ deleteSheet: { sheetId: $("Compute Metrology & Formula Plan").first().json.oldIds.cmcSummary } }] : []), { updateSheetProperties: { properties: { sheetId: $json.sheetId, title: "cmc", tabColorStyle: { rgbColor: { red: 0.49, green: 0.23, blue: 0.93 } } }, fields: "title,tabColorStyle" } }] }) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [] }],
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
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Compute Metrology & Formula Plan").first().json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 203 }],
});

const renameHal1Tab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Rename Hal 1 Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Compute Metrology & Formula Plan").first().json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ requests: [...($("Compute Metrology & Formula Plan").first().json.oldIds.hal1 !== null ? [{ deleteSheet: { sheetId: $("Compute Metrology & Formula Plan").first().json.oldIds.hal1 } }] : []), { updateSheetProperties: { properties: { sheetId: $json.sheetId, title: "Hal 1", tabColorStyle: { rgbColor: { red: 0.09, green: 0.64, blue: 0.29 } } }, fields: "title,tabColorStyle" } }] }) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [] }],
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
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Compute Metrology & Formula Plan").first().json.spreadsheetId }) }}'),
    },
  },
  output: [{ sheetId: 204 }],
});

const renameHal2Tab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Rename Hal 2 Tab',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Compute Metrology & Formula Plan").first().json.spreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ requests: [...($("Compute Metrology & Formula Plan").first().json.oldIds.hal2 !== null ? [{ deleteSheet: { sheetId: $("Compute Metrology & Formula Plan").first().json.oldIds.hal2 } }] : []), { updateSheetProperties: { properties: { sheetId: $json.sheetId, title: "Hal 2", tabColorStyle: { rgbColor: { red: 0.09, green: 0.64, blue: 0.29 } } }, fields: "title,tabColorStyle" } }] }) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', replies: [] }],
});

const applyPostFormulas = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Apply Live Formula Patches',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Compute Metrology & Formula Plan").first().json.spreadsheetId }}/values:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($("Compute Metrology & Formula Plan").first().json.postFormulasBody) }}'),
    },
  },
  output: [{ spreadsheetId: 'test', totalUpdatedCells: 15 }],
});

const emitDbPayload = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Emit Data Table Records',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const plan = $('Compute Metrology & Formula Plan').first().json;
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
      jsCode: `const plan = $('Compute Metrology & Formula Plan').first().json;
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
    createdTabs: ['ANALISA', 'cmc', 'Hal 1', 'Hal 2'],
    formulaMode: 'google_sheets_live_formulas',
    summary: {
      pointsComputed: plan.reading_errors.length,
      stdevMaxG: job.stdev_max_g,
      eccentricityMaxDiffG: job.eccentricity_max_diff_g,
      maxU95Mg: maxU95,
      limitOfPerformanceG: job.limit_of_performance_g,
      bookedToDataTables: true,
    },
    message: 'Tab ANALISA, cmc (format asli 10 blok), Hal 1, dan Hal 2 berhasil dibuat dengan 100% rumus live Google Sheets & dibukukan ke 4 n8n Data Tables.',
  },
}];`,
    },
  },
  output: [{ ok: true, createdTabs: ['ANALISA', 'cmc', 'Hal 1', 'Hal 2'] }],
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

export default workflow('kalibrasi-sheet-builder-api-v2', 'IK DAS MS01 — Sheet Builder API (Timbangan Digital)', {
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
  .to(buildRefSheetPlan)
  .to(
    ifRefReady
      .onTrue(
        copyStd2023
          .to(copyStd2025)
          .to(copyKoreksiRuang)
          .to(prepareRefRenameBatch)
          .to(renameRefTabs)
          .to(syncRefValuesLive)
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
        writeStdFormulas
          .to(copyTemplateAnalisa)
          .to(renameAnalisaTab)
          .to(copyTemplateCmc)
          .to(renameCmcTab)
          .to(copyTemplateHal1)
          .to(renameHal1Tab)
          .to(copyTemplateHal2)
          .to(renameHal2Tab)
          .to(applyPostFormulas)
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
    { description: 'Checks Service Account access, lists all 8 calibration tabs, and loads live Master Reference catalog' }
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
    'Route 3 - Step 2 Create Reference & Koreksi Ruang',
    [
      fetchTargetMetaRef,
      readMasterMassaRef,
      readMasterTitikRef,
      readMasterEnvRef,
      buildRefSheetPlan,
      ifRefReady,
      respondRefError,
      copyStd2023,
      copyStd2025,
      copyKoreksiRuang,
      prepareRefRenameBatch,
      renameRefTabs,
      syncRefValuesLive,
      formatRefResponse,
      respondRefSuccess,
    ],
    { description: 'Copies STD Sertifikat 2023, STD Sertifikat 2025, and koreksi suhu ruang synced live from Master Reference' }
  )
  .group(
    'Route 4 - Step 3 Generate Live Formula Cert & Bookkeep',
    [
      fetchTargetMetaGen,
      readTargetWsGen,
      readMasterMassaGen,
      readMasterTitikGen,
      readMasterEnvGen,
      computeMetrologyPlan,
      ifGenReady,
      respondGenError,
      writeStdFormulas,
      copyTemplateAnalisa,
      renameAnalisaTab,
      copyTemplateCmc,
      renameCmcTab,
      copyTemplateHal1,
      renameHal1Tab,
      copyTemplateHal2,
      renameHal2Tab,
      applyPostFormulas,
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
    { description: 'Wires live GSheet formulas in STD/ANALISA/cmc/Hal 1/Hal 2 in DAG order and upserts 4 Data Tables' }
  );
