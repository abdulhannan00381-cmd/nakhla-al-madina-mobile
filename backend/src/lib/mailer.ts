import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export const mailConfigured = () => !!(env.SMTP_HOST && env.SMTP_FROM);

let transport: Transporter | null = null;
function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT ?? 465,
      secure: (env.SMTP_PORT ?? 465) === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Returns false when email is not configured (callers must handle that). */
export async function sendMail(to: string, subject: string, text: string, actionUrl?: string, actionLabel?: string): Promise<boolean> {
  if (!mailConfigured()) {
    logger.warn({ subject }, 'SMTP not configured; email not sent');
    return false;
  }
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#151D1B">
    <h2 style="color:#3F6B22">Nakhla Al Madina</h2>
    <p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>
    ${actionUrl ? `<p><a href="${escapeHtml(actionUrl)}" style="background:#3F6B22;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;display:inline-block">${escapeHtml(actionLabel ?? 'Open')}</a></p><p style="font-size:12px;color:#5C605F">${escapeHtml(actionUrl)}</p>` : ''}
  </div>`;
  await getTransport().sendMail({ from: env.SMTP_FROM, to, subject, text: actionUrl ? `${text}\n\n${actionUrl}` : text, html });
  return true;
}
