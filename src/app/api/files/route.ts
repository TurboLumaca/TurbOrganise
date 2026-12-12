import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canWritePage } from "@/lib/perm";

const MAX_FILE_BYTES = 4 * 1024 * 1024; // limite del corpo richiesta su Vercel ≈ 4,5 MB

/** POST multipart { file, pageId } — salva il file su Postgres e restituisce l'URL interno. */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const pageId = form?.get("pageId");
  if (!(file instanceof File) || typeof pageId !== "string") return NextResponse.json({ error: "File e pagina richiesti" }, { status: 400 });
  if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: "File troppo grande (max 4 MB)" }, { status: 413 });
  if (!(await canWritePage(pageId, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const data = Buffer.from(await file.arrayBuffer());
  const rec = await prisma.fileBlob.create({
    data: { pageId, name: file.name.slice(0, 200) || "file", mime: file.type || "application/octet-stream", size: file.size, data, createdBy: user.id },
    select: { id: true, name: true, mime: true, size: true },
  });
  return NextResponse.json({ ...rec, url: `/api/files/${rec.id}` });
}
