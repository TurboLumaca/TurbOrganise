import { randomBytes } from "node:crypto";
import { prisma } from "./db";
import { HttpError } from "./http";
import { norm, type Col } from "./db-schema";

/**
 * Relazioni bidirezionali, come in Notion: due colonne gemelle (pairColId) in due database
 * (o nello stesso: Sotto-task ↔ Task padre). Quando una riga cambia la sua relazione,
 * la colonna gemella delle righe collegate si aggiorna da sola.
 */

type Props = Record<string, unknown>;
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
const TX = { timeout: 30_000, maxWait: 10_000 } as const;

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const parse = (s: string | null | undefined): Props => {
  if (!s) return {};
  try { return JSON.parse(s) as Props; } catch { return {}; }
};

/**
 * Dopo una scrittura delle proprietà di una riga: allinea le colonne gemelle delle righe collegate.
 * `before`/`after` sono le proprietà salvate (per id di colonna). Non fa nulla se la riga non è in un database
 * o se non ci sono relazioni bidirezionali.
 */
export async function syncTwoWay(rowId: string, before: string | Props | null | undefined, after: string | Props | null | undefined) {
  const row = await prisma.page.findUnique({ where: { id: rowId }, select: { parentId: true } });
  if (!row?.parentId) return;
  const db = await prisma.page.findUnique({ where: { id: row.parentId }, select: { id: true, isDatabase: true, databaseSchema: true } });
  if (!db?.isDatabase || !db.databaseSchema) return;
  const cols: Col[] = JSON.parse(db.databaseSchema);
  const pairs = cols.filter((c) => c.type === "relation" && c.pairColId && c.relationDbId);
  if (!pairs.length) return;
  const b = typeof before === "string" || before == null ? parse(before as string | null) : before;
  const a = typeof after === "string" || after == null ? parse(after as string | null) : after;

  for (const col of pairs) {
    const was = new Set(ids(b[col.id]));
    const now = new Set(ids(a[col.id]));
    const added = [...now].filter((x) => !was.has(x));
    const removed = [...was].filter((x) => !now.has(x));
    if (!added.length && !removed.length) continue;
    // la colonna gemella deve esistere ancora e puntare indietro a questa
    const target = await prisma.page.findUnique({ where: { id: col.relationDbId! }, select: { databaseSchema: true } });
    const tcols: Col[] = target?.databaseSchema ? JSON.parse(target.databaseSchema) : [];
    const twin = tcols.find((c) => c.id === col.pairColId && c.type === "relation" && c.relationDbId === db.id);
    if (!twin) continue;
    for (const [targetId, add] of [...added.map((x) => [x, true] as const), ...removed.map((x) => [x, false] as const)]) {
      if (targetId === rowId && twin.id === col.id) continue;
      await patchRelation(targetId, col.relationDbId!, twin.id, rowId, add);
    }
  }
}

/** Aggiunge/toglie `value` dalla relazione `colId` della riga `rowId` (che deve stare nel database `dbId`). */
async function patchRelation(rowId: string, dbId: string, colId: string, value: string, add: boolean) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const cur = await prisma.page.findUnique({ where: { id: rowId }, select: { parentId: true, properties: true, version: true } });
    if (!cur || cur.parentId !== dbId) return;
    const props = parse(cur.properties);
    const list = ids(props[colId]);
    const has = list.includes(value);
    if (add === has) return;
    const next = add ? [...list, value] : list.filter((x) => x !== value);
    if (next.length) props[colId] = next;
    else delete props[colId];
    const r = await prisma.page.updateMany({
      where: { id: rowId, version: cur.version },
      data: { properties: JSON.stringify(props), version: { increment: 1 } },
    });
    if (r.count === 1) return;
  }
}

async function lockDb(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM pages WHERE id = ${id} FOR UPDATE`;
  const db = await tx.page.findUnique({ where: { id } });
  if (!db || !db.isDatabase) throw new HttpError(404, "Database non trovato");
  return { db, cols: (db.databaseSchema ? JSON.parse(db.databaseSchema) : []) as Col[] };
}

/**
 * Rende bidirezionale la relazione `colId` del database `dbId`: crea nel database collegato la colonna gemella
 * `reverseName` e la riempie con i collegamenti già esistenti. Nello stesso database funziona come Sotto-task ↔ Task padre.
 */
export async function makeTwoWay(dbId: string, colId: string, reverseName: string) {
  const name = reverseName.trim();
  if (!name) throw new HttpError(400, "Serve il nome della colonna inversa");
  const result = await prisma.$transaction(async (tx) => {
    const src = await lockDb(tx, dbId);
    const col = src.cols.find((c) => c.id === colId);
    if (!col || col.type !== "relation") throw new HttpError(400, "La colonna non è una relazione");
    if (!col.relationDbId) throw new HttpError(400, "Prima scegli il database collegato");
    if (col.pairColId) throw new HttpError(409, "La relazione è già bidirezionale");
    const same = col.relationDbId === dbId;
    const dst = same ? src : await lockDb(tx, col.relationDbId);
    if (dst.db.workspaceId !== src.db.workspaceId) throw new HttpError(400, "Il database collegato è in un altro workspace");
    const dstCols = same ? src.cols : dst.cols;
    if (dstCols.some((c) => norm(c.name) === norm(name))) throw new HttpError(409, `Esiste già una colonna chiamata «${name}» nel database collegato`);
    const twin: Col = { id: `col_${Date.now().toString(36)}${randomBytes(2).toString("hex")}`, name, type: "relation", relationDbId: dbId, pairColId: col.id };
    col.pairColId = twin.id;
    if (same) {
      await tx.page.update({ where: { id: dbId }, data: { databaseSchema: JSON.stringify([...src.cols, twin]), version: { increment: 1 } } });
    } else {
      await tx.page.update({ where: { id: dbId }, data: { databaseSchema: JSON.stringify(src.cols), version: { increment: 1 } } });
      await tx.page.update({ where: { id: col.relationDbId }, data: { databaseSchema: JSON.stringify([...dst.cols, twin]), version: { increment: 1 } } });
    }
    // collegamenti già presenti: riga sorgente → righe collegate
    const rows = await tx.page.findMany({ where: { parentId: dbId, isArchived: false }, select: { id: true, properties: true } });
    const reverse = new Map<string, string[]>();
    for (const r of rows) for (const t of ids(parse(r.properties)[col.id])) reverse.set(t, [...(reverse.get(t) || []), r.id]);
    for (const [targetId, sources] of reverse) {
      const t = await tx.page.findUnique({ where: { id: targetId }, select: { parentId: true, properties: true } });
      if (!t || t.parentId !== col.relationDbId) continue;
      const props = parse(t.properties);
      props[twin.id] = [...new Set([...ids(props[twin.id]), ...sources])];
      await tx.page.update({ where: { id: targetId }, data: { properties: JSON.stringify(props), version: { increment: 1 } } });
    }
    return { column: col, twin, targetDbId: col.relationDbId };
  }, TX);
  return result;
}

/**
 * Scollega la colonna gemella (quando una delle due viene eliminata o cambia database): l'altra resta, a senso unico.
 * Se la gemella è nello stesso database (`dbId`), si modifica `localCols`, che il chiamante salverà.
 */
export async function unlinkTwin(tx: Tx, col: Col, dbId: string, localCols: Col[]) {
  if (!col.pairColId || !col.relationDbId) return;
  const strip = (cols: Col[]) => {
    let changed = false;
    for (const c of cols) if (c.id === col.pairColId && c.pairColId === col.id) { delete c.pairColId; changed = true; }
    return changed;
  };
  if (col.relationDbId === dbId) { strip(localCols); return; }
  const t = await tx.page.findUnique({ where: { id: col.relationDbId }, select: { databaseSchema: true } });
  if (!t?.databaseSchema) return;
  const cols: Col[] = JSON.parse(t.databaseSchema);
  if (strip(cols)) await tx.page.update({ where: { id: col.relationDbId }, data: { databaseSchema: JSON.stringify(cols), version: { increment: 1 } } });
}
