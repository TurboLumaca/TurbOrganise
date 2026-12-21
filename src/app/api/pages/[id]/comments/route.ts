import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canReadPage, canWritePage } from "@/lib/perm";
import { addComment } from "@/lib/comments";
import { route } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET: commenti della pagina (solo chi può leggere) */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canReadPage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const comments = await prisma.comment.findMany({
    where: { pageId: id },
    include: { user: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(comments);
}

/** POST: nuovo commento con supporto @utente e @pagina (§3.4) */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user)) && !(await canReadPage(id, user)))
    return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const payload = await req.json().catch(() => ({}));
  const full = await addComment(id, user, { body: typeof payload.body === "string" ? payload.body : "", parentId: payload.parentId, blockId: payload.blockId, quote: payload.quote }, req.nextUrl.origin);
  return NextResponse.json(full);
});

/** PATCH { commentId, resolved?, body? } — risolve/riapre un thread o modifica il proprio commento. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canReadPage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const payload = await req.json().catch(() => ({}));
  const c = typeof payload.commentId === "string" ? await prisma.comment.findUnique({ where: { id: payload.commentId } }) : null;
  if (!c || c.pageId !== id) return NextResponse.json({ error: "Commento non trovato" }, { status: 404 });
  const data: { resolved?: boolean; body?: string } = {};
  if (typeof payload.resolved === "boolean") {
    if (c.parentId) return NextResponse.json({ error: "Si risolve il thread, non la risposta" }, { status: 400 });
    data.resolved = payload.resolved;
  }
  if (typeof payload.body === "string") {
    if (c.userId !== user.id) return NextResponse.json({ error: "Puoi modificare solo i tuoi commenti" }, { status: 403 });
    if (!payload.body.trim()) return NextResponse.json({ error: "Commento vuoto" }, { status: 400 });
    data.body = payload.body;
  }
  const up = await prisma.comment.update({ where: { id: c.id }, data, include: { user: { select: { id: true, name: true } } } });
  return NextResponse.json(up);
}

/** DELETE ?commentId= — elimina il proprio commento (con le risposte, se è la radice del thread). */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const commentId = req.nextUrl.searchParams.get("commentId") || "";
  const c = await prisma.comment.findUnique({ where: { id: commentId } });
  if (!c || c.pageId !== id) return NextResponse.json({ error: "Commento non trovato" }, { status: 404 });
  if (c.userId !== user.id) return NextResponse.json({ error: "Puoi eliminare solo i tuoi commenti" }, { status: 403 });
  await prisma.comment.deleteMany({ where: { OR: [{ id: c.id }, { parentId: c.id }] } });
  return NextResponse.json({ ok: true });
}
