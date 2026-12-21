import { prisma } from "./db";
import { filterVisiblePages, hiddenByAncestors } from "./perm";

/** Cerca riferimenti alla pagina nel JSON dei blocchi (link [[ ]], blocco «Pagina», menzioni di pagina). */
function references(content: string | null, id: string) {
  if (!content || !content.includes(id)) return false;
  let found = false;
  const walk = (node: unknown) => {
    if (found || !node) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node === "object") {
      const rec = node as Record<string, unknown>;
      const props = rec.props as Record<string, unknown> | undefined;
      if (props?.pageId === id) { found = true; return; }
      Object.values(rec).forEach(walk);
    }
  };
  try { walk(JSON.parse(content)); } catch { return false; }
  return found;
}

/** Pagine visibili all'utente che contengono un link a questa pagina. Usata da REST e MCP. */
export async function findBacklinks(pageId: string, userId: string) {
  const page = await prisma.page.findUnique({ where: { id: pageId }, select: { workspaceId: true } });
  if (!page) return null;
  const candidates = await prisma.page.findMany({
    where: { workspaceId: page.workspaceId, isArchived: false, id: { not: pageId }, content: { contains: pageId } },
    select: { id: true, title: true, icon: true, content: true, visibility: true, createdBy: true },
  });
  const permIds = new Set((await prisma.pagePermission.findMany({ where: { userId } })).map((p) => p.pageId));
  const own = filterVisiblePages(candidates, userId, permIds);
  const hidden = await hiddenByAncestors(own.map((p) => p.id), userId);
  return own.filter((p) => !hidden.has(p.id) && references(p.content, pageId)).map((p) => ({ id: p.id, title: p.title || "Senza titolo", icon: p.icon }));
}
