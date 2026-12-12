-- Ricerca: testo semplice dei blocchi in una colonna con indice trigram
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "plainText" TEXT NOT NULL DEFAULT '';

-- Dati: ricava il testo dal JSON dei blocchi (ogni campo "text" a qualsiasi profondità, più i contenuti stringa)
UPDATE pages SET "plainText" = COALESCE((
  SELECT string_agg(t, ' ') FROM (
    SELECT jsonb_path_query(content::jsonb, 'strict $.**.text ? (@.type() == "string")') #>> '{}' AS t
    UNION ALL
    SELECT jsonb_path_query(content::jsonb, 'strict $.**.content ? (@.type() == "string")') #>> '{}'
  ) s
), '')
WHERE content IS NOT NULL AND content <> '' AND left(content, 1) = '[';

-- CreateIndex
CREATE INDEX "pages_plainText_trgm_idx" ON "pages" USING GIN ("plainText" gin_trgm_ops);
CREATE INDEX "pages_title_trgm_idx" ON "pages" USING GIN ("title" gin_trgm_ops);
