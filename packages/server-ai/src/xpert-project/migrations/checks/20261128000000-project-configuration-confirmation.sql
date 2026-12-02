SELECT 'xpert_project_configuration.pendingConfirmationId' AS missing
WHERE NOT EXISTS (
  SELECT 1 FROM pg_attribute
  WHERE attrelid = to_regclass('xpert_project_configuration') AND attname = 'pendingConfirmationId'
    AND NOT attisdropped AND NOT attnotnull AND format_type(atttypid, atttypmod) = 'uuid'
);
