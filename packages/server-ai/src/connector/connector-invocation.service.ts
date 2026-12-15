import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { t } from 'i18next'
import {
    ConnectorInvocationRuntimeCapability,
    RequestContext,
    type AgentMiddlewareRuntimeScope,
    type ConnectorBackgroundAssistantContext,
    type ConnectorInvocationListOptions,
    type ConnectorInvocationScopedApi,
    type ConnectorInvocationRequest,
    type ConnectorInvocationResult,
    type ConnectorInvocationRuntimeApi,
    type ConnectorInvocationTarget,
    type ConnectorOperationEffect,
    type ConnectorOperationProvider,
    type ConnectorOperationExecutionContext
} from '@xpert-ai/plugin-sdk'
import { XpertTypeEnum, type IXpert, type TXpertTeamNode } from '@xpert-ai/contracts'
import { isUUID } from 'class-validator'
import { applicationAssistantResources } from '../plugin-resource/application/application-assistant-resources'
import {
    getConnectorMiddlewareScope,
    intersectConnectorGrants,
    type ConnectorGraphGrants
} from '../shared/agent/connector-runtime'
import { getRuntimeEnabledMiddlewareNodes } from '../shared/agent/middleware'
import { RuntimeCapabilityProvider } from '../shared/runtime/runtime-capability-provider.decorator'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { XpertWorkspace } from '../xpert-workspace/workspace.entity'
import { XpertProject } from '../xpert-project/entities/project.entity'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { XpertProjectXpertBindingService } from '../xpert-project/services/project-xpert-binding.service'
import { GetAccessiblePublishedXpertQuery } from '../xpert/published-agent/get-accessible-published-xpert.query'
import { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'
import { Connector } from './connector.entity'
import {
    assertExpectedConnector,
    ConnectorCredentialChangedError,
    bindingChanged,
    bindingNotConfigured,
    bindingUnhealthy,
    expectsConnector
} from './connector-binding-identity'
import { invocationErrorCode, publicOperationError } from './connector-operation-error'
import { ConnectorProviderService } from './connector-provider.service'
import { ConnectorService } from './connector.service'

type InstallationAccess = { workspaceId: string; bindingIds: Set<string> }

type AuthorizedInvocation = ConnectorGraphGrants & {
    installation?: InstallationAccess
    tenantId: string
    organizationId: string | null
    projectId: string | null
    allowedWorkspaceIds: string[]
    actorUserId: string | null
    xpertId: string
    jobSource?: string
    allowedEffects?: readonly ConnectorOperationEffect[]
}

type Authorize = () => Promise<AuthorizedInvocation>

@Injectable()
export class ConnectorInvocationRuntimeService implements ConnectorInvocationRuntimeApi {
    private readonly logger = new Logger(ConnectorInvocationRuntimeService.name)

    constructor(
        @InjectRepository(Connector)
        private readonly connectorRepository: Repository<Connector>,
        @InjectRepository(XpertProject)
        private readonly projectRepository: Repository<XpertProject>,
        @InjectRepository(XpertWorkspace)
        private readonly workspaceRepository: Repository<XpertWorkspace>,
        @InjectRepository(PluginApplicationInstallation)
        private readonly installationRepository: Repository<PluginApplicationInstallation>,
        @Inject(ConnectorService)
        private readonly connectors: ConnectorService,
        @Inject(ConnectorProviderService)
        private readonly connectorProviders: ConnectorProviderService,
        @Inject(XpertWorkspaceAccessService)
        private readonly workspaceAccessService: XpertWorkspaceAccessService,
        @Inject(XpertProjectAccessService)
        private readonly projectAccessService: XpertProjectAccessService,
        @Inject(XpertProjectXpertBindingService)
        private readonly projectXpertBindingService: XpertProjectXpertBindingService,
        private readonly queries: QueryBus
    ) {}

    readonly listOperations: ConnectorInvocationRuntimeApi['listOperations'] = rejectUnscopedInvocation
    readonly invoke: ConnectorInvocationRuntimeApi['invoke'] = rejectUnscopedInvocation

    createScopedApi(scope: AgentMiddlewareRuntimeScope, draft?: ConnectorGraphGrants): ConnectorInvocationRuntimeApi {
        return {
            ...this.bind(() => this.authorizeInteractive(scope, draft)),
            forBackgroundAssistant: () => {
                throw new ForbiddenException(accessDeniedMessage())
            }
        }
    }

    forBackgroundAssistant(principal: ConnectorBackgroundAssistantContext): ConnectorInvocationScopedApi {
        const tenantId = normalizeOptional(principal?.tenantId)
        const xpertId = normalizeOptional(principal?.xpertId)
        const jobSource = normalizeOptional(principal?.jobSource)
        if (!tenantId || !xpertId || !jobSource) throw new ForbiddenException(accessDeniedMessage())
        const initiatedByUserId = normalizeOptional(principal.initiatedByUserId)
        if (principal.initiatedByUserId != null && (!initiatedByUserId || !isUUID(initiatedByUserId))) {
            throw new BadRequestException(t('server-ai:Error.ConnectorScopeInvalid'))
        }
        const snapshot = {
            ...principal,
            tenantId,
            xpertId,
            jobSource,
            initiatedByUserId,
            allowedEffects: principal.allowedEffects?.slice()
        }
        return this.bind(() => this.authorizeBackground(snapshot))
    }

    private bind(authorize: Authorize): ConnectorInvocationScopedApi {
        return {
            listOperations: (target, options) => this.listAuthorized(authorize, target, options),
            invoke: (request) => this.invokeAuthorized(authorize, request)
        }
    }

    private async operationStrategy(provider: string, organizationId: string | undefined, tenantId: string) {
        try {
            return await this.connectorProviders.getRuntime(provider, organizationId, tenantId)
        } catch (error) {
            if (error instanceof ForbiddenException) throw new ForbiddenException(accessDeniedMessage())
            if (error instanceof NotFoundException) throw new NotFoundException(operationsUnsupportedMessage(provider))
            if (error instanceof BadRequestException) throw bindingUnhealthy()
            throw publicOperationError(error, 'discovery')
        }
    }

    private async listAuthorized(
        authorize: Authorize,
        target: ConnectorInvocationTarget,
        options?: ConnectorInvocationListOptions
    ) {
        const container = await authorize()
        const binding = await this.resolveBinding(container, target)
        const strategy = await this.operationStrategy(
            binding.provider,
            binding.organizationId ?? undefined,
            binding.tenantId
        )
        if (!strategy.operations) throw new BadRequestException(operationsUnsupportedMessage(binding.provider))
        const operations = listProviderOperations(strategy.operations)
            .filter(({ effect }) => !effectDenial(container, binding, effect, options?.allowedEffects))
            .map((descriptor) => ({ ...descriptor }))
        const identity = await this.checkIdentity(binding, container, target)
        return { ...identity, bindingId: binding.id, provider: binding.provider, operations }
    }

    private async invokeAuthorized<T>(
        authorize: Authorize,
        request: ConnectorInvocationRequest
    ): Promise<ConnectorInvocationResult<T>> {
        const operationName = normalizeOptional(request?.operation)
        if (!operationName) throw new ForbiddenException(accessDeniedMessage())
        const container = await authorize()
        const binding = await this.resolveBinding(container, request, operationName, request.allowedEffects)
        let denial: string | undefined
        let result: ConnectorInvocationResult<T>
        try {
            const strategy = await this.operationStrategy(
                binding.provider,
                binding.organizationId ?? undefined,
                binding.tenantId
            )
            if (!strategy.operations) {
                denial = 'operations_unsupported'
                throw new BadRequestException(operationsUnsupportedMessage(binding.provider))
            }
            const descriptor = listProviderOperations(strategy.operations).find((item) => item.name === operationName)
            if (!descriptor) {
                denial = 'operation_not_declared'
                throw new BadRequestException(operationNotDeclaredMessage(binding.provider, operationName))
            }

            denial = effectDenial(container, binding, descriptor.effect, request.allowedEffects)
            if (denial) throw new ForbiddenException(accessDeniedMessage())

            assertExpectedConnector(binding, request)
            const resolved = await this.connectors
                .resolveSharedConnectorCredential(binding, strategy)
                .catch((error: unknown) => {
                    if (error instanceof ForbiddenException) throw new ForbiddenException(accessDeniedMessage())
                    if (error instanceof ConnectorCredentialChangedError) throw bindingChanged()
                    const safe = publicOperationError(error, 'credential')
                    if (
                        error instanceof BadRequestException &&
                        safe.code === 'operation_failed' &&
                        safe.reason === 'configuration'
                    )
                        throw bindingUnhealthy()
                    throw safe
                })
            const identity = assertExpectedConnector(binding, request)
            if (expectsConnector(request)) {
                // Projection can await remote I/O. Recheck the current graph and effective binding before dispatch.
                const latest = await authorize()
                const current = await this.resolveBinding(latest, request, operationName, request.allowedEffects)
                denial = effectDenial(latest, current, descriptor.effect, request.allowedEffects)
                if (denial) throw new ForbiddenException(accessDeniedMessage())
                const verified = assertExpectedConnector(current, request)
                if (verified.connectorVersion !== identity.connectorVersion) throw bindingChanged()
            }
            const executionContext: ConnectorOperationExecutionContext = {
                scope: {
                    tenantId: binding.tenantId,
                    organizationId: binding.organizationId ?? null
                },
                bindingId: binding.id,
                provider: binding.provider,
                authMethodId: resolved.authMethodId,
                credentials: resolved.credentials,
                ...(request.signal ? { signal: request.signal } : {})
            }
            let output: unknown
            try {
                output = await strategy.operations.invoke(operationName, request.input ?? {}, executionContext)
            } catch (error) {
                throw publicOperationError(error, 'dispatch')
            }
            result = {
                ...identity,
                bindingId: binding.id,
                provider: binding.provider,
                operation: operationName,
                effect: descriptor.effect,
                output: output as T
            }
        } catch (error) {
            await this.tryRecordAudit(binding, container, 'denied', denial ?? invocationErrorCode(error))
            throw error
        }
        await this.tryRecordAudit(binding, container, 'resolved', null)
        return result
    }

    private async authorizeInteractive(
        scope: AgentMiddlewareRuntimeScope,
        draft?: ConnectorGraphGrants
    ): Promise<AuthorizedInvocation> {
        const { tenantId, userId, xpertId, viewHost } = scope
        const organizationId = scope.organizationId ?? null
        const projectId = normalizeOptional(scope.projectId)
        if (
            !tenantId?.trim() ||
            tenantId !== RequestContext.currentTenantId() ||
            !userId?.trim() ||
            userId !== RequestContext.currentUserId() ||
            organizationId !== (RequestContext.getOrganizationId() ?? null) ||
            !xpertId?.trim() ||
            (viewHost && (viewHost.type !== 'agent' || viewHost.id !== xpertId))
        )
            throw new ForbiddenException(accessDeniedMessage())

        if (draft) {
            if (!viewHost || !scope.workspaceId) throw new ForbiddenException(accessDeniedMessage())
            await this.assertActiveWorkspaceExists(scope.workspaceId, tenantId, organizationId)
            return {
                tenantId,
                organizationId,
                projectId: null,
                allowedWorkspaceIds: [scope.workspaceId],
                xpertId,
                actorUserId: userId,
                ...intersectConnectorGrants(draft, scope)
            }
        }

        const xpert = await this.queries.execute<GetAccessiblePublishedXpertQuery, IXpert>(
            new GetAccessiblePublishedXpertQuery(xpertId, ['workspace', 'agent'])
        )
        if (
            !xpert ||
            xpert.id !== xpertId ||
            xpert.latest !== true ||
            !matchesScope(xpert, tenantId, organizationId) ||
            (scope.workspaceId && scope.workspaceId !== xpert.workspaceId)
        )
            throw new ForbiddenException(accessDeniedMessage())

        let installationId: string | undefined
        if (projectId) {
            await this.projectAccessService.assertCanUseXpert(projectId, xpert.id)
            const { project } = await this.projectAccessService.assertCanRead(projectId)
            if (!project || project.id !== projectId || !matchesScope(project, tenantId, organizationId)) {
                throw new ForbiddenException(accessDeniedMessage())
            }
            installationId = project.applicationInstallationId
        } else {
            if (!xpert.workspaceId) throw new ForbiddenException(accessDeniedMessage())
            await this.assertWorkspaceReadOrRun(xpert.workspaceId)
        }

        return {
            tenantId,
            organizationId,
            projectId,
            xpertId,
            actorUserId: userId,
            ...(await this.resolveWorkspaceAccess(xpert, installationId)),
            ...intersectConnectorGrants(publishedConnectorGrants(xpert, scope.agentKey), scope)
        }
    }

    private async authorizeBackground(principal: ConnectorBackgroundAssistantContext): Promise<AuthorizedInvocation> {
        const { tenantId, xpertId, jobSource } = principal
        const organizationId = principal.organizationId ?? null
        const projectId = normalizeOptional(principal.projectId)
        const current = await this.projectXpertBindingService.resolveCurrentById(xpertId, { tenantId, organizationId })
        if (
            !current ||
            !matchesScope(current, tenantId, organizationId) ||
            (principal.workspaceId && principal.workspaceId !== current.workspaceId)
        ) {
            throw new ForbiddenException(accessDeniedMessage())
        }
        let installationId: string | undefined
        if (projectId) {
            const project = await this.projectRepository.findOne({
                where: { id: projectId, tenantId, organizationId: organizationId ?? IsNull() },
                relations: ['xperts']
            })
            if (
                !project ||
                project.status === 'archived' ||
                !matchesScope(project, tenantId, organizationId) ||
                !this.projectXpertBindingService.contains(project, current)
            ) {
                throw new ForbiddenException(accessDeniedMessage())
            }
            installationId = project.applicationInstallationId
        } else if (!current.workspaceId) {
            throw new ForbiddenException(accessDeniedMessage())
        }
        if (current.workspaceId) await this.assertActiveWorkspaceExists(current.workspaceId, tenantId, organizationId)
        return {
            tenantId,
            organizationId,
            projectId,
            jobSource,
            xpertId: current.id,
            actorUserId: principal.initiatedByUserId ?? null,
            allowedEffects: principal.allowedEffects,
            ...(await this.resolveWorkspaceAccess(current, installationId)),
            ...publishedConnectorGrants(current)
        }
    }

    private async resolveBinding(
        container: AuthorizedInvocation,
        target: ConnectorInvocationTarget,
        operation?: string,
        requested?: readonly ConnectorOperationEffect[]
    ): Promise<Connector> {
        const provider = normalizeOptional(target?.provider)
        if (!provider) throw new ForbiddenException(accessDeniedMessage())
        const bindingId = normalizeOptional(target.bindingId)
        const { tenantId, organizationId, projectId, allowedWorkspaceIds } = container
        const scope = { tenantId, organizationId: organizationId ?? IsNull() }
        const providerGranted = container.connectorProviders.includes(provider)
        if (bindingId) {
            const binding = await this.connectorRepository.findOne({ where: { id: bindingId, ...scope } })
            if (!binding) {
                if (!expectsConnector(target)) throw new ForbiddenException(accessDeniedMessage())
                return this.missingBinding(container, target, provider, operation, requested)
            }
            if (binding.provider !== provider || !isBindingInScope(container, binding)) {
                await this.tryRecordAudit(binding, container, 'denied', 'binding_scope_mismatch')
                throw new ForbiddenException(accessDeniedMessage())
            }
            if (!providerGranted && !hasMatchingPin(container, binding)) return this.denyConnector(container, binding)
            return this.assertSharedBinding(binding, container)
        }

        const where = [
            ...(projectId ? [{ ...scope, provider, scopeType: 'project' as const, projectId }] : []),
            ...allowedWorkspaceIds.map((workspaceId) => ({
                ...scope,
                provider,
                scopeType: 'workspace' as const,
                workspaceId
            }))
        ]
        if (!where.length) throw new ForbiddenException(accessDeniedMessage())
        const candidates = (await this.connectorRepository.find({ where })).filter((binding) =>
            isBindingInScope(container, binding)
        )
        // Select by ownership before inspecting health. An unusable project account blocks implicit fallback.
        const projectBinding = candidates.find((binding) => binding.scopeType === 'project')
        const preferred =
            projectBinding ??
            allowedWorkspaceIds
                .map((workspaceId) => candidates.find((binding) => binding.workspaceId === workspaceId))
                .find(Boolean)
        if (!providerGranted) {
            const pins = candidates.filter((binding) => hasMatchingPin(container, binding))
            if (!pins.length && expectsConnector(target)) {
                return this.missingBinding(container, target, provider, operation, requested)
            }
            if (pins.length !== 1) return this.denyConnector(container, preferred)
            if (projectBinding && projectBinding !== pins[0]) {
                await this.assertSharedBinding(projectBinding, container)
                await this.checkIdentity(projectBinding, container, { provider })
            }
            return this.assertSharedBinding(pins[0], container)
        }
        if (!preferred) return this.missingBinding(container, target, provider, operation, requested)
        return this.assertSharedBinding(preferred, container)
    }

    private async missingBinding(
        container: AuthorizedInvocation,
        target: ConnectorInvocationTarget,
        provider: string,
        operation?: string,
        requested?: readonly ConnectorOperationEffect[]
    ): Promise<never> {
        if (!expectsConnector(target)) throw bindingNotConfigured()
        const pin = container.connectorBindingIds.find(
            (id) => (!target.bindingId || target.bindingId === id) && container.pinnedProviders.get(id) === provider
        )
        const key = pin ? `binding:${pin}` : `provider:${provider}`
        const grants = container.connectorEffectGrants[key]
        if (!grants) throw new ForbiddenException(accessDeniedMessage())
        if (operation) {
            const strategy = await this.operationStrategy(
                provider,
                container.organizationId ?? undefined,
                container.tenantId
            )
            const effect = listProviderOperations(strategy.operations).find((item) => item.name === operation)?.effect
            if (
                !effect ||
                !grants.includes(effect) ||
                (container.allowedEffects && !container.allowedEffects.includes(effect)) ||
                (requested && !requested.includes(effect))
            )
                throw new ForbiddenException(accessDeniedMessage())
        }
        throw bindingChanged()
    }

    private async checkIdentity(
        binding: Connector,
        container: AuthorizedInvocation,
        target: ConnectorInvocationTarget
    ) {
        try {
            return assertExpectedConnector(binding, target)
        } catch (error) {
            await this.tryRecordAudit(binding, container, 'denied', invocationErrorCode(error))
            throw error
        }
    }

    private async denyConnector(container: AuthorizedInvocation, binding?: Connector): Promise<never> {
        if (binding) await this.tryRecordAudit(binding, container, 'denied', 'assistant_connector_not_granted')
        throw new ForbiddenException(accessDeniedMessage())
    }

    private async assertSharedBinding(binding: Connector, container: AuthorizedInvocation): Promise<Connector> {
        if (binding.authorizationMode !== 'shared') {
            const code = 'personal_connector_forbidden'
            await this.tryRecordAudit(binding, container, 'denied', code)
            throw new ForbiddenException({
                statusCode: 403,
                code,
                message: t('server-ai:Error.ConnectorWorkspaceConnectionRequired')
            })
        }
        return binding
    }

    private async resolveWorkspaceAccess(xpert: IXpert, installationId?: string | null) {
        const allowedWorkspaceIds: string[] = []
        appendUnique(allowedWorkspaceIds, xpert.workspaceId)
        if (!installationId) return { allowedWorkspaceIds }

        const { tenantId, organizationId } = xpert
        const installation = await this.installationRepository.findOne({
            where: { id: installationId, tenantId, organizationId: organizationId ?? IsNull() }
        })
        const workspaceId = installation?.workspaceId
        if (!workspaceId || !matchesScope(installation, tenantId, organizationId ?? null))
            return { allowedWorkspaceIds }

        const bindingIds = await this.managedInstallationBindingIds(installation, xpert)
        if (bindingIds.size) appendUnique(allowedWorkspaceIds, workspaceId)
        return { allowedWorkspaceIds, installation: { workspaceId, bindingIds } }
    }

    private async managedInstallationBindingIds(installation: PluginApplicationInstallation, xpert: IXpert) {
        const { workspaceId, tenantId, organizationId } = installation
        const bindingIds = new Set<string>()
        if (installation.status !== 'ready' || !workspaceId) return bindingIds
        const belongsToApplication =
            xpert.workspaceId === workspaceId ||
            installation.xpertId === xpert.id ||
            applicationAssistantResources(installation).some(({ id }) => id === xpert.id)
        if (!belongsToApplication) return bindingIds

        const workspace = await this.workspaceRepository.findOne({
            where: { id: workspaceId, tenantId, organizationId: organizationId ?? IsNull() }
        })
        if (workspace?.status !== 'active') return bindingIds
        for (const [key, id] of Object.entries(installation.resourceRefs ?? {})) {
            if (key.startsWith('connector:') && key.length > 'connector:'.length) bindingIds.add(id)
        }
        return bindingIds
    }

    private async assertActiveWorkspaceExists(workspaceId: string, tenantId: string, organizationId: string | null) {
        const workspace = await this.workspaceRepository.findOne({
            where: {
                id: workspaceId,
                tenantId,
                organizationId: organizationId ?? IsNull()
            }
        })
        if (!workspace || workspace.status !== 'active') {
            throw new ForbiddenException(accessDeniedMessage())
        }
    }

    private async assertWorkspaceReadOrRun(workspaceId: string) {
        try {
            await this.workspaceAccessService.assertCanRead(workspaceId)
        } catch (error) {
            if (!(error instanceof ForbiddenException)) throw error
            await this.workspaceAccessService.assertCanRun(workspaceId)
        }
    }

    private async tryRecordAudit(
        binding: Connector,
        container: AuthorizedInvocation,
        outcome: 'resolved' | 'denied',
        errorCode: string | null
    ) {
        try {
            await this.connectors.recordSharedInvocationAudit({
                binding,
                actorUserId: container.actorUserId,
                xpertId: container.xpertId,
                projectId: binding.projectId ?? container.projectId,
                workspaceId: binding.workspaceId ?? container.allowedWorkspaceIds[0] ?? null,
                outcome,
                errorCode
            })
        } catch {
            // A completed external action must never look retryable because audit storage failed.
            this.logger.warn({
                event: 'connector_invocation_audit_failed',
                connectorId: binding.id,
                outcome,
                errorCode
            })
        }
        if (outcome === 'denied') {
            this.logger.warn({
                event: 'connector_invocation_denied',
                connectorId: binding.id,
                provider: binding.provider,
                mode: container.jobSource ? 'background_job' : 'interactive',
                errorCode
            })
        }
    }
}

@Injectable()
@RuntimeCapabilityProvider(ConnectorInvocationRuntimeCapability)
export class ConnectorInvocationRootApi implements ConnectorInvocationRuntimeApi {
    readonly listOperations: ConnectorInvocationRuntimeApi['listOperations']
    readonly invoke: ConnectorInvocationRuntimeApi['invoke']
    readonly forBackgroundAssistant: ConnectorInvocationRuntimeApi['forBackgroundAssistant']

    constructor(service: ConnectorInvocationRuntimeService) {
        this.listOperations = service.listOperations.bind(service)
        this.invoke = service.invoke.bind(service)
        this.forBackgroundAssistant = service.forBackgroundAssistant.bind(service)
    }
}

async function rejectUnscopedInvocation(): Promise<never> {
    const code = 'unscoped_invocation_forbidden'
    throw new ForbiddenException({ statusCode: 403, code, message: `${accessDeniedMessage()} (${code})` })
}

function matchesScope(
    resource: Pick<IXpert, 'tenantId' | 'organizationId'>,
    tenantId: string,
    organizationId: string | null
) {
    return resource.tenantId === tenantId && (resource.organizationId ?? null) === organizationId
}

function isBindingInScope(container: AuthorizedInvocation, binding: Connector) {
    if (!matchesScope(binding, container.tenantId, container.organizationId)) return false
    if (binding.scopeType === 'project') return !!container.projectId && binding.projectId === container.projectId
    if (binding.scopeType !== 'workspace' || !container.allowedWorkspaceIds.includes(binding.workspaceId)) return false
    const installation = container.installation
    return !installation || installation.workspaceId !== binding.workspaceId || installation.bindingIds.has(binding.id)
}

function hasMatchingPin(container: AuthorizedInvocation, binding: Connector) {
    return (
        container.connectorBindingIds.includes(binding.id) &&
        container.pinnedProviders.get(binding.id) === binding.provider
    )
}

function publishedConnectorGrants(xpert: IXpert, agentKey?: string | null): ConnectorGraphGrants {
    if (xpert.type !== XpertTypeEnum.Agent || !xpert.graph) throw new ForbiddenException(accessDeniedMessage())
    const agent =
        xpert.agent?.key && (!agentKey || agentKey === xpert.agent.key)
            ? xpert.agent
            : xpert.graph.nodes?.find(
                  (node): node is TXpertTeamNode<'agent'> =>
                      node.type === 'agent' && (!agentKey || node.key === agentKey)
              )?.entity
    if (!agent?.key || (agentKey && agent.key !== agentKey)) throw new ForbiddenException(accessDeniedMessage())
    return getConnectorMiddlewareScope(getRuntimeEnabledMiddlewareNodes(xpert.graph, agent), [])
}

function effectDenial(
    container: AuthorizedInvocation,
    binding: Connector,
    effect: ConnectorOperationEffect,
    requested?: readonly ConnectorOperationEffect[]
) {
    const key = container.connectorBindingIds.includes(binding.id)
        ? `binding:${binding.id}`
        : `provider:${binding.provider}`
    const granted = container.connectorEffectGrants[key]
    if (!granted || (container.connectorBindingIds.includes(binding.id) && !hasMatchingPin(container, binding))) {
        return 'assistant_connector_not_granted'
    }
    if (!granted.includes(effect)) return 'assistant_effect_not_granted'
    if (
        (container.allowedEffects && !container.allowedEffects.includes(effect)) ||
        (requested && !requested.includes(effect))
    ) {
        return 'effect_not_allowed'
    }
    return undefined
}

function normalizeOptional(value: string | null | undefined): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed ? trimmed : null
}

function appendUnique(list: string[], value: string | null | undefined) {
    const normalized = normalizeOptional(value)
    if (normalized && !list.includes(normalized)) {
        list.push(normalized)
    }
}

function listProviderOperations(operations?: ConnectorOperationProvider) {
    try {
        return operations?.list() ?? []
    } catch (error) {
        throw publicOperationError(error, 'discovery')
    }
}

function accessDeniedMessage() {
    return t('server-ai:Error.ConnectorAccessDenied', {
        defaultValue: 'Connector access is not available in the current scope'
    })
}

function operationsUnsupportedMessage(provider: string) {
    return t('server-ai:Error.ConnectorOperationsUnsupported', {
        provider,
        defaultValue: `Connector '${provider}' does not expose programmatic operations`
    })
}

function operationNotDeclaredMessage(provider: string, operation: string) {
    return t('server-ai:Error.ConnectorOperationNotDeclared', {
        provider,
        operation,
        defaultValue: `Connector '${provider}' does not declare operation '${operation}'`
    })
}
