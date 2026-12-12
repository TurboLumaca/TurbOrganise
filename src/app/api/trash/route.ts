import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { restoreTree, trashRoots } from "@/lib/pages";

/** GET /api/trash?workspace_id=... — pagine nel cestino (soft-delete §3.4) */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const wsId = req.nextUrl.searchParams.get("workspace_id");
  if (!wsId) return NextResponse.json({ error: "workspace_id richiesto" }, { status: 400 });
  const pages = await trashRoots(wsId, user.id);
  return NextResponse.json(pages);
}

/** POST: ripristina dal cestino */
export const POST = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await bodyOf(req, z.object({ id: z.string().min(1) }));
  const page = await prisma.page.findUnique({ where: { id } });
  if (!page || page.createdBy !== user.id) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  await restoreTree(id);
  return NextResponse.json({ ok: true });
});

/** DELETE: eliminazione definitiva */
export async function DELETE(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id");
  const page = await prisma.page.findUnique({ where: { id: id || "" } });
  if (!page || page.createdBy !== user.id || !page.isArchived) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  await prisma.page.delete({ where: { id: id || "" } });
  return NextResponse.json({ ok: true });
}
