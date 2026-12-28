import { BadRequestException, ConflictException, forwardRef, Inject, Injectable } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { IUser, IMcpConsumerServerCapabilities, IXpertTool, IXpertToolset } from '@xpert-ai/contracts'
import { AIPermissionsEnum, XpertToolsetCategoryEnum as ToolsetCategory } from '@xpert-ai/contracts'
import { createHash } from 'node:crypto'
import type { PaginationParams } from '@xpert-ai/server-core'
import { XpertToolset } from './xpert-toolset.entity'
import { XpertToolsetService } from './xpert-toolset.service'
import { McpConsumerCapabilitiesService } from '../mcp-consumer/mcp-consumer-capabilities.service'
import { XpertService } from '../xpert/xpert.service'
import { WorkspaceManagementTargetResolver } from '../xpert-workspace/workspace-management-target-resolver.service'
import type {
    WorkspaceMcpBindingPreviewInput,
    WorkspaceMcpBindingApplyInput,
    WorkspaceMcpCapabilitiesInput,
    WorkspaceToolsetInspectInput,
    WorkspaceToolsetRefInput,
    WorkspaceToolsetsCatalogInput
} from './workspace-toolsets-management.schemas'

const MAX_CATALOG_PAGE_SIZE = 50
const MAX_TOOL_COUNT = 200
const MAX_SCHEMA_DEPTH = 6
const MAX_SCHEMA_NODES = 500
const MAX_STRING_LENGTH = 2000

type ManagementStatus = 'ok' | 'not_found' | 'ambiguous' | 'conflict' | 'unavailable' | 'rejected'
type ManagementResult = { status: ManagementStatus; summary: string; [key: string]: unknown }

type SafeToolset = {
    id: string
    name: string
    type?: string
    category?: string
    description?: string
    tags?: Array<{ id: string; name: string }>
    toolCount: number
    tools?: SafeTool[]
    revision: string
}

type SafeTool = {
    id?: string
    name: string
    label?: string
    description?: string
    disabled?: boolean
    schema?: unknown
    revision: string
}

function textValue(value: unknown): string | undefined {
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, MAX_STRING_LENGTH)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    for (const key of ['en_US', 'zh_Hans', 'zh_CN']) {
        const candidate = Reflect.get(value, key)
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().slice(0, MAX_STRING_LENGTH)
    }
    return undefined
}

function canonicalize(value: unknown): unknown {
    if (value instanceof Date) return value.toISOString()
    if (Array.isArray(value)) return value.map(canonicalize)
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value as Record<string, unknown>)
                .sort()
                .map((key) => [key, canonicalize(Reflect.get(value, key))])
        )
    }
    return value
}

function digest(value: unknown): string {
    return createHash('sha256')
        .update(JSON.stringify(canonicalize(value)))
        .digest('hex')
}

function redactText(value: string): string {
    return value
        .replace(/(https?:\/\/)([^\s/@]+):([^\s/@]+)@/gi, '$1<redacted>@')
        .replace(/([?&](?:token|key|secret|password|authorization)=)[^&#\s]+/gi, '$1<redacted>')
        .slice(0, MAX_STRING_LENGTH)
}

function safeUri(value: string, limit = 1000): string {
    try {
        const parsed = new URL(value)
        parsed.username = ''
        parsed.password = ''
        parsed.search = ''
        parsed.hash = ''
        return parsed.toString().slice(0, limit)
    } catch {
        return redactText(value).slice(0, limit)
    }
}

function boundedJson(value: unknown, depth = 0, state = { nodes: 0 }): unknown {
    if (state.nodes++ >= MAX_SCHEMA_NODES) return '[truncated]'
    if (value == null || typeof value === 'boolean' || typeof value === 'number') return value
    if (typeof value === 'string') return redactText(value)
    if (depth >= MAX_SCHEMA_DEPTH) return '[truncated]'
    if (Array.isArray(value)) return value.slice(0, 100).map((item) => boundedJson(item, depth + 1, state))
    if (typeof value !== 'object') return undefined
    const output: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).slice(0, 100)) {
        output[key.slice(0, 120)] = boundedJson(Reflect.get(value, key), depth + 1, state)
    }
    return output
}

function safeOptions(options: IXpertToolset['options']) {
    if (!options || typeof options !== 'object') return undefined
    const result: Record<string, unknown> = {}
    for (const key of [
        'capabilityBindingKey',
        'disableToolDefault',
        'trustToolAnnotations',
        'pluginManaged',
        'pluginName',
        'componentKey'
    ]) {
        const value = Reflect.get(options, key)
        if (typeof value === 'string' || typeof value === 'boolean') result[key] = value
    }
    return Object.keys(result).length ? result : undefined
}

function safeTag(tag: IXpertToolset['tags'] extends Array<infer T> ? T : never) {
    return {
        id: typeof tag.id === 'string' ? tag.id : '',
        name: typeof tag.name === 'string' ? tag.name.slice(0, 200) : ''
    }
}

@Injectable()
export class WorkspaceToolsetsManagementService {
    constructor(
        private readonly toolsets: XpertToolsetService,
        private readonly capabilities: McpConsumerCapabilitiesService,
        @Inject(forwardRef(() => XpertService)) private readonly assistants: XpertService,
        private readonly targetResolver: WorkspaceManagementTargetResolver
    ) {}

    async catalog(projectId: string | undefined, input: WorkspaceToolsetsCatalogInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const user = this.requireUser()
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_CATALOG_PAGE_SIZE)
        const search = input.search?.trim().toLocaleLowerCase()
        const skip = (page - 1) * pageSize
        const result = await this.toolsets.getAllByWorkspace(
            workspaceId,
            {
                skip: search ? 0 : skip,
                take: search ? 500 : pageSize,
                where: input.category ? { category: input.category } : {},
                relations: ['tools', 'tags'],
                order: { updatedAt: 'DESC' }
            } as PaginationParams<XpertToolset>,
            false,
            user
        )
        const items = (result.items ?? []) as XpertToolset[]
        await this.enrichToolsets(items)
        const mapped = items
            .map((item) => this.mapToolset(item, false))
            .filter((item) => {
                if (!search) return true
                return [item.name, item.description, item.type, item.category]
                    .filter(Boolean)
                    .some((value) => String(value).toLocaleLowerCase().includes(search))
            })
        const paged = search ? mapped.slice(skip, skip + pageSize) : mapped
        return {
            status: 'ok',
            summary: `Found ${mapped.length} workspace toolsets.`,
            page,
            pageSize,
            items: paged,
            total: search ? mapped.length : (result.total ?? paged.length)
        }
    }

    async inspect(projectId: string | undefined, input: WorkspaceToolsetInspectInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const resolved = await this.resolveToolset(workspaceId, input.toolsetRef)
        if (resolved.status !== 'ok' || !resolved.toolset) return resolved
        const toolset = resolved.toolset
        const revision = this.toolsetRevision(toolset)
        if (input.expectedRevision && input.expectedRevision !== revision)
            return this.revisionConflict(input.expectedRevision, revision)
        return {
            status: 'ok',
            summary: `Inspected workspace toolset ${toolset.id}.`,
            toolset: this.mapToolset(toolset, true),
            revision
        }
    }

    async mcpCapabilities(
        projectId: string | undefined,
        input: WorkspaceMcpCapabilitiesInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const resolved = await this.resolveToolset(workspaceId, input.toolsetRef)
        if (resolved.status !== 'ok' || !resolved.toolset) return resolved
        if (resolved.toolset.category !== ToolsetCategory.MCP)
            return {
                status: 'rejected',
                summary: 'MCP capabilities are available only for MCP toolsets.',
                code: 'not_mcp_toolset'
            }
        const revision = this.toolsetRevision(resolved.toolset)
        if (input.expectedRevision && input.expectedRevision !== revision)
            return this.revisionConflict(input.expectedRevision, revision)
        let discovered: IMcpConsumerServerCapabilities[]
        try {
            discovered = await this.capabilities.discover(workspaceId, resolved.toolset.id)
        } catch (error) {
            return this.unavailable('MCP capability discovery is unavailable.', 'mcp_capabilities_unavailable', error)
        }
        const projection = discovered.slice(0, 20).map((server) => this.safeCapabilities(server))
        return {
            status: 'ok',
            summary: `Discovered MCP capabilities for ${resolved.toolset.name}.`,
            toolsetId: resolved.toolset.id,
            servers: projection,
            revision,
            capabilityRevision: digest(projection)
        }
    }

    async bindingPreview(
        projectId: string | undefined,
        input: WorkspaceMcpBindingPreviewInput
    ): Promise<ManagementResult> {
        const workspaceTarget = await this.resolveTarget(projectId)
        if (workspaceTarget.status !== 'ok') return workspaceTarget
        const workspaceId = workspaceTarget.target.workspaceId
        const resolved = await this.resolveToolset(workspaceId, input.toolsetRef)
        if (resolved.status !== 'ok' || !resolved.toolset) return resolved
        if (resolved.toolset.category !== ToolsetCategory.MCP)
            return {
                status: 'rejected',
                summary: 'Only MCP toolsets can be bound through this preview.',
                code: 'not_mcp_toolset'
            }
        const revision = this.toolsetRevision(resolved.toolset)
        if (input.expectedRevision && input.expectedRevision !== revision)
            return this.revisionConflict(input.expectedRevision, revision)
        let targets: Awaited<ReturnType<XpertService['listMcpBindingTargets']>>
        try {
            targets = await this.assistants.listMcpBindingTargets(workspaceId, resolved.toolset.id)
        } catch (error) {
            return this.unavailable('Assistant binding targets are unavailable.', 'binding_targets_unavailable', error)
        }
        if (!input.assistantId) {
            if (input.enabled !== undefined)
                return {
                    status: 'rejected',
                    summary: 'assistantId is required when enabled tools are supplied.',
                    code: 'assistant_required'
                }
            return {
                status: 'ok',
                summary: 'Listed authorable assistants for MCP binding preview. No assistant draft was changed.',
                toolsetId: resolved.toolset.id,
                revision,
                targets: targets.map((item) => ({
                    id: item.id,
                    name: item.name,
                    title: item.title,
                    linked: item.linked,
                    ...(item.locked ? { locked: item.locked } : {}),
                    ...(item.enabled ? { enabled: item.enabled } : {})
                }))
            }
        }
        const target = targets.find((item) => item.id === input.assistantId)
        if (!target)
            return { status: 'not_found', summary: 'The requested assistant is not an authorable binding target.' }
        if (target.locked)
            return {
                status: 'rejected',
                summary: 'The requested assistant has a locked MCP binding.',
                code: 'binding_locked'
            }
        try {
            const preview = await this.assistants.bindMcpToolset(
                input.assistantId,
                workspaceId,
                resolved.toolset.id,
                input.enabled ?? null,
                true
            )
            return {
                status: 'ok',
                summary: 'MCP binding preview generated. No assistant draft was changed.',
                assistant: { id: target.id, name: target.name, title: target.title },
                toolsetId: resolved.toolset.id,
                revision,
                preview
            }
        } catch (error) {
            return this.unavailable('MCP binding preview is unavailable.', 'binding_preview_unavailable', error)
        }
    }

    /**
     * Applies one explicit MCP binding change to an Assistant draft. The
     * toolset revision fences the selection the user reviewed, while
     * XpertService performs its own draft snapshot check inside the write
     * transaction. OAuth setup and toolset installation remain separate flows.
     */
    async bindingApply(projectId: string | undefined, input: WorkspaceMcpBindingApplyInput): Promise<ManagementResult> {
        const workspaceTarget = await this.resolveTarget(projectId)
        if (workspaceTarget.status !== 'ok') return workspaceTarget
        this.requireWritePermission()
        const workspaceId = workspaceTarget.target.workspaceId
        const resolved = await this.resolveToolset(workspaceId, input.toolsetRef)
        if (resolved.status !== 'ok' || !resolved.toolset) return resolved
        if (resolved.toolset.category !== ToolsetCategory.MCP)
            return {
                status: 'rejected',
                summary: 'Only MCP toolsets can be bound through this action.',
                code: 'not_mcp_toolset'
            }
        const revision = this.toolsetRevision(resolved.toolset)
        if (input.expectedRevision !== revision) return this.revisionConflict(input.expectedRevision, revision)

        let targets: Awaited<ReturnType<XpertService['listMcpBindingTargets']>>
        try {
            targets = await this.assistants.listMcpBindingTargets(workspaceId, resolved.toolset.id)
        } catch (error) {
            return this.unavailable('Assistant binding targets are unavailable.', 'binding_targets_unavailable', error)
        }
        const target = targets.find((item) => item.id === input.assistantId)
        if (!target)
            return { status: 'not_found', summary: 'The requested assistant is not an authorable binding target.' }
        if (target.locked)
            return {
                status: 'rejected',
                summary: 'The requested assistant has a locked MCP binding.',
                code: 'binding_locked'
            }

        try {
            await this.assistants.bindMcpToolset(
                input.assistantId,
                workspaceId,
                resolved.toolset.id,
                input.enabled,
                false
            )
            return {
                status: 'ok',
                summary:
                    input.enabled === null
                        ? 'MCP toolset unbound from the Assistant draft.'
                        : 'MCP toolset bound to the Assistant draft.',
                assistant: { id: target.id, name: target.name, title: target.title },
                toolsetId: resolved.toolset.id,
                enabled: input.enabled,
                revision,
                outcome: 'applied'
            }
        } catch (error) {
            if (error instanceof ConflictException) {
                return {
                    status: 'conflict',
                    summary:
                        'The Assistant draft changed while the MCP binding was being applied. Refresh before continuing.',
                    code: 'assistant_draft_conflict',
                    expectedRevision: input.expectedRevision,
                    currentRevision: revision,
                    outcome: 'not_applied'
                }
            }
            return {
                ...this.unavailable(
                    'MCP binding outcome is unknown. Inspect the Assistant draft before retrying.',
                    'binding_apply_unknown',
                    error
                ),
                outcome: 'unknown'
            }
        }
    }

    private async resolveToolset(
        workspaceId: string,
        ref: WorkspaceToolsetRefInput
    ): Promise<ManagementResult & { toolset?: XpertToolset }> {
        const user = this.requireUser()
        const query = ref.id ? { id: ref.id } : ref.name ? { name: ref.name } : {}
        const result = await this.toolsets.getAllByWorkspace(
            workspaceId,
            { skip: 0, take: 100, where: query, relations: ['tools', 'tags'], order: { updatedAt: 'DESC' } },
            false,
            user
        )
        const candidates = ((result.items ?? []) as XpertToolset[]).filter(
            (item) => (!ref.id || item.id === ref.id) && (!ref.name || item.name === ref.name)
        )
        if (!candidates.length)
            return { status: 'not_found', summary: 'No workspace toolset matched the provided reference.' }
        if (candidates.length > 1)
            return {
                status: 'ambiguous',
                summary: `Found ${candidates.length} workspace toolsets matching the provided reference.`,
                candidates: candidates.map((item) => this.mapToolset(item, false))
            }
        const toolset = candidates[0]
        await this.enrichToolsets([toolset])
        return { status: 'ok', summary: 'Resolved one workspace toolset.', toolset }
    }

    /**
     * Tool schema hydration is an optional enrichment step. A workspace
     * catalog must remain readable when a legacy built-in provider is not
     * available in the current runtime image, so keep the persisted tool
     * metadata and let the caller inspect it without failing the whole query.
     */
    private async enrichToolsets(toolsets: XpertToolset[]) {
        try {
            await this.toolsets.afterLoad(toolsets)
        } catch {
            // Persisted descriptions and schemas are still safe to project.
        }
    }

    private mapToolset(toolset: XpertToolset, includeTools: boolean): SafeToolset {
        const tools = (toolset.tools ?? []).slice(0, MAX_TOOL_COUNT).map((tool) => this.mapTool(tool))
        const mapped: SafeToolset = {
            id: toolset.id,
            name: toolset.name,
            ...(toolset.type ? { type: toolset.type } : {}),
            ...(toolset.category ? { category: toolset.category } : {}),
            ...(toolset.description ? { description: toolset.description.slice(0, MAX_STRING_LENGTH) } : {}),
            ...(toolset.tags?.length ? { tags: toolset.tags.slice(0, 50).map(safeTag) } : {}),
            toolCount: toolset.tools?.length ?? 0,
            ...(includeTools ? { tools } : {}),
            revision: this.toolsetRevision(toolset)
        }
        return mapped
    }

    private mapTool(tool: IXpertTool): SafeTool {
        const schema = boundedJson(tool.schema ?? tool.parameters)
        return {
            ...(tool.id ? { id: tool.id } : {}),
            name: tool.name,
            ...(textValue(tool.label) ? { label: textValue(tool.label) } : {}),
            ...(tool.description ? { description: tool.description.slice(0, MAX_STRING_LENGTH) } : {}),
            ...(typeof tool.disabled === 'boolean' ? { disabled: tool.disabled } : {}),
            ...(schema !== undefined ? { schema } : {}),
            revision: digest({
                id: tool.id,
                name: tool.name,
                disabled: tool.disabled,
                schema: tool.schema ?? tool.parameters
            })
        }
    }

    private toolsetRevision(toolset: IXpertToolset): string {
        return digest({
            id: toolset.id,
            updatedAt: toolset.updatedAt,
            name: toolset.name,
            type: toolset.type,
            category: toolset.category,
            description: toolset.description,
            options: safeOptions(toolset.options),
            tools: (toolset.tools ?? []).map((tool) => ({
                id: tool.id,
                name: tool.name,
                label: tool.label,
                description: tool.description,
                disabled: tool.disabled,
                schema: tool.schema ?? tool.parameters
            }))
        })
    }

    private safeCapabilities(server: IMcpConsumerServerCapabilities) {
        const tools = (server.tools ?? []).slice(0, MAX_TOOL_COUNT).map((tool) => ({
            name: tool.name,
            ...(tool.title ? { title: tool.title.slice(0, MAX_STRING_LENGTH) } : {}),
            ...(tool.description ? { description: tool.description.slice(0, MAX_STRING_LENGTH) } : {}),
            inputSchema: boundedJson(tool.inputSchema),
            ...(tool.outputSchema ? { outputSchema: boundedJson(tool.outputSchema) } : {}),
            ...(tool.annotations ? { annotations: boundedJson(tool.annotations) } : {}),
            ...(tool.taskSupport ? { taskSupport: tool.taskSupport } : {}),
            ...(tool.visibility?.length ? { visibility: tool.visibility.slice(0, 10) } : {})
        }))
        return {
            serverName: server.serverName.slice(0, 300),
            ...(server.serverInfo
                ? {
                      serverInfo: {
                          name: server.serverInfo.name.slice(0, 300),
                          version: server.serverInfo.version.slice(0, 100)
                      }
                  }
                : {}),
            ...(server.instructions ? { instructions: server.instructions.slice(0, MAX_STRING_LENGTH) } : {}),
            tools,
            resources: (server.resources ?? []).slice(0, MAX_TOOL_COUNT).map((resource) => ({
                uri: safeUri(resource.uri),
                name: resource.name.slice(0, 300),
                ...(resource.title ? { title: resource.title.slice(0, MAX_STRING_LENGTH) } : {}),
                ...(resource.description ? { description: resource.description.slice(0, MAX_STRING_LENGTH) } : {}),
                ...(resource.mimeType ? { mimeType: resource.mimeType.slice(0, 200) } : {})
            })),
            resourceTemplates: (server.resourceTemplates ?? []).slice(0, MAX_TOOL_COUNT).map((template) => ({
                uriTemplate: safeUri(template.uriTemplate),
                name: template.name.slice(0, 300),
                ...(template.title ? { title: template.title.slice(0, MAX_STRING_LENGTH) } : {}),
                ...(template.description ? { description: template.description.slice(0, MAX_STRING_LENGTH) } : {}),
                ...(template.mimeType ? { mimeType: template.mimeType.slice(0, 200) } : {}),
                argumentSchema: boundedJson(template.argumentSchema)
            })),
            prompts: (server.prompts ?? []).slice(0, MAX_TOOL_COUNT).map((prompt) => ({
                name: prompt.name.slice(0, 300),
                ...(prompt.title ? { title: prompt.title.slice(0, MAX_STRING_LENGTH) } : {}),
                ...(prompt.description ? { description: prompt.description.slice(0, MAX_STRING_LENGTH) } : {}),
                argumentSchema: boundedJson(prompt.argumentSchema)
            })),
            apps: (server.apps ?? []).slice(0, MAX_TOOL_COUNT).map((app) => ({
                toolName: app.toolName.slice(0, 300),
                ...(app.title ? { title: app.title.slice(0, MAX_STRING_LENGTH) } : {}),
                resourceUri: safeUri(app.resourceUri)
            })),
            ...(server.supportsCompletion ? { supportsCompletion: true } : {}),
            ...(server.errors ? { errors: boundedJson(server.errors) } : {})
        }
    }

    private requireUser(): IUser {
        const user = RequestContext.currentUser()
        if (!user?.id)
            throw new BadRequestException('Authenticated request context is required for workspace toolset management.')
        return user
    }

    private requireWritePermission() {
        RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, true)
    }

    private async resolveTarget(projectId: string | undefined) {
        return this.targetResolver.resolve(projectId)
    }

    private revisionConflict(expectedRevision: string, currentRevision: string): ManagementResult {
        return {
            status: 'conflict',
            summary: 'The workspace toolset changed after it was inspected. Refresh before continuing.',
            code: 'revision_conflict',
            expectedRevision,
            currentRevision
        }
    }

    private unavailable(summary: string, code: string, error: unknown): ManagementResult {
        const message =
            error instanceof Error ? redactText(error.message).slice(0, 500) : 'The operation could not be completed.'
        return { status: 'unavailable', summary, code, error: message }
    }
}
