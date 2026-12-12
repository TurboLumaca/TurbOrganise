import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage, canWriteMany } from "@/lib/perm";
import { planOrder } from "@/lib/order";

/**
 * POST /api/pages/reorder { parentId: string | null, orderedIds: string[], workspaceId }
 * Imposta l'ordine dei fratelli (sortOrder = posizione) e sposta sotto `parentId`
 * le pagine che arrivano da un altro genitore. Non incrementa `version`: l'editor aperto
 * non va in conflitto per un semplice riordino.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const parentId: string | null = body.parentId || null;
  const orderedIds: string[] = Array.isArray(body.orderedIds) ? body.orderedIds.filter((x: unknown) => typeof x === "string") : [];
  if (orderedIds.length === 0) return NextResponse.json({ error: "orderedIds richiesto" }, { status: 400 });

  const pages = await prisma.page.findMany({ where: { id: { in: orderedIds } }, select: { id: true, workspaceId: true, parentId: true, isArchived: true } });
  if (pages.length !== orderedIds.length) return NextResponse.json({ error: "Pagina non trovata" }, { status: 404 });
  const wsId = pages[0].workspaceId;
  if (pages.some((p) => p.workspaceId !== wsId || p.isArchived)) return NextResponse.json({ error: "Pagine non valide" }, { status: 400 });

  if (parentId) {
    const parent = await prisma.page.findUnique({ where: { id: parentId }, select: { workspaceId: true, isArchived: true } });
    if (!parent || parent.workspaceId !== wsId || parent.isArchived) return NextResponse.json({ error: "Destinazione non valida" }, { status: 400 });
    if (!(await canWritePage(parentId, user))) return NextResponse.json({ error: "Accesso negato alla destinazione" }, { status: 403 });
    // niente cicli: il nuovo genitore non può stare sotto una delle pagine spostate
    const moved = new Set(pages.filter((p) => p.parentId !== parentId).map((p) => p.id));
    let cursor: string | null = parentId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      if (moved.has(cursor)) return NextResponse.json({ error: "Non puoi spostare una pagina dentro una sua sottopagina" }, { status: 400 });
      seen.add(cursor);
      const row: { parentId: string | null } | null = await prisma.page.findUnique({ where: { id: cursor }, select: { parentId: true } });
      cursor = row?.parentId ?? null;
    }
  } else {
    const member = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: wsId, userId: user.id } } });
    if (!member) return NextResponse.json({ error: "Workspace non accessibile" }, { status: 403 });
  }

  if (!(await canWriteMany(orderedIds, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });

  // Ordinamento frazionario: si aggiornano solo le pagine che cambiano posto (di solito una).
  const cur = new Map<string, number | undefined>();
  const siblings = await prisma.page.findMany({ where: { id: { in: orderedIds }, parentId }, select: { id: true, sortOrder: true } });
  for (const sRow of siblings) cur.set(sRow.id, sRow.sortOrder);
  const plan = planOrder(orderedIds, cur);
  const moving = pages.filter((p) => (p.parentId ?? null) !== parentId).map((p) => p.id);
  const ids = new Set([...plan.keys(), ...moving]);
  await prisma.$transaction(
    [...ids].map((id) =>
      prisma.page.update({ where: { id }, data: { parentId, ...(plan.has(id) ? { sortOrder: plan.get(id) } : {}) }, select: { id: true } })
    )
  );
  return NextResponse.json({ ok: true, updated: ids.size });
}
