import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canReadPage } from "@/lib/perm";
import { findBacklinks } from "@/lib/backlinks";

/** GET: pagine visibili all'utente che contengono un link a questa pagina. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canReadPage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const links = await findBacklinks(id, user.id);
  if (!links) return NextResponse.json({ error: "Pagina non trovata" }, { status: 404 });
  return NextResponse.json(links);
}
