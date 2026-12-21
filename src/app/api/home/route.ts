import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { bodyOf, HttpError, route } from "@/lib/http";
import { homeCandidates, homeData, saveHomeConfig } from "@/lib/home";
import type { DbViewDef } from "@/components/db/viewModel";

/**
 * GET /api/home — Home personale: righe dei database «Task» (o di quelli scelti) di tutti i workspace,
 * con colonne unite per nome e la colonna Workspace. I dati restano nei database di origine.
 * PUT /api/home — salva i database scelti (sources, null = automatico) e le viste.
 */
export const GET = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  // ?candidates=1: database che si possono aggiungere alla Home
  if (req.nextUrl.searchParams.get("candidates")) return NextResponse.json(await homeCandidates(user));
  return NextResponse.json(await homeData(user));
});

const PutBody = z.object({
  sources: z.array(z.string().max(100)).max(50).nullish(),
  views: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
});

export const PUT = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const body = await bodyOf(req, PutBody);
  if (body.views && JSON.stringify(body.views).length > 200_000) throw new HttpError(400, "Viste troppo grandi");
  try {
    const cfg = await saveHomeConfig(user, {
      ...(body.sources !== undefined ? { sources: body.sources } : {}),
      ...(body.views ? { views: body.views as unknown as DbViewDef[] } : {}),
    });
    return NextResponse.json({ ok: true, sources: cfg.sources ?? null });
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
});
