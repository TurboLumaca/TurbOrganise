-- Dati: i valori delle righe di database passano dalla chiave «nome colonna» alla chiave «id colonna».
-- Le chiavi senza colonna corrispondente (per es. __id) restano invariate. Da eseguire una sola volta.

-- Righe
UPDATE pages r SET properties = (
  CASE WHEN jsonb_typeof(r.properties::jsonb) = 'object' THEN (
    SELECT COALESCE(jsonb_object_agg(COALESCE(m.cid, e.key), e.value), '{}'::jsonb)::text
    FROM jsonb_each(r.properties::jsonb) e
    LEFT JOIN LATERAL (
      SELECT c->>'id' AS cid FROM jsonb_array_elements(d."databaseSchema"::jsonb) c WHERE c->>'name' = e.key LIMIT 1
    ) m ON true
  ) ELSE r.properties END
)
FROM pages d
WHERE d.id = r."parentId" AND d."isDatabase" AND d."databaseSchema" IS NOT NULL
  AND r.properties IS NOT NULL AND r.properties <> '';

-- Snapshot delle versioni (così il ripristino di una versione vecchia non reintroduce chiavi per nome)
UPDATE page_versions v SET "propertiesSnapshot" = (
  CASE WHEN jsonb_typeof(v."propertiesSnapshot"::jsonb) = 'object' THEN (
    SELECT COALESCE(jsonb_object_agg(COALESCE(m.cid, e.key), e.value), '{}'::jsonb)::text
    FROM jsonb_each(v."propertiesSnapshot"::jsonb) e
    LEFT JOIN LATERAL (
      SELECT c->>'id' AS cid FROM jsonb_array_elements(d."databaseSchema"::jsonb) c WHERE c->>'name' = e.key LIMIT 1
    ) m ON true
  ) ELSE v."propertiesSnapshot" END
)
FROM pages r JOIN pages d ON d.id = r."parentId"
WHERE r.id = v."pageId" AND d."isDatabase" AND d."databaseSchema" IS NOT NULL
  AND v."propertiesSnapshot" IS NOT NULL AND v."propertiesSnapshot" <> '';
