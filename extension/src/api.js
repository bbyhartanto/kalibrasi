export const DEFAULT_API_BASE = 'https://n8n.tempa.dev/webhook/kalibrasi/builder';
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

async function postEndpoint(path, payload) {
  const base = await getApiBase();
  const res = await fetch(`${base}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

export function inspectSheet(spreadsheetId) {
  return postEndpoint('inspect', { spreadsheetId });
}

export function createWorksheet({ spreadsheetId, templateId, overwrite }) {
  return postEndpoint('worksheet', { spreadsheetId, templateId, overwrite });
}

export function createReference({
  spreadsheetId,
  year,
  standardInvs,
  includeDriftYear,
  includeEnv,
  envLocation,
  overwrite,
}) {
  return postEndpoint('reference', {
    spreadsheetId,
    year,
    standardInvs,
    includeDriftYear,
    includeEnv,
    envLocation,
    overwrite,
  });
}

export function generateCertificate({ spreadsheetId, envLocation, overwrite }) {
  return postEndpoint('generate', { spreadsheetId, envLocation, overwrite });
}
