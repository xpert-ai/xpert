import { BadRequestException, Injectable } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AIPermissionsEnum, type IUser } from '@xpert-ai/contracts'
import type { PaginationParams } from '@xpert-ai/server-core'
import { createHash } from 'node:crypto'
import { KnowledgebaseService } from './management/knowledgebase.service'
import { Knowledgebase } from './persistence/knowledgebase.entity'
import { KnowledgeDocumentService } from '../knowledge-document/document.service'
import { KnowledgeDocument } from '../knowledge-document/document.entity'
import { WorkspaceManagementTargetResolver } from '../xpert-workspace/workspace-management-target-resolver.service'
import { In } from 'typeorm'
import type {
    WorkspaceKnowledgebaseDocumentsInput,
    WorkspaceKnowledgebaseIndexStatusInput,
    WorkspaceKnowledgebaseStartProcessingInput,
    WorkspaceKnowledgebaseRefInput,
    WorkspaceKnowledgebasesCatalogInput
} from './workspace-knowledgebases-management.schemas'

const MAX_PAGE_SIZE = 50
const MAX_RESOLUTION_ROWS = 500
const MAX_TEXT = 500

type ManagementStatus = 'ok' | 'not_found' | 'ambiguous' | 'rejected' | 'conflict' | 'unavailable'
type ManagementResult = { status: ManagementStatus; summary: string; [key: string]: unknown }

type KnowledgebaseResolution =
    | { status: 'ok'; knowledgebase: Knowledgebase }
    | ({ status: Exclude<ManagementStatus, 'ok'>; summary: string } & Record<string, unknown>)

function text(value: unknown, limit = MAX_TEXT): string | undefined {
    if (typeof value !== 'string' || !value.trim()) return undefined
    return value
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, limit)
}

function digest(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function safeNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
    return null
}

function safeEmbeddingStatus(
    knowledgebase: Knowledgebase
): 'ready' | 'rebuilding' | 'rebuild_required' | 'failed' | 'unknown' {
    if (knowledgebase.embeddingRebuildError) return 'failed'
    switch (knowledgebase.status) {
        case 'ready':
            return 'ready'
        case 'rebuilding':
            return 'rebuilding'
        case 'rebuild_required':
            return 'rebuild_required'
        case 'rebuild_failed':
            return 'failed'
        default:
            return 'unknown'
    }
}

function safeKnowledgebase(knowledgebase: Knowledgebase) {
    const embeddingStatus = safeEmbeddingStatus(knowledgebase)
    const graphStatus = text(knowledgebase.graphStatus, 64) ?? 'disabled'
    const summary = {
        id: knowledgebase.id,
        name: text(knowledgebase.name, 200),
        description: text(knowledgebase.description, 500),
        type: text(knowledgebase.type, 100),
        status: text(knowledgebase.status, 64),
        permission: text(knowledgebase.permission, 64),
        documentCount: knowledgebase.documentNum ?? 0,
        tokenCount: knowledgebase.tokenNum ?? 0,
        chunkCount: knowledgebase.chunkNum ?? 0,
        embedding: {
            status: embeddingStatus,
            revision: knowledgebase.embeddingRevision ?? null,
            hasError: Boolean(knowledgebase.embeddingRebuildError)
        },
        graph: {
            enabled: knowledgebase.graphRag?.enabled === true,
            status: graphStatus,
            revision: knowledgebase.graphRevision ?? null,
            hasError: Boolean(knowledgebase.graphIndexError)
        }
    }
    return { ...summary, revision: digest(summary) }
}

function safeDocument(document: KnowledgeDocument) {
    const summary = {
        id: document.id,
        knowledgebaseId: document.knowledgebaseId,
        name: text(document.name, 300),
        sourceType: text(document.sourceType, 100),
        type: text(document.type, 100),
        category: text(document.category, 100),
        folder: text(document.folder, 500),
        mimeType: text(document.mimeType, 200),
        size: safeNumber(document.size),
        status: text(document.status, 64),
        progress: typeof document.progress === 'number' ? document.progress : null,
        tokenCount: safeNumber(document.tokenNum) ?? 0,
        chunkCount: safeNumber(document.chunkNum) ?? 0,
        disabled: document.disabled === true,
        version: document.version ?? null,
        updatedAt: document.updatedAt instanceof Date ? document.updatedAt.toISOString() : (document.updatedAt ?? null),
        createdAt: document.createdAt instanceof Date ? document.createdAt.toISOString() : (document.createdAt ?? null)
    }
    return { ...summary, revision: digest(summary) }
}

@Injectable()
export class WorkspaceKnowledgebasesManagementService {
    constructor(
        private readonly knowledgebases: KnowledgebaseService,
        private readonly documentService: KnowledgeDocumentService,
        private readonly targetResolver: WorkspaceManagementTargetResolver
    ) {}

    async catalog(
        projectId: string | undefined,
        input: WorkspaceKnowledgebasesCatalogInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireKnowledgebaseView()
        const user = this.requireUser()
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_PAGE_SIZE)
        const search = input.search?.trim().toLocaleLowerCase()
        const result = await this.knowledgebases.getAllByWorkspace(
            target.target.workspaceId,
            {
                skip: 0,
                take: MAX_RESOLUTION_ROWS,
                where: {},
                withDeleted: false,
                order: { updatedAt: 'DESC' }
            } as PaginationParams<Knowledgebase>,
            false,
            user
        )
        const mapped = (result.items ?? [])
            .map((knowledgebase) => safeKnowledgebase(knowledgebase))
            .filter((item) => {
                if (!search) return true
                return [item.id, item.name, item.description, item.type, item.status]
                    .filter(Boolean)
                    .some((value) => String(value).toLocaleLowerCase().includes(search))
            })
        const skip = (page - 1) * pageSize
        const items = mapped.slice(skip, skip + pageSize)
        const revision = digest(mapped.map((item) => item.revision))
        return {
            status: 'ok',
            summary: `Found ${mapped.length} knowledgebases in the workspace.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            page,
            pageSize,
            total: search ? mapped.length : (result.total ?? mapped.length),
            items,
            revision,
            truncated: (result.total ?? mapped.length) > MAX_RESOLUTION_ROWS
        }
    }

    async documents(
        projectId: string | undefined,
        input: WorkspaceKnowledgebaseDocumentsInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireKnowledgebaseView()
        const user = this.requireUser()
        const knowledgebase = await this.resolveKnowledgebase(target.target.workspaceId, input.knowledgebaseRef, user)
        if (knowledgebase.status !== 'ok' || !knowledgebase.knowledgebase) return this.asManagementResult(knowledgebase)
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_PAGE_SIZE)
        const search = input.search?.trim().toLocaleLowerCase()
        const result = await this.documentService.findAll({
            where: {
                knowledgebaseId: knowledgebase.knowledgebase.id,
                ...(input.status ? { status: input.status as never } : {})
            },
            skip: 0,
            take: MAX_RESOLUTION_ROWS,
            order: { updatedAt: 'DESC' }
        })
        const mapped = (result.items ?? [])
            .map((document) => safeDocument(document))
            .filter((item) => {
                if (!search) return true
                return [item.id, item.name, item.folder, item.mimeType, item.status]
                    .filter(Boolean)
                    .some((value) => String(value).toLocaleLowerCase().includes(search))
            })
        const skip = (page - 1) * pageSize
        const items = mapped.slice(skip, skip + pageSize)
        const revision = digest(mapped.map((item) => item.revision))
        if (input.expectedRevision && input.expectedRevision !== revision)
            return this.revisionConflict(
                input.expectedRevision,
                revision,
                'Document status changed after it was inspected. Refresh before continuing.'
            )
        return {
            status: 'ok',
            summary: `Found ${mapped.length} documents in knowledgebase ${knowledgebase.knowledgebase.id}.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            knowledgebase: safeKnowledgebase(knowledgebase.knowledgebase),
            page,
            pageSize,
            total: search ? mapped.length : (result.total ?? mapped.length),
            items,
            revision,
            truncated: (result.total ?? mapped.length) > MAX_RESOLUTION_ROWS
        }
    }

    async documentsStatus(
        projectId: string | undefined,
        input: WorkspaceKnowledgebaseDocumentsInput
    ): Promise<ManagementResult> {
        return this.documents(projectId, input)
    }

    async indexStatus(
        projectId: string | undefined,
        input: WorkspaceKnowledgebaseIndexStatusInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireKnowledgebaseView()
        const knowledgebase = await this.resolveKnowledgebase(
            target.target.workspaceId,
            input.knowledgebaseRef,
            this.requireUser()
        )
        if (knowledgebase.status !== 'ok' || !knowledgebase.knowledgebase) return this.asManagementResult(knowledgebase)
        const entity = knowledgebase.knowledgebase
        const embeddingStatus = safeEmbeddingStatus(entity)
        const graphStatus = text(entity.graphStatus, 64) ?? 'disabled'
        const status = {
            knowledgebaseId: entity.id,
            knowledgebaseStatus: text(entity.status, 64),
            embedding: {
                status: embeddingStatus,
                revision: entity.embeddingRevision ?? null,
                hasError: Boolean(entity.embeddingRebuildError)
            },
            graph: {
                enabled: entity.graphRag?.enabled === true,
                status: graphStatus,
                revision: entity.graphRevision ?? null,
                hasError: Boolean(entity.graphIndexError)
            },
            documentCount: entity.documentNum ?? 0,
            tokenCount: entity.tokenNum ?? 0,
            chunkCount: entity.chunkNum ?? 0
        }
        // Catalog rows expose the bounded knowledgebase summary revision. Keep
        // the detail endpoint on that same revision contract so selecting a
        // catalog row does not immediately produce a false conflict. The
        // index-only digest is still returned for consumers that need to track
        // embedding/graph fields independently.
        const knowledgebaseSummary = safeKnowledgebase(entity)
        const revision = knowledgebaseSummary.revision
        const indexRevision = digest(status)
        if (input.expectedRevision && input.expectedRevision !== revision)
            return this.revisionConflict(
                input.expectedRevision,
                revision,
                'Knowledgebase index status changed after it was inspected. Refresh before continuing.'
            )
        return {
            status: 'ok',
            summary: `Inspected index status for knowledgebase ${entity.id}.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            knowledgebase: knowledgebaseSummary,
            index: status,
            revision,
            indexRevision
        }
    }

    async startProcessing(
        projectId: string | undefined,
        input: WorkspaceKnowledgebaseStartProcessingInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireKnowledgebaseView()
        const user = this.requireUser()
        const resolved = await this.resolveKnowledgebase(target.target.workspaceId, input.knowledgebaseRef, user)
        if (resolved.status !== 'ok' || !resolved.knowledgebase) return this.asManagementResult(resolved)

        const snapshot = await this.documents(projectId, {
            knowledgebaseRef: input.knowledgebaseRef,
            page: 1,
            pageSize: MAX_PAGE_SIZE
        })
        if (snapshot.status !== 'ok') return snapshot
        const currentRevision = String(snapshot.revision)
        if (input.expectedRevision !== currentRevision) {
            return this.revisionConflict(
                input.expectedRevision,
                currentRevision,
                'Document status changed after it was inspected. Refresh before starting processing.'
            )
        }
        if (input.confirmed !== true) {
            return {
                status: 'rejected',
                summary: 'Document processing requires explicit confirmation after reviewing the document status.',
                code: 'confirmation_required',
                knowledgebase: safeKnowledgebase(resolved.knowledgebase),
                revision: currentRevision
            }
        }

        const ids = [...new Set(input.documentIds)]
        const result = await this.documentService.findAll({
            where: { knowledgebaseId: resolved.knowledgebase.id, id: In(ids) }
        })
        const found = result.items ?? []
        const foundIds = new Set(found.map((document) => document.id))
        const missingDocumentIds = ids.filter((id) => !foundIds.has(id))
        if (missingDocumentIds.length) {
            return {
                status: 'not_found',
                summary: 'One or more documents were not found in the selected knowledgebase.',
                missingDocumentIds
            }
        }

        const pending = found.filter((document) => text(document.status, 64) !== 'running')
        if (!pending.length) {
            const items = found.map((document) => safeDocument(document))
            return {
                status: 'ok',
                summary: 'All selected knowledgebase documents are already processing.',
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                knowledgebase: safeKnowledgebase(resolved.knowledgebase),
                documents: items,
                applied: false,
                outcome: 'already_running',
                revision: digest(items.map((item) => item.revision))
            }
        }

        try {
            const processed = await this.documentService.startProcessing(
                pending.map((document) => document.id),
                resolved.knowledgebase.id
            )
            const items = processed.map((document) => safeDocument(document))
            return {
                status: 'ok',
                summary: `Started processing ${items.length} knowledgebase document(s).`,
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                knowledgebase: safeKnowledgebase(resolved.knowledgebase),
                documents: items,
                applied: true,
                outcome: 'applied',
                revision: digest(items.map((item) => item.revision))
            }
        } catch {
            return {
                status: 'unavailable',
                summary:
                    'Knowledgebase processing did not return a completion result. Inspect document status before retrying.',
                code: 'processing_unknown_outcome',
                outcome: 'unknown',
                verificationRequired: true,
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                knowledgebase: safeKnowledgebase(resolved.knowledgebase),
                revision: currentRevision
            }
        }
    }

    private async resolveKnowledgebase(
        workspaceId: string,
        ref: WorkspaceKnowledgebaseRefInput,
        user: IUser
    ): Promise<KnowledgebaseResolution> {
        const result = await this.knowledgebases.getAllByWorkspace(
            workspaceId,
            {
                skip: 0,
                take: MAX_RESOLUTION_ROWS,
                where: {},
                withDeleted: false,
                order: { updatedAt: 'DESC' }
            } as PaginationParams<Knowledgebase>,
            false,
            user
        )
        const matches = (result.items ?? []).filter((knowledgebase) =>
            ref.id ? knowledgebase.id === ref.id : knowledgebase.name === ref.name
        )
        if (!matches.length)
            return { status: 'not_found', summary: 'No workspace knowledgebase matched the provided reference.' }
        if (matches.length > 1)
            return {
                status: 'ambiguous',
                summary: 'Multiple workspace knowledgebases matched the provided name.',
                candidates: matches.slice(0, 20).map((knowledgebase) => safeKnowledgebase(knowledgebase))
            }
        return { status: 'ok', knowledgebase: matches[0] }
    }

    private requireKnowledgebaseView() {
        RequestContext.hasPermission(AIPermissionsEnum.KNOWLEDGEBASE_EDIT, true)
    }

    private requireUser(): IUser {
        const user = RequestContext.currentUser()
        if (!user?.id)
            throw new BadRequestException(
                'Authenticated request context is required for workspace knowledgebase management.'
            )
        return user
    }

    private async resolveTarget(projectId?: string) {
        return this.targetResolver.resolve(projectId)
    }

    private asManagementResult(result: KnowledgebaseResolution): ManagementResult {
        if (result.status === 'ok') throw new Error('Expected unsuccessful knowledgebase resolution.')
        return result
    }

    private revisionConflict(expectedRevision: string, currentRevision: string, summary: string): ManagementResult {
        return { status: 'conflict', summary, code: 'revision_conflict', expectedRevision, currentRevision }
    }
}
