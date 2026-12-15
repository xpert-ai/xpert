-- Run after draining the old workers and again after deployment.
-- This query also works before the new receipt columns exist. Missing proof is not evidence of debt.
WITH legacy AS (
    SELECT f."tenantId", f."providerScopeId", f."requestId", f."modelType",
           COALESCE(f."recordedAt", f."createdAt") AS used_at,
           CASE WHEN r.id IS NOT NULL THEN 'legacy_pending'
                WHEN d.id IS NOT NULL THEN 'debit_without_receipt'
                WHEN f."settlementAmount" > 0 THEN 'priced_without_receipt'
                ELSE 'other_without_receipt' END AS reason
    FROM membership_point_ledger f
    LEFT JOIN model_usage_delivery_receipt r
        ON r."tenantId" = f."tenantId" AND r."providerScopeId" = f."providerScopeId" AND r."requestId" = f."requestId"
    LEFT JOIN membership_point_ledger d
        ON d."tenantId" = f."tenantId" AND d."sourceReference" = 'model-usage-charge:' || f.id
    WHERE f.source = 'model_usage' AND f.revision = 1 AND f."modelType" = 'llm'
        AND (r.id IS NULL OR (r.status = 'pending' AND to_jsonb(r)->>'billing' IS NULL))
)
SELECT reason, COUNT(*) AS facts, MIN(used_at) AS oldest, MAX(used_at) AS latest,
       COUNT(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM model_gateway_call c
           WHERE c.source = 'execution_grant' AND c.status = 'settlement_pending'
               AND c."tenantId" = legacy."tenantId" AND c."requestId"::text = legacy."requestId"
               AND c."usageFact"->'model'->>'providerScopeId' = legacy."providerScopeId"
       )) AS pending_execution_facts
FROM legacy GROUP BY reason ORDER BY reason;

-- Run the following query after synchronizing the new receipt columns.
-- Only billable Plan / Grant facts require a charge. A wallet supplement is not a second primary debit.
SELECT r.status, r.billing->'modelAccess'->>'accessSource' AS access_source,
       COUNT(DISTINCT r.id) AS requests, COUNT(f.id) AS facts,
       COUNT(*) FILTER (WHERE f."settlementAmount" > 0 AND d.id IS NULL
           AND r.billing->'modelAccess'->>'accessSource' IN ('plan', 'grant')) AS missing_debits,
       COUNT(*) FILTER (WHERE d.id IS NOT NULL AND d."userId" IS DISTINCT FROM f."userId") AS payer_mismatches,
       COUNT(*) FILTER (WHERE f.id IS NOT NULL AND f."settlementAmount" IS NULL) AS unresolved_prices
FROM model_usage_delivery_receipt r
LEFT JOIN membership_point_ledger f
    ON f."tenantId" = r."tenantId" AND f."providerScopeId" = r."providerScopeId" AND f."requestId" = r."requestId"
    AND f.source = 'model_usage' AND f.revision = 1
LEFT JOIN membership_point_ledger d
    ON d."tenantId" = f."tenantId" AND d."sourceReference" = 'model-usage-charge:' || f.id
WHERE r.billing IS NOT NULL
GROUP BY r.status, r.billing->'modelAccess'->>'accessSource'
ORDER BY 1, 2;
