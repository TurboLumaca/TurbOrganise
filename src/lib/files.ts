import { prisma } from "./db";

/**
 * Elimina i file di una pagina che non sono più usati da nessuna parte.
 * Si salva un file PRIMA di collegarlo a un valore, quindi un file nuovo ha un giorno di tolleranza.
 * Un file resta finché lo cita una pagina qualsiasi (contenuto, proprietà, copertina) o una versione in cronologia.
 */
export async function purgeOrphanFiles(pageId: string): Promise<number> {
  const n = await prisma.$executeRaw`
    DELETE FROM files f
    WHERE f."pageId" = ${pageId}
      AND f."createdAt" < now() - interval '1 day'
      AND NOT EXISTS (
        SELECT 1 FROM pages p
        WHERE p.content LIKE '%' || f.id || '%' OR p.properties LIKE '%' || f.id || '%' OR p."coverUrl" LIKE '%' || f.id || '%')
      AND NOT EXISTS (
        SELECT 1 FROM page_versions v
        WHERE v."contentSnapshot" LIKE '%' || f.id || '%' OR v."propertiesSnapshot" LIKE '%' || f.id || '%')
      AND NOT EXISTS (SELECT 1 FROM synced_blocks s WHERE s.content LIKE '%' || f.id || '%')`;
  return Number(n);
}
