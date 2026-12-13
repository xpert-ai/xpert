import { canProjectAction, scopedViewSubject, type ProjectSubject } from './project-action.policy'
import { projectViewRead } from './project-view-read-access'
import { files } from '../views/project-views'
import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common'
import { t } from 'i18next'
import { isProjectGovernedContentPath, VOLUME_CLIENT, VolumeClient, VolumeSubtreeClient } from '../../shared/volume'
import { XpertProjectAccessService } from './project-access.service'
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
        private readonly commands: CommandBus
    ) {}

    async describe(projectId: string) {
        const { subject } = await this.authorizeRead(projectId)
        if (subject.role === 'assistant') throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        return {
            catalog: 'projects' as const,
            key: 'project:' + projectId,
            capabilities: projectFilesCapabilities(subject)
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
        this.assertMutationAllowed(projectId)
        const normalizedPath = normalizeProjectWorkspacePath(filePath)
        if (normalizedPath === 'project.md') {
            await this.contentService.updateInstructions(projectId, content)
            return (await this.createReadClient(projectId)).readFile('', normalizedPath)
        }
        if (normalizedPath.startsWith('skills/')) {
            await this.contentService.writeSkillFile(projectId, normalizedPath, content)
            return (await this.createReadClient(projectId)).readFile('', normalizedPath)
        }

        const client = await this.createEditClient(projectId)
        return client.saveFile('', normalizedPath, content)
    }

    async uploadToFolder(
        projectId: string,
        folderPath: string,
        file: { originalname: string; buffer: Buffer; mimetype?: string }
    ) {
        this.assertMutationAllowed(projectId)
        await assertAppPlatformUpload(this.commands, file.buffer.length)
        const normalizedFolder = normalizeProjectWorkspacePath(folderPath, true)
        if (isProjectGovernedContentPath(normalizedFolder || file.originalname)) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectContentApiRequired', {
                    defaultValue: 'Use Project configuration to modify project.md or Project skills'
                })
            )
        }
        const client = await this.createEditClient(projectId)
        return client.uploadFile('', normalizedFolder, file)
    }

    async delete(projectId: string, filePath: string) {
        this.assertMutationAllowed(projectId)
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

        const client = await this.createEditClient(projectId)
        await client.deleteFile('', normalizedPath)
    }

    private async authorizeRead(projectId: string) {
        const scope = projectViewRead(projectId, files.viewKey)
        if (scope) return { project: scope, subject: scopedViewSubject(scope), access: 'scoped' as const }
        const { project, role } = await this.accessService.assertCanRead(projectId)
        return { project, subject: { role, archived: project.status === 'archived' }, access: 'member' as const }
    }

    // Governed paths may call content services before a volume is opened.
    private assertMutationAllowed(projectId: string) {
        if (projectViewRead(projectId, files.viewKey)) throw new ForbiddenException()
    }

    private async createReadClient(projectId: string, action: 'file.read' | 'file.download' = 'file.read') {
        const { project, subject, access } = await this.authorizeRead(projectId)
        if (!canProjectAction(subject, action)) throw new ForbiddenException()
        return this.createClient(projectId, project, access)
    }

    private async createEditClient(projectId: string) {
        const { project } = await this.accessService.assertCanEdit(projectId)
        return this.createClient(projectId, project, 'member')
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

function projectFilesCapabilities(subject: ProjectSubject) {
    return {
        canList: canProjectAction(subject, 'file.read'),
        canRead: canProjectAction(subject, 'file.read') && canProjectAction(subject, 'file.download'),
        canWrite: canProjectAction(subject, 'file.update') && canProjectAction(subject, 'file.upload'),
        canDelete: canProjectAction(subject, 'file.delete')
    }
}
