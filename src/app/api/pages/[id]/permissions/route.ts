import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage } from "@/lib/perm";

type Ctx = { params: Promise<{ id: string }> };

/** POST: invita un utente alla pagina (visibilità RESTRICTED, §3.1) */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const { email, accessLevel } = await bodyOf(req, z.object({ email: z.string().min(3).max(200), accessLevel: z.string().optional() }));
  const target = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!target) return NextResponse.json({ error: "Utente non trovato" }, { status: 404 });
  const page = await prisma.page.findUnique({ where: { id }, select: { workspaceId: true } });
  const member = page && (await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: page.workspaceId, userId: target.id } } }));
  if (!member) return NextResponse.json({ error: "Questa persona non è nel workspace: invitala prima da Impostazioni → Membri" }, { status: 400 });
  await prisma.pagePermission.upsert({
    where: { pageId_userId: { pageId: id, userId: target.id } },
    create: { pageId: id, userId: target.id, accessLevel: accessLevel === "VIEWER" ? "VIEWER" : "EDITOR" },
    update: { accessLevel: accessLevel === "VIEWER" ? "VIEWER" : "EDITOR" },
  });
  await prisma.page.update({ where: { id }, data: { visibility: "RESTRICTED" } });
  return NextResponse.json({ ok: true });
});

/** DELETE: revoca l'accesso di un utente */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const userId = req.nextUrl.searchParams.get("user_id");
  if (!userId) return NextResponse.json({ error: "user_id richiesto" }, { status: 400 });
  await prisma.pagePermission.deleteMany({ where: { pageId: id, userId } });
  const remaining = await prisma.pagePermission.count({ where: { pageId: id } });
  if (remaining === 0) {
    // senza più invitati la pagina torna privata del creatore, chiunque abbia revocato:
    // mai WORKSPACE, che la renderebbe visibile a tutto il workspace
    await prisma.page.updateMany({ where: { id, visibility: "RESTRICTED" }, data: { visibility: "PRIVATE" } });
  }
  return NextResponse.json({ ok: true });
}
