import {
  DEFAULT_API_BASE,
  AUDIT_REGISTER_URL,
  KALIBRASI_FOLDER_URL,
  MASTER_REF_URL,
  extractSpreadsheetId,
  getApiBase,
  setApiBase,
  getAuditRegisterUrl,
  inspectSheet,
  createWorksheet,
  createReference,
  generateCertificate,
  runPreAuditCheck,
} from './api.js';

const state = {
  spreadsheetId: null,
  inspectData: null,
  busy: false,
};

const el = {
  btnAuditRegister: document.getElementById('btnAuditRegister'),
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
  linkAuditRegisterEmpty: document.getElementById('linkAuditRegisterEmpty'),
  builderSteps: document.getElementById('builderSteps'),

  step1Done: document.getElementById('step1Done'),
  step2Done: document.getElementById('step2Done'),
  step3Done: document.getElementById('step3Done'),

  templateSelect: document.getElementById('templateSelect'),
  wsOverwrite: document.getElementById('wsOverwrite'),
  btnCreateWorksheet: document.getElementById('btnCreateWorksheet'),

  standardChecklist: document.getElementById('standardChecklist'),
  refOverwrite: document.getElementById('refOverwrite'),
  btnCreateReference: document.getElementById('btnCreateReference'),

  auditVerdictChip: document.getElementById('auditVerdictChip'),
  btnRunPreAudit: document.getElementById('btnRunPreAudit'),
  auditResultBox: document.getElementById('auditResultBox'),

  genEnvSelect: document.getElementById('genEnvSelect'),
  genOverwrite: document.getElementById('genOverwrite'),
  btnGenerateCert: document.getElementById('btnGenerateCert'),
  genSummaryBox: document.getElementById('genSummaryBox'),

  activityLog: document.getElementById('activityLog'),
  btnClearLog: document.getElementById('btnClearLog'),
};

el.linkKalibrasiFolder.href = KALIBRASI_FOLDER_URL;
el.linkMasterRef.href = MASTER_REF_URL;
el.btnAuditRegister.href = AUDIT_REGISTER_URL;
el.linkAuditRegisterEmpty.href = AUDIT_REGISTER_URL;

async function syncAuditRegisterLinks() {
  const url = await getAuditRegisterUrl();
  el.btnAuditRegister.href = url;
  el.linkAuditRegisterEmpty.href = url;
}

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
  const buttons = [
    el.btnCreateWorksheet,
    el.btnCreateReference,
    el.btnRunPreAudit,
    el.btnGenerateCert,
    el.btnRefresh,
  ];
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
    ['STD 2023', status.hasStd2023],
    ['STD 2025', status.hasStd2025],
    ['worksheet data', status.hasWorksheetData],
    ['ANALISA', status.hasAnalisa],
    ['koreksi suhu ruang', status.hasKoreksiRuang],
    ['cmc', status.hasCmc],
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
  el.step2Done.classList.toggle('hidden', !(status.hasStd2025 && status.hasStd2023 && status.hasKoreksiRuang));
  el.step3Done.classList.toggle('hidden', !(status.hasAnalisa && status.hasCmc && status.hasHal1 && status.hasHal2));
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

function renderReferenceCatalog(catalog) {
  const standards = (catalog?.standards || []).filter((s) => s.is_active);
  el.standardChecklist.replaceChildren();

  if (standards.length === 0) {
    const p = document.createElement('div');
    p.className = 'muted';
    p.textContent = 'Tidak ada standar aktif di Master Reference.';
    el.standardChecklist.appendChild(p);
    return;
  }

  for (const std of standards) {
    const row = document.createElement('div');
    row.className = 'check-row';
    const wrap = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = `${std.no_inv} (${std.type_class} · ${std.tahun_sertifikat})`;
    const sub = document.createElement('span');
    sub.className = 'check-sub';
    sub.textContent = `${std.nama_standar} · ${std.kapasitas}`;
    wrap.appendChild(title);
    wrap.appendChild(sub);
    row.appendChild(wrap);
    el.standardChecklist.appendChild(row);
  }
}

function renderPreAuditResult(res) {
  el.auditResultBox.replaceChildren();
  if (!res || !res.ok) {
    el.auditResultBox.classList.add('hidden');
    el.auditVerdictChip.classList.add('hidden');
    return;
  }

  const totalChecks = res.totalChecks ?? (res.checks || []).length;
  const passCount = res.passCount ?? 0;
  const issueCount = (res.failCount ?? 0) + (res.warnCount ?? 0);
  const allPass = issueCount === 0;
  const vKey = allPass ? 'pass' : 'reject';

  el.auditVerdictChip.textContent = allPass
    ? `LOLOS (${passCount}/${totalChecks})`
    : `${issueCount} Perlu Koreksi`;
  el.auditVerdictChip.className = `done-chip chip-${vKey}`;

  const banner = document.createElement('div');
  banner.className = `audit-banner verdict-${vKey}`;

  const top = document.createElement('div');
  top.className = 'audit-banner-top';
  const title = document.createElement('strong');
  title.textContent = allPass
    ? '✅ Pre-Audit LOLOS'
    : `⛔ ${issueCount} Temuan Perlu Dikoreksi`;
  const scoreEl = document.createElement('span');
  scoreEl.className = 'audit-score';
  scoreEl.textContent = allPass
    ? `${passCount} dari ${totalChecks} sesuai`
    : `${passCount} sesuai · ${issueCount} perlu koreksi`;
  top.appendChild(title);
  top.appendChild(scoreEl);

  const summary = document.createElement('div');
  summary.textContent = allPass
    ? `Seluruh ${totalChecks} pemeriksaan ISO/IEC 17025 & IK DAS MS01 sudah sesuai. Siap lanjut Step 3 (Generate Sertifikat & Pembukuan).`
    : `Terdapat ${issueCount} temuan yang perlu dikoreksi di tab "worksheet data" sebelum menerbitkan sertifikat.`;
  banner.appendChild(top);
  banner.appendChild(summary);
  el.auditResultBox.appendChild(banner);

  const list = document.createElement('div');
  list.className = 'audit-check-list';
  for (const chk of res.checks || []) {
    const item = document.createElement('div');
    item.className = 'audit-check-item';

    const head = document.createElement('div');
    head.className = 'audit-check-head';

    const left = document.createElement('div');
    const clause = document.createElement('span');
    clause.className = 'audit-clause';
    clause.textContent = chk.clause || '';
    const chkTitle = document.createElement('div');
    chkTitle.className = 'audit-check-title';
    chkTitle.textContent = chk.title || '';
    left.appendChild(clause);
    left.appendChild(chkTitle);

    const isPass = String(chk.status || '').toUpperCase() === 'PASS';
    const badge = document.createElement('span');
    badge.className = `audit-badge ${isPass ? 'badge-pass' : 'badge-fail'}`;
    badge.textContent = isPass ? 'SESUAI' : 'PERLU KOREKSI';

    head.appendChild(left);
    head.appendChild(badge);
    item.appendChild(head);

    if (chk.detail) {
      const detail = document.createElement('div');
      detail.className = 'audit-detail';
      detail.textContent = chk.detail;
      item.appendChild(detail);
    }
    if (chk.hint) {
      const hint = document.createElement('div');
      hint.className = 'audit-hint';
      hint.textContent = `Saran: ${chk.hint}`;
      item.appendChild(hint);
    }
    list.appendChild(item);
  }

  el.auditResultBox.appendChild(list);
  el.auditResultBox.classList.remove('hidden');
}

async function handlePreAuditCheck() {
  if (!state.spreadsheetId || state.busy) return;
  setBusy(true, el.btnRunPreAudit, 'Menjalankan 8 cek ISO 17025...');
  hideDiagnostic();
  try {
    const res = await runPreAuditCheck({
      spreadsheetId: state.spreadsheetId,
      envLocation: el.genEnvSelect.value || 'INLAB',
    });
    if (!res.ok) {
      showDiagnostic('warn', res.message || 'Gagal menjalankan Pre-Audit Check.');
      addLog(res.message || 'Pre-Audit gagal.', 'err');
      el.auditResultBox.classList.add('hidden');
      el.auditVerdictChip.classList.add('hidden');
    } else {
      renderPreAuditResult(res);
      const issueCount = (res.failCount ?? 0) + (res.warnCount ?? 0);
      const totalChecks = res.totalChecks ?? (res.checks || []).length;
      const logType = issueCount === 0 ? 'ok' : 'err';
      addLog(
        issueCount === 0
          ? `Pre-Audit KAN: LOLOS (${res.passCount}/${totalChecks} sesuai).`
          : `Pre-Audit KAN: ${issueCount} temuan perlu dikoreksi (${res.passCount}/${totalChecks} sesuai).`,
        logType
      );
    }
  } catch (err) {
    showDiagnostic('err', `Error Pre-Audit: ${err.message}`);
    addLog(`Pre-Audit error: ${err.message}`, 'err');
  } finally {
    setBusy(false, el.btnRunPreAudit);
  }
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
  setBusy(true, el.btnCreateReference, 'Membuat STD 2023/2025 & koreksi ruang...');
  hideDiagnostic();
  try {
    const res = await createReference({
      spreadsheetId: state.spreadsheetId,
      overwrite: el.refOverwrite.checked,
    });
    if (!res.ok) {
      showDiagnostic('warn', res.message || 'Gagal membuat tab referensi.');
      addLog(res.message || 'Gagal membuat tab referensi.', 'err');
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
  await syncAuditRegisterLinks();
  addLog(`Webhook Base URL disimpan: ${saved}`, 'info');
  el.settingsPanel.classList.add('hidden');
  detectAndInspect();
});
el.btnResetSettings.addEventListener('click', async () => {
  await setApiBase(DEFAULT_API_BASE);
  await syncAuditRegisterLinks();
  el.apiBaseInput.value = DEFAULT_API_BASE;
  addLog('Webhook Base URL dikembalikan ke default.', 'info');
});
el.btnCreateWorksheet.addEventListener('click', handleCreateWorksheet);
el.btnCreateReference.addEventListener('click', handleCreateReference);
el.btnRunPreAudit.addEventListener('click', handlePreAuditCheck);
el.btnGenerateCert.addEventListener('click', handleGenerateCert);
el.btnClearLog.addEventListener('click', () => {
  el.activityLog.replaceChildren();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'TAB_CHANGED') {
    const nextId = extractSpreadsheetId(msg.url);
    if (nextId !== state.spreadsheetId) {
      el.genSummaryBox.classList.add('hidden');
      el.auditResultBox.classList.add('hidden');
      el.auditVerdictChip.classList.add('hidden');
      detectAndInspect(msg.url);
    }
  }
});

// Initial load
syncAuditRegisterLinks();
detectAndInspect();
