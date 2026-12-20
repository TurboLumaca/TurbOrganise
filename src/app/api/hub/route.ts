import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { toNamed, type Col } from "@/lib/db-schema";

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

  // niente `content`/`plainText`: l'Hub non li mostra (prima si leggevano fino a 100 documenti interi)
  const workspace = { select: { name: true, slug: true } };
  const [assigned, created] = await Promise.all([
    prisma.page.findMany({
      where: { workspaceId: { in: wsIds }, isArchived: false, assigneeId: user.id },
      select: { id: true, title: true, icon: true, isDatabase: true, parentId: true, properties: true, updatedAt: true, workspace },
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
    prisma.page.findMany({
      where: { workspaceId: { in: wsIds }, isArchived: false, createdBy: user.id },
      select: { id: true, title: true, icon: true, visibility: true, updatedAt: true, workspace },
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
  ]);

  // le proprietà sono salvate per id di colonna: l'Hub le mostra per nome
  const parentIds = [...new Set(assigned.map((p) => p.parentId).filter((x): x is string => !!x))];
  const parents = await prisma.page.findMany({ where: { id: { in: parentIds }, isDatabase: true }, select: { id: true, databaseSchema: true } });
  const schemas = new Map(parents.map((p) => [p.id, (p.databaseSchema ? JSON.parse(p.databaseSchema) : []) as Col[]]));

  return NextResponse.json({
    assigned: assigned.map((p) => ({
      id: p.id, title: p.title, icon: p.icon, workspace: p.workspace.name,
      slug: p.workspace.slug, isDatabase: p.isDatabase,
      properties: p.properties ? toNamed(JSON.parse(p.properties), schemas.get(p.parentId ?? "") ?? []) : null,
      updatedAt: p.updatedAt,
    })),
    created: created.map((p) => ({
      id: p.id, title: p.title, icon: p.icon, workspace: p.workspace.name,
      slug: p.workspace.slug, visibility: p.visibility, updatedAt: p.updatedAt,
    })),
  });
}
