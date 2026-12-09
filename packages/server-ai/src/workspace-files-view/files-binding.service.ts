import { t } from 'i18next'
import { ForbiddenException, Inject, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { XpertProjectWorkspaceFilesService } from '../xpert-project/services/project-workspace-files.service'
import { toProjectViewAccess } from '../xpert-project/services/project-view-access'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { AssistantFilesService } from '../xpert/assistant-files/assistant-files.service'
import { VOLUME_CLIENT, VolumeClient } from '../shared/volume'
import { assertAppPlatformUpload } from '../shared/app-platform-resource-policy'
import { bindVolumeFiles, type WorkspaceFilesBinding } from './files-binding'

@Injectable()
export class WorkspaceFilesBindingService {
    constructor(
        private readonly projects: XpertProjectWorkspaceFilesService,
        private readonly access: XpertProjectAccessService,
        private readonly assistants: AssistantFilesService,
        @Inject(VOLUME_CLIENT) private readonly volumes: VolumeClient,
        private readonly commands: CommandBus
    ) {}

    async bind(context: XpertResolvedViewHostContext): Promise<WorkspaceFilesBinding> {
        const projectId =
            context.hostType === 'project'
                ? context.hostId
                : context.hostType === 'agent'
                  ? context.runtimeScope?.projectId
                  : null
        if (projectId) {
            const describe = async () => {
                const access = await this.access.assertCanRead(projectId)
                const permissions = toProjectViewAccess(access.role, access.project.status)
                return {
                    catalog: 'projects' as const,
                    key: `project:${projectId}`,
                    capabilities: {
                        canList: true,
                        canRead: true,
                        canWrite: permissions.canEdit,
                        canDelete: permissions.canEdit
                    }
                }
            }
            await describe()
            return {
                describe,
                list: (path) => this.projects.list(projectId, path),
                read: (path) => this.projects.read(projectId, path, { metadataOnly: true }),
                download: (path) => this.projects.download(projectId, path),
                save: (path, content) => this.projects.save(projectId, path, content),
                uploadToFolder: (path, file) => this.projects.uploadToFolder(projectId, path, file),
                delete: (path) => this.projects.delete(projectId, path)
            }
        }
        if (context.hostType === 'agent') {
            const files = this.assistants.forRuntime(context.hostId)
            // The domain resolves shared versus personal storage on every operation.
            return {
                ...files,
                read: (path) => files.read(path, { metadataOnly: true }),
                describe: () => files.describe()
            }
        }
        if (context.hostType === 'user' && context.hostId === 'me') {
            const { tenantId, userId } = context
            return bindVolumeFiles(
                { catalog: 'users', key: `user:${userId}` },
                async () => {
                    if (
                        RequestContext.currentApiPrincipal() ||
                        tenantId !== RequestContext.currentTenantId() ||
                        !userId ||
                        userId !== RequestContext.currentUserId()
                    )
                        throw new ForbiddenException(
                            t('server-ai:Error.WorkspaceFilesAccessDenied', {
                                defaultValue: 'Workspace file access was denied'
                            })
                        )
                    return {
                        volume: await this.volumes.resolve({ catalog: 'users', tenantId, userId }).ensureRoot(),
                        capabilities: { canList: true, canRead: true, canWrite: true, canDelete: true }
                    }
                },
                (size) => assertAppPlatformUpload(this.commands, size)
            )
        }
        throw new ForbiddenException(
            t('server-ai:Error.WorkspaceFilesHostUnavailable', {
                defaultValue: 'This host has no authorized file volume'
            })
        )
    }
}
