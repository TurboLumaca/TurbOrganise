import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { filterVisiblePages } from "@/lib/perm";
import { createPage } from "@/lib/pages";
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
  return NextResponse.json({ id: page.id, title: page.title, visibility: page.visibility });
});
