import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage } from "@/lib/perm";
import { bodyOf, route } from "@/lib/http";
import { patchColumn } from "@/lib/schema-ops";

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

