import { RequestContext } from '@xpert-ai/plugin-sdk'
import { GENERAL_PROJECT_TYPE, type IXpert } from '@xpert-ai/contracts'
import type { ProjectEnsureInput, ProjectEnsureResult } from '@xpert-ai/plugin-sdk'
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import { DeepPartial, IsNull, Repository } from 'typeorm'
import { t } from 'i18next'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectTypeService } from './project-type.service'
import { requiredProjectText, validateProjectExternalAssistants } from './project-external-assistants'

export interface ProjectProvisioningStore {
    repository: Repository<XpertProject>
    queryBus: QueryBus
    types: XpertProjectTypeService
    initialize: (project: XpertProject) => Promise<unknown>
    create: (entity: DeepPartial<XpertProject>, roots: IXpert[]) => Promise<XpertProject>
    resolveXpert: (id: string) => Promise<IXpert>
}

/**
 * Ensure a Project under its persisted ID and request scope, validating types and Assistants before writes.
 * Direct retries preserve user edits; managed calls reconcile business state.
 * Both paths repair content initialization while preserving existing membership and Project identity.
 */
export async function ensureProject(
    store: ProjectProvisioningStore,
    input: ProjectEnsureInput,
    lifecycle: 'managed' | 'direct' = 'managed'
): Promise<ProjectEnsureResult> {
    const projectId = requiredProjectText(input.projectId, 'projectId', 100)
    const xpertId = requiredProjectText(input.xpertId, 'xpertId', 100)
    const name = requiredProjectText(input.name, 'name', 240)
    const user = RequestContext.currentUser()
    if (!user?.id || !user.tenantId) {
        throw new ForbiddenException(
            t('server-ai:Error.AuthenticatedUserRequired', { defaultValue: 'An authenticated user is required' })
        )
    }

    const organizationId = RequestContext.getOrganizationId()
    const xpert = await store.resolveXpert(xpertId)
    if ((xpert.organizationId ?? null) !== (organizationId ?? null)) {
        throw new BadRequestException(
            t('server-ai:Error.ProjectXpertOrganizationMismatch', {
                defaultValue: 'The Xpert must belong to the Project Organization'
            })
        )
    }
    const assistantBindings = await validateProjectExternalAssistants(store.queryBus, xpert, input)

    // Tenant and organization participate in lookup so retries cannot adopt
    // a same-id Project from a different security boundary.
    let project = await store.repository.findOne({
        where: {
            id: projectId,
            tenantId: user.tenantId,
            organizationId: organizationId ?? IsNull()
        },
        relations: ['xperts']
    })
    const classification =
        lifecycle === 'direct'
            ? await store.types.forCreate(input.projectType ?? GENERAL_PROJECT_TYPE, xpert.id)
            : await store.types.forEnsure(project, input.projectType, xpert, projectId, { name, status: input.status })
    if (
        project &&
        lifecycle === 'direct' &&
        (project.applicationKey !== classification.applicationKey ||
            project.projectTypeKey !== classification.projectTypeKey ||
            project.projectTypeSnapshot?.binding.kind === 'entity')
    )
        throw new ConflictException(t('server-ai:Error.ProjectTypeConflict'))
    const operation = project ? 'updated' : 'created'
    if (project && project.ownerId !== user.id) {
        throw new ForbiddenException(
            t('server-ai:Error.ProjectOwnerSyncRequired', {
                defaultValue: 'Only the Project owner can synchronize this Project'
            })
        )
    }
    if (!project) {
        project = await store.create(
            {
                id: projectId,
                ...classification,
                name,
                status: input.status,
                ownerId: user.id
            },
            [xpert]
        )
    } else if (lifecycle === 'managed') {
        if (project.settings?.conversationBootstrap) {
            // Type validation may have awaited a provider. Merge the bootstrap flag with the
            // current owner settings under a row lock, never the pre-validation snapshot.
            const current = await store.repository.manager.transaction(async (manager) => {
                const repository = manager.getRepository(XpertProject)
                const locked = await repository.findOne({
                    where: {
                        id: projectId,
                        tenantId: user.tenantId,
                        organizationId: organizationId ?? IsNull(),
                        ownerId: user.id
                    },
                    loadEagerRelations: false,
                    lock: { mode: 'pessimistic_write' }
                })
                const bootstrap = locked?.settings?.conversationBootstrap
                if (!locked || !bootstrap) throw new ConflictException(t('server-ai:Error.ProjectManagedStateConflict'))
                if (
                    locked.projectTypeSnapshot?.binding.kind === 'entity' ||
                    (!bootstrap.nameResolved && locked.name === bootstrap.initialName)
                ) {
                    locked.name = name
                }
                locked.status = input.status
                const resolveName = !bootstrap.nameResolved
                bootstrap.nameResolved = true
                await repository.save({
                    id: locked.id,
                    name: locked.name,
                    status: locked.status,
                    ...(resolveName && { settings: locked.settings })
                })
                return locked
            })
            current.xperts = project.xperts
            project = current
        } else {
            // Keep the authorized scope for initialization. Never save a loaded relation snapshot.
            project.name = name
            project.status = input.status
            await store.repository.save({ id: project.id, name, status: project.status })
        }
    }

    // A prior attempt may have persisted the row before content initialization failed.
    if (operation === 'updated') await store.initialize(project)
    return {
        projectId: project.id,
        // Compatibility only: provisioning clients still carry a Workspace id,
        // but Project persistence and runtime no longer use it.
        workspaceId: input.workspaceId,
        xpertIds: project.xperts?.map((item) => item.id) ?? [],
        assistantBindings,
        operation
    }
}
