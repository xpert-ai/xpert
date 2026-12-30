import { RequestContext } from '@xpert-ai/plugin-sdk'
import { toProjectViewAccess } from './project-view-access'
import {
    GENERAL_PROJECT_TYPE,
    type IXpert,
    type XpertProjectListFilter,
    type XpertProjectTypeRef,
    type TXpertProjectAccessRole
} from '@xpert-ai/contracts'
import { applyWhereToQueryBuilder, PaginationParams } from '@xpert-ai/server-core'
import { Brackets, Repository, SelectQueryBuilder } from 'typeorm'
import { XpertProject } from '../entities/project.entity'
import { ChatConversation } from '../../chat-conversation/conversation.entity'

/** Trusted group scope, supplied by the group service after owner authorization. */
export type GroupProjectAvailability = {
    id: string
    usage: 'independent' | 'reuse'
    projectType: XpertProjectTypeRef
}

export type AvailableProject = XpertProject & {
    myRole: TXpertProjectAccessRole | 'owner'
    canEdit: boolean
    canManage: boolean
}

/** Add classification and literal-text search predicates to an already access-scoped query. */
export function applyProjectListFilter(
    query: SelectQueryBuilder<XpertProject>,
    filter: XpertProjectListFilter,
    directory: 'member' | 'public' = 'member'
) {
    // A workbench-only project is discoverable by name. Hidden fields must not be searchable.
    const detailsVisible = "(project.settings ->> 'publicWorkbenchOnly') IS DISTINCT FROM 'true'"
    if (directory === 'public' && (filter.applicationKey || filter.projectTypeKey || filter.unclassified))
        query.andWhere(detailsVisible)
    if (filter.applicationKey)
        query.andWhere('project.applicationKey = :applicationKey', { applicationKey: filter.applicationKey })
    if (filter.projectTypeKey)
        query.andWhere('project.projectTypeKey = :projectTypeKey', { projectTypeKey: filter.projectTypeKey })
    if (filter.unclassified) query.andWhere('project.applicationKey IS NULL AND project.projectTypeKey IS NULL')
    if (filter.search?.trim()) {
        const description =
            directory === 'public'
                ? `(${detailsVisible} AND project.description ILIKE :projectSearch)`
                : 'project.description ILIKE :projectSearch'
        query.andWhere(`(project.name ILIKE :projectSearch OR ${description})`, {
            projectSearch: `%${filter.search.trim().replace(/[\\%_]/g, '\\$&')}%`
        })
    }
}

/** Page owned or actively joined Projects in the request's tenant and organization. */
export async function findMyProjects(
    repository: Repository<XpertProject>,
    options: Partial<PaginationParams<XpertProject>> = {},
    filter: XpertProjectListFilter = {}
) {
    const user = RequestContext.currentUser()
    const organizationId = RequestContext.getOrganizationId()
    const requestedStatus = !Array.isArray(options?.where) ? options?.where?.status : undefined

    const orderBy = options?.order
        ? Object.keys(options.order).reduce((order, name) => {
              order[`project.${name}`] = options.order[name]
              return order
          }, {})
        : {}

    const query = repository
        .createQueryBuilder('project')
        .leftJoin(
            'project.memberships',
            'membership',
            'membership.userId = :userId AND membership.deletedAt IS NULL AND membership.removedAt IS NULL'
        )
        .where('project.tenantId = :tenantId')
        .andWhere(
            new Brackets((qb) => {
                qb.where('project.ownerId = :userId').orWhere('membership.userId = :userId')
            })
        )
        .orderBy(orderBy)
        .setParameters({
            tenantId: user.tenantId,
            userId: user.id
        })

    if (requestedStatus === 'all') {
        // Explicitly requested by the Project workspace so archived projects
        // can be filtered client-side without changing legacy callers.
    } else if (typeof requestedStatus === 'string' && requestedStatus.length > 0) {
        query.andWhere('project.status = :projectStatus', { projectStatus: requestedStatus })
    } else {
        query.andWhere(
            new Brackets((qb) => {
                qb.where(`project.status <> 'archived'`).orWhere(`project.status IS NULL`)
            })
        )
    }

    if (organizationId) {
        query.andWhere('project.organizationId = :organizationId', { organizationId })
    } else {
        query.andWhere('project.organizationId IS NULL')
    }

    if (options?.where) {
        const where = Array.isArray(options.where)
            ? options.where
            : Object.fromEntries(Object.entries(options.where).filter(([key]) => key !== 'status'))
        if (Array.isArray(where) ? where.length > 0 : Object.keys(where).length > 0) {
            applyWhereToQueryBuilder(query, 'project', where)
        }
    }

    applyProjectListFilter(query, filter)

    if (options?.skip) {
        query.skip(options.skip)
    }
    if (options?.take) {
        query.take(options.take)
    }

    const [projects, total] = await query.getManyAndCount()

    return {
        items: projects,
        total
    }
}

/**
 * Page readable Projects connected to the accessible Assistant's version family.
 * Filter before counting/paging and use a stable recent-first order for incremental UI loading.
 */
function availableProjectQuery(repository: Repository<XpertProject>, xpert: IXpert, input: AvailableProjectQuery) {
    const userId = RequestContext.currentUserId()
    const organizationId = RequestContext.getOrganizationId()
    const query = repository.createQueryBuilder('project')
    const linkedXpertSubquery = query
        .subQuery()
        .select('1')
        .from(XpertProject, 'linkedProject')
        .innerJoin('linkedProject.xperts', 'linkedXpert')
        .where('linkedProject.id = project.id')
        .andWhere('linkedXpert.tenantId = :xpertTenantId', { xpertTenantId: xpert.tenantId })
        .andWhere('linkedXpert.type = :xpertType', { xpertType: xpert.type })
        .andWhere('linkedXpert.slug = :xpertSlug', { xpertSlug: xpert.slug })
    if (xpert.organizationId) {
        linkedXpertSubquery.andWhere('linkedXpert.organizationId = :xpertOrganizationId', {
            xpertOrganizationId: xpert.organizationId
        })
    } else {
        linkedXpertSubquery.andWhere('linkedXpert.organizationId IS NULL')
    }
    if (xpert.workspaceId) {
        linkedXpertSubquery.andWhere('linkedXpert.workspaceId = :xpertWorkspaceId', {
            xpertWorkspaceId: xpert.workspaceId
        })
    } else {
        linkedXpertSubquery.andWhere('linkedXpert.workspaceId IS NULL')
    }
    const linkedXpertExists = linkedXpertSubquery.getQuery()
    query.leftJoin(
        'project.memberships',
        'membership',
        [
            'membership.userId = :userId',
            'membership.tenantId = project.tenantId',
            'membership.organizationId IS NOT DISTINCT FROM project.organizationId',
            'membership.removedAt IS NULL AND membership.deletedAt IS NULL'
        ].join(' AND '),
        { userId }
    )
    const membershipCondition =
        input.manageableOnly || input.group ? "membership.role = 'manager'" : 'membership.id IS NOT NULL'
    query
        .where('project.tenantId = :tenantId', { tenantId: RequestContext.currentTenantId() })
        .andWhere(`EXISTS ${linkedXpertExists}`)
        .andWhere(`(project.ownerId = :userId OR ${membershipCondition})`)
    if (organizationId) query.andWhere('project.organizationId = :organizationId', { organizationId })
    else query.andWhere('project.organizationId IS NULL')
    if (input.status && input.status !== 'all') query.andWhere('project.status = :status', { status: input.status })
    if (input.manageableOnly || !input.status) query.andWhere("project.status IS DISTINCT FROM 'archived'")
    applyProjectListFilter(query, input.filter ?? {})
    if (input.group) {
        const { id, usage, projectType } = input.group
        const otherGroup = query
            .subQuery()
            .select('1')
            .from(ChatConversation, 'otherGroup')
            .where('otherGroup.projectId = project.id')
            .andWhere('otherGroup.tenantId = project.tenantId')
            .andWhere('otherGroup.organizationId IS NOT DISTINCT FROM project.organizationId')
            .andWhere("otherGroup.purpose = 'group'")
            .andWhere('otherGroup.id <> :selectionGroupId', { selectionGroupId: id })
        query.andWhere(`${usage === 'reuse' ? '' : 'NOT '}EXISTS ${otherGroup.getQuery()}`)
        query.andWhere(
            new Brackets((qb) => {
                qb.where(
                    '(project.applicationKey = :groupApplicationKey AND project.projectTypeKey = :groupProjectTypeKey)',
                    {
                        groupApplicationKey: projectType.applicationKey,
                        groupProjectTypeKey: projectType.projectTypeKey
                    }
                )
                if (
                    projectType.applicationKey === GENERAL_PROJECT_TYPE.applicationKey &&
                    projectType.projectTypeKey === GENERAL_PROJECT_TYPE.projectTypeKey
                )
                    qb.orWhere('(project.applicationKey IS NULL AND project.projectTypeKey IS NULL)')
            })
        )
    }
    return query
}

export interface AvailableProjectQuery {
    xpertId: string
    filter?: XpertProjectListFilter
    manageableOnly?: boolean
    status?: 'active' | 'archived' | 'all'
    skip?: number
    take?: number
    group?: GroupProjectAvailability
}

export async function findAvailableProjects(
    repository: Repository<XpertProject>,
    xpert: IXpert,
    input: AvailableProjectQuery
): Promise<{ items: AvailableProject[]; total: number }> {
    const query = availableProjectQuery(repository, xpert, input)
    query.leftJoin('project.createdBy', 'creator', 'creator.tenantId = project.tenantId')
    query.addSelect(['creator.id', 'creator.firstName', 'creator.lastName', 'creator.username', 'creator.imageUrl'])
    query.addSelect(['membership.id', 'membership.role'])
    query.orderBy({ 'project.updatedAt': 'DESC', 'project.id': 'DESC' })
    query.skip(Math.max(input.skip ?? 0, 0)).take(Math.min(Math.max(input.take ?? 25, 1), 100))
    const [projects, total] = await query.getManyAndCount()
    const userId = RequestContext.currentUserId()
    const items = projects.map((project) => {
        const role = project.ownerId === userId ? 'owner' : project.memberships?.[0]?.role
        if (!role) throw new Error('Missing scoped Project membership')
        const myRole = role as AvailableProject['myRole']
        const { canEdit, canManage } = toProjectViewAccess(myRole, project.status)
        // The joined membership is an internal projection, not a list of Project members.
        delete project.memberships
        return Object.assign(project, { myRole, canEdit, canManage })
    })
    return { items, total }
}

/** Link resolution, directory reads and runtime authorization must agree on the exact published Assistant. */
export function publicAssistantProjectQuery(
    repository: Repository<XpertProject>,
    { tenantId, organizationId, assistantId }: { tenantId: string; organizationId: string; assistantId: string }
) {
    return repository
        .createQueryBuilder('project')
        .innerJoin('project.xperts', 'linkedXpert', 'linkedXpert.id = :assistantId', { assistantId })
        .where('project.tenantId = :tenantId', { tenantId })
        .andWhere('project.organizationId = :organizationId', { organizationId })
        .andWhere('project.isPublic = :isPublic', { isPublic: true })
        .andWhere("project.status = 'active'")
}

export async function findPublicAssistantProjects(
    repository: Repository<XpertProject>,
    xpert: IXpert,
    input: Pick<AvailableProjectQuery, 'filter' | 'skip' | 'take'>
) {
    const tenantId = RequestContext.currentTenantId()
    const organizationId = RequestContext.getOrganizationId()
    if (!tenantId || !organizationId) return { items: [], total: 0 }

    const query = publicAssistantProjectQuery(repository, { tenantId, organizationId, assistantId: xpert.id })
        .select([
            'project.id',
            'project.name',
            'project.settings',
            'project.description',
            'project.avatar',
            'project.applicationKey',
            'project.projectTypeKey',
            'project.projectTypeSnapshot',
            'project.updatedAt'
        ])
        .orderBy({ 'project.updatedAt': 'DESC', 'project.id': 'DESC' })

    applyProjectListFilter(query, input.filter ?? {}, 'public')
    query.skip(Math.max(input.skip ?? 0, 0)).take(Math.min(Math.max(input.take ?? 25, 1), 100))
    const [projects, total] = await query.getManyAndCount()
    const items = projects.map(
        ({
            id,
            name,
            settings,
            description,
            avatar,
            applicationKey,
            projectTypeKey,
            projectTypeSnapshot,
            updatedAt
        }) =>
            settings?.publicWorkbenchOnly === true
                ? { id, name }
                : { id, name, description, avatar, applicationKey, projectTypeKey, projectTypeSnapshot, updatedAt }
    )
    return { items, total }
}

/** Type choices cover the entire readable directory, including types whose plugin has since been removed. */
export function findAvailableProjectTypes(
    repository: Repository<XpertProject>,
    xpert: IXpert,
    manageableOnly?: boolean
) {
    return availableProjectQuery(repository, xpert, { xpertId: xpert.id, manageableOnly, status: 'all' })
        .select('project.applicationKey', 'applicationKey')
        .addSelect('project.projectTypeKey', 'projectTypeKey')
        .addSelect('project.projectTypeSnapshot', 'snapshot')
        .distinctOn(['project.applicationKey', 'project.projectTypeKey'])
        .orderBy({
            'project.applicationKey': 'ASC',
            'project.projectTypeKey': 'ASC',
            'project.updatedAt': 'DESC',
            'project.id': 'DESC'
        })
        .getRawMany<{
            applicationKey: string | null
            projectTypeKey: string | null
            snapshot: XpertProject['projectTypeSnapshot']
        }>()
}
