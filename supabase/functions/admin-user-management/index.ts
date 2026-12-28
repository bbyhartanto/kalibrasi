import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { CORS_HEADERS, jsonResponse, resolveSafeRedirectBase } from '../_shared/cors.ts';
import {
  getResendFromEmail,
  isResendConfigured,
  sendAccountInviteEmail,
  sendPasswordResetEmail,
} from '../_shared/resend.ts';

const VALID_ROLES = new Set([
  'SUPER_ADMIN',
  'QUALITY_MANAGER',
  'SUPERVISOR',
  'DESPATCHMENT',
  'ADMIN',
  'RECEIVING',
  'TECHNICIAN',
  'FINANCE',
  'SHIPPING',
]);

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  QUALITY_MANAGER: 'Manager Mutu',
  SUPERVISOR: 'Penyelia Lab',
  DESPATCHMENT: 'Despatchment',
  ADMIN: 'Admin Order',
  RECEIVING: 'Penerimaan Alat',
  TECHNICIAN: 'Teknisi Kalibrasi',
  FINANCE: 'Finance',
  SHIPPING: 'Shipping & BAST',
};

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
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ ok: false, error: 'Konfigurasi server Supabase belum lengkap.' }, 500);
  }

  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) {
    return jsonResponse({ ok: false, error: 'Token autentikasi diperlukan.' }, 401);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. Verify caller identity & active RBAC privileges
  const { data: callerAuth, error: callerAuthErr } = await supabaseAdmin.auth.getUser(jwt);
  if (callerAuthErr || !callerAuth?.user) {
    return jsonResponse({ ok: false, error: 'Sesi tidak valid atau sudah berakhir. Silakan login ulang.' }, 401);
  }

  const { data: callerProfile, error: callerProfErr } = await supabaseAdmin
    .from('user_profiles')
    .select('id, email, full_name, role, is_active')
    .eq('id', callerAuth.user.id)
    .maybeSingle();

  if (callerProfErr || !callerProfile || !callerProfile.is_active) {
    return jsonResponse({ ok: false, error: 'Profil pemanggil tidak aktif atau tidak ditemukan.' }, 403);
  }

  if (!['SUPER_ADMIN', 'QUALITY_MANAGER'].includes(callerProfile.role)) {
    return jsonResponse(
      { ok: false, error: 'Akses ditolak: hanya Super Admin atau Manager Mutu yang dapat mengelola akun.' },
      403
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Body JSON tidak valid.' }, 400);
  }

  const action = String(body?.action || '').trim();
  const resendConfigured = isResendConfigured();
  const resendFrom = getResendFromEmail();

  // Helper to append immutable ALCOA+ audit log
  async function writeAudit(eventType: string, entityId: string, payload: Record<string, unknown>) {
    await supabaseAdmin.from('audit_ledger_events').insert({
      event_type: eventType,
      entity_type: 'user_profiles',
      entity_id: entityId,
      actor_id: callerProfile!.id,
      actor_role: callerProfile!.role,
      source: 'edge_admin_user_mgmt',
      payload,
    });
  }

  // =========================================================================
  // ACTION: status — check Resend scaffolding configuration status
  // =========================================================================
  if (action === 'status') {
    return jsonResponse({
      ok: true,
      resendConfigured,
      resendFrom,
    });
  }

  // =========================================================================
  // ACTION: create_user — create account with password OR invite link
  // =========================================================================
  if (action === 'create_user') {
    const email = String(body.email || '').trim().toLowerCase();
    const fullName = String(body.fullName || '').trim();
    const role = String(body.role || 'TECHNICIAN').trim().toUpperCase();
    const mode = body.mode === 'invite' ? 'invite' : 'password';
    const password = String(body.password || '');
    const requestedCanDespatch = typeof body.canDespatch === 'boolean' ? body.canDespatch : undefined;
    const safeBaseUrl = resolveSafeRedirectBase(body.redirectBaseUrl as string | undefined);

    if (!EMAIL_RE.test(email)) {
      return jsonResponse({ ok: false, error: 'Format email tidak valid.' }, 400);
    }
    if (fullName.length < 2) {
      return jsonResponse({ ok: false, error: 'Nama lengkap wajib diisi (minimal 2 karakter).' }, 400);
    }
    if (!VALID_ROLES.has(role)) {
      return jsonResponse({ ok: false, error: `Role tidak valid: ${role}` }, 400);
    }
    if (role === 'SUPER_ADMIN' && callerProfile.role !== 'SUPER_ADMIN') {
      return jsonResponse(
        { ok: false, error: 'Hanya Super Admin yang dapat membuat akun Super Admin.' },
        403
      );
    }
    if (mode === 'password' && password.length < 8) {
      return jsonResponse(
        { ok: false, error: 'Password awal wajib minimal 8 karakter.' },
        400
      );
    }

    const effectiveCanDespatch =
      role === 'SUPER_ADMIN' || role === 'DESPATCHMENT' || role === 'QUALITY_MANAGER'
        ? true
        : Boolean(requestedCanDespatch);

    if (mode === 'password') {
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
        app_metadata: { role },
      });

      if (createErr || !created?.user) {
        return jsonResponse(
          { ok: false, error: createErr?.message || 'Gagal membuat user di Supabase Auth.' },
          400
        );
      }

      const userId = created.user.id;
      await supabaseAdmin.from('user_profiles').upsert(
        {
          id: userId,
          email,
          full_name: fullName,
          role,
          is_active: true,
          can_despatch: effectiveCanDespatch,
        },
        { onConflict: 'id' }
      );

      await writeAudit('USER_CREATED', userId, {
        email,
        full_name: fullName,
        role,
        can_despatch: effectiveCanDespatch,
        mode: 'password',
      });

      return jsonResponse({
        ok: true,
        userId,
        email,
        role,
        mode: 'password',
        emailSent: false,
        resendConfigured,
        resendFrom,
        message: `Akun ${email} berhasil dibuat dan langsung aktif.`,
      });
    }

    // mode === 'invite': generate invite link (also creates user in auth.users)
    const { data: linkData, error: inviteErr } = await supabaseAdmin.auth.admin.generateLink({
      type: 'invite',
      email,
      options: {
        data: { full_name: fullName },
        redirectTo: `${safeBaseUrl}/reset-password`,
      },
    });

    if (inviteErr || !linkData?.user || !linkData?.properties?.hashed_token) {
      return jsonResponse(
        { ok: false, error: inviteErr?.message || 'Gagal membuat undangan akun baru.' },
        400
      );
    }

    const userId = linkData.user.id;
    await supabaseAdmin.auth.admin.updateUserById(userId, {
      app_metadata: { role },
      user_metadata: { full_name: fullName },
    });

    await supabaseAdmin.from('user_profiles').upsert(
      {
        id: userId,
        email,
        full_name: fullName,
        role,
        is_active: true,
        can_despatch: effectiveCanDespatch,
      },
      { onConflict: 'id' }
    );

    const inviteUrl = `${safeBaseUrl}/reset-password?token_hash=${encodeURIComponent(
      linkData.properties.hashed_token
    )}&type=invite`;

    const sendRes = await sendAccountInviteEmail({
      to: email,
      fullName,
      roleLabel: ROLE_LABELS[role] || role,
      inviteUrl,
    });

    await writeAudit('USER_INVITED', userId, {
      email,
      full_name: fullName,
      role,
      can_despatch: effectiveCanDespatch,
      email_provider: sendRes.provider,
      email_sent: sendRes.sent,
    });

    if (sendRes.sent) {
      return jsonResponse({
        ok: true,
        userId,
        email,
        role,
        mode: 'invite',
        emailSent: true,
        provider: 'resend',
        resendConfigured,
        resendFrom,
        message: `Akun ${email} dibuat & email aktivasi telah dikirim dari ${sendRes.from}.`,
      });
    }

    return jsonResponse({
      ok: true,
      userId,
      email,
      role,
      mode: 'invite',
      emailSent: false,
      provider: sendRes.provider,
      manualActionLink: inviteUrl,
      resendConfigured,
      resendFrom,
      message:
        'Akun berhasil dibuat. Karena Resend belum diaktifkan, salin tautan aktivasi di bawah dan kirim ke staf.',
    });
  }

  // =========================================================================
  // ACTION: send_reset_link — generate recovery link (+ send via Resend if active)
  // =========================================================================
  if (action === 'send_reset_link') {
    const userId = String(body.userId || '').trim();
    const safeBaseUrl = resolveSafeRedirectBase(body.redirectBaseUrl as string | undefined);
    if (!userId) {
      return jsonResponse({ ok: false, error: 'userId wajib diisi.' }, 400);
    }

    const { data: target } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, role, is_active')
      .eq('id', userId)
      .maybeSingle();

    if (!target) {
      return jsonResponse({ ok: false, error: 'Akun target tidak ditemukan.' }, 404);
    }
    if (target.role === 'SUPER_ADMIN' && callerProfile.role !== 'SUPER_ADMIN') {
      return jsonResponse({ ok: false, error: 'Hanya Super Admin yang dapat mereset akun Super Admin.' }, 403);
    }

    const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
      type: 'recovery',
      email: target.email,
      options: {
        redirectTo: `${safeBaseUrl}/reset-password`,
      },
    });

    if (linkErr || !linkData?.properties?.hashed_token) {
      return jsonResponse(
        { ok: false, error: linkErr?.message || 'Gagal membuat tautan reset password.' },
        500
      );
    }

    const resetUrl = `${safeBaseUrl}/reset-password?token_hash=${encodeURIComponent(
      linkData.properties.hashed_token
    )}&type=recovery`;

    const sendRes = await sendPasswordResetEmail({
      to: target.email,
      fullName: target.full_name,
      resetUrl,
      requestedByAdmin: true,
    });

    await writeAudit('ADMIN_PASSWORD_RESET_LINK_CREATED', target.id, {
      email: target.email,
      email_provider: sendRes.provider,
      email_sent: sendRes.sent,
    });

    if (sendRes.sent) {
      return jsonResponse({
        ok: true,
        emailSent: true,
        provider: 'resend',
        resendConfigured,
        resendFrom,
        message: `Email reset password untuk ${target.email} telah dikirim dari ${sendRes.from}.`,
      });
    }

    return jsonResponse({
      ok: true,
      emailSent: false,
      provider: sendRes.provider,
      manualActionLink: resetUrl,
      resendConfigured,
      resendFrom,
      message:
        'Tautan reset password berhasil dibuat. Karena Resend belum aktif, salin tautan ini dan kirim ke pemilik akun.',
    });
  }

  // =========================================================================
  // ACTION: set_password — admin directly sets a new password for a user
  // =========================================================================
  if (action === 'set_password') {
    const userId = String(body.userId || '').trim();
    const password = String(body.password || '');

    if (!userId) {
      return jsonResponse({ ok: false, error: 'userId wajib diisi.' }, 400);
    }
    if (password.length < 8) {
      return jsonResponse({ ok: false, error: 'Password baru minimal 8 karakter.' }, 400);
    }

    const { data: target } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, role')
      .eq('id', userId)
      .maybeSingle();

    if (!target) {
      return jsonResponse({ ok: false, error: 'Akun target tidak ditemukan.' }, 404);
    }
    if (target.role === 'SUPER_ADMIN' && callerProfile.role !== 'SUPER_ADMIN') {
      return jsonResponse(
        { ok: false, error: 'Hanya Super Admin yang dapat mengubah password Super Admin.' },
        403
      );
    }

    const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password,
    });

    if (updateErr) {
      return jsonResponse({ ok: false, error: updateErr.message }, 400);
    }

    await writeAudit('ADMIN_PASSWORD_CHANGED', target.id, {
      email: target.email,
    });

    return jsonResponse({
      ok: true,
      message: `Password untuk ${target.email} berhasil diperbarui.`,
    });
  }

  // =========================================================================
  // ACTION: toggle_active — soft-deactivate/reactivate + sync Supabase Auth ban
  // =========================================================================
  if (action === 'toggle_active') {
    const userId = String(body.userId || '').trim();
    const isActive = Boolean(body.isActive);

    if (!userId) {
      return jsonResponse({ ok: false, error: 'userId wajib diisi.' }, 400);
    }
    if (userId === callerProfile.id) {
      return jsonResponse({ ok: false, error: 'Anda tidak dapat menonaktifkan akun sendiri.' }, 400);
    }

    const { data: target } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, role, is_active')
      .eq('id', userId)
      .maybeSingle();

    if (!target) {
      return jsonResponse({ ok: false, error: 'Akun target tidak ditemukan.' }, 404);
    }
    if (target.role === 'SUPER_ADMIN' && callerProfile.role !== 'SUPER_ADMIN') {
      return jsonResponse(
        { ok: false, error: 'Hanya Super Admin yang dapat mengubah status Super Admin.' },
        403
      );
    }

    const { error: banErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      ban_duration: isActive ? 'none' : '876000h',
    });
    if (banErr) {
      return jsonResponse({ ok: false, error: `Gagal memperbarui status Auth: ${banErr.message}` }, 500);
    }

    const { error: profErr } = await supabaseAdmin
      .from('user_profiles')
      .update({ is_active: isActive })
      .eq('id', userId);
    if (profErr) {
      return jsonResponse({ ok: false, error: `Gagal memperbarui user_profiles: ${profErr.message}` }, 500);
    }

    await writeAudit('USER_STATUS_UPDATED', target.id, {
      email: target.email,
      old_active: target.is_active,
      new_active: isActive,
      auth_ban_synced: true,
    });

    return jsonResponse({
      ok: true,
      isActive,
      message: isActive
        ? `Akun ${target.email} diaktifkan kembali.`
        : `Akun ${target.email} dinonaktifkan & sesi Auth diblokir (histori ISO 17025 tetap terjaga).`,
    });
  }

  // =========================================================================
  // ACTION: delete_user — guarded hard delete (SUPER_ADMIN only, ALCOA+ safe)
  // =========================================================================
  if (action === 'delete_user') {
    if (callerProfile.role !== 'SUPER_ADMIN') {
      return jsonResponse({ ok: false, error: 'Hanya Super Admin yang dapat menghapus akun permanen.' }, 403);
    }

    const userId = String(body.userId || '').trim();
    const confirmEmail = String(body.confirmEmail || '').trim().toLowerCase();

    if (!userId) {
      return jsonResponse({ ok: false, error: 'userId wajib diisi.' }, 400);
    }
    if (userId === callerProfile.id) {
      return jsonResponse({ ok: false, error: 'Anda tidak dapat menghapus akun sendiri.' }, 400);
    }

    const { data: target } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, role, personnel_auth_id')
      .eq('id', userId)
      .maybeSingle();

    if (!target) {
      return jsonResponse({ ok: false, error: 'Akun target tidak ditemukan.' }, 404);
    }
    if (confirmEmail !== target.email.toLowerCase()) {
      return jsonResponse(
        { ok: false, error: 'Konfirmasi email tidak cocok dengan akun yang akan dihapus.' },
        400
      );
    }

    // ISO/IEC 17025 ALCOA+ Guard: block hard delete if user already performed operational/audit actions
    const { count: actorAuditCount } = await supabaseAdmin
      .from('audit_ledger_events')
      .select('id', { count: 'exact', head: true })
      .in('actor_id', [target.id, target.email, target.full_name]);

    let assignedItemsCount = 0;
    if (target.personnel_auth_id) {
      const { count } = await supabaseAdmin
        .from('calibration_order_items')
        .select('id', { count: 'exact', head: true })
        .eq('assigned_technician_id', target.personnel_auth_id);
      assignedItemsCount = count || 0;
    }

    if ((actorAuditCount || 0) > 0 || assignedItemsCount > 0) {
      return jsonResponse(
        {
          ok: false,
          code: 'HAS_AUDIT_HISTORY',
          error:
            `Akun ${target.email} memiliki riwayat operasional/audit ISO 17025 (${actorAuditCount || 0} log audit, ${assignedItemsCount} item kalibrasi). Demi kepatuhan ALCOA+, gunakan tombol Nonaktifkan akun agar jejak audit tidak terputus.`,
        },
        409
      );
    }

    const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (delErr) {
      return jsonResponse({ ok: false, error: `Gagal menghapus akun: ${delErr.message}` }, 500);
    }

    await writeAudit('USER_DELETED', target.id, {
      email: target.email,
      full_name: target.full_name,
      role: target.role,
    });

    return jsonResponse({
      ok: true,
      message: `Akun ${target.email} berhasil dihapus permanen.`,
    });
  }

  return jsonResponse({ ok: false, error: `Action tidak dikenali: ${action}` }, 400);
});
