import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

const SUPABASE_URL = 'https://dxbgvrvwjdrrhqmjwqqk.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_oVc9PIPFo70SMFTehqAHvQ_DdDMKx6B';

const googleCred = {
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
    { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
  ],
};

// Trigger 1: On-demand webhook POST /webhook/kalibrasi/reconcile/run
const webhookReconcile = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Run Monthly Reconciler',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/reconcile/run',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { force: false, yearMonth: '', includeHistorical: false } }],
});

// Trigger 2: Scheduled smart check every 5 minutes (Drive modifiedTime check only)
const scheduleReconcile = trigger({
  type: 'n8n-nodes-base.scheduleTrigger',
  version: 1.2,
  config: {
    name: 'Schedule Every 5 Minutes',
    parameters: {
      rule: {
        interval: [{ field: 'minutes', minutesInterval: 5 }],
      },
    },
  },
  output: [{ timestamp: '2026-12-17T12:00:00.000Z' }],
});

const parseOptions = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Reconcile Options',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const raw = $input.first().json || {};
const isWebhook = Boolean(raw.headers || raw.body !== undefined || raw.query !== undefined);
const body = raw.body && typeof raw.body === 'object' ? raw.body : {};
const query = raw.query && typeof raw.query === 'object' ? raw.query : {};

const yearMonth = String(body.yearMonth ?? query.yearMonth ?? '').trim();
const force = Boolean(
  body.force === true ||
  String(body.force || query.force || '').toLowerCase() === 'true'
);
const includeHistorical = Boolean(
  yearMonth !== '' ||
  body.includeHistorical === true ||
  String(body.includeHistorical || query.includeHistorical || '').toLowerCase() === 'true'
);

return [{
  json: {
    triggeredBy: isWebhook ? 'webhook' : 'schedule',
    startedAt: new Date().toISOString(),
    yearMonth,
    force,
    includeHistorical,
  },
}];
`,
    },
  },
  output: [{ triggeredBy: 'webhook', yearMonth: '', force: false, includeHistorical: false }],
});

const fetchRegistry = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Active Monthly Registry',
    credentials: supabaseSyncCred,
    parameters: {
      method: 'POST',
      url: `${SUPABASE_URL}/rest/v1/rpc/rpc_list_active_registries`,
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
      jsonBody: '{}',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 200, body: [] }],
});

const expandTargets = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Expand Target Monthly Sheets',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const opts = $('Parse Reconcile Options').first().json;
const res = $input.first().json || {};

if ((res.statusCode || 200) >= 400) {
  throw new Error('Gagal membaca monthly_drive_registry dari Supabase: ' + JSON.stringify(res.body || res));
}

const rows = Array.isArray(res.body) ? res.body : [];
const targets = rows.filter((r) => {
  if (!r.monitoring_sheet_id) return false;
  if (opts.yearMonth && r.year_month !== opts.yearMonth) return false;
  if (!opts.includeHistorical && r.is_historical) return false;
  return true;
});

if (targets.length === 0) {
  return [{
    json: {
      emptyTargets: true,
      year_month: opts.yearMonth || null,
      monitoring_sheet_id: null,
    },
  }];
}

return targets.map((t) => ({
  json: {
    emptyTargets: false,
    year_month: t.year_month,
    label: t.label,
    is_historical: Boolean(t.is_historical),
    monitoring_sheet_name: t.monitoring_sheet_name,
    monitoring_sheet_id: t.monitoring_sheet_id,
    monitoring_sheet_gid: t.monitoring_sheet_gid || 'DATA ORDER',
    last_modified_time: t.last_modified_time || null,
    last_synced_at: t.last_synced_at || null,
  },
}));
`,
    },
  },
  output: [{ emptyTargets: false, year_month: '2026-01', monitoring_sheet_id: '' }],
});

const ifHasTargets = ifElse({
  version: 2.4,
  config: {
    name: 'Has Target Sheets?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'has-targets',
            leftValue: expr('{{ $json.emptyTargets }}'),
            operator: { type: 'boolean', operation: 'false' },
            rightValue: false,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const checkDriveModified = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Check Drive modifiedTime',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://www.googleapis.com/drive/v3/files/{{ $json.monitoring_sheet_id }}?fields=id,name,modifiedTime,version,trashed&supportsAllDrives=true'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 15000,
      },
    },
  },
  output: [{ statusCode: 200, body: { id: '', modifiedTime: '' } }],
});

const evaluateModified = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Evaluate ModifiedTime Diff',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const opts = $('Parse Reconcile Options').first().json;
const targets = $('Expand Target Monthly Sheets').all().map((i) => i.json);
const driveResponses = $input.all().map((i) => i.json);

const toSync = [];
const skipped = [];
const errors = [];

for (let idx = 0; idx < targets.length; idx++) {
  const t = targets[idx];
  const dRes = driveResponses[idx] || {};

  if ((dRes.statusCode || 200) >= 400 || !dRes.body?.id) {
    errors.push({
      year_month: t.year_month,
      spreadsheetId: t.monitoring_sheet_id,
      status: 'error',
      stage: 'drive_metadata',
      message: dRes.body?.error?.message || 'Gagal cek metadata Drive',
    });
    continue;
  }

  if (dRes.body.trashed) {
    skipped.push({
      year_month: t.year_month,
      spreadsheetId: t.monitoring_sheet_id,
      status: 'skipped',
      reason: 'File di Google Drive dalam status trashed',
    });
    continue;
  }

  const driveModifiedTime = dRes.body.modifiedTime || null;
  const lastModifiedTime = t.last_modified_time || null;

  const driveMs = driveModifiedTime ? Date.parse(driveModifiedTime) : 0;
  const lastMs = lastModifiedTime ? Date.parse(lastModifiedTime) : 0;
  const isChanged = !lastModifiedTime || !Number.isFinite(lastMs) || driveMs > lastMs;

  if (opts.force || isChanged) {
    toSync.push({
      ...t,
      driveName: dRes.body.name || t.monitoring_sheet_name,
      driveModifiedTime,
      driveVersion: dRes.body.version || null,
      reason: opts.force ? 'forced' : (!lastModifiedTime ? 'first_sync' : 'modified_time_newer'),
    });
  } else {
    skipped.push({
      year_month: t.year_month,
      spreadsheetId: t.monitoring_sheet_id,
      driveName: dRes.body.name || t.monitoring_sheet_name,
      driveModifiedTime,
      lastModifiedTime,
      status: 'skipped',
      reason: 'unchanged_modified_time',
    });
  }
}

return [{
  json: {
    hasChanges: toSync.length > 0,
    checkedCount: targets.length,
    toSync,
    skipped,
    errors,
  },
}];
`,
    },
  },
  output: [{ hasChanges: false, checkedCount: 0, toSync: [], skipped: [], errors: [] }],
});

const ifHasChanges = ifElse({
  version: 2.4,
  config: {
    name: 'Any Sheet Changed?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'has-changes',
            leftValue: expr('{{ $json.hasChanges }}'),
            operator: { type: 'boolean', operation: 'true' },
            rightValue: true,
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const splitChangedMonths = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Split Changed Months',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const evalData = $input.first().json || {};
return (evalData.toSync || []).map((m) => ({ json: m }));
`,
    },
  },
  output: [{ year_month: '2026-01', monitoring_sheet_id: '' }],
});

const readDataOrderRange = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Read Monthly DATA ORDER',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr('https://sheets.googleapis.com/v4/spreadsheets/{{ $json.monitoring_sheet_id }}/values/DATA%20ORDER!A1%3ABO1000?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING'),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 30000,
      },
    },
  },
  output: [{ statusCode: 200, body: { values: [] } }],
});

const buildReconcilePayloadJs = `
const changedMonths = $('Split Changed Months').all().map((i) => i.json);
const sheetResponses = $input.all().map((i) => i.json);

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const cleaned = String(v).replace(/[^0-9.-]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};
const formatDateVal = (v) => {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && v > 30000 && v < 70000) {
    const ms = Math.round((v - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  if (!s || s === '-') return '';
  const dmy = s.match(/^(\\d{1,2})[\\/-](\\d{1,2})[\\/-](\\d{2,4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const mon = dmy[2].padStart(2, '0');
    const yr = dmy[3].length === 2 ? '20' + dmy[3] : dmy[3];
    return yr + '-' + mon + '-' + day;
  }
  return s;
};
const uniq = (arr) => [...new Set(arr.filter((x) => x !== null && x !== undefined && String(x).trim() !== ''))];

const outputs = [];

for (let idx = 0; idx < changedMonths.length; idx++) {
  const m = changedMonths[idx];
  const sRes = sheetResponses[idx] || {};

  if ((sRes.statusCode || 200) >= 400) {
    outputs.push({
      json: {
        year_month: m.year_month,
        spreadsheetId: m.monitoring_sheet_id,
        readError: sRes.body?.error?.message || 'Gagal membaca tab DATA ORDER',
        rpcBody: null,
      },
    });
    continue;
  }

  const rawRows = sRes.body?.values || [];
  const orderMap = new Map();

  for (let i = 10; i < rawRows.length; i++) {
    const r = rawRows[i] || [];
    const rowNumber = i + 1;
    const noOrder = str(r[13]); // N
    const instrumentName = str(r[26]); // AA
    if (!noOrder && !instrumentName) continue;

    const orderKey = noOrder || ('ROW-' + rowNumber);
    const rawPo = str(r[25]); // Z

    const row = {
      rowNumber,
      helperLineCode: str(r[4]),
      helperOrderCode: str(r[6]),
      lineNo: num(r[9]),
      seqNo: num(r[12]),
      noOrder: orderKey,
      orderDate: formatDateVal(r[14]),
      poCompany: str(r[15]),
      poAddress: str(r[16]),
      statusAS: str(r[17]),
      lagDays: str(r[18]),
      workStatus: str(r[19]),
      certCompany: str(r[20]),
      certAddress: str(r[21]),
      phone: str(r[22]),
      email: str(r[23]),
      pic: str(r[24]),
      poNumber: rawPo,
      rawPoNumber: rawPo,
      instrumentName,
      qty: num(r[27]),
      unit: str(r[28]),
      unitPrice: num(r[29]),
      amount: num(r[30]),
      ppn: num(r[31]),
      pph: num(r[32]),
      transportFee: num(r[33]),
      subTotal: num(r[34]),
      totalPaid: num(r[35]),
      balanceDue: num(r[36]),
      lab: str(r[37]),
      subLab: str(r[38]),
      kanStatus: str(r[39]),
      location: str(r[40]),
      labInDate: formatDateVal(r[41]),
      targetDate: formatDateVal(r[42]),
      equipmentDoneDate: formatDateVal(r[44]),
      certDoneDate: formatDateVal(r[45]),
      certNo: str(r[46]),
      invoiceNo: str(r[47]),
      receiptNo: str(r[48]),
      billingDate: formatDateVal(r[49]),
      dueDate: formatDateVal(r[50]),
      paymentStatus: str(r[51]),
      tbStatus: str(r[52]),
      paidDate: formatDateVal(r[53]),
      paymentMethod: str(r[54]),
      npwpName: str(r[55]),
      npwpAddress: str(r[56]),
      npwpNo: str(r[57]),
      taxInvoiceSerial: str(r[58]),
      pickupEquipDate: formatDateVal(r[59]),
      pickupCertDate: formatDateVal(r[60]),
      pickupName: str(r[61]),
      shipEquipDate: formatDateVal(r[62]),
      shipCertDate: formatDateVal(r[63]),
      courier: str(r[64]),
      shippingAddress: str(r[65]),
      cancelReason: str(r[66]),
    };

    if (!orderMap.has(orderKey)) {
      orderMap.set(orderKey, {
        noOrder: orderKey,
        seqNo: row.seqNo,
        orderDate: row.orderDate,
        poNumber: rawPo,
        poCompany: row.poCompany,
        poAddress: row.poAddress,
        certCompany: row.certCompany,
        certAddress: row.certAddress,
        pic: row.pic,
        phone: row.phone,
        email: row.email,
        workStatus: row.workStatus,
        statusAS: row.statusAS,
        lagDays: row.lagDays,
        cancelReason: row.cancelReason,
        subTotal: row.subTotal,
        totalPaid: row.totalPaid,
        balanceDue: row.balanceDue,
        invoiceNo: row.invoiceNo,
        receiptNo: row.receiptNo,
        billingDate: row.billingDate,
        dueDate: row.dueDate,
        paymentStatus: row.paymentStatus,
        tbStatus: row.tbStatus,
        paidDate: row.paidDate,
        paymentMethod: row.paymentMethod,
        npwpName: row.npwpName,
        npwpAddress: row.npwpAddress,
        npwpNo: row.npwpNo,
        taxInvoiceSerial: row.taxInvoiceSerial,
        pickupEquipDate: row.pickupEquipDate,
        pickupCertDate: row.pickupCertDate,
        pickupName: row.pickupName,
        shipEquipDate: row.shipEquipDate,
        shipCertDate: row.shipCertDate,
        courier: row.courier,
        shippingAddress: row.shippingAddress,
        rows: [],
      });
    }

    const ord = orderMap.get(orderKey);
    const fillIfEmpty = (k) => { if (!ord[k] && row[k]) ord[k] = row[k]; };
    const fillNumIfNull = (k) => { if (ord[k] === null && row[k] !== null) ord[k] = row[k]; };
    ['seqNo', 'subTotal', 'totalPaid', 'balanceDue'].forEach(fillNumIfNull);
    [
      'orderDate', 'poNumber', 'poCompany', 'poAddress', 'certCompany', 'certAddress', 'pic', 'phone', 'email',
      'workStatus', 'statusAS', 'lagDays', 'cancelReason', 'invoiceNo', 'receiptNo', 'billingDate',
      'dueDate', 'paymentStatus', 'tbStatus', 'paidDate', 'paymentMethod', 'npwpName', 'npwpAddress',
      'npwpNo', 'taxInvoiceSerial', 'pickupEquipDate', 'pickupCertDate', 'pickupName', 'shipEquipDate',
      'shipCertDate', 'courier', 'shippingAddress',
    ].forEach(fillIfEmpty);
    ord.rows.push(row);
  }

  const ordersList = [...orderMap.values()].map((o) => {
    const poNumbers = uniq(o.rows.map((r) => r.rawPoNumber));
    const primaryPo = poNumbers[0] || '';
    const hasPo = poNumbers.length > 0;
    const itemsAmountSum = o.rows.reduce((acc, r) => acc + (r.amount || 0), 0);
    const itemsQtySum = o.rows.reduce((acc, r) => acc + (r.qty || 0), 0);
    const ppnSum = o.rows.reduce((acc, r) => acc + (r.ppn || 0), 0);
    const pphSum = o.rows.reduce((acc, r) => acc + (r.pph || 0), 0);
    const effectiveValue = (o.subTotal && o.subTotal > 0) ? o.subTotal : itemsAmountSum;

    return {
      ...o,
      poNumber: primaryPo,
      poNumbers,
      hasPo,
      poCompany: o.poCompany || o.certCompany || '-',
      rowCount: o.rows.length,
      itemsQtySum,
      itemsAmountSum,
      effectiveValue,
      ppnSum,
      pphSum,
      workStatuses: uniq(o.rows.map((r) => r.workStatus)),
      labs: uniq(o.rows.map((r) => r.lab)),
      kanStatuses: uniq(o.rows.map((r) => r.kanStatus)),
      locations: uniq(o.rows.map((r) => r.location)),
    };
  });

  ordersList.sort((a, b) =>
    String(a.noOrder).localeCompare(String(b.noOrder), 'en', { numeric: true, sensitivity: 'base' })
  );

  outputs.push({
    json: {
      year_month: m.year_month,
      spreadsheetId: m.monitoring_sheet_id,
      driveName: m.driveName,
      driveModifiedTime: m.driveModifiedTime,
      reason: m.reason,
      readError: null,
      rpcBody: {
        p_payload: {
          sourceMonth: m.year_month,
          spreadsheetId: m.monitoring_sheet_id,
          driveModifiedTime: m.driveModifiedTime,
          orders: ordersList,
        },
      },
    },
  });
}

return outputs;
`;

const buildReconcilePayload = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse & Group Monthly DATA ORDER',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: buildReconcilePayloadJs,
    },
  },
  output: [{ year_month: '2026-01', rpcBody: {} }],
});

const postReconcileRpc = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Upsert Batch to Supabase RPC',
    credentials: supabaseSyncCred,
    parameters: {
      method: 'POST',
      url: `${SUPABASE_URL}/rest/v1/rpc/rpc_reconcile_monthly_sheet`,
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: 'apikey', value: SUPABASE_PUBLISHABLE_KEY },
          { name: 'Content-Type', value: 'application/json' },
        ],
      },
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.rpcBody) }}'),
      options: {
        response: { response: { fullResponse: true, neverError: true } },
        timeout: 30000,
      },
    },
  },
  output: [{ statusCode: 200, body: { ok: true } }],
});

const aggregateSyncedReport = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Aggregate Synced Report',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const opts = $('Parse Reconcile Options').first().json;
const evalData = $('Evaluate ModifiedTime Diff').first().json;
const payloads = $('Parse & Group Monthly DATA ORDER').all().map((i) => i.json);
const rpcResponses = $input.all().map((i) => i.json);

const synced = [];
const errors = [...(evalData.errors || [])];

for (let idx = 0; idx < payloads.length; idx++) {
  const p = payloads[idx];
  const r = rpcResponses[idx] || {};

  if (p.readError) {
    errors.push({ year_month: p.year_month, spreadsheetId: p.spreadsheetId, status: 'error', stage: 'sheets_read', message: p.readError });
    continue;
  }

  if ((r.statusCode || 200) >= 400) {
    errors.push({
      year_month: p.year_month,
      spreadsheetId: p.spreadsheetId,
      status: 'error',
      stage: 'supabase_rpc',
      statusCode: r.statusCode,
      message: r.body?.message || r.body?.hint || JSON.stringify(r.body || r),
    });
    continue;
  }

  synced.push({
    year_month: p.year_month,
    spreadsheetId: p.spreadsheetId,
    driveName: p.driveName,
    reason: p.reason,
    status: 'synced',
    summary: r.body || {},
  });
}

return [{
  json: {
    ok: errors.length === 0,
    triggeredBy: opts.triggeredBy,
    reconciledAt: new Date().toISOString(),
    checkedCount: evalData.checkedCount || 0,
    syncedCount: synced.length,
    skippedCount: (evalData.skipped || []).length,
    errorCount: errors.length,
    synced,
    skipped: evalData.skipped || [],
    errors,
  },
}];
`,
    },
  },
  output: [{ ok: true, triggeredBy: 'webhook', syncedCount: 0, skippedCount: 0 }],
});

const buildNoChangeReport = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build No-Change Report',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const opts = $('Parse Reconcile Options').first().json;
const evalData = $input.first().json || {};
const skipped = evalData.skipped || [];
const errors = evalData.errors || [];

return [{
  json: {
    ok: errors.length === 0,
    triggeredBy: opts.triggeredBy,
    reconciledAt: new Date().toISOString(),
    checkedCount: evalData.checkedCount || 0,
    syncedCount: 0,
    skippedCount: skipped.length,
    errorCount: errors.length,
    synced: [],
    skipped,
    errors,
  },
}];
`,
    },
  },
  output: [{ ok: true, triggeredBy: 'webhook', syncedCount: 0, skippedCount: 0 }],
});

const buildEmptyTargetsReport = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Empty Targets Report',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const opts = $('Parse Reconcile Options').first().json;
return [{
  json: {
    ok: true,
    triggeredBy: opts.triggeredBy,
    reconciledAt: new Date().toISOString(),
    checkedCount: 0,
    syncedCount: 0,
    skippedCount: 0,
    errorCount: 0,
    message: opts.yearMonth
      ? ('Tidak ada entry aktif di monthly_drive_registry untuk yearMonth=' + opts.yearMonth)
      : 'Tidak ada Monitoring Sheet aktif di monthly_drive_registry.',
    synced: [],
    skipped: [],
    errors: [],
  },
}];
`,
    },
  },
  output: [{ ok: true, triggeredBy: 'webhook', checkedCount: 0 }],
});

const ifIsWebhook = ifElse({
  version: 2.4,
  config: {
    name: 'Triggered via Webhook?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'is-webhook',
            leftValue: expr('{{ $json.triggeredBy }}'),
            operator: { type: 'string', operation: 'equals' },
            rightValue: 'webhook',
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const respondReconcile = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Reconcile JSON',
    parameters: {
      respondWith: 'json',
      responseBody: expr('{{ JSON.stringify($json) }}'),
      options: {
        responseCode: expr('{{ $json.ok ? 200 : 207 }}'),
        responseHeaders: corsHeaders,
      },
    },
  },
  output: [{ ok: true }],
});

export default workflow('kalibrasi-monthly-reconciler', 'Kalibrasi Monthly Reconciler (Drive -> Supabase)', {
  settings: {
    timezone: 'Asia/Jakarta',
    executionOrder: 'v1',
  },
})
  .add(webhookReconcile)
  .to(parseOptions)
  .add(scheduleReconcile)
  .to(parseOptions)
  .add(parseOptions)
  .to(fetchRegistry)
  .to(expandTargets)
  .to(
    ifHasTargets
      .onTrue(
        checkDriveModified
          .to(evaluateModified)
          .to(
            ifHasChanges
              .onTrue(
                splitChangedMonths
                  .to(readDataOrderRange)
                  .to(buildReconcilePayload)
                  .to(postReconcileRpc)
                  .to(aggregateSyncedReport)
                  .to(ifIsWebhook)
              )
              .onFalse(buildNoChangeReport.to(ifIsWebhook))
          )
      )
      .onFalse(buildEmptyTargetsReport.to(ifIsWebhook))
  )
  .add(ifIsWebhook.onTrue(respondReconcile));
