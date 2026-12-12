import {
  DEFAULT_API_BASE,
  KALIBRASI_FOLDER_URL,
  MASTER_REF_URL,
  extractSpreadsheetId,
  getApiBase,
  setApiBase,
  inspectSheet,
  createWorksheet,
  createReference,
  generateCertificate,
} from './api.js';

const state = {
  spreadsheetId: null,
  inspectData: null,
  busy: false,
};

const el = {
  btnRefresh: document.getElementById('btnRefresh'),
  btnSettings: document.getElementById('btnSettings'),
  settingsPanel: document.getElementById('settingsPanel'),
  apiBaseInput: document.getElementById('apiBaseInput'),
  btnSaveSettings: document.getElementById('btnSaveSettings'),
  btnResetSettings: document.getElementById('btnResetSettings'),

  connectionDot: document.getElementById('connectionDot'),
  sheetTitle: document.getElementById('sheetTitle'),
  sheetIdText: document.getElementById('sheetIdText'),
  tabPills: document.getElementById('tabPills'),
  diagnosticBox: document.getElementById('diagnosticBox'),

  emptyState: document.getElementById('emptyState'),
  linkKalibrasiFolder: document.getElementById('linkKalibrasiFolder'),
  linkMasterRef: document.getElementById('linkMasterRef'),
  builderSteps: document.getElementById('builderSteps'),

  step1Done: document.getElementById('step1Done'),
  step2Done: document.getElementById('step2Done'),
  step3Done: document.getElementById('step3Done'),

  templateSelect: document.getElementById('templateSelect'),
  wsOverwrite: document.getElementById('wsOverwrite'),
  btnCreateWorksheet: document.getElementById('btnCreateWorksheet'),

  refYearSelect: document.getElementById('refYearSelect'),
  refEnvSelect: document.getElementById('refEnvSelect'),
  standardChecklist: document.getElementById('standardChecklist'),
  refIncludeDrift: document.getElementById('refIncludeDrift'),
  refIncludeEnv: document.getElementById('refIncludeEnv'),
  btnCreateReference: document.getElementById('btnCreateReference'),

  genEnvSelect: document.getElementById('genEnvSelect'),
  genOverwrite: document.getElementById('genOverwrite'),
  btnGenerateCert: document.getElementById('btnGenerateCert'),
  genSummaryBox: document.getElementById('genSummaryBox'),

  activityLog: document.getElementById('activityLog'),
  btnClearLog: document.getElementById('btnClearLog'),
};

el.linkKalibrasiFolder.href = KALIBRASI_FOLDER_URL;
el.linkMasterRef.href = MASTER_REF_URL;

function addLog(message, type = 'info') {
  const li = document.createElement('li');
  li.className = `log-item log-${type}`;
  const time = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  li.textContent = `[${time}] ${message}`;
  el.activityLog.prepend(li);
}

function setDot(mode) {
  el.connectionDot.className = `dot dot-${mode}`;
}

function setBusy(isBusy, activeBtn = null, loadingLabel = '') {
  state.busy = isBusy;
  const buttons = [el.btnCreateWorksheet, el.btnCreateReference, el.btnGenerateCert, el.btnRefresh];
  for (const b of buttons) {
    b.disabled = isBusy;
  }
  if (activeBtn) {
    if (isBusy) {
      activeBtn.dataset.origText = activeBtn.textContent;
      activeBtn.textContent = loadingLabel;
    } else if (activeBtn.dataset.origText) {
      activeBtn.textContent = activeBtn.dataset.origText;
    }
  }
}

function showDiagnostic(kind, message, copyValue = '', copyLabel = '') {
  el.diagnosticBox.className = `alert ${kind === 'warn' ? 'alert-warn' : ''}`;
  el.diagnosticBox.replaceChildren();

  const p = document.createElement('div');
  p.textContent = message;
  el.diagnosticBox.appendChild(p);

  if (copyValue) {
    const code = document.createElement('code');
    code.textContent = copyValue;
    el.diagnosticBox.appendChild(code);

    const btn = document.createElement('button');
    btn.className = 'btn btn-secondary btn-sm';
    btn.textContent = copyLabel || 'Salin';
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(copyValue);
      btn.textContent = 'Tersalin!';
      setTimeout(() => { btn.textContent = copyLabel || 'Salin'; }, 1500);
    });
    el.diagnosticBox.appendChild(btn);
  }
  el.diagnosticBox.classList.remove('hidden');
}

function hideDiagnostic() {
  el.diagnosticBox.classList.add('hidden');
  el.diagnosticBox.replaceChildren();
}

function renderTabPills(status) {
  el.tabPills.replaceChildren();
  if (!status) return;
  const items = [
    ['worksheet data', status.hasWorksheetData],
    ['Reference Data', status.hasReferenceData],
    ['ANALISA', status.hasAnalisa],
    ['CMC Summary', status.hasCmc],
    ['Hal 1', status.hasHal1],
    ['Hal 2', status.hasHal2],
  ];
  for (const [label, present] of items) {
    const span = document.createElement('span');
    span.className = `pill ${present ? 'pill-ok' : ''}`;
    span.textContent = `${present ? '✓ ' : ''}${label}`;
    el.tabPills.appendChild(span);
  }

  el.step1Done.classList.toggle('hidden', !status.hasWorksheetData);
  el.step2Done.classList.toggle('hidden', !status.hasReferenceData);
  el.step3Done.classList.toggle('hidden', !(status.hasAnalisa && status.hasHal1 && status.hasHal2));
}

function renderTemplates(templates) {
  const prev = el.templateSelect.value;
  el.templateSelect.replaceChildren();
  for (const tpl of templates || []) {
    const opt = document.createElement('option');
    opt.value = tpl.id;
    opt.textContent = `${tpl.name} (${tpl.procedure})`;
    el.templateSelect.appendChild(opt);
  }
  if (prev && [...el.templateSelect.options].some((o) => o.value === prev)) {
    el.templateSelect.value = prev;
  }
}

function renderStandardChecklist(year) {
  const standards = state.inspectData?.referenceCatalog?.standards || [];
  const filtered = standards.filter((s) => Number(s.tahun_sertifikat) === Number(year));
  el.standardChecklist.replaceChildren();

  if (filtered.length === 0) {
    const p = document.createElement('div');
    p.className = 'muted';
    p.textContent = 'Tidak ada standar untuk tahun ini.';
    el.standardChecklist.appendChild(p);
    return;
  }

  for (const std of filtered) {
    const label = document.createElement('label');
    label.className = 'check-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = std.no_inv;
    cb.checked = std.no_inv === 'SM 001';

    const wrap = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = `${std.no_inv} (${std.type_class})`;
    const sub = document.createElement('span');
    sub.className = 'check-sub';
    sub.textContent = `${std.nama_standar} · ${std.kapasitas}`;

    wrap.appendChild(title);
    wrap.appendChild(sub);
    label.appendChild(cb);
    label.appendChild(wrap);
    el.standardChecklist.appendChild(label);
  }
}

function renderReferenceCatalog(catalog) {
  const years = catalog?.years || [2025];
  const prevYear = el.refYearSelect.value;
  el.refYearSelect.replaceChildren();
  for (const y of years) {
    const opt = document.createElement('option');
    opt.value = String(y);
    opt.textContent = `STD Sertifikat ${y}`;
    el.refYearSelect.appendChild(opt);
  }
  if (prevYear && years.map(String).includes(prevYear)) {
    el.refYearSelect.value = prevYear;
  }
  renderStandardChecklist(Number(el.refYearSelect.value || years[0]));
}

function renderGenSummary(res) {
  if (!res || !res.summary) {
    el.genSummaryBox.classList.add('hidden');
    return;
  }
  const s = res.summary;
  el.genSummaryBox.replaceChildren();

  const header = document.createElement('div');
  header.innerHTML = `<strong>&#x2705; Sertifikat &amp; Pembukuan Selesai</strong> (${res.jobKey || '-'})`;
  el.genSummaryBox.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'summary-grid';
  const metrics = [
    ['Standar Aktif', res.standarNoInv || '-'],
    ['Titik Terhitung', `${s.pointsComputed} titik`],
    ['Max U95%', `${Number(s.maxU95Mg).toFixed(4)} mg`],
    ['Limit of Perf.', `${Number(s.limitOfPerformanceG).toFixed(6)} g`],
  ];
  for (const [k, v] of metrics) {
    const box = document.createElement('div');
    box.className = 'metric';
    const ml = document.createElement('div');
    ml.className = 'metric-label';
    ml.textContent = k;
    const mv = document.createElement('div');
    mv.className = 'metric-val';
    mv.textContent = v;
    box.appendChild(ml);
    box.appendChild(mv);
    grid.appendChild(box);
  }
  el.genSummaryBox.appendChild(grid);
  el.genSummaryBox.classList.remove('hidden');
}

async function detectAndInspect(forceUrl = null) {
  let url = forceUrl;
  if (!url) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    url = tab?.url || '';
  }

  const sheetId = extractSpreadsheetId(url);
  state.spreadsheetId = sheetId;

  if (!sheetId) {
    setDot('idle');
    el.sheetTitle.textContent = 'Bukan halaman Google Sheets';
    el.sheetIdText.textContent = 'Buka spreadsheet baru atau yang ada di Drive KALIBRASI';
    el.tabPills.replaceChildren();
    hideDiagnostic();
    el.emptyState.classList.remove('hidden');
    el.builderSteps.classList.add('hidden');
    return;
  }

  el.emptyState.classList.add('hidden');
  setDot('loading');
  el.sheetTitle.textContent = 'Memeriksa akses & tab sheet...';
  el.sheetIdText.textContent = sheetId;
  hideDiagnostic();

  try {
    const data = await inspectSheet(sheetId);
    if (!data.ok) {
      setDot('err');
      el.sheetTitle.textContent = 'Akses belum siap';
      el.tabPills.replaceChildren();
      el.builderSteps.classList.add('hidden');
      if (data.code === 'CREDENTIAL_SCOPE_MISSING') {
        showDiagnostic(
          'warn',
          data.message,
          data.requiredScopes || 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive',
          'Salin Scope'
        );
      } else {
        showDiagnostic(
          'err',
          data.message || 'Gagal memeriksa spreadsheet.',
          data.serviceAccountEmail || '',
          'Salin Email Service Account'
        );
      }
      addLog(data.message || 'Gagal inspect spreadsheet', 'err');
      return;
    }

    state.inspectData = data;
    setDot('ok');
    el.sheetTitle.textContent = data.title || 'Untitled Spreadsheet';
    el.sheetIdText.textContent = `ID: ${data.spreadsheetId}`;
    renderTabPills(data.status);
    renderTemplates(data.templates);
    renderReferenceCatalog(data.referenceCatalog);
    el.builderSteps.classList.remove('hidden');
    addLog(`Terhubung ke "${data.title}" (${data.sheets.length} tab).`, 'ok');
  } catch (err) {
    setDot('err');
    el.sheetTitle.textContent = 'Gagal menghubungi n8n';
    el.builderSteps.classList.add('hidden');
    showDiagnostic('err', `Error: ${err.message}`);
    addLog(`Koneksi n8n error: ${err.message}`, 'err');
  }
}

async function handleCreateWorksheet() {
  if (!state.spreadsheetId || state.busy) return;
  setBusy(true, el.btnCreateWorksheet, 'Membuat worksheet data...');
  hideDiagnostic();
  try {
    const res = await createWorksheet({
      spreadsheetId: state.spreadsheetId,
      templateId: el.templateSelect.value || 'timbangan_10_100g',
      overwrite: el.wsOverwrite.checked,
    });
    if (!res.ok) {
      showDiagnostic('warn', res.message || 'Gagal membuat worksheet data.');
      addLog(res.message || 'Gagal membuat worksheet data.', 'err');
    } else {
      addLog(res.message, 'ok');
      await detectAndInspect();
    }
  } catch (err) {
    showDiagnostic('err', `Error Step 1: ${err.message}`);
    addLog(`Step 1 error: ${err.message}`, 'err');
  } finally {
    setBusy(false, el.btnCreateWorksheet);
  }
}

async function handleCreateReference() {
  if (!state.spreadsheetId || state.busy) return;
  const checkedInvs = [...el.standardChecklist.querySelectorAll('input[type="checkbox"]:checked')].map((c) => c.value);
  if (checkedInvs.length === 0) {
    showDiagnostic('warn', 'Pilih minimal 1 standar massa terlebih dahulu.');
    return;
  }

  setBusy(true, el.btnCreateReference, 'Menarik Master Reference...');
  hideDiagnostic();
  try {
    const res = await createReference({
      spreadsheetId: state.spreadsheetId,
      year: Number(el.refYearSelect.value || 2025),
      standardInvs: checkedInvs,
      includeDriftYear: el.refIncludeDrift.checked,
      includeEnv: el.refIncludeEnv.checked,
      envLocation: el.refEnvSelect.value || 'INLAB',
      overwrite: true,
    });
    if (!res.ok) {
      showDiagnostic('warn', res.message || 'Gagal membuat tab Reference Data.');
      addLog(res.message || 'Gagal membuat Reference Data.', 'err');
    } else {
      addLog(res.message, 'ok');
      await detectAndInspect();
    }
  } catch (err) {
    showDiagnostic('err', `Error Step 2: ${err.message}`);
    addLog(`Step 2 error: ${err.message}`, 'err');
  } finally {
    setBusy(false, el.btnCreateReference);
  }
}

async function handleGenerateCert() {
  if (!state.spreadsheetId || state.busy) return;
  setBusy(true, el.btnGenerateCert, 'Menghitung U95% & membuat tab...');
  hideDiagnostic();
  el.genSummaryBox.classList.add('hidden');
  try {
    const res = await generateCertificate({
      spreadsheetId: state.spreadsheetId,
      envLocation: el.genEnvSelect.value || 'INLAB',
      overwrite: el.genOverwrite.checked,
    });
    if (!res.ok) {
      showDiagnostic('warn', res.message || 'Gagal generate analisa & sertifikat.');
      addLog(res.message || 'Gagal generate sertifikat.', 'err');
    } else {
      addLog(res.message, 'ok');
      renderGenSummary(res);
      await detectAndInspect();
    }
  } catch (err) {
    showDiagnostic('err', `Error Step 3: ${err.message}`);
    addLog(`Step 3 error: ${err.message}`, 'err');
  } finally {
    setBusy(false, el.btnGenerateCert);
  }
}

// Wire events
el.btnRefresh.addEventListener('click', () => detectAndInspect());
el.btnSettings.addEventListener('click', async () => {
  el.apiBaseInput.value = await getApiBase();
  el.settingsPanel.classList.toggle('hidden');
});
el.btnSaveSettings.addEventListener('click', async () => {
  const saved = await setApiBase(el.apiBaseInput.value);
  addLog(`Webhook Base URL disimpan: ${saved}`, 'info');
  el.settingsPanel.classList.add('hidden');
  detectAndInspect();
});
el.btnResetSettings.addEventListener('click', async () => {
  await setApiBase(DEFAULT_API_BASE);
  el.apiBaseInput.value = DEFAULT_API_BASE;
  addLog('Webhook Base URL dikembalikan ke default.', 'info');
});
el.refYearSelect.addEventListener('change', () => {
  renderStandardChecklist(Number(el.refYearSelect.value));
});
el.btnCreateWorksheet.addEventListener('click', handleCreateWorksheet);
el.btnCreateReference.addEventListener('click', handleCreateReference);
el.btnGenerateCert.addEventListener('click', handleGenerateCert);
el.btnClearLog.addEventListener('click', () => {
  el.activityLog.replaceChildren();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'TAB_CHANGED') {
    const nextId = extractSpreadsheetId(msg.url);
    if (nextId !== state.spreadsheetId) {
      el.genSummaryBox.classList.add('hidden');
      detectAndInspect(msg.url);
    }
  }
});

// Initial load
detectAndInspect();
