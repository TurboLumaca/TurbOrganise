import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { createInvitation, revokeInvitation } from "@/lib/members";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST { email, role }: crea un invito (link valido 7 giorni) e prova a mandarlo per email.
 * Risponde sempre con il link, così si può copiare se l'email non parte.
 */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const b = await bodyOf(req, z.object({ email: z.string().max(200), role: z.enum(["ADMIN", "EDITOR", "VIEWER"]).default("EDITOR") }));
  return NextResponse.json(await createInvitation(id, user, b, req.nextUrl.origin));
});

/** DELETE ?id=: revoca un invito in attesa. */
export const DELETE = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const invId = req.nextUrl.searchParams.get("id");
  if (!invId) return NextResponse.json({ error: "id richiesto" }, { status: 400 });
  await revokeInvitation(id, user.id, invId);
  return NextResponse.json({ ok: true });
});
