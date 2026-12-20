import { getValidSession } from './supabaseAuth.js';

export const DEFAULT_API_BASE = 'http://localhost:5678/webhook/kalibrasi/builder';
export const PROD_API_BASE = 'https://n8n.tempa.dev/webhook/kalibrasi/builder';
export const DEFAULT_AUDIT_BASE = 'http://localhost:5678/webhook/kalibrasi/audit';
export const DEFAULT_QA_BASE = 'http://localhost:5678/webhook/kalibrasi/qa';
export const DEFAULT_TECH_BASE = 'http://localhost:5678/webhook/kalibrasi/tech';
export const AUDIT_REGISTER_URL = `${DEFAULT_AUDIT_BASE}/register`;
export const KALIBRASI_FOLDER_URL = 'https://drive.google.com/drive/folders/1eg0sQ88ZaPKejhIbJ6c-It8EjlASyzTm';
export const MASTER_REF_URL = 'https://docs.google.com/spreadsheets/d/14VoZHWdxZ0hXiTOdL6Mgd-1LPR4-dWtUj0CuIsrP874/edit';

export function extractSpreadsheetId(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.match(/https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : null;
}

export async function getApiBase() {
  const stored = await chrome.storage.local.get(['apiBase']);
  const val = (stored.apiBase || DEFAULT_API_BASE).trim().replace(/\/+$/, '');
  return val || DEFAULT_API_BASE;
}

export async function setApiBase(url) {
  const cleaned = (url || DEFAULT_API_BASE).trim().replace(/\/+$/, '');
  await chrome.storage.local.set({ apiBase: cleaned || DEFAULT_API_BASE });
  return cleaned || DEFAULT_API_BASE;
}

export async function getAuditBase() {
  const apiBase = await getApiBase();
  if (/\/builder$/i.test(apiBase)) {
    return apiBase.replace(/\/builder$/i, '/audit');
  }
  return DEFAULT_AUDIT_BASE;
}

export async function getQaBase() {
  const apiBase = await getApiBase();
  if (/\/builder$/i.test(apiBase)) {
    return apiBase.replace(/\/builder$/i, '/qa');
  }
  return DEFAULT_QA_BASE;
}

export async function getTechBase() {
  const apiBase = await getApiBase();
  if (/\/builder$/i.test(apiBase)) {
    return apiBase.replace(/\/builder$/i, '/tech');
  }
  return DEFAULT_TECH_BASE;
}

export async function getAuditRegisterUrl() {
  const auditBase = await getAuditBase();
  return `${auditBase}/register`;
}

async function postUrl(fullUrl, payload) {
  const session = await getValidSession();
  const headers = { 'Content-Type': 'application/json' };
  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  const res = await fetch(fullUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Respon server tidak valid (HTTP ${res.status}): ${text.slice(0, 160)}`);
  }
  if (!res.ok) {
    throw new Error(data.message || `HTTP ${res.status} dari n8n webhook`);
  }
  return data;
}

async function postEndpoint(path, payload) {
  const base = await getApiBase();
  return postUrl(`${base}/${path}`, payload);
}

export function inspectSheet(spreadsheetId) {
  return postEndpoint('inspect', { spreadsheetId });
}

export function createWorksheet({ spreadsheetId, templateId, overwrite }) {
  return postEndpoint('worksheet', { spreadsheetId, templateId, overwrite });
}

export function createReference({ spreadsheetId, overwrite = true }) {
  return postEndpoint('reference', { spreadsheetId, overwrite });
}

export function generateCertificate({ spreadsheetId, envLocation, overwrite }) {
  return postEndpoint('generate', { spreadsheetId, envLocation, overwrite });
}

export async function runPreAuditCheck({ spreadsheetId, envLocation = 'INLAB' }) {
  const auditBase = await getAuditBase();
  return postUrl(`${auditBase}/check`, { spreadsheetId, envLocation });
}

export async function publishQaCertificate({ itemId, forceRegenerate = false }) {
  const qaBase = await getQaBase();
  return postUrl(`${qaBase}/publish-certificate`, { itemId, forceRegenerate });
}

export async function notifyManagerTechSubmitted({ itemId }) {
  const techBase = await getTechBase();
  return postUrl(`${techBase}/notify-submitted`, { itemId });
}

export async function notifyTechnicianRevision({ itemId, notes, reviewerName }) {
  const techBase = await getTechBase();
  return postUrl(`${techBase}/notify-revision`, { itemId, notes, reviewerName });
}
