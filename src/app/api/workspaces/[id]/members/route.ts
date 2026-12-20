import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAssign, canManage, maxMembers, normRole, requireRole } from "@/lib/members";

type Ctx = { params: Promise<{ id: string }> };

/** GET: membri del workspace; a proprietario/admin anche gli inviti in attesa. */
export const GET = route(async (_req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const me = await requireRole(id, user.id, () => true);
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: id },
    include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
  });
  const order = { OWNER: 0, ADMIN: 1, EDITOR: 2, VIEWER: 3 } as const;
  const list = members
    .map((m) => ({ ...m.user, role: normRole(m.role) ?? "EDITOR" }))
    .sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name));
  const invitations = canManage(me)
    ? (await prisma.invitation.findMany({
        where: { workspaceId: id, acceptedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
      })).map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt, createdAt: i.createdAt }))
    : [];
  return NextResponse.json({ myRole: me, members: list, invitations, maxMembers: maxMembers() });
});

/** PATCH { userId, role }: cambia ruolo (proprietario/admin, con i limiti di assertCanAssign). */
export const PATCH = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const { userId, role } = await bodyOf(req, z.object({ userId: z.string().min(1), role: z.enum(["ADMIN", "EDITOR", "VIEWER"]) }));
  const me = await requireRole(id, user.id, canManage, "Solo proprietario e admin gestiscono i membri");
  const target = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: id, userId } } });
  if (!target) return NextResponse.json({ error: "Membro non trovato" }, { status: 404 });
  if (userId === user.id) return NextResponse.json({ error: "Non puoi cambiare il tuo ruolo" }, { status: 400 });
  assertCanAssign(me, normRole(target.role), role);
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: id, userId } }, data: { role } });
  return NextResponse.json({ ok: true });
});

/**
 * DELETE ?user_id=: rimuove un membro (proprietario/admin) o esce dal workspace (se stessi, non il proprietario).
 * Toglie anche le condivisioni puntuali sulle pagine del workspace.
 */
export const DELETE = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const userId = req.nextUrl.searchParams.get("user_id");
  if (!userId) return NextResponse.json({ error: "user_id richiesto" }, { status: 400 });
  const me = await requireRole(id, user.id, () => true);
  const target = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: id, userId } } });
  if (!target) return NextResponse.json({ error: "Membro non trovato" }, { status: 404 });
  const targetRole = normRole(target.role);
  if (targetRole === "OWNER") return NextResponse.json({ error: "Il proprietario non può essere rimosso" }, { status: 400 });
  if (userId !== user.id) assertCanAssign(me, targetRole, null);
  await prisma.$transaction([
    prisma.pagePermission.deleteMany({ where: { userId, page: { workspaceId: id } } }),
    prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId: id, userId } } }),
  ]);
  return NextResponse.json({ ok: true });
});
