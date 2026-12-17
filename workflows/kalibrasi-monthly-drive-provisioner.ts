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

const DEFAULT_ROOT_FOLDER_ID = '1eg0sQ88ZaPKejhIbJ6c-It8EjlASyzTm';

const webhookProvisionMonth = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Provision Month',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/drive/provision-month',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { year: 2026, month: 1, rootFolderId: DEFAULT_ROOT_FOLDER_ID, createMonitoringSheet: true } }],
});

const parseRequest = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Provision Request',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const raw = $input.first().json || {};
const body = raw.body && typeof raw.body === 'object' ? raw.body : raw;
const query = raw.query && typeof raw.query === 'object' ? raw.query : {};

const now = new Date();
const year = Number(body.year ?? query.year ?? now.getFullYear());
const month = Number(body.month ?? query.month ?? (now.getMonth() + 1));
const rootFolderId = String(body.rootFolderId ?? query.rootFolderId ?? '${DEFAULT_ROOT_FOLDER_ID}').trim();
const createMonitoringSheet = body.createMonitoringSheet !== false && String(query.createMonitoringSheet || 'true') !== 'false';

const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

if (!Number.isInteger(year) || year < 2020 || year > 2050 || !Number.isInteger(month) || month < 1 || month > 12) {
  throw new Error('Parameter year (2020-2050) atau month (1-12) tidak valid.');
}

const mm = String(month).padStart(2, '0');
const yearFolderName = String(year);
const monthFolderName = mm + '_' + monthNames[month - 1];
const monitoringSheetName = 'Monitoring_Order_' + year + '_' + mm;

const monthSubfolders = [
  '00_PO_Masuk',
  '01_Job_Order',
  '02_Invoice',
  '03_Kwitansi',
  '04_Faktur_Pajak',
  '05_Tanda_Terima_&_Kartu_Alat',
  '06_Sertifikat_Final',
  '07_Worksheet',
];

const worksheetScopes = [
  { code: 'DM', folder: '01_Dimensi', label: 'Dimensi' },
  { code: 'GY', folder: '02_Gaya', label: 'Gaya' },
  { code: 'KL', folder: '03_Kelistrikan', label: 'Kelistrikan' },
  { code: 'MS', folder: '04_Massa', label: 'Massa' },
  { code: 'SH', folder: '05_Suhu', label: 'Suhu' },
  { code: 'PR', folder: '06_Tekanan', label: 'Tekanan' },
  { code: 'VL', folder: '07_Volumetrik', label: 'Volumetrik' },
  { code: 'WF', folder: '08_Waktu_Frekuensi', label: 'Waktu & Frekuensi' },
];

return [{
  json: {
    year,
    month,
    mm,
    yearMonth: year + '-' + mm,
    rootFolderId,
    yearFolderName,
    monthFolderName,
    monitoringSheetName,
    createMonitoringSheet,
    monthSubfolders,
    worksheetScopes,
    yearQuery: "name = '" + yearFolderName + "' and '" + rootFolderId + "' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
  },
}];
`,
    },
  },
  output: [{ year: 2026, month: 1, yearFolderName: '2026', monthFolderName: '01_January', yearQuery: '' }],
});

const findYearFolder = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Find Year Folder',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files?q={{ encodeURIComponent($json.yearQuery) }}&fields=files(id,name,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { files: [] } }],
});

const checkYearExists = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Check Year Folder Status',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const req = $('Parse Provision Request').first().json;
const res = $input.first().json || {};
const files = res.body?.files || [];
const existing = files[0] || null;
return [{
  json: {
    ...req,
    needCreateYear: !existing,
    yearFolderId: existing?.id || null,
    yearFolderUrl: existing?.webViewLink || null,
    yearStatus: existing ? 'existing' : 'creating',
  },
}];
`,
    },
  },
  output: [{ needCreateYear: true, yearFolderId: null }],
});

const ifNeedYear = ifElse({
  version: 2.4,
  config: {
    name: 'Create Year Folder?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'need-year',
            leftValue: expr('{{ $json.needCreateYear }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const createYearFolder = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Create Year Folder',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ name: $json.yearFolderName, mimeType: "application/vnd.google-apps.folder", parents: [$json.rootFolderId] }) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { id: 'year-id', name: '2026' } }],
});

const resolveYearAndQueryMonth = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Resolve Year & Build Month Query',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const req = $('Parse Provision Request').first().json;
const prev = $('Check Year Folder Status').first().json;
const incoming = $input.first().json || {};

let yearFolderId = prev.yearFolderId;
let yearFolderUrl = prev.yearFolderUrl;
let yearStatus = prev.yearStatus;

if (prev.needCreateYear) {
  if ((incoming.statusCode || 200) >= 400 || !incoming.body?.id) {
    throw new Error('Gagal membuat folder tahun ' + req.yearFolderName + ': ' + JSON.stringify(incoming.body || incoming));
  }
  yearFolderId = incoming.body.id;
  yearFolderUrl = incoming.body.webViewLink || ('https://drive.google.com/drive/folders/' + yearFolderId);
  yearStatus = 'created';
}

return [{
  json: {
    ...req,
    yearFolderId,
    yearFolderUrl,
    yearStatus,
    monthQuery: "name = '" + req.monthFolderName + "' and '" + yearFolderId + "' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
  },
}];
`,
    },
  },
  output: [{ yearFolderId: 'year-id', monthQuery: '' }],
});

const findMonthFolder = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Find Month Folder',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files?q={{ encodeURIComponent($json.monthQuery) }}&fields=files(id,name,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { files: [] } }],
});

const checkMonthExists = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Check Month Folder Status',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const yr = $('Resolve Year & Build Month Query').first().json;
const res = $input.first().json || {};
const files = res.body?.files || [];
const existing = files[0] || null;
return [{
  json: {
    ...yr,
    needCreateMonth: !existing,
    monthFolderId: existing?.id || null,
    monthFolderUrl: existing?.webViewLink || null,
    monthStatus: existing ? 'existing' : 'creating',
  },
}];
`,
    },
  },
  output: [{ needCreateMonth: true, monthFolderId: null }],
});

const ifNeedMonth = ifElse({
  version: 2.4,
  config: {
    name: 'Create Month Folder?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'need-month',
            leftValue: expr('{{ $json.needCreateMonth }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const createMonthFolder = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Create Month Folder',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ name: $json.monthFolderName, mimeType: "application/vnd.google-apps.folder", parents: [$json.yearFolderId] }) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { id: 'month-id', name: '01_January' } }],
});

const resolveMonthCtx = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Resolve Month Context',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const prev = $('Check Month Folder Status').first().json;
const incoming = $input.first().json || {};

let monthFolderId = prev.monthFolderId;
let monthFolderUrl = prev.monthFolderUrl;
let monthStatus = prev.monthStatus;

if (prev.needCreateMonth) {
  if ((incoming.statusCode || 200) >= 400 || !incoming.body?.id) {
    throw new Error('Gagal membuat folder bulan ' + prev.monthFolderName + ': ' + JSON.stringify(incoming.body || incoming));
  }
  monthFolderId = incoming.body.id;
  monthFolderUrl = incoming.body.webViewLink || ('https://drive.google.com/drive/folders/' + monthFolderId);
  monthStatus = 'created';
}

return [{
  json: {
    ...prev,
    monthFolderId,
    monthFolderUrl,
    monthStatus,
    childrenQuery: "'" + monthFolderId + "' in parents and trashed = false",
  },
}];
`,
    },
  },
  output: [{ monthFolderId: 'month-id', childrenQuery: '' }],
});

const listMonthChildrenBefore = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'List Existing Month Children',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files?q={{ encodeURIComponent($json.childrenQuery) }}&pageSize=100&fields=files(id,name,mimeType,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { files: [] } }],
});

const planMissingMonthChildren = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Plan Missing Month Items',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const ctx = $('Resolve Month Context').first().json;
const existingFiles = $input.first().json?.body?.files || [];
const existingNames = new Set(existingFiles.map((f) => String(f.name || '').trim()));

const missing = [];
for (const folderName of ctx.monthSubfolders) {
  if (!existingNames.has(folderName)) {
    missing.push({
      needCreate: true,
      kind: 'folder',
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parentId: ctx.monthFolderId,
    });
  }
}

if (ctx.createMonitoringSheet && !existingNames.has(ctx.monitoringSheetName)) {
  missing.push({
    needCreate: true,
    kind: 'sheet',
    name: ctx.monitoringSheetName,
    mimeType: 'application/vnd.google-apps.spreadsheet',
    parentId: ctx.monthFolderId,
  });
}

if (missing.length === 0) {
  return [{ json: { needCreate: false } }];
}

return missing.map((item) => ({ json: item }));
`,
    },
  },
  output: [{ needCreate: true, name: '00_PO_Masuk', mimeType: 'application/vnd.google-apps.folder', parentId: 'month-id' }],
});

const ifNeedMonthChildren = ifElse({
  version: 2.4,
  config: {
    name: 'Create Month Items?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'need-month-children',
            leftValue: expr('{{ $json.needCreate }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const createMonthChild = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Create Missing Month Item',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink&supportsAllDrives=true',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ name: $json.name, mimeType: $json.mimeType, parents: [$json.parentId] }) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { id: 'child-id', name: '00_PO_Masuk' } }],
});

const listMonthChildrenAfter = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'List Month Children (Authoritative)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files?q={{ encodeURIComponent($("Resolve Month Context").first().json.childrenQuery) }}&pageSize=100&fields=files(id,name,mimeType,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { files: [] } }],
});

const resolveWorksheetCtx = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Resolve 07_Worksheet Context',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const ctx = $('Resolve Month Context').first().json;
const beforeFiles = $('List Existing Month Children').first().json?.body?.files || [];
const beforeNames = new Set(beforeFiles.map((f) => String(f.name || '').trim()));
const afterFiles = $input.first().json?.body?.files || [];

const wsFolder = afterFiles.find((f) => f.name === '07_Worksheet' && f.mimeType === 'application/vnd.google-apps.folder');
if (!wsFolder) {
  throw new Error('Folder 07_Worksheet tidak ditemukan setelah provisioning.');
}

const monitoringFile = afterFiles.find((f) => f.name === ctx.monitoringSheetName && f.mimeType === 'application/vnd.google-apps.spreadsheet') || null;
const sheetCreatedNow = Boolean(monitoringFile && !beforeNames.has(ctx.monitoringSheetName));

let creationErrors = [];
try {
  const createdOutputs = $('Create Missing Month Item').all();
  for (const it of createdOutputs) {
    if ((it.json?.statusCode || 200) >= 400) {
      creationErrors.push({
        statusCode: it.json.statusCode,
        error: it.json.body?.error?.message || JSON.stringify(it.json.body),
      });
    }
  }
} catch {}

return [{
  json: {
    ...ctx,
    worksheetFolderId: wsFolder.id,
    worksheetFolderUrl: wsFolder.webViewLink || ('https://drive.google.com/drive/folders/' + wsFolder.id),
    monitoringSheetId: monitoringFile?.id || null,
    monitoringSheetUrl: monitoringFile?.webViewLink || (monitoringFile?.id ? ('https://docs.google.com/spreadsheets/d/' + monitoringFile.id + '/edit') : null),
    sheetCreatedNow,
    monthChildrenAfter: afterFiles,
    monthChildrenBeforeNames: [...beforeNames],
    creationErrors,
    scopesQuery: "'" + wsFolder.id + "' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
  },
}];
`,
    },
  },
  output: [{ worksheetFolderId: 'ws-id', scopesQuery: '' }],
});

const listScopesBefore = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'List Existing Scope Folders',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files?q={{ encodeURIComponent($json.scopesQuery) }}&pageSize=100&fields=files(id,name,mimeType,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { files: [] } }],
});

const planMissingScopes = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Plan Missing Worksheet Scopes',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const wsCtx = $('Resolve 07_Worksheet Context').first().json;
const existingFiles = $input.first().json?.body?.files || [];
const existingNames = new Set(existingFiles.map((f) => String(f.name || '').trim()));

const missing = [];
for (const sc of wsCtx.worksheetScopes) {
  if (!existingNames.has(sc.folder)) {
    missing.push({
      needCreate: true,
      name: sc.folder,
      code: sc.code,
      parentId: wsCtx.worksheetFolderId,
    });
  }
}

if (missing.length === 0) {
  return [{ json: { needCreate: false } }];
}
return missing.map((item) => ({ json: item }));
`,
    },
  },
  output: [{ needCreate: true, name: '01_Dimensi', parentId: 'ws-id' }],
});

const ifNeedScopes = ifElse({
  version: 2.4,
  config: {
    name: 'Create Scope Folders?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'need-scopes',
            leftValue: expr('{{ $json.needCreate }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const createScopeFolder = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Create Missing Scope Folder',
    credentials: googleCred,
    parameters: {
      method: 'POST',
      url: 'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink&supportsAllDrives=true',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ name: $json.name, mimeType: "application/vnd.google-apps.folder", parents: [$json.parentId] }) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { id: 'scope-id', name: '01_Dimensi' } }],
});

const listScopesAfter = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'List Scope Folders (Authoritative)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files?q={{ encodeURIComponent($("Resolve 07_Worksheet Context").first().json.scopesQuery) }}&pageSize=100&fields=files(id,name,mimeType,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
  },
  output: [{ statusCode: 200, body: { files: [] } }],
});

const formatProvisionResponse = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Monthly Drive Registry',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const wsCtx = $('Resolve 07_Worksheet Context').first().json;
const scopesBeforeFiles = $('List Existing Scope Folders').first().json?.body?.files || [];
const scopesBeforeNames = new Set(scopesBeforeFiles.map((f) => String(f.name || '').trim()));
const scopesAfterFiles = $input.first().json?.body?.files || [];

const beforeMonthNames = new Set(wsCtx.monthChildrenBeforeNames || []);
const subfoldersMap = {};
for (const fname of wsCtx.monthSubfolders) {
  const f = (wsCtx.monthChildrenAfter || []).find((x) => x.name === fname);
  if (f) {
    subfoldersMap[fname] = {
      id: f.id,
      url: f.webViewLink || ('https://drive.google.com/drive/folders/' + f.id),
      status: beforeMonthNames.has(fname) ? 'existing' : 'created',
    };
  }
}

const worksheetScopesMap = {};
for (const sc of wsCtx.worksheetScopes) {
  const f = scopesAfterFiles.find((x) => x.name === sc.folder);
  if (f) {
    worksheetScopesMap[sc.code] = {
      code: sc.code,
      label: sc.label,
      folderName: sc.folder,
      id: f.id,
      url: f.webViewLink || ('https://drive.google.com/drive/folders/' + f.id),
      status: scopesBeforeNames.has(sc.folder) ? 'existing' : 'created',
    };
  }
}

const createdCount =
  (wsCtx.yearStatus === 'created' ? 1 : 0) +
  (wsCtx.monthStatus === 'created' ? 1 : 0) +
  Object.values(subfoldersMap).filter((x) => x.status === 'created').length +
  Object.values(worksheetScopesMap).filter((x) => x.status === 'created').length +
  (wsCtx.sheetCreatedNow ? 1 : 0);

const existingCount =
  (wsCtx.yearStatus === 'existing' ? 1 : 0) +
  (wsCtx.monthStatus === 'existing' ? 1 : 0) +
  Object.values(subfoldersMap).filter((x) => x.status === 'existing').length +
  Object.values(worksheetScopesMap).filter((x) => x.status === 'existing').length +
  (wsCtx.monitoringSheetId && !wsCtx.sheetCreatedNow ? 1 : 0);

return [{
  json: {
    ok: true,
    provisionedAt: new Date().toISOString(),
    summary: {
      yearMonth: wsCtx.yearMonth,
      createdCount,
      existingCount,
      warnings: wsCtx.creationErrors || [],
    },
    registryRecord: {
      year: wsCtx.year,
      month: wsCtx.month,
      year_month: wsCtx.yearMonth,
      root_folder_id: wsCtx.rootFolderId,
      year_folder_id: wsCtx.yearFolderId,
      year_folder_url: wsCtx.yearFolderUrl,
      year_status: wsCtx.yearStatus,
      month_folder_name: wsCtx.monthFolderName,
      month_folder_id: wsCtx.monthFolderId,
      month_folder_url: wsCtx.monthFolderUrl,
      month_status: wsCtx.monthStatus,
      monitoring_sheet_name: wsCtx.monitoringSheetName,
      monitoring_sheet_id: wsCtx.monitoringSheetId,
      monitoring_sheet_url: wsCtx.monitoringSheetUrl,
      monitoring_sheet_status: wsCtx.monitoringSheetId ? (wsCtx.sheetCreatedNow ? 'created' : 'existing') : 'not_created',
      subfolders: subfoldersMap,
      worksheet_scopes: worksheetScopesMap,
    },
  },
}];
`,
    },
  },
  output: [{ ok: true, summary: {}, registryRecord: {} }],
});

const respondProvision = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Provision JSON',
    parameters: {
      respondWith: 'json',
      responseBody: expr('{{ JSON.stringify($json) }}'),
      options: {
        responseCode: 200,
        responseHeaders: corsHeaders,
      },
    },
  },
  output: [{ ok: true }],
});

export default workflow('kalibrasi-monthly-drive-provisioner', 'Kalibrasi Monthly Drive Provisioner', {
  settings: {
    timezone: 'Asia/Jakarta',
    executionOrder: 'v1',
  },
})
  .add(webhookProvisionMonth)
  .to(parseRequest)
  .to(findYearFolder)
  .to(checkYearExists)
  .to(
    ifNeedYear
      .onTrue(createYearFolder.to(resolveYearAndQueryMonth))
      .onFalse(resolveYearAndQueryMonth)
  )
  .add(resolveYearAndQueryMonth)
  .to(findMonthFolder)
  .to(checkMonthExists)
  .to(
    ifNeedMonth
      .onTrue(createMonthFolder.to(resolveMonthCtx))
      .onFalse(resolveMonthCtx)
  )
  .add(resolveMonthCtx)
  .to(listMonthChildrenBefore)
  .to(planMissingMonthChildren)
  .to(
    ifNeedMonthChildren
      .onTrue(createMonthChild.to(listMonthChildrenAfter))
      .onFalse(listMonthChildrenAfter)
  )
  .add(listMonthChildrenAfter)
  .to(resolveWorksheetCtx)
  .to(listScopesBefore)
  .to(planMissingScopes)
  .to(
    ifNeedScopes
      .onTrue(createScopeFolder.to(listScopesAfter))
      .onFalse(listScopesAfter)
  )
  .add(listScopesAfter)
  .to(formatProvisionResponse)
  .to(respondProvision)
  .group(
    'Stage 1 - Ensure Year & Month Folders',
    [parseRequest, findYearFolder, checkYearExists, ifNeedYear, createYearFolder, resolveYearAndQueryMonth, findMonthFolder, checkMonthExists, ifNeedMonth, createMonthFolder, resolveMonthCtx],
    { description: 'Idempotently finds or creates YYYY and MM_Month folders inside root KALIBRASI Drive folder' }
  )
  .group(
    'Stage 2 - Ensure 8 Month Subfolders & Monitoring Sheet',
    [listMonthChildrenBefore, planMissingMonthChildren, ifNeedMonthChildren, createMonthChild, listMonthChildrenAfter, resolveWorksheetCtx],
    { description: 'Creates missing PDF archive subfolders, 07_Worksheet, and monthly Monitoring_Order_YYYY_MM sheet' }
  )
  .group(
    'Stage 3 - Ensure 8 DAS Worksheet Scopes & Output Registry',
    [listScopesBefore, planMissingScopes, ifNeedScopes, createScopeFolder, listScopesAfter, formatProvisionResponse, respondProvision],
    { description: 'Creates missing calibration scope folders under 07_Worksheet and returns Supabase-ready monthly_drive_registry JSON' }
  );
