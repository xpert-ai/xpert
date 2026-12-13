import { loadPublishedXpertCatalog } from './published-xpert-catalog'
import { executePublishedXpertQuery } from './published-xpert-query'
import { assistantPrincipalPredicate, isSameXpertFamily } from '../shared/index'
import { businessAreaAccessSql } from '@xpert-ai/server-core'
import { publishedAgentDelegation } from '../published-agent/with-published-agent'
import { activeSharingMemberSql, validSharingGroupSql } from '../sharing/sharing-policy'
import {
    IApiPrincipal,
    PermissionsEnum,
    IXpert,
    isTenantSharedXpertWorkspace,
    SecretTokenBindingType,
    UserType
} from '@xpert-ai/contracts'
import { ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { uniq } from 'lodash'
import { Brackets, FindOneOptions, FindOptionsRelations, IsNull, Not, Repository, SelectQueryBuilder } from 'typeorm'
import { Xpert } from '../xpert.entity'
import { RequestContext, type OrganizationRuntimeActor } from '@xpert-ai/plugin-sdk'
import { assistantRuntimeCredential, UserOrganization } from '@xpert-ai/server-core'
import { applyAssistantRuntimeCredential } from '../shared/assistant-runtime-compatibility'
import { t } from 'i18next'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { applyDataXpertGroupAudience } from './data-xpert-group-audience'
import { applyAppPlatformPublishedFilter } from '../shared/published-app-platform-filter'

const TENANT_SHARED_WORKSPACE_FILTER = `COALESCE((workspace.settings)::jsonb -> 'access' ->> 'visibility', 'private') = 'tenant-shared'`

type PublishedXpertQueryOptions = {
    where?: Partial<Pick<Xpert, 'id' | 'slug' | 'workspaceId' | 'type' | 'latest' | 'version'>> & {
        organizationId?: string | null
    }
    relations?: string[]
    search?: string
    order?: Record<string, 'ASC' | 'DESC' | 'asc' | 'desc'>
    take?: number
    skip?: number
    excludeIds?: string[]
}

@Injectable()
export class PublishedXpertAccessService {
    constructor(
        @InjectRepository(Xpert)
        private readonly repository: Repository<Xpert>,
        @Optional()
        private readonly workspaceAccessService?: XpertWorkspaceAccessService
    ) {}

    private currentTenantId() {
        const tenantId = RequestContext.currentTenantId()
        if (!tenantId) {
            throw new ForbiddenException('Tenant context is required to access published assistants.')
        }
        return tenantId
    }

    private currentAccessUserId() {
        const userId = RequestContext.currentUserId()
        if (!userId) {
            throw new ForbiddenException('User context is required to access published assistants.')
        }
        const principal = this.currentApiPrincipal()
        const usesApiKey =
            principal?.principalType === 'api_key' ||
            (principal?.principalType === 'client_secret' &&
                principal.clientSecretBindingType === SecretTokenBindingType.API_KEY)
        if (
            usesApiKey &&
            principal.type === UserType.COMMUNICATION &&
            principal.apiKeyUserId === userId &&
            principal.apiKey?.userId === userId &&
            principal.tenantId === this.currentTenantId() &&
            principal.apiKey.tenantId === principal.tenantId &&
            !principal.requestedUserId
        ) {
            // Inherit authorization only; execution and file ownership keep the technical user id.
            return principal.ownerUserId?.trim() || userId
        }
        return userId
    }

    private currentApiPrincipal() {
        return RequestContext.currentApiPrincipal()
    }

    private currentWorkspaceApiKeyWorkspaceId() {
        const scope = this.currentApiPrincipal()?.resourceScope
        if (scope?.kind !== 'workspace') {
            return null
        }

        const workspaceId = scope.workspaceId.trim()
        return workspaceId || null
    }

    private currentPublicXpertId() {
        const apiPrincipal = this.currentApiPrincipal() as IApiPrincipal | null
        if (
            apiPrincipal?.principalType !== 'client_secret' ||
            apiPrincipal.clientSecretBindingType !== SecretTokenBindingType.PUBLIC_XPERT
        ) {
            return null
        }

        const scope = apiPrincipal.resourceScope
        if (scope?.kind !== 'assistant' || !scope.xpertId.trim()) {
            throw new ForbiddenException('Public assistant session is not bound to an assistant.')
        }

        return scope.xpertId.trim()
    }

    /**
     * Return the assistant audience carried by a delegated user client secret.
     * The short-lived secret is minted only after ordinary Assistant access or
     * Project membership plus an exact Project-Assistant binding is verified.
     * Requests authenticated by it are therefore limited to this one audience
     * and must not repeat catalog visibility checks that Project delegation is
     * intentionally allowed to bypass.
     */
    private currentUserXpertId() {
        const apiPrincipal = this.currentApiPrincipal() as IApiPrincipal | null
        if (
            apiPrincipal?.principalType !== 'client_secret' ||
            apiPrincipal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT
        ) {
            return null
        }

        const scope = apiPrincipal.resourceScope
        if (scope?.kind !== 'assistant' || !scope.xpertId.trim()) {
            throw new ForbiddenException('User assistant session is not bound to an assistant.')
        }

        return scope.xpertId.trim()
    }

    private currentEnterpriseXpertScope() {
        const apiPrincipal = this.currentApiPrincipal() as IApiPrincipal | null
        if (
            apiPrincipal?.principalType !== 'client_secret' ||
            apiPrincipal.clientSecretBindingType !== SecretTokenBindingType.ENTERPRISE_XPERT
        ) {
            return null
        }

        const scope = apiPrincipal.resourceScope
        if (scope?.kind !== 'assistant' || !scope.xpertId.trim()) {
            throw new ForbiddenException(t('server-ai:Error.EnterpriseAssistantBindingRequired'))
        }

        const platform = apiPrincipal.enterpriseH5Scope?.platform
        const integrationId = apiPrincipal.enterpriseH5Scope?.integrationId?.trim()
        if (!platform || !integrationId) {
            throw new ForbiddenException(t('server-ai:Error.EnterpriseAssistantBindingRequired'))
        }

        return {
            xpertId: scope.xpertId.trim(),
            platform,
            integrationId
        }
    }

    private currentRequestedUserId() {
        const apiPrincipal = this.currentApiPrincipal() as IApiPrincipal | null
        const userId = apiPrincipal?.requestedUserId?.trim()
        return userId || null
    }

    private currentOrganizationId() {
        const apiPrincipal = this.currentApiPrincipal() as IApiPrincipal | null
        const organizationId = apiPrincipal?.requestedOrganizationId ?? RequestContext.getOrganizationId()
        if (!organizationId) {
            throw new ForbiddenException('Organization context is required to access published assistants.')
        }
        return organizationId
    }

    private applyPublishedFilters(qb: SelectQueryBuilder<Xpert>, where: PublishedXpertQueryOptions['where']) {
        if (!where) {
            return qb
        }

        if (where.id) {
            qb.andWhere('xpert.id = :id', { id: where.id })
        }
        if (where.slug) {
            qb.andWhere('xpert.slug = :slug', { slug: where.slug })
        }
        if (where.workspaceId) {
            qb.andWhere('xpert.workspaceId = :workspaceId', { workspaceId: where.workspaceId })
        }
        if (where.type) {
            qb.andWhere('xpert.type = :type', { type: where.type })
        }
        if (where.latest != null) {
            qb.andWhere('xpert.latest = :latest', { latest: where.latest })
        }
        if (where.version != null) {
            qb.andWhere('xpert.version = :version', { version: where.version })
        }
        if (where.organizationId === null) {
            qb.andWhere('xpert.organizationId IS NULL')
        } else if (where.organizationId) {
            qb.andWhere('xpert.organizationId = :whereOrganizationId', {
                whereOrganizationId: where.organizationId
            })
        }

        return qb
    }

    private applySearchFilter(qb: SelectQueryBuilder<Xpert>, search?: string) {
        const term = search?.trim().toLowerCase()
        if (!term) {
            return qb
        }

        qb.andWhere(
            new Brackets((searchQb) => {
                searchQb
                    .where('LOWER(xpert.name) LIKE :search', { search: `%${term}%` })
                    .orWhere('LOWER(xpert.title) LIKE :search', { search: `%${term}%` })
                    .orWhere('LOWER(xpert.titleCN) LIKE :search', { search: `%${term}%` })
                    .orWhere('LOWER(xpert.slug) LIKE :search', { search: `%${term}%` })
                    .orWhere('LOWER(xpert.description) LIKE :search', { search: `%${term}%` })
            })
        )

        return qb
    }

    private buildWorkspaceBoundQuery(workspaceId: string, options?: PublishedXpertQueryOptions) {
        const tenantId = this.currentTenantId()
        const qb = this.repository
            .createQueryBuilder('xpert')
            .where('xpert.tenantId = :tenantId', {
                tenantId
            })
            .andWhere('xpert.publishAt IS NOT NULL')
            .andWhere('xpert.workspaceId = :workspaceId', {
                workspaceId
            })

        this.applyBoundGroupAudience(qb)
        this.applyPublishedFilters(qb, options?.where)
        this.applySearchFilter(qb, options?.search)

        if (options?.order) {
            Object.entries(options.order).forEach(([name, direction]) => {
                qb.addOrderBy(`xpert.${name}`, direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC')
            })
        }
        if (options?.take != null) {
            qb.take(options.take)
        }
        if (options?.skip != null) {
            qb.skip(options.skip)
        }

        return qb
    }

    private buildPublicXpertBoundQuery(publicXpertId: string, options?: PublishedXpertQueryOptions) {
        const tenantId = this.currentTenantId()
        const qb = this.repository
            .createQueryBuilder('xpert')
            .where('xpert.tenantId = :tenantId', {
                tenantId
            })
            .andWhere('xpert.publishAt IS NOT NULL')
            .andWhere('xpert.id = :publicXpertId', {
                publicXpertId
            })

        this.applyBoundGroupAudience(qb, true)
        this.applyPublicChatAppFilter(qb)
        this.applyPublishedFilters(qb, options?.where)
        this.applySearchFilter(qb, options?.search)

        if (options?.order) {
            Object.entries(options.order).forEach(([name, direction]) => {
                qb.addOrderBy(`xpert.${name}`, direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC')
            })
        }
        if (options?.take != null) {
            qb.take(options.take)
        }
        if (options?.skip != null) {
            qb.skip(options.skip)
        }

        return qb
    }

    private applyPublicChatAppFilter(qb: SelectQueryBuilder<Xpert>) {
        return qb
            .andWhere(`COALESCE((xpert.app)::jsonb ->> 'enabled', 'false') = 'true'`)
            .andWhere(`COALESCE((xpert.app)::jsonb ->> 'public', 'false') = 'true'`)
    }

    private assertPublicChatAppXpert(xpert: Xpert) {
        if (
            !xpert.app?.enabled ||
            !xpert.app.public ||
            xpert.latest !== true ||
            xpert.active === false ||
            !xpert.publishAt ||
            xpert.deletedAt ||
            (xpert.organizationId ?? null) !== (this.currentApiPrincipal()?.requestedOrganizationId ?? null)
        ) {
            throw new ForbiddenException('You do not have access to this assistant.')
        }
    }

    private buildEnterpriseXpertBoundQuery(
        enterpriseScope: NonNullable<ReturnType<PublishedXpertAccessService['currentEnterpriseXpertScope']>>,
        options?: PublishedXpertQueryOptions
    ) {
        const tenantId = this.currentTenantId()
        const organizationId = this.currentOrganizationId()
        const qb = this.repository
            .createQueryBuilder('xpert')
            .where('xpert.tenantId = :tenantId', { tenantId })
            .andWhere('xpert.organizationId = :organizationId', { organizationId })
            .andWhere('xpert.publishAt IS NOT NULL')
            .andWhere('xpert.id = :enterpriseXpertId', { enterpriseXpertId: enterpriseScope.xpertId })

        this.applyBoundGroupAudience(qb)
        this.applyEnterpriseChatAppFilter(qb, enterpriseScope)
        this.applyPublishedFilters(qb, options?.where)
        this.applySearchFilter(qb, options?.search)

        if (options?.order) {
            Object.entries(options.order).forEach(([name, direction]) => {
                qb.addOrderBy(`xpert.${name}`, direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC')
            })
        }
        if (options?.take != null) {
            qb.take(options.take)
        }
        if (options?.skip != null) {
            qb.skip(options.skip)
        }

        return qb
    }

    private applyEnterpriseChatAppFilter(
        qb: SelectQueryBuilder<Xpert>,
        scope: NonNullable<ReturnType<PublishedXpertAccessService['currentEnterpriseXpertScope']>>
    ) {
        return qb
            .andWhere(`COALESCE((xpert.app)::jsonb ->> 'enabled', 'false') = 'true'`)
            .andWhere(
                `COALESCE(jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :enterpriseH5Platform, 'enabled'), 'false') = 'true'`,
                { enterpriseH5Platform: scope.platform }
            )
            .andWhere(
                `jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :enterpriseH5Platform, 'integrationId') = :enterpriseH5IntegrationId`,
                {
                    enterpriseH5Platform: scope.platform,
                    enterpriseH5IntegrationId: scope.integrationId
                }
            )
    }

    private assertEnterpriseChatAppXpert(xpert: Xpert) {
        const organizationId = this.currentOrganizationId()
        const enterpriseScope = this.currentEnterpriseXpertScope()
        const channel = enterpriseScope ? xpert.app?.channels?.[enterpriseScope.platform] : null
        if (
            !enterpriseScope ||
            !xpert.app?.enabled ||
            !channel?.enabled ||
            channel.integrationId !== enterpriseScope.integrationId ||
            !xpert.organizationId ||
            xpert.organizationId !== organizationId
        ) {
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        }
    }

    private buildAccessibleQuery(
        options?: PublishedXpertQueryOptions,
        resourceParentId?: string,
        actor?: OrganizationRuntimeActor
    ) {
        const credential = actor || resourceParentId ? null : assistantRuntimeCredential(RequestContext.currentUser())
        if (credential) {
            const query = applyAssistantRuntimeCredential(this.repository.createQueryBuilder('xpert'), credential)
            if (credential.allowed) {
                applyDataXpertGroupAudience(
                    query,
                    credential.tenantId,
                    credential.organizationId ?? RequestContext.getOrganizationId(),
                    credential.ownerUserId,
                    false
                )
            }
            this.applyPublishedFilters(query, options?.where)
            this.applySearchFilter(query, options?.search)
            Object.entries(options?.order ?? {}).forEach(([field, direction]) =>
                query.addOrderBy(`xpert.${field}`, direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC')
            )
            return query
        }
        const publicXpertId = actor ? null : this.currentPublicXpertId()
        if (publicXpertId) {
            return this.buildPublicXpertBoundQuery(publicXpertId, options)
        }

        const enterpriseScope = actor ? null : this.currentEnterpriseXpertScope()
        if (enterpriseScope && !resourceParentId) {
            return this.buildEnterpriseXpertBoundQuery(enterpriseScope, options)
        }

        const workspaceId = actor ? null : this.currentWorkspaceApiKeyWorkspaceId()
        if (workspaceId && !this.currentRequestedUserId()) {
            return this.buildWorkspaceBoundQuery(workspaceId, options)
        }

        const tenantId = actor?.tenantId ?? this.currentTenantId()
        const organizationId = actor?.organizationId ?? this.currentOrganizationId()
        const userId = actor?.userId ?? this.currentAccessUserId()
        const userXpertId = actor || resourceParentId ? null : this.currentUserXpertId()
        const canManageAreas =
            !actor &&
            userId === RequestContext.currentUserId() &&
            RequestContext.hasPermission(PermissionsEnum.BUSINESS_AREA_MANAGE)
        const domainAccess = businessAreaAccessSql(
            'xpert."businessAreaId"',
            ':tenantId',
            ':organizationId',
            ':userId',
            'view',
            canManageAreas
        )
        const qb = this.repository
            .createQueryBuilder('xpert')
            .leftJoin('xpert.workspace', 'workspace')
            .leftJoin('workspace.members', 'workspaceMember', 'workspaceMember.id = :userId', {
                userId
            })
            .leftJoin(
                'xpert.userGroups',
                'userGroup',
                `userGroup.tenantId = :tenantId AND userGroup.organizationId = :organizationId AND ${validSharingGroupSql('userGroup', 'xpert')}`,
                {
                    tenantId,
                    organizationId
                }
            )
            .leftJoin('userGroup.members', 'member', 'member.id = :userId', {
                userId
            })
            .where('xpert.tenantId = :tenantId', {
                tenantId
            })
            .andWhere('xpert.publishAt IS NOT NULL')

        if (userXpertId) {
            qb.andWhere('xpert.id = :userXpertId', { userXpertId })
        }

        if (workspaceId) {
            qb.andWhere('xpert.workspaceId = :workspaceApiKeyWorkspaceId', {
                workspaceApiKeyWorkspaceId: workspaceId
            })
        }

        qb.andWhere(
            new Brackets((scopeQb) => {
                scopeQb
                    .where('xpert.organizationId = :organizationId', {
                        organizationId
                    })
                    .orWhere(
                        new Brackets((tenantScopeQb) => {
                            tenantScopeQb
                                .where('xpert.organizationId IS NULL')
                                .andWhere('workspace.id IS NOT NULL')
                                .andWhere(TENANT_SHARED_WORKSPACE_FILTER)
                        })
                    )
            })
        ).andWhere(
            new Brackets((accessQb) => {
                accessQb
                    .where(assistantPrincipalPredicate('xpert'))
                    .orWhere(domainAccess)
                    .orWhere('xpert.createdById = :userId', { userId })
                    .orWhere('workspace.ownerId = :userId', { userId })
                    .orWhere('workspaceMember.id = :userId', { userId })
                    .orWhere(
                        `member.id = :userId AND ${activeSharingMemberSql(':userId', ':tenantId', ':organizationId')}`,
                        { userId }
                    )
                    .orWhere(
                        new Brackets((organizationSharedQb) => {
                            organizationSharedQb
                                .where('workspace.tenantId = :tenantId', { tenantId })
                                .andWhere('workspace.organizationId = :organizationId', { organizationId })
                                .andWhere(
                                    `COALESCE((workspace.settings)::jsonb -> 'access' ->> 'visibility', 'private') = 'organization-shared'`
                                )
                                .andWhere("(workspace.status IS NULL OR workspace.status <> 'archived')")
                        })
                    )
                    .orWhere(
                        new Brackets((tenantSharedQb) => {
                            tenantSharedQb
                                .where('xpert.organizationId IS NULL')
                                .andWhere(TENANT_SHARED_WORKSPACE_FILTER)
                        })
                    )
            })
        )

        // Workspace membership and creator status alone do not bypass an assigned domain.
        // Existing exact-resource shares remain independent sources of consumption access.
        qb.andWhere(
            new Brackets((domainQb) =>
                domainQb
                    .where('xpert.businessAreaId IS NULL')
                    .orWhere(domainAccess)
                    .orWhere(assistantPrincipalPredicate('xpert'))
                    .orWhere(
                        `member.id = :userId AND ${activeSharingMemberSql(':userId', ':tenantId', ':organizationId')}`
                    )
            )
        )
        qb.andWhere(`(NOT ${assistantPrincipalPredicate('xpert', false)} OR ${assistantPrincipalPredicate('xpert')})`)
        applyDataXpertGroupAudience(qb, tenantId, organizationId, userId, canManageAreas)
        applyAppPlatformPublishedFilter(qb, tenantId, organizationId, userId, resourceParentId)
        this.applyPublishedFilters(qb, options?.where)
        this.applySearchFilter(qb, options?.search)

        if (options?.order) {
            Object.entries(options.order).forEach(([name, direction]) => {
                qb.addOrderBy(`xpert.${name}`, direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC')
            })
        }
        if (options?.take != null) {
            qb.take(options.take)
        }
        if (options?.skip != null) {
            qb.skip(options.skip)
        }

        return qb
    }

    private loadByIds(ids: string[], relations?: FindOneOptions<Xpert>['relations'], summary = false) {
        return loadPublishedXpertCatalog(this.repository, ids, relations, this.workspaceAccessService, summary)
    }

    private normalizeRelations(relations?: FindOneOptions<Xpert>['relations']) {
        if (Array.isArray(relations)) {
            return uniq([...relations, 'workspace', 'workspace.members', 'userGroups'])
        }

        const normalizedRelations = (relations ?? {}) as FindOptionsRelations<Xpert>
        const workspaceRelations =
            normalizedRelations.workspace && typeof normalizedRelations.workspace === 'object'
                ? normalizedRelations.workspace
                : {}

        return {
            ...normalizedRelations,
            workspace: {
                ...workspaceRelations,
                members: true
            },
            userGroups: true
        }
    }

    async getPublishedXpertInTenant(id: string, options?: Omit<FindOneOptions<Xpert>, 'where'>) {
        const tenantId = this.currentTenantId()
        const xpert = await this.repository.findOne({
            ...(options ?? {}),
            where: {
                id,
                tenantId,
                publishAt: Not(IsNull())
            },
            relations: this.normalizeRelations(options?.relations),
            relationLoadStrategy: 'query'
        })

        if (!xpert) {
            throw new NotFoundException('The requested record was not found')
        }

        return xpert
    }

    private applyBoundGroupAudience(query: SelectQueryBuilder<Xpert>, anonymous = false) {
        const organizationId = this.currentApiPrincipal()?.requestedOrganizationId ?? RequestContext.getOrganizationId()
        const userId = !anonymous && RequestContext.currentUserId() ? this.currentAccessUserId() : null
        applyDataXpertGroupAudience(
            query,
            this.currentTenantId(),
            organizationId,
            userId,
            !!userId &&
                userId === RequestContext.currentUserId() &&
                RequestContext.hasPermission(PermissionsEnum.BUSINESS_AREA_MANAGE)
        )
    }

    private async assertBoundGroupAudience(id: string, xpert: Xpert, partial: boolean, anonymous = false) {
        if (!partial && xpert.options?.dataXpert?.managedBy !== 'data-xpert') return
        const query = this.repository.createQueryBuilder('xpert').where('xpert.id = :id', { id })
        this.applyBoundGroupAudience(query, anonymous)
        if (!(await this.countAccess(query)))
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
    }

    async accessiblePublishedIds(ids: string[]): Promise<Set<string>> {
        if (!ids.length) return new Set()
        const query = this.buildAccessibleQuery()
            .andWhere('xpert.id IN (:...cardIds)', { cardIds: ids })
            .select('xpert.id', 'id')
            .distinct(true)
        const rows = await executePublishedXpertQuery(this.repository, query, (scoped) =>
            scoped.getRawMany<{ id: string }>()
        )
        return new Set(rows.map((row) => row.id))
    }

    async countAccessiblePublishedXperts(where?: PublishedXpertQueryOptions['where'], search?: string) {
        const query = this.buildAccessibleQuery({ where, search })
            .andWhere('xpert.active = true')
            .select('xpert.id')
            .distinct(true)
        return this.countAccess(query)
    }

    private countAccess(query: SelectQueryBuilder<Xpert>) {
        return executePublishedXpertQuery(this.repository, query, (scoped) => scoped.getCount())
    }

    async findAccessiblePublishedXperts(options?: PublishedXpertQueryOptions) {
        return this.readCatalogPage(this.catalogQuery(options), options)
    }

    async findAccessiblePublishedCatalog(options?: PublishedXpertQueryOptions) {
        return this.readCatalogPage(this.catalogQuery(options), options, true)
    }

    private catalogQuery(options?: PublishedXpertQueryOptions, parentId?: string) {
        const query = this.buildAccessibleQuery(options, parentId)
            .andWhere('xpert.active = true')
            .select('xpert.id', 'id')
            .distinct(true)
        if (options?.excludeIds?.length) {
            query.andWhere('xpert.id NOT IN (:...excludedIds)', { excludedIds: options.excludeIds })
        }
        return query
    }

    private async readCatalogPage(
        query: SelectQueryBuilder<Xpert>,
        options?: PublishedXpertQueryOptions,
        summary = false
    ) {
        Object.keys(options?.order ?? {}).forEach((name) => {
            query.addSelect(`xpert.${name}`, `order_${name}`)
        })

        // Raw ID queries do not apply TypeORM's entity pagination when joins are present.
        // DISTINCT precedes LIMIT, so multiple access grants cannot consume page slots.
        if (!options?.order?.id) query.addOrderBy('xpert.id', 'ASC')
        query.limit(options?.take).offset(options?.skip)
        const rows = await executePublishedXpertQuery(this.repository, query, (scoped) =>
            scoped.getRawMany<{ id: string }>()
        )

        return this.loadByIds(
            rows.map((row) => row.id),
            this.normalizeRelations(options?.relations),
            summary
        )
    }

    async getAccessiblePublishedXpertFamilyIds(id: string) {
        const xpert = await this.getAccessiblePublishedXpert(id)
        const family = await this.repository.find({
            select: { id: true },
            where: {
                tenantId: xpert.tenantId,
                organizationId: xpert.organizationId ?? IsNull(),
                workspaceId: xpert.workspaceId ?? IsNull(),
                type: xpert.type,
                slug: xpert.slug,
                publishAt: Not(IsNull())
            }
        })

        return uniq([xpert.id, ...family.map((item) => item.id)])
    }

    async isPublishedXpertInFamily(candidateId: string, xpert: IXpert) {
        if (candidateId === xpert.id) return true

        const candidate = await this.repository.findOne({
            select: {
                id: true,
                tenantId: true,
                organizationId: true,
                workspaceId: true,
                type: true,
                slug: true
            },
            where: {
                id: candidateId,
                tenantId: xpert.tenantId,
                publishAt: Not(IsNull())
            }
        })

        return !!candidate && isSameXpertFamily(candidate, xpert)
    }

    /** Internal delegation only: validate the token audience through its parent, then check the actor's resource access. */
    async findAccessiblePublishedResources(parentId: string, options?: PublishedXpertQueryOptions) {
        await this.assertResourceParent(parentId)
        return this.readCatalogPage(this.catalogQuery(options, parentId), options)
    }

    async pageAccessiblePublishedResources(options: PublishedXpertQueryOptions, parentId?: string) {
        if (parentId !== undefined) await this.assertResourceParent(parentId)
        const query = this.catalogQuery(options, parentId)
        // The repository can belong to a caller's transaction; do not overlap savepoints.
        const total = await this.countAccess(query.clone())
        const items = await this.readCatalogPage(query, options)
        return { items, total }
    }

    private async assertResourceParent(parentId: string) {
        await this.getAccessiblePublishedXpert(parentId)
        if (this.currentPublicXpertId()) throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
    }

    async getAccessiblePublishedResource(id: string, parentId: string) {
        await this.assertResourceParent(parentId)
        const count = await this.countAccess(this.buildAccessibleQuery({ where: { id } }, parentId))
        if (!count) throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        return this.getPublishedXpertInTenant(id, { relations: ['agent'] })
    }

    /** Reuses the human catalog policy for persisted jobs and collaboration recipients.
     * actor is a server-authenticated identity, never a request body. Ambient tokens
     * and the sender's RequestContext must not grant a different recipient access.
     */
    async getAccessiblePublishedXpertForActor(id: string, actor: OrganizationRuntimeActor) {
        if (!actor.tenantId || !actor.organizationId || !actor.userId) {
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        }
        // Explicit actors may outlive their organization membership (jobs and collaboration
        // recipients). Check it in the same ACL query, without resolving content groups.
        const query = this.buildAccessibleQuery({ where: { id } }, undefined, actor)
            .leftJoin(
                UserOrganization,
                'actorMembership',
                '(actorMembership.tenantId = :tenantId AND actorMembership.organizationId = :organizationId AND actorMembership.userId = :userId AND actorMembership.isActive = :actorMembershipActive)',
                { actorMembershipActive: true }
            )
            .andWhere(`(actorMembership.id IS NOT NULL OR ${assistantPrincipalPredicate('xpert')})`)
        const count = await this.countAccess(query)
        if (!count) throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        const xpert = await this.repository.findOne({
            where: { id, tenantId: actor.tenantId, publishAt: Not(IsNull()) },
            relations: ['agent']
        })
        if (!xpert) throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        return xpert
    }

    async getAccessiblePublishedXpert(id: string, options?: Omit<FindOneOptions<Xpert>, 'where'>): Promise<Xpert> {
        const publicXpertId = this.currentPublicXpertId()
        if (publicXpertId) {
            if (publicXpertId !== id) {
                throw new ForbiddenException('You do not have access to this assistant.')
            }

            const xpert = await this.getPublishedXpertInTenant(id, options)
            this.assertPublicChatAppXpert(xpert)
            await this.assertBoundGroupAudience(id, xpert, !!options?.select, true)
            // Public runs and Views share a visitor-owned volume, never the existing shared file root.
            // This is an in-memory runtime projection; the published configuration is unchanged.
            return { ...xpert, workspaceDataScope: 'user' }
        }

        const enterpriseScope = this.currentEnterpriseXpertScope()
        if (enterpriseScope) {
            if (enterpriseScope.xpertId !== id) {
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
            }

            const xpert = await this.getPublishedXpertInTenant(id, options)
            this.assertEnterpriseChatAppXpert(xpert)
            await this.assertBoundGroupAudience(id, xpert, !!options?.select)
            return xpert
        }

        const userXpertId = this.currentUserXpertId()
        const credential = assistantRuntimeCredential(RequestContext.currentUser())
        const delegated = publishedAgentDelegation()
        if (delegated?.xpertId === id && delegated.requesterXpertId !== id) {
            // Internal delegation also applies to authenticated web/background runs.
            // It never broadens a client secret's original Assistant audience.
            if (userXpertId && delegated.requesterXpertId !== userXpertId) {
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
            }
            if (credential && (!credential.allowed || credential.assistantId !== delegated.requesterXpertId)) {
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
            }
            await this.getAccessiblePublishedResource(id, delegated.requesterXpertId)
            return this.getPublishedXpertInTenant(id, options)
        }
        // Enforce the token audience before loading the requested assistant so
        // a USER_XPERT secret cannot be replayed against another Xpert id.
        if (userXpertId && userXpertId !== id) {
            throw new ForbiddenException('You do not have access to this assistant.')
        }

        if (credential) {
            if (
                !credential.allowed ||
                credential.assistantId !== id ||
                !(await this.countAccess(this.buildAccessibleQuery({ where: { id } })))
            ) {
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
            }
            return this.getPublishedXpertInTenant(id, options)
        }
        const xpert = await this.getPublishedXpertInTenant(id, options)
        if (userXpertId) {
            const source = this.currentApiPrincipal()?.grantSource
            if (RequestContext.currentUser()?.type === UserType.USER && (!source || source.kind === 'assistant')) {
                return this.assertCurrentUserAccess(id, xpert)
            }
            // Project/conversation provenance is revalidated by ApiKeyOrClientSecretAuthGuard.
            // Apply delivery restrictions without substituting catalog access for that grant.
            const query = this.repository
                .createQueryBuilder('xpert')
                .where('xpert.id = :id AND xpert.tenantId = :tenantId', { id, tenantId: xpert.tenantId })
                .andWhere('xpert.publishAt IS NOT NULL')
            this.applyBoundGroupAudience(query)
            applyAppPlatformPublishedFilter(query, xpert.tenantId, xpert.organizationId, this.currentAccessUserId())
            if (!(await this.countAccess(query)))
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
            // SecretTokenStrategy restores the issuing user and the immutable
            // tenant/organization scope. Matching the exact token audience is
            // the capability grant used by ChatKit metadata and runtime reads.
            return xpert
        }
        const workspaceId = this.currentWorkspaceApiKeyWorkspaceId()

        if (workspaceId) {
            if (xpert.workspaceId !== workspaceId) {
                throw new ForbiddenException('You do not have access to this assistant.')
            }
            if (!this.currentRequestedUserId()) {
                await this.assertBoundGroupAudience(id, xpert, !!options?.select)
                return xpert
            }
        }

        return this.assertCurrentUserAccess(id, xpert)
    }

    /** File browsing requires a live user grant, not a Project-delegated Assistant audience alone. */
    async getAccessiblePublishedXpertForCurrentUser(id: string) {
        const xpert = await this.getAccessiblePublishedXpert(id)
        if (this.currentUserXpertId()) {
            return this.assertCurrentUserAccess(id, xpert)
        }
        return xpert
    }

    /** Exact organization publications eligible for runtime file access by the current actor. */
    async getAccessibleOrganizationFileXperts(ids: string[]): Promise<Xpert[]> {
        if (!ids.length) return []
        const organizationId = this.currentOrganizationId()
        if (
            this.currentApiPrincipal() ||
            assistantRuntimeCredential(RequestContext.currentUser()) ||
            publishedAgentDelegation()
        ) {
            // Bound credentials and delegation carry additional exact-resource policy.
            const rows: Xpert[] = []
            for (const id of new Set(ids)) {
                try {
                    const row = await this.getAccessiblePublishedXpertForCurrentUser(id)
                    if (row.organizationId === organizationId) rows.push(row)
                } catch (error) {
                    if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error
                }
            }
            return rows
        }
        const query = this.buildAccessibleQuery({ where: { organizationId } })
            .andWhere('xpert.id = ANY(:fileIds)', { fileIds: ids })
            .select(['xpert.id', 'xpert.tenantId', 'xpert.workspaceDataScope', 'xpert.options'])
        return executePublishedXpertQuery(this.repository, query, (scoped) => scoped.getMany())
    }

    private async assertCurrentUserAccess(id: string, xpert: Xpert) {
        const userId = this.currentAccessUserId()

        if (
            !xpert.organizationId &&
            (RequestContext.isTenantScope() || isTenantSharedXpertWorkspace(xpert.workspace))
        ) {
            const tenantId = this.currentTenantId()
            const query = this.repository
                .createQueryBuilder('xpert')
                .where('xpert.id = :id AND xpert.tenantId = :tenantId', { id, tenantId })
                .andWhere('xpert.organizationId IS NULL AND xpert.publishAt IS NOT NULL')
            this.applyBoundGroupAudience(query)
            applyAppPlatformPublishedFilter(query, tenantId, RequestContext.getOrganizationId(), userId)
            if (!(await this.countAccess(query)))
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
            return xpert
        }

        if (!xpert.organizationId) {
            const count = await this.countAccess(
                this.buildAccessibleQuery({
                    where: {
                        id
                    }
                })
            )

            if (!count) {
                throw new ForbiddenException('You do not have access to this assistant.')
            }

            return xpert
        }

        if (xpert.organizationId && xpert.organizationId !== this.currentOrganizationId()) {
            throw new ForbiddenException('You do not have access to this assistant.')
        }

        const count = await this.countAccess(
            this.buildAccessibleQuery({
                where: {
                    id
                }
            })
        )

        if (!count) {
            throw new ForbiddenException('You do not have access to this assistant.')
        }

        return xpert
    }
}
