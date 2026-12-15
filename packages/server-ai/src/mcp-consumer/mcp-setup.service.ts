import { RunnableLambda } from '@langchain/core/runnables'
import {
    IXpertTool,
    IXpertToolset,
    MCPServerType,
    TMCPSchema,
    XpertToolsetCategoryEnum,
    isToolEnabled
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Injectable, UnprocessableEntityException, ForbiddenException, BadGatewayException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { In, Repository } from 'typeorm'
import { t } from 'i18next'
import { EnvStateQuery } from '../environment'
import { normalizeTrustedUrl, assertPublicResolution } from '../mcp/oauth-network'
import { XpertToolset } from '../xpert-toolset/xpert-toolset.entity'
import { createMCPClient } from '../xpert-toolset/provider/mcp/types'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { canSignInToMcp } from './auth/mcp-member'
import { draftScope } from './auth/mcp-draft'
import { McpConsumerOAuthSession } from './auth/mcp-consumer-oauth-session.entity'
import { McpConsumerOAuthCredential } from './auth/mcp-consumer-oauth-credential.entity'
import { LangChainMcpConnection } from './connection/langchain-mcp-connection'
import { McpConsumerHttpError } from './connection/mcp-consumer-connection'
import { McpConsumer } from './mcp-consumer'
import { McpConsumerCapabilitiesService } from './mcp-consumer-capabilities.service'
import { isToolInstalled } from './upgrade/policy'
import { CommitInput, invalidSetup, PreviewInput } from './mcp-setup.schema'

@Injectable()
export class McpSetupService {
    constructor(
        @InjectRepository(XpertToolset) private readonly toolsets: Repository<XpertToolset>,
        private readonly access: XpertWorkspaceAccessService,
        private readonly capabilities: McpConsumerCapabilitiesService,
        private readonly queries: QueryBus
    ) {}

    async mine() {
        const workspaces = await this.access.findAccessibleWorkspaces(undefined, { purpose: 'runtime' })
        const allowed = new Map<string, string>()
        for (const workspace of workspaces) {
            if (await canSignInToMcp(this.access, workspace)) allowed.set(workspace.id, workspace.name)
        }
        if (!allowed.size) return []
        const items = await this.toolsets.find({
            where: {
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId(),
                workspaceId: In([...allowed.keys()]),
                category: XpertToolsetCategoryEnum.MCP
            },
            select: { id: true, workspaceId: true, name: true, schema: true },
            order: { name: 'ASC' }
        })
        return items.flatMap((item) => {
            const service = memberService(item, true)
            return service.schema ? [{ ...service, workspaceName: allowed.get(item.workspaceId) }] : []
        })
    }

    async list(workspaceId: string) {
        const { workspace } = await this.access.assertCanRun(workspaceId)
        if (!workspace.organizationId || workspace.organizationId !== RequestContext.getOrganizationId())
            throw invalidSetup()
        const items = await this.toolsets
            .createQueryBuilder('toolset')
            .setFindOptions({
                where: {
                    tenantId: workspace.tenantId,
                    organizationId: workspace.organizationId,
                    workspaceId,
                    category: XpertToolsetCategoryEnum.MCP
                },
                relations: ['tools', 'tags'],
                order: { updatedAt: 'DESC' }
            })
            .addSelect('toolset.mcpToolSnapshot')
            .getMany()
        return items.map((item) => {
            const service = memberService(item)
            const snapshot = item.mcpToolSnapshot
            service.tools = service.tools?.filter((t) => isToolInstalled(item, snapshot, t.name))
            const explicitTools = service.tools
                ?.filter((tool) => snapshot?.tools[tool.name]?.explicit)
                .map((tool) => tool.name)
            return explicitTools?.length ? { ...service, explicitTools } : service
        })
    }

    async preview(workspaceId: string, input: PreviewInput) {
        const { workspace } = await this.access.assertCanWrite(workspaceId)
        if (!workspace.organizationId || workspace.organizationId !== RequestContext.getOrganizationId())
            throw invalidSetup()
        const { server, draftId } = input
        if (server.auth?.type === 'oauth') {
            if (!draftId || Object.keys(server.headers ?? {}).length) throw invalidSetup()
            if (server.auth.binding === 'organization') await this.access.assertCanManage(workspaceId)
        } else if (draftId) throw invalidSetup()
        if (server.auth?.type === 'connector') {
            if (server.headers || server.url !== server.auth.resource || RequestContext.currentApiPrincipal())
                throw invalidSetup()
            await this.access.assertCanManage(workspaceId)
        }
        const url = normalizeTrustedUrl(server.url, 'MCP')
        await assertPublicResolution(url, 'MCP')
        const toolset: Partial<IXpertToolset> = {
            id: draftId ?? randomUUID(),
            name: input.name,
            workspaceId,
            tenantId: workspace.tenantId,
            organizationId: workspace.organizationId,
            type: MCPServerType.HTTP,
            category: XpertToolsetCategoryEnum.MCP
        }
        const schema: TMCPSchema = { mcpServers: { '': server } }
        const env = await this.queries.execute(new EnvStateQuery(workspaceId))
        const userId = RequestContext.currentUserId()
        if (!userId) throw invalidSetup()
        return RunnableLambda.from(async () => {
            const { client, destroy } = await createMCPClient(
                toolset,
                schema,
                env ?? {},
                undefined,
                {
                    userId,
                    tenantId: workspace.tenantId,
                    organizationId: workspace.organizationId
                },
                { workspacePreview: true }
            )
            try {
                const connection = new LangChainMcpConnection(client)
                const consumer = new McpConsumer(connection)
                const result = await this.capabilities.describeServer(consumer, input.name)
                const tools: IXpertTool[] = result.tools
                    .filter((tool) => tool.visibility?.includes('model') ?? true)
                    .map((tool) => ({
                        name: connection.formatToolName(input.name, tool.name),
                        description: tool.description,
                        schema: tool.inputSchema,
                        disabled: true
                    }))
                return { server: result, tools }
            } finally {
                await destroy().catch(() => undefined)
                await client.close().catch(() => undefined)
            }
        })
            .invoke({})
            .catch((error: unknown) => {
                if (error instanceof McpConsumerHttpError && error.status === 401)
                    throw new UnprocessableEntityException(
                        t('server-ai:Error.McpLoginRequired', { defaultValue: 'Sign in to the MCP service.' })
                    )
                if (error instanceof McpConsumerHttpError && error.status === 403)
                    throw new ForbiddenException(
                        t('server-ai:Error.McpAccessDenied', { defaultValue: 'The MCP service denied access.' })
                    )
                throw new BadGatewayException(
                    t('server-ai:Error.McpDiscoveryFailed', {
                        defaultValue: 'Could not read the service. Check its URL, transport and authorization.'
                    })
                )
            })
    }

    async commit(workspaceId: string, input: CommitInput) {
        if (input.server.auth?.type !== 'oauth') throw invalidSetup()
        const { tools, server } = await this.preview(workspaceId, input)
        if (
            input.enabled.some((name) => !tools.some((tool) => tool.name === name)) ||
            (!input.enabled.length &&
                !server.resources.length &&
                !server.resourceTemplates.length &&
                !server.prompts.length &&
                !server.apps.length)
        )
            throw invalidSetup()
        const { workspace } = await this.access.assertCanWrite(workspaceId)
        if (input.server.auth.binding === 'organization') await this.access.assertCanManage(workspaceId)
        return this.toolsets.manager.transaction(async (tx) => {
            const session = await tx.findOne(McpConsumerOAuthSession, {
                where: draftScope(workspaceId, input.draftId),
                lock: { mode: 'pessimistic_write' }
            })
            if (
                !session?.consumedAt ||
                session.authorizationUrl ||
                session.organizationId !== workspace.organizationId ||
                session.serverUrl !== new URL(input.server.url).toString() ||
                (await tx.existsBy(XpertToolset, { id: input.draftId }))
            )
                throw invalidSetup()
            const credential = await tx.findOneBy(McpConsumerOAuthCredential, {
                toolsetId: session.toolsetId,
                serverName: '',
                tenantId: session.tenantId,
                organizationId: session.organizationId,
                workspaceId,
                subjectType: session.subjectType,
                subjectId: session.subjectId
            })
            if (!credential?.connectedAt) throw invalidSetup()
            const entity = tx.create(XpertToolset, {
                id: session.toolsetId,
                tenantId: session.tenantId,
                organizationId: session.organizationId,
                workspaceId,
                createdById: session.userId,
                updatedById: session.userId,
                name: input.name,
                description: input.description,
                avatar: input.avatar,
                category: XpertToolsetCategoryEnum.MCP,
                type: MCPServerType.HTTP,
                schema: JSON.stringify({ mcpServers: { '': input.server } }),
                options: { disableToolDefault: true },
                tools: tools.map((tool) => ({ ...tool, disabled: !input.enabled.includes(tool.name) }))
            })
            await tx.save(entity)
            await tx.delete(McpConsumerOAuthSession, { id: session.id })
            return { id: entity.id }
        })
    }
}

// Readers never receive the transport schema, environment, command, header values or tool arguments.
export function memberService(item: IXpertToolset, personalOnly = false): Partial<IXpertToolset> {
    let safeSchema: string | undefined
    try {
        const parsed: TMCPSchema = JSON.parse(item.schema)
        const servers = parsed.servers ?? parsed.mcpServers
        const sanitized = Object.entries(servers)
            .filter(([, s]) => !personalOnly || (s.auth?.type === 'oauth' && s.auth.binding === 'user'))
            .map(([name, s]) => [
                name,
                {
                    type: s.type,
                    auth:
                        s.auth?.type === 'oauth'
                            ? { type: 'oauth', binding: s.auth.binding }
                            : s.auth?.type === 'connector'
                              ? { type: 'connector' }
                              : s.auth?.type === 'api_key' ||
                                  s.auth?.type === 'manual_header' ||
                                  Object.keys(s.headers ?? {}).length
                                ? { type: 'manual_header' }
                                : undefined
                }
            ])
        if (sanitized.length) safeSchema = JSON.stringify({ mcpServers: Object.fromEntries(sanitized) })
    } catch {
        safeSchema = undefined
    }
    return {
        id: item.id,
        workspaceId: item.workspaceId,
        name: item.name,
        type: item.type,
        description: item.description,
        avatar: item.avatar,
        category: item.category,
        schema: safeSchema,
        tags: item.tags?.map(({ id, name }) => ({ id, name })),
        tools: item.tools
            ?.filter((tool) => !tool.deletedAt && isToolEnabled(tool, item.options?.disableToolDefault))
            .map(({ id, name, description }) => ({ id, name, description }))
    }
}
