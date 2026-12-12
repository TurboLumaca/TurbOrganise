-- CreateIndex
CREATE INDEX "pages_parentId_sortOrder_idx" ON "pages"("parentId", "sortOrder");

-- CreateIndex
CREATE INDEX "page_versions_pageId_createdAt_idx" ON "page_versions"("pageId", "createdAt");

-- CreateIndex
CREATE INDEX "comments_pageId_idx" ON "comments"("pageId");

-- Dati: archivia i discendenti "orfani" di pagine già nel cestino (bug F1: restavano visibili per errore)
WITH RECURSIVE orphans AS (
  SELECT c.id, p."archivedAt" AS at
  FROM pages c JOIN pages p ON p.id = c."parentId"
  WHERE p."isArchived" AND NOT c."isArchived"
  UNION
  SELECT c.id, o.at FROM pages c JOIN orphans o ON c."parentId" = o.id WHERE NOT c."isArchived"
)
UPDATE pages SET "isArchived" = true, "archivedAt" = orphans.at
FROM orphans WHERE pages.id = orphans.id;
