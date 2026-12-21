import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { createWorkspace } from "@/lib/workspaces";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId: user.id },
    include: { workspace: true },
    orderBy: { workspace: { createdAt: "asc" } },
  });
  return NextResponse.json(
    memberships.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      slug: m.workspace.slug,
      role: m.role,
    }))
  );
}

/** POST { name, withTasks? }: nuovo workspace; di base nasce con il database Task (stesse colonne in ogni workspace). */
export const POST = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { name, withTasks } = await bodyOf(req, z.object({ name: z.string().max(100).optional(), withTasks: z.boolean().optional() }));
  if (!name?.trim()) return NextResponse.json({ error: "Nome richiesto" }, { status: 400 });
  return NextResponse.json(await createWorkspace(user, name, { withTasks }));
});
