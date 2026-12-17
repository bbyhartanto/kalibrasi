import { workflow, node, trigger, expr } from '@n8n/workflow-sdk';

const googleCred = {
  googleApi: {
    id: '1AFOWeD24g4FkCgQ',
    name: 'Google Service Account account',
  },
};

const corsHeaders = {
  entries: [
    { name: 'Access-Control-Allow-Origin', value: '*' },
    { name: 'Access-Control-Allow-Methods', value: 'GET, OPTIONS' },
    { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
  ],
};

const DEFAULT_SPREADSHEET_ID = '15wttY0-IM3178qF9pq8UNIv3orrK40Mw2wa6dO0z5wA';

const webhookGetPoOrders = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'GET Monitoring PO Orders',
    parameters: {
      httpMethod: 'GET',
      path: 'kalibrasi/monitoring/po-orders',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ query: { spreadsheetId: DEFAULT_SPREADSHEET_ID } }],
});

const fetchSpreadsheetMeta = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Fetch Sheet Metadata',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr(`https://sheets.googleapis.com/v4/spreadsheets/{{ ($json.query?.spreadsheetId || "${DEFAULT_SPREADSHEET_ID}").trim() }}?fields=properties.title,sheets.properties(sheetId,title,index)`),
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
  output: [{ statusCode: 200, body: { properties: { title: 'Monitoring Order' }, sheets: [] } }],
});

const fetchDataOrderRange = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Read DATA ORDER Range',
    credentials: googleCred,
    parameters: {
      method: 'GET',
      url: expr(`https://sheets.googleapis.com/v4/spreadsheets/{{ ($('GET Monitoring PO Orders').first().json.query?.spreadsheetId || "${DEFAULT_SPREADSHEET_ID}").trim() }}/values/DATA%20ORDER!A1%3ABO1000?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleApi',
      options: {
        response: {
          response: {
            fullResponse: true,
            neverError: true,
          },
        },
        timeout: 30000,
      },
    },
  },
  output: [{ statusCode: 200, body: { range: 'DATA ORDER!A1:BO1000', values: [] } }],
});

const transformOrdersJs = `
const reqQuery = $('GET Monitoring PO Orders').first().json.query || {};
const spreadsheetId = String(reqQuery.spreadsheetId || '${DEFAULT_SPREADSHEET_ID}').trim();
const metaRes = $('Fetch Sheet Metadata').first().json || {};
const valuesRes = $('Read DATA ORDER Range').first().json || {};

if ((metaRes.statusCode || 200) >= 400) {
  const errMsg = metaRes.body?.error?.message || 'Gagal membaca metadata Google Sheet.';
  return [{
    json: {
      ok: false,
      statusCode: metaRes.statusCode || 400,
      spreadsheetId,
      message: errMsg,
      hint: errMsg.includes('Office file')
        ? 'File masih berformat .xlsx. Gunakan versi native Google Sheet (Monitoring Order: ${DEFAULT_SPREADSHEET_ID}).'
        : 'Pastikan Google Sheet telah di-share ke Service Account.',
    },
  }];
}

if ((valuesRes.statusCode || 200) >= 400) {
  return [{
    json: {
      ok: false,
      statusCode: valuesRes.statusCode || 400,
      spreadsheetId,
      message: valuesRes.body?.error?.message || 'Gagal membaca tab DATA ORDER.',
    },
  }];
}

const title = metaRes.body?.properties?.title || 'Monitoring Order';
const sheets = (metaRes.body?.sheets || []).map((s) => s.properties || {});
const dataOrderSheet = sheets.find((s) => String(s.title || '').trim().toUpperCase() === 'DATA ORDER') || null;
const rawRows = valuesRes.body?.values || [];

const str = (v) => {
  if (v === null || v === undefined) return '';
  return String(v).trim();
};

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
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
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

const parsedRows = [];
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

  parsedRows.push(row);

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

let totalRevenue = 0;
let totalPaidAll = 0;
let totalBalanceAll = 0;
let totalItemsCount = 0;
let totalUnitsQty = 0;

const ordersList = [...orderMap.values()].map((o) => {
  const poNumbers = uniq(o.rows.map((r) => r.rawPoNumber));
  const primaryPo = poNumbers[0] || '';
  const hasPo = poNumbers.length > 0;
  const itemsAmountSum = o.rows.reduce((acc, r) => acc + (r.amount || 0), 0);
  const itemsQtySum = o.rows.reduce((acc, r) => acc + (r.qty || 0), 0);
  const ppnSum = o.rows.reduce((acc, r) => acc + (r.ppn || 0), 0);
  const pphSum = o.rows.reduce((acc, r) => acc + (r.pph || 0), 0);
  const effectiveValue = (o.subTotal && o.subTotal > 0) ? o.subTotal : itemsAmountSum;

  totalRevenue += effectiveValue;
  totalPaidAll += (o.totalPaid || 0);
  totalBalanceAll += (o.balanceDue || 0);
  totalItemsCount += o.rows.length;
  totalUnitsQty += itemsQtySum;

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

// Natural sort strictly by No Order (e.g. DAS21,0001 -> DAS21,0036)
ordersList.sort((a, b) =>
  String(a.noOrder).localeCompare(String(b.noOrder), 'en', { numeric: true, sensitivity: 'base' })
);

return [{
  json: {
    ok: true,
    generatedAt: new Date().toISOString(),
    source: {
      spreadsheetId,
      title,
      sheetName: dataOrderSheet?.title || 'DATA ORDER',
      sheetId: dataOrderSheet?.sheetId ?? null,
      spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit' + (dataOrderSheet?.sheetId != null ? ('#gid=' + dataOrderSheet.sheetId) : ''),
    },
    summary: {
      totalOrders: ordersList.length,
      totalWithPo: ordersList.filter((o) => o.hasPo).length,
      totalWithoutPo: ordersList.filter((o) => !o.hasPo).length,
      totalRows: totalItemsCount,
      totalUnitsQty,
      totalValue: totalRevenue,
      totalPaid: totalPaidAll,
      totalBalanceDue: totalBalanceAll,
      doneRows: parsedRows.filter((r) => r.workStatus.toUpperCase() === 'DONE').length,
      cancelRows: parsedRows.filter((r) => r.workStatus.toUpperCase() === 'BTL').length,
      inProgressRows: parsedRows.filter((r) => !['DONE', 'BTL'].includes(r.workStatus.toUpperCase())).length,
    },
    ordersList,
  },
}];
`;

const transformOrders = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Group DATA ORDER by No Order',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: transformOrdersJs,
    },
  },
  output: [{ ok: true, summary: {}, ordersList: [] }],
});

const respondOrders = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Monitoring Orders JSON',
    parameters: {
      respondWith: 'json',
      responseBody: expr('{{ JSON.stringify($json) }}'),
      options: {
        responseCode: expr('{{ $json.ok ? 200 : ($json.statusCode || 400) }}'),
        responseHeaders: corsHeaders,
      },
    },
  },
  output: [{ ok: true }],
});

export default workflow('kalibrasi-monitoring-po-api', 'Kalibrasi Monitoring PO Orders API', {
  settings: {
    timezone: 'Asia/Jakarta',
    executionOrder: 'v1',
  },
})
  .add(webhookGetPoOrders)
  .to(fetchSpreadsheetMeta)
  .to(fetchDataOrderRange)
  .to(transformOrders)
  .to(respondOrders)
  .group(
    'Route 1 - Read & Group DATA ORDER by No Order',
    [fetchSpreadsheetMeta, fetchDataOrderRange, transformOrders, respondOrders],
    { description: 'Reads DATA ORDER from native Google Sheet and groups all rows cleanly per No Order (sorted by No Order, 1 Order = 1 PO)' }
  );
