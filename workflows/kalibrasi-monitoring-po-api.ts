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

const transformPoOrdersJs = `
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
  const s = String(v).trim();
  return s;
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

// Track order-level carry-forward PO when continuation rows leave col Z empty
const orderFirstPo = new Map();
const parsedRows = [];

for (let i = 10; i < rawRows.length; i++) {
  const r = rawRows[i] || [];
  const rowNumber = i + 1;
  const noOrder = str(r[13]); // N
  const instrumentName = str(r[26]); // AA
  if (!noOrder && !instrumentName) continue;

  const rawPo = str(r[25]); // Z
  if (noOrder && rawPo && !orderFirstPo.has(noOrder)) {
    orderFirstPo.set(noOrder, rawPo);
  }
  const resolvedPo = rawPo || (noOrder ? (orderFirstPo.get(noOrder) || '') : '');
  const hasPo = Boolean(resolvedPo);
  const poKey = hasPo ? resolvedPo : ('TANPA PO :: ' + (noOrder || ('ROW-' + rowNumber)));

  parsedRows.push({
    rowNumber,
    helperLineCode: str(r[4]),      // E
    helperOrderCode: str(r[6]),     // G
    lineNo: num(r[9]),              // J
    seqNo: num(r[12]),              // M
    noOrder: noOrder || '-',        // N
    orderDate: formatDateVal(r[14]),// O
    poCompany: str(r[15]),          // P
    poAddress: str(r[16]),          // Q
    statusAS: str(r[17]),           // R
    lagDays: str(r[18]),            // S
    workStatus: str(r[19]),         // T
    certCompany: str(r[20]),        // U
    certAddress: str(r[21]),        // V
    phone: str(r[22]),              // W
    email: str(r[23]),              // X
    pic: str(r[24]),                // Y
    poNumber: resolvedPo,           // Z (resolved)
    rawPoNumber: rawPo,
    hasPo,
    poKey,
    instrumentName,                 // AA
    qty: num(r[27]),                // AB
    unit: str(r[28]),               // AC
    unitPrice: num(r[29]),          // AD
    amount: num(r[30]),             // AE
    ppn: num(r[31]),                // AF
    pph: num(r[32]),                // AG
    transportFee: num(r[33]),       // AH
    subTotal: num(r[34]),           // AI
    totalPaid: num(r[35]),          // AJ
    balanceDue: num(r[36]),         // AK
    lab: str(r[37]),                // AL
    subLab: str(r[38]),             // AM
    kanStatus: str(r[39]),          // AN
    location: str(r[40]),           // AO
    labInDate: formatDateVal(r[41]),// AP
    targetDate: formatDateVal(r[42]),// AQ
    equipmentDoneDate: formatDateVal(r[44]), // AS
    certDoneDate: formatDateVal(r[45]),      // AT
    certNo: str(r[46]),             // AU
    invoiceNo: str(r[47]),          // AV
    receiptNo: str(r[48]),          // AW
    billingDate: formatDateVal(r[49]),// AX
    dueDate: formatDateVal(r[50]),  // AY
    paymentStatus: str(r[51]),      // AZ
    tbStatus: str(r[52]),           // BA
    paidDate: formatDateVal(r[53]), // BB
    paymentMethod: str(r[54]),      // BC
    npwpName: str(r[55]),           // BD
    npwpAddress: str(r[56]),        // BE
    npwpNo: str(r[57]),             // BF
    taxInvoiceSerial: str(r[58]),   // BG
    pickupEquipDate: formatDateVal(r[59]), // BH
    pickupCertDate: formatDateVal(r[60]),  // BI
    pickupName: str(r[61]),         // BJ
    shipEquipDate: formatDateVal(r[62]),   // BK
    shipCertDate: formatDateVal(r[63]),    // BL
    courier: str(r[64]),            // BM
    shippingAddress: str(r[65]),    // BN
    cancelReason: str(r[66]),       // BO
  });
}

// Group by PO Key -> Orders -> Rows
const poMap = new Map();

for (const row of parsedRows) {
  if (!poMap.has(row.poKey)) {
    poMap.set(row.poKey, {
      poKey: row.poKey,
      poNumber: row.hasPo ? row.poNumber : '(Tanpa No PO)',
      hasPo: row.hasPo,
      poCompany: row.poCompany,
      poAddress: row.poAddress,
      certCompany: row.certCompany,
      pic: row.pic,
      phone: row.phone,
      email: row.email,
      earliestOrderDate: row.orderDate,
      latestOrderDate: row.orderDate,
      orderMap: new Map(),
      allRows: [],
    });
  }

  const poGroup = poMap.get(row.poKey);
  if (!poGroup.poCompany && row.poCompany) poGroup.poCompany = row.poCompany;
  if (!poGroup.poAddress && row.poAddress) poGroup.poAddress = row.poAddress;
  if (!poGroup.certCompany && row.certCompany) poGroup.certCompany = row.certCompany;
  if (!poGroup.pic && row.pic) poGroup.pic = row.pic;
  if (!poGroup.phone && row.phone) poGroup.phone = row.phone;
  if (!poGroup.email && row.email) poGroup.email = row.email;
  if (row.orderDate) {
    if (!poGroup.earliestOrderDate || row.orderDate < poGroup.earliestOrderDate) {
      poGroup.earliestOrderDate = row.orderDate;
    }
    if (!poGroup.latestOrderDate || row.orderDate > poGroup.latestOrderDate) {
      poGroup.latestOrderDate = row.orderDate;
    }
  }
  poGroup.allRows.push(row);

  if (!poGroup.orderMap.has(row.noOrder)) {
    poGroup.orderMap.set(row.noOrder, {
      noOrder: row.noOrder,
      seqNo: row.seqNo,
      orderDate: row.orderDate,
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

  const ord = poGroup.orderMap.get(row.noOrder);
  const fillIfEmpty = (k) => { if (!ord[k] && row[k]) ord[k] = row[k]; };
  const fillNumIfNull = (k) => { if (ord[k] === null && row[k] !== null) ord[k] = row[k]; };
  ['seqNo','subTotal','totalPaid','balanceDue'].forEach(fillNumIfNull);
  [
    'orderDate','poCompany','poAddress','certCompany','certAddress','pic','phone','email',
    'workStatus','statusAS','lagDays','cancelReason','invoiceNo','receiptNo','billingDate',
    'dueDate','paymentStatus','tbStatus','paidDate','paymentMethod','npwpName','npwpAddress',
    'npwpNo','taxInvoiceSerial','pickupEquipDate','pickupCertDate','pickupName','shipEquipDate',
    'shipCertDate','courier','shippingAddress',
  ].forEach(fillIfEmpty);

  ord.rows.push(row);
}

const uniq = (arr) => [...new Set(arr.filter((x) => x !== null && x !== undefined && String(x).trim() !== ''))];

const poList = [];
let totalRevenue = 0;
let totalPaidAll = 0;
let totalBalanceAll = 0;
let totalItemsCount = 0;
let totalUnitsQty = 0;
const uniqueOrderIdsGlobal = new Set();

for (const g of poMap.values()) {
  const orders = [...g.orderMap.values()].map((o) => {
    const itemsAmountSum = o.rows.reduce((acc, r) => acc + (r.amount || 0), 0);
    const itemsQtySum = o.rows.reduce((acc, r) => acc + (r.qty || 0), 0);
    const ppnSum = o.rows.reduce((acc, r) => acc + (r.ppn || 0), 0);
    const pphSum = o.rows.reduce((acc, r) => acc + (r.pph || 0), 0);
    uniqueOrderIdsGlobal.add(o.noOrder);
    return {
      ...o,
      rowCount: o.rows.length,
      itemsQtySum,
      itemsAmountSum,
      ppnSum,
      pphSum,
      labs: uniq(o.rows.map((r) => r.lab)),
      kanStatuses: uniq(o.rows.map((r) => r.kanStatus)),
      locations: uniq(o.rows.map((r) => r.location)),
    };
  });

  const orderIds = orders.map((o) => o.noOrder);
  const rowCount = g.allRows.length;
  const totalQty = g.allRows.reduce((acc, r) => acc + (r.qty || 0), 0);
  const itemsAmountSum = g.allRows.reduce((acc, r) => acc + (r.amount || 0), 0);
  const subTotalSum = orders.reduce((acc, o) => acc + (o.subTotal || 0), 0);
  const totalPaidSum = orders.reduce((acc, o) => acc + (o.totalPaid || 0), 0);
  const balanceDueSum = orders.reduce((acc, o) => acc + (o.balanceDue || 0), 0);
  const effectiveValue = subTotalSum > 0 ? subTotalSum : itemsAmountSum;

  totalRevenue += effectiveValue;
  totalPaidAll += totalPaidSum;
  totalBalanceAll += balanceDueSum;
  totalItemsCount += rowCount;
  totalUnitsQty += totalQty;

  poList.push({
    poKey: g.poKey,
    poNumber: g.poNumber,
    hasPo: g.hasPo,
    poCompany: g.poCompany || g.certCompany || '-',
    poAddress: g.poAddress || '',
    certCompany: g.certCompany || '',
    pic: g.pic || '',
    phone: g.phone || '',
    email: g.email || '',
    earliestOrderDate: g.earliestOrderDate || '',
    latestOrderDate: g.latestOrderDate || '',
    orderIds,
    orderCount: orders.length,
    rowCount,
    totalQty,
    itemsAmountSum,
    subTotal: subTotalSum,
    totalPaid: totalPaidSum,
    balanceDue: balanceDueSum,
    workStatuses: uniq(g.allRows.map((r) => r.workStatus)),
    paymentStatuses: uniq(orders.map((o) => o.paymentStatus)),
    labs: uniq(g.allRows.map((r) => r.lab)),
    kanStatuses: uniq(g.allRows.map((r) => r.kanStatus)),
    locations: uniq(g.allRows.map((r) => r.location)),
    invoiceNos: uniq(orders.map((o) => o.invoiceNo)),
    orders,
  });
}

// Sort by earliest sequence number / order date / PO number
poList.sort((a, b) => {
  const sa = a.orders[0]?.seqNo ?? 999999;
  const sb = b.orders[0]?.seqNo ?? 999999;
  if (sa !== sb) return sa - sb;
  return String(a.poKey).localeCompare(String(b.poKey));
});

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
      totalPoGroups: poList.length,
      totalWithPo: poList.filter((p) => p.hasPo).length,
      totalWithoutPo: poList.filter((p) => !p.hasPo).length,
      totalUniqueOrders: uniqueOrderIdsGlobal.size,
      totalRows: totalItemsCount,
      totalUnitsQty,
      totalValue: totalRevenue,
      totalPaid: totalPaidAll,
      totalBalanceDue: totalBalanceAll,
      doneRows: parsedRows.filter((r) => r.workStatus.toUpperCase() === 'DONE').length,
      cancelRows: parsedRows.filter((r) => r.workStatus.toUpperCase() === 'BTL').length,
      inProgressRows: parsedRows.filter((r) => !['DONE', 'BTL'].includes(r.workStatus.toUpperCase())).length,
    },
    poList,
  },
}];
`;

const transformPoOrders = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Group DATA ORDER by PO',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: transformPoOrdersJs,
    },
  },
  output: [{ ok: true, summary: {}, poList: [] }],
});

const respondPoOrders = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond PO Orders JSON',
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
  .to(transformPoOrders)
  .to(respondPoOrders)
  .group(
    'Route 1 - Read & Group DATA ORDER by PO',
    [fetchSpreadsheetMeta, fetchDataOrderRange, transformPoOrders, respondPoOrders],
    { description: 'Reads DATA ORDER from native Google Sheet and groups all Order ID rows under Master PO Number' }
  );
