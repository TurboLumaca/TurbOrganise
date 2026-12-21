import { prisma } from "./db";
import { HttpError } from "./http";
import { notify } from "./notify";

export type NewComment = { body: string; parentId?: string | null; blockId?: string | null; quote?: string | null };

/** Crea un commento (o una risposta in un thread) e invia le notifiche di @menzione e risposta. Usata da REST e MCP. */
export async function addComment(pageId: string, user: { id: string; name: string }, input: NewComment, origin: string) {
  const body = typeof input.body === "string" ? input.body : "";
  if (!body.trim()) throw new HttpError(400, "Commento vuoto");
  // Thread: la risposta si attacca sempre al commento radice della stessa pagina
  let parentId: string | null = null;
  if (typeof input.parentId === "string" && input.parentId) {
    const parent = await prisma.comment.findUnique({ where: { id: input.parentId } });
    if (!parent || parent.pageId !== pageId) throw new HttpError(400, "Thread non trovato");
    parentId = parent.parentId || parent.id;
  }
  const blockId = !parentId && typeof input.blockId === "string" ? input.blockId.slice(0, 64) || null : null;
  const quote = !parentId && typeof input.quote === "string" ? input.quote.slice(0, 500) || null : null;
  const comment = await prisma.comment.create({ data: { pageId, userId: user.id, body, parentId, blockId, quote } });
  if (parentId) await prisma.comment.update({ where: { id: parentId }, data: { resolved: false } });
  // Notifiche: @menzioni (nomi composti o solo il nome di battesimo, tra i membri del workspace)
  // e risposte nel thread (a chi ha scritto nel thread).
  const page = await prisma.page.findUnique({ where: { id: pageId } });
  if (page) {
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: page.workspaceId },
      include: { user: { select: { id: true, name: true } } },
    });
    const mentioned = new Set<string>();
    for (const m of members) {
      const u = m.user;
      if (!u.name || u.id === user.id) continue;
      const fullMatch = body.includes(`@${u.name}`);
      const firstWord = u.name.split(/\s+/)[0];
      const tokenMatch =
        firstWord.length >= 3 &&
        new RegExp(`@${firstWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`).test(body);
      if (fullMatch || tokenMatch) mentioned.add(u.id);
    }
    const snippet = body.length > 120 ? `${body.slice(0, 120)}…` : body;
    await notify(mentioned, { kind: "comment_mention", actor: user, pageId, text: `${user.name} ti ha menzionato in un commento su «${page.title}»: ${snippet}`, origin });
    if (parentId) {
      const thread = await prisma.comment.findMany({ where: { OR: [{ id: parentId }, { parentId }] }, select: { userId: true } });
      const others = thread.map((c) => c.userId).filter((u) => !mentioned.has(u));
      await notify(others, { kind: "reply", actor: user, pageId, text: `${user.name} ha risposto a un commento su «${page.title}»: ${snippet}`, origin });
    }
  }
  return prisma.comment.findUniqueOrThrow({ where: { id: comment.id }, include: { user: { select: { id: true, name: true } } } });
}
