import { randomBytes } from "node:crypto";
import { prisma } from "./db";
import { HttpError } from "./http";
import { normalizeOptions } from "./db-rows";
import { unlinkTwin } from "./relations";
import {
  convertValue, duplicateName, norm, renameInFormula, renameInViews, renameOptionInViews, renameOptionValue, withLabels, type Col,
} from "./db-schema";

/**
 * Operazioni sulle colonne di un database: condivise tra REST (`PATCH /api/pages/:id/schema`) e MCP.
 * Ognuna gira in una transazione con la riga del database bloccata: tutto o niente.
 */

const OPTION_TYPES = new Set(["select", "multiselect", "status"]);
const TX = { timeout: 30_000, maxWait: 10_000 } as const;

export const COLUMN_TYPES = ["text", "number", "select", "multiselect", "date", "checkbox", "status", "url", "email", "phone", "formula", "user", "relation", "file", "created_time", "created_by", "last_edited", "id"];

export type ColumnPatch = {
  columnId: string;
  name?: string;
  type?: string;
  options?: { label: string; color: string }[];
  optionRenames?: Record<string, string>;
  relationDbId?: string | null;
  formula?: string;
  prefix?: string | null;
};

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function lockDatabase(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM pages WHERE id = ${id} FOR UPDATE`;
  const db = await tx.page.findUnique({ where: { id } });
  if (!db || !db.isDatabase) throw new HttpError(404, "Database non trovato");
  const cols: Col[] = db.databaseSchema ? JSON.parse(db.databaseSchema) : [];
  return { db, cols };
}

export async function patchColumn(id: string, b: ColumnPatch) {
  return prisma.$transaction(async (tx) => {
    const { db, cols } = await lockDatabase(tx, id);
    const idx = cols.findIndex((c) => c.id === b.columnId);
    if (idx < 0) throw new HttpError(404, "Colonna non trovata");
    const old = cols[idx];
    const next: Col = { ...old };
    if (b.name !== undefined) next.name = b.name;
    if (b.type !== undefined) next.type = b.type;
    if (b.options !== undefined) next.options = b.options;
    if (b.relationDbId !== undefined) next.relationDbId = b.relationDbId || undefined;
    if (b.formula !== undefined) next.formula = b.formula;
    if (b.prefix !== undefined) next.prefix = b.prefix ? b.prefix.toUpperCase() : undefined;
    // relazione bidirezionale: se cambia tipo o database collegato, la gemella resta a senso unico
    if (old.pairColId && (next.type !== "relation" || next.relationDbId !== old.relationDbId)) {
      await unlinkTwin(tx, old, id, cols);
      delete next.pairColId;
    }

    let newCols = cols.map((c, i) => (i === idx ? next : c));
    if (b.name !== undefined && newCols.some((c, i) => i !== idx && norm(c.name) === norm(next.name))) {
      throw new HttpError(409, `Esiste già una colonna chiamata «${next.name}»`);
    }

    // valori delle righe: conversione di tipo e/o rinomina delle opzioni (stessa transazione)
    const typeChanged = next.type !== old.type;
    const renames = b.optionRenames && Object.keys(b.optionRenames).length ? b.optionRenames : null;
    if (typeChanged || renames) {
      const rows = await tx.page.findMany({ where: { parentId: id }, select: { id: true, properties: true } });
      const labels: string[] = [];
      for (const r of rows) {
        if (!r.properties) continue;
        const props = JSON.parse(r.properties) as Record<string, unknown>;
        if (!(old.id in props)) continue;
        let v = props[old.id];
        if (typeChanged) {
          const c = convertValue(old.type, next.type, v);
          v = c.value;
          labels.push(...c.newLabels);
        } else if (renames) {
          v = renameOptionValue(old.type, v, renames);
        }
        if (v === null || v === undefined) delete props[old.id];
        else props[old.id] = v;
        await tx.page.update({ where: { id: r.id }, data: { properties: JSON.stringify(props) } });
      }
      if (typeChanged && OPTION_TYPES.has(next.type)) {
        next.options = withLabels(b.options ?? (OPTION_TYPES.has(old.type) ? old.options : []), labels);
      }
      if (typeChanged && !OPTION_TYPES.has(next.type)) delete next.options;
    }

    // riferimenti per nome: formule delle altre colonne e viste
    let views: unknown[] | null = db.databaseViews ? JSON.parse(db.databaseViews) : null;
    if (b.name !== undefined && next.name !== old.name) {
      newCols = newCols.map((c) => (c.type === "formula" && c.formula ? { ...c, formula: renameInFormula(c.formula, old.name, next.name) } : c));
      if (Array.isArray(views)) views = renameInViews(views as never[], old.name, next.name);
    }
    if (renames && Array.isArray(views)) views = renameOptionInViews(views as never[], next.name, renames);
    const dup = duplicateName(newCols);
    if (dup) throw new HttpError(409, `Esiste già una colonna chiamata «${dup}»`);

    const updated = await tx.page.update({
      where: { id },
      data: { databaseSchema: JSON.stringify(newCols), ...(views ? { databaseViews: JSON.stringify(views) } : {}), version: { increment: 1 } },
    });
    return { databaseSchema: newCols, databaseViews: views, version: updated.version };
  }, TX);
}

export type NewColumn = { name: string; type: string; options?: unknown[]; formula?: string; relationDbId?: string; prefix?: string };

export async function addColumn(id: string, input: NewColumn) {
  const name = input.name.trim();
  if (!name) throw new HttpError(400, "Il nome della colonna è obbligatorio");
  if (!COLUMN_TYPES.includes(input.type)) throw new HttpError(400, `Tipo non valido. Tipi ammessi: ${COLUMN_TYPES.join(", ")}`);
  return prisma.$transaction(async (tx) => {
    const { cols } = await lockDatabase(tx, id);
    if (cols.some((c) => norm(c.name) === norm(name))) throw new HttpError(409, `Esiste già una colonna chiamata «${name}»`);
    const col: Col = { id: `col_${Date.now().toString(36)}${randomBytes(2).toString("hex")}`, name, type: input.type };
    if (OPTION_TYPES.has(input.type)) {
      try { col.options = normalizeOptions(input.options ?? [], input.type); } catch (e) { throw new HttpError(400, (e as Error).message); }
    }
    if (input.type === "formula") col.formula = input.formula ?? "";
    if (input.type === "relation" && input.relationDbId) col.relationDbId = input.relationDbId;
    if (input.prefix) col.prefix = input.prefix.toUpperCase();
    const updated = await tx.page.update({ where: { id }, data: { databaseSchema: JSON.stringify([...cols, col]), version: { increment: 1 } } });
    return { column: col, version: updated.version };
  }, TX);
}

/** Elimina la colonna, i suoi valori nelle righe e i riferimenti nelle viste (filtri, ordinamenti, gruppi, calcoli). */
export async function deleteColumn(id: string, columnId: string) {
  return prisma.$transaction(async (tx) => {
    const { db, cols } = await lockDatabase(tx, id);
    const col = cols.find((c) => c.id === columnId);
    if (!col) throw new HttpError(404, "Colonna non trovata");
    await unlinkTwin(tx, col, id, cols);
    const rows = await tx.page.findMany({ where: { parentId: id }, select: { id: true, properties: true } });
    for (const r of rows) {
      if (!r.properties) continue;
      const props = JSON.parse(r.properties) as Record<string, unknown>;
      if (!(columnId in props)) continue;
      delete props[columnId];
      await tx.page.update({ where: { id: r.id }, data: { properties: JSON.stringify(props) } });
    }
    let views: Record<string, unknown>[] | null = db.databaseViews ? JSON.parse(db.databaseViews) : null;
    if (Array.isArray(views)) {
      views = views.map((v) => {
        const out: Record<string, unknown> = { ...v };
        if (Array.isArray(out.filters)) out.filters = (out.filters as { col?: string }[]).filter((f) => f.col !== col.name);
        if (Array.isArray(out.sorts)) out.sorts = (out.sorts as { name?: string }[]).filter((s) => s.name !== col.name);
        if (out.sort && (out.sort as { name?: string }).name === col.name) out.sort = Array.isArray(out.sorts) ? (out.sorts as unknown[])[0] ?? null : null;
        if (out.filterCol === col.name) { delete out.filterCol; delete out.filterValue; }
        if (out.groupBy === col.name) delete out.groupBy;
        if (out.dateBy === col.name) delete out.dateBy;
        if (Array.isArray(out.hidden)) out.hidden = (out.hidden as string[]).filter((h) => h !== columnId);
        if (out.calcs && typeof out.calcs === "object") { const c = { ...(out.calcs as Record<string, unknown>) }; delete c[columnId]; out.calcs = c; }
        return out;
      });
    }
    const newCols = cols.filter((c) => c.id !== columnId);
    const updated = await tx.page.update({
      where: { id },
      data: { databaseSchema: JSON.stringify(newCols), ...(views ? { databaseViews: JSON.stringify(views) } : {}), version: { increment: 1 } },
    });
    return { removed: col.name, rows_cleaned: rows.length, version: updated.version };
  }, TX);
}
