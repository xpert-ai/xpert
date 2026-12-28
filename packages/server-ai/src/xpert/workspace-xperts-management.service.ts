import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { XpertTypeEnum } from '@xpert-ai/contracts'
import type { IUser, TXpertGraph, TXpertTeamDraft, TXpertTeamNode, TXpertTeamConnection } from '@xpert-ai/contracts'
import { createHash } from 'node:crypto'
import type { PaginationParams } from '@xpert-ai/server-core'
import { Xpert } from './xpert.entity'
import { XpertService } from './xpert.service'
import { draftRevision } from './shared/draft-revision'
import { updateAssistantPrompt } from '../xpert-template/capabilities/capability-state'
import { WorkspaceManagementTargetResolver } from '../xpert-workspace/workspace-management-target-resolver.service'
import type {
    WorkspaceXpertDiffInput,
    WorkspaceXpertInspectInput,
    WorkspaceXpertRefInput,
    WorkspaceXpertUpdatePromptInput,
    WorkspaceXpertsCatalogInput
} from './workspace-xperts-management.schemas'

const MAX_PAGE_SIZE = 50
const MAX_SEARCH_ROWS = 500
const MAX_CHANGES = 100
const MAX_TEXT = 500
const SUMMARY_SELECT = [
    'id',
    'name',
    'slug',
    'title',
    'description',
    'type',
    'version',
    'latest',
    'publishAt',
    'active',
    'updatedAt',
    'draft',
    'graph'
] as const

type ManagementStatus = 'ok' | 'not_found' | 'ambiguous' | 'conflict' | 'rejected' | 'unavailable'
type ManagementResult = { status: ManagementStatus; summary: string; [key: string]: unknown }

function text(value: unknown, limit = MAX_TEXT): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : undefined
}

function digest(value: unknown) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function graphOf(row: Xpert): TXpertGraph {
    return row.graph ?? { nodes: [], connections: [] }
}

function draftGraph(row: Xpert): TXpertGraph {
    if (row.draft?.nodes && row.draft.connections) return row.draft
    return graphOf(row)
}

function safeNode(node: TXpertTeamNode) {
    const entity = node.entity
    const output: Record<string, unknown> = {
        key: node.key,
        type: node.type,
        position: { x: node.position?.x ?? 0, y: node.position?.y ?? 0 }
    }
    for (const field of ['title', 'name', 'description', 'provider', 'required']) {
        const value = Reflect.get(entity, field)
        if (typeof value === 'string') output[field] = text(value)
        else if (typeof value === 'boolean') output[field] = value
    }
    const prompt = Reflect.get(entity, 'prompt')
    if (typeof prompt === 'string') {
        output.hasPrompt = prompt.trim().length > 0
        output.promptLength = prompt.length
    }
    return output
}

function nodeSignature(node: TXpertTeamNode) {
    const safe = safeNode(node)
    const prompt = Reflect.get(node.entity, 'prompt')
    return JSON.stringify({
        ...safe,
        // Keep prompt text out of the DTO while still detecting same-length edits.
        promptDigest: typeof prompt === 'string' ? digest(prompt) : undefined
    })
}

function nodeChangedFields(before: TXpertTeamNode, after: TXpertTeamNode): string[] {
    const left = safeNode(before)
    const right = safeNode(after)
    const fields = new Set([...Object.keys(left), ...Object.keys(right)])
    const changed = [...fields].filter((field) => JSON.stringify(left[field]) !== JSON.stringify(right[field]))
    const beforePrompt = Reflect.get(before.entity, 'prompt')
    const afterPrompt = Reflect.get(after.entity, 'prompt')
    if (
        typeof beforePrompt === 'string' &&
        typeof afterPrompt === 'string' &&
        beforePrompt !== afterPrompt &&
        !changed.includes('prompt')
    ) {
        changed.push('prompt')
    }
    return changed
}

function safeConnection(edge: TXpertTeamConnection) {
    return {
        key: edge.key,
        type: edge.type,
        from: edge.from,
        to: edge.to,
        ...(typeof edge.required === 'boolean' ? { required: edge.required } : {}),
        ...(typeof edge.readonly === 'boolean' ? { readonly: edge.readonly } : {})
    }
}

function connectionSignature(edge: TXpertTeamConnection) {
    return JSON.stringify(safeConnection(edge))
}

function graphSummary(graph: TXpertGraph) {
    const nodes = graph.nodes ?? []
    const connections = graph.connections ?? []
    const byType: Record<string, number> = {}
    for (const node of nodes) byType[node.type] = (byType[node.type] ?? 0) + 1
    return {
        nodeCount: nodes.length,
        connectionCount: connections.length,
        nodeTypes: byType,
        nodeKeys: nodes.slice(0, MAX_CHANGES).map((node) => node.key),
        truncated: nodes.length > MAX_CHANGES || connections.length > MAX_CHANGES
    }
}

function publishedRevision(row: Xpert) {
    return digest({
        id: row.id,
        version: row.version,
        publishAt: row.publishAt,
        graph: graphOf(row)
    })
}

@Injectable()
export class WorkspaceXpertsManagementService {
    constructor(
        private readonly assistants: XpertService,
        private readonly targetResolver: WorkspaceManagementTargetResolver
    ) {}

    async catalog(projectId: string | undefined, input: WorkspaceXpertsCatalogInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const user = this.requireUser()
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_PAGE_SIZE)
        const search = input.search?.trim().toLocaleLowerCase()
        const skip = (page - 1) * pageSize
        const result = await this.assistants.getAllByWorkspace(
            workspaceId,
            {
                skip: search ? 0 : skip,
                take: search ? MAX_SEARCH_ROWS : pageSize,
                where: { latest: true, type: XpertTypeEnum.Agent },
                select: [...SUMMARY_SELECT],
                withDeleted: false,
                order: { updatedAt: 'DESC' }
            } as PaginationParams<Xpert>,
            false,
            user
        )
        const mapped = (result.items ?? [])
            .map((row) => this.summary(row))
            .filter((item) => {
                if (!search) return true
                return [item.id, item.name, item.title, item.slug, item.description]
                    .filter(Boolean)
                    .some((value) => String(value).toLocaleLowerCase().includes(search))
            })
        const items = search ? mapped.slice(skip, skip + pageSize) : mapped
        return {
            status: 'ok',
            summary: `Found ${mapped.length} authorable assistants in the workspace.`,
            page,
            pageSize,
            items,
            total: search ? mapped.length : (result.total ?? items.length)
        }
    }

    async inspect(projectId: string | undefined, input: WorkspaceXpertInspectInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const resolved = await this.resolve(workspaceId, input.assistantId, input.assistantRef)
        if (resolved.status !== 'ok' || !resolved.assistant) return resolved
        const row = resolved.assistant
        const revision = draftRevision(row)
        if (input.expectedRevision && input.expectedRevision !== revision)
            return this.revisionConflict(input.expectedRevision, revision)
        return {
            status: 'ok',
            summary: `Inspected assistant ${row.id}.`,
            assistant: this.summary(row),
            draft: this.draftProjection(row),
            revision,
            publishedRevision: publishedRevision(row)
        }
    }

    async diff(projectId: string | undefined, input: WorkspaceXpertDiffInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const resolved = await this.resolve(workspaceId, input.assistantId, input.assistantRef)
        if (resolved.status !== 'ok' || !resolved.assistant) return resolved
        const row = resolved.assistant
        const revision = draftRevision(row)
        if (input.expectedRevision && input.expectedRevision !== revision)
            return this.revisionConflict(input.expectedRevision, revision)
        const maxChanges = Math.min(input.maxChanges ?? MAX_CHANGES, MAX_CHANGES)
        const draft = draftGraph(row)
        const published = graphOf(row)
        const nodeChanges = this.diffNodes(published.nodes ?? [], draft.nodes ?? [], maxChanges)
        const connectionChanges = this.diffConnections(published.connections ?? [], draft.connections ?? [], maxChanges)
        return {
            status: 'ok',
            summary:
                nodeChanges.changed.length ||
                nodeChanges.added.length ||
                nodeChanges.removed.length ||
                connectionChanges.changed.length ||
                connectionChanges.added.length ||
                connectionChanges.removed.length
                    ? 'The assistant draft differs from its published graph.'
                    : 'The assistant draft matches its published graph.',
            assistantId: row.id,
            draftRevision: revision,
            publishedRevision: publishedRevision(row),
            hasDraft: !!row.draft,
            nodes: nodeChanges,
            connections: connectionChanges
        }
    }

    async updatePrompt(
        projectId: string | undefined,
        input: WorkspaceXpertUpdatePromptInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireUser()
        const resolved = await this.resolve(target.target.workspaceId, input.assistantId, input.assistantRef)
        if (resolved.status !== 'ok' || !resolved.assistant) return resolved
        // Reload the full tenant-scoped entity before writing. The reference resolver uses a redacted select for reads.
        const row = await this.assistants.findOneByIdWithinTenant(resolved.assistant.id, { relations: ['agent'] })
        if (row.workspaceId !== target.target.workspaceId)
            return { status: 'not_found', summary: 'The assistant is outside the current workspace.' }
        const currentRevision = draftRevision(row)
        if (input.expectedRevision !== currentRevision)
            return this.revisionConflict(input.expectedRevision, currentRevision)
        if (input.confirmed !== true)
            return {
                status: 'rejected',
                summary: 'Updating the primary assistant prompt requires explicit confirmation.',
                code: 'confirmation_required',
                assistantId: row.id,
                revision: currentRevision
            }

        const draft = this.editableDraft(row)
        const primaryKey = draft.team?.agent?.key
        const primary = draft.nodes?.find((node) => node.type === 'agent' && (!primaryKey || node.key === primaryKey))
        if (!primary || primary.type !== 'agent')
            return {
                status: 'rejected',
                summary: 'The assistant draft has no primary agent node that can be updated.',
                code: 'primary_agent_missing',
                assistantId: row.id,
                revision: currentRevision
            }
        const previousPrompt =
            typeof Reflect.get(primary.entity, 'prompt') === 'string' ? Reflect.get(primary.entity, 'prompt') : ''
        const instructions = draft.team.options?.assistantCapabilities?.instructions?.replace(/^\n+/, '') ?? ''
        const basePrompt =
            instructions && previousPrompt.endsWith(instructions)
                ? previousPrompt.slice(0, -instructions.length).replace(/\n+$/, '')
                : previousPrompt
        if (basePrompt === input.prompt)
            return {
                status: 'ok',
                summary: 'The primary assistant prompt is already up to date.',
                assistantId: row.id,
                applied: false,
                outcome: 'noop',
                changedFields: [],
                revision: currentRevision
            }
        try {
            updateAssistantPrompt(draft, input.prompt)
            const revision = await this.assistants.saveSettingsDraft(row, draft, currentRevision)
            return {
                status: 'ok',
                summary: 'Updated the primary assistant prompt in the editable draft. The Assistant was not published.',
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                assistantId: row.id,
                applied: true,
                outcome: 'applied',
                changedFields: ['prompt'],
                revision
            }
        } catch (error) {
            if (error instanceof ConflictException)
                return {
                    status: 'conflict',
                    summary:
                        'The Assistant draft changed while the prompt was being updated. Refresh before continuing.',
                    code: 'assistant_draft_conflict',
                    assistantId: row.id,
                    expectedRevision: currentRevision,
                    outcome: 'not_applied'
                }
            return {
                status: 'unavailable',
                summary: 'The prompt update outcome is unknown. Inspect the Assistant draft before retrying.',
                code: 'prompt_update_unknown',
                assistantId: row.id,
                outcome: 'unknown',
                verificationRequired: true
            }
        }
    }

    private summary(row: Xpert) {
        const draft = draftGraph(row)
        return {
            id: row.id,
            name: text(row.name, 200),
            slug: text(row.slug, 200),
            title: text(row.title, 300),
            description: text(row.description),
            type: row.type,
            version: text(row.version, 100),
            latest: row.latest !== false,
            active: row.active !== false,
            published: !!row.publishAt,
            publishAt: row.publishAt instanceof Date ? row.publishAt.toISOString() : row.publishAt,
            hasDraft: !!row.draft,
            revision: draftRevision(row),
            graph: graphSummary(draft)
        }
    }

    private editableDraft(row: Xpert): TXpertTeamDraft {
        const saved = row.draft
        const graph = row.graph
        const { draft: _draft, graph: _graph, agents: _agents, ...team } = row
        const nodes = saved?.nodes ?? graph?.nodes
        const connections = saved?.connections ?? graph?.connections
        if (!nodes || !connections) throw new BadRequestException('The assistant draft graph is unavailable.')
        return structuredClone({
            team: { ...team, ...saved?.team, agent: saved?.team?.agent ?? row.agent },
            nodes,
            connections
        }) as TXpertTeamDraft
    }

    private draftProjection(row: Xpert) {
        const draft =
            row.draft ??
            ({ team: row, nodes: draftGraph(row).nodes, connections: draftGraph(row).connections } as TXpertTeamDraft)
        const primaryKey = draft.team?.agent?.key
        const primary = draft.nodes?.find((node) => node.type === 'agent' && (!primaryKey || node.key === primaryKey))
        return {
            graph: graphSummary(draft),
            primaryAgent: primary ? safeNode(primary) : undefined,
            assistantCapabilities: draft.team?.options?.assistantCapabilities
                ? { selected: draft.team.options.assistantCapabilities.selected }
                : undefined
        }
    }

    private diffNodes(before: TXpertTeamNode[], after: TXpertTeamNode[], max: number) {
        const left = new Map(before.map((node) => [node.key, node]))
        const right = new Map(after.map((node) => [node.key, node]))
        const added = after
            .filter((node) => !left.has(node.key))
            .slice(0, max)
            .map(safeNode)
        const removed = before
            .filter((node) => !right.has(node.key))
            .slice(0, max)
            .map(safeNode)
        const changed = after
            .flatMap((node) => {
                const previous = left.get(node.key)
                return previous && nodeSignature(node) !== nodeSignature(previous)
                    ? [
                          {
                              before: safeNode(previous),
                              after: safeNode(node),
                              changedFields: nodeChangedFields(previous, node)
                          }
                      ]
                    : []
            })
            .slice(0, max)
        return {
            added,
            removed,
            changed,
            truncated: added.length === max || removed.length === max || changed.length === max
        }
    }

    private diffConnections(before: TXpertTeamConnection[], after: TXpertTeamConnection[], max: number) {
        const left = new Map(before.map((edge) => [edge.key, edge]))
        const right = new Map(after.map((edge) => [edge.key, edge]))
        const added = after
            .filter((edge) => !left.has(edge.key))
            .slice(0, max)
            .map(safeConnection)
        const removed = before
            .filter((edge) => !right.has(edge.key))
            .slice(0, max)
            .map(safeConnection)
        const changed = after
            .flatMap((edge) => {
                const previous = left.get(edge.key)
                return previous && connectionSignature(edge) !== connectionSignature(previous)
                    ? [{ before: safeConnection(previous), after: safeConnection(edge) }]
                    : []
            })
            .slice(0, max)
        return {
            added,
            removed,
            changed,
            truncated: added.length === max || removed.length === max || changed.length === max
        }
    }

    private async resolve(workspaceId: string, assistantId?: string, ref?: WorkspaceXpertRefInput) {
        if (assistantId) {
            try {
                await this.assistants.assertCanAuthorById(assistantId, workspaceId)
                const assistant = await this.assistants.findOneByIdWithinTenant(assistantId, {
                    relations: ['agent']
                })
                if (assistant.workspaceId !== workspaceId)
                    return { status: 'not_found' as const, summary: 'The assistant is outside the current workspace.' }
                return { status: 'ok' as const, summary: 'Resolved one assistant.', assistant }
            } catch (error) {
                if (error instanceof NotFoundException)
                    return { status: 'not_found' as const, summary: 'No authorable assistant matched the provided id.' }
                throw error
            }
        }
        const user = this.requireUser()
        const result = await this.assistants.getAllByWorkspace(
            workspaceId,
            {
                skip: 0,
                take: 100,
                where: { latest: true, type: XpertTypeEnum.Agent },
                select: [...SUMMARY_SELECT],
                withDeleted: false,
                order: { updatedAt: 'DESC' }
            } as PaginationParams<Xpert>,
            false,
            user
        )
        const candidates = (result.items ?? []).filter((item) =>
            Object.entries(ref ?? {}).every(([key, value]) => !value || item[key as keyof Xpert] === value)
        )
        if (!candidates.length)
            return { status: 'not_found' as const, summary: 'No authorable assistant matched the provided reference.' }
        if (candidates.length > 1)
            return {
                status: 'ambiguous' as const,
                summary: 'Multiple authorable assistants matched the provided reference.',
                candidates: candidates.slice(0, 20).map((item) => this.summary(item))
            }
        return { status: 'ok' as const, summary: 'Resolved one assistant.', assistant: candidates[0] }
    }

    private requireUser(): IUser {
        const user = RequestContext.currentUser()
        if (!user?.id)
            throw new BadRequestException(
                'Authenticated request context is required for workspace assistant management.'
            )
        return user
    }

    private async resolveTarget(projectId: string | undefined) {
        return this.targetResolver.resolve(projectId)
    }

    private revisionConflict(expectedRevision: string, currentRevision: string): ManagementResult {
        return {
            status: 'conflict',
            summary: 'The assistant draft changed after it was inspected. Refresh before continuing.',
            code: 'revision_conflict',
            expectedRevision,
            currentRevision
        }
    }
}
