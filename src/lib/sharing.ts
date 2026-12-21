import { prisma } from "./db";
import { HttpError } from "./http";

/** Invita un utente (già nel workspace) a una pagina: la pagina diventa RESTRICTED. Usata da REST e MCP. */
export async function sharePage(pageId: string, email: string, accessLevel?: string) {
  const target = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!target) throw new HttpError(404, "Utente non trovato");
  const page = await prisma.page.findUnique({ where: { id: pageId }, select: { workspaceId: true } });
  const member = page && (await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: page.workspaceId, userId: target.id } } }));
  if (!member) throw new HttpError(400, "Questa persona non è nel workspace: invitala prima da Impostazioni → Membri");
  const level = accessLevel === "VIEWER" ? "VIEWER" : "EDITOR";
  await prisma.pagePermission.upsert({
    where: { pageId_userId: { pageId, userId: target.id } },
    create: { pageId, userId: target.id, accessLevel: level },
    update: { accessLevel: level },
  });
  await prisma.page.update({ where: { id: pageId }, data: { visibility: "RESTRICTED" } });
  return { userId: target.id, name: target.name, accessLevel: level };
}

/** Revoca l'accesso; senza più invitati la pagina torna PRIVATE (mai WORKSPACE). */
export async function unsharePage(pageId: string, userId: string) {
  await prisma.pagePermission.deleteMany({ where: { pageId, userId } });
  const remaining = await prisma.pagePermission.count({ where: { pageId } });
  if (remaining === 0) await prisma.page.updateMany({ where: { id: pageId, visibility: "RESTRICTED" }, data: { visibility: "PRIVATE" } });
}
