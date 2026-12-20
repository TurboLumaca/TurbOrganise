import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";

/** GET: ultime 30 notifiche dell'utente + quante non lette. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { page: { select: { title: true, icon: true, isArchived: true, workspace: { select: { slug: true } } } } },
    }),
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
  ]);
  return NextResponse.json({
    unread,
    items: items.map((n) => ({
      id: n.id,
      kind: n.kind,
      actorName: n.actorName,
      text: n.text,
      read: !!n.readAt,
      createdAt: n.createdAt,
      pageId: n.page && !n.page.isArchived ? n.pageId : null,
      pageTitle: n.page?.title ?? null,
      workspaceSlug: n.page?.workspace.slug ?? null,
    })),
  });
}

/** PATCH { ids?: string[] } — segna come lette quelle indicate, o tutte se ids manca. */
export const PATCH = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { ids } = await bodyOf(req, z.object({ ids: z.array(z.string()).max(100).optional() }));
  const r = await prisma.notification.updateMany({
    where: { userId: user.id, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
  return NextResponse.json({ ok: true, updated: r.count });
});
