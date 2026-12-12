import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage, filterVisiblePages } from "@/lib/perm";

/**
 * GET /api/pages?workspace_id=...&parent_id=...
 * Elenco pagine visibili dell'albero (filtra PRIVATE/RESTRICTED secondo §3.1).
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const wsId = req.nextUrl.searchParams.get("workspace_id");
  if (!wsId) return NextResponse.json({ error: "workspace_id richiesto" }, { status: 400 });
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: wsId, userId: user.id } },
  });
  if (!membership) return NextResponse.json({ error: "Workspace non accessibile" }, { status: 403 });

  const pages = await prisma.page.findMany({
    where: { workspaceId: wsId, isArchived: false },
    select: {
      id: true, parentId: true, title: true, icon: true, isDatabase: true,
      visibility: true, createdBy: true, updatedAt: true, version: true,
      properties: true, assigneeId: true, isArchived: true, databaseSchema: true,
      createdAt: true, sortOrder: true,
      creator: { select: { name: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  const permIds = new Set(
    (await prisma.pagePermission.findMany({ where: { userId: user.id } })).map((p) => p.pageId)
  );
  const visible = filterVisiblePages(pages, user.id, permIds);
  return NextResponse.json(
    visible.map((p) => ({
      ...p,
      properties: p.properties ? JSON.parse(p.properties) : null,
      databaseSchema: p.databaseSchema ? JSON.parse(p.databaseSchema) : null,
      canWrite: p.createdBy === user.id || p.visibility === "WORKSPACE",
    }))
  );
}

/** POST /api/pages — crea pagina, sottopagina, database o riga di database */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const body = await req.json();
  const { workspace_id, parent_id, title, icon, is_database, database_schema, properties, content, visibility } = body;
  if (!workspace_id) return NextResponse.json({ error: "workspace_id richiesto" }, { status: 400 });
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: workspace_id, userId: user.id } },
  });
  if (!membership) return NextResponse.json({ error: "Workspace non accessibile" }, { status: 403 });

  let parentIsDb = false;
  let rowProps: Record<string, unknown> | null = properties && typeof properties === "object" ? { ...properties } : null;
  if (parent_id) {
    const parent = await prisma.page.findUnique({ where: { id: parent_id } });
    if (!parent || parent.workspaceId !== workspace_id || parent.isArchived)
      return NextResponse.json({ error: "Pagina padre non valida" }, { status: 400 });
    const canWrite = await canWritePage(parent.id, user);
    if (!canWrite) return NextResponse.json({ error: "Accesso negato alla pagina padre" }, { status: 403 });
    parentIsDb = parent.isDatabase;
    if (parentIsDb) {
      // Proprietà ID: numero progressivo per database, assegnato alla creazione della riga
      const siblings = await prisma.page.findMany({ where: { parentId: parent.id }, select: { properties: true } });
      let max = 0;
      for (const s of siblings) {
        try { max = Math.max(max, Number(JSON.parse(s.properties || "{}").__id) || 0); } catch {}
      }
      rowProps = { ...(rowProps || {}), __id: Math.max(max, siblings.length) + 1 };
    }
  }

  const page = await prisma.page.create({
    data: {
      workspaceId: workspace_id,
      parentId: parent_id || null,
      createdBy: user.id,
      title: title === undefined || title === null
        ? (parentIsDb ? "Nuova riga" : "Senza titolo")
        : String(title),
      icon: icon || (parentIsDb ? "📄" : null),
      isDatabase: !!is_database,
      databaseSchema: database_schema ? JSON.stringify(database_schema) : null,
      properties: rowProps ? JSON.stringify(rowProps) : null,
      content: JSON.stringify(content || []),
      // Regola §3.1: default PRIVATA (privacy assoluta), le righe di DB ereditano WORKSPACE
      visibility: visibility || (parentIsDb ? "WORKSPACE" : "PRIVATE"),
    },
  });
  return NextResponse.json({ id: page.id, title: page.title, visibility: page.visibility });
}
