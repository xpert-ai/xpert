import type { IXpertToolset } from '@xpert-ai/contracts'
import { isToolEnabled } from '@xpert-ai/contracts'
import type { EntityManager } from 'typeorm'
import type { McpConsumer } from '../mcp-consumer'
import { McpControlError } from '../execution/mcp-control.error'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { targetFingerprint, toolFingerprint } from './fingerprint'
import { matchesToolVersion, type Snapshot, upgradeConflict } from './compare'
import { normalizeMcpConsumerToolVisibility } from './visibility'

export async function readToolSnapshot(manager: EntityManager, item: IXpertToolset) {
    const { id: toolsetId, tenantId, organizationId, workspaceId } = item
    if (!toolsetId || !tenantId || !organizationId || !workspaceId) return
    const row = await manager.findOne(XpertToolset, {
        where: { id: toolsetId, tenantId, organizationId, workspaceId },
        select: { id: true, mcpToolSnapshot: true },
        loadEagerRelations: false
    })
    if (!row) throw new McpControlError('connection')
    return row.mcpToolSnapshot ?? undefined
}

export async function writeToolSnapshot(
    tx: EntityManager,
    {
        id: toolsetId,
        tenantId,
        organizationId,
        workspaceId
    }: Pick<IXpertToolset, 'id' | 'tenantId' | 'organizationId' | 'workspaceId'>,
    snapshot: Snapshot,
    userId: string
) {
    // The column disallows ORM inserts/updates, including imports and cascading saves.
    const [, count] = await tx.query(
        'UPDATE "xpert_toolset" SET "mcpToolSnapshot" = $1::jsonb, "updatedAt" = CURRENT_TIMESTAMP, "updatedById" = $2 ' +
            'WHERE id = $3 AND "tenantId" = $4 AND "organizationId" = $5 AND "workspaceId" = $6',
        [JSON.stringify(snapshot), userId, toolsetId, tenantId, organizationId, workspaceId]
    )
    if (count !== 1) throw upgradeConflict()
}

export function isToolInstalled(item: IXpertToolset, snapshot: Snapshot | undefined, name: string) {
    return (
        !snapshot ||
        (Object.prototype.hasOwnProperty.call(snapshot.tools, name) &&
            !!snapshot.tools[name].hash &&
            snapshot.target === targetFingerprint(item))
    )
}

// All model/workflow calls pass through the operation transport, including clients loaded before a refresh.
export async function assertCurrentTool(
    item: IXpertToolset,
    snapshot: Snapshot,
    consumer: McpConsumer,
    server: string,
    remote: string
) {
    const name = consumer.connection.formatToolName(server, remote)
    const found = (await consumer.tools.list(server, { signal: AbortSignal.timeout(15000) })).filter(
        (t) => t.name === remote
    )
    if (found.length !== 1) throw new McpControlError('connection')
    const tool = found[0]
    const stored = item.tools?.find((t) => t.name === name)
    if (!normalizeMcpConsumerToolVisibility(tool).includes('model')) {
        if (!stored && !Object.prototype.hasOwnProperty.call(snapshot.tools, name)) return
        throw new McpControlError('connection')
    }
    if (
        !stored ||
        !isToolEnabled(stored, item.options?.disableToolDefault) ||
        !matchesToolVersion(snapshot, name, targetFingerprint(item), toolFingerprint(server, tool))
    )
        throw new McpControlError('connection')
}
