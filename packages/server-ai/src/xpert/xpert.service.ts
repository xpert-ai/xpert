import { activateVersion } from './publication/activate-version'
import { checkChatAppRevision, checkChatAppUpdate, writeChatApp, type AppSnapshot } from './chat-app/chat-app-update'
import { checkDraftRevision, draftRevision } from './shared/draft-revision'
import { assertAuthoringUser } from '../shared/authoring-access'
import { AssertBusinessAreaAccessCommand, isPublicVisitorSession } from '@xpert-ai/server-core'
import { ResolveAssistantPrincipalCommand } from './assistant-principal/resolve-assistant-principal.command'
import { GetAccessiblePublishedXpertQuery } from './published-agent/get-accessible-published-xpert.query'
import { AssistantSharingService } from './sharing/sharing.service'
import {
    ChecklistItem,
    convertToUrlPath,
    DEFAULT_XPERT_WORKSPACE_DATA_SCOPE,
    IPagination,
    ITagXpertUsage,
    IUser,
    IXpertPrincipalReference,
    normalizeMiddlewareNodes,
    normalizeXpertAgentConfig,
    TagCategoryEnum,
    UserType,
    TXpertPublishMarketplaceInput,
    TXpertTeamDraft,
    XpertToolsetCategoryEnum,
    XpertTypeEnum
} from '@xpert-ai/contracts'
import { OptionParams, PaginationParams, RequestContext, Tag, transformWhere } from '@xpert-ai/server-core'
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { t } from 'i18next'
import { InjectRepository } from '@nestjs/typeorm'
import { RequestContext as RuntimeRequestContext, WorkflowTriggerRegistry } from '@xpert-ai/plugin-sdk'
import { assign, isEqual, pick, uniq, uniqBy } from 'lodash'
import { DeepPartial, FindOneOptions, FindOptionsWhere, In, IsNull, Not, Repository } from 'typeorm'
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity'
import { SandboxService } from '../sandbox/sandbox.service'
import { MyXpertWorkspaceQuery, XpertWorkspaceAccessService, XpertWorkspaceBaseService } from '../xpert-workspace'
import type { XpertWorkspace } from '../xpert-workspace/workspace.entity'
import { XpertPublishCommand } from './commands'
import { XpertIdentiDto } from './dto'
import { EventNameXpertValidate, XpertDraftValidateEvent, normalizeXpertExecutionConfig } from './shared/index'
import { FreeNodeValidator } from './validators'
import { Xpert } from './xpert.entity'
import { invalidSetup } from '../mcp-consumer/mcp-setup.schema'
import { XpertToolset } from '../xpert-toolset/xpert-toolset.entity'
import { readToolSnapshot } from '../mcp-consumer/upgrade/policy'
import { authorableAssistants } from '../mcp-consumer/visible-assistants'
import { bindingState, editMcpBinding } from './mcp-binding'
import { assertValidTagAssociations } from '../shared/tag-associations'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// Web access is saved independently. A draft or integration may have been read before a policy change.
function withoutChatApp({ app: _app, updatedAt: _updatedAt, ...fields }: Xpert): Xpert {
    return fields
}

@Injectable()
export class XpertService extends XpertWorkspaceBaseService<Xpert> {
    constructor(
        @InjectRepository(Xpert)
        public readonly repository: Repository<Xpert>,
        workspaceAccessService: XpertWorkspaceAccessService,
        protected readonly commandBus: CommandBus,
        protected readonly queryBus: QueryBus,
        private readonly eventEmitter: EventEmitter2,
        private readonly triggerRegistry: WorkflowTriggerRegistry,
        private readonly sandboxService: SandboxService,
        private readonly sharing: AssistantSharingService
    ) {
        super(repository, workspaceAccessService)
    }

    override async findOneForRuntime(
        id: string | number | FindOneOptions<Xpert>,
        options?: FindOneOptions<Xpert>
    ): Promise<Xpert> {
        if (
            isPublicVisitorSession(RuntimeRequestContext.currentApiPrincipal()) ||
            (RuntimeRequestContext.currentUser()?.type === UserType.COMMUNICATION &&
                (await this.commandBus.execute(
                    new ResolveAssistantPrincipalCommand({
                        tenantId: RuntimeRequestContext.currentTenantId(),
                        organizationId: RuntimeRequestContext.getOrganizationId(),
                        userId: RuntimeRequestContext.currentUserId()
                    })
                )))
        ) {
            if (typeof id !== 'string') throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
            // A policy grants exact published Assistants, never authoring access to their containing workspace.
            const assistant = await this.queryBus.execute(
                new GetAccessiblePublishedXpertQuery(
                    id,
                    Array.isArray(options?.relations) ? options.relations : undefined
                )
            )
            if (assistant.active === false) throw new ForbiddenException(t('server-ai:Error.AssistantArchived'))
            return Object.assign(new Xpert(), assistant)
        }
        const assistant = await super.findOneForRuntime(
            typeof id === 'object' ? runtimeReadOptions(id) : id,
            runtimeReadOptions(options)
        )
        if (assistant.active === false) throw new ForbiddenException(t('server-ai:Error.AssistantArchived'))
        return assistant
    }

    /**
     * To solve the problem that Update cannot create OneToOne relation, it is uncertain whether using save to update might pose risks
     */
    // Isolate TypeORM's recursive update type; business callers use the shallow method to keep ts-node inference bounded.
    async update(id: string, entity: QueryDeepPartialEntity<Xpert> & Partial<Xpert>) {
        return this.updateXpert(id, entity)
    }

    async updateXpert(id: string, entity: Partial<Xpert>, webRevision?: string) {
        const _entity = await super.findOne(id)
        if (_entity.businessAreaId)
            await this.commandBus.execute(new AssertBusinessAreaAccessCommand(_entity.businessAreaId, 'publish'))
        if (entity.businessAreaId && entity.businessAreaId !== _entity.businessAreaId)
            await this.commandBus.execute(new AssertBusinessAreaAccessCommand(entity.businessAreaId, 'publish'))
        const { workspaceDataScope, userGroups, ...mutableEntity } = entity
        if (userGroups !== undefined) throw new BadRequestException(t('server-ai:Error.AssistantSharingUseEndpoint'))
        if (
            workspaceDataScope !== undefined &&
            workspaceDataScope !== (_entity.workspaceDataScope ?? DEFAULT_XPERT_WORKSPACE_DATA_SCOPE)
        ) {
            throw new BadRequestException(
                t('server-ai:Error.XpertWorkspaceDataScopeImmutable', {
                    defaultValue: 'Workspace data isolation cannot be changed after the Xpert is created.'
                })
            )
        }
        const { app, ...fields } = mutableEntity
        if (app !== undefined && !Object.keys(fields).length) {
            if (_entity.workspaceId) await this.assertWorkspaceWriteAccess(_entity.workspaceId)
            else await this.assertCanAuthorById(id)
            if (webRevision !== undefined) checkChatAppRevision(_entity, webRevision)
            else checkChatAppUpdate(_entity, app, RequestContext.currentRequest()?.headers?.['if-match'])
            await writeChatApp(
                this.repository.manager.getRepository<AppSnapshot>(Xpert),
                _entity,
                app,
                RequestContext.currentUserId()
            )
            return Object.assign(_entity, { app })
        }
        // Unrelated Assistant edits cannot overwrite a previously read public access setting.
        if (app !== undefined && !isEqual(app, _entity.app))
            throw new ConflictException(t('server-ai:Error.AssistantConfigurationStale'))
        const change = assign(withoutChatApp(_entity), fields)
        await this.validateTagAssociations(change)
        const saved = await super.save(normalizeXpertExecutionConfig(change))
        if (_entity.app !== undefined) saved.app = _entity.app
        return saved
    }

    async findByPrincipalUserId(userId: string): Promise<IXpertPrincipalReference | null> {
        const xpert = await this.repository.findOne({
            where: {
                tenantId: RequestContext.currentTenantId(),
                userId
            },
            relations: {
                organization: true,
                tenant: true,
                workspace: true
            },
            order: {
                latest: 'DESC',
                createdAt: 'DESC'
            }
        })

        if (!xpert) {
            return null
        }

        return {
            id: xpert.id,
            name: xpert.name,
            title: xpert.title,
            organizationName: xpert.organization?.name,
            tenantName: xpert.tenant?.name,
            workspaceName: xpert.workspace?.name
        }
    }

    async getTagUsage(tagId: string, skip = 0): Promise<IPagination<ITagXpertUsage>> {
        const tenantId = RequestContext.currentTenantId()
        const userId = RequestContext.currentUserId()
        const organizationId = RequestContext.getOrganizationId()
        if (!tenantId || !userId) throw new ForbiddenException()
        if (!Number.isSafeInteger(skip) || skip < 0) {
            throw new BadRequestException(
                t('server-ai:Error.InvalidTagUsagePage', {
                    defaultValue: 'Invalid tag usage page.'
                })
            )
        }
        const sharedTagScope = { id: tagId, tenantId, organizationId: IsNull() }
        const tag = await this.repository.manager.getRepository(Tag).findOne({
            where: organizationId ? [sharedTagScope, { ...sharedTagScope, organizationId }] : sharedTagScope,
            select: ['id']
        })
        if (!tag) throw new NotFoundException()

        // Catalog access alone does not authorize disclosure of private expert names.
        const workspaces = await this.workspaceAccessService.findAccessibleWorkspaces(undefined, {
            includeOrganizationWorkspacesInTenantScope: !organizationId
        })
        const workspaceIds = workspaces
            .filter(
                (workspace) =>
                    workspace.tenantId === tenantId && (!organizationId || workspace.organizationId === organizationId)
            )
            .map((workspace) => workspace.id)
        const scope: FindOptionsWhere<Xpert> = {
            tenantId,
            ...(organizationId ? { organizationId } : {}),
            tags: { id: tagId }
        }
        const where: FindOptionsWhere<Xpert>[] = [{ ...scope, workspaceId: IsNull(), createdById: userId }]
        if (workspaceIds.length) where.push({ ...scope, workspaceId: In(workspaceIds) })
        const [experts, total] = await this.repository.findAndCount({
            where,
            select: ['id', 'name', 'title', 'version', 'latest', 'deletedAt', 'createdAt'],
            withDeleted: true,
            order: { name: 'ASC', latest: 'DESC', createdAt: 'DESC', id: 'ASC' },
            take: 20,
            skip
        })
        return {
            items: experts.map((expert) => ({
                id: expert.id,
                name: expert.title?.trim() || expert.name || '',
                version: expert.version || null,
                latest: expert.latest !== false,
                deleted: !!expert.deletedAt
            })),
            total
        }
    }

    async create(entity: DeepPartial<Xpert>, ...options: unknown[]) {
        if (entity.businessAreaId)
            await this.commandBus.execute(new AssertBusinessAreaAccessCommand(entity.businessAreaId, 'publish'))
        if (entity.userGroups?.length) throw new BadRequestException(t('server-ai:Error.AssistantSharingUseEndpoint'))
        await this.validateTagAssociations(entity)
        return await super.create(
            normalizeXpertExecutionConfig({
                ...entity,
                workspaceDataScope: entity.workspaceDataScope ?? DEFAULT_XPERT_WORKSPACE_DATA_SCOPE
            }),
            ...options
        )
    }

    /**
     * Verify the uniqueness of the slug generated by Name in the system to ensure that it is unique across the entire database
     *
     * @param name
     * @returns
     */
    async validateName(name: string) {
        const slug = convertToUrlPath(name)
        if (slug.length < 5) {
            return false
        }
        const count = await this.repository.count({
            where: {
                slug,
                latest: true
            }
        })

        return !count
    }

    async getAllByWorkspace(workspaceId: string, data: PaginationParams<Xpert>, published: boolean, user: IUser) {
        const { select, relations, order, take } = data ?? {}
        let { where } = data ?? {}
        where = transformWhere(where ?? {})
        if (workspaceId === 'null' || workspaceId === 'undefined' || !workspaceId) {
            where = {
                ...(<FindOptionsWhere<Xpert>>where),
                workspaceId: IsNull(),
                createdById: user.id
            }
        } else {
            await this.assertWorkspaceAuthoringAccess(workspaceId)
            where = {
                ...(<FindOptionsWhere<Xpert>>where),
                workspaceId: workspaceId
            }
        }
        if (published) {
            where.version = Not(IsNull())
        }

        return this.findAll({
            select,
            where,
            relations,
            order,
            take
        })
    }

    async countMy(where: FindOptionsWhere<Xpert>) {
        const userId = RequestContext.currentUserId()
        const { items: userWorkspaces } = await this.queryBus.execute(new MyXpertWorkspaceQuery(userId, {}))
        const accountWorkspaces = this.filterOrganizationAccountWorkspaces(userWorkspaces)
        const accountWhere = this.withOrganizationAccountScope(where ?? {})

        where = {
            ...accountWhere,
            publishAt: Not(IsNull()),
            createdById: userId
        }

        const xpertsCreatedByUser = await this.findAll({
            select: ['id'],
            where
        })

        const xpertsInUserWorkspaces = accountWorkspaces.length
            ? await this.repository.find({
                  where: {
                      ...accountWhere,
                      publishAt: Not(IsNull()),
                      workspaceId: In(accountWorkspaces.map((workspace) => workspace.id))
                  },
                  select: ['id']
              })
            : []

        const allXperts = uniqBy([...xpertsCreatedByUser.items, ...xpertsInUserWorkspaces], 'id')

        return allXperts.length
    }

    async getMyAll(
        params: PaginationParams<Xpert>,
        options?: {
            includeOrganizationWorkspacesInTenantScope?: boolean
        }
    ) {
        const userId = RequestContext.currentUserId()
        const { items: userWorkspaces } = await this.queryBus.execute(
            new MyXpertWorkspaceQuery(
                userId,
                {},
                {
                    includeOrganizationWorkspacesInTenantScope: options?.includeOrganizationWorkspacesInTenantScope
                }
            )
        )
        const accountWorkspaces = this.filterOrganizationAccountWorkspaces(userWorkspaces)
        const workspaceAccesses = await Promise.all(
            accountWorkspaces.map((workspace) => this.workspaceAccessService.buildAccess(workspace))
        )
        const workspaceById = new Map(workspaceAccesses.map((access) => [access.workspace.id, access.workspace]))

        const { relations, order, take } = params ?? {}
        // The expert directory contains current publications. History is queried separately.
        const accountWhere = {
            ...this.withOrganizationAccountScope(transformWhere<Xpert>(params?.where ?? {}) ?? {}),
            latest: true
        }

        const where = {
            ...accountWhere,
            publishAt: Not(IsNull()),
            createdById: userId
        }

        const xpertsCreatedByUser = await this.findAll({
            where,
            relations,
            order,
            take
        })

        const xpertsInUserWorkspaces = accountWorkspaces.length
            ? await this.repository.find({
                  where: {
                      ...accountWhere,
                      publishAt: Not(IsNull()),
                      workspaceId: In(accountWorkspaces.map((workspace) => workspace.id))
                  },
                  relations,
                  order,
                  take
              })
            : []

        const allXperts = uniqBy([...xpertsCreatedByUser.items, ...xpertsInUserWorkspaces], 'id')
        allXperts.forEach((xpert) => {
            const workspace = xpert.workspaceId ? workspaceById.get(xpert.workspaceId) : null
            if (workspace) {
                xpert.workspace = workspace
            }
        })

        return {
            items: allXperts.map((item) => new XpertIdentiDto(item)),
            total: allXperts.length
        }
    }

    private filterOrganizationAccountWorkspaces(workspaces: XpertWorkspace[]) {
        const organizationId = RequestContext.getOrganizationId()
        if (!organizationId) {
            return workspaces
        }

        return workspaces.filter((workspace) => workspace.organizationId === organizationId)
    }

    private withOrganizationAccountScope(where: FindOptionsWhere<Xpert>) {
        const organizationId = RequestContext.getOrganizationId()
        if (!organizationId) {
            return where
        }

        return {
            ...where,
            organizationId
        }
    }

    async getTeam(id: string, options?: OptionParams<Xpert>) {
        const { relations } = options ?? {}
        const team = await this.findOne(id, {
            relations: uniq([...(relations ?? []), 'agents', 'toolsets', 'knowledgebases'])
        })
        return team
    }

    async findOneByIdWithinTenant(
        id: string,
        options?: Partial<Pick<OptionParams<Xpert>, 'relations' | 'select' | 'withDeleted'>>
    ) {
        const tenantId = RequestContext.currentTenantId()

        const entity = await this.repository.findOne({
            ...(options ?? {}),
            where: {
                id,
                tenantId
            }
        })

        if (!entity) {
            throw new NotFoundException(`Not found xpert '${id}' in current tenant`)
        }

        return entity
    }

    async assertCanAuthorById(id: string, resolvedWorkspaceId?: string | null): Promise<void> {
        assertAuthoringUser()
        const xpert = await this.findOneByIdWithinTenant(id, {
            select: ['id', 'organizationId', 'workspaceId', 'createdById', 'businessAreaId']
        })

        if (xpert.businessAreaId)
            await this.commandBus.execute(new AssertBusinessAreaAccessCommand(xpert.businessAreaId, 'publish'))

        const persistedWorkspaceId = xpert.workspaceId?.trim()
        if (persistedWorkspaceId) {
            await this.workspaceAccessService.assertCanAuthor(persistedWorkspaceId)
        } else {
            const isCreator = xpert.createdById === RequestContext.currentUserId()
            const isCurrentOrganization =
                (xpert.organizationId ?? null) === (RequestContext.getOrganizationId() ?? null)
            if (!isCreator || !isCurrentOrganization) {
                throw new ForbiddenException('Access denied to xpert')
            }
        }

        const targetWorkspaceId = resolvedWorkspaceId?.trim()
        if (targetWorkspaceId && targetWorkspaceId !== persistedWorkspaceId) {
            await this.workspaceAccessService.assertCanAuthor(targetWorkspaceId)
        }
    }

    async save(entity: Xpert) {
        if (entity.id) await this.assertCanAuthorById(entity.id)
        if (entity.businessAreaId)
            await this.commandBus.execute(new AssertBusinessAreaAccessCommand(entity.businessAreaId, 'publish'))
        await this.validateTagAssociations(entity)
        const saved = await super.save(normalizeXpertExecutionConfig(entity.id ? withoutChatApp(entity) : entity))
        if (entity.id && entity.app !== undefined) saved.app = entity.app
        return saved
    }

    async validateTagAssociations(entity: DeepPartial<Xpert>) {
        await assertValidTagAssociations(this.repository, this.workspaceAccessService, entity, TagCategoryEnum.XPERT)
    }

    /** Version backups inherit the source's persisted links, including stopped tags. */
    async createVersionBackup(entity: DeepPartial<Xpert>, sourceId: string) {
        await assertValidTagAssociations(
            this.repository,
            this.workspaceAccessService,
            entity,
            TagCategoryEnum.XPERT,
            sourceId
        )
        return super.create(
            normalizeXpertExecutionConfig({
                ...entity,
                workspaceDataScope: entity.workspaceDataScope ?? DEFAULT_XPERT_WORKSPACE_DATA_SCOPE
            })
        )
    }

    async saveDraft(id: string, draft: TXpertTeamDraft) {
        const xpert = await this.findOne(id)
        await this.prepareDraft(xpert, draft)
        await super.save(withoutChatApp(xpert))
        return xpert.draft
    }

    async saveSettingsDraft(snapshot: Xpert, draft: TXpertTeamDraft, revision: string) {
        await this.assertCanAuthorById(snapshot.id, snapshot.workspaceId)
        checkDraftRevision(snapshot, revision)
        await this.prepareDraft(snapshot, draft)
        // Validation can await providers. Lock only the final comparison and write, never the provider calls.
        return this.repository.manager.transaction(async (manager) => {
            const repo = manager.getRepository(Xpert)
            const where = { id: snapshot.id, tenantId: snapshot.tenantId, organizationId: snapshot.organizationId }
            const current = await repo.findOne({
                where,
                loadEagerRelations: false,
                lock: { mode: 'pessimistic_write' }
            })
            checkDraftRevision(current, revision)
            await manager
                .getRepository<Pick<Xpert, 'id' | 'draft'>>(Xpert)
                .update(current.id, { draft: snapshot.draft })
            return draftRevision(await repo.findOneOrFail({ where, loadEagerRelations: false }))
        })
    }

    private async prepareDraft(xpert: Xpert, draft: TXpertTeamDraft) {
        if (xpert.businessAreaId)
            await this.commandBus.execute(new AssertBusinessAreaAccessCommand(xpert.businessAreaId, 'publish'))
        const templateSource = draft.team?.options?.templateSource
        if (templateSource) {
            xpert.options = {
                ...(xpert.options ?? {}),
                templateSource
            }
        }
        xpert.draft = {
            ...draft,
            nodes: normalizeMiddlewareNodes(draft.nodes),
            team: {
                ...draft.team,
                agentConfig: normalizeXpertAgentConfig(draft.team?.agentConfig),
                workspaceDataScope: xpert.workspaceDataScope ?? DEFAULT_XPERT_WORKSPACE_DATA_SCOPE,
                updatedAt: new Date(),
                updatedById: RequestContext.currentUserId()
            }
        } as TXpertTeamDraft

        xpert.draft.checklist = await this.validate(xpert.draft, {
            tenantId: xpert.tenantId,
            organizationId: xpert.organizationId,
            xpertId: xpert.id,
            creatorId: xpert.createdById
        })
    }

    async updateDraft(id: string, draft: Partial<TXpertTeamDraft>) {
        const xpert = await this.findOne(id)
        xpert.draft = await this.prepareDraftUpdate(xpert, draft)
        await this.repository.save(withoutChatApp(xpert))
        return xpert.draft
    }

    async listMcpBindingTargets(workspaceId: string, toolsetId: string) {
        await this.assertWorkspaceAuthoringAccess(workspaceId)
        const { items } = await this.findAll({
            where: { workspaceId, type: XpertTypeEnum.Agent, latest: true },
            select: {
                id: true,
                name: true,
                title: true,
                active: true,
                draft: true,
                graph: true,
                businessAreaId: true,
                options: true,
                agent: { key: true, toolsetIds: true }
            },
            relations: ['agent'],
            loadRelationIds: { relations: ['toolsets'], disableMixedMap: true }
        })
        return (await authorableAssistants(items, this.commandBus))
            .filter((item) => item.active !== false)
            .map(({ id, name, title, draft, graph, agent, toolsets, options }) => {
                // Match the editable main agent, including removals in an unpublished draft.
                const main = draft?.team?.agent?.key ?? agent?.key
                const nodes = draft?.nodes ?? graph?.nodes
                const connections = draft?.connections ?? graph?.connections
                if (nodes && connections) {
                    const { linked, locked, enabled } = bindingState(
                        { nodes, connections },
                        main,
                        toolsetId,
                        draft?.team ?? { options }
                    )
                    return {
                        id,
                        name,
                        title,
                        linked,
                        ...(locked ? { locked } : {}),
                        ...(linked && enabled ? { enabled } : {})
                    }
                }
                return {
                    id,
                    name,
                    title,
                    linked:
                        agent?.toolsetIds?.includes(toolsetId) ??
                        toolsets?.some((toolset) => toolset.id === toolsetId) ??
                        false
                }
            })
    }

    async bindMcpToolset(
        id: string,
        workspaceId: string,
        toolsetId: string,
        enabled: string[] | null,
        preview = false
    ) {
        await this.assertWorkspaceAuthoringAccess(workspaceId)
        const assistant = await this.findOne(id, { relations: ['agent', 'agent.copilotModel', 'copilotModel'] })
        const tenantId = RuntimeRequestContext.currentTenantId()
        const organizationId = RuntimeRequestContext.getOrganizationId()
        if (
            !tenantId ||
            !organizationId ||
            assistant.tenantId !== tenantId ||
            assistant.organizationId !== organizationId ||
            assistant.workspaceId !== workspaceId ||
            assistant.type !== XpertTypeEnum.Agent
        )
            throw invalidSetup()
        const scope = { tenantId, organizationId, workspaceId }
        const toolset = await this.repository.manager.findOne(XpertToolset, {
            where: { ...scope, id: toolsetId, category: XpertToolsetCategoryEnum.MCP },
            relations: ['tools']
        })
        if (!toolset) throw invalidSetup()
        const snapshot = enabled ? await readToolSnapshot(this.repository.manager, toolset) : undefined
        const { draft: saved, graph } = assistant
        const nodes = saved?.nodes ?? graph?.nodes
        const connections = saved?.connections ?? graph?.connections
        if (!nodes || !connections) throw invalidSetup()
        // Publication clears the draft. Seed only editable team fields, keeping any pending edits.
        const draft: TXpertTeamDraft = structuredClone({
            team: {
                ...pick(assistant, [
                    'id',
                    'name',
                    'type',
                    'workspaceId',
                    'title',
                    'titleCN',
                    'description',
                    'avatar',
                    'starters',
                    'tags',
                    'copilotModel',
                    'copilotModelId',
                    'agentConfig',
                    'summarize',
                    'features',
                    'commandProfile',
                    'options'
                ]),
                ...saved?.team,
                agent: saved?.team?.agent ?? assistant.agent
            },
            nodes,
            connections,
            savedAt: new Date()
        })
        const changed = editMcpBinding(draft, toolset, enabled, snapshot)
        if (preview) {
            const agentKey = draft.team.agent.key
            const { node, edge, enabled: selection } = bindingState(draft, agentKey, toolsetId, draft.team)
            const originalNode = nodes.find((n) => n.type === 'toolset' && n.key === toolsetId)
            // A preview is a single reference, never the contents of another draft or service credentials.
            return {
                agentKey,
                enabled: enabled ? selection : null,
                key:
                    (node?.type === 'toolset' && node.entity.name) ||
                    (originalNode?.type === 'toolset' && originalNode.entity.name) ||
                    toolset.name,
                node:
                    node?.type === 'toolset'
                        ? {
                              key: node.key,
                              type: node.type,
                              position: node.position,
                              entity: pick(node.entity, ['id', 'name', 'type', 'category'])
                          }
                        : undefined,
                edge: edge ? pick(edge, ['key', 'type', 'from', 'to', 'required']) : undefined
            }
        }
        if (!changed) return
        // TypeORM replaces one JSON column. Keep QueryDeepPartialEntity from expanding the recursive draft graph.
        const draftColumn: object = await this.prepareDraftUpdate(assistant, draft)

        // Keep validation outside the row lock, then reject a stale graph before writing only the draft.
        await this.repository.manager.transaction(async (manager) => {
            const repository = manager.getRepository(Xpert)
            const where = { ...scope, id, type: XpertTypeEnum.Agent }
            const current = await repository.findOne({
                where,
                select: ['id', 'updatedAt', 'version', 'draft', 'graph', 'businessAreaId'],
                loadEagerRelations: false,
                lock: { mode: 'pessimistic_write' }
            })
            if (
                !current ||
                current.version !== assistant.version ||
                current.businessAreaId !== assistant.businessAreaId ||
                !isEqual(current.updatedAt, assistant.updatedAt) ||
                !isEqual(current.draft, saved) ||
                !isEqual(current.graph, graph)
            )
                throw new ConflictException(t('server-ai:Error.AssistantConfigurationStale'))
            await repository.update(where, { draft: draftColumn })
        })
    }

    private async prepareDraftUpdate(xpert: Xpert, draft: Partial<TXpertTeamDraft>) {
        if (xpert.businessAreaId)
            await this.commandBus.execute(new AssertBusinessAreaAccessCommand(xpert.businessAreaId, 'publish'))
        const currentDraft: Partial<TXpertTeamDraft> = xpert.draft ?? {}
        const nextDraft: Partial<TXpertTeamDraft> = {
            ...currentDraft,
            ...draft,
            team: {
                ...(currentDraft.team ?? {}),
                ...(draft.team ?? {}),
                agentConfig: normalizeXpertAgentConfig({ ...currentDraft.team, ...draft.team }.agentConfig),
                workspaceDataScope: xpert.workspaceDataScope ?? DEFAULT_XPERT_WORKSPACE_DATA_SCOPE,
                updatedAt: new Date(),
                updatedById: RequestContext.currentUserId()
            }
        }

        if (Object.prototype.hasOwnProperty.call(draft, 'nodes')) {
            nextDraft.nodes = normalizeMiddlewareNodes(draft.nodes)
        }
        if (Object.prototype.hasOwnProperty.call(draft, 'connections')) {
            nextDraft.connections = draft.connections
        }

        const draftForValidation = {
            ...nextDraft,
            nodes: nextDraft.nodes ?? xpert.graph?.nodes ?? [],
            connections: nextDraft.connections ?? xpert.graph?.connections ?? []
        } as TXpertTeamDraft
        nextDraft.checklist = await this.validate(draftForValidation, {
            tenantId: xpert.tenantId,
            organizationId: xpert.organizationId,
            xpertId: xpert.id,
            creatorId: xpert.createdById
        })

        return nextDraft as TXpertTeamDraft
    }

    async validate(draft: TXpertTeamDraft, context?: XpertDraftValidateEvent['context']) {
        const freeNodeValidator = new FreeNodeValidator()

        const results: ChecklistItem[] = []

        const res = await freeNodeValidator.validate(draft)
        results.push(...res)

        // More validators events
        const validators = await this.eventEmitter.emitAsync(
            EventNameXpertValidate,
            new XpertDraftValidateEvent(draft, context)
        )
        validators.forEach((items) => {
            if (items) {
                results.push(...items)
            }
        })
        return results
    }

    async publish(
        id: string,
        newVersion: boolean,
        environmentId: string | null | undefined,
        notes: string,
        marketplace?: TXpertPublishMarketplaceInput,
        businessAreaId?: string | null
    ) {
        return await this.commandBus.execute(
            new XpertPublishCommand(id, newVersion, environmentId, notes, marketplace, businessAreaId)
        )
    }

    async allVersions(id: string) {
        const xpert = await this.findOne(id)
        const { items: allVersions } = await this.findAll({
            where: {
                workspaceId: xpert.workspaceId ?? IsNull(),
                type: xpert.type,
                slug: xpert.slug
            }
        })

        return allVersions.map((item) => ({
            id: item.id,
            version: item.version,
            latest: item.latest,
            publishAt: item.publishAt,
            releaseNotes: item.releaseNotes
        }))
    }

    async setAsLatest(id: string) {
        const xpert = await this.findOne(id)
        if (!xpert.latest) {
            await this.assertCanAuthorById(id)
            const { items: xperts } = await this.findAll({
                where: {
                    workspaceId: xpert.workspaceId ?? IsNull(),
                    type: xpert.type,
                    slug: xpert.slug,
                    latest: true
                }
            })

            await this.repository.manager.transaction((manager) => activateVersion(manager, xpert, xperts))
        }
    }

    async deleteXpert(id: string) {
        const xpert = await this.findOne(id)

        if (xpert.latest) {
            // Delete all versions if it is latest version
            return await this.softDelete({ name: xpert.name, deletedAt: IsNull() })
        } else {
            // Delete current version team
            return await this.softDelete(xpert.id)
        }
    }

    async getUserGroups(id: string, organizationId?: string) {
        this.assertSharingOrganization(organizationId)
        await this.sharing.assertManage(id, this.repository.manager, true)
        return (await this.sharing.get(id)).groups
    }

    async updateUserGroups(id: string, ids: string[], organizationId?: string) {
        this.assertSharingOrganization(organizationId)
        return this.sharing.setGroups(id, ids)
    }

    private assertSharingOrganization(organizationId?: string) {
        if (organizationId && organizationId !== RequestContext.getOrganizationId())
            throw new ForbiddenException(t('server-ai:Error.AssistantSharingForbidden'))
    }

    async getUserGroupAuthorizations(groupId?: string, organizationId?: string) {
        this.assertSharingOrganization(organizationId)
        return this.sharing.getGroupAuthorizations(groupId)
    }

    async updateUserGroupAuthorizations(groupId: string, xpertIds: string[], organizationId?: string) {
        this.assertSharingOrganization(organizationId)
        return this.sharing.updateGroupAuthorizations(groupId, xpertIds)
    }

    async findBySlug(slug: string, relations?: string[]) {
        return await this.repository.findOne({
            where: {
                slug,
                latest: true,
                publishAt: Not(IsNull())
            },
            relations: uniq((relations ?? []).concat(['user', 'createdBy', 'organization']))
        })
    }

    async findPublicChatAppXpert(identifier: string, relations?: string[]) {
        const normalized = identifier?.trim()
        if (!normalized) {
            throw new NotFoundException(`Not found public xpert '${identifier}'`)
        }

        const where = UUID_PATTERN.test(normalized)
            ? {
                  id: normalized,
                  latest: true,
                  publishAt: Not(IsNull())
              }
            : {
                  slug: normalized,
                  latest: true,
                  publishAt: Not(IsNull())
              }

        const xpert = await this.repository.findOne({
            where,
            relations: uniq((relations ?? []).concat(['user', 'createdBy', 'organization', 'workspace']))
        })

        if (!xpert?.app?.enabled || !xpert.app.public || xpert.active === false) {
            throw new NotFoundException(`Not found public xpert '${identifier}'`)
        }

        return xpert
    }

    async getTriggerProviders() {
        return this.triggerRegistry.list().map((provider) => ({
            ...provider.meta
        }))
    }

    async getSandboxProviders() {
        return this.sandboxService.listProviders()
    }
}

// Runtime callers cannot omit the availability check by requesting only selected fields.
function runtimeReadOptions(options: FindOneOptions<Xpert> = {}): FindOneOptions<Xpert> {
    if (!options.select) return options
    return {
        ...options,
        select: Array.isArray(options.select) ? [...options.select, 'active'] : { ...options.select, active: true }
    }
}
