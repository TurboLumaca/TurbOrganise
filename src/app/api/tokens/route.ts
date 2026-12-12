import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser, generateToken, hashToken } from "@/lib/auth";

/** GET: elenco token (mai il valore in chiaro) */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const tokens = await prisma.apiToken.findMany({
    where: { userId: user.id },
    select: { id: true, name: true, lastUsedAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(tokens);
}

/** POST: crea un token MCP — il valore in chiaro è mostrato UNA sola volta */
export const POST = route(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { name } = await bodyOf(req, z.object({ name: z.string().max(100).optional() }));
  const raw = generateToken();
  const rec = await prisma.apiToken.create({
    data: { userId: user.id, name: name?.trim() || "MCP Token", tokenHash: hashToken(raw) },
  });
  return NextResponse.json({ id: rec.id, name: rec.name, token: raw });
});

/** DELETE: revoca un token */
export async function DELETE(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id richiesto" }, { status: 400 });
  await prisma.apiToken.deleteMany({ where: { id, userId: user.id } });
  return NextResponse.json({ ok: true });
}
