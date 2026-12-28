import { supabase, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/lib/supabase';
import type { UserRole } from '@/types/kalibrasi';

export interface AuthResetResponse {
  ok: boolean;
  provider?: string;
  from?: string;
  message?: string;
  error?: string;
}

export interface AdminUserMgmtResponse {
  ok: boolean;
  userId?: string;
  email?: string;
  role?: UserRole;
  mode?: 'password' | 'invite';
  emailSent?: boolean;
  provider?: string;
  manualActionLink?: string;
  resendConfigured?: boolean;
  resendFrom?: string;
  isActive?: boolean;
  code?: string;
  message?: string;
  error?: string;
}

async function getAccessToken(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali.');
  }
  return data.session.access_token;
}

export async function requestPasswordReset(email: string): Promise<AuthResetResponse> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/auth-password-reset`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: email.trim(),
      redirectBaseUrl: window.location.origin,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as AuthResetResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Gagal memproses reset password (HTTP ${res.status}).`);
  }
  return data;
}

export async function callAdminUserMgmt(
  payload: Record<string, unknown>
): Promise<AdminUserMgmtResponse> {
  const token = await getAccessToken();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-user-management`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      redirectBaseUrl: window.location.origin,
      ...payload,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as AdminUserMgmtResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Operasi admin gagal (HTTP ${res.status}).`);
  }
  return data;
}
