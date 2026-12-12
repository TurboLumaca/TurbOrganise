import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canReadPage } from "@/lib/perm";
import { blocksToLines, diffLines } from "@/lib/diff";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET ?a=<versionId>&b=<versionId|current> — confronta due versioni della pagina.
 * Restituisce le righe con op "eq" | "add" | "del" (da a verso b) e i conteggi.
 */
export async function GET(req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canReadPage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const load = async (key: string | null) => {
    if (!key || key === "current") {
      const p = await prisma.page.findUnique({ where: { id }, select: { content: true, version: true, updatedAt: true } });
      return p ? { label: "Versione attuale", content: p.content, at: p.updatedAt } : null;
    }
    const v = await prisma.pageVersion.findUnique({ where: { id: key } });
    return v && v.pageId === id ? { label: `v${v.versionNumber}`, content: v.contentSnapshot, at: v.createdAt } : null;
  };
  const [a, b] = await Promise.all([load(req.nextUrl.searchParams.get("a")), load(req.nextUrl.searchParams.get("b"))]);
  if (!a || !b) return NextResponse.json({ error: "Versione non trovata" }, { status: 404 });
  const ops = diffLines(blocksToLines(a.content), blocksToLines(b.content));
  return NextResponse.json({
    a: { label: a.label, at: a.at },
    b: { label: b.label, at: b.at },
    added: ops.filter((o) => o.op === "add").length,
    removed: ops.filter((o) => o.op === "del").length,
    ops,
  });
}
