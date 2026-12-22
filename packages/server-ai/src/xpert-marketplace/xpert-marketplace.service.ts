import { catalogThumbnail } from '../shared/catalog-thumbnail'
import { PublishedXpertAccessService } from '../xpert/published-access/index'
import { CommandBus } from '@nestjs/cqrs'
import { GrantAssistantAccessCommand } from '../xpert/sharing/grant-assistant-access.command'
import {
    IXpert,
    IXpertAccessRequest,
    IXpertMarketplaceItem,
    IXpertMarketplaceListResponse,
    IUser,
    LanguagesEnum,
    TXpertAccessRequestCreateInput,
    TXpertAccessRequestDecisionInput,
    TXpertMarketplaceAccessStatus,
    TXpertMarketplaceQuery,
    TXpertMarketplaceProfile,
    XpertAccessRequestStatusEnum,
    XpertTypeEnum,
    buildXpertMarketplaceProfileSnapshot,
    isTenantSharedXpertWorkspace
} from '@xpert-ai/contracts'
import { getErrorMessage } from '@xpert-ai/server-common'
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { Brackets, Repository, SelectQueryBuilder } from 'typeorm'
import { Xpert } from '../xpert/xpert.entity'
import { XpertWorkspaceAccessService } from '../xpert-workspace'
import { XpertTemplateService } from '../xpert-template/xpert-template.service'
import { XpertAccessRequest } from './xpert-access-request.entity'

const TENANT_SHARED_WORKSPACE_FILTER = `COALESCE((workspace.settings)::jsonb -> 'access' ->> 'visibility', 'private') = 'tenant-shared'`
const DEFAULT_TAKE = 60
const MAX_TAKE = 200
const MAX_REASON_LENGTH = 500
const MAX_RESPONSE_LENGTH = 500

// Match marketScore within each featured group. The featured bonus is constant within a group.
const CARD_MATCH_SCORE = `(
    COALESCE(jsonb_array_length(NULLIF(xpert.marketplace::jsonb -> 'businessCategories', 'null'::jsonb)), 0) +
    COALESCE(jsonb_array_length(NULLIF(xpert.marketplace::jsonb -> 'capabilityTags', 'null'::jsonb)), 0) +
    COALESCE(jsonb_array_length(NULLIF(xpert.marketplace::jsonb #> '{technical,categories}', 'null'::jsonb)), 0) +
    COALESCE((xpert.marketplace #>> '{technical,agentCount}')::int, 0)
)`

type ReviewedSubmission = { xpertId: string; submittedAt: string }

interface ExpertCardRow {
    updatedAt: Date
    id: string
    slug: string
    type: XpertTypeEnum
    active: boolean | null
    workspaceId: string | null
    name: string
    title: string | null
    titleCN: string | null
    description: IXpert['description']
    owner: string | null
    firstName: string | null
    lastName: string | null
    username: string | null
    email: string | null
    areaId: string | null
    areaName: string | null
    marketplace: TXpertMarketplaceProfile | null
    emoji: NonNullable<IXpert['avatar']>['emoji']
    background: string | null
    url: string | null
    hasAvatar: boolean | null
}

@Injectable()
export class XpertMarketplaceService {
    readonly #logger = new Logger(XpertMarketplaceService.name)

    constructor(
        @InjectRepository(Xpert)
        private readonly xpertRepository: Repository<Xpert>,
        @InjectRepository(XpertAccessRequest)
        private readonly requestRepository: Repository<XpertAccessRequest>,
        private readonly workspaceAccessService: XpertWorkspaceAccessService,
        private readonly xpertTemplateService: XpertTemplateService,
        private readonly commandBus: CommandBus,
        private readonly publishedAccess: PublishedXpertAccessService
    ) {}

    async findMarketplace(
        query: TXpertMarketplaceQuery = {},
        language = LanguagesEnum.English
    ): Promise<IXpertMarketplaceListResponse> {
        this.currentUserId()
        const xperts = await this.findDiscoverableXperts(query.search)
        const businessAreas = new Map<string, { id: string; name: string }>()
        for (const xpert of xperts) {
            const area = xpert.businessArea
            if (area?.id && area.name?.trim()) businessAreas.set(area.id, { id: area.id, name: area.name.trim() })
        }
        const requests = await this.findCurrentUserRequests(xperts.map((xpert) => xpert.id))
        const requestsByXpertId = new Map(requests.map((request) => [request.xpertId, request]))

        const allItems = (
            await Promise.all(xperts.map((xpert) => this.toMarketplaceItem(xpert, requestsByXpertId.get(xpert.id))))
        ).filter((item) => this.matchesFilters(item, query))

        this.sortItems(allItems, query.sort)

        const total = allItems.length
        const skip = Math.max(query.skip ?? 0, 0)
        const take = Math.min(Math.max(query.take ?? DEFAULT_TAKE, 1), MAX_TAKE)
        const reviewableCount = RequestContext.getOrganizationId() ? (await this.findReviewableRequests()).length : 0
        let recommendedTemplates: IXpertMarketplaceListResponse['recommendedTemplates'] = []
        try {
            recommendedTemplates = await this.xpertTemplateService.getMarketplaceRecommendedTemplates(language)
        } catch (error) {
            this.#logger.error(
                `Failed to load Xpert marketplace recommended templates for language '${language}': ${getErrorMessage(error)}`,
                error instanceof Error ? error.stack : undefined
            )
        }

        return {
            items: allItems.slice(skip, skip + take),
            businessAreas: [...businessAreas.values()].sort(
                (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
            ),
            recommendedTemplates,
            total,
            reviewableCount
        }
    }

    async findCards(
        query: Pick<
            TXpertMarketplaceQuery,
            'search' | 'businessAreaIds' | 'businessCategories' | 'technicalCategories'
        > & {
            skip: number
            take: number
            sort: 'match' | 'updated'
        }
    ) {
        const { skip, take, sort, businessAreaIds, businessCategories, technicalCategories } = query
        const userId = this.currentUserId()
        const organizationId = RequestContext.getOrganizationId()
        const base = this.restrictDiscovery(
            this.xpertRepository
                .createQueryBuilder('xpert')
                .leftJoin('xpert.workspace', 'workspace')
                .leftJoin('xpert.businessArea', 'area')
        )
        this.applyDiscoverySearch(base, query.search)
        // The area selector spans all search results, independent of the active filters and page.
        const areas = base
            .clone()
            .select('area.id', 'id')
            .addSelect('area.name', 'name')
            .andWhere('area.id IS NOT NULL')
            .distinct(true)
        if (businessAreaIds?.length) {
            base.andWhere("area.id IN (:...businessAreaIds) AND btrim(area.name) <> ''", { businessAreaIds })
        }
        if (businessCategories?.length) {
            base.andWhere(
                "jsonb_exists_any(xpert.marketplace::jsonb -> 'businessCategories', ARRAY[:...businessCategories])",
                { businessCategories }
            )
        }
        if (technicalCategories?.length) {
            base.andWhere(
                "jsonb_exists_any(xpert.marketplace::jsonb #> '{technical,categories}', ARRAY[:...technicalCategories])",
                { technicalCategories }
            )
        }
        const page = base
            .clone()
            .leftJoin('xpert.createdBy', 'creator')
            .select('xpert.id', 'id')
            .addSelect('xpert.slug', 'slug')
            .addSelect('xpert.type', 'type')
            .addSelect('xpert.active', 'active')
            .addSelect('workspace.id', 'workspaceId')
            .addSelect('xpert.updatedAt', 'updatedAt')
            .addSelect('xpert.name', 'name')
            .addSelect('xpert.title', 'title')
            .addSelect('xpert.titleCN', 'titleCN')
            .addSelect('xpert.description', 'description')
            .addSelect('xpert.createdById', 'owner')
            .addSelect('creator.firstName', 'firstName')
            .addSelect('creator.lastName', 'lastName')
            .addSelect('creator.username', 'username')
            .addSelect('creator.email', 'email')
            .addSelect('area.id', 'areaId')
            .addSelect('area.name', 'areaName')
            .addSelect('xpert.marketplace', 'marketplace')
            .addSelect("xpert.avatar -> 'emoji'", 'emoji')
            .addSelect("xpert.avatar ->> 'background'", 'background')
            .addSelect("CASE WHEN xpert.avatar ->> 'url' NOT ILIKE 'data:%' THEN xpert.avatar ->> 'url' END", 'url')
            .addSelect("xpert.avatar ->> 'url' ILIKE 'data:%'", 'hasAvatar')
        if (sort === 'match') {
            page.orderBy("COALESCE(xpert.marketplace ->> 'featured' = 'true', false)", 'DESC').addOrderBy(
                CARD_MATCH_SCORE,
                'DESC'
            )
        } else {
            page.orderBy("date_trunc('milliseconds', xpert.updatedAt)", 'DESC')
        }
        page.addOrderBy('xpert.publishAt', 'DESC').addOrderBy('xpert.id', 'ASC').offset(skip).limit(take)
        const [total, rows, areaRows, reviewableCount] = await Promise.all([
            base.getCount(),
            page.getRawMany<ExpertCardRow>(),
            areas.getRawMany<{ id: string; name: string }>(),
            organizationId ? this.findReviewableRequests().then((requests) => requests.length) : Promise.resolve(0)
        ])
        const others = rows.filter((row) => row.owner !== userId)
        const otherIds = others.map((row) => row.id)
        // Mirror hasRuntimeAccess: org grants require an active publication, tenant discovery already restricts sharing.
        const [accessible, requests, capabilities] = await Promise.all([
            organizationId
                ? this.publishedAccess.accessiblePublishedIds(
                      others.filter((row) => row.active === true).map((row) => row.id)
                  )
                : new Set(otherIds),
            this.findCurrentUserRequests(otherIds),
            organizationId
                ? this.workspaceAccessService.getResourceCapabilities(
                      rows.flatMap((row) => (row.workspaceId ? [row.workspaceId] : []))
                  )
                : null
        ])
        const statuses = new Map(requests.map((request) => [request.xpertId, request.status]))
        return {
            total,
            reviewableCount,
            businessAreas: areaRows
                .filter((area) => area.name?.trim())
                .map((area) => ({ id: area.id, name: area.name.trim() }))
                .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
            items: rows.map((row) => ({
                xpert: {
                    id: row.id,
                    slug: row.slug,
                    type: row.type,
                    updatedAt: row.updatedAt,
                    name: row.name,
                    title: row.title,
                    titleCN: row.titleCN,
                    description: row.description,
                    createdBy: {
                        firstName: row.firstName,
                        lastName: row.lastName,
                        username: row.username,
                        email: row.email
                    },
                    businessArea:
                        row.areaId && row.areaName?.trim() ? { id: row.areaId, name: row.areaName.trim() } : null,
                    avatar: { url: row.url, emoji: row.emoji, background: row.background }
                },
                hasCardAvatar: row.hasAvatar === true,
                marketplace: this.resolveMarketplaceProfile(row),
                canReview:
                    !!organizationId &&
                    (row.workspaceId ? capabilities?.get(row.workspaceId)?.canManage === true : row.owner === userId),
                accessStatus:
                    row.owner === userId
                        ? 'owned'
                        : accessible.has(row.id)
                          ? 'accessible'
                          : (statuses.get(row.id) ?? 'not_requested')
            }))
        }
    }

    async cardAvatar(id: string) {
        this.currentUserId()
        const row = await this.restrictDiscovery(
            this.xpertRepository.createQueryBuilder('xpert').leftJoin('xpert.workspace', 'workspace')
        )
            .andWhere('xpert.id = :id', { id })
            .select("xpert.avatar ->> 'url'", 'url')
            .getRawOne<{ url: string | null }>()
        return { url: row?.url ? await catalogThumbnail(row.url, 96) : null }
    }

    async getMarketplaceItem(id: string): Promise<IXpertMarketplaceItem> {
        this.currentUserId()
        const xpert = await this.findDiscoverableXpert(id)
        const request = await this.findCurrentUserRequest(id)
        return await this.toMarketplaceItem(xpert, request)
    }

    async requestAccess(id: string, input?: TXpertAccessRequestCreateInput): Promise<IXpertAccessRequest> {
        const organizationId = this.currentOrganizationId()
        const xpert = await this.findDiscoverableXpert(id)
        const accessStatus = await this.resolveAccessStatus(xpert, null)
        if (accessStatus === 'owned' || accessStatus === 'accessible') {
            throw new BadRequestException(
                t('server-ai:Error.XpertMarketplaceAlreadyAccessible', {
                    defaultValue: 'You already have access to this assistant.'
                })
            )
        }

        const tenantId = this.currentTenantId()
        const requesterId = this.currentUserId()
        const reason = this.normalizeText(input?.reason, MAX_REASON_LENGTH, 'reason')
        const existing = await this.requestRepository.findOne({
            where: {
                tenantId,
                organizationId,
                xpertId: xpert.id,
                requesterId
            },
            relations: ['xpert', 'requester', 'reviewer']
        })

        // A historical approval no longer grants access once its sharing relation has been revoked.
        if (existing?.status === XpertAccessRequestStatusEnum.REQUESTED) {
            return this.toPublicRequest(existing)
        }

        const request =
            existing ??
            this.requestRepository.create({
                tenantId,
                organizationId,
                xpertId: xpert.id,
                requesterId
            })

        request.status = XpertAccessRequestStatusEnum.REQUESTED
        request.reason = reason
        request.response = null
        request.reviewerId = null
        request.reviewedAt = null
        request.accessGroupId = null

        return this.toPublicRequest(await this.requestRepository.save(request))
    }

    async findMyRequests(): Promise<IXpertAccessRequest[]> {
        const requests = await this.requestRepository.find({
            where: {
                tenantId: this.currentTenantId(),
                organizationId: this.currentOrganizationId(),
                requesterId: this.currentUserId()
            },
            relations: ['xpert', 'xpert.createdBy', 'requester', 'reviewer'],
            order: {
                createdAt: 'DESC'
            }
        })

        return requests.map((request) => this.toPublicRequest(request))
    }

    async findReviewableRequests(xpertId?: string): Promise<IXpertAccessRequest[]> {
        const requests = await this.requestRepository.find({
            where: {
                tenantId: this.currentTenantId(),
                organizationId: this.currentOrganizationId(),
                ...(xpertId ? { xpertId } : {}),
                status: XpertAccessRequestStatusEnum.REQUESTED
            },
            relations: [
                'xpert',
                'xpert.workspace',
                'xpert.workspace.members',
                'xpert.createdBy',
                'requester',
                'reviewer',
                'accessGroup'
            ],
            order: {
                createdAt: 'DESC'
            }
        })

        const reviewableRequests: IXpertAccessRequest[] = []
        for (const request of requests) {
            if (
                request.requesterId !== this.currentUserId() &&
                request.xpert &&
                (await this.canReviewXpert(request.xpert))
            ) {
                reviewableRequests.push(this.toPublicRequest(request))
            }
        }

        return reviewableRequests
    }

    approveRequest(id: string, input?: TXpertAccessRequestDecisionInput, expected?: ReviewedSubmission) {
        return this.decideRequest(id, true, input, expected)
    }

    rejectRequest(id: string, input?: TXpertAccessRequestDecisionInput, expected?: ReviewedSubmission) {
        return this.decideRequest(id, false, input, expected)
    }

    private async decideRequest(
        id: string,
        approve: boolean,
        input?: TXpertAccessRequestDecisionInput,
        expected?: ReviewedSubmission
    ): Promise<IXpertAccessRequest> {
        const where = {
            id,
            tenantId: this.currentTenantId(),
            organizationId: this.currentOrganizationId(),
            ...(expected ? { xpertId: expected.xpertId } : {})
        }
        return this.requestRepository.manager.transaction(async (manager) => {
            const requests = manager.getRepository(XpertAccessRequest)
            // Lock only the request, before loading its nullable relations. A new submission reuses this id.
            const locked = await requests.findOne({
                where,
                select: { id: true },
                loadEagerRelations: false,
                lock: { mode: 'pessimistic_write' }
            })
            if (!locked)
                throw new NotFoundException(
                    t('server-ai:Error.XpertMarketplaceRequestNotFound', {
                        defaultValue: 'The access request was not found.'
                    })
                )
            const request = await requests.findOneOrFail({
                where,
                relations: [
                    'xpert',
                    'xpert.workspace',
                    'xpert.workspace.members',
                    'xpert.createdBy',
                    'xpert.userGroups',
                    'xpert.userGroups.members',
                    'requester',
                    'reviewer',
                    'accessGroup'
                ]
            })
            const xpert = await this.assertCanReviewRequest(request)
            if (
                request.status !== XpertAccessRequestStatusEnum.REQUESTED ||
                (expected &&
                    (expected.xpertId !== xpert.id || expected.submittedAt !== request.updatedAt.toISOString()))
            )
                throw new ConflictException(t('server-ai:Error.AssistantSharingChanged'))
            request.response = this.normalizeText(input?.response, MAX_RESPONSE_LENGTH, 'response')
            if (approve) {
                const { groupId } = await this.commandBus.execute(
                    new GrantAssistantAccessCommand(xpert.id, request.requesterId, manager)
                )
                request.accessGroupId = groupId
            }
            request.status = approve ? XpertAccessRequestStatusEnum.APPROVED : XpertAccessRequestStatusEnum.REJECTED
            request.reviewerId = this.currentUserId()
            request.reviewedAt = new Date()
            return this.toPublicRequest(await requests.save(request))
        })
    }

    private async findDiscoverableXperts(search?: string | null) {
        const qb = this.buildDiscoverableXpertQuery()
        this.applyDiscoverySearch(qb, search)

        // Filter before pagination so older assistants and their business areas remain discoverable.
        return qb.orderBy('xpert.publishAt', 'DESC').getMany()
    }

    private applyDiscoverySearch(qb: SelectQueryBuilder<Xpert>, search?: string | null) {
        const normalizedSearch = search?.trim().toLowerCase()
        if (normalizedSearch) {
            qb.andWhere(
                new Brackets((searchQb) => {
                    searchQb
                        .where('LOWER(xpert.name) LIKE :search', { search: `%${normalizedSearch}%` })
                        .orWhere('LOWER(xpert.title) LIKE :search', { search: `%${normalizedSearch}%` })
                        .orWhere('LOWER(xpert.titleCN) LIKE :search', { search: `%${normalizedSearch}%` })
                        .orWhere('LOWER(xpert.slug) LIKE :search', { search: `%${normalizedSearch}%` })
                        .orWhere('LOWER(xpert.description) LIKE :search', { search: `%${normalizedSearch}%` })
                })
            )
        }
    }

    private buildDiscoverableXpertQuery() {
        const qb = this.xpertRepository
            .createQueryBuilder('xpert')
            .leftJoinAndSelect('xpert.workspace', 'workspace')
            .leftJoinAndSelect('xpert.businessArea', 'businessArea')
            .leftJoinAndSelect('workspace.members', 'workspaceMember')
            .leftJoinAndSelect('xpert.createdBy', 'createdBy')
            .leftJoinAndSelect('xpert.userGroups', 'userGroups')
            .leftJoinAndSelect('userGroups.members', 'userGroupMember')
        return this.restrictDiscovery(qb)
    }

    private restrictDiscovery(qb: SelectQueryBuilder<Xpert>) {
        const tenantId = this.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        return qb
            .where('xpert.tenantId = :tenantId', { tenantId })
            .andWhere('xpert.publishAt IS NOT NULL')
            .andWhere('xpert.latest = true')
            .andWhere('xpert.type IN (:...types)', {
                types: [XpertTypeEnum.Agent, XpertTypeEnum.Copilot]
            })
            .andWhere(
                new Brackets((scopeQb) => {
                    scopeQb.where(
                        new Brackets((tenantQb) => {
                            tenantQb
                                .where('xpert.organizationId IS NULL')
                                .andWhere('workspace.id IS NOT NULL')
                                .andWhere(TENANT_SHARED_WORKSPACE_FILTER)
                        })
                    )
                    if (organizationId) {
                        scopeQb.orWhere('xpert.organizationId = :organizationId', { organizationId })
                    }
                })
            )
    }

    private async findDiscoverableXpert(id: string) {
        const xpert = await this.buildDiscoverableXpertQuery().andWhere('xpert.id = :id', { id }).getOne()
        if (!xpert) {
            throw new NotFoundException(
                t('server-ai:Error.XpertMarketplaceNotFound', {
                    defaultValue: 'The marketplace assistant was not found.'
                })
            )
        }
        return xpert
    }

    private async findCurrentUserRequests(xpertIds: string[]) {
        const organizationId = RequestContext.getOrganizationId()
        if (!organizationId || !xpertIds.length) {
            return []
        }

        return this.requestRepository
            .createQueryBuilder('request')
            .where('request.tenantId = :tenantId', { tenantId: this.currentTenantId() })
            .andWhere('request.organizationId = :organizationId', { organizationId })
            .andWhere('request.requesterId = :requesterId', { requesterId: this.currentUserId() })
            .andWhere('request.xpertId IN (:...xpertIds)', { xpertIds })
            .getMany()
    }

    private async findCurrentUserRequest(xpertId: string) {
        const organizationId = RequestContext.getOrganizationId()
        if (!organizationId) return null
        return this.requestRepository.findOne({
            where: {
                tenantId: this.currentTenantId(),
                organizationId,
                requesterId: this.currentUserId(),
                xpertId
            }
        })
    }

    private async toMarketplaceItem(xpert: Xpert, request?: XpertAccessRequest | null): Promise<IXpertMarketplaceItem> {
        const marketplace = this.resolveMarketplaceProfile(xpert)
        return {
            xpert: this.toMarketplaceXpert(xpert, marketplace),
            marketplace,
            accessStatus: await this.resolveAccessStatus(xpert, request ?? null),
            request: request ? this.toPublicRequest(request) : null,
            canReview: !!RequestContext.getOrganizationId() && (await this.canReviewXpert(xpert))
        }
    }

    private resolveMarketplaceProfile(xpert: Pick<Xpert, 'marketplace'>): TXpertMarketplaceProfile {
        return xpert.marketplace ?? buildXpertMarketplaceProfileSnapshot(null, null)
    }

    private async resolveAccessStatus(
        xpert: Xpert,
        request?: Pick<XpertAccessRequest, 'status'> | null
    ): Promise<TXpertMarketplaceAccessStatus> {
        const userId = this.currentUserId()
        if (xpert.createdById === userId) {
            return 'owned'
        }
        if (await this.hasRuntimeAccess(xpert)) {
            return 'accessible'
        }
        if (request?.status === XpertAccessRequestStatusEnum.REQUESTED) {
            return 'requested'
        }
        if (request?.status === XpertAccessRequestStatusEnum.APPROVED) {
            return 'approved'
        }
        if (request?.status === XpertAccessRequestStatusEnum.REJECTED) {
            return 'rejected'
        }
        return 'not_requested'
    }

    private async hasRuntimeAccess(xpert: Xpert) {
        // Tenant catalog browsing has no organization context; retain its existing shared-workspace rule.
        if (!RequestContext.getOrganizationId())
            return !xpert.organizationId && isTenantSharedXpertWorkspace(xpert.workspace)
        return (await this.publishedAccess.countAccessiblePublishedXperts({ id: xpert.id })) > 0
    }

    private async assertCanReviewRequest(request: XpertAccessRequest) {
        if (request.requesterId === this.currentUserId()) {
            throw new ForbiddenException(
                t('server-ai:Error.XpertMarketplaceSelfReviewForbidden', {
                    defaultValue: 'You cannot review your own access request.'
                })
            )
        }

        if (!request.xpert || !(await this.canReviewXpert(request.xpert))) {
            throw new ForbiddenException(
                t('server-ai:Error.XpertMarketplaceReviewForbidden', {
                    defaultValue: 'You are not allowed to review this request.'
                })
            )
        }

        return request.xpert
    }

    private async canReviewXpert(xpert: Xpert) {
        if (xpert.workspace) {
            const capabilities = await this.workspaceAccessService.getCapabilities(xpert.workspace)
            return capabilities.canManage
        }

        return xpert.createdById === this.currentUserId()
    }

    private matchesFilters(item: IXpertMarketplaceItem, query: TXpertMarketplaceQuery) {
        if (
            query.businessAreaIds?.length &&
            (!item.xpert.businessArea?.id || !query.businessAreaIds.includes(item.xpert.businessArea.id))
        ) {
            return false
        }
        if (query.status && item.accessStatus !== query.status) {
            return false
        }
        if (!this.includesAny(item.marketplace.businessCategories, query.businessCategories)) {
            return false
        }
        if (!this.includesAny(item.marketplace.collaborationModes, query.collaborationModes)) {
            return false
        }
        if (!this.includesAny(item.marketplace.technical?.categories, query.technicalCategories)) {
            return false
        }
        if (query.capabilityTags?.length) {
            const tags = item.marketplace.capabilityTags?.map((tag) => tag.toLowerCase()) ?? []
            return query.capabilityTags.every((tag) => tags.includes(tag.toLowerCase()))
        }
        return true
    }

    private includesAny<T extends string>(source?: T[], selected?: T[]) {
        if (!selected?.length) {
            return true
        }
        return selected.some((item) => source?.includes(item))
    }

    private sortItems(items: IXpertMarketplaceItem[], sort?: TXpertMarketplaceQuery['sort']) {
        if (sort === 'updated') {
            items.sort((left, right) => this.timeValue(right.xpert.updatedAt) - this.timeValue(left.xpert.updatedAt))
            return
        }
        if (sort === 'hot') {
            items.sort((left, right) => this.marketScore(right) - this.marketScore(left))
            return
        }
        items.sort((left, right) => {
            const featuredDelta =
                Number(right.marketplace.featured === true) - Number(left.marketplace.featured === true)
            if (featuredDelta) {
                return featuredDelta
            }
            return this.marketScore(right) - this.marketScore(left)
        })
    }

    private marketScore(item: IXpertMarketplaceItem) {
        const technical = item.marketplace.technical
        return (
            (item.marketplace.featured ? 10 : 0) +
            (item.marketplace.businessCategories?.length ?? 0) +
            (item.marketplace.capabilityTags?.length ?? 0) +
            (technical?.categories.length ?? 0) +
            (technical?.agentCount ?? 0)
        )
    }

    private timeValue(value?: Date | string | null) {
        if (!value) {
            return 0
        }
        const time = new Date(value).getTime()
        return Number.isFinite(time) ? time : 0
    }

    private toMarketplaceXpert(xpert: Xpert, marketplace: TXpertMarketplaceProfile): IXpert {
        return {
            id: xpert.id,
            tenantId: xpert.tenantId,
            organizationId: xpert.organizationId,
            workspaceId: xpert.workspaceId,
            businessAreaId: xpert.businessAreaId ?? null,
            businessArea:
                xpert.businessArea?.id && xpert.businessArea.name?.trim()
                    ? { id: xpert.businessArea.id, name: xpert.businessArea.name.trim() }
                    : null,
            createdById: xpert.createdById,
            createdBy: this.toPublicUser(xpert.createdBy),
            slug: xpert.slug,
            name: xpert.name,
            type: xpert.type,
            title: xpert.title,
            titleCN: xpert.titleCN,
            description: xpert.description,
            avatar: xpert.avatar,
            version: xpert.version,
            latest: xpert.latest,
            publishAt: xpert.publishAt,
            marketplace,
            tags: xpert.tags,
            createdAt: xpert.createdAt,
            updatedAt: xpert.updatedAt
        }
    }

    private toPublicRequest(request: XpertAccessRequest): IXpertAccessRequest {
        return {
            id: request.id,
            tenantId: request.tenantId,
            organizationId: request.organizationId,
            createdAt: request.createdAt,
            updatedAt: request.updatedAt,
            xpertId: request.xpertId,
            xpert: request.xpert
                ? this.toMarketplaceXpert(request.xpert, this.resolveMarketplaceProfile(request.xpert))
                : undefined,
            requesterId: request.requesterId,
            requester: this.toPublicUser(request.requester),
            reviewerId: request.reviewerId,
            reviewer: this.toPublicUser(request.reviewer),
            accessGroupId: request.accessGroupId,
            status: request.status,
            reason: request.reason,
            response: request.response,
            reviewedAt: request.reviewedAt
        }
    }

    private toPublicUser(user?: IUser | null): IUser | undefined {
        if (!user?.id) {
            return undefined
        }
        return {
            id: user.id,
            tenantId: user.tenantId,
            firstName: user.firstName,
            lastName: user.lastName,
            email: user.email,
            username: user.username,
            imageUrl: user.imageUrl
        } as IUser
    }

    private normalizeText(value: string | null | undefined, maxLength: number, field: string) {
        if (!value) {
            return null
        }
        const trimmed = value.trim()
        if (!trimmed) {
            return null
        }
        if (trimmed.length > maxLength) {
            throw new BadRequestException(
                t('server-ai:Error.XpertMarketplaceFieldTooLong', {
                    field,
                    maxLength,
                    defaultValue: 'Marketplace field is too long.'
                })
            )
        }
        return trimmed
    }

    private currentTenantId() {
        const tenantId = RequestContext.currentTenantId()
        if (!tenantId) {
            throw new ForbiddenException(
                t('server-ai:Error.XpertMarketplaceTenantRequired', {
                    defaultValue: 'Tenant context is required to access the assistant marketplace.'
                })
            )
        }
        return tenantId
    }

    private currentOrganizationId() {
        const organizationId = RequestContext.getOrganizationId()
        if (!organizationId) {
            throw new ForbiddenException(
                t('server-ai:Error.XpertMarketplaceOrganizationRequired', {
                    defaultValue: 'Organization context is required to access the assistant marketplace.'
                })
            )
        }
        return organizationId
    }

    private currentUserId() {
        const userId = RequestContext.currentUserId()
        if (!userId) {
            throw new ForbiddenException(
                t('server-ai:Error.XpertMarketplaceUserRequired', {
                    defaultValue: 'User context is required to access the assistant marketplace.'
                })
            )
        }
        return userId
    }
}
