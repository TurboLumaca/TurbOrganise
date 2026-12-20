import { prisma } from "./db";
import { normRole } from "./members";

export type UserRef = { id: string };

/**
 * Regole di visibilità (specifiche §3.1):
 * - PRIVATE:    visibile SOLO al creatore. Nessun altro membro/admin può vederla
 *               nell'albero, nelle ricerche o via API.
 * - RESTRICTED: visibile solo agli utenti invitati con PagePermission.
 * - WORKSPACE:  visibile a tutti i membri del workspace.
 */
export async function canReadPage(pageId: string, user: UserRef): Promise<boolean> {
  return (await canReadOwn(pageId, user)) && (await ancestorsAllow(pageId, user.id));
}

async function canReadOwn(pageId: string, user: UserRef): Promise<boolean> {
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
  return (await canWriteOwn(pageId, user)) && (await ancestorsAllow(pageId, user.id));
}

async function canWriteOwn(pageId: string, user: UserRef): Promise<boolean> {
  const page = await prisma.page.findUnique({ where: { id: pageId }, include: { permissions: true } });
  if (!page || page.isArchived) return false;
  // Condivisione puntuale come EDITOR: vale anche per chi nel workspace è lettore
  if (page.visibility === "RESTRICTED" && page.permissions.some((p) => p.userId === user.id && p.accessLevel === "EDITOR")) return true;
  // VIEWER del workspace: per il resto sola lettura, anche sulle pagine create prima del cambio di ruolo
  const role = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: page.workspaceId, userId: user.id } },
  });
  if (normRole(role?.role) === "VIEWER") return false;
  if (page.createdBy === user.id) return true;
  if (page.visibility === "PRIVATE") return false;
  if (page.visibility === "RESTRICTED") return false;
  return !!role; // OWNER/ADMIN/EDITOR modificano le pagine condivise col workspace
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
  if ((await hiddenByAncestors(pageIds, user.id)).size > 0) return false;
  const wsIds = [...new Set(pages.map((p) => p.workspaceId))];
  const ms = await prisma.workspaceMember.findMany({ where: { userId: user.id, workspaceId: { in: wsIds } } });
  const members = new Set(ms.map((m) => m.workspaceId));
  const viewerIn = new Set(ms.filter((m) => normRole(m.role) === "VIEWER").map((m) => m.workspaceId));
  return pages.every((p) => {
    if (p.isArchived) return false;
    if (p.visibility === "RESTRICTED" && p.permissions.some((x) => x.userId === user.id && x.accessLevel === "EDITOR")) return true;
    if (viewerIn.has(p.workspaceId)) return false;
    if (p.createdBy === user.id) return true;
    if (p.visibility === "PRIVATE") return false;
    if (p.visibility === "RESTRICTED") return p.permissions.some((x) => x.userId === user.id && x.accessLevel === "EDITOR");
    return members.has(p.workspaceId);
  });
}

type Node = { id: string; parentId: string | null; visibility: string; createdBy: string };

/** Regola propria di una pagina (senza guardare i genitori). La membership del workspace è verificata altrove. */
function ownRule(n: Node, userId: string, permIds: Set<string>) {
  if (n.createdBy === userId) return true;
  if (n.visibility === "PRIVATE") return false;
  if (n.visibility === "RESTRICTED") return permIds.has(n.id);
  return true;
}

/**
 * Ereditarietà: una pagina è visibile solo se lo sono anche tutti i suoi genitori
 * (una figlia WORKSPACE sotto una PRIVATE di un altro utente resta nascosta).
 * Restituisce gli id, tra quelli dati, nascosti da un antenato.
 */
export async function hiddenByAncestors(ids: string[], userId: string): Promise<Set<string>> {
  const hidden = new Set<string>();
  if (ids.length === 0) return hidden;
  const ws = await prisma.page.findMany({ where: { id: { in: ids } }, select: { workspaceId: true }, distinct: ["workspaceId"] });
  const nodes = await prisma.page.findMany({
    where: { workspaceId: { in: ws.map((w) => w.workspaceId) } },
    select: { id: true, parentId: true, visibility: true, createdBy: true },
  });
  const permIds = new Set((await prisma.pagePermission.findMany({ where: { userId } })).map((p) => p.pageId));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const memo = new Map<string, boolean>(); // true = bloccata da sé o da un antenato
  const blocked = (id: string, depth = 0): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const n = byId.get(id);
    if (!n || depth > 100) return false;
    const r = !ownRule(n, userId, permIds) || (n.parentId ? blocked(n.parentId, depth + 1) : false);
    memo.set(id, r);
    return r;
  };
  for (const id of ids) {
    const n = byId.get(id);
    if (n?.parentId && blocked(n.parentId)) hidden.add(id);
  }
  return hidden;
}

async function ancestorsAllow(pageId: string, userId: string) {
  return !(await hiddenByAncestors([pageId], userId)).has(pageId);
}

/** Lettura e scrittura in un colpo solo (una sola lettura della pagina e degli antenati). */
export async function pageAccess(pageId: string, user: UserRef): Promise<{ read: boolean; write: boolean }> {
  if (!(await canReadOwn(pageId, user)) || !(await ancestorsAllow(pageId, user.id))) return { read: false, write: false };
  return { read: true, write: await canWriteOwn(pageId, user) };
}
