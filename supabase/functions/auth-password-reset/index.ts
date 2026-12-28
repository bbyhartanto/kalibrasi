import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { CORS_HEADERS, jsonResponse, resolveSafeRedirectBase } from '../_shared/cors.ts';
import { getResendFromEmail, isResendConfigured, sendPasswordResetEmail } from '../_shared/resend.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ ok: false, error: 'Konfigurasi server Supabase belum lengkap.' }, 500);
  }

  let body: { email?: string; redirectBaseUrl?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Body JSON tidak valid.' }, 400);
  }

  const email = String(body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return jsonResponse({ ok: false, error: 'Masukkan alamat email yang valid.' }, 400);
  }

  const safeBaseUrl = resolveSafeRedirectBase(body?.redirectBaseUrl);
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Generic success response to prevent account enumeration
  const genericAccepted = (provider: string) =>
    jsonResponse({
      ok: true,
      provider,
      from: provider === 'resend' ? getResendFromEmail() : 'Supabase Auth Mailer',
      message:
        'Jika email terdaftar dan aktif, tautan reset password telah dikirim. Periksa inbox atau folder spam Anda.',
    });

  // Verify user exists and is active in user_profiles before sending email
  const { data: profile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, email, full_name, is_active')
    .ilike('email', email)
    .maybeSingle();

  if (!profile || !profile.is_active) {
    return genericAccepted(isResendConfigured() ? 'resend' : 'supabase_builtin');
  }

  // PATH A: Resend is configured -> generate cryptographic token_hash & send custom domain HTML email
  if (isResendConfigured()) {
    const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
      type: 'recovery',
      email: profile.email,
      options: {
        redirectTo: `${safeBaseUrl}/reset-password`,
      },
    });

    if (linkErr || !linkData?.properties?.hashed_token) {
      console.error('[auth-password-reset] generateLink error:', linkErr);
      return jsonResponse(
        { ok: false, error: 'Gagal membuat tautan reset password. Coba lagi sebentar.' },
        500
      );
    }

    const resetUrl = `${safeBaseUrl}/reset-password?token_hash=${encodeURIComponent(
      linkData.properties.hashed_token
    )}&type=recovery`;

    const sendRes = await sendPasswordResetEmail({
      to: profile.email,
      fullName: profile.full_name,
      resetUrl,
      requestedByAdmin: false,
    });

    if (!sendRes.sent) {
      console.error('[auth-password-reset] Resend send failed:', sendRes.error);
      return jsonResponse(
        {
          ok: false,
          error: `Pengiriman email Resend gagal: ${sendRes.error || 'periksa konfigurasi domain & API key Resend.'}`,
        },
        502
      );
    }

    await supabaseAdmin.from('audit_ledger_events').insert({
      event_type: 'PASSWORD_RESET_REQUESTED',
      entity_type: 'user_profiles',
      entity_id: profile.id,
      actor_id: profile.id,
      actor_role: 'SELF_SERVICE',
      source: 'edge_auth_password_reset',
      payload: {
        email: profile.email,
        provider: 'resend',
        from: sendRes.from,
        resend_id: sendRes.id || null,
      },
    });

    return genericAccepted('resend');
  }

  // PATH B: Resend scaffolding pending -> fallback to Supabase built-in recovery mailer so feature works now
  if (anonKey) {
    const supabasePublic = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { error: resetErr } = await supabasePublic.auth.resetPasswordForEmail(profile.email, {
      redirectTo: `${safeBaseUrl}/reset-password`,
    });

    if (resetErr) {
      console.error('[auth-password-reset] Supabase built-in fallback error:', resetErr);
      const isRateLimit = /rate limit|too many/i.test(resetErr.message || '');
      return jsonResponse(
        {
          ok: false,
          provider: 'supabase_builtin',
          error: isRateLimit
            ? 'Batas kirim email bawaan Supabase tercapai (Resend belum aktif). Minta Super Admin membuatkan tautan reset langsung dari menu RBAC & Personel.'
            : `Gagal mengirim email reset: ${resetErr.message}`,
        },
        isRateLimit ? 429 : 500
      );
    }

    await supabaseAdmin.from('audit_ledger_events').insert({
      event_type: 'PASSWORD_RESET_REQUESTED',
      entity_type: 'user_profiles',
      entity_id: profile.id,
      actor_id: profile.id,
      actor_role: 'SELF_SERVICE',
      source: 'edge_auth_password_reset',
      payload: {
        email: profile.email,
        provider: 'supabase_builtin_fallback',
        resend_scaffold_pending: true,
      },
    });

    return genericAccepted('supabase_builtin_fallback');
  }

  return jsonResponse(
    {
      ok: false,
      provider: 'scaffold_pending',
      error:
        'Resend belum dikonfigurasi dan fallback mailer tidak tersedia. Minta Super Admin membuatkan tautan reset di menu RBAC & Personel.',
    },
    503
  );
});
