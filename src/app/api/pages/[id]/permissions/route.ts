import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage } from "@/lib/perm";
import { sharePage, unsharePage } from "@/lib/sharing";

type Ctx = { params: Promise<{ id: string }> };

/** POST: invita un utente alla pagina (visibilità RESTRICTED, §3.1) */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const { email, accessLevel } = await bodyOf(req, z.object({ email: z.string().min(3).max(200), accessLevel: z.string().optional() }));
  await sharePage(id, email, accessLevel);
  return NextResponse.json({ ok: true });
});

/** DELETE: revoca l'accesso di un utente */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const userId = req.nextUrl.searchParams.get("user_id");
  if (!userId) return NextResponse.json({ error: "user_id richiesto" }, { status: 400 });
  await unsharePage(id, userId);
  return NextResponse.json({ ok: true });
}
