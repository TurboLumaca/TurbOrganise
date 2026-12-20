import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAssign, assertSeat, canManage, requireRole } from "@/lib/members";

/** GET /api/users?workspace_id=... — membri del workspace (per menzioni, assegnatari, inviti) */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const wsId = req.nextUrl.searchParams.get("workspace_id");
  if (!wsId) return NextResponse.json({ error: "workspace_id richiesto" }, { status: 400 });
  const mine = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: wsId, userId: user.id } },
  });
  if (!mine) return NextResponse.json({ error: "Workspace non accessibile" }, { status: 403 });
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: wsId },
    include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
  });
  return NextResponse.json(members.map((m) => ({ ...m.user, role: m.role })));
}

/** POST /api/users — aggiunge subito al workspace un utente già registrato (per email). Per chi non ha account: inviti. */
export const POST = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { workspace_id, email, role } = await bodyOf(
    req,
    z.object({ workspace_id: z.string().min(1), email: z.string().min(3).max(200), role: z.enum(["ADMIN", "EDITOR", "VIEWER"]).default("EDITOR") })
  );
  const me = await requireRole(workspace_id, user.id, canManage, "Solo proprietario e admin possono invitare");
  assertCanAssign(me, null, role);
  const target = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!target) return NextResponse.json({ error: "Utente non trovato: mandagli un invito" }, { status: 404 });
  if (!(await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: workspace_id, userId: target.id } } })))
    await assertSeat(workspace_id, target.email);
  await prisma.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId: workspace_id, userId: target.id } },
    create: { workspaceId: workspace_id, userId: target.id, role },
    update: {},
  });
  return NextResponse.json({ ok: true });
});
