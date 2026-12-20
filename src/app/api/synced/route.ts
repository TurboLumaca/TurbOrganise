import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/** POST { workspaceId, content? } — crea un blocco sincronizzato (contenuto condiviso tra pagine). */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : "";
  const member = workspaceId
    ? await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: user.id } } })
    : null;
  if (!member) return NextResponse.json({ error: "Workspace non accessibile" }, { status: 403 });
  if (member.role === "VIEWER") return NextResponse.json({ error: "Sola lettura" }, { status: 403 });
  const content = Array.isArray(body.content) ? JSON.stringify(body.content) : "[]";
  const rec = await prisma.syncedBlock.create({ data: { workspaceId, content, createdBy: user.id } });
  return NextResponse.json({ id: rec.id, content: JSON.parse(rec.content), version: rec.version });
}
