import { AuthorizationService } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { projectMemberActions } from '../../authorization/project-member-actions'
import { fileOperations } from './project-action.policy'
import { projectViewRead } from './project-view-read-access'
import { files } from '../views/project-views'
import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common'
import { t } from 'i18next'
import { isProjectGovernedContentPath, VOLUME_CLIENT, VolumeClient, VolumeSubtreeClient } from '../../shared/volume'
import { XpertProjectAccessService, type XpertProjectAccess } from './project-access.service'
import { XpertProjectContentService } from './project-content.service'
import { ContentFileOwnershipService } from '../../shared/volume/content-file-ownership.service'
import { CommandBus } from '@nestjs/cqrs'
import { assertAppPlatformUpload } from '../../shared/app-platform-resource-policy'

@Injectable()
export class XpertProjectWorkspaceFilesService {
    constructor(
        private readonly accessService: XpertProjectAccessService,
        private readonly contentService: XpertProjectContentService,
        @Inject(VOLUME_CLIENT)
        private readonly volumeClient: Pick<VolumeClient, 'resolve'>,
        private readonly contentOwnership: ContentFileOwnershipService,
        private readonly commands: CommandBus,
        private readonly authorization: AuthorizationService
    ) {}

    async describe(projectId: string) {
        const grant = await this.authorizeRead(projectId)
        if (grant.access === 'member' && grant.role === 'assistant')
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        return {
            catalog: 'projects' as const,
            key: 'project:' + projectId,
            capabilities: projectFilesCapabilities(grant.allowed)
        }
    }

    async list(projectId: string, filePath?: string, deepth?: number) {
        const client = await this.createReadClient(projectId)
        return client.list('', { path: filePath, deepth })
    }

    async read(projectId: string, filePath: string, options?: { metadataOnly?: boolean }) {
        const client = await this.createReadClient(projectId)
        return client.readFile('', filePath, options)
    }

    async download(projectId: string, filePath: string) {
        return (await this.createReadClient(projectId, 'file.download')).getDownloadTarget('', filePath)
    }

    async save(projectId: string, filePath: string, content: string) {
        const project = await this.authorizeWrite(projectId, 'file.update')
        const normalizedPath = normalizeProjectWorkspacePath(filePath)
        if (normalizedPath === 'project.md') {
            await this.contentService.updateInstructions(projectId, content)
            return (await this.createReadClient(projectId)).readFile('', normalizedPath)
        }
        if (normalizedPath.startsWith('skills/')) {
            await this.contentService.writeSkillFile(projectId, normalizedPath, content)
            return (await this.createReadClient(projectId)).readFile('', normalizedPath)
        }

        const client = await this.createClient(projectId, project, 'member')
        return client.saveFile('', normalizedPath, content)
    }

    async uploadToFolder(
        projectId: string,
        folderPath: string,
        file: { originalname: string; buffer: Buffer; mimetype?: string }
    ) {
        const project = await this.authorizeWrite(projectId, 'file.upload')
        await assertAppPlatformUpload(this.commands, file.buffer.length)
        const normalizedFolder = normalizeProjectWorkspacePath(folderPath, true)
        if (isProjectGovernedContentPath(normalizedFolder || file.originalname)) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectContentApiRequired', {
                    defaultValue: 'Use Project configuration to modify project.md or Project skills'
                })
            )
        }
        const client = await this.createClient(projectId, project, 'member')
        return client.uploadFile('', normalizedFolder, file)
    }

    async delete(projectId: string, filePath: string) {
        const project = await this.authorizeWrite(projectId, 'file.delete')
        const normalizedPath = normalizeProjectWorkspacePath(filePath)
        if (normalizedPath === 'project.md') {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectInstructionsCannotBeDeleted', {
                    defaultValue: 'Project instructions cannot be deleted'
                })
            )
        }
        if (normalizedPath === 'skills' || normalizedPath.startsWith('skills/')) {
            return this.contentService.deleteSkillPath(projectId, normalizedPath)
        }

        const client = await this.createClient(projectId, project, 'member')
        await client.deleteFile('', normalizedPath)
    }

    private permissions(projectId: string, access: XpertProjectAccess) {
        const actor = {
            userId: RequestContext.currentUserId(),
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId()
        }
        return projectMemberActions(
            this.authorization,
            { projectId, actor },
            access,
            Array.from(fileOperations.values())
        )
    }

    private async authorizeRead(projectId: string) {
        const scope = projectViewRead(projectId, files.viewKey)
        if (scope) {
            // The host bound these read operations after evaluating this exact project and View.
            const allowed = {
                'file.read': scope.readActions.includes('list') && scope.readActions.includes('read'),
                'file.download': scope.readActions.includes('download')
            }
            return { project: scope, allowed, access: 'scoped' as const }
        }
        const member = await this.accessService.assertCanRead(projectId)
        const allowed = await this.permissions(projectId, member)
        if (!allowed['file.read']) throw new ForbiddenException()
        return { ...member, allowed, access: 'member' as const }
    }

    // Governed paths may call content services before a volume is opened.
    private async authorizeWrite(projectId: string, action: 'file.update' | 'file.upload' | 'file.delete') {
        if (projectViewRead(projectId, files.viewKey)) throw new ForbiddenException()
        const member = await this.accessService.assertCanEdit(projectId)
        if (!(await this.permissions(projectId, member))[action]) throw new ForbiddenException()
        return member.project
    }

    private async createReadClient(projectId: string, action: 'file.read' | 'file.download' = 'file.read') {
        const { project, allowed, access } = await this.authorizeRead(projectId)
        if (!allowed[action]) throw new ForbiddenException()
        return this.createClient(projectId, project, access)
    }

    private async createClient(
        projectId: string,
        project: { tenantId?: string; ownerId?: string },
        access: 'scoped' | 'member'
    ) {
        const { tenantId, ownerId } = project
        if (!tenantId || !ownerId) {
            throw new Error(`Project ${projectId} is missing its storage identity`)
        }
        if (access === 'member') await this.contentService.initializeById(projectId)
        const volume = this.volumeClient.resolve({
            tenantId,
            userId: ownerId,
            catalog: 'projects',
            projectId
        })
        return new VolumeSubtreeClient(volume, {
            allowRootWorkspace: true,
            canReadPath: access === 'scoped' ? (path) => !isProjectGovernedContentPath(path.toLowerCase()) : undefined,
            beforeMutation: async (filePath, recursive) => {
                if (access === 'scoped') throw new ForbiddenException()
                await this.accessService.assertCanEdit(projectId)
                await this.contentOwnership.assertUnmanaged(tenantId, projectId, filePath, recursive)
            }
        })
    }
}

function normalizeProjectWorkspacePath(filePath: string | null | undefined, allowEmpty = false) {
    const normalized = (filePath ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
    if (!normalized && allowEmpty) {
        return ''
    }
    if (!normalized) {
        throw new BadRequestException(
            t('server-ai:Error.WorkspaceFilePathRequired', { defaultValue: 'Workspace file path is required' })
        )
    }
    return normalized
}

function projectFilesCapabilities(allowed: Readonly<Record<string, boolean>>) {
    return {
        canList: allowed['file.read'] === true,
        canRead: allowed['file.read'] === true && allowed['file.download'] === true,
        canWrite: allowed['file.update'] === true && allowed['file.upload'] === true,
        canDelete: allowed['file.delete'] === true
    }
}
