import { prisma } from "./db";

/**
 * Servizio condiviso tra REST (`/api/*`) e MCP: tutte le operazioni che devono
 * comportarsi allo stesso modo (cestino ricorsivo, blocco ottimistico atomico).
 */

/** Tolleranza (ms) per considerare "archiviate insieme" due pagine (dati vecchi: timestamp separati). */
const SAME_TRASH_MS = 1000;

export class ConflictError extends Error {
  constructor(public currentVersion: number, public current?: { content: string | null; title: string }) {
    super(`Conflitto di versione: la pagina è ora alla versione ${currentVersion}`);
  }
}

/** Archivia la pagina e TUTTI i discendenti non ancora archiviati, con lo stesso `archivedAt`. */
export async function archiveTree(id: string, at = new Date()) {
  await prisma.$executeRaw`
    WITH RECURSIVE t AS (
      SELECT id FROM pages WHERE id = ${id}
      UNION
      SELECT p.id FROM pages p JOIN t ON p."parentId" = t.id
    )
    UPDATE pages SET "isArchived" = true, "archivedAt" = ${at}
    WHERE id IN (SELECT id FROM t) AND "isArchived" = false`;
}

/**
 * Ripristina la pagina e i discendenti archiviati insieme a lei (stesso `archivedAt`).
 * Se il genitore è ancora nel cestino (o non esiste più) la pagina torna alla radice.
 */
export async function restoreTree(id: string) {
  const page = await prisma.page.findUnique({ where: { id }, select: { archivedAt: true, parentId: true, isArchived: true } });
  if (!page || !page.isArchived) return;
  const ts = page.archivedAt ?? new Date(0);
  const parent = page.parentId
    ? await prisma.page.findUnique({ where: { id: page.parentId }, select: { isArchived: true } })
    : null;
  const detach = page.parentId && (!parent || parent.isArchived);
  await prisma.$executeRaw`
    WITH RECURSIVE t AS (
      SELECT id FROM pages WHERE id = ${id}
      UNION
      SELECT p.id FROM pages p JOIN t ON p."parentId" = t.id
      WHERE p."isArchived" AND abs(extract(epoch FROM (p."archivedAt" - ${ts}::timestamp)) * 1000) <= ${SAME_TRASH_MS}
    )
    UPDATE pages SET "isArchived" = false, "archivedAt" = NULL WHERE id IN (SELECT id FROM t)`;
  if (detach) await prisma.page.update({ where: { id }, data: { parentId: null } });
}

/** Radici del cestino: pagine archiviate il cui genitore non è stato archiviato con loro. */
export async function trashRoots(workspaceId: string, userId: string) {
  return prisma.$queryRaw<{ id: string; title: string; icon: string | null; archivedAt: Date }[]>`
    SELECT p.id, p.title, p.icon, p."archivedAt"
    FROM pages p LEFT JOIN pages par ON par.id = p."parentId"
    WHERE p."workspaceId" = ${workspaceId} AND p."isArchived" AND p."createdBy" = ${userId}
      AND (par.id IS NULL OR NOT par."isArchived"
           OR abs(extract(epoch FROM (par."archivedAt" - p."archivedAt")) * 1000) > ${SAME_TRASH_MS})
    ORDER BY p."archivedAt" DESC`;
}

/**
 * Aggiornamento con blocco ottimistico ATOMICO: se `expectedVersion` è dato, la riga viene
 * modificata solo se la versione è ancora quella; altrimenti lancia ConflictError.
 */
export async function updatePageLocked(id: string, data: Record<string, unknown>, expectedVersion?: number | null) {
  const where = expectedVersion === undefined || expectedVersion === null ? { id } : { id, version: expectedVersion };
  const { count } = await prisma.page.updateMany({
    where,
    data: { ...data, version: { increment: 1 }, updatedAt: new Date() } as never,
  });
  if (count === 0) {
    const cur = await prisma.page.findUnique({ where: { id }, select: { version: true, content: true, title: true } });
    if (!cur) throw new Error("Pagina non trovata");
    throw new ConflictError(cur.version, { content: cur.content, title: cur.title });
  }
  return prisma.page.findUniqueOrThrow({ where: { id } });
}

/**
 * Snapshot della cronologia. Con `coalesceMs` aggiorna l'ultimo snapshot se recente
 * (autosalvataggio dell'editor); senza, ne crea uno nuovo quando il contenuto cambia.
 */
export async function snapshotVersion(pageId: string, content: string, properties: string | null, userId: string, coalesceMs = 0) {
  const last = await prisma.pageVersion.findFirst({ where: { pageId }, orderBy: { createdAt: "desc" } });
  if (last && last.contentSnapshot === content) return;
  if (last && coalesceMs > 0 && Date.now() - last.createdAt.getTime() <= coalesceMs) {
    await prisma.pageVersion.update({ where: { id: last.id }, data: { contentSnapshot: content, propertiesSnapshot: properties } });
    return;
  }
  const count = await prisma.pageVersion.count({ where: { pageId } });
  await prisma.pageVersion.create({
    data: { pageId, contentSnapshot: content, propertiesSnapshot: properties, versionNumber: count + 1, savedBy: userId },
  });
}
