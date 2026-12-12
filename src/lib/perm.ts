import { prisma } from "./db";

export type UserRef = { id: string };

/**
 * Regole di visibilità (specifiche §3.1):
 * - PRIVATE:    visibile SOLO al creatore. Nessun altro membro/admin può vederla
 *               nell'albero, nelle ricerche o via API.
 * - RESTRICTED: visibile solo agli utenti invitati con PagePermission.
 * - WORKSPACE:  visibile a tutti i membri del workspace.
 */
export async function canReadPage(pageId: string, user: UserRef): Promise<boolean> {
  const page = await prisma.page.findUnique({ where: { id: pageId }, include: { permissions: true } });
  if (!page || page.isArchived) return false;
  if (page.createdBy === user.id) return true;
  if (page.visibility === "PRIVATE") return false; // privacy assoluta
  if (page.visibility === "RESTRICTED")
    return page.permissions.some((p) => p.userId === user.id);
  // WORKSPACE: bisogna essere membri del workspace
  const m = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: page.workspaceId, userId: user.id } },
  });
  return !!m;
}

export async function canWritePage(pageId: string, user: UserRef): Promise<boolean> {
  const page = await prisma.page.findUnique({ where: { id: pageId }, include: { permissions: true } });
  if (!page || page.isArchived) return false;
  if (page.createdBy === user.id) return true;
  if (page.visibility === "PRIVATE") return false;
  if (page.visibility === "RESTRICTED")
    return page.permissions.some((p) => p.userId === user.id && p.accessLevel === "EDITOR");
  const m = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: page.workspaceId, userId: user.id } },
  });
  return !!m; // tutti i membri del workspace possono modificare (MVP)
}

export function filterVisiblePages<T extends { visibility: string; createdBy: string; id: string }>(
  pages: T[],
  userId: string,
  permissionUserIds: Set<string>
) {
  return pages.filter((p) => {
    if (p.createdBy === userId) return true;
    if (p.visibility === "PRIVATE") return false;
    if (p.visibility === "RESTRICTED") return permissionUserIds.has(p.id);
    return true;
  });
}

/** Come canWritePage, ma per molte pagine con 2 sole query (riordino di centinaia di righe). */
export async function canWriteMany(pageIds: string[], user: UserRef): Promise<boolean> {
  if (pageIds.length === 0) return true;
  const pages = await prisma.page.findMany({ where: { id: { in: pageIds } }, include: { permissions: true } });
  if (pages.length !== new Set(pageIds).size) return false;
  const wsIds = [...new Set(pages.map((p) => p.workspaceId))];
  const members = new Set(
    (await prisma.workspaceMember.findMany({ where: { userId: user.id, workspaceId: { in: wsIds } } })).map((m) => m.workspaceId)
  );
  return pages.every((p) => {
    if (p.isArchived) return false;
    if (p.createdBy === user.id) return true;
    if (p.visibility === "PRIVATE") return false;
    if (p.visibility === "RESTRICTED") return p.permissions.some((x) => x.userId === user.id && x.accessLevel === "EDITOR");
    return members.has(p.workspaceId);
  });
}
