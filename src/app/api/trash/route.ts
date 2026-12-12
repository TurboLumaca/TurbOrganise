import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage } from "@/lib/perm";

/** GET /api/trash?workspace_id=... — pagine nel cestino (soft-delete §3.4) */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const wsId = req.nextUrl.searchParams.get("workspace_id");
  if (!wsId) return NextResponse.json({ error: "workspace_id richiesto" }, { status: 400 });
  const pages = await prisma.page.findMany({
    where: { workspaceId: wsId, isArchived: true, createdBy: user.id },
    orderBy: { archivedAt: "desc" },
    select: { id: true, title: true, icon: true, archivedAt: true },
  });
  return NextResponse.json(pages);
}

/** POST: ripristina dal cestino */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await req.json();
  const page = await prisma.page.findUnique({ where: { id } });
  if (!page || page.createdBy !== user.id) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  await prisma.page.update({ where: { id }, data: { isArchived: false, archivedAt: null } });
  // Ripristina anche i figli archiviati nello stesso momento
  await prisma.page.updateMany({ where: { parentId: id, isArchived: true }, data: { isArchived: false, archivedAt: null } });
  return NextResponse.json({ ok: true });
}

/** DELETE: eliminazione definitiva */
export async function DELETE(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id");
  const page = await prisma.page.findUnique({ where: { id: id || "" } });
  if (!page || page.createdBy !== user.id) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  await prisma.page.delete({ where: { id: id || "" } });
  return NextResponse.json({ ok: true });
}
