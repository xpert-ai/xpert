import { capabilityMethodFor } from './capability-method'
import { WorkspaceRuntimeAccessService } from '../../xpert-workspace/runtime/workspace-runtime-access.service'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { checkedWorkspacePath, readWorkspaceFile } from '../volume/workspace-file-io'
import { ContentFileOwnershipService } from '../volume/content-file-ownership.service'
import {
    normalizeOptionalString,
    toWorkspaceRuntimeDescriptor,
    readRuntimeFilePath,
    readRuntimeScope,
    normalizeVolumeRelativeFilePath,
    normalizeRuntimeWorkspaceFilePath,
    toRuntimeWorkspacePath,
    normalizeUploadFolder,
    resolveWorkspaceVolumeScopeError
} from './workspace-files-runtime-paths'
import { applyRuntimeScopeDefaults, normalizeRequiredWorkspaceFilePath } from './workspace-files-runtime-scope'
import {
    BadRequestException,
    ForbiddenException,
    Inject,
    Injectable,
    InternalServerErrorException,
    Optional
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import {
    RequestContext,
    WorkspaceAppDataOptions,
    WorkspaceStorage,
    WorkspaceFile,
    WorkspaceFileBuffer,
    WorkspaceFileLocator,
    WorkspaceFileScope,
    WorkspacePortableFileReference,
    WorkspaceRuntimeFileBuffer,
    WorkspaceRuntimeWriteInput,
    WorkspaceFileReference,
    WorkspaceFilesApi,
    ArtifactContentRuntimeCapability,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    type RuntimeCapabilityRegistry,
    WorkspaceFilesRuntimeCapability,
    WorkspaceUnderstandFileInput,
    WorkspaceUnderstoodFile,
    WorkspaceUploadBufferInput,
    WorkspaceUnderstandingStatus,
    WorkspaceUnderstandingStatusInput,
    WorkspaceRetryUnderstandingInput,
    WorkspaceListUnderstandingChunksInput,
    WorkspaceSearchUnderstandingChunksInput,
    WorkspaceUnderstandingChunk,
    WorkspaceUnderstandingChunkPage,
    WorkspaceValidateUnderstandingReferencesInput,
    WorkspaceValidatedUnderstandingReference
} from '@xpert-ai/plugin-sdk'
import { requireFileAssetDestination, UploadFileCommand } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { CreateWorkspaceFileAssetCommand } from '../../file-understanding/commands/create-workspace-file-asset.command'
import { EnqueueFileParseCommand } from '../../file-understanding/commands/enqueue-file-parse.command'
import {
    isWorkspaceFileCatalog,
    resolveFileAssetWorkspaceRelativePath,
    resolveFileAssetWorkspaceVolumeScope,
    resolveWorkspaceVolumeScope,
    type WorkspaceVolumeScopeResolution
} from '../../file-understanding/domain/workspace-file'
import type { FileAsset } from '../../file-understanding/entities/file-asset.entity'
import type { FileChunk } from '../../file-understanding/entities/file-chunk.entity'
import type {
    FileAssetAuthority,
    FileAssetLocator,
    FileAssetOperation
} from '../../file-understanding/file-asset-access.service'
import { GetFileUnderstandingStatusQuery } from '../../file-understanding/queries/get-file-understanding-status.query'
import { ResolveAuthorizedFileAssetQuery } from '../../file-understanding/queries/resolve-authorized-file-asset.query'
import { SearchFileChunksQuery } from '../../file-understanding/queries/search-file-chunks.query'
import { ValidateFileUnderstandingReferencesQuery } from '../../file-understanding/queries/validate-file-understanding-references.query'
import {
    assertWorkspaceSkillsProtected,
    isProjectGovernedContentPath,
    VOLUME_CLIENT,
    VolumeClient,
    VolumeSubtreeClient
} from '../volume'

import { createWorkspaceAppData, authorizeAssistantWorkspace } from './workspace-files-app-data'
import { assertPublicWorkspacePath } from '../volume/workspace-managed-path'
import { RuntimeCapabilityProvider } from './runtime-capability-provider.decorator'

const CapabilityMethod = capabilityMethodFor(WorkspaceFilesRuntimeCapability)

const WORKSPACE_FILES_SOURCE = 'platform.workspace.files'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Runtime workspace defaults captured from the current Agent execution.
 *
 * These values let plugin code pass simple paths while the platform supplies
 * tenant, user, project/Xpert scope, and sandbox workspace root information.
 */
export type WorkspaceFilesRuntimeDefaults = WorkspaceFileScope & {
    conversationId?: string | null
    workspaceRoot?: string | null
    workspacePath?: string | null
}

/**
 * Internal, server-only source evidence used by Sandbox Jobs when a system
 * Runtime Provider supports read-only seekable inputs.
 */
export type WorkspaceReadOnlyFileSource = {
    serverPath: string
    hostPath: string
    size: number
    mtimeMs: number
    device: number
    inode: number
}

@Injectable()
@RuntimeCapabilityProvider(WorkspaceFilesRuntimeCapability)
export class WorkspaceFilesRuntimeCapabilityService implements WorkspaceFilesApi {
    readonly api: WorkspaceFilesApi = this

    @Inject(WorkspaceRuntimeAccessService)
    private readonly workspaceAccess: WorkspaceRuntimeAccessService
    constructor(
        @Inject(CommandBus)
        private readonly commandBus: Pick<CommandBus, 'execute'>,
        @Inject(VOLUME_CLIENT)
        private readonly volumeClient: Pick<VolumeClient, 'resolve'>,
        @Inject(ProjectAccessRuntimeService)
        private readonly projectAccess: Pick<
            ProjectAccessRuntimeService,
            'listReadable' | 'assertEdit' | 'assertAssistant'
        >,
        @Optional()
        @Inject(QueryBus)
        private readonly queryBus?: Pick<QueryBus, 'execute'>
    ) {}

    /**
     * Create a workspace-files facade bound to one Agent runtime scope.
     *
     * Middleware tools receive this scoped API so `/workspace/foo` can be read
     * without exposing catalog, scopeId, tenantId, or projectId to the Agent.
     */
    @Optional()
    @Inject(ContentFileOwnershipService)
    private readonly contentOwnership?: ContentFileOwnershipService

    @Optional()
    @Inject(XPERT_RUNTIME_CAPABILITIES_TOKEN)
    private readonly runtime?: RuntimeCapabilityRegistry

    createScopedApi(defaults: WorkspaceFilesRuntimeDefaults): WorkspaceFilesApi {
        defaults = Object.freeze({ ...defaults })
        const binding = applyRuntimeScopeDefaults<WorkspaceFileScope>({}, defaults)
        const defaultWorkspaceId = normalizeOptionalString(defaults.workspaceId)
        return {
            appData: (options) =>
                createWorkspaceAppData(
                    defaults,
                    options,
                    this.commandBus,
                    this.volumeClient,
                    this.requireQueryBus(),
                    this.projectAccess
                ),
            scope: Object.freeze({
                tenantId: binding.tenantId,
                organizationId: binding.organizationId,
                userId: binding.userId,
                catalog: binding.catalog,
                ...(binding.catalog === 'workspaces'
                    ? { workspaceId: binding.workspaceId }
                    : !binding.projectId && defaultWorkspaceId
                      ? { workspaceId: defaultWorkspaceId }
                      : {}),
                scopeId: binding.scopeId,
                projectId: binding.projectId,
                xpertId: binding.xpertId,
                isolateByUser: binding.isolateByUser
            }),
            uploadBuffer: async (input) => this.uploadBuffer(applyRuntimeScopeDefaults(input, defaults)),
            understandFile: async (input) => this.understandFile(applyRuntimeScopeDefaults(input, defaults)),
            getUnderstandingStatus: async (input) =>
                this.getUnderstandingStatus(applyRuntimeScopeDefaults(input, defaults)),
            retryUnderstanding: async (input) => this.retryUnderstanding(applyRuntimeScopeDefaults(input, defaults)),
            validateUnderstandingReferences: async (input) =>
                this.validateUnderstandingReferences(applyRuntimeScopeDefaults(input, defaults)),
            listUnderstandingChunks: async (input) =>
                this.listUnderstandingChunks(applyRuntimeScopeDefaults(input, defaults)),
            searchUnderstandingChunks: async (input) =>
                this.searchUnderstandingChunks(applyRuntimeScopeDefaults(input, defaults)),
            resolveFile: async (input) => this.resolveFile(applyRuntimeScopeDefaults(input, defaults)),
            readBuffer: async (input) => this.readBuffer(applyRuntimeScopeDefaults(input, defaults)),
            deleteFile: async (input) => this.deleteFile(applyRuntimeScopeDefaults(input, defaults)),
            resolveRuntimeReference: async (input) => this.resolveRuntimeReferenceWithDefaults(input, defaults),
            readRuntimeBuffer: async (input) => this.readRuntimeBufferWithDefaults(input, defaults),
            writeRuntimeBuffer: async (input) => this.writeRuntimeBufferWithDefaults(input, defaults)
        }
    }

    appData(options: WorkspaceAppDataOptions): WorkspaceStorage {
        return createWorkspaceAppData(
            {},
            options,
            this.commandBus,
            this.volumeClient,
            this.requireQueryBus(),
            this.projectAccess
        )
    }

    @CapabilityMethod({ access: 'write', resource: ['write'] })
    async uploadBuffer(input: WorkspaceUploadBufferInput): Promise<WorkspaceFile> {
        return this.withWorkspaceScope(input, 'write', (scope) => this.upload(input, scope))
    }

    // Keep the restored identity active through quota checks, asset registration, and upload dispatch.
    private async withWorkspaceScope<T>(
        input: WorkspaceFileScope,
        operation: 'read' | 'write' | 'delete',
        work: (scope: WorkspaceVolumeScopeResolution) => Promise<T>
    ): Promise<T> {
        return normalizeOptionalString(input.catalog) === 'workspaces'
            ? this.runAuthorizedWorkspace(input, operation, work)
            : work(await this.resolveVolumeScope(input, operation))
    }

    private async runAuthorizedWorkspace<T>(
        input: WorkspaceFileScope,
        operation: 'read' | 'write' | 'delete',
        work: (scope: WorkspaceVolumeScopeResolution) => Promise<T>
    ): Promise<T> {
        const actorTenantId = RequestContext.currentTenantId(),
            requestedTenantId = normalizeOptionalString(input.tenantId)
        if (requestedTenantId && actorTenantId && requestedTenantId !== actorTenantId)
            throw new ForbiddenException('Workspace file tenant is outside the current actor scope')
        const actorOrgId = RequestContext.getOrganizationId(),
            requestedOrgId = normalizeOptionalString(input.organizationId)
        if (requestedOrgId && actorOrgId && requestedOrgId !== actorOrgId)
            throw new ForbiddenException(t('server-ai:Error.WorkspaceFileAccessDenied'))
        const actorUserId = RequestContext.currentUserId(),
            requestedUserId = normalizeOptionalString(input.userId)
        if (requestedUserId && actorUserId && requestedUserId !== actorUserId)
            throw new ForbiddenException('Workspace user scope is outside the current actor scope')
        const tenantId = actorTenantId ?? requestedTenantId,
            organizationId = actorOrgId ?? requestedOrgId,
            userId = actorUserId ?? requestedUserId,
            workspaceId = normalizeOptionalString(input.workspaceId)
        const scope = tenantId
            ? resolveWorkspaceVolumeScope({ ...input, organizationId, workspaceId }, { tenantId, userId })
            : null
        if (!this.workspaceAccess || !tenantId || !userId || !organizationId || !workspaceId || !scope)
            throw new ForbiddenException(t('server-ai:Error.WorkspaceFileAccessDenied'))
        return this.workspaceAccess.run(
            { actor: { tenantId, organizationId, userId }, workspaceId },
            operation === 'read' ? 'read' : 'write',
            () => work(scope)
        )
    }

    private async upload(
        input: WorkspaceUploadBufferInput,
        { volumeScope, catalog, scopeId }: WorkspaceVolumeScopeResolution
    ): Promise<WorkspaceFile> {
        if (!Buffer.isBuffer(input.buffer) || !input.buffer.length) {
            throw new BadRequestException('workspace file buffer is required')
        }
        const originalName =
            normalizeOptionalString(input.originalName) ?? normalizeOptionalString(input.fileName) ?? 'workspace-file'
        await this.assertCanMutateVolume(volumeScope)
        if (catalog === 'workspaces')
            checkedWorkspacePath([input.folder, input.fileName || originalName].filter(Boolean).join('/'))
        const targetPath = path.posix.join(
            normalizeOptionalString(input.folder) ?? '',
            normalizeOptionalString(input.fileName) ?? originalName
        )
        await this.contentOwnership?.assertUnmanaged(volumeScope.tenantId, volumeScope.projectId, targetPath)
        assertPublicWorkspacePath(targetPath)
        assertWorkspaceSkillsProtected(catalog, targetPath)
        if (catalog === 'projects' && isProjectGovernedContentPath(targetPath)) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectGovernedContentRuntimeReadOnly', {
                    defaultValue: 'Project instructions and skills are read-only during Agent runtime'
                })
            )
        }
        const asset = await this.commandBus.execute(
            new UploadFileCommand({
                source: {
                    kind: 'buffer',
                    buffer: input.buffer,
                    originalName,
                    mimeType: normalizeOptionalString(input.mimeType),
                    size: typeof input.size === 'number' ? input.size : input.buffer.length
                },
                targets: [
                    {
                        kind: 'volume',
                        ...volumeScope,
                        folder: normalizeOptionalString(input.folder),
                        fileName: normalizeOptionalString(input.fileName),
                        metadata: input.metadata
                    }
                ]
            })
        )
        const destination = requireFileAssetDestination(asset, 'volume')
        if (!destination.path) {
            throw new InternalServerErrorException('Failed to upload workspace file')
        }

        const volume = this.volumeClient.resolve(volumeScope)
        const fileUrl = volume.exposesDirectFileUrls()
            ? (normalizeOptionalString(destination.url) ?? normalizeOptionalString(destination.metadata?.fileUrl))
            : undefined
        return {
            name: normalizeOptionalString(input.fileName) ?? originalName,
            filePath: destination.path,
            workspacePath: destination.path,
            ...(fileUrl ? { fileUrl, url: fileUrl } : {}),
            ...(normalizeOptionalString(input.mimeType) ? { mimeType: normalizeOptionalString(input.mimeType) } : {}),
            size: typeof input.size === 'number' ? input.size : input.buffer.length,
            catalog,
            scopeId,
            metadata: destination.metadata
        }
    }

    async understandFile(input: WorkspaceUnderstandFileInput): Promise<WorkspaceUnderstoodFile> {
        const filePath = normalizeRequiredWorkspaceFilePath(input.filePath)
        assertPublicWorkspacePath(filePath)
        return this.withWorkspaceScope(input, 'read', async ({ volumeScope, catalog, scopeId }) => {
            const fileAsset = await this.commandBus.execute<CreateWorkspaceFileAssetCommand, FileAsset>(
                new CreateWorkspaceFileAssetCommand({
                    ...input,
                    ...volumeScope,
                    scopeId,
                    filePath
                })
            )
            const metadata = readWorkspaceMetadata(fileAsset.metadata)
            const fileUrl = this.volumeClient.resolve(volumeScope).exposesDirectFileUrls()
                ? (normalizeOptionalString(input.fileUrl) ?? normalizeOptionalString(input.url) ?? metadata.fileUrl)
                : undefined
            const originalName =
                normalizeOptionalString(input.originalName) ??
                normalizeOptionalString(fileAsset.originalName) ??
                filePath.split('/').filter(Boolean).pop() ??
                filePath
            const mimeType = normalizeOptionalString(fileAsset.mimeType) ?? metadata.mimeType
            const size =
                typeof input.size === 'number' && Number.isFinite(input.size)
                    ? input.size
                    : typeof fileAsset.size === 'number'
                      ? fileAsset.size
                      : metadata.size

            return {
                id: fileAsset.id,
                fileId: fileAsset.id,
                fileAssetId: fileAsset.id,
                ...(fileAsset.storageFileId ? { storageFileId: fileAsset.storageFileId } : {}),
                name: originalName,
                originalName,
                filePath,
                workspacePath: fileAsset.workspacePath ?? filePath,
                ...(fileUrl ? { fileUrl, url: fileUrl } : {}),
                ...(mimeType ? { mimeType } : {}),
                ...(typeof size === 'number' ? { size } : {}),
                catalog,
                scopeId,
                status: fileAsset.status,
                parseStatus: fileAsset.status,
                purpose: fileAsset.purpose,
                parseMode: fileAsset.parseMode,
                capabilities: fileAsset.capabilities ?? [],
                summary: fileAsset.summary,
                metadata: fileAsset.metadata
            }
        })
    }

    // Restore the job actor for the full query or retry, including FileAsset authorization.
    private withUnderstandingActor<T>(input: WorkspaceFileScope, work: () => Promise<T>) {
        return normalizeOptionalString(input.catalog) === 'workspaces'
            ? this.runAuthorizedWorkspace(input, 'read', work)
            : work()
    }

    async getUnderstandingStatus(input: WorkspaceUnderstandingStatusInput): Promise<WorkspaceUnderstandingStatus> {
        return this.withUnderstandingActor(input, () => this.understandingStatus(input))
    }

    private async understandingStatus(input: WorkspaceUnderstandingStatusInput) {
        const queryBus = this.requireQueryBus()
        await this.assertUnderstandingAssetVisible(input, 'read')
        const status = await queryBus.execute(
            new GetFileUnderstandingStatusQuery(input.fileAssetId, this.resolveUnderstandingScope(input))
        )
        const { parsedAt, ...rest } = status
        return {
            ...rest,
            ...(parsedAt ? { parsedAt: parsedAt instanceof Date ? parsedAt.toISOString() : parsedAt } : {})
        }
    }

    async retryUnderstanding(input: WorkspaceRetryUnderstandingInput): Promise<WorkspaceUnderstandingStatus> {
        return this.withUnderstandingActor(input, async () => {
            const current = await this.understandingStatus(input)
            if (
                current.status !== 'failed' &&
                current.vectorIndexStatus !== 'failed' &&
                current.vectorIndexStatus !== 'unavailable'
            ) {
                throw new BadRequestException('Only failed or unavailable file understanding can be retried')
            }
            await this.assertUnderstandingAssetVisible(input, 'parse')
            await this.commandBus.execute(new EnqueueFileParseCommand(input.fileAssetId))
            return this.understandingStatus(input)
        })
    }

    async validateUnderstandingReferences(
        input: WorkspaceValidateUnderstandingReferencesInput
    ): Promise<WorkspaceValidatedUnderstandingReference[]> {
        return this.withUnderstandingActor(input, async () => {
            if (!Array.isArray(input.references) || !input.references.length || input.references.length > 120) {
                throw new BadRequestException('references must contain between 1 and 120 items')
            }
            const excerptLength = Math.min(Math.max(input.excerptLength ?? 320, 80), 800)
            await Promise.all(
                [...new Set(input.references.map((reference) => reference.fileAssetId))].map((fileAssetId) =>
                    this.assertUnderstandingAssetVisible({ ...input, fileAssetId }, 'read')
                )
            )
            return this.requireQueryBus().execute(
                new ValidateFileUnderstandingReferencesQuery(
                    input.references,
                    excerptLength,
                    this.resolveUnderstandingScope(input)
                )
            )
        })
    }

    /** Page the existing parsed chunks after verifying FileAsset workspace visibility. */
    async listUnderstandingChunks(
        input: WorkspaceListUnderstandingChunksInput
    ): Promise<WorkspaceUnderstandingChunkPage> {
        return this.withUnderstandingActor(input, async () => {
            await this.assertUnderstandingAssetVisible(input)
            const page = Math.max(input.page ?? 1, 1)
            const pageSize = Math.min(Math.max(input.pageSize ?? 50, 1), 100)
            const chunks = await this.requireQueryBus().execute(
                new SearchFileChunksQuery({
                    fileId: input.fileAssetId,
                    limit: pageSize + 1,
                    offset: (page - 1) * pageSize
                })
            )
            const hasMore = chunks.length > pageSize
            return {
                fileAssetId: input.fileAssetId,
                items: chunks.slice(0, pageSize).map((chunk) => this.toUnderstandingChunk(chunk, input.contentLength)),
                page,
                pageSize,
                hasMore
            }
        })
    }

    /** Search the platform FileChunk index; no plugin-side embeddings are created. */
    async searchUnderstandingChunks(
        input: WorkspaceSearchUnderstandingChunksInput
    ): Promise<WorkspaceUnderstandingChunk[]> {
        return this.withUnderstandingActor(input, async () => {
            const query = normalizeOptionalString(input.query)
            if (!query) {
                throw new BadRequestException('query is required for file understanding search')
            }
            await this.assertUnderstandingAssetVisible(input)
            const limit = Math.min(Math.max(input.limit ?? 8, 1), 30)
            const chunks = await this.requireQueryBus().execute(
                new SearchFileChunksQuery({ fileId: input.fileAssetId, query, limit })
            )
            return chunks.map((chunk) => this.toUnderstandingChunk(chunk, input.contentLength))
        })
    }

    /** Resolve a locator without Agent-specific defaults. Prefer scoped APIs in middleware runtimes. */
    async resolveRuntimeReference(input: WorkspaceFileLocator): Promise<WorkspacePortableFileReference> {
        return this.resolveRuntimeReferenceWithDefaults(input, {})
    }

    /** Read a runtime locator without Agent-specific defaults. Prefer scoped APIs in middleware runtimes. */
    async readRuntimeBuffer(input: WorkspaceFileLocator): Promise<WorkspaceRuntimeFileBuffer> {
        return this.readRuntimeBufferWithDefaults(input, {})
    }

    /** Write bytes without Agent-specific defaults. Prefer scoped APIs in middleware runtimes. */
    async writeRuntimeBuffer(
        input: WorkspaceRuntimeWriteInput
    ): Promise<WorkspaceFile & { reference: WorkspacePortableFileReference }> {
        return this.writeRuntimeBufferWithDefaults(input, {})
    }

    async readBuffer(input: WorkspaceFileReference): Promise<WorkspaceFileBuffer> {
        const filePath = normalizeRequiredWorkspaceFilePath(input.filePath)
        if (filePath.startsWith('.apps/artifact_content/')) {
            if (!this.runtime) throw new ForbiddenException('ARTIFACT_CONTENT_UNAVAILABLE')
            return this.runtime
                .require(ArtifactContentRuntimeCapability)
                .read({ ...input, source: WORKSPACE_FILES_SOURCE, filePath, workspacePath: filePath })
        }
        assertPublicWorkspacePath(filePath)
        const { volumeScope, catalog, scopeId } = await this.resolveVolumeScope(input)
        const volume = this.volumeClient.resolve(volumeScope)
        const { buffer } = await readWorkspaceFile(volume, filePath)
        const fileUrl = volume.exposesDirectFileUrls() ? volume.publicUrl(filePath) : undefined

        return {
            name: filePath.split('/').filter(Boolean).pop() ?? filePath,
            filePath,
            workspacePath: filePath,
            ...(fileUrl ? { fileUrl, url: fileUrl } : {}),
            size: buffer.length,
            catalog,
            scopeId,
            buffer
        }
    }

    /**
     * Resolve one workspace file for browser preview or download without
     * loading the file bytes into the API process.
     */
    async resolveFile(input: WorkspaceFileReference): Promise<WorkspaceFile> {
        const filePath = normalizeRequiredWorkspaceFilePath(input.filePath)
        assertPublicWorkspacePath(filePath)
        const { volumeScope, catalog, scopeId } = await this.resolveVolumeScope(input)
        const volume = this.volumeClient.resolve(volumeScope)
        const source = await this.resolveReadOnlyFileSource(input)
        const fileUrl = volume.exposesDirectFileUrls() ? volume.publicUrl(filePath) : undefined

        return {
            name: filePath.split('/').filter(Boolean).pop() ?? filePath,
            filePath,
            workspacePath: filePath,
            ...(fileUrl ? { fileUrl, url: fileUrl } : {}),
            size: source.size,
            catalog,
            scopeId
        }
    }

    /**
     * Resolve one portable Workspace reference to the exact underlying regular
     * file without returning the path through the public WorkspaceFilesApi.
     * Sandbox Jobs Core is the only intended caller.
     */
    async resolveReadOnlyFileSource(input: WorkspaceFileReference): Promise<WorkspaceReadOnlyFileSource> {
        const filePath = normalizeRequiredWorkspaceFilePath(input.filePath)
        assertPublicWorkspacePath(filePath)
        const { volumeScope } = await this.resolveVolumeScope(input)
        const volume = this.volumeClient.resolve(volumeScope)
        const serverRoot = await realpath(volume.serverRoot).catch(() => null)
        const requestedPath = volume.path(filePath)
        const serverPath = await realpath(requestedPath).catch(() => null)
        if (!serverRoot || !serverPath) {
            throw new BadRequestException('Workspace file not found')
        }
        const relativePath = path.relative(serverRoot, serverPath)
        if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
            throw new BadRequestException('Workspace file path is outside of its scoped volume')
        }
        const fileStat = await stat(serverPath).catch(() => null)
        if (!fileStat?.isFile()) {
            throw new BadRequestException('Workspace file not found')
        }
        assertPublicWorkspacePath(relativePath, fileStat)
        const hostRoot = path.resolve(volume.hostRoot)
        const hostPath = path.resolve(hostRoot, relativePath)
        const hostRelativePath = path.relative(hostRoot, hostPath)
        if (!hostRelativePath || hostRelativePath.startsWith('..') || path.isAbsolute(hostRelativePath)) {
            throw new BadRequestException('Workspace Provider path is outside of its scoped volume')
        }
        return {
            serverPath,
            hostPath,
            size: fileStat.size,
            mtimeMs: fileStat.mtimeMs,
            device: fileStat.dev,
            inode: fileStat.ino
        }
    }

    async deleteFile(input: WorkspaceFileReference): Promise<void> {
        return this.withWorkspaceScope(input, 'delete', (scope) => this.removeFile(input, scope))
    }

    private async removeFile(input: WorkspaceFileReference, { volumeScope, catalog }: WorkspaceVolumeScopeResolution) {
        const filePath = normalizeRequiredWorkspaceFilePath(input.filePath)
        assertPublicWorkspacePath(filePath)
        await this.assertCanMutateVolume(volumeScope)
        assertWorkspaceSkillsProtected(catalog, filePath)
        if (catalog === 'projects' && isProjectGovernedContentPath(filePath)) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectGovernedContentRuntimeReadOnly', {
                    defaultValue: 'Project instructions and skills are read-only during Agent runtime'
                })
            )
        }
        await this.contentOwnership?.assertUnmanaged(volumeScope.tenantId, volumeScope.projectId, filePath, true)
        const client = new VolumeSubtreeClient(this.volumeClient.resolve(volumeScope), { allowRootWorkspace: true })
        await client.deleteFile('', filePath)
    }

    /**
     * Normalize a sandbox path, relative path, or portable reference into a
     * scoped reference that can be persisted and replayed outside this request.
     */
    private async resolveRuntimeReferenceWithDefaults(
        input: WorkspaceFileLocator,
        defaults: WorkspaceFilesRuntimeDefaults
    ): Promise<WorkspacePortableFileReference> {
        const descriptor = toWorkspaceRuntimeDescriptor(input)
        const filePath = await this.resolveRuntimeFilePath(
            readRuntimeFilePath(descriptor),
            defaults,
            descriptor.source === WORKSPACE_FILES_SOURCE
        )
        assertPublicWorkspacePath(filePath)
        const scopedInput = applyRuntimeScopeDefaults(
            {
                ...readRuntimeScope(descriptor),
                filePath
            },
            defaults
        )
        const { volumeScope, catalog, scopeId } = await this.resolveVolumeScope(scopedInput)
        const workspacePath = toRuntimeWorkspacePath(filePath, defaults)
        const originalName = normalizeOptionalString(descriptor.originalName)
        const name = normalizeOptionalString(descriptor.name) ?? originalName
        const mimeType =
            normalizeOptionalString(descriptor.mimeType) ??
            normalizeOptionalString((descriptor as { mimetype?: unknown }).mimetype)
        const size =
            typeof descriptor.size === 'number' && Number.isFinite(descriptor.size) ? descriptor.size : undefined

        return {
            source: WORKSPACE_FILES_SOURCE,
            filePath,
            workspacePath,
            tenantId: volumeScope.tenantId,
            ...(normalizeOptionalString(scopedInput.organizationId)
                ? { organizationId: normalizeOptionalString(scopedInput.organizationId) }
                : {}),
            ...(volumeScope.catalog === 'workspaces' ? { workspaceId: volumeScope.workspaceId } : {}),
            ...(volumeScope.userId ? { userId: volumeScope.userId } : {}),
            catalog,
            ...(scopeId ? { scopeId } : {}),
            ...(volumeScope.projectId ? { projectId: volumeScope.projectId } : {}),
            ...(volumeScope.knowledgeId ? { knowledgeId: volumeScope.knowledgeId } : {}),
            ...(volumeScope.rootId ? { rootId: volumeScope.rootId } : {}),
            ...(volumeScope.xpertId ? { xpertId: volumeScope.xpertId } : {}),
            ...(typeof volumeScope.isolateByUser === 'boolean' ? { isolateByUser: volumeScope.isolateByUser } : {}),
            ...(originalName ? { originalName } : {}),
            ...(name ? { name } : {}),
            ...(mimeType ? { mimeType } : {}),
            ...(typeof size === 'number' ? { size } : {})
        }
    }

    private async resolveRuntimeFilePath(
        value: unknown,
        defaults: WorkspaceFilesRuntimeDefaults,
        volumeRelative = false
    ) {
        const raw = normalizeOptionalString(value)
        if (!raw || !UUID_PATTERN.test(raw) || !this.queryBus) {
            return volumeRelative
                ? normalizeVolumeRelativeFilePath(value)
                : normalizeRuntimeWorkspaceFilePath(value, defaults)
        }

        const fileAsset = await this.resolveAuthorizedRuntimeFileAsset(raw, defaults)
        if (!fileAsset) {
            return volumeRelative
                ? normalizeVolumeRelativeFilePath(value)
                : normalizeRuntimeWorkspaceFilePath(value, defaults)
        }

        const relativePath = resolveFileAssetWorkspaceRelativePath(fileAsset)
        if (!relativePath) {
            throw new BadRequestException('Workspace file not found')
        }
        return normalizeVolumeRelativeFilePath(relativePath)
    }

    private async resolveAuthorizedRuntimeFileAsset(raw: string, defaults: WorkspaceFilesRuntimeDefaults) {
        const authority = this.resolveFileAssetAuthority(defaults)
        const locators: FileAssetLocator[] = [{ fileAssetId: raw }, { storageFileId: raw }]
        for (const locator of locators) {
            try {
                const authorized = await this.requireQueryBus().execute(
                    new ResolveAuthorizedFileAssetQuery({ locator, authority, operation: 'read' })
                )
                if (authorized?.asset) {
                    return authorized.asset
                }
            } catch (error) {
                if (!(error instanceof ForbiddenException)) {
                    throw error
                }
                // Bare UUID locators are backwards compatible with both FileAsset and StorageFile ids.
            }
        }
        return null
    }

    /**
     * Read file bytes through the same resolver used to produce the returned
     * portable reference.
     */
    private async readRuntimeBufferWithDefaults(
        input: WorkspaceFileLocator,
        defaults: WorkspaceFilesRuntimeDefaults
    ): Promise<WorkspaceRuntimeFileBuffer> {
        const reference = await this.resolveRuntimeReferenceWithDefaults(input, defaults)
        const file = await this.readBuffer(
            reference.catalog === 'workspaces'
                ? applyRuntimeScopeDefaults(
                      {
                          ...reference,
                          userId:
                              defaults.userId ??
                              readRuntimeScope(toWorkspaceRuntimeDescriptor(input)).userId ??
                              RequestContext.currentUserId()
                      },
                      defaults
                  )
                : reference
        )
        return {
            ...file,
            workspacePath: reference.workspacePath,
            ...(reference.name || reference.originalName
                ? { name: reference.name ?? reference.originalName ?? file.name }
                : {}),
            ...(reference.mimeType ? { mimeType: reference.mimeType } : {}),
            reference
        }
    }

    /**
     * Write bytes into the scoped runtime workspace and return the platform
     * reference that future async jobs should store.
     */
    private async writeRuntimeBufferWithDefaults(
        input: WorkspaceRuntimeWriteInput,
        defaults: WorkspaceFilesRuntimeDefaults
    ): Promise<WorkspaceFile & { reference: WorkspacePortableFileReference }> {
        const descriptor = toWorkspaceRuntimeDescriptor(input)
        const rawRuntimePath = readRuntimeFilePath(descriptor, false)
        let folder = normalizeOptionalString(input.folder)
        let fileName = normalizeOptionalString(input.fileName)
        if (rawRuntimePath) {
            const filePath = normalizeRuntimeWorkspaceFilePath(rawRuntimePath, defaults)
            folder = folder ?? normalizeUploadFolder(path.posix.dirname(filePath))
            fileName = fileName ?? path.posix.basename(filePath)
        }

        const originalName =
            normalizeOptionalString(input.originalName) ??
            normalizeOptionalString(input.name) ??
            fileName ??
            'workspace-file'
        const mimeType = normalizeOptionalString(input.mimeType) ?? normalizeOptionalString(input.mimetype)
        const uploaded = await this.uploadBuffer(
            applyRuntimeScopeDefaults(
                {
                    ...input,
                    originalName,
                    ...(mimeType ? { mimeType } : {}),
                    ...(folder ? { folder } : {}),
                    ...(fileName ? { fileName } : {})
                },
                defaults
            )
        )
        const reference = await this.resolveRuntimeReferenceWithDefaults(
            {
                ...input,
                source: WORKSPACE_FILES_SOURCE,
                filePath: uploaded.filePath,
                workspacePath: uploaded.filePath,
                originalName,
                name: uploaded.name,
                mimeType: uploaded.mimeType,
                size: uploaded.size
            },
            defaults
        )

        return {
            ...uploaded,
            workspacePath: reference.workspacePath,
            reference
        }
    }

    private async resolveVolumeScope(
        input: WorkspaceFileScope & {
            filePath?: string
            folder?: string | null
            fileName?: string | null
            originalName?: string
        },
        operation: 'read' | 'write' | 'delete' = 'read'
    ): Promise<{
        volumeScope: WorkspaceVolumeScopeResolution['volumeScope']
        catalog: WorkspaceFile['catalog']
        scopeId?: string
    }> {
        const requestedTenantId = normalizeOptionalString(input.tenantId)
        const actorTenantId = RequestContext.currentTenantId()
        if (requestedTenantId && actorTenantId && requestedTenantId !== actorTenantId) {
            throw new ForbiddenException('Workspace file tenant is outside the current actor scope')
        }
        const tenantId = actorTenantId ?? requestedTenantId
        if (!tenantId) {
            throw new BadRequestException('tenantId is required for workspace file access')
        }
        const catalog = normalizeOptionalString(input.catalog)
        if (catalog && !isWorkspaceFileCatalog(catalog)) {
            throw new BadRequestException(`Unsupported workspace file catalog: ${catalog}`)
        }
        if (catalog === 'workspaces') {
            return this.runAuthorizedWorkspace(input, operation, async (scope) => scope)
        }
        const actorUserId = RequestContext.currentUserId()
        const requestedUserId = normalizeOptionalString(input.userId)
        const requestedScopeId = normalizeOptionalString(input.scopeId)
        if (
            (catalog === 'users' || catalog === 'user-xperts') &&
            actorUserId &&
            requestedUserId &&
            requestedUserId !== actorUserId
        ) {
            throw new ForbiddenException('Workspace user scope is outside the current actor scope')
        }
        if (catalog === 'users' && actorUserId && requestedScopeId && requestedScopeId !== actorUserId) {
            throw new ForbiddenException('Workspace user scope is outside the current actor scope')
        }
        const userId =
            (catalog === 'users' || catalog === 'user-xperts') && actorUserId
                ? actorUserId
                : (requestedUserId ?? actorUserId)

        const resolved = resolveWorkspaceVolumeScope(input, { tenantId, userId })
        if (!resolved) {
            throw new BadRequestException(resolveWorkspaceVolumeScopeError(input, 'workspace file access'))
        }
        if (resolved.catalog === 'xperts' || resolved.catalog === 'user-xperts') {
            const scope = await authorizeAssistantWorkspace(input, operation, this.commandBus)
            return { volumeScope: scope, catalog: scope.catalog, scopeId: scope.xpertId }
        }
        if (resolved.catalog === 'projects') {
            const actor = {
                tenantId,
                organizationId: RequestContext.getOrganizationId() ?? input.organizationId,
                userId: actorUserId ?? userId
            }
            if (
                !actor.userId ||
                !(
                    await this.projectAccess.listReadable({
                        actor: { ...actor, userId: actor.userId },
                        projectIds: [resolved.scopeId]
                    })
                ).length
            )
                throw new ForbiddenException(t('server-ai:Error.ProjectMembershipRequired'))
        }
        return resolved
    }

    private async assertCanMutateVolume(volumeScope: WorkspaceVolumeScopeResolution['volumeScope']) {
        if (volumeScope.catalog !== 'projects') {
            return
        }
        const projectId = normalizeOptionalString(volumeScope.projectId)
        if (!projectId) {
            throw new BadRequestException('projectId is required for Project workspace file mutation')
        }
        await this.projectAccess.assertEdit({
            projectId,
            actor: {
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId(),
                userId: RequestContext.currentUserId()
            }
        })
    }

    private resolveUnderstandingScope(input: WorkspaceFileScope) {
        const requestedTenantId = normalizeOptionalString(input.tenantId)
        const actorTenantId = RequestContext.currentTenantId()
        if (requestedTenantId && actorTenantId && requestedTenantId !== actorTenantId) {
            throw new ForbiddenException('File understanding tenant is outside the current actor scope')
        }
        const tenantId = actorTenantId ?? requestedTenantId
        if (!tenantId) {
            throw new BadRequestException('tenantId is required for file understanding access')
        }
        return {
            tenantId,
            organizationId: normalizeOptionalString(input.organizationId) ?? RequestContext.getOrganizationId() ?? null,
            projectId: normalizeOptionalString(input.projectId),
            xpertId: normalizeOptionalString(input.xpertId)
        }
    }

    /** Normalize unauthorized assets to the same scoped not-found failure. */
    private async assertUnderstandingAssetVisible(
        input: WorkspaceUnderstandingStatusInput,
        operation: FileAssetOperation = 'read'
    ) {
        try {
            const authorized = await this.requireQueryBus().execute(
                new ResolveAuthorizedFileAssetQuery({
                    locator: { fileAssetId: input.fileAssetId },
                    authority: this.resolveFileAssetAuthority(input),
                    operation
                })
            )
            if (!authorized?.asset) {
                throw new Error('File asset access was not resolved')
            }
            const assetScope = resolveFileAssetWorkspaceVolumeScope(authorized.asset)
            const shared = normalizeOptionalString(input.catalog) === 'workspaces'
            if (
                shared !== (assetScope?.catalog === 'workspaces') ||
                (shared && assetScope.workspaceId !== normalizeOptionalString(input.workspaceId))
            ) {
                throw new Error('File asset is outside the requested workspace')
            }
        } catch {
            throw new BadRequestException('File understanding asset was not found in the current workspace')
        }
    }

    private resolveFileAssetAuthority(input: object): FileAssetAuthority {
        const conversationId = 'conversationId' in input ? normalizeOptionalString(input.conversationId) : undefined
        return conversationId ? { kind: 'conversation', conversationId } : { kind: 'current-owner' }
    }

    /** Convert a persisted chunk to the bounded plugin-facing DTO. */
    private toUnderstandingChunk(chunk: FileChunk, requestedLength?: number): WorkspaceUnderstandingChunk {
        if (!chunk.id) {
            throw new InternalServerErrorException('File understanding chunk is missing its persisted identifier')
        }
        const contentLength = Math.min(Math.max(requestedLength ?? 12_000, 320), 12_000)
        return {
            fileAssetId: chunk.fileAssetId,
            chunkId: chunk.id,
            orderNo: chunk.orderNo,
            ...(chunk.anchor ? { anchor: chunk.anchor } : {}),
            content: chunk.content.slice(0, contentLength)
        }
    }

    private requireQueryBus() {
        if (!this.queryBus) {
            throw new InternalServerErrorException('File understanding queries are unavailable')
        }
        return this.queryBus
    }
}

function readWorkspaceMetadata(metadata?: Record<string, unknown>) {
    const workspace = metadata?.workspace
    if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
        return {}
    }
    const record = workspace as Record<string, unknown>
    return {
        fileUrl: normalizeOptionalString(record.fileUrl),
        mimeType: normalizeOptionalString(record.mimeType),
        size: typeof record.size === 'number' && Number.isFinite(record.size) ? record.size : undefined
    }
}
