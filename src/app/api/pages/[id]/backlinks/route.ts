import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canReadPage, filterVisiblePages, hiddenByAncestors } from "@/lib/perm";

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

/** GET: pagine visibili all'utente che contengono un link a questa pagina. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canReadPage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const page = await prisma.page.findUnique({ where: { id }, select: { workspaceId: true } });
  if (!page) return NextResponse.json({ error: "Pagina non trovata" }, { status: 404 });
  const candidates = await prisma.page.findMany({
    where: { workspaceId: page.workspaceId, isArchived: false, id: { not: id }, content: { contains: id } },
    select: { id: true, title: true, icon: true, content: true, visibility: true, createdBy: true },
  });
  const permIds = new Set((await prisma.pagePermission.findMany({ where: { userId: user.id } })).map((p) => p.pageId));
  const own = filterVisiblePages(candidates, user.id, permIds);
  const hidden = await hiddenByAncestors(own.map((p) => p.id), user.id);
  const visible = own.filter((p) => !hidden.has(p.id) && references(p.content, id));
  return NextResponse.json(visible.map((p) => ({ id: p.id, title: p.title || "Senza titolo", icon: p.icon })));
}
