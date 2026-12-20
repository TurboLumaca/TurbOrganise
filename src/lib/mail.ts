/**
 * Invio email (inviti e notifiche). Facoltativo: usa Resend se RESEND_API_KEY è impostata (mittente: MAIL_FROM,
 * es. "TurbOrganise <inviti@tuodominio.it>"). Senza chiave non invia nulla: l'app mostra
 * il link d'invito da copiare e mandare a mano.
 */
export type MailResult = { sent: boolean; error?: string };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Email semplice (notifiche). Senza RESEND_API_KEY non fa nulla. */
export async function sendMail(opts: { to: string; subject: string; text: string }): Promise<MailResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { sent: false };
  const from = process.env.MAIL_FROM || "TurbOrganise <onboarding@resend.dev>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [opts.to], subject: opts.subject, text: opts.text }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok ? { sent: true } : { sent: false, error: `Invio email non riuscito (${res.status})` };
  } catch {
    return { sent: false, error: "Invio email non riuscito" };
  }
}

export async function sendInviteEmail(opts: { to: string; inviter: string; workspace: string; role: string; url: string }): Promise<MailResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { sent: false };
  const from = process.env.MAIL_FROM || "TurbOrganise <onboarding@resend.dev>";
  const roleLabel = ({ ADMIN: "admin", EDITOR: "editor", VIEWER: "lettore" } as Record<string, string>)[opts.role] || opts.role.toLowerCase();
  const subject = `${opts.inviter} ti ha invitato su TurbOrganise`;
  const text = `${opts.inviter} ti ha invitato nel workspace «${opts.workspace}» come ${roleLabel}.\n\nAccetta l'invito: ${opts.url}\n\nIl link scade fra 7 giorni.`;
  const html = `<p>${esc(opts.inviter)} ti ha invitato nel workspace <b>${esc(opts.workspace)}</b> come ${esc(roleLabel)}.</p>
<p><a href="${esc(opts.url)}">Accetta l'invito</a></p><p style="color:#888;font-size:12px">Il link scade fra 7 giorni.</p>`;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [opts.to], subject, text, html }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { sent: false, error: `Invio email non riuscito (${res.status})` };
    return { sent: true };
  } catch {
    return { sent: false, error: "Invio email non riuscito" };
  }
}
