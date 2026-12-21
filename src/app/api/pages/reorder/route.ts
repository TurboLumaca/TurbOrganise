import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { reorderPages } from "@/lib/pages";

/**
 * POST /api/pages/reorder { parentId: string | null, orderedIds: string[] }
 * Imposta l'ordine dei fratelli e sposta sotto `parentId` le pagine che arrivano da un altro genitore.
 */
export const POST = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const parentId: string | null = body.parentId || null;
  const orderedIds: string[] = Array.isArray(body.orderedIds) ? body.orderedIds.filter((x: unknown) => typeof x === "string") : [];
  const r = await reorderPages(user, parentId, orderedIds);
  return NextResponse.json({ ok: true, ...r });
});
