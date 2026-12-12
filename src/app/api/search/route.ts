import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

function plainText(content: string | null): string {
  if (!content) return "";
  try {
    const blocks = JSON.parse(content) as unknown;
    const bits: string[] = [];
    const walk = (node: unknown) => {
      if (!node) return;
      if (typeof node === "string") {
        bits.push(node);
        return;
      }
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (typeof node === "object") {
        const rec = node as Record<string, unknown>;
        if (typeof rec.text === "string") bits.push(rec.text);
        walk(rec.content);
        walk(rec.children);
      }
    };
    walk(blocks);
    return bits.join(" ");
  } catch {
    return content;
  }
}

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

  // Pagina madre: la pagina stessa non conta, ma tutte le discendenti sì
  let under: Set<string> | null = null;
  if (parent) {
    const all = await prisma.page.findMany({ where: { workspaceId: { in: wsIds }, isArchived: false }, select: { id: true, parentId: true } });
    const kids = new Map<string, string[]>();
    for (const p of all) if (p.parentId) kids.set(p.parentId, [...(kids.get(p.parentId) || []), p.id]);
    under = new Set();
    const stack = [...(kids.get(parent) || [])];
    while (stack.length) {
      const id = stack.pop()!;
      if (under.has(id)) continue;
      under.add(id);
      stack.push(...(kids.get(id) || []));
    }
  }

  const candidates = await prisma.page.findMany({
    where: {
      workspaceId: { in: wsIds },
      isArchived: false,
      ...(author ? { createdBy: author } : {}),
      ...(from || to ? { updatedAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
      ...(under ? { id: { in: [...under] } } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { content: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      workspace: { select: { name: true, slug: true } },
      parent: { select: { id: true, title: true } },
      creator: { select: { name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 300,
  });
  const permIds = new Set(
    (await prisma.pagePermission.findMany({ where: { userId: user.id } })).map((p) => p.pageId)
  );
  const needle = q.toLowerCase();
  const out = [];
  for (const p of candidates) {
    if (p.createdBy !== user.id) {
      if (p.visibility === "PRIVATE") continue;
      if (p.visibility === "RESTRICTED" && !permIds.has(p.id)) continue;
    }
    const body = plainText(p.content);
    const inTitle = !q || p.title.toLowerCase().includes(needle);
    const inBody = !!q && body.toLowerCase().includes(needle);
    if (!inTitle && !inBody) continue; // la corrispondenza era solo nel JSON (chiavi, id…)
    out.push({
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
      snippet: inBody ? snippetAround(body, q) : "",
    });
    if (out.length >= 30) break;
  }
  return NextResponse.json(out);
}
