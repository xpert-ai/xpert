SELECT 'xpert_workspace.projectId column is missing' AS missing
WHERE NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_name = 'xpert_workspace' AND column_name = 'projectId'
)
UNION ALL
SELECT 'workspace project target index is missing' AS missing
WHERE NOT EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE tablename = 'xpert_workspace' AND indexname = 'IDX_xpert_workspace_project_id'
)
UNION ALL
SELECT 'workspace project target foreign key is missing' AS missing
WHERE NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'FK_xpert_workspace_project_target'
);
