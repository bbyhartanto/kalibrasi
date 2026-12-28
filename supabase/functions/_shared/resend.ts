/**
 * Resend HTTP API scaffolding for DAS Kalibrasi transactional auth emails.
 *
 * Activation later (zero code changes needed):
 *   1. Verify `tempa.dev` in Resend Dashboard (SPF/DKIM/DMARC DNS-Only on Cloudflare).
 *   2. Set Supabase Edge Function secret `RESEND_API_KEY` (e.g., `re_...`).
 *   3. Optional: override `RESEND_FROM_EMAIL` (default: `DAS Kalibrasi <noreply@tempa.dev>`).
 */

export interface ResendSendResult {
  sent: boolean;
  provider: 'resend' | 'scaffold_pending';
  id?: string;
  from: string;
  error?: string;
}

export function getResendFromEmail(): string {
  return Deno.env.get('RESEND_FROM_EMAIL')?.trim() || 'DAS Kalibrasi <noreply@tempa.dev>';
}

export function getResendReplyTo(): string | undefined {
  const val = Deno.env.get('RESEND_REPLY_TO')?.trim();
  return val || undefined;
}

export function isResendConfigured(): boolean {
  const key = Deno.env.get('RESEND_API_KEY')?.trim();
  return Boolean(key && key.length > 0 && !key.startsWith('REPLACE_'));
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export async function sendViaResend(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<ResendSendResult> {
  const from = getResendFromEmail();
  const apiKey = Deno.env.get('RESEND_API_KEY')?.trim();

  if (!apiKey || apiKey.startsWith('REPLACE_')) {
    return {
      sent: false,
      provider: 'scaffold_pending',
      from,
      error: 'RESEND_API_KEY belum dipasang di Supabase Edge Function Secrets.',
    };
  }

  const replyTo = getResendReplyTo();
  const payload: Record<string, unknown> = {
    from,
    to: [params.to],
    subject: params.subject,
    html: params.html,
    text: params.text,
  };
  if (replyTo) {
    payload.reply_to = replyTo;
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      sent: false,
      provider: 'resend',
      from,
      error: body?.message || body?.error || `Resend HTTP ${res.status}`,
    };
  }

  return {
    sent: true,
    provider: 'resend',
    id: body?.id,
    from,
  };
}

export async function sendPasswordResetEmail(params: {
  to: string;
  fullName: string;
  resetUrl: string;
  requestedByAdmin?: boolean;
}): Promise<ResendSendResult> {
  const safeName = escapeHtml(params.fullName || params.to.split('@')[0]);
  const safeUrl = escapeHtml(params.resetUrl);
  const intro = params.requestedByAdmin
    ? 'Administrator DAS Kalibrasi telah membuatkan tautan reset password untuk akun Anda.'
    : 'Kami menerima permintaan untuk mereset password akun DAS Kalibrasi Anda.';

  const html = `<!doctype html>
<html lang="id">
  <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
      <tr>
        <td style="background:#0f294a;padding:20px 24px;color:#ffffff;">
          <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#7dd3fc;font-weight:700;">ISO/IEC 17025 · DAS Kalibrasi</div>
          <div style="font-size:18px;font-weight:700;margin-top:4px;">Reset Password Akun</div>
        </td>
      </tr>
      <tr>
        <td style="padding:24px;">
          <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Halo <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">${intro} Klik tombol di bawah untuk membuat password baru:</p>
          <p style="margin:0 0 20px;">
            <a href="${safeUrl}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 20px;border-radius:10px;">Buat Password Baru</a>
          </p>
          <p style="margin:0 0 8px;font-size:12px;color:#64748b;">Jika tombol tidak berfungsi, salin tautan berikut ke browser:</p>
          <p style="margin:0 0 18px;font-size:11px;word-break:break-all;color:#0369a1;background:#f8fafc;border:1px solid #e2e8f0;padding:10px;border-radius:8px;">${safeUrl}</p>
          <p style="margin:0;font-size:12px;color:#64748b;">Tautan ini bersifat sekali pakai dan akan kedaluwarsa secara otomatis. Abaikan email ini jika Anda tidak merasa memintanya.</p>
        </td>
      </tr>
      <tr>
        <td style="background:#f8fafc;padding:14px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
          PT. Digital Akurasi Sistem · Sistem Ledger Kalibrasi (<code>das.tempa.dev</code>)
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `Halo ${params.fullName || params.to},`,
    '',
    intro,
    'Buka tautan berikut untuk membuat password baru:',
    params.resetUrl,
    '',
    'Abaikan email ini jika Anda tidak meminta reset password.',
  ].join('\n');

  return sendViaResend({
    to: params.to,
    subject: '[DAS Kalibrasi] Tautan Reset Password Akun',
    html,
    text,
  });
}

export async function sendAccountInviteEmail(params: {
  to: string;
  fullName: string;
  roleLabel: string;
  inviteUrl: string;
}): Promise<ResendSendResult> {
  const safeName = escapeHtml(params.fullName || params.to.split('@')[0]);
  const safeRole = escapeHtml(params.roleLabel);
  const safeUrl = escapeHtml(params.inviteUrl);

  const html = `<!doctype html>
<html lang="id">
  <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
      <tr>
        <td style="background:#0f294a;padding:20px 24px;color:#ffffff;">
          <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#7dd3fc;font-weight:700;">ISO/IEC 17025 · DAS Kalibrasi</div>
          <div style="font-size:18px;font-weight:700;margin-top:4px;">Undangan Aktivasi Akun Personel</div>
        </td>
      </tr>
      <tr>
        <td style="padding:24px;">
          <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Halo <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">
            Akun Anda di <strong>DAS Kalibrasi Ledger</strong> telah dibuat dengan peran <strong>${safeRole}</strong>.
            Silakan klik tombol di bawah untuk mengaktifkan akun dan menetapkan password Anda:
          </p>
          <p style="margin:0 0 20px;">
            <a href="${safeUrl}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 20px;border-radius:10px;">Aktifkan Akun &amp; Buat Password</a>
          </p>
          <p style="margin:0 0 8px;font-size:12px;color:#64748b;">Jika tombol tidak berfungsi, salin tautan berikut ke browser:</p>
          <p style="margin:0 0 18px;font-size:11px;word-break:break-all;color:#0369a1;background:#f8fafc;border:1px solid #e2e8f0;padding:10px;border-radius:8px;">${safeUrl}</p>
          <p style="margin:0;font-size:12px;color:#64748b;">Akun ini berlaku untuk akses Web Dashboard (<code>das.tempa.dev</code>) dan Chrome Extension.</p>
        </td>
      </tr>
      <tr>
        <td style="background:#f8fafc;padding:14px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
          PT. Digital Akurasi Sistem · Sistem Ledger Kalibrasi (<code>das.tempa.dev</code>)
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `Halo ${params.fullName || params.to},`,
    '',
    `Akun DAS Kalibrasi Anda telah dibuat dengan peran ${params.roleLabel}.`,
    'Buka tautan berikut untuk mengaktifkan akun dan menetapkan password:',
    params.inviteUrl,
  ].join('\n');

  return sendViaResend({
    to: params.to,
    subject: '[DAS Kalibrasi] Undangan Aktivasi Akun Personel',
    html,
    text,
  });
}
