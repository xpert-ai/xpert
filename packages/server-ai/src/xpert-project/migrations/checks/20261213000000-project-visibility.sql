SELECT 'xpert_project.isPublic' AS missing WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute a
    JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = to_regclass('xpert_project') AND a.attname = 'isPublic'
      AND NOT a.attisdropped AND a.attnotnull AND a.atttypid = 'boolean'::regtype
      AND pg_get_expr(d.adbin, d.adrelid) = 'false'
);
