import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { restoreVersion } from "@/lib/pages";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { canReadPage, canWritePage } from "@/lib/perm";

type Ctx = { params: Promise<{ id: string }> };

/** GET: cronologia versioni (snapshot) */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canReadPage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const versions = await prisma.pageVersion.findMany({
    where: { pageId: id },
    include: { user: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return NextResponse.json(
    versions.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      savedBy: v.user.name,
      createdAt: v.createdAt,
    }))
  );
}

/** POST: ripristina una versione precedente */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const { versionId } = await bodyOf(req, z.object({ versionId: z.string().min(1) }));
  const { version } = await restoreVersion(id, versionId, user.id);
  return NextResponse.json({ ok: true, version: version });
});
