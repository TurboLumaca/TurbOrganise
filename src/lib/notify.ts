import { prisma } from "./db";
import { canReadPage } from "./perm";
import { sendMail } from "./mail";
import { appOrigin } from "./members";

export type NotifyKind = "mention" | "comment_mention" | "reply" | "joined";

/** userId delle menzioni @persona presenti nel contenuto dell'editor (JSON dei blocchi). */
export function mentionedUserIds(contentJson: string | null | undefined): Set<string> {
  const ids = new Set<string>();
  if (!contentJson) return ids;
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (o.type === "mention" && o.props && typeof (o.props as Record<string, unknown>).userId === "string")
      ids.add((o.props as Record<string, string>).userId);
    for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
  };
  try {
    walk(JSON.parse(contentJson));
  } catch {
    /* contenuto non JSON: nessuna menzione */
  }
  return ids;
}

/**
 * Crea le notifiche in-app (solo per chi può leggere la pagina, mai a se stessi) e,
 * se è configurato l'invio email, manda anche una mail breve con il link.
 */
export async function notify(
  recipients: Iterable<string>,
  n: { kind: NotifyKind; actor: { id: string; name: string }; pageId?: string | null; text: string; origin?: string }
) {
  const ids = [...new Set(recipients)].filter((id) => id && id !== n.actor.id);
  if (ids.length === 0) return 0;
  const allowed: string[] = [];
  for (const id of ids) if (!n.pageId || (await canReadPage(n.pageId, { id }))) allowed.push(id);
  if (allowed.length === 0) return 0;
  await prisma.notification.createMany({
    data: allowed.map((userId) => ({ userId, actorName: n.actor.name, kind: n.kind, pageId: n.pageId ?? null, text: n.text.slice(0, 300) })),
  });
  if (process.env.RESEND_API_KEY) {
    const users = await prisma.user.findMany({ where: { id: { in: allowed } }, select: { email: true } });
    let link = "";
    if (n.pageId && n.origin) {
      const p = await prisma.page.findUnique({ where: { id: n.pageId }, select: { workspace: { select: { slug: true } } } });
      if (p) link = `${appOrigin(n.origin)}/w/${p.workspace.slug}?p=${n.pageId}`;
    }
    await Promise.all(
      users.map((u) => sendMail({ to: u.email, subject: `${n.actor.name} su TurbOrganise`, text: `${n.text}${link ? `\n\nApri: ${link}` : ""}` }))
    );
  }
  return allowed.length;
}
