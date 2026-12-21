import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { listMembers, removeMember, setMemberRole } from "@/lib/members";

type Ctx = { params: Promise<{ id: string }> };

/** GET: membri del workspace; a proprietario/admin anche gli inviti in attesa. */
export const GET = route(async (_req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  return NextResponse.json(await listMembers(id, user.id));
});

/** PATCH { userId, role }: cambia ruolo (proprietario/admin, con i limiti di assertCanAssign). */
export const PATCH = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const { userId, role } = await bodyOf(req, z.object({ userId: z.string().min(1), role: z.enum(["ADMIN", "EDITOR", "VIEWER"]) }));
  await setMemberRole(id, user.id, userId, role);
  return NextResponse.json({ ok: true });
});

/**
 * DELETE ?user_id=: rimuove un membro (proprietario/admin) o esce dal workspace (se stessi, non il proprietario).
 * Toglie anche le condivisioni puntuali sulle pagine del workspace.
 */
export const DELETE = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const userId = req.nextUrl.searchParams.get("user_id");
  if (!userId) return NextResponse.json({ error: "user_id richiesto" }, { status: 400 });
  await removeMember(id, user.id, userId);
  return NextResponse.json({ ok: true });
});
