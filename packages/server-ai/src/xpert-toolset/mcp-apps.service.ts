import { toolResultForHistoryResume } from '../mcp-app-runtime/mcp-app-history-visualization'
import { MCP_APP_TOOL_AUTHORIZE } from '@xpert-ai/chatkit-types'
import { authorizeMcpAppViewTool } from '../mcp-app-runtime/mcp-app-view-tools'
import type { ActorTokenRuntimeFactory } from '@xpert-ai/plugin-sdk'
import { ActorTokenRuntimeService } from '../actor-token/actor-token-runtime.service'
import {
    assertMcpAppActorScope,
    prepareMcpAppActorConnection,
    type McpAppActorLease
} from '../mcp-app-runtime/mcp-app-actor-connection'
import { mcpAppSessionTtl } from '../mcp-app-runtime/mcp-app-session'
import { collectMcpAppComponentData, matchesExpectedValue } from '../mcp-app-runtime/mcp-app-history-component'
import { McpAppHistoryService, mcpAppSessionUnavailable } from '../mcp-app-runtime/mcp-app-history.service'
import { McpAppHistoryStoreService } from '../mcp-app-runtime/mcp-app-history-store.service'
import {
    McpAppReviveQuery,
    NormalizedMcpAppReviveQuery,
    JsonRpcRequest,
    isRecord,
    getErrorMessage,
    readString,
    normalizeReviveQuery,
    reviveQueryFromSnapshot,
    parseJsonRpcRequest,
    jsonRpcResult,
    jsonRpcError
} from '../mcp-app-runtime/mcp-app-request'
import { MiddlewareMcpAppsService } from '../mcp-app-runtime/middleware-mcp-apps.service'
import { assertMcpAppAssistantAudience } from '../mcp-app-runtime/mcp-app-audience'
import type { RuntimeResourceService } from '../agent-plugin/runtime/runtime-resource.service'
import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    Inject,
    Optional,
    Logger,
    NotFoundException,
    OnModuleDestroy,
    OnModuleInit
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import type { TMCPSchema, TMcpToolAppMeta } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { EnvStateQuery } from '../environment'
import {
    appendMcpAppLog,
    appendMcpAppMessage,
    applyMcpAppInstanceSnapshot,
    callMcpAppTool,
    configureMcpAppInstancePersistence,
    detachMcpAppInstancesForClient,
    getInitialMcpAppToolInput,
    getInitialMcpAppToolResult,
    getMcpAppToolMetadata,
    getMcpAppInstance,
    isMcpAppTokenRequired,
    listMcpToolAppMetadata,
    listMcpAppVisibleToolMetadata,
    removeMcpAppInstance,
    readMcpAppResource,
    readMcpAppServerResource,
    createMcpAppInstanceToken,
    refreshMcpAppInstanceToken,
    restoreMcpAppInstance,
    runMcpAppInstanceMutation,
    updateMcpAppModelContext,
    verifyMcpAppInstanceToken,
    waitForMcpAppInstancePersistence
} from './provider/mcp/app-support'
import type { McpAppInstance } from './provider/mcp/app-support'
import { ChatMessageService } from '../chat-message/chat-message.service'
import { createProMCPClient } from './provider/mcp/pro'
import { createMCPClient } from './provider/mcp/types'
import { XpertToolsetService } from './xpert-toolset.service'
import {
    McpAppInstanceSnapshot,
    McpAppAuditService,
    McpAppInstanceStoreService,
    McpAppToolApprovalService
} from '../mcp-app-runtime'
import { LangChainMcpConnection } from '../mcp-consumer/connection/langchain-mcp-connection'
import { McpConsumerPrompts } from '../mcp-consumer/prompts/mcp-consumer-prompts'
import { McpConsumerResources } from '../mcp-consumer/resources/mcp-consumer-resources'

export type { McpAppReviveQuery, JsonRpcRequest } from '../mcp-app-runtime/mcp-app-request'
@Injectable()
export class McpAppsService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(McpAppsService.name)

    private readonly actorConnections = new WeakMap<NonNullable<McpAppInstance['client']>, McpAppActorLease>()

    constructor(
        private readonly toolsetService: XpertToolsetService,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly messageService: ChatMessageService,
        private readonly audit: McpAppAuditService,
        private readonly instanceStore: McpAppInstanceStoreService,
        private readonly approvals: McpAppToolApprovalService,
        private readonly history: McpAppHistoryService,
        private readonly historyStore: McpAppHistoryStoreService,
        @Inject(ActorTokenRuntimeService) private readonly actorTokens: ActorTokenRuntimeFactory,
        @Optional() @Inject('XpertRuntimeResourceService') private readonly runtimeResources?: RuntimeResourceService,
        @Optional() private readonly middlewareApps?: MiddlewareMcpAppsService
    ) {}

    onModuleInit() {
        configureMcpAppInstancePersistence({
            save: async (snapshot) => {
                await this.historyStore.preserve(snapshot)
                return this.instanceStore.save(snapshot)
            },
            get: (appInstanceId) => this.instanceStore.get(appInstanceId),
            delete: async (appInstanceId, expectedStateVersion) => {
                await this.instanceStore.delete(appInstanceId, expectedStateVersion)
            },
            onError: (operation, error) =>
                this.logger.error(`Failed to ${operation} MCP App instance state: ${getErrorMessage(error)}`)
        })
    }

    onModuleDestroy() {
        configureMcpAppInstancePersistence(null)
    }

    private async getInstance(
        appInstanceId: string,
        query?: McpAppReviveQuery,
        options?: { allowMessageBootstrap?: boolean }
    ) {
        let normalizedQuery = normalizeReviveQuery(query)
        const instance = getMcpAppInstance(appInstanceId)
        if (instance) {
            const snapshot = await this.instanceStore.get(appInstanceId)
            if (snapshot) applyMcpAppInstanceSnapshot(instance, snapshot)
            this.assertInstanceUser(instance.userId)
            await this.assertAccessForInstance(instance, normalizedQuery, options)
            if (instance.middleware) await instance.middleware.assertAccess()
            else await this.runtimeResources?.assertToolsetAccess(instance.toolset)
            const actor = instance.client && this.actorConnections.get(instance.client)
            if (!instance.client || !actor) return instance
            assertMcpAppActorScope(actor.scope)
            if (actor.expiresAt > Date.now() + 30_000) return instance
            // Reconnect before the next operation; never replay an already dispatched tool call.
            if (detachMcpAppInstancesForClient(instance.client)) {
                try {
                    await instance.destroy?.()
                } finally {
                    await instance.client.close()
                }
            }
        }

        const snapshot = await this.instanceStore.get(appInstanceId)
        if (!snapshot) {
            if (!normalizedQuery.messageId) throw new NotFoundException()
            const { snapshot: original } = await this.history.load(appInstanceId, normalizedQuery.messageId)
            throw mcpAppSessionUnavailable(Boolean(original))
        }
        await assertMcpAppAssistantAudience(snapshot.executionContext, this.queryBus)
        normalizedQuery = reviveQueryFromSnapshot(normalizedQuery, snapshot)
        const revived = await this.reviveInstance(appInstanceId, normalizedQuery, options, snapshot)
        if (!revived) {
            throw new NotFoundException('MCP App instance was not found or has expired')
        }
        if (revived.middleware) await revived.middleware.assertAccess()
        else await this.runtimeResources?.assertToolsetAccess(revived.toolset)
        return revived
    }

    private async assertAccessForInstance(
        instance: McpAppInstance,
        query: NormalizedMcpAppReviveQuery,
        options?: { allowMessageBootstrap?: boolean }
    ) {
        await assertMcpAppAssistantAudience(instance.executionContext, this.queryBus)
        try {
            this.assertTokenForInstance(instance, query)
            return
        } catch (error) {
            if (!options?.allowMessageBootstrap) {
                throw error
            }
        }

        await this.assertMessageBootstrap(instance.id, query, instance.toolset, instance.toolMeta)
    }

    private assertTokenForInstance(instance: McpAppInstance, query: NormalizedMcpAppReviveQuery) {
        if (!query.token) {
            if (isMcpAppTokenRequired()) {
                throw new ForbiddenException('MCP App token is required')
            }
            return
        }

        try {
            verifyMcpAppInstanceToken(query.token, {
                appInstanceId: instance.id,
                tenantId: instance.toolset.tenantId,
                organizationId: instance.toolset.organizationId,
                workspaceId: instance.toolset.workspaceId,
                userId: instance.userId,
                toolsetId: instance.toolset.id,
                serverName: instance.toolMeta.serverName,
                toolName: instance.toolMeta.name,
                resourceUri: instance.toolMeta.ui?.resourceUri,
                toolCallId: instance.toolCallId
            })
        } catch (error) {
            throw new ForbiddenException(getErrorMessage(error))
        }
    }

    private assertExpiredTokenForBootstrap(
        appInstanceId: string,
        query: NormalizedMcpAppReviveQuery,
        toolset?: McpAppInstance['toolset'],
        toolMeta?: TMcpToolAppMeta
    ) {
        if (!query.token) {
            return false
        }

        verifyMcpAppInstanceToken(
            query.token,
            {
                appInstanceId,
                tenantId: toolset?.tenantId,
                organizationId: toolset?.organizationId,
                workspaceId: toolset?.workspaceId,
                toolsetId: toolset?.id ?? query.toolsetId,
                serverName: toolMeta?.serverName ?? query.serverName,
                toolName: toolMeta?.name ?? query.toolName,
                resourceUri: toolMeta?.ui?.resourceUri ?? query.resourceUri,
                toolCallId: query.toolCallId
            },
            { ignoreExpiration: true }
        )
        return true
    }

    private async assertMessageBootstrap(
        appInstanceId: string,
        query: NormalizedMcpAppReviveQuery,
        toolset?: McpAppInstance['toolset'],
        toolMeta?: TMcpToolAppMeta
    ) {
        let tokenError: unknown
        try {
            this.assertExpiredTokenForBootstrap(appInstanceId, query, toolset, toolMeta)
        } catch (error) {
            tokenError = error
        }

        if (!query.messageId) {
            if (tokenError) {
                throw new ForbiddenException(getErrorMessage(tokenError))
            }
            if (isMcpAppTokenRequired()) {
                throw new ForbiddenException('MCP App message bootstrap metadata is required')
            }
            return
        }

        const message = await this.messageService.findOneAuthorized(query.messageId)
        const components = [
            ...collectMcpAppComponentData(message?.events),
            ...collectMcpAppComponentData(message?.content)
        ]
        const matched = components.some((data) => {
            if (readString(data.appInstanceId) !== appInstanceId) {
                return false
            }

            return (
                matchesExpectedValue(readString(data.toolsetId), [toolset?.id, query.toolsetId]) &&
                matchesExpectedValue(readString(data.serverName), [toolMeta?.serverName, query.serverName]) &&
                matchesExpectedValue(readString(data.resourceUri), [toolMeta?.ui?.resourceUri, query.resourceUri]) &&
                matchesExpectedValue(readString(data.toolCallId), [query.toolCallId]) &&
                matchesExpectedValue(readString(data.toolName), [toolMeta?.name, toolMeta?.displayName, query.toolName])
            )
        })

        if (!matched) {
            throw new ForbiddenException('MCP App message bootstrap metadata was not found')
        }
    }

    private assertReviveToken(
        appInstanceId: string,
        query: NormalizedMcpAppReviveQuery,
        toolset?: McpAppInstance['toolset'],
        toolMeta?: TMcpToolAppMeta,
        userId?: string,
        options?: { allowMessageBootstrap?: boolean }
    ) {
        if (!query.token) {
            if (isMcpAppTokenRequired() && !options?.allowMessageBootstrap) {
                throw new ForbiddenException('MCP App token is required')
            }
            return
        }

        try {
            verifyMcpAppInstanceToken(query.token, {
                appInstanceId,
                tenantId: toolset?.tenantId,
                organizationId: toolset?.organizationId,
                workspaceId: toolset?.workspaceId,
                userId,
                toolsetId: toolset?.id ?? query.toolsetId,
                serverName: toolMeta?.serverName ?? query.serverName,
                toolName: toolMeta?.name ?? query.toolName,
                resourceUri: toolMeta?.ui?.resourceUri ?? query.resourceUri,
                toolCallId: query.toolCallId
            })
        } catch (error) {
            throw new ForbiddenException(getErrorMessage(error))
        }
    }

    private async assertReviveAccess(
        appInstanceId: string,
        query: NormalizedMcpAppReviveQuery,
        toolset?: McpAppInstance['toolset'],
        toolMeta?: TMcpToolAppMeta,
        userId?: string,
        options?: { allowMessageBootstrap?: boolean }
    ) {
        this.assertInstanceUser(userId)
        try {
            this.assertReviveToken(appInstanceId, query, toolset, toolMeta, userId, options)
            if (query.token || !isMcpAppTokenRequired()) {
                return
            }
        } catch (error) {
            if (!options?.allowMessageBootstrap) {
                throw error
            }
        }

        if (!options?.allowMessageBootstrap) {
            return
        }

        await this.assertMessageBootstrap(appInstanceId, query, toolset, toolMeta)
    }

    private assertInstanceUser(userId?: string) {
        if (userId && RequestContext.currentUserId() !== userId) {
            const defaultValue = 'The MCP App instance belongs to another user.'
            throw new ForbiddenException(
                t('server-ai:Error.McpAppUserBindingMismatch', {
                    defaultValue
                }) || defaultValue
            )
        }
    }

    private async reviveInstance(
        appInstanceId: string,
        query: NormalizedMcpAppReviveQuery,
        options?: { allowMessageBootstrap?: boolean },
        snapshot?: McpAppInstanceSnapshot | null,
        resume = false
    ) {
        if (snapshot?.source && this.middlewareApps) {
            this.assertInstanceUser(snapshot.userId)
            const restored = await this.middlewareApps.restore(snapshot, {
                ...(resume
                    ? {
                          prepareSession: (authorized: McpAppInstanceSnapshot) =>
                              this.instanceStore.resume(authorized, Date.now() + mcpAppSessionTtl(authorized.source))
                      }
                    : {})
            })
            if (!restored) return null
            await this.assertAccessForInstance(restored, query, options)
            await waitForMcpAppInstancePersistence(appInstanceId)
            return restored
        }
        if (!query.toolsetId || !query.resourceUri?.startsWith('ui://')) {
            return null
        }

        const toolset = await this.toolsetService.findOne(query.toolsetId, { relations: ['tools'] })
        if (!toolset?.schema) {
            return null
        }
        await this.assertReviveAccess(appInstanceId, query, toolset, undefined, snapshot?.userId, options)

        await this.runtimeResources?.assertToolsetAccess(toolset)
        const schema = JSON.parse(toolset.schema) as TMCPSchema
        const envState = await this.queryBus.execute(new EnvStateQuery(toolset.workspaceId))
        const runtimeContext = { ...snapshot?.executionContext, appInstanceId, userId: snapshot?.userId }
        const pro = this.toolsetService.isPro()
        if (pro && snapshot && (toolset.id !== snapshot.toolsetId || query.serverName !== snapshot.serverName)) {
            throw new ForbiddenException(t('server-ai:Error.ActorTokenRuntimeIdentityMismatch'))
        }
        const connection =
            pro && snapshot
                ? await prepareMcpAppActorConnection(toolset, schema, envState, snapshot, this.actorTokens)
                : { schema, environment: envState, actor: undefined }
        const { client, destroy } = pro
            ? await createProMCPClient(
                  toolset,
                  null,
                  this.commandBus,
                  connection.schema,
                  connection.environment,
                  snapshot?.executionContext?.xpertId,
                  runtimeContext
              )
            : await createMCPClient(toolset, schema, envState, undefined, runtimeContext)
        if (!client) {
            return null
        }

        if (connection.actor) this.actorConnections.set(client, connection.actor)
        try {
            const toolMeta = await this.findRevivedToolMeta(client, query)
            if (!toolMeta) {
                await destroy?.()
                await client.close()
                return null
            }
            await this.assertReviveAccess(appInstanceId, query, toolset, toolMeta, snapshot?.userId, options)

            if (resume && snapshot)
                snapshot = await this.instanceStore.resume(snapshot, Date.now() + mcpAppSessionTtl(snapshot.source))
            const restored = restoreMcpAppInstance({
                id: appInstanceId,
                client,
                userId: snapshot?.userId,
                executionContext: snapshot?.executionContext,
                destroy,
                toolset,
                toolMeta,
                toolCallId: query.toolCallId,
                toolInput: snapshot?.toolInput,
                toolResult: snapshot?.toolResult,
                modelContext: readModelContext(snapshot?.modelContext),
                messages: snapshot?.messages,
                logs: snapshot?.logs,
                createdAt: snapshot?.createdAt,
                expiresAt: snapshot?.expiresAt,
                stateVersion: snapshot?.stateVersion
            })
            if (!restored) {
                await destroy?.()
                await client.close()
            } else {
                await waitForMcpAppInstancePersistence(appInstanceId)
            }
            return restored
        } catch (error) {
            await destroy?.().catch(() => undefined)
            await client?.close().catch(() => undefined)
            throw error
        }
    }

    private async findRevivedToolMeta(
        client: McpAppInstance['client'],
        query: NormalizedMcpAppReviveQuery
    ): Promise<TMcpToolAppMeta | null> {
        const metadata = await listMcpToolAppMetadata(client)
        const matchesServer = (item: TMcpToolAppMeta) => !query.serverName || item.serverName === query.serverName
        const matchesTool = (item: TMcpToolAppMeta) =>
            !query.toolName || item.name === query.toolName || item.displayName === query.toolName
        const matchesResource = (item: TMcpToolAppMeta) => item.ui?.resourceUri === query.resourceUri
        const isAppVisible = (item: TMcpToolAppMeta) => item.visibility.includes('app')

        const toolMeta =
            metadata.find(
                (item) => matchesServer(item) && matchesTool(item) && matchesResource(item) && isAppVisible(item)
            ) ??
            metadata.find((item) => matchesServer(item) && matchesResource(item) && isAppVisible(item)) ??
            metadata.find((item) => matchesServer(item) && matchesTool(item) && isAppVisible(item))

        if (!toolMeta) {
            return null
        }

        return {
            ...toolMeta,
            ui: {
                ...(toolMeta.ui ?? {}),
                resourceUri: query.resourceUri
            }
        }
    }

    async getHistory(appInstanceId: string, messageId: string) {
        return (await this.history.load(appInstanceId, messageId)).history
    }

    async resume(appInstanceId: string, messageId: string) {
        const { snapshot } = await this.history.load(appInstanceId, messageId)
        if (!snapshot?.executionContext || !snapshot.userId || (!snapshot.source && !snapshot.toolsetId))
            throw mcpAppSessionUnavailable(false)
        this.assertInstanceUser(snapshot.userId)
        await assertMcpAppAssistantAudience(snapshot.executionContext, this.queryBus)
        return runMcpAppInstanceMutation(appInstanceId, async () => {
            const { historyVisualization, ...initial } = snapshot
            const query = reviveQueryFromSnapshot({ messageId }, initial)
            // Repeated resumes reuse a valid lease; Redis arbitrates simultaneous API replicas.
            const instance =
                getMcpAppInstance(appInstanceId) ??
                (await this.reviveInstance(
                    appInstanceId,
                    query,
                    { allowMessageBootstrap: true },
                    { ...initial, toolResult: toolResultForHistoryResume(initial.toolResult, historyVisualization) },
                    true
                ))
            if (!instance) throw mcpAppSessionUnavailable(false)
            this.assertInstanceUser(instance.userId)
            await assertMcpAppAssistantAudience(instance.executionContext, this.queryBus)
            if (instance.middleware) await instance.middleware.assertAccess()
            else await this.runtimeResources?.assertToolsetAccess(instance.toolset)
            await waitForMcpAppInstancePersistence(appInstanceId)
            return this.getResource(appInstanceId, { ...query, token: createMcpAppInstanceToken(instance) })
        })
    }

    async getResource(appInstanceId: string, query?: McpAppReviveQuery) {
        const instance = await this.getInstance(appInstanceId, query, { allowMessageBootstrap: true })
        const resource = await readMcpAppResource(instance)
        const appInstanceToken = createMcpAppInstanceToken(instance)

        return {
            ...resource,
            appInstanceToken,
            resourceUri: resource.uri ?? instance.toolMeta.ui?.resourceUri,
            csp: resource.csp,
            permissions: resource.permissions,
            domain: resource.domain,
            prefersBorder: resource.prefersBorder,
            toolInfo: {
                name: instance.toolMeta.displayName,
                originalName: instance.toolMeta.name,
                inputSchema: instance.toolMeta.inputSchema ?? { type: 'object', properties: {} },
                title: resource.title ?? instance.toolMeta.ui?.title,
                description: resource.description ?? instance.toolMeta.ui?.description,
                icon: resource.icon ?? instance.toolMeta.ui?.icon,
                serverName: instance.toolMeta.serverName,
                toolCallId: instance.toolCallId,
                toolsetId: instance.toolset.id
            },
            toolInput: getInitialMcpAppToolInput(instance),
            toolResult: getInitialMcpAppToolResult(instance)
        }
    }

    async handleRpc(appInstanceId: string, value: unknown, query?: McpAppReviveQuery) {
        const request = parseJsonRpcRequest(value)
        if (!request) {
            return jsonRpcError(null, { code: -32600, message: 'Invalid JSON-RPC request' })
        }
        const instance = await this.getInstance(appInstanceId, query)
        const id = request?.id ?? null
        const method = request?.method

        if (!method) {
            return jsonRpcError(id, {
                code: -32600,
                message: 'Invalid JSON-RPC request'
            })
        }

        let toolName = readRequestedToolName(request.params)
        let risk: ReturnType<McpAppToolApprovalService['risk']> | undefined
        let approvalId = readApprovalIdFromUnknown(request.params)
        const startedAt = Date.now()
        const audit = await this.audit.start({
            instance,
            method,
            params: request.params,
            toolName,
            approvalId
        })

        try {
            const response = await (async () => {
                switch (method) {
                    case MCP_APP_TOOL_AUTHORIZE:
                        risk = 'write'
                        return authorizeMcpAppViewTool(instance, request, this.approvals)
                    case 'ping':
                        return jsonRpcResult(id, {})
                    case 'tools/call': {
                        if (!isRecord(request.params)) {
                            throw new BadRequestException('tools/call params must be an object')
                        }
                        const name = typeof request.params.name === 'string' ? request.params.name : null
                        if (!name) {
                            throw new BadRequestException('tools/call params.name is required')
                        }
                        const arguments_ = request.params.arguments ?? request.params.input ?? {}
                        const toolMeta = await getMcpAppToolMetadata(instance, name)
                        if (!toolMeta || !toolMeta.visibility.includes('app')) {
                            throw new NotFoundException(`MCP App tool '${name}' was not found`)
                        }
                        toolName = toolMeta.name
                        risk = this.approvals.risk(
                            toolMeta.annotations,
                            instance.toolset?.options?.trustToolAnnotations === true
                        )
                        const requiresApproval = instance.middleware
                            ? await instance.middleware.requiresApproval(name)
                            : risk !== 'read'
                        if (requiresApproval) {
                            approvalId = readApprovalId(request.params)
                            if (!approvalId) {
                                const approval = await this.approvals.request({
                                    appInstanceId,
                                    tenantId: instance.toolset.tenantId,
                                    workspaceId: instance.toolset.workspaceId,
                                    toolName: toolMeta.name,
                                    arguments: arguments_,
                                    risk: risk === 'read' ? 'write' : risk
                                })
                                return jsonRpcError(id, {
                                    code: -32001,
                                    message: 'MCP App tool call requires user approval',
                                    data: approval
                                })
                            }
                            await this.approvals.consume({
                                approvalId,
                                appInstanceId,
                                toolName: toolMeta.name,
                                arguments: arguments_
                            })
                        }
                        return jsonRpcResult(id, await callMcpAppTool(instance, name, arguments_))
                    }
                    case 'tools/list':
                        return jsonRpcResult(id, { tools: await listMcpAppVisibleToolMetadata(instance) })
                    case 'resources/list':
                        return jsonRpcResult(id, await this.listServerItems(instance, 'resources'))
                    case 'resources/templates/list':
                        return jsonRpcResult(id, await this.listServerItems(instance, 'resourceTemplates'))
                    case 'prompts/list':
                        return jsonRpcResult(id, await this.listServerItems(instance, 'prompts'))
                    case 'resources/read': {
                        if (!isRecord(request.params) || typeof request.params.uri !== 'string') {
                            throw new BadRequestException('resources/read params.uri is required')
                        }
                        return jsonRpcResult(id, await readMcpAppServerResource(instance, request.params.uri))
                    }
                    case 'ui/open-link': {
                        if (!isRecord(request.params) || typeof request.params.url !== 'string') {
                            throw new BadRequestException('ui/open-link params.url is required')
                        }
                        if (!isHttpUrl(request.params.url)) {
                            throw new BadRequestException('ui/open-link only allows http or https URLs')
                        }
                        return jsonRpcResult(id, {})
                    }
                    case 'ui/message': {
                        await runMcpAppInstanceMutation(appInstanceId, async () => {
                            appendMcpAppMessage(instance, request.params)
                            await waitForMcpAppInstancePersistence(appInstanceId)
                        })
                        return jsonRpcResult(
                            id,
                            instance.middleware?.source.interruptAfter
                                ? {
                                      continuation: {
                                          type: 'tool_after',
                                          toolCallId: instance.toolCallId,
                                          executionId: instance.executionContext?.executionId
                                      }
                                  }
                                : {}
                        )
                    }
                    case 'ui/update-model-context': {
                        await runMcpAppInstanceMutation(appInstanceId, async () => {
                            updateMcpAppModelContext(instance, request.params)
                            await waitForMcpAppInstancePersistence(appInstanceId)
                        })
                        return jsonRpcResult(id, {})
                    }
                    case 'ui/request-display-mode':
                        return jsonRpcResult(id, { mode: requestedDisplayMode(request.params) })
                    case 'ui/download-file': {
                        validateMcpAppDownloadRequest(request.params)
                        const download = mcpAppDownloadApprovalArguments(request.params)
                        toolName = 'ui/download-file'
                        risk = 'write'
                        approvalId = isRecord(request.params) ? readApprovalId(request.params) : undefined
                        if (!approvalId) {
                            const approval = await this.approvals.request({
                                appInstanceId,
                                tenantId: instance.toolset.tenantId,
                                workspaceId: instance.toolset.workspaceId,
                                toolName,
                                arguments: download,
                                risk
                            })
                            return jsonRpcError(id, {
                                code: -32001,
                                message: 'MCP App file download requires user confirmation',
                                data: approval
                            })
                        }
                        await this.approvals.consume({
                            approvalId,
                            appInstanceId,
                            toolName,
                            arguments: download
                        })
                        return jsonRpcResult(id, {})
                    }
                    case 'ui/resource-teardown':
                        await this.releaseInstance(instance)
                        return jsonRpcResult(id, {})
                    case 'ui/host-context-changed':
                        await runMcpAppInstanceMutation(appInstanceId, async () => {
                            updateMcpAppModelContext(instance, request.params)
                            await waitForMcpAppInstancePersistence(appInstanceId)
                        })
                        return jsonRpcResult(id, {})
                    case 'notifications/message':
                        await runMcpAppInstanceMutation(appInstanceId, async () => {
                            appendMcpAppLog(instance, request.params)
                            await waitForMcpAppInstancePersistence(appInstanceId)
                        })
                        return jsonRpcResult(id, {})
                    default:
                        if (method.startsWith('ui/notifications/')) {
                            return jsonRpcResult(id, {})
                        }
                        return jsonRpcError(id, {
                            code: -32601,
                            message: `Unsupported MCP App method '${method}'`
                        })
                }
            })()

            const rpcErrorCode = readJsonRpcErrorCode(response)
            await this.audit.finish(
                audit,
                startedAt,
                rpcErrorCode === -32001 ? 'approval_required' : rpcErrorCode ? 'failed' : 'succeeded',
                {
                    toolName,
                    risk,
                    approvalId,
                    ...(rpcErrorCode ? { error: { code: rpcErrorCode } } : {})
                }
            )
            return response
        } catch (error) {
            await this.audit.finish(audit, startedAt, 'failed', { error, toolName, risk, approvalId })
            return jsonRpcError(id, {
                code: -32000,
                message: getErrorMessage(error)
            })
        }
    }

    async approve(appInstanceId: string, approvalId: string, query?: McpAppReviveQuery) {
        const instance = await this.getInstance(appInstanceId, query)
        const startedAt = Date.now()
        const audit = await this.audit.start({ instance, method: 'ui/approve-tool', approvalId })
        try {
            const result = await this.approvals.approve(appInstanceId, approvalId)
            await this.audit.finish(audit, startedAt, 'approved', {
                toolName: result.toolName,
                risk: result.risk,
                approvalId
            })
            return result
        } catch (error) {
            await this.audit.finish(audit, startedAt, 'failed', { error, approvalId })
            throw error
        }
    }

    async reject(appInstanceId: string, approvalId: string, query?: McpAppReviveQuery) {
        const instance = await this.getInstance(appInstanceId, query)
        const startedAt = Date.now()
        const audit = await this.audit.start({ instance, method: 'ui/reject-tool', approvalId })
        try {
            const result = await this.approvals.reject(appInstanceId, approvalId)
            await this.audit.finish(audit, startedAt, 'rejected', {
                toolName: result.toolName,
                risk: result.risk,
                approvalId
            })
            return result
        } catch (error) {
            await this.audit.finish(audit, startedAt, 'failed', { error, approvalId })
            throw error
        }
    }

    async teardown(appInstanceId: string, query?: McpAppReviveQuery) {
        const instance = await this.getInstance(appInstanceId, query)
        const startedAt = Date.now()
        const audit = await this.audit.start({ instance, method: 'ui/resource-teardown' })
        try {
            await this.releaseInstance(instance)
            await this.audit.finish(audit, startedAt, 'succeeded')
            return { removed: !instance.middleware?.source.interruptAfter }
        } catch (error) {
            await this.audit.finish(audit, startedAt, 'failed', { error })
            throw error
        }
    }

    private async releaseInstance(instance: McpAppInstance) {
        await runMcpAppInstanceMutation(instance.id, async () => {
            // Unmounting a form releases its UI, not the paused tool's continuation.
            // Retain the server-side identity so conversation history can reopen it.
            if (instance.middleware?.source.interruptAfter) {
                refreshMcpAppInstanceToken(instance)
                await waitForMcpAppInstancePersistence(instance.id)
                return
            }
            removeMcpAppInstance(instance.id)
            await waitForMcpAppInstancePersistence(instance.id)
        })
    }

    private async listServerItems(instance: McpAppInstance, type: 'resources' | 'resourceTemplates' | 'prompts') {
        if (instance.middleware) return { [type]: [] }
        const connection = new LangChainMcpConnection(instance.client)
        const resources = new McpConsumerResources(connection)
        const prompts = new McpConsumerPrompts(connection)
        const serverName = instance.toolMeta.serverName
        const items =
            type === 'resources'
                ? await resources.list(serverName)
                : type === 'resourceTemplates'
                  ? await resources.listTemplates(serverName)
                  : await prompts.list(serverName)
        return { [type]: items }
    }
}

function readApprovalId(params: object) {
    const direct = Reflect.get(params, 'approvalId')
    if (typeof direct === 'string' && direct) return direct
    const meta = Reflect.get(params, '_meta')
    const value = typeof meta === 'object' && meta !== null ? Reflect.get(meta, 'approvalId') : undefined
    return typeof value === 'string' && value ? value : undefined
}

function readApprovalIdFromUnknown(value: unknown) {
    return isRecord(value) ? readApprovalId(value) : undefined
}

function readRequestedToolName(value: unknown) {
    if (!isRecord(value)) return undefined
    return typeof value.name === 'string' && value.name.trim() ? value.name.trim() : undefined
}

function readJsonRpcErrorCode(value: unknown) {
    if (!isRecord(value) || !isRecord(value.error)) return undefined
    return typeof value.error.code === 'number' ? value.error.code : undefined
}

const MCP_APP_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024

function validateMcpAppDownloadRequest(value: unknown) {
    if (!isRecord(value) || !Array.isArray(value.contents) || value.contents.length === 0) {
        throw new BadRequestException('ui/download-file params.contents must be a non-empty array')
    }
    if (value.contents.length > 20) {
        throw new BadRequestException('ui/download-file accepts at most 20 content items')
    }
    if (value.isError !== undefined && typeof value.isError !== 'boolean') {
        throw new BadRequestException('ui/download-file params.isError must be a boolean')
    }

    let totalBytes = 0
    for (const item of value.contents) {
        if (!isRecord(item)) throw new BadRequestException('ui/download-file content item is invalid')
        if (item.type === 'resource') {
            if (!isRecord(item.resource) || typeof item.resource.uri !== 'string') {
                throw new BadRequestException('ui/download-file embedded resource is invalid')
            }
            const text = item.resource.text
            const blob = item.resource.blob
            if (typeof text === 'string') totalBytes += Buffer.byteLength(text, 'utf8')
            else if (typeof blob === 'string') totalBytes += Buffer.byteLength(blob, 'base64')
            else throw new BadRequestException('ui/download-file embedded resource must contain text or blob')
        } else if (item.type === 'resource_link') {
            if (typeof item.uri !== 'string' || typeof item.name !== 'string' || !isHttpUrl(item.uri)) {
                throw new BadRequestException(
                    'ui/download-file resource link must use http or https and include a name'
                )
            }
        } else {
            throw new BadRequestException('ui/download-file content type is unsupported')
        }
    }
    if (totalBytes > MCP_APP_DOWNLOAD_MAX_BYTES) {
        throw new BadRequestException('ui/download-file content exceeds the 20 MiB limit')
    }
}

function mcpAppDownloadApprovalArguments(value: unknown) {
    if (!isRecord(value) || !Array.isArray(value.contents)) return value
    return {
        contents: value.contents,
        ...(typeof value.isError === 'boolean' ? { isError: value.isError } : {})
    }
}

function isHttpUrl(value: string) {
    try {
        const url = new URL(value)
        return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
        return false
    }
}

function requestedDisplayMode(params: unknown) {
    if (!isRecord(params)) return 'inline'
    const mode = params.mode
    if (mode === 'picture-in-picture') return 'pip'
    return mode === 'fullscreen' || mode === 'pip' ? mode : 'inline'
}

function readModelContext(value: unknown): McpAppInstance['modelContext'] | undefined {
    if (!isRecord(value)) return undefined
    const updatedAt = value.updatedAt
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return undefined
    return {
        content: value.content,
        structuredContent: isRecord(value.structuredContent) ? value.structuredContent : undefined,
        updatedAt
    }
}
