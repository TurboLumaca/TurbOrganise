import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage } from "@/lib/perm";
import { HttpError, bodyOf, route } from "@/lib/http";
import { convertValue, duplicateName, norm, renameInFormula, renameInViews, renameOptionValue, withLabels, type Col } from "@/lib/db-schema";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({
  columnId: z.string().min(1),
  name: z.string().trim().min(1).max(100).optional(),
  type: z.string().min(1).max(30).optional(),
  options: z.array(z.object({ label: z.string().max(200), color: z.string().max(30) })).optional(),
  /** rinomina di opzioni: { "Da fare": "Todo" } — i valori delle righe vengono migrati */
  optionRenames: z.record(z.string(), z.string()).optional(),
  relationDbId: z.string().nullish(),
  formula: z.string().max(2000).optional(),
  prefix: z.string().max(20).nullish(),
});

/**
 * PATCH /api/pages/:id/schema — modifica UNA colonna del database in una sola transazione:
 * nome, tipo (con conversione dei valori), opzioni (con migrazione dei valori), formula, prefisso.
 * Aggiorna anche formule e viste che citano la colonna per nome. Tutto o niente.
 */
export const PATCH = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const b = await bodyOf(req, Body);

  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM pages WHERE id = ${id} FOR UPDATE`;
      const db = await tx.page.findUnique({ where: { id } });
      if (!db || !db.isDatabase) throw new HttpError(404, "Database non trovato");
      const cols: Col[] = db.databaseSchema ? JSON.parse(db.databaseSchema) : [];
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
        if (typeChanged && ["select", "multiselect", "status"].includes(next.type)) {
          next.options = withLabels(b.options ?? (OPTION_TYPES.has(old.type) ? old.options : []), labels);
        }
        if (typeChanged && !["select", "multiselect", "status"].includes(next.type)) delete next.options;
      }

      // riferimenti per nome: formule delle altre colonne e viste
      let views: unknown[] | null = db.databaseViews ? JSON.parse(db.databaseViews) : null;
      if (b.name !== undefined && next.name !== old.name) {
        newCols = newCols.map((c) => (c.type === "formula" && c.formula ? { ...c, formula: renameInFormula(c.formula, old.name, next.name) } : c));
        if (Array.isArray(views)) views = renameInViews(views as never[], old.name, next.name);
      }
      if (renames && Array.isArray(views)) {
        // filtro «per valore» su questa colonna: segue l'opzione rinominata
        views = (views as { filterCol?: string; filterValue?: string }[]).map((v) =>
          v.filterCol === next.name && v.filterValue && v.filterValue in renames ? { ...v, filterValue: renames[v.filterValue] } : v
        );
      }
      const dup = duplicateName(newCols);
      if (dup) throw new HttpError(409, `Esiste già una colonna chiamata «${dup}»`);

      const updated = await tx.page.update({
        where: { id },
        data: {
          databaseSchema: JSON.stringify(newCols),
          ...(views ? { databaseViews: JSON.stringify(views) } : {}),
          version: { increment: 1 },
        },
      });
      return { databaseSchema: newCols, databaseViews: views, version: updated.version };
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
  return NextResponse.json(result);
});

const OPTION_TYPES = new Set(["select", "multiselect", "status"]);
