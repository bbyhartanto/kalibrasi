import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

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

const ROOT_FOLDER_ID = '1eg0sQ88ZaPKejhIbJ6c-It8EjlASyzTm';
const MASTER_TEMPLATE_SHEET_ID = '1m1Qda7w6Oj7H9w6poQSnoLoOt3NPk69PJsMysDMFgck';
const MASTER_DATA_ORDER_GID = 626804793;

// ============================================================================
// ROUTE 1: POST /kalibrasi/drive/setup-master
// Ensures 00_MASTER_REFERENCE, moves & renames Copy of Monitoring Order ->
// Master_Template_Monitoring_Order, and clears input-only cells (preserves formulas)
// ============================================================================

const webhookSetupMaster = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Setup Master Template',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/drive/setup-master',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { sourceSheetId: MASTER_TEMPLATE_SHEET_ID, clearHistoricalData: true } }],
});

const findMasterRefFolder = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Find 00_MASTER_REFERENCE',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr(`https://www.googleapis.com/drive/v3/files?q={{ encodeURIComponent("name = '00_MASTER_REFERENCE' and '${ROOT_FOLDER_ID}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false") }}&fields=files(id,name,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { files: [] } }],
});

const checkMasterFolderStatus = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Check Master Folder Status',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const req = $('POST Setup Master Template').first().json?.body || {};
const sourceSheetId = String(req.sourceSheetId || '${MASTER_TEMPLATE_SHEET_ID}').trim();
const clearHistoricalData = req.clearHistoricalData !== false;
const existing = ($input.first().json?.body?.files || [])[0] || null;
return [{
  json: {
    rootFolderId: '${ROOT_FOLDER_ID}',
    sourceSheetId,
    clearHistoricalData,
    needCreateFolder: !existing,
    masterFolderId: existing?.id || null,
    masterFolderUrl: existing?.webViewLink || null,
    folderStatus: existing ? 'existing' : 'creating',
  },
}];
`,
    },
  },
  output: [{ needCreateFolder: true, masterFolderId: null, sourceSheetId: MASTER_TEMPLATE_SHEET_ID }],
});

const ifNeedMasterFolder = ifElse({
  version: 2.4,
  config: {
    name: 'Create 00_MASTER_REFERENCE?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'need-master-folder',
            leftValue: expr('{{ $json.needCreateFolder }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const createMasterFolder = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Create 00_MASTER_REFERENCE',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr(`{{ JSON.stringify({ name: "00_MASTER_REFERENCE", mimeType: "application/vnd.google-apps.folder", parents: ["${ROOT_FOLDER_ID}"] }) }}`),
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { id: 'master-folder-id' } }],
});

const resolveMasterFolder = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Resolve Master Folder Context',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const prev = $('Check Master Folder Status').first().json;
const inc = $input.first().json || {};
let masterFolderId = prev.masterFolderId;
let masterFolderUrl = prev.masterFolderUrl;
let folderStatus = prev.folderStatus;

if (prev.needCreateFolder) {
  if ((inc.statusCode || 200) >= 400 || !inc.body?.id) {
    throw new Error('Gagal membuat folder 00_MASTER_REFERENCE: ' + JSON.stringify(inc.body || inc));
  }
  masterFolderId = inc.body.id;
  masterFolderUrl = inc.body.webViewLink || ('https://drive.google.com/drive/folders/' + masterFolderId);
  folderStatus = 'created';
}

return [{ json: { ...prev, masterFolderId, masterFolderUrl, folderStatus } }];
`,
    },
  },
  output: [{ masterFolderId: 'master-folder-id', sourceSheetId: MASTER_TEMPLATE_SHEET_ID }],
});

const getSourceFileParents = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Get Source Sheet Parents',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files/{{ $json.sourceSheetId }}?fields=id,name,parents,webViewLink&supportsAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { id: MASTER_TEMPLATE_SHEET_ID, parents: [] } }],
});

const prepareMoveMaster = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare Move & Rename Master',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const ctx = $('Resolve Master Folder Context').first().json;
const fileRes = $input.first().json?.body || {};
const currentParents = fileRes.parents || [];
const alreadyInTarget = currentParents.includes(ctx.masterFolderId);
const removeParents = currentParents.filter((p) => p !== ctx.masterFolderId).join(',');

let qs = 'fields=id,name,parents,webViewLink&supportsAllDrives=true';
if (!alreadyInTarget) {
  qs += '&addParents=' + encodeURIComponent(ctx.masterFolderId);
}
if (removeParents) {
  qs += '&removeParents=' + encodeURIComponent(removeParents);
}

return [{
  json: {
    ...ctx,
    patchUrl: 'https://www.googleapis.com/drive/v3/files/' + ctx.sourceSheetId + '?' + qs,
    targetName: 'Master_Template_Monitoring_Order',
  },
}];
`,
    },
  },
  output: [{ patchUrl: '', targetName: 'Master_Template_Monitoring_Order' }],
});

const moveRenameMasterSheet = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Move & Rename Master Template',
    credentials: googleCred,
    parameters: {
      method: 'PATCH',
      url: expr('{{ $json.patchUrl }}'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ name: $json.targetName }) }}'),
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { id: MASTER_TEMPLATE_SHEET_ID, name: 'Master_Template_Monitoring_Order' } }],
});

const clearMasterInputCells = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Clear 2021 Input Cells (Keep Formulas)',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Resolve Master Folder Context").first().json.sourceSheetId }}/values:batchClear'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: JSON.stringify({
        ranges: [
          'DATA ORDER!M11:Q320',
          'DATA ORDER!T11:AD320',
          'DATA ORDER!AG11:AJ320',
          'DATA ORDER!AL11:AZ320',
          'DATA ORDER!BB11:BO320',
          'DATA ORDER!AK126',
        ],
      }),
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { clearedRanges: [] } }],
});

const updateMasterSubtitle = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Update Master Template Title Cell',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Resolve Master Folder Context").first().json.sourceSheetId }}/values:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: 'DATA ORDER!M5',
            majorDimension: 'ROWS',
            values: [['MASTER TEMPLATE MONITORING ORDER']],
          },
          {
            range: 'DATA ORDER!AK126',
            majorDimension: 'ROWS',
            values: [['=AI126-AJ126']],
          },
        ],
      }),
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: {} }],
});

const formatSetupMasterResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Setup Master Response',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const ctx = $('Resolve Master Folder Context').first().json;
const moved = $('Move & Rename Master Template').first().json || {};
const cleared = $('Clear 2021 Input Cells (Keep Formulas)').first().json || {};
const subtitle = $input.first().json || {};

return [{
  json: {
    ok: (moved.statusCode || 200) < 400 && (cleared.statusCode || 200) < 400,
    masterFolder: {
      id: ctx.masterFolderId,
      name: '00_MASTER_REFERENCE',
      url: ctx.masterFolderUrl,
      status: ctx.folderStatus,
    },
    masterTemplate: {
      id: ctx.sourceSheetId,
      name: moved.body?.name || 'Master_Template_Monitoring_Order',
      url: moved.body?.webViewLink || ('https://docs.google.com/spreadsheets/d/' + ctx.sourceSheetId + '/edit'),
      dataOrderSheetId: ${MASTER_DATA_ORDER_GID},
      clearedRanges: cleared.body?.clearedRanges || [],
      preservedFormulaCols: ['E', 'G', 'J', 'R', 'S', 'AE', 'AF', 'AI', 'AJ', 'AK', 'BA'],
      subtitleUpdated: (subtitle.statusCode || 200) < 400,
    },
    errors: [moved, cleared, subtitle]
      .filter((r) => (r.statusCode || 200) >= 400)
      .map((r) => ({ statusCode: r.statusCode, message: r.body?.error?.message || r.body })),
  },
}];
`,
    },
  },
  output: [{ ok: true }],
});

const respondSetupMaster = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Setup Master JSON',
    parameters: {
      respondWith: 'json',
      responseBody: expr('{{ JSON.stringify($json) }}'),
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: true }],
});

// ============================================================================
// ROUTE 2: POST /kalibrasi/drive/populate-monitoring
// Copies clean DATA ORDER tab from Master_Template_Monitoring_Order into any
// target Google Sheet (e.g. a blank Sheet created by user in 2026/01_January),
// renames it to DATA ORDER, deletes default Sheet1, sets Month/Year title,
// and renames/moves file to Monitoring_Order_YYYY_MM! (Zero Service Account quota!)
// ============================================================================

const webhookPopulateMon = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Populate Monitoring Sheet',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/drive/populate-monitoring',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { targetSpreadsheetId: '', year: 2026, month: 1, monthFolderId: '1A5HYVOn_fxpWDYThGO5X3Xllf_Bf5Tml' } }],
});

const parsePopulateReq = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Populate Request',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const raw = $input.first().json || {};
const body = raw.body && typeof raw.body === 'object' ? raw.body : raw;
const year = Number(body.year ?? 2026);
const month = Number(body.month ?? 1);
const mm = String(month).padStart(2, '0');
const monthNamesId = [
  'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
  'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER',
];
const targetSpreadsheetId = String(body.targetSpreadsheetId || '').trim();
const monthFolderId = String(body.monthFolderId || '1A5HYVOn_fxpWDYThGO5X3Xllf_Bf5Tml').trim();
const targetFileName = String(body.targetFileName || ('Monitoring_Order_' + year + '_' + mm)).trim();
const titleBanner = 'TAHUN ' + year + ' — ' + (monthNamesId[month - 1] || mm);

if (!targetSpreadsheetId) {
  throw new Error('Parameter targetSpreadsheetId wajib diisi (ID Google Sheet kosong tujuan).');
}

return [{
  json: {
    year,
    month,
    mm,
    targetSpreadsheetId,
    monthFolderId,
    targetFileName,
    titleBanner,
    masterSheetId: '${MASTER_TEMPLATE_SHEET_ID}',
    masterDataOrderGid: ${MASTER_DATA_ORDER_GID},
  },
}];
`,
    },
  },
  output: [{ targetSpreadsheetId: 'target-id', targetFileName: 'Monitoring_Order_2026_01', titleBanner: 'TAHUN 2026 — JANUARI' }],
});

const inspectTargetBeforePop = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Inspect Target Sheet (Populate)',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.targetSpreadsheetId }}?fields=properties.title,sheets.properties(sheetId,title)'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { sheets: [] } }],
});

const copyDataOrderTab = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Copy DATA ORDER Tab from Master',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr(`https://sheets.googleapis.com/v4/spreadsheets/${MASTER_TEMPLATE_SHEET_ID}/sheets/${MASTER_DATA_ORDER_GID}:copyTo`),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ destinationSpreadsheetId: $("Parse Populate Request").first().json.targetSpreadsheetId }) }}'),
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { sheetId: 12345, title: 'Copy of DATA ORDER' } }],
});

const buildFinalizeBatch = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Finalize Sheet Batch',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const req = $('Parse Populate Request').first().json;
const meta = $('Inspect Target Sheet (Populate)').first().json?.body || {};
const copied = $input.first().json || {};

if ((copied.statusCode || 200) >= 400 || copied.body?.sheetId === undefined) {
  throw new Error('Gagal menyalin tab DATA ORDER dari Master Template: ' + JSON.stringify(copied.body || copied));
}

const newSheetId = copied.body.sheetId;
const existingSheets = (meta.sheets || []).map((s) => s.properties || {});
const requests = [];

// Delete any old DATA ORDER or default Sheet1 so the newly copied tab becomes clean DATA ORDER
for (const s of existingSheets) {
  const t = String(s.title || '').trim();
  if (t === 'DATA ORDER' || t === 'Sheet1' || t === 'Lembar1') {
    requests.push({ deleteSheet: { sheetId: s.sheetId } });
  }
}

requests.push({
  updateSheetProperties: {
    properties: { sheetId: newSheetId, title: 'DATA ORDER', index: 0 },
    fields: 'title,index',
  },
});

return [{
  json: {
    ...req,
    newSheetId,
    batchBody: { requests },
  },
}];
`,
    },
  },
  output: [{ targetSpreadsheetId: 'target-id', newSheetId: 12345, batchBody: { requests: [] } }],
});

const applyFinalizeBatch = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Rename Tab to DATA ORDER',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.targetSpreadsheetId }}:batchUpdate'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.batchBody) }}'),
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: {} }],
});

const writeMonthTitleBanner = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Write Month Title Banner (M5)',
    credentials: googleCred,
    parameters: {
      method: 'PUT',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $("Parse Populate Request").first().json.targetSpreadsheetId }}/values/DATA%20ORDER!M5?valueInputOption=USER_ENTERED'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ range: "DATA ORDER!M5", majorDimension: "ROWS", values: [[$("Parse Populate Request").first().json.titleBanner]] }) }}'),
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: {} }],
});

const renameTargetFile = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Rename Target Monthly File',
    credentials: googleCred,
    parameters: {
      method: 'PATCH',
      url: expr(`https://www.googleapis.com/drive/v3/files/{{ $("Parse Populate Request").first().json.targetSpreadsheetId }}?fields=id,name,parents,webViewLink&supportsAllDrives=true&addParents={{ encodeURIComponent($("Parse Populate Request").first().json.monthFolderId) }}&removeParents=${ROOT_FOLDER_ID}`),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ name: $("Parse Populate Request").first().json.targetFileName }) }}'),
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { id: 'target-id', name: 'Monitoring_Order_2026_01' } }],
});

const formatPopulateResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Populate Response',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const req = $('Parse Populate Request').first().json;
const fin = $('Build Finalize Sheet Batch').first().json;
const renamed = $input.first().json || {};

return [{
  json: {
    ok: true,
    spreadsheetId: req.targetSpreadsheetId,
    name: renamed.body?.name || req.targetFileName,
    sheetName: 'DATA ORDER',
    sheetId: fin.newSheetId,
    titleBanner: req.titleBanner,
    url: 'https://docs.google.com/spreadsheets/d/' + req.targetSpreadsheetId + '/edit#gid=' + fin.newSheetId,
  },
}];
`,
    },
  },
  output: [{ ok: true }],
});

const respondPopulate = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Populate JSON',
    parameters: {
      respondWith: 'json',
      responseBody: expr('{{ JSON.stringify($json) }}'),
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: true }],
});

// ============================================================================
// ROUTE 3: GET /kalibrasi/drive/list?folderId=...
// Lists files and subfolders inside any Drive folder ID
// ============================================================================

const webhookListFolder = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'GET List Drive Folder',
    parameters: {
      httpMethod: 'GET',
      path: 'kalibrasi/drive/list',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ query: { folderId: '1A5HYVOn_fxpWDYThGO5X3Xllf_Bf5Tml' } }],
});

const fetchFolderChildren = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Drive Folder Children',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr(`https://www.googleapis.com/drive/v3/files?q={{ encodeURIComponent("'" + ($json.query?.folderId || "1A5HYVOn_fxpWDYThGO5X3Xllf_Bf5Tml") + "' in parents and trashed = false") }}&pageSize=100&fields=files(id,name,mimeType,modifiedTime,webViewLink)&orderBy=modifiedTime%20desc&supportsAllDrives=true&includeItemsFromAllDrives=true`),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: { response: { response: { fullResponse: true, neverError: true } } },
    },
  },
  output: [{ statusCode: 200, body: { files: [] } }],
});

const respondFolderList = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Folder List JSON',
    parameters: {
      respondWith: 'json',
      responseBody: expr('{{ JSON.stringify($json.body ?? $json) }}'),
      options: {
        responseCode: 200,
        responseHeaders: {
          entries: [{ name: 'Access-Control-Allow-Origin', value: '*' }],
        },
      },
    },
  },
  output: [{ files: [] }],
});

export default workflow('kalibrasi-monitoring-template-manager', 'Kalibrasi Monitoring Template Manager', {
  settings: {
    timezone: 'Asia/Jakarta',
    executionOrder: 'v1',
  },
})
  .add(webhookSetupMaster)
  .to(findMasterRefFolder)
  .to(checkMasterFolderStatus)
  .to(
    ifNeedMasterFolder
      .onTrue(createMasterFolder.to(resolveMasterFolder))
      .onFalse(resolveMasterFolder)
  )
  .add(resolveMasterFolder)
  .to(getSourceFileParents)
  .to(prepareMoveMaster)
  .to(moveRenameMasterSheet)
  .to(clearMasterInputCells)
  .to(updateMasterSubtitle)
  .to(formatSetupMasterResponse)
  .to(respondSetupMaster)
  .add(webhookPopulateMon)
  .to(parsePopulateReq)
  .to(inspectTargetBeforePop)
  .to(copyDataOrderTab)
  .to(buildFinalizeBatch)
  .to(applyFinalizeBatch)
  .to(writeMonthTitleBanner)
  .to(renameTargetFile)
  .to(formatPopulateResponse)
  .to(respondPopulate)
  .add(webhookListFolder)
  .to(fetchFolderChildren)
  .to(respondFolderList)
  .group(
    'Route 1 - Setup Master Template in 00_MASTER_REFERENCE',
    [findMasterRefFolder, checkMasterFolderStatus, ifNeedMasterFolder, createMasterFolder, resolveMasterFolder, getSourceFileParents, prepareMoveMaster, moveRenameMasterSheet, clearMasterInputCells, updateMasterSubtitle, formatSetupMasterResponse, respondSetupMaster],
    { description: 'Creates 00_MASTER_REFERENCE, moves & renames template, and clears 2021 inputs while preserving all formulas' }
  )
  .group(
    'Route 2 - Populate Monthly Monitoring Sheet via copyTo',
    [parsePopulateReq, inspectTargetBeforePop, copyDataOrderTab, buildFinalizeBatch, applyFinalizeBatch, writeMonthTitleBanner, renameTargetFile, formatPopulateResponse, respondPopulate],
    { description: 'Copies clean DATA ORDER tab from Master_Template_Monitoring_Order into any monthly target sheet and moves it into monthFolderId' }
  )
  .group(
    'Route 3 - List Drive Folder Children',
    [fetchFolderChildren, respondFolderList],
    { description: 'Lists files and subfolders inside any Drive folder ID (defaults to 2026/01_January)' }
  );
