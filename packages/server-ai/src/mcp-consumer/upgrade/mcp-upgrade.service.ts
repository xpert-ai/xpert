import { CommandBus } from '@nestjs/cqrs'
import { authorableAssistants } from '../visible-assistants'
import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Repository } from 'typeorm'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { XpertTool } from '../../xpert-tool/xpert-tool.entity'
import { Xpert } from '../../xpert/xpert.entity'
import { getPluginManagedMcpOptions } from '../../xpert-toolset/provider/mcp/plugin-managed-runtime'
import {
    McpConsumerCapabilitiesService,
    normalizeMcpConsumerToolVisibility
} from '../mcp-consumer-capabilities.service'
import { invalidSetup } from '../mcp-setup.schema'
import { mcpConnectionVersion } from '../runtime/mcp-connection-version'
import { compareCapabilities, type Snapshot, upgradeConflict } from './compare'
import { isDeepStrictEqual } from 'node:util'
import { isToolInstalled, readToolSnapshot, writeToolSnapshot } from './policy'
import { impact } from './impact'
import { waitForToolChange } from './watch'

@Injectable()
export class McpUpgradeService {
    private readonly logger = new Logger(McpUpgradeService.name)

    constructor(
        @InjectRepository(XpertToolset) private readonly repository: Repository<XpertToolset>,
        private readonly access: XpertWorkspaceAccessService,
        private readonly capabilities: McpConsumerCapabilitiesService,
        private readonly commands: CommandBus
    ) {}

    private async context(workspaceId: string, toolsetId: string, action: 'state' | 'manage' = 'manage') {
        // Authors need the stored selection policy. Only managers can contact the remote service here.
        const { workspace } =
            action === 'state'
                ? await this.access.assertCanWrite(workspaceId)
                : await this.access.assertCanManage(workspaceId)
        const { tenantId, organizationId } = workspace
        if (!tenantId || !organizationId || organizationId !== RequestContext.getOrganizationId()) throw invalidSetup()
        const scope = { tenantId, organizationId, workspaceId }
        const where = { ...scope, id: toolsetId, category: XpertToolsetCategoryEnum.MCP }
        const item = await this.repository.findOne({ where, relations: ['tools'] })
        if (!item || getPluginManagedMcpOptions(item)) throw invalidSetup()
        return { scope, where, item }
    }

    private status(item: XpertToolset, snapshot?: Snapshot) {
        return {
            upgradedAt: snapshot?.upgradedAt,
            unavailable: (item.tools ?? [])
                .filter((tool) => !isToolInstalled(item, snapshot, tool.name))
                .map((tool) => tool.name),
            explicit: Object.entries(snapshot?.tools ?? {})
                .filter(([, v]) => v.explicit)
                .map(([name]) => name)
        }
    }

    async state(workspaceId: string, toolsetId: string) {
        const { item } = await this.context(workspaceId, toolsetId, 'state')
        return this.status(item, await readToolSnapshot(this.repository.manager, item))
    }

    async watch(workspaceId: string, toolsetId: string, signal: AbortSignal) {
        await this.context(workspaceId, toolsetId)
        return this.capabilities.withConsumer(workspaceId, toolsetId, (consumer) => waitForToolChange(consumer, signal))
    }

    private async discover(workspaceId: string, toolsetId: string) {
        const context = await this.context(workspaceId, toolsetId)
        const { item } = context
        const initial = await readToolSnapshot(this.repository.manager, item)
        // Discovery must succeed for every server before any state can be updated.
        const observations = await this.capabilities.withConsumer(workspaceId, toolsetId, async (consumer) => {
            const names = consumer.connection.serverNames()
            if (!names.length) throw invalidSetup()
            const signal = AbortSignal.timeout(30000)
            const groups = await Promise.all(
                names.map(async (server) => {
                    const tools = await consumer.tools.list(server, { signal, maxTools: 10000, maxPages: 100 })
                    return tools
                        .filter((tool) => normalizeMcpConsumerToolVisibility(tool).includes('model'))
                        .map((tool) => ({ name: consumer.connection.formatToolName(server, tool.name), server, tool }))
                })
            )
            return groups.flat()
        })
        await this.access.assertCanManage(workspaceId)
        return { ...context, initial, ...compareCapabilities(item, initial, observations) }
    }

    async check(workspaceId: string, toolsetId: string) {
        const { scope, item, initial, changes } = await this.discover(workspaceId, toolsetId)
        const candidates = changes.some((c) => c.kind !== 'added')
            ? await this.repository.manager.find(Xpert, {
                  where: { ...scope, latest: true },
                  select: { id: true, title: true, name: true, draft: true, graph: true, businessAreaId: true },
                  loadEagerRelations: false
              })
            : []
        const items = await authorableAssistants(candidates, this.commands)
        return {
            ...this.status(item, initial),
            changes: changes.map(({ explicit, ...change }) => ({
                ...change,
                affected:
                    change.kind === 'added'
                        ? []
                        : impact(items, { toolsetId, toolsetName: item.name, name: change.name, explicit })
            }))
        }
    }

    async upgrade(workspaceId: string, toolsetId: string) {
        const userId = RequestContext.currentUserId()
        if (!userId) throw invalidSetup()
        const { scope, where, item, initial, snapshot, changes, updates } = await this.discover(workspaceId, toolsetId)
        if (initial?.upgradedAt && initial.target === snapshot.target && !changes.length)
            return this.status(item, initial)
        const version = mcpConnectionVersion(item)
        await this.repository.manager.transaction(async (tx) => {
            const locked = await tx.findOne(XpertToolset, {
                where,
                select: { id: true, mcpToolSnapshot: true },
                loadEagerRelations: false,
                lock: { mode: 'pessimistic_write' }
            })
            if (!locked || !isDeepStrictEqual(locked.mcpToolSnapshot ?? undefined, initial)) throw upgradeConflict()
            const latest = await tx.findOne(XpertToolset, { where, relations: ['tools'] })
            if (!latest || version !== mcpConnectionVersion(latest)) throw upgradeConflict()
            for (const { name, tool } of updates) {
                const existing = latest.tools?.find((t) => t.name === name)
                const fields = { description: tool.description ?? '', schema: tool.inputSchema }
                if (existing) await tx.save(XpertTool, { id: existing.id, ...fields })
                else
                    await tx.save(
                        tx.create(XpertTool, {
                            tenantId: scope.tenantId,
                            organizationId: scope.organizationId,
                            toolsetId,
                            name,
                            disabled: false,
                            ...fields
                        })
                    )
            }
            snapshot.upgradedAt = new Date().toISOString()
            snapshot.upgradedById = userId
            await writeToolSnapshot(tx, latest, snapshot, userId)
        })
        this.logger.log(
            JSON.stringify({
                event: 'mcp.tools.upgraded',
                ...scope,
                toolsetId,
                userId,
                upgradedAt: snapshot.upgradedAt,
                changes: changes.map(({ name, kind }) => ({ name, kind }))
            })
        )
        return this.status(item, snapshot)
    }
}
