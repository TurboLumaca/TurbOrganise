import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canReadPage } from "@/lib/perm";

const INLINE = /^image\/(png|jpe?g|gif|webp|avif)$|^application\/pdf$/;

/** GET: contenuto del file se l'utente può leggere la pagina (o la pagina ha un link pubblico). */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const rec = await prisma.fileBlob.findUnique({ where: { id }, include: { page: { select: { publicToken: true, isArchived: true } } } });
  if (!rec) return NextResponse.json({ error: "File non trovato" }, { status: 404 });
  const user = await getCurrentUser();
  const allowed = (user && (await canReadPage(rec.pageId, user))) || (!!rec.page.publicToken && !rec.page.isArchived);
  if (!allowed) return NextResponse.json({ error: "Accesso negato" }, { status: user ? 403 : 401 });
  const inline = INLINE.test(rec.mime);
  return new NextResponse(new Uint8Array(rec.data), {
    headers: {
      "Content-Type": inline ? rec.mime : "application/octet-stream",
      "Content-Length": String(rec.size),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(rec.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
