// Project identity and initial membership commit together, before filesystem setup.
// Creation retries repair content without reconstructing independently managed members.
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { IXpert, IXpertProject } from '@xpert-ai/contracts'
import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'
import { omit } from 'lodash'
import type { DeepPartial, Repository, EntityManager } from 'typeorm'
import { XpertProject } from '../entities/project.entity'
import { lockProjectInstallation } from './project-installation'
import { XpertProjectXpertBindingService } from './project-xpert-binding.service'

// Type the insert by its identity columns to avoid expanding TypeORM's recursive relations.
type ProjectIdentity = Pick<XpertProject, 'id' | 'tenantId' | 'organizationId' | 'ownerId' | 'createdById'>

interface ProjectCreationStore {
    repository: Repository<XpertProject>
    bindings: XpertProjectXpertBindingService
    create: (entity: DeepPartial<XpertProject>) => Promise<XpertProject>
    initialize: (project: XpertProject) => Promise<unknown>
}

export async function createProjectWithAssistants(
    store: ProjectCreationStore,
    entity: DeepPartial<XpertProject>,
    roots: IXpert[]
): Promise<XpertProject> {
    const members = await store.bindings.resolveInitialMembers(roots, {
        tenantId: RequestContext.currentTenantId(),
        organizationId: RequestContext.getOrganizationId()
    })
    const settings = entity.settings as IXpertProject['settings'] | undefined
    // The owner can opt in to sharing only after creation, including copies and imports.
    const fields = omit(entity, [
        'isPublic',
        'workspace',
        'workspaceId',
        'xperts',
        'members',
        'memberships',
        'toolsets',
        'knowledges'
    ])
    if (entity.id) {
        const project = store.repository.create({
            ...fields,
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId(),
            ownerId: RequestContext.currentUserId(),
            createdById: RequestContext.currentUserId()
        })
        try {
            await store.repository.manager.transaction(async (manager) => {
                await lockProjectInstallation(manager, project.applicationInstallationId)
                await insertProjectMembers(manager, project, members)
            })
            project.xperts = members
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
                throw new ConflictException(t('server-ai:Error.ProjectTypeConflict'))
            }
            throw error
        }
        await store.initialize(project)
        return project
    }
    const input: DeepPartial<XpertProject> = {
        ...fields,
        ...(settings
            ? {
                  settings: {
                      instruction: settings.instruction ?? '',
                      mode: settings.mode,
                      managementMode: settings.managementMode
                  }
              }
            : {}),
        ownerId: RequestContext.currentUserId(),
        xperts: members.map((member) => ({ id: member.id }))
    }
    const project = input.applicationInstallationId
        ? await store.repository.manager.transaction(async (manager) => {
              await lockProjectInstallation(manager, input.applicationInstallationId)
              const repository = manager.getRepository(XpertProject)
              return repository.save(
                  repository.create({
                      ...omit(input, ['tenant', 'organization', 'createdBy', 'updatedBy']),
                      tenantId: RequestContext.currentTenantId(),
                      organizationId: RequestContext.getOrganizationId(),
                      createdById: RequestContext.currentUserId(),
                      updatedById: RequestContext.currentUserId()
                  })
              )
          })
        : await store.create(input)
    await store.initialize(project)
    return project
}

export async function insertProjectMembers(manager: EntityManager, project: XpertProject, members: IXpert[]) {
    await manager.getRepository<ProjectIdentity>(XpertProject).insert(project)
    if (members.length)
        await manager
            .createQueryBuilder()
            .relation(XpertProject, 'xperts')
            .of(project.id)
            .add(members.map((member) => member.id))
}
