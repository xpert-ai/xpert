/* xpert-migration { "phase": "before-sync" } */
CREATE TABLE IF NOT EXISTS plugin_marketplace_public_snapshot (
    source_key varchar(64) PRIMARY KEY,
    catalog jsonb NOT NULL,
    fetched_at timestamptz NOT NULL
);
