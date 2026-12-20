import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canReadPage, canWritePage } from "@/lib/perm";
import { notify } from "@/lib/notify";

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
export async function POST(req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user)) && !(await canReadPage(id, user)))
    return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const payload = await req.json().catch(() => ({}));
  const body = typeof payload.body === "string" ? payload.body : "";
  if (!body.trim()) return NextResponse.json({ error: "Commento vuoto" }, { status: 400 });
  // Thread: la risposta si attacca sempre al commento radice della stessa pagina
  let parentId: string | null = null;
  if (typeof payload.parentId === "string" && payload.parentId) {
    const parent = await prisma.comment.findUnique({ where: { id: payload.parentId } });
    if (!parent || parent.pageId !== id) return NextResponse.json({ error: "Thread non trovato" }, { status: 400 });
    parentId = parent.parentId || parent.id;
  }
  const blockId = !parentId && typeof payload.blockId === "string" ? payload.blockId.slice(0, 64) || null : null;
  const quote = !parentId && typeof payload.quote === "string" ? payload.quote.slice(0, 500) || null : null;
  const comment = await prisma.comment.create({ data: { pageId: id, userId: user.id, body, parentId, blockId, quote } });
  if (parentId) await prisma.comment.update({ where: { id: parentId }, data: { resolved: false } });
  // Notifiche: @menzioni (nomi composti o solo il nome di battesimo, tra i membri del workspace)
  // e risposte nel thread (a chi ha scritto nel thread).
  const page = await prisma.page.findUnique({ where: { id } });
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
    await notify(mentioned, { kind: "comment_mention", actor: user, pageId: id, text: `${user.name} ti ha menzionato in un commento su «${page.title}»: ${snippet}`, origin: req.nextUrl.origin });
    if (parentId) {
      const thread = await prisma.comment.findMany({ where: { OR: [{ id: parentId }, { parentId }] }, select: { userId: true } });
      const others = thread.map((c) => c.userId).filter((u) => !mentioned.has(u));
      await notify(others, { kind: "reply", actor: user, pageId: id, text: `${user.name} ha risposto a un commento su «${page.title}»: ${snippet}`, origin: req.nextUrl.origin });
    }
  }
  const full = await prisma.comment.findUnique({ where: { id: comment.id }, include: { user: { select: { id: true, name: true } } } });
  return NextResponse.json(full);
}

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
