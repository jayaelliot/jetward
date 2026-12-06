CREATE TABLE user_import_identity (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  identity TEXT NOT NULL,
  batch_id TEXT REFERENCES import_batch(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, identity)
);

CREATE INDEX user_import_identity_batch ON user_import_identity(batch_id);

-- Legacy claims belong to the batch that made the link (NULL when the batch is gone), so undoing a
-- legacy batch releases them like any other. Old imports may contain duplicate links and their
-- history must remain intact: INSERT OR IGNORE keeps the first claim and is limited to this backfill.
INSERT OR IGNORE INTO user_import_identity (user_id, identity, batch_id, created_at)
SELECT DISTINCT uf.user_id,
  CASE
    WHEN uf.import_source_id IS NOT NULL THEN 'source:v1:' || uf.import_source_id
    ELSE 'flight:v1:' || upper(f.operating_carrier || f.flight_number) || '-' ||
         f.dep_date || '-' || upper(f.origin_iata)
  END,
  uf.import_batch_id,
  uf.created_at
FROM user_flight uf
JOIN flight f ON f.id = uf.flight_id
WHERE uf.import_batch_id IS NOT NULL OR uf.import_source_id IS NOT NULL;
