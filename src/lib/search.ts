import { Prisma } from "@/generated/prisma/client";
import { hiddenByAncestors } from "./perm";
import { prisma } from "./db";

export type SearchOpts = {
  workspaceIds: string[];
  userId: string;
  q?: string;
  author?: string;
  from?: Date | null;
  to?: Date | null;
  /** solo le discendenti di questa pagina */
  under?: string;
  limit?: number;
};

/** Id di tutte le discendenti non archiviate di una pagina (CTE ricorsiva). */
export async function descendantIds(parentId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE t AS (
      SELECT id FROM pages WHERE "parentId" = ${parentId} AND NOT "isArchived"
      UNION
      SELECT p.id FROM pages p JOIN t ON p."parentId" = t.id WHERE NOT p."isArchived"
    ) SELECT id FROM t`;
  return rows.map((r) => r.id);
}

/**
 * Ricerca nei titoli e nel testo (colonna plainText, indice trigram). I filtri di visibilità
 * sono applicati NEL database, prima del limite: i risultati più vecchi non vengono scartati.
 * Usata da REST e MCP.
 */
export async function searchPages(o: SearchOpts) {
  const q = (o.q || "").trim();
  const under = o.under ? await descendantIds(o.under) : null;
  if (under && under.length === 0) return [];
  const perms = (await prisma.pagePermission.findMany({ where: { userId: o.userId }, select: { pageId: true } })).map((p) => p.pageId);
  const where: Prisma.PageWhereInput = {
    workspaceId: { in: o.workspaceIds },
    isArchived: false,
    AND: [
      { OR: [{ createdBy: o.userId }, { visibility: "WORKSPACE" }, { visibility: "RESTRICTED", id: { in: perms } }] },
      ...(q ? [{ OR: [{ title: { contains: q, mode: "insensitive" as const } }, { plainText: { contains: q, mode: "insensitive" as const } }] }] : []),
    ],
    ...(o.author ? { createdBy: o.author } : {}),
    ...(o.from || o.to ? { updatedAt: { ...(o.from ? { gte: o.from } : {}), ...(o.to ? { lt: o.to } : {}) } } : {}),
    ...(under ? { id: { in: under } } : {}),
  };
  const rows = await prisma.page.findMany({
    where,
    select: {
      id: true, title: true, icon: true, isDatabase: true, workspaceId: true, parentId: true, visibility: true,
      createdBy: true, updatedAt: true, plainText: true,
      workspace: { select: { name: true, slug: true } },
      parent: { select: { id: true, title: true } },
      creator: { select: { name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: o.limit ?? 30,
  });
  // ereditarietà: via le pagine nascoste da un antenato privato
  const hidden = await hiddenByAncestors(rows.map((r) => r.id), o.userId);
  return hidden.size ? rows.filter((r) => !hidden.has(r.id)) : rows;
}
