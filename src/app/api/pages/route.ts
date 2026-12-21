import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { createPage, visibleTo } from "@/lib/pages";
import { syncTwoWay } from "@/lib/relations";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";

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

  // Elenco LEGGERO per l'albero (nessuna proprietà né schema). Con parent_id: le righe di quel database, con proprietà.
  const parentId = req.nextUrl.searchParams.get("parent_id");
  const pages = await prisma.page.findMany({
    where: { workspaceId: wsId, isArchived: false, ...(parentId ? { parentId } : {}) },
    select: {
      id: true, parentId: true, title: true, icon: true, isDatabase: true,
      visibility: true, createdBy: true, updatedAt: true, version: true,
      assigneeId: true, createdAt: true, sortOrder: true,
      ...(parentId ? { properties: true, coverUrl: true } : {}),
      creator: { select: { name: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  const visible = await visibleTo(pages, user.id);
  return NextResponse.json(
    visible.map((p) => ({
      ...p,
      ...("properties" in p ? { properties: p.properties ? JSON.parse(p.properties as string) : null } : {}),
      canWrite: membership.role !== "VIEWER" && (p.createdBy === user.id || p.visibility === "WORKSPACE"),
    }))
  );
}

const NewPageBody = z.object({
  workspace_id: z.string().min(1),
  parent_id: z.string().nullish(),
  title: z.union([z.string().max(500), z.number()]).nullish(),
  icon: z.string().max(100).nullish(),
  is_database: z.boolean().optional(),
  database_schema: z.array(z.record(z.string(), z.unknown())).nullish(),
  properties: z.record(z.string(), z.unknown()).nullish(),
  content: z.array(z.unknown()).nullish(),
  visibility: z.enum(["PRIVATE", "RESTRICTED", "WORKSPACE"]).optional(),
});

/** POST /api/pages — crea pagina, sottopagina, database o riga di database */
export const POST = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const b = await bodyOf(req, NewPageBody);
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: b.workspace_id, userId: user.id } },
  });
  if (!membership) return NextResponse.json({ error: "Workspace non accessibile" }, { status: 403 });
  const page = await createPage(
    {
      workspaceId: b.workspace_id,
      parentId: b.parent_id,
      createdBy: user.id,
      title: b.title === undefined || b.title === null ? null : String(b.title),
      icon: b.icon,
      isDatabase: b.is_database,
      databaseSchema: b.database_schema,
      properties: b.properties,
      content: b.content ?? [],
      visibility: b.visibility,
    },
    user
  );
  if (b.properties && b.parent_id) await syncTwoWay(page.id, null, page.properties);
  return NextResponse.json({ id: page.id, title: page.title, visibility: page.visibility });
});
