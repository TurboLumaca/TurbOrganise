import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * GET /api/hub — Vista globale "Il mio Hub / Le mie Task" (§3.1):
 * aggrega le pagine/task assegnate all'utente e le pagine create,
 * da TUTTI i workspace a cui ha accesso.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });

  const memberships = await prisma.workspaceMember.findMany({ where: { userId: user.id } });
  const wsIds = memberships.map((m) => m.workspaceId);

  const assigned = await prisma.page.findMany({
    where: { workspaceId: { in: wsIds }, isArchived: false, assigneeId: user.id },
    include: { workspace: { select: { name: true, slug: true } } },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  const created = await prisma.page.findMany({
    where: { workspaceId: { in: wsIds }, isArchived: false, createdBy: user.id },
    include: { workspace: { select: { name: true, slug: true } } },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  return NextResponse.json({
    assigned: assigned.map((p) => ({
      id: p.id, title: p.title, icon: p.icon, workspace: p.workspace.name,
      slug: p.workspace.slug, isDatabase: p.isDatabase,
      properties: p.properties ? JSON.parse(p.properties) : null,
      updatedAt: p.updatedAt,
    })),
    created: created.map((p) => ({
      id: p.id, title: p.title, icon: p.icon, workspace: p.workspace.name,
      slug: p.workspace.slug, visibility: p.visibility, updatedAt: p.updatedAt,
    })),
  });
}
