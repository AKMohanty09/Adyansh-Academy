import type { Env } from '../types.ts';

export function escapeEmailHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isEmailDeliveryConfigured(env: Env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM_ADDRESS?.trim());
}

/**
 * Transactional email delivery using Resend's HTTP API (pure fetch, Cloudflare Workers compatible).
 * Replace with any SMTP-over-HTTP provider (Postmark, Mailgun, Brevo) if preferred.
 */
export async function sendTransactionalEmail(
  env: Env,
  params: { to: string; subject: string; html: string },
): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (!isEmailDeliveryConfigured(env)) {
    return {
      ok: false,
      error: 'Email delivery is not configured. Set RESEND_API_KEY secret and EMAIL_FROM_ADDRESS var.',
    };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY!.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${env.APP_NAME || 'Adyansh Academy'} <${env.EMAIL_FROM_ADDRESS.trim()}>`,
        to: [params.to.trim()],
        subject: params.subject.slice(0, 180),
        html: params.html,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return { ok: false, error: `Email provider HTTP ${res.status}: ${detail.slice(0, 200)}` };
    }
    const data = (await res.json()) as { id?: string };
    return { ok: true, id: data.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'email_send_failed' };
  }
}

export function buildVerificationEmailHtml(name: string, verifyUrl: string, appName: string): string {
  const safeName = escapeEmailHtml(name);
  const safeApp = escapeEmailHtml(appName);
  const safeUrl = escapeEmailHtml(verifyUrl);
  return `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;">
    <h2>Verify your ${safeApp} email</h2>
    <p>Hi ${safeName}, please confirm your email address to activate your student account.</p>
    <p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#F5A623;color:#291800;font-weight:700;text-decoration:none;border-radius:8px;">Verify Email</a></p>
    <p style="font-size:12px;color:#64748b;">This link expires in 24 hours. If you did not sign up, ignore this message.</p>
  </div>`;
}

export function buildPasswordResetEmailHtml(name: string, resetUrl: string, appName: string): string {
  const safeName = escapeEmailHtml(name);
  const safeApp = escapeEmailHtml(appName);
  const safeUrl = escapeEmailHtml(resetUrl);
  return `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;">
    <h2>Reset your ${safeApp} password</h2>
    <p>Hi ${safeName}, we received a request to reset your password.</p>
    <p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#F5A623;color:#291800;font-weight:700;text-decoration:none;border-radius:8px;">Reset Password</a></p>
    <p style="font-size:12px;color:#64748b;">This link expires in 1 hour. If you did not request this, you can safely ignore this email.</p>
  </div>`;
}
