import { primaryRequirements, draftModelRoles, loadRoleSnapshots } from '../../../copilot/llm-defaults'
import { QueryBus } from '@nestjs/cqrs'
import { checkDraftRevision } from '../../shared/draft-revision'
import {
    agentLabel,
    IKnowledgebase,
    IWFNKnowledgeRetrieval,
    IXpert,
    IXpertAgent,
    IXpertToolset,
    buildXpertMarketplaceProfileSnapshot,
    mapTranslationLanguage,
    TXpertGraph,
    TXpertTeamDraft,
    TXpertTeamNode,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import { omit, pick } from '@xpert-ai/server-common'
import { BusinessArea, RequestContext } from '@xpert-ai/server-core'
import { AssertBusinessAreaAccessCommand } from '@xpert-ai/server-core'
import {
    BadRequestException,
    ConflictException,
    HttpException,
    Logger,
    NotFoundException,
    ServiceUnavailableException
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { groupBy, uniq } from 'lodash'
import { I18nService } from 'nestjs-i18n'
import { IsNull, Repository } from 'typeorm'
import { Xpert } from '../../xpert.entity'
import { XpertService } from '../../xpert.service'
import { XpertPublishCommand } from '../publish.command'
import { XpertPublishTriggersCommand } from '../publish-triggers.command'
import { EventName_XpertPublished, normalizeAssistantAllowedModels } from '../../shared/index'
import { PromptWorkflowService } from '../../../prompt-workflow'
import { XpertPrincipalService } from '../../assistant-principal/index'
import { t } from 'i18next'
import { PublicationStore, XpertPublicationPersistence } from '../../publication/publication-persistence'
import { createSpeechModelRepairDraft, hasApplicationSpeechModel } from '../../publication/speech-model-repair'

@CommandHandler(XpertPublishCommand)
export class XpertPublishHandler implements ICommandHandler<XpertPublishCommand> {
    // Nest copies forwardRef instances onto a prototype placeholder; JS private fields cannot follow that copy.
    private readonly logger = new Logger(XpertPublishHandler.name)

    constructor(
        private readonly xpertService: XpertService,
        private readonly i18nService: I18nService,
        private readonly commandBus: CommandBus,
        private readonly eventEmitter: EventEmitter2,
        @InjectRepository(BusinessArea)
        private readonly businessAreaRepository: Repository<BusinessArea>,
        private readonly promptWorkflowService?: PromptWorkflowService,
        private readonly xpertPrincipalService?: XpertPrincipalService,
        private readonly publicationPersistence?: XpertPublicationPersistence,
        private readonly queries?: QueryBus
    ) {}

    public async execute(command: XpertPublishCommand): Promise<Xpert> {
        const { id, newVersion, environmentId, notes, marketplace, businessAreaId } = command
        await this.xpertService.assertCanAuthorById(id)
        const xpert = await this.xpertService.findOne(id, {
            relations: [
                'agent',
                'agent.copilotModel',
                'copilotModel',
                'agents',
                'agents.copilotModel',
                'knowledgebases',
                'toolsets',
                'knowledgebase',
                'userGroups'
            ]
        })

        if (command.expectedRevision !== undefined) checkDraftRevision(xpert, command.expectedRevision)
        if (command.resumePublished) {
            if (
                !xpert.publishAt ||
                xpert.active === false ||
                (command.expectedPublishedVersion !== undefined && xpert.version !== command.expectedPublishedVersion)
            ) {
                throw new ConflictException(t('server-ai:Error.XpertPublicationStale'))
            }
            if (command.expectedPublishedVersion !== undefined && !xpert.options?.pendingPublication) return xpert
            await this.finishPublication(xpert, xpert.options?.pendingPublication?.previousGraph)
            return xpert
        }
        if (xpert.options?.pendingPublication)
            throw new ConflictException(t('server-ai:Error.XpertPublicationActivationPending'))
        if (command.speechToTextModel && hasApplicationSpeechModel(xpert)) return xpert
        const sourceDraft = command.speechToTextModel
            ? createSpeechModelRepairDraft(xpert, command.speechToTextModel)
            : xpert.draft
        if (!sourceDraft) {
            throw new NotFoundException(`No draft found on Xpert '${xpert.name}'`)
        }

        const businessArea =
            businessAreaId === undefined
                ? undefined
                : businessAreaId === null
                  ? null
                  : await this.businessAreaRepository.findOne({
                        where: {
                            id: businessAreaId,
                            tenantId: xpert.tenantId,
                            organizationId: xpert.organizationId ?? IsNull()
                        }
                    })
        if (businessAreaId && !businessArea) {
            throw new BadRequestException(
                t('server-ai:Error.XpertBusinessAreaScopeMismatch', {
                    defaultValue: 'The selected business area is not available in this Xpert scope.'
                })
            )
        }
        if (businessAreaId)
            await this.commandBus.execute(new AssertBusinessAreaAccessCommand(businessAreaId, 'publish'))

        this.logger.verbose(`Draft of xpert '${xpert.name}':\n${JSON.stringify(xpert.draft, null, 2)}`)

        const { items: allVersionXperts } = await this.xpertService.findAll({
            where: {
                workspaceId: xpert.workspaceId ?? IsNull(),
                name: xpert.name
            }
        })

        const allVersions = allVersionXperts.map((_) => _.version)

        if (allVersionXperts.length === 1) {
            xpert.latest = true
        }

        const currentVersion = xpert.version
        // Current version or init version 1
        let version = currentVersion || '1'
        if (newVersion && currentVersion) {
            const versions = currentVersion.split('.')
            versions[versions.length - 1] = `${Number(versions[versions.length - 1]) + 1}`
            version = versions.join('.')
            let index = 0
            while (allVersions.includes(version)) {
                index++
                version = currentVersion + '.' + index
            }
        }

        // Check
        const draft = structuredClone(sourceDraft)
        await loadRoleSnapshots(this.queries, draftModelRoles(draft), undefined, primaryRequirements(draft.team))
        if (this.promptWorkflowService) {
            const commandProfile = draft.team.commandProfile ?? xpert.commandProfile
            if (commandProfile) {
                draft.team.commandProfile = await this.promptWorkflowService.snapshotCommandProfile(
                    xpert.workspaceId,
                    commandProfile
                )
            }
        }
        await this.xpertService.validate(draft, {
            tenantId: xpert.tenantId,
            organizationId: xpert.organizationId,
            xpertId: xpert.id,
            creatorId: xpert.createdById
        })
        this.check(draft)

        // Reject stale selections before backing up versions or writing agents.
        if (draft.team?.tags != null) {
            await this.xpertService.validateTagAssociations({ ...xpert, tags: draft.team.tags })
        }

        // Principal provisioning writes through its own service before the publication row is locked.
        await this.ensurePrincipalUser(xpert)
        const previousGraph = xpert.active === false ? undefined : xpert.graph
        const published = await this.publicationPersistence.run(xpert, async (store) => {
            const next = { ...xpert }
            if (newVersion && currentVersion) await this.saveTeamVersion(next, version, store)
            next.releaseNotes = newVersion ? '' : (next.releaseNotes ?? '')
            next.releaseNotes += (next.releaseNotes ? '\n\n' : '') + notes
            next.environmentId =
                environmentId === undefined ? (xpert.environmentId ?? null) : normalizeEnvironmentId(environmentId)
            if (businessArea !== undefined) {
                next.businessAreaId = businessArea?.id ?? null
                next.businessArea = businessArea
            }
            return this.publish(next, version, draft, marketplace, store)
        })
        try {
            await this.finishPublication(published, previousGraph)
        } catch {
            throw new ServiceUnavailableException({
                code: 'XPERT_PUBLICATION_ACTIVATION_PENDING',
                message: t('server-ai:Error.XpertPublicationActivationPending'),
                version: published.version
            })
        }
        return published
    }

    /**
     * Backup current version
     *
     * @param team Team (leader)
     * @param version New version
     */
    async saveTeamVersion(team: Xpert, version: string, store: PublicationStore) {
        const oldTeam: IXpert = {
            ...omit(team, 'id', 'copilotModelId'),
            latest: false,
            draft: null,
            agent: null,
            agents: null,
            copilotModel: team.copilotModel ? omit(team.copilotModel, 'id') : null
        }

        // Update to new version, leaving space for the old version as a backup
        team.version = version
        await store.advanceVersion(version)
        // backup old version
        const newTeam = await store.createBackup(oldTeam)

        // Copy all agents
        for await (const agent of team.agents) {
            await store.createAgent({
                ...omit(agent, 'id', 'copilotModelId'),
                teamId: newTeam.id,
                copilotModel: agent.copilotModel ? omit(agent.copilotModel, 'id') : null
            })
        }
        await store.createAgent({
            ...omit(team.agent, 'id', 'copilotModelId'),
            xpertId: newTeam.id,
            copilotModel: team.agent.copilotModel ? omit(team.agent.copilotModel, 'id') : null
        })
    }

    /**
     * Publish draft of team to new version
     *
     * @param xpert Xpert
     * @param version New version
     * @param draft Xpert draft
     */
    async publish(
        xpert: Xpert,
        version: string,
        draft: TXpertTeamDraft,
        marketplace?: XpertPublishCommand['marketplace'],
        store?: PublicationStore
    ) {
        if (!store) {
            await this.xpertService.assertCanAuthorById(xpert.id)
            await this.ensurePrincipalUser(xpert)
            const previousGraph = xpert.active === false ? undefined : xpert.graph
            const result = await this.publicationPersistence.run(xpert, (transaction) =>
                this.publish(xpert, version, draft, marketplace, transaction)
            )
            await this.finishPublication(result, previousGraph)
            return result
        }
        this.logger.debug(`Publish Xpert '${xpert.name}' to new version '${version}'`)
        const writes = store

        const xpertOptions = {
            ...(draft.team?.options ?? xpert.options ?? {}),
            pendingPublication: { version, previousGraph: xpert.active === false ? undefined : xpert.graph }
        }
        if (xpertOptions.modelSelection) {
            const primaryModel = xpertOptions.modelSelection.defaultModelRole
                ? null
                : resolveDraftPrimaryCopilotModel(xpert, draft)
            xpertOptions.modelSelection.allowedModels = normalizeAssistantAllowedModels(
                primaryModel,
                xpertOptions.modelSelection.allowedModels ?? []
            )
        }

        const oldAgents = xpert.agents

        // CURD Agents
        if (draft.nodes) {
            const newAgents = []
            const agentNodes = draft.nodes.filter((node) => node.type === 'agent') as (TXpertTeamNode & {
                type: 'agent'
            })[]
            // All relative experts
            const xpertNodes = draft.nodes.filter((node) => node.type === 'xpert') as (TXpertTeamNode & {
                type: 'xpert'
            })[]
            const totalXpertIds = xpertNodes.map(({ key }) => key)
            const totalToolsetIds = []
            const totalKnowledgebaseIds = []
            for await (const node of agentNodes) {
                // Collect toolsetIds
                const toolsetIds = draft.connections
                    .filter((_) => _.type === 'toolset' && _.from === node.key)
                    .map((_) => _.to)
                const knowledgebaseIds = draft.connections
                    .filter((_) => _.type === 'knowledge' && _.from === node.key)
                    .map((_) => _.to)
                totalToolsetIds.push(...toolsetIds)
                totalKnowledgebaseIds.push(...knowledgebaseIds)

                // All relative experts
                const xpertIds = draft.connections
                    .filter((_) => _.type === 'xpert' && _.from === node.key)
                    .map((_) => _.to)
                const collaboratorNames = xpertIds
                    .map((id) => xpertNodes.find((_) => _.key === id)?.entity.name)
                    .filter(Boolean)

                const oldAgent = oldAgents.find((item) => item.key === node.key)
                // Calc the leader of agent
                const conn = draft.connections.find((_) => _.type === 'agent' && _.to === node.key)

                if (oldAgent) {
                    if (oldAgent.updatedAt.getTime() > new Date(node.entity.updatedAt).getTime()) {
                        throw new BadRequestException(
                            await this.i18nService.translate('xpert.Error.AgentOutdated', {
                                lang: mapTranslationLanguage(RequestContext.getLanguageCode()),
                                args: {
                                    agentKey: agentLabel(node.entity)
                                }
                            })
                        )
                    } else {
                        // Update xpert agent
                        const entity = {
                            ...pickXpertAgent(node.entity),
                            leaderKey: conn?.from,
                            toolsetIds,
                            knowledgebaseIds,
                            collaboratorNames
                        }
                        this.logger.verbose(
                            `Update xpert team agent (name/key='${oldAgent.name || oldAgent.key}', id='${oldAgent.id}') with value:\n${JSON.stringify(entity, null, 2)}`
                        )
                        const _entity = await writes.updateAgent(oldAgent.id, entity)
                        node.entity = _entity
                        newAgents.push(_entity)
                    }
                } else if (node.key === xpert.agent.key) {
                    if (xpert.agent.updatedAt.getTime() > new Date(node.entity.updatedAt).getTime()) {
                        throw new BadRequestException(
                            await this.i18nService.translate('xpert.Error.AgentOutdated', {
                                lang: mapTranslationLanguage(RequestContext.getLanguageCode()),
                                args: {
                                    agentKey: agentLabel(node.entity)
                                }
                            })
                        )
                    }
                    // Update primary agent (save the relation updates in agent) before update xpert
                    xpert.agent = await writes.updateAgent(xpert.agent.id, {
                        ...xpert.agent,
                        ...pickXpertAgent(node.entity),
                        toolsetIds,
                        knowledgebaseIds,
                        collaboratorNames
                    })
                    node.entity = xpert.agent
                } else {
                    // Create new xpert agent
                    const newAgent = await writes.createAgent({
                        key: node.key,
                        ...pickXpertAgent(node.entity),
                        tenantId: xpert.tenantId,
                        organizationId: xpert.organizationId,
                        teamId: xpert.id,
                        leaderKey: conn?.from,
                        toolsetIds,
                        knowledgebaseIds,
                        collaboratorNames
                    })
                    newAgents.push(newAgent)
                }
            }

            // Hidden primary agent
            if (!xpert.agent.options?.hidden && !agentNodes.some((_) => _.key === xpert.agent.key)) {
                xpert.agent = await writes.updateAgent(xpert.agent.id, {
                    options: {
                        ...(xpert.agent.options ?? {}),
                        hidden: true
                    }
                })
            }

            // Delete unused agents
            for await (const agent of oldAgents) {
                if (!newAgents.some((_) => _.id === agent.id)) {
                    await writes.deleteAgent(agent.id)
                }
            }

            // Collect knowledgebases in workflow nodes
            draft.nodes
                .filter((node) => node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.KNOWLEDGE)
                .forEach((node) => {
                    const knowledgebases = (<IWFNKnowledgeRetrieval>node.entity).knowledgebases
                    if (knowledgebases) {
                        totalKnowledgebaseIds.push(...knowledgebases)
                    }
                })

            // Update agents relative info
            xpert.agents = newAgents
            xpert.toolsets = uniq(totalToolsetIds).map((id) => ({ id }) as IXpertToolset)
            xpert.knowledgebases = uniq(totalKnowledgebaseIds).map((id) => ({ id }) as IKnowledgebase)
            xpert.executors = uniq(totalXpertIds).map((id) => ({ id }) as IXpert)
            // Recording graph node positions
            xpert.options ??= {}
            draft.nodes.forEach((node) => {
                xpertOptions[node.type] ??= {}
                xpertOptions[node.type][node.key] ??= {}
                xpertOptions[node.type][node.key].position = node.position
                xpertOptions[node.type][node.key].size = node.size
            })
            xpert.graph = pick(draft, 'nodes', 'connections') as TXpertGraph
        }

        // Update basic info
        if (draft.team) {
            xpert.title = draft.team.title
            xpert.titleCN = draft.team.titleCN
            xpert.description = draft.team.description
            xpert.avatar = draft.team.avatar
            xpert.starters = draft.team.starters
            xpert.tags = draft.team.tags?.map((t) => ({ id: t.id }))
            xpert.copilotModel = draft.team.copilotModel
            if (xpertOptions.modelSelection?.defaultModelRole) xpert.copilotModelId = null
            xpert.agentConfig = draft.team.agentConfig
            xpert.summarize = draft.team.summarize
            xpert.features = draft.team.features
            xpert.commandProfile = draft.team.commandProfile
            xpert.options = xpertOptions
        }

        xpert.marketplace = buildXpertMarketplaceProfileSnapshot(marketplace ?? xpert.marketplace, draft)

        // Update new version
        xpert.version = version
        xpert.draft = null
        xpert.publishAt = new Date()
        xpert.active = true
        xpert.agent = undefined // Avoid updating the primary agent again and causing `updatedAt` inconsistency

        const _xpert = await writes.saveTeam(xpert)
        return _xpert
    }

    private async finishPublication(xpert: Xpert, previousGraph?: TXpertGraph) {
        // USER_XPERT sessions run as the real user, but scheduled/background
        // execution still needs a stable assistant principal prepared at publish.
        await this.ensurePrincipalUser(xpert)

        // Publish triggers
        await this.commandBus.execute(
            new XpertPublishTriggersCommand(xpert, {
                strict: true,
                previousGraph
            })
        )

        await this.eventEmitter.emitAsync(EventName_XpertPublished, xpert)
        await this.publicationPersistence.completeActivation(xpert)
    }

    private async ensurePrincipalUser(xpert: Xpert) {
        if (xpert.userId || !this.xpertPrincipalService) {
            return
        }

        const principalUser = await this.xpertPrincipalService.ensurePrincipalUser(xpert)
        xpert.userId = principalUser.id
    }

    check(draft: TXpertTeamDraft) {
        // Check all nodes have been connected
        if (draft.nodes?.length > 1) {
            draft.nodes
                .filter((_) => !(_.type === 'workflow' && _.entity.type === WorkflowNodeTypeEnum.NOTE))
                .forEach((node) => {
                    if (
                        !draft.connections.some(
                            (connection) => connection.from?.startsWith(node.key) || connection.to === node.key
                        )
                    ) {
                        throw new HttpException(`There are free Xpert agents!`, 500)
                    }
                })
            const nameGroups = groupBy(
                draft.nodes.filter((_) => _.type !== 'workflow' && _.entity.name).map(({ entity }) => entity),
                'name'
            )
            const names = Object.entries(nameGroups)
                .map(([name, nodes]) => [name, nodes.length])
                .filter(([, length]: [string, number]) => length > 1)
            if (names.length) {
                throw new HttpException(`There are the following duplicate names: ${names}`, 500)
            }
        }
    }
}

function resolveDraftPrimaryCopilotModel(xpert: Xpert, draft: TXpertTeamDraft) {
    const primaryKey = draft.team?.agent?.key ?? xpert.agent?.key
    const primaryNode = draft.nodes?.find(
        (node) => node.type === 'agent' && (node.key === primaryKey || node.entity?.key === primaryKey)
    )
    // A complete draft node is authoritative, including an empty model meaning inheritance.
    const agentModel = primaryNode?.type === 'agent' ? primaryNode.entity.copilotModel : xpert.agent?.copilotModel
    return agentModel ?? draft.team?.copilotModel ?? xpert.copilotModel
}

function normalizeEnvironmentId(environmentId: string | null | undefined): string | null {
    const normalized = environmentId?.trim()
    return normalized || null
}

/**
 * Select the properties of agent to update or create from the draft
 *
 * @param agent Draft
 * @returns
 */
export function pickXpertAgent(agent: Partial<IXpertAgent>) {
    return {
        ...pick(
            agent,
            'name',
            'title',
            'description',
            'avatar',
            'prompt',
            'promptTemplates',
            'parameters',
            'outputVariables',
            'options',
            'leaderKey', // todo
            'collaboratorNames',
            'toolsetIds',
            'knowledgebaseIds'
        ),
        // Legacy clients omit cleared fields in JSON. TypeORM needs null to remove the old binding.
        copilotModel: agent.copilotModel ?? null,
        copilotModelId: agent.copilotModel?.id ?? null
    }
}
