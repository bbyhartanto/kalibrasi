import {
  DEFAULT_API_BASE,
  PROD_API_BASE,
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
  publishQaCertificate,
  notifyManagerTechSubmitted,
  notifyTechnicianRevision,
} from './api.js';
import {
  DAS_WEB_URL,
  ROLE_META,
  signInWithPassword,
  getValidSession,
  signOut,
  fetchExtensionContext,
  updateTechnicianJobStage,
  submitQaReview,
  verifyActiveWorksheet,
} from './supabaseAuth.js';

const WORKBENCH_ROLES = ['SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR', 'TECHNICIAN'];
const QA_ROLES = ['SUPER_ADMIN', 'QUALITY_MANAGER', 'SUPERVISOR'];

const state = {
  session: null,
  profile: null,
  myJobs: [],
  qaJobs: [],
  activePage: null,
  activeJobId: null,
  spreadsheetId: null,
  inspectData: null,
  guardrail: null,
  busy: false,
};

const el = {
  btnAuditRegister: document.getElementById('btnAuditRegister'),
  btnRefresh: document.getElementById('btnRefresh'),
  btnSettings: document.getElementById('btnSettings'),
  settingsPanel: document.getElementById('settingsPanel'),
  apiBaseInput: document.getElementById('apiBaseInput'),
  btnPresetLocal: document.getElementById('btnPresetLocal'),
  btnPresetProd: document.getElementById('btnPresetProd'),
  btnSaveSettings: document.getElementById('btnSaveSettings'),
  btnCloseSettings: document.getElementById('btnCloseSettings'),

  authView: document.getElementById('authView'),
  authErrorBox: document.getElementById('authErrorBox'),
  loginForm: document.getElementById('loginForm'),
  loginEmail: document.getElementById('loginEmail'),
  loginPassword: document.getElementById('loginPassword'),
  btnTogglePassword: document.getElementById('btnTogglePassword'),
  btnLoginSubmit: document.getElementById('btnLoginSubmit'),

  appView: document.getElementById('appView'),
  userFullName: document.getElementById('userFullName'),
  userRoleBadge: document.getElementById('userRoleBadge'),
  blindModeBadge: document.getElementById('blindModeBadge'),
  btnLogout: document.getElementById('btnLogout'),

  roleTabs: document.getElementById('roleTabs'),
  tabTickets: document.getElementById('tabTickets'),
  tabTicketsCount: document.getElementById('tabTicketsCount'),
  tabQa: document.getElementById('tabQa'),
  tabQaCount: document.getElementById('tabQaCount'),
  tabWorkbench: document.getElementById('tabWorkbench'),

  pageTickets: document.getElementById('pageTickets'),
  btnReloadTickets: document.getElementById('btnReloadTickets'),
  ticketsList: document.getElementById('ticketsList'),

  pageQa: document.getElementById('pageQa'),
  btnReloadQa: document.getElementById('btnReloadQa'),
  qaList: document.getElementById('qaList'),

  pagePortal: document.getElementById('pagePortal'),
  portalTitle: document.getElementById('portalTitle'),
  portalDesc: document.getElementById('portalDesc'),
  btnOpenDespatchWeb: document.getElementById('btnOpenDespatchWeb'),
  btnOpenOrdersWeb: document.getElementById('btnOpenOrdersWeb'),

  pageWorkbench: document.getElementById('pageWorkbench'),
  guardrailBanner: document.getElementById('guardrailBanner'),
  activeJobCard: document.getElementById('activeJobCard'),
  activeJobTitle: document.getElementById('activeJobTitle'),
  activeJobMeta: document.getElementById('activeJobMeta'),
  btnUnlinkActiveJob: document.getElementById('btnUnlinkActiveJob'),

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
  btnSubmitForQa: document.getElementById('btnSubmitForQa'),

  activityLog: document.getElementById('activityLog'),
  btnClearLog: document.getElementById('btnClearLog'),
};

el.linkKalibrasiFolder.href = KALIBRASI_FOLDER_URL;
el.linkMasterRef.href = MASTER_REF_URL;
el.btnAuditRegister.href = AUDIT_REGISTER_URL;
el.linkAuditRegisterEmpty.href = AUDIT_REGISTER_URL;
el.btnOpenDespatchWeb.href = `${DAS_WEB_URL}/despatch`;
el.btnOpenOrdersWeb.href = `${DAS_WEB_URL}/orders`;

function addLog(message, type = 'info') {
  const li = document.createElement('li');
  li.className = `log-item log-${type}`;
  const time = new Date().toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  li.textContent = `[${time}] ${message}`;
  el.activityLog.prepend(li);
}

function daysUntilTarget(targetDate) {
  if (!targetDate) return null;
  const target = new Date(String(targetDate).slice(0, 10) + 'T00:00:00');
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function countdownMeta(targetDate) {
  const d = daysUntilTarget(targetDate);
  if (d === null) return { label: 'Tanpa target', cls: 'chip' };
  if (d < 0) return { label: `Terlambat ${Math.abs(d)}h`, cls: 'chip chip-err' };
  if (d === 0) return { label: 'Target hari ini', cls: 'chip chip-err' };
  if (d <= 2) return { label: `${d} hari lagi`, cls: 'chip chip-warn' };
  return { label: `${d} hari lagi`, cls: 'chip chip-ok' };
}

const MONTHS_ID_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'];

function formatDateId(iso) {
  if (!iso) return '-';
  const raw = String(iso).trim();
  if (!raw || raw === '-') return '-';
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${day} ${MONTHS_ID_SHORT[month - 1]} ${year}`;
    }
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return `${d.getDate()} ${MONTHS_ID_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

function stageChipClass(stage) {
  if (stage === 'CERT_APPROVED' || stage === 'PRE_AUDIT_PASSED') return 'chip chip-ok';
  if (stage === 'REVISION_REQUIRED') return 'chip chip-err';
  if (stage === 'SUBMITTED_FOR_QA') return 'chip chip-cyan';
  return 'chip chip-warn';
}

async function syncAuditRegisterLinks() {
  const url = await getAuditRegisterUrl();
  el.btnAuditRegister.href = url;
  el.linkAuditRegisterEmpty.href = url;
}

function setDot(mode) {
  el.connectionDot.className = `dot dot-${mode}`;
}

function isWriteLockedByGuardrail() {
  if (!state.guardrail) return false;
  return state.guardrail.allow_write === false;
}

function isSubmitLockedByGuardrail() {
  if (!state.guardrail) return false;
  return state.guardrail.allow_submit === false;
}

function applyGuardrailLocks() {
  const writeLocked = state.busy || isWriteLockedByGuardrail();
  const submitLocked = state.busy || isSubmitLockedByGuardrail();

  if (el.btnCreateWorksheet) el.btnCreateWorksheet.disabled = writeLocked;
  if (el.btnCreateReference) el.btnCreateReference.disabled = writeLocked;
  if (el.btnRunPreAudit) el.btnRunPreAudit.disabled = writeLocked;
  if (el.btnGenerateCert) el.btnGenerateCert.disabled = writeLocked;
  if (el.btnSubmitForQa) el.btnSubmitForQa.disabled = submitLocked;
  if (el.btnRefresh) el.btnRefresh.disabled = state.busy;

  if (el.builderSteps) {
    el.builderSteps.classList.toggle('steps-locked', isWriteLockedByGuardrail());
  }
}

function hideGuardrailBanner() {
  state.guardrail = null;
  if (el.guardrailBanner) {
    el.guardrailBanner.classList.add('hidden');
    el.guardrailBanner.replaceChildren();
  }
  applyGuardrailLocks();
}

function renderGuardrailBanner(res) {
  if (!el.guardrailBanner) return;
  if (!res) {
    hideGuardrailBanner();
    return;
  }

  state.guardrail = res;
  const verdict = res.verdict || 'UNCONTROLLED_COPY';

  const metaByVerdict = {
    VERIFIED_ACTIVE: {
      cls: 'guardrail-verified',
      title: '✓ Worksheet Resmi Terverifikasi',
      badge: 'VERIFIED §7.5',
    },
    UNCONTROLLED_COPY: {
      cls: 'guardrail-uncontrolled',
      title: '⛔ Duplikat / Uncontrolled Copy Terdeteksi',
      badge: 'DIBLOKIR §8.3',
    },
    SUPERSEDED_OR_LOCKED: {
      cls: 'guardrail-locked',
      title: '🔒 Rekaman Terkunci / Versi Usang (Read-Only)',
      badge: 'LOCKED ALCOA+',
    },
    WRONG_TECHNICIAN: {
      cls: 'guardrail-wrong',
      title: '⚠ Bukan Tugas Akun Ini',
      badge: 'RESTRICTED §6.2',
    },
    CHECKING: {
      cls: 'guardrail-checking',
      title: 'Memverifikasi identitas Sheet di Audit Ledger...',
      badge: 'CHECKING',
    },
  };

  const meta = metaByVerdict[verdict] || metaByVerdict.UNCONTROLLED_COPY;
  el.guardrailBanner.className = `card guardrail-card ${meta.cls}`;
  el.guardrailBanner.replaceChildren();

  const head = document.createElement('div');
  head.className = 'guardrail-head';

  const titleEl = document.createElement('div');
  titleEl.className = 'guardrail-title';
  titleEl.textContent = meta.title;

  const badgeEl = document.createElement('span');
  badgeEl.className = 'guardrail-badge';
  badgeEl.textContent = meta.badge;

  head.appendChild(titleEl);
  head.appendChild(badgeEl);
  el.guardrailBanner.appendChild(head);

  if (res.reason) {
    const reasonEl = document.createElement('div');
    reasonEl.className = 'guardrail-reason';
    reasonEl.textContent = res.reason;
    el.guardrailBanner.appendChild(reasonEl);
  }

  const actions = document.createElement('div');
  actions.className = 'guardrail-actions';

  if (verdict === 'SUPERSEDED_OR_LOCKED' && res.official_spreadsheet_id) {
    const btnOfficial = document.createElement('button');
    btnOfficial.type = 'button';
    btnOfficial.className = 'btn btn-primary btn-sm';
    btnOfficial.textContent = '📄 Buka Sheet Resmi Terbaru';
    btnOfficial.addEventListener('click', async () => {
      await chrome.tabs.create({
        url: `https://docs.google.com/spreadsheets/d/${res.official_spreadsheet_id}/edit`,
      });
    });
    actions.appendChild(btnOfficial);
  }

  if (verdict === 'UNCONTROLLED_COPY') {
    const suggested = Array.isArray(res.suggested_jobs) ? res.suggested_jobs : [];
    for (const s of suggested.slice(0, 2)) {
      if (!s.worksheet_spreadsheet_id) continue;
      const btnOpen = document.createElement('button');
      btnOpen.type = 'button';
      btnOpen.className = 'btn btn-primary btn-sm';
      btnOpen.textContent = `📄 Buka Resmi: ${s.no_order} #${s.sheet_row_number}`;
      btnOpen.addEventListener('click', async () => {
        state.activeJobId = s.id;
        await chrome.tabs.create({
          url: `https://docs.google.com/spreadsheets/d/${s.worksheet_spreadsheet_id}/edit`,
        });
      });
      actions.appendChild(btnOpen);
    }

    if (state.profile?.role === 'TECHNICIAN') {
      const btnTickets = document.createElement('button');
      btnTickets.type = 'button';
      btnTickets.className = 'btn btn-secondary btn-sm';
      btnTickets.textContent = '← Kembali ke Tiket Saya';
      btnTickets.addEventListener('click', () => setActivePage('tickets'));
      actions.appendChild(btnTickets);
    }
  }

  if (actions.childNodes.length > 0) {
    el.guardrailBanner.appendChild(actions);
  }

  el.guardrailBanner.classList.remove('hidden');
  applyGuardrailLocks();
}

function setBusy(isBusy, activeBtn = null, loadingLabel = '') {
  state.busy = isBusy;
  applyGuardrailLocks();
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
    btn.type = 'button';
    btn.className = 'btn btn-secondary btn-sm';
    btn.textContent = copyLabel || 'Salin';
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(copyValue);
      btn.textContent = 'Tersalin!';
      setTimeout(() => {
        btn.textContent = copyLabel || 'Salin';
      }, 1500);
    });
    el.diagnosticBox.appendChild(btn);
  }
  el.diagnosticBox.classList.remove('hidden');
}

function hideDiagnostic() {
  el.diagnosticBox.classList.add('hidden');
  el.diagnosticBox.replaceChildren();
}

function showAuthError(msg) {
  if (!msg) {
    el.authErrorBox.classList.add('hidden');
    el.authErrorBox.textContent = '';
    return;
  }
  el.authErrorBox.textContent = msg;
  el.authErrorBox.classList.remove('hidden');
}

function getAllTrackedJobs() {
  return [...state.myJobs, ...state.qaJobs];
}

function findActiveJob() {
  if (state.activeJobId) {
    const found = getAllTrackedJobs().find((j) => j.id === state.activeJobId);
    if (found) return found;
  }
  if (state.spreadsheetId) {
    const bySheet = getAllTrackedJobs().find(
      (j) => j.worksheet_spreadsheet_id === state.spreadsheetId
    );
    if (bySheet) return bySheet;
  }
  return null;
}

function renderActiveJobStrip() {
  const job = findActiveJob();
  if (!job) {
    el.activeJobCard.classList.add('hidden');
    return;
  }
  state.activeJobId = job.id;
  el.activeJobTitle.textContent = `${job.instrument_name} (${job.ik_code || '-'})`;
  el.activeJobMeta.textContent = `${job.no_order} · ${job.owner_display} · Stage: ${job.ledger_stage} · Target: ${formatDateId(job.target_date)}`;
  el.activeJobCard.classList.remove('hidden');
}

function setActivePage(page) {
  state.activePage = page;
  el.pageTickets.classList.toggle('hidden', page !== 'tickets');
  el.pageQa.classList.toggle('hidden', page !== 'qa');
  el.pageWorkbench.classList.toggle('hidden', page !== 'workbench');
  el.pagePortal.classList.toggle('hidden', page !== 'portal');

  el.tabTickets.classList.toggle('active', page === 'tickets');
  el.tabQa.classList.toggle('active', page === 'qa');
  el.tabWorkbench.classList.toggle('active', page === 'workbench');

  if (page === 'workbench') {
    renderActiveJobStrip();
    void detectAndInspect();
  }
}

function configureRoleLayout() {
  const profile = state.profile;
  if (!profile) return;

  const role = profile.role;
  const meta = ROLE_META[role] || { label: role, cls: 'role-sky' };
  el.userFullName.textContent = `${profile.full_name} (${profile.email})`;
  el.userRoleBadge.textContent = meta.label;
  el.userRoleBadge.className = `role-badge ${meta.cls}`;
  el.blindModeBadge.classList.toggle('hidden', role !== 'TECHNICIAN');

  const isTech = role === 'TECHNICIAN';
  const isQa = QA_ROLES.includes(role);
  const canWorkbench = WORKBENCH_ROLES.includes(role);

  el.btnAuditRegister.classList.toggle('hidden', !isQa);
  el.linkAuditRegisterEmpty.classList.toggle('hidden', !isQa);
  el.btnRefresh.classList.remove('hidden');

  el.tabTickets.classList.toggle('hidden', !isTech);
  el.tabQa.classList.toggle('hidden', !isQa);
  el.tabWorkbench.classList.toggle('hidden', !canWorkbench);
  el.roleTabs.classList.toggle('hidden', !canWorkbench);

  el.tabTicketsCount.textContent = String(state.myJobs.length);
  el.tabQaCount.textContent = String(state.qaJobs.length);

  if (!canWorkbench) {
    el.portalTitle.textContent = `Halo, ${profile.full_name}`;
    el.portalDesc.textContent = `Akun Anda memiliki role ${meta.label}. Workbench Google Sheets dikhususkan untuk Teknisi, Penyelia, dan Manager Mutu (ISO/IEC 17025 §6.2). Silakan lanjutkan pekerjaan di Dashboard Web.`;
    el.btnOpenDespatchWeb.classList.toggle('hidden', !(profile.can_despatch || role === 'DESPATCHMENT'));
    setActivePage('portal');
    return;
  }

  if (!state.activePage || state.activePage === 'portal') {
    if (isTech) {
      setActivePage('tickets');
    } else if (isQa && state.qaJobs.length > 0) {
      setActivePage('qa');
    } else {
      setActivePage('workbench');
    }
  } else {
    setActivePage(state.activePage);
  }
}

function renderTechnicianTickets() {
  el.ticketsList.replaceChildren();
  el.tabTicketsCount.textContent = String(state.myJobs.length);

  if (state.myJobs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'card empty-state';
    empty.innerHTML =
      '<div class="empty-title">Belum ada tiket kerja aktif</div><p class="muted">Tiket yang di-despatch oleh Manager Teknik di <strong>das.tempa.dev/despatch</strong> otomatis muncul di sini dalam Mode Blind (§4.1).</p>';
    el.ticketsList.appendChild(empty);
    return;
  }

  for (const job of state.myJobs) {
    const card = document.createElement('article');
    card.className = `job-card ${state.activeJobId === job.id ? 'job-card-active' : ''}`;

    const top = document.createElement('div');
    top.className = 'job-card-top';

    const chips = document.createElement('div');
    chips.className = 'job-chips';

    const scopeChip = document.createElement('span');
    scopeChip.className = 'chip chip-dark';
    scopeChip.textContent = job.lingkup_code || '-';
    chips.appendChild(scopeChip);

    if (job.ik_code) {
      const ikChip = document.createElement('span');
      ikChip.className = 'chip chip-cyan';
      ikChip.textContent = job.ik_code;
      chips.appendChild(ikChip);
    }

    const stageChip = document.createElement('span');
    stageChip.className = stageChipClass(job.ledger_stage);
    stageChip.textContent = job.ledger_stage;
    chips.appendChild(stageChip);

    const cd = countdownMeta(job.target_date);
    const cdChip = document.createElement('span');
    cdChip.className = cd.cls;
    cdChip.textContent = cd.label;

    top.appendChild(chips);
    top.appendChild(cdChip);
    card.appendChild(top);

    const title = document.createElement('div');
    title.className = 'job-title';
    title.textContent = job.instrument_name;
    card.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'job-meta';

    const blindRow = document.createElement('span');
    blindRow.className = 'job-owner-blind';
    blindRow.textContent = `Pemilik: ${job.owner_display}`;
    meta.appendChild(blindRow);

    const infoRow = document.createElement('div');
    infoRow.textContent = `${job.no_order} · ${job.location || 'INLAB'} · Target: ${formatDateId(job.target_date)}`;
    meta.appendChild(infoRow);
    card.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'job-actions';

    if (job.worksheet_spreadsheet_id) {
      const btnOpen = document.createElement('button');
      btnOpen.type = 'button';
      btnOpen.className = 'btn btn-primary';
      btnOpen.textContent = 'Buka Sheet & Kerja';
      btnOpen.addEventListener('click', async () => {
        state.activeJobId = job.id;
        await chrome.tabs.create({
          url: `https://docs.google.com/spreadsheets/d/${job.worksheet_spreadsheet_id}/edit`,
        });
        setActivePage('workbench');
      });
      actions.appendChild(btnOpen);
    } else {
      const btnLink = document.createElement('button');
      btnLink.type = 'button';
      btnLink.className = 'btn btn-primary';
      btnLink.textContent = 'Mulai & Kaitkan Sheet';
      btnLink.addEventListener('click', async () => {
        await handleStartAndLinkJob(job);
      });
      actions.appendChild(btnLink);
    }

    if (['IN_PROGRESS', 'PRE_AUDIT_PASSED', 'REVISION_REQUIRED', 'ASSIGNED'].includes(job.ledger_stage)) {
      const btnSubmit = document.createElement('button');
      btnSubmit.type = 'button';
      btnSubmit.className = 'btn btn-emerald';
      btnSubmit.textContent = '✓ Selesai & Email MT';
      btnSubmit.addEventListener('click', async () => {
        btnSubmit.disabled = true;
        btnSubmit.textContent = 'Mengirim...';
        try {
          await handleSubmitJobToQa(job);
        } finally {
          btnSubmit.disabled = false;
          btnSubmit.textContent = '✓ Selesai & Email MT';
        }
      });
      actions.appendChild(btnSubmit);
    }

    card.appendChild(actions);
    el.ticketsList.appendChild(card);
  }
}

function renderQaQueue() {
  el.qaList.replaceChildren();
  el.tabQaCount.textContent = String(state.qaJobs.length);

  if (state.qaJobs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'card empty-state';
    empty.innerHTML =
      '<div class="empty-title">Belum ada pekerjaan di antrian QA</div><p class="muted">Pekerjaan yang di-despatch atau di-submit teknisi akan muncul di sini untuk verifikasi Manager Mutu / Penyelia.</p>';
    el.qaList.appendChild(empty);
    return;
  }

  for (const job of state.qaJobs) {
    const card = document.createElement('article');
    card.className = 'job-card';

    const top = document.createElement('div');
    top.className = 'job-card-top';

    const chips = document.createElement('div');
    chips.className = 'job-chips';

    const stageChip = document.createElement('span');
    stageChip.className = stageChipClass(job.ledger_stage);
    stageChip.textContent = job.ledger_stage;
    chips.appendChild(stageChip);

    if (job.ik_code) {
      const ikChip = document.createElement('span');
      ikChip.className = 'chip chip-cyan';
      ikChip.textContent = job.ik_code;
      chips.appendChild(ikChip);
    }

    const cd = countdownMeta(job.target_date);
    const cdChip = document.createElement('span');
    cdChip.className = cd.cls;
    cdChip.textContent = cd.label;

    top.appendChild(chips);
    top.appendChild(cdChip);
    card.appendChild(top);

    const title = document.createElement('div');
    title.className = 'job-title';
    title.textContent = job.instrument_name;
    card.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'job-meta';
    meta.innerHTML = '';
    const line1 = document.createElement('div');
    line1.textContent = `Pemilik: ${job.owner_display}`;
    const line2 = document.createElement('div');
    line2.textContent = `${job.no_order}${job.cert_no ? ` · Sert: ${job.cert_no}` : ''} · Teknisi: ${job.assigned_technician_name || '-'} · Target: ${formatDateId(job.target_date)}`;
    meta.appendChild(line1);
    meta.appendChild(line2);
    if (job.final_pdf_sha256) {
      const line3 = document.createElement('div');
      line3.className = 'job-owner-blind';
      line3.textContent = `PDF SHA-256: ${String(job.final_pdf_sha256).slice(0, 16)}…`;
      meta.appendChild(line3);
    }
    card.appendChild(meta);

    const notesInput = document.createElement('input');
    notesInput.type = 'text';
    notesInput.className = 'qa-notes-input';
    notesInput.placeholder = 'Catatan QA (WAJIB diisi jika memilih Revisi — §7.10)...';

    const notesErr = document.createElement('div');
    notesErr.className = 'qa-notes-err-msg hidden';

    notesInput.addEventListener('input', () => {
      if (notesInput.value.trim()) {
        notesInput.classList.remove('qa-notes-error');
        notesErr.classList.add('hidden');
        notesErr.textContent = '';
      }
    });

    const actions = document.createElement('div');
    actions.className = 'job-actions';

    if (job.final_pdf_url) {
      const linkPdf = document.createElement('a');
      linkPdf.href = job.final_pdf_url;
      linkPdf.target = '_blank';
      linkPdf.rel = 'noreferrer';
      linkPdf.className = 'btn btn-emerald';
      linkPdf.textContent = '📄 Buka Sertifikat PDF ↗';
      actions.appendChild(linkPdf);
    } else if (job.ledger_stage === 'CERT_APPROVED') {
      const btnPub = document.createElement('button');
      btnPub.type = 'button';
      btnPub.className = 'btn btn-indigo';
      btnPub.textContent = '📄 Terbitkan PDF Final';
      btnPub.addEventListener('click', async () => {
        btnPub.disabled = true;
        btnPub.textContent = 'Menerbitkan PDF...';
        try {
          await handlePublishFinalPdf(job);
        } finally {
          btnPub.disabled = false;
        }
      });
      actions.appendChild(btnPub);
    }

    if (job.worksheet_spreadsheet_id) {
      const btnOpen = document.createElement('button');
      btnOpen.type = 'button';
      btnOpen.className = 'btn btn-secondary';
      btnOpen.textContent = 'Buka Sheet';
      btnOpen.addEventListener('click', async () => {
        state.activeJobId = job.id;
        await chrome.tabs.create({
          url: `https://docs.google.com/spreadsheets/d/${job.worksheet_spreadsheet_id}/edit`,
        });
        setActivePage('workbench');
      });
      actions.appendChild(btnOpen);
    }

    if (job.ledger_stage !== 'CERT_APPROVED') {
      const btnApprove = document.createElement('button');
      btnApprove.type = 'button';
      btnApprove.className = 'btn btn-emerald';
      btnApprove.textContent = '✓ Approve & PDF (§7.8)';
      btnApprove.addEventListener('click', async () => {
        btnApprove.disabled = true;
        btnApprove.textContent = 'Memproses...';
        try {
          await handleQaDecision(job, 'APPROVE', notesInput.value);
        } finally {
          btnApprove.disabled = false;
          btnApprove.textContent = '✓ Approve & PDF (§7.8)';
        }
      });

      const btnRev = document.createElement('button');
      btnRev.type = 'button';
      btnRev.className = 'btn btn-ghost';
      btnRev.textContent = '↩ Revisi & Email';
      btnRev.addEventListener('click', async () => {
        const trimmed = notesInput.value.trim();
        if (!trimmed) {
          notesInput.classList.add('qa-notes-error');
          notesErr.textContent = '⚠ Alasan revisi wajib diisi sebelum dikirim ke teknisi (§7.10).';
          notesErr.classList.remove('hidden');
          notesInput.focus();
          addLog('⚠ Alasan revisi wajib diisi sebelum mengirim permintaan revisi (§7.10).', 'err');
          return;
        }
        btnRev.disabled = true;
        btnRev.textContent = 'Mengirim revisi...';
        try {
          await handleQaDecision(job, 'REVISION', trimmed);
        } finally {
          btnRev.disabled = false;
          btnRev.textContent = '↩ Revisi & Email';
        }
      });

      card.appendChild(notesInput);
      card.appendChild(notesErr);
      actions.appendChild(btnApprove);
      actions.appendChild(btnRev);
    }

    card.appendChild(actions);
    el.qaList.appendChild(card);
  }
}

async function handleStartAndLinkJob(job) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentSheetId = extractSpreadsheetId(tab?.url || '');
    const res = await updateTechnicianJobStage(job.id, 'IN_PROGRESS', currentSheetId);
    state.activeJobId = job.id;
    addLog(
      `Job "${job.instrument_name}" -> IN_PROGRESS${currentSheetId ? ` (tertaut Sheet ${currentSheetId.slice(0, 8)}…)` : ''} · Audit #${res.audit_event_id}`,
      'ok'
    );
    await loadExtensionContext();
    setActivePage('workbench');
  } catch (err) {
    addLog(`Gagal memulai job: ${err.message}`, 'err');
  }
}

async function handleSubmitJobToQa(job) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentSheetId = job.worksheet_spreadsheet_id || extractSpreadsheetId(tab?.url || '');
    const res = await updateTechnicianJobStage(job.id, 'SUBMITTED_FOR_QA', currentSheetId);
    addLog(
      `✓ "${job.instrument_name}" ditandai SELESAI (SUBMITTED_FOR_QA) · Audit #${res.audit_event_id}. Mengirim email ke Manager Teknik...`,
      'ok'
    );
    try {
      const mail = await notifyManagerTechSubmitted({ itemId: job.id });
      if (mail?.emailSent) {
        addLog(`📧 Email notifikasi approval terkirim ke ${mail.emailTo} (${mail.managerName || 'Manager Teknik'}).`, 'ok');
      } else {
        addLog(`ℹ Notifikasi email dilewati: ${mail?.message || mail?.error || 'tidak ada email real'}`, 'info');
      }
    } catch (mailErr) {
      addLog(`⚠ Status SELESAI tersimpan, tetapi kirim email ke MT gagal: ${mailErr.message}`, 'err');
    }
    await loadExtensionContext();
  } catch (err) {
    addLog(`Gagal menandai selesai: ${err.message}`, 'err');
  }
}

async function handlePublishFinalPdf(job) {
  try {
    addLog(
      `Mencabut akses teknisi, Late-Binding Pemilik & ekspor PDF final untuk "${job.instrument_name}"...`,
      'info'
    );
    const pub = await publishQaCertificate({ itemId: job.id });
    if (!pub.ok) {
      addLog(`Gagal menerbitkan PDF final: ${pub.message || 'error tidak diketahui'}`, 'err');
      return;
    }
    const revokeNote = pub.revokedEmail ? ` · Akses ${pub.revokedEmail} dicabut` : '';
    const hashNote = pub.sha256Hash ? ` · SHA-256: ${String(pub.sha256Hash).slice(0, 12)}…` : '';
    addLog(
      `✓ Sertifikat PDF Final terbit (${pub.certNo || job.no_order})${revokeNote}${hashNote} · Audit #${pub.auditEventId ?? '-'}`,
      'ok'
    );
    await loadExtensionContext();
  } catch (err) {
    addLog(`Gagal publish PDF via n8n: ${err.message}`, 'err');
  }
}

async function handleQaDecision(job, decision, notes) {
  try {
    const trimmedNotes = (notes || '').trim();
    if (decision === 'REVISION' && !trimmedNotes) {
      addLog('⚠ Alasan revisi wajib diisi sebelum mengirim permintaan revisi (§7.10).', 'err');
      return;
    }
    const res = await submitQaReview(job.id, decision, trimmedNotes || null);
    addLog(
      decision === 'APPROVE'
        ? `✓ Sertifikat "${job.instrument_name}" APPROVED (${res.cert_no || '-'}, §7.8) · Audit #${res.audit_event_id}`
        : `↩ "${job.instrument_name}" dikembalikan untuk REVISI · Audit #${res.audit_event_id}. Mengirim email catatan revisi ke teknisi...`,
      decision === 'APPROVE' ? 'ok' : 'info'
    );
    if (decision === 'APPROVE' && job.worksheet_spreadsheet_id) {
      await handlePublishFinalPdf(job);
    } else if (decision === 'REVISION') {
      try {
        const mail = await notifyTechnicianRevision({
          itemId: job.id,
          notes: trimmedNotes,
          reviewerName: res.reviewer_name || state.profile?.full_name || '',
        });
        if (mail?.emailSent) {
          addLog(`📧 Email catatan revisi terkirim ke ${mail.emailTo} (${mail.technicianName || 'Teknisi'}).`, 'ok');
        } else {
          addLog(`ℹ Email revisi dilewati: ${mail?.message || 'tidak ada email teknisi'}`, 'info');
        }
      } catch (mailErr) {
        addLog(`⚠ Status REVISI tersimpan, tetapi kirim email teknisi gagal: ${mailErr.message}`, 'err');
      }
      await loadExtensionContext();
    } else {
      await loadExtensionContext();
    }
  } catch (err) {
    addLog(`QA Review ditolak: ${err.message}`, 'err');
  }
}

async function loadExtensionContext() {
  const ctx = await fetchExtensionContext();
  state.profile = ctx.profile || null;
  state.myJobs = ctx.my_jobs || [];
  state.qaJobs = ctx.qa_jobs || [];
  configureRoleLayout();
  renderTechnicianTickets();
  renderQaQueue();
  renderActiveJobStrip();
}

function showLoggedOutView() {
  state.session = null;
  state.profile = null;
  state.myJobs = [];
  state.qaJobs = [];
  state.activePage = null;
  state.activeJobId = null;

  el.authView.classList.remove('hidden');
  el.appView.classList.add('hidden');
  el.btnAuditRegister.classList.add('hidden');
  el.btnRefresh.classList.add('hidden');
}

function showLoggedInView() {
  el.authView.classList.add('hidden');
  el.appView.classList.remove('hidden');
}

// === Workbench Rendering (existing 3-Step Builder + Pre-Audit KAN) ===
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
  title.textContent = allPass ? '✅ Pre-Audit LOLOS' : `⛔ ${issueCount} Temuan Perlu Dikoreksi`;
  const scoreEl = document.createElement('span');
  scoreEl.className = 'audit-score';
  scoreEl.textContent = allPass
    ? `${passCount} dari ${totalChecks} sesuai`
    : `${passCount} sesuai · ${issueCount} perlu koreksi`;
  top.appendChild(title);
  top.appendChild(scoreEl);

  const summary = document.createElement('div');
  summary.textContent = allPass
    ? `Seluruh ${totalChecks} pemeriksaan ISO/IEC 17025 sudah sesuai. Siap lanjut Step 3.`
    : `Terdapat ${issueCount} temuan yang perlu dikoreksi di tab "worksheet data".`;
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

function renderGenSummary(res) {
  if (!res || !res.summary) {
    el.genSummaryBox.classList.add('hidden');
    return;
  }
  const s = res.summary;
  el.genSummaryBox.replaceChildren();

  const header = document.createElement('div');
  const strong = document.createElement('strong');
  strong.textContent = '✅ Sertifikat & Pembukuan Selesai';
  header.appendChild(strong);
  header.appendChild(document.createTextNode(` (${res.jobKey || '-'})`));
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
  if (!state.profile || !WORKBENCH_ROLES.includes(state.profile.role)) return;

  let url = forceUrl;
  if (!url) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    url = tab?.url || '';
  }

  const sheetId = extractSpreadsheetId(url);
  state.spreadsheetId = sheetId;
  renderActiveJobStrip();

  if (!sheetId) {
    setDot('idle');
    el.sheetTitle.textContent = 'Bukan halaman Google Sheets';
    el.sheetIdText.textContent = 'Buka spreadsheet dari Tiket Saya atau folder Drive KALIBRASI';
    el.tabPills.replaceChildren();
    hideDiagnostic();
    hideGuardrailBanner();
    el.emptyState.classList.remove('hidden');
    el.builderSteps.classList.add('hidden');
    return;
  }

  el.emptyState.classList.add('hidden');
  setDot('loading');
  el.sheetTitle.textContent = 'Memeriksa akses & tab sheet...';
  el.sheetIdText.textContent = sheetId;
  hideDiagnostic();
  renderGuardrailBanner({
    verdict: 'CHECKING',
    allow_write: false,
    allow_submit: false,
    reason: `Mencocokkan ID ${sheetId.slice(0, 12)}… ke Supabase Audit Ledger.`,
  });

  // 1. Active-Tab Guardrail verification against Supabase SSOT (ISO/IEC 17025 §7.5 & §8.3)
  try {
    const guard = await verifyActiveWorksheet(sheetId);
    renderGuardrailBanner(guard);
    if (guard?.verdict === 'VERIFIED_ACTIVE' && guard.item?.id) {
      state.activeJobId = guard.item.id;
      renderActiveJobStrip();
      addLog(
        `✓ Active-Tab Guardrail: ${guard.item.no_order} #${guard.item.sheet_row_number} (${guard.item.ik_code || '-'}) terverifikasi resmi.`,
        'ok'
      );
    } else if (guard?.verdict) {
      addLog(`⛔ Guardrail (${guard.verdict}): ${guard.reason || 'Aksi dikunci.'}`, 'err');
    }
  } catch (guardErr) {
    renderGuardrailBanner({
      verdict: 'UNCONTROLLED_COPY',
      allow_write: false,
      allow_submit: false,
      reason: `Gagal memverifikasi identitas Sheet di Supabase (${guardErr.message}). Aksi dikunci demi keamanan ISO 17025.`,
    });
    addLog(`Guardrail error: ${guardErr.message}`, 'err');
  }

  try {
    const data = await inspectSheet(sheetId);
    if (!data.ok) {
      setDot('err');
      el.sheetTitle.textContent = 'Akses belum siap';
      el.tabPills.replaceChildren();
      el.builderSteps.classList.add('hidden');
      showDiagnostic(
        data.code === 'CREDENTIAL_SCOPE_MISSING' ? 'warn' : 'err',
        data.message || 'Gagal memeriksa spreadsheet.',
        data.serviceAccountEmail || data.requiredScopes || '',
        data.serviceAccountEmail ? 'Salin Email Service Account' : 'Salin Scope'
      );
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
    applyGuardrailLocks();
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
  if (!state.spreadsheetId || state.busy || isWriteLockedByGuardrail()) return;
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
  if (!state.spreadsheetId || state.busy || isWriteLockedByGuardrail()) return;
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

async function handlePreAuditCheck() {
  if (!state.spreadsheetId || state.busy || isWriteLockedByGuardrail()) return;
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
      addLog(
        issueCount === 0
          ? `Pre-Audit KAN: LOLOS (${res.passCount}/${totalChecks} sesuai).`
          : `Pre-Audit KAN: ${issueCount} temuan perlu dikoreksi.`,
        issueCount === 0 ? 'ok' : 'err'
      );
      const activeJob = findActiveJob();
      if (issueCount === 0 && activeJob) {
        await updateTechnicianJobStage(activeJob.id, 'PRE_AUDIT_PASSED', state.spreadsheetId);
        await loadExtensionContext();
      }
    }
  } catch (err) {
    showDiagnostic('err', `Error Pre-Audit: ${err.message}`);
    addLog(`Pre-Audit error: ${err.message}`, 'err');
  } finally {
    setBusy(false, el.btnRunPreAudit);
  }
}

async function handleGenerateCert() {
  if (!state.spreadsheetId || state.busy || isWriteLockedByGuardrail()) return;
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

async function handleSubmitWorkbenchForQa() {
  if (isSubmitLockedByGuardrail()) {
    showDiagnostic(
      'err',
      state.guardrail?.reason || 'Submit QA dikunci oleh Active-Tab Guardrail (ISO 17025 §7.5).'
    );
    return;
  }
  const activeJob = findActiveJob();
  if (!activeJob) {
    showDiagnostic(
      'warn',
      'Pilih & kaitkan dulu salah satu job dari tab "Tiket Saya" sebelum mengirim ke Manager Mutu.'
    );
    return;
  }
  await handleSubmitJobToQa(activeJob);
}

// === Auth & Event Wiring ===
el.btnTogglePassword.addEventListener('click', () => {
  const showing = el.loginPassword.type === 'text';
  el.loginPassword.type = showing ? 'password' : 'text';
  el.btnTogglePassword.textContent = showing ? 'Tampilkan' : 'Sembunyikan';
  el.btnTogglePassword.setAttribute('aria-pressed', String(!showing));
});

el.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showAuthError('');

  if (!el.loginEmail.checkValidity()) {
    el.loginEmail.focus();
    showAuthError('Masukkan alamat email yang valid.');
    return;
  }
  if (!el.loginPassword.checkValidity()) {
    el.loginPassword.focus();
    showAuthError('Password wajib diisi minimal 6 karakter.');
    return;
  }

  el.btnLoginSubmit.disabled = true;
  el.btnLoginSubmit.textContent = 'Memverifikasi RBAC...';
  try {
    state.session = await signInWithPassword(el.loginEmail.value, el.loginPassword.value);
    await loadExtensionContext();
    showLoggedInView();
    el.loginPassword.value = '';
    addLog(`Login berhasil sebagai ${state.profile.full_name} (${state.profile.role}).`, 'ok');
  } catch (err) {
    await signOut();
    showAuthError(err.message || 'Gagal login.');
  } finally {
    el.btnLoginSubmit.disabled = false;
    el.btnLoginSubmit.textContent = 'Sign In ke Extension';
  }
});

el.btnLogout.addEventListener('click', async () => {
  await signOut();
  showLoggedOutView();
  addLog('Anda telah keluar dari sesi Extension.', 'info');
});

el.tabTickets.addEventListener('click', () => setActivePage('tickets'));
el.tabQa.addEventListener('click', () => setActivePage('qa'));
el.tabWorkbench.addEventListener('click', () => setActivePage('workbench'));
el.btnReloadTickets.addEventListener('click', () => loadExtensionContext());
el.btnReloadQa.addEventListener('click', () => loadExtensionContext());
el.btnUnlinkActiveJob.addEventListener('click', () => {
  state.activeJobId = null;
  renderActiveJobStrip();
});

el.btnRefresh.addEventListener('click', async () => {
  await loadExtensionContext();
  if (state.activePage === 'workbench') {
    await detectAndInspect();
  }
});

el.btnSettings.addEventListener('click', async () => {
  el.apiBaseInput.value = await getApiBase();
  el.settingsPanel.classList.toggle('hidden');
});
el.btnPresetLocal.addEventListener('click', () => {
  el.apiBaseInput.value = DEFAULT_API_BASE;
});
el.btnPresetProd.addEventListener('click', () => {
  el.apiBaseInput.value = PROD_API_BASE;
});
el.btnSaveSettings.addEventListener('click', async () => {
  const saved = await setApiBase(el.apiBaseInput.value);
  await syncAuditRegisterLinks();
  addLog(`Webhook Base URL disimpan: ${saved}`, 'info');
  el.settingsPanel.classList.add('hidden');
  if (state.activePage === 'workbench') {
    await detectAndInspect();
  }
});
el.btnCloseSettings.addEventListener('click', () => {
  el.settingsPanel.classList.add('hidden');
});

el.btnCreateWorksheet.addEventListener('click', handleCreateWorksheet);
el.btnCreateReference.addEventListener('click', handleCreateReference);
el.btnRunPreAudit.addEventListener('click', handlePreAuditCheck);
el.btnGenerateCert.addEventListener('click', handleGenerateCert);
el.btnSubmitForQa.addEventListener('click', handleSubmitWorkbenchForQa);
el.btnClearLog.addEventListener('click', () => {
  el.activityLog.replaceChildren();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'TAB_CHANGED' && state.activePage === 'workbench') {
    const nextId = extractSpreadsheetId(msg.url);
    if (nextId !== state.spreadsheetId) {
      el.genSummaryBox.classList.add('hidden');
      el.auditResultBox.classList.add('hidden');
      el.auditVerdictChip.classList.add('hidden');
      void detectAndInspect(msg.url);
    }
  }
});

// === Bootstrap ===
async function initExtension() {
  await syncAuditRegisterLinks();
  try {
    const session = await getValidSession();
    if (!session) {
      showLoggedOutView();
      return;
    }
    state.session = session;
    await loadExtensionContext();
    showLoggedInView();
    addLog(`Sesi aktif: ${state.profile.full_name} (${state.profile.role}).`, 'ok');
  } catch (err) {
    await signOut();
    showLoggedOutView();
    showAuthError(err.message || 'Sesi berakhir. Silakan login kembali.');
  }
}

void initExtension();
