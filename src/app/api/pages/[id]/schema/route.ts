import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage } from "@/lib/perm";
import { bodyOf, route } from "@/lib/http";
import { patchColumn } from "@/lib/schema-ops";
import { makeTwoWay } from "@/lib/relations";
import { prisma } from "@/lib/db";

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

  const result = await patchColumn(id, b);
  return NextResponse.json(result);
});


const TwoWayBody = z.object({ columnId: z.string().min(1), reverseName: z.string().trim().min(1).max(100) });

/**
 * POST /api/pages/:id/schema — rende bidirezionale una relazione: crea nel database collegato
 * la colonna gemella `reverseName` e la riempie con i collegamenti esistenti.
 */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const b = await bodyOf(req, TwoWayBody);
  const db = await prisma.page.findUnique({ where: { id }, select: { databaseSchema: true } });
  const col = (db?.databaseSchema ? (JSON.parse(db.databaseSchema) as { id: string; relationDbId?: string }[]) : []).find((c) => c.id === b.columnId);
  if (col?.relationDbId && col.relationDbId !== id && !(await canWritePage(col.relationDbId, user))) {
    return NextResponse.json({ error: "Accesso negato al database collegato" }, { status: 403 });
  }
  const r = await makeTwoWay(id, b.columnId, b.reverseName);
  return NextResponse.json({ column: r.column, twin: r.twin, targetDbId: r.targetDbId });
});
