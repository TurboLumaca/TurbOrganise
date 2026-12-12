import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { searchPages } from "@/lib/search";

function snippetAround(text: string, q: string): string {
  if (!q) return "";
  const hay = text.toLowerCase();
  const needle = q.toLowerCase();
  const i = hay.indexOf(needle);
  if (i < 0) return "";
  const start = Math.max(0, i - 28);
  const end = Math.min(text.length, i + q.length + 48);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

/**
 * GET /api/search?q=...&workspace_id=...&author=<userId>&from=YYYY-MM-DD&to=YYYY-MM-DD&parent=<pageId>
 * Cerca nei titoli e nel testo dei blocchi (non nel JSON grezzo). Rispetta la privacy §3.1.
 * Filtri: autore (creatore), data di ultima modifica, pagina madre (inclusi i discendenti).
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") || "").trim();
  const wsId = sp.get("workspace_id");
  const author = sp.get("author") || "";
  const parent = sp.get("parent") || "";
  const day = (v: string | null, end = false) => {
    if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const d = new Date(`${v}T00:00:00`);
    if (end) d.setDate(d.getDate() + 1);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const from = day(sp.get("from"));
  const to = day(sp.get("to"), true);
  const memberships = await prisma.workspaceMember.findMany({ where: { userId: user.id } });
  const wsIds = wsId ? memberships.filter((m) => m.workspaceId === wsId).map((m) => m.workspaceId) : memberships.map((m) => m.workspaceId);

  const found = await searchPages({ workspaceIds: wsIds, userId: user.id, q, author, from, to, under: parent || undefined, limit: 30 });
  const needle = q.toLowerCase();
  const out = found.map((p) => {
    const inBody = !!q && p.plainText.toLowerCase().includes(needle);
    return {
      id: p.id,
      title: p.title,
      icon: p.icon,
      isDatabase: p.isDatabase,
      workspace: p.workspace.name,
      slug: p.workspace.slug,
      workspaceId: p.workspaceId,
      parentTitle: p.parent?.title || null,
      author: p.creator?.name || null,
      updatedAt: p.updatedAt,
      snippet: inBody ? snippetAround(p.plainText, q) : "",
    };
  });
  return NextResponse.json(out);
}
