-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "rowCounter" INTEGER NOT NULL DEFAULT 0;

-- Dati: il contatore parte dal massimo ID riga già assegnato (o dal numero di righe)
UPDATE pages d SET "rowCounter" = GREATEST(
  COALESCE((SELECT max(((c.properties::jsonb)->>'__id')::int) FROM pages c
            WHERE c."parentId" = d.id AND c.properties LIKE '%"__id"%'), 0),
  (SELECT count(*)::int FROM pages c WHERE c."parentId" = d.id))
WHERE d."isDatabase";
