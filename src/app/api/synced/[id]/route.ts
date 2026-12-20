import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

async function load(id: string, userId: string, write = false) {
  const rec = await prisma.syncedBlock.findUnique({ where: { id } });
  if (!rec) return null;
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: rec.workspaceId, userId } },
  });
  if (!member || (write && member.role === "VIEWER")) return null;
  return rec;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const rec = await load((await params).id, user.id);
  if (!rec) return NextResponse.json({ error: "Non trovato" }, { status: 404 });
  return NextResponse.json({ id: rec.id, content: JSON.parse(rec.content), version: rec.version, updatedAt: rec.updatedAt });
}

/** PATCH { content } — aggiorna il contenuto condiviso: tutte le copie lo vedono. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const rec = await load((await params).id, user.id, true);
  if (!rec) return NextResponse.json({ error: "Non trovato" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  if (!Array.isArray(body.content)) return NextResponse.json({ error: "content deve essere un array" }, { status: 400 });
  const json = JSON.stringify(body.content);
  if (json.length > 1_000_000) return NextResponse.json({ error: "Contenuto troppo grande" }, { status: 413 });
  const up = await prisma.syncedBlock.update({ where: { id: rec.id }, data: { content: json, version: { increment: 1 } } });
  return NextResponse.json({ id: up.id, version: up.version, updatedAt: up.updatedAt });
}
