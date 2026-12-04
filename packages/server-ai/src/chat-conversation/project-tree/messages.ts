// Traverse only message IDs on the selected branch. Content, logs and checkpoints never enter this read model.
export const visibleMessages = `WITH RECURSIVE scoped_messages AS (
    SELECT m.id, m."parentId", m."executionId", m."createdInThreadId", m."taskSummary",
        m."historicalAgentRuns", m."followUpStatus", m."followUpMode", m.role,
        m."messageEnvelope", m."createdAt", m."updatedAt"
    FROM chat_message m WHERE m."tenantId" = $1 AND m."organizationId" IS NOT DISTINCT FROM $2::uuid
        AND m."conversationId" = $3
), selected_thread AS (
    SELECT t."headMessageId" FROM chat_conversation_thread t
    WHERE t."tenantId" = $1 AND t."organizationId" IS NOT DISTINCT FROM $2::uuid
        AND t."conversationId" = $3 AND t."threadId" = $4
), ancestry AS (
    SELECT m.id, m."parentId" FROM scoped_messages m JOIN selected_thread t ON m.id = t."headMessageId"
    UNION
    SELECT m.id, m."parentId" FROM scoped_messages m JOIN ancestry a ON m.id = a."parentId"
), visible AS (
    SELECT m.* FROM scoped_messages m WHERE (
        m.id IN (SELECT id FROM ancestry)
    ) AND (m."messageEnvelope" IS NULL OR
        (m."messageEnvelope"->>'version' = '1' AND m."messageEnvelope"->>'presentation' IN ('message', 'event')))
)`
export type TreeScope = { tenantId: string; organizationId?: string | null; conversationId: string; threadId: string }
export const scopeValues = (scope: TreeScope) => [
    scope.tenantId,
    scope.organizationId ?? null,
    scope.conversationId,
    scope.threadId
]
