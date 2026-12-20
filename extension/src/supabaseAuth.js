export const SUPABASE_URL = 'https://dxbgvrvwjdrrhqmjwqqk.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_oVc9PIPFo70SMFTehqAHvQ_DdDMKx6B';
export const DAS_WEB_URL = 'https://das.tempa.dev';

const STORAGE_KEY = 'kalibrasiSupabaseSession';

export const ROLE_META = {
  SUPER_ADMIN: { label: 'Super Admin', cls: 'role-purple' },
  QUALITY_MANAGER: { label: 'Manager Mutu', cls: 'role-indigo' },
  SUPERVISOR: { label: 'Penyelia Lab', cls: 'role-sky' },
  DESPATCHMENT: { label: 'Despatchment', cls: 'role-cyan' },
  ADMIN: { label: 'Admin Order', cls: 'role-emerald' },
  RECEIVING: { label: 'Penerimaan', cls: 'role-amber' },
  TECHNICIAN: { label: 'Teknisi Kalibrasi', cls: 'role-teal' },
  FINANCE: { label: 'Finance', cls: 'role-rose' },
  SHIPPING: { label: 'Shipping', cls: 'role-amber' },
};

async function readStoredSession() {
  const res = await chrome.storage.local.get([STORAGE_KEY]);
  return res[STORAGE_KEY] || null;
}

async function writeStoredSession(session) {
  if (!session) {
    await chrome.storage.local.remove([STORAGE_KEY]);
    return;
  }
  await chrome.storage.local.set({ [STORAGE_KEY]: session });
}

function normalizeSession(raw) {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = raw.expires_at || (nowSec + Number(raw.expires_in || 3600));
  return {
    access_token: raw.access_token,
    refresh_token: raw.refresh_token,
    expires_at: expiresAt,
    user: raw.user || null,
  };
}

export async function signInWithPassword(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: String(email || '').trim(),
      password: String(password || ''),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const msg =
      data.error_description ||
      data.msg ||
      data.message ||
      'Email atau password tidak sesuai.';
    throw new Error(
      msg === 'Invalid login credentials'
        ? 'Email atau password tidak sesuai. Periksa kembali akun Supabase Anda.'
        : msg
    );
  }

  const session = normalizeSession(data);
  await writeStoredSession(session);
  return session;
}

export async function refreshSession(refreshToken) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    await writeStoredSession(null);
    return null;
  }

  const session = normalizeSession(data);
  await writeStoredSession(session);
  return session;
}

export async function getValidSession() {
  const session = await readStoredSession();
  if (!session || !session.access_token) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (session.expires_at && session.expires_at - nowSec > 60) {
    return session;
  }

  if (session.refresh_token) {
    return refreshSession(session.refresh_token);
  }

  await writeStoredSession(null);
  return null;
}

export async function signOut() {
  const session = await readStoredSession();
  if (session?.access_token) {
    try {
      await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${session.access_token}`,
        },
      });
    } catch {
      // Ignore network errors during logout
    }
  }
  await writeStoredSession(null);
}

export async function callSupabaseRpc(fnName, params = {}) {
  const session = await getValidSession();
  if (!session) {
    throw new Error('Sesi berakhir. Silakan login kembali.');
  }

  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Respon Supabase tidak valid (HTTP ${res.status})`);
  }

  if (!res.ok) {
    throw new Error(data.message || data.hint || `HTTP ${res.status} dari Supabase`);
  }

  return data;
}

export function fetchExtensionContext() {
  return callSupabaseRpc('rpc_get_my_extension_jobs', {});
}

export function updateTechnicianJobStage(itemId, stage, spreadsheetId = null) {
  return callSupabaseRpc('rpc_technician_update_job_stage', {
    p_item_id: itemId,
    p_stage: stage,
    p_spreadsheet_id: spreadsheetId,
  });
}

export function submitQaReview(itemId, decision, notes = '') {
  return callSupabaseRpc('rpc_qa_review_job', {
    p_item_id: itemId,
    p_decision: decision,
    p_notes: notes,
  });
}

export function verifyActiveWorksheet(spreadsheetId) {
  return callSupabaseRpc('rpc_verify_active_worksheet', {
    p_spreadsheet_id: spreadsheetId,
  });
}
