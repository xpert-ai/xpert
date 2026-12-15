// The graph knows only the card id. All service, connector and tool choices are rechecked
// against the current workspace before the server performs an operation.
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { MCPServerType, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { ConfigService } from '@xpert-ai/server-config'
import { t } from 'i18next'
import { ConnectorService } from '../../connector/connector.service'
import { XpertToolsetService } from '../../xpert-toolset/xpert-toolset.service'
import { McpConsumerOAuthService, mcpCallbackUrl } from '../auth/mcp-consumer-oauth.service'
import { McpSetupService } from '../mcp-setup.service'
import { previewInput, type PreviewInput } from '../mcp-setup.schema'
import { firstStep, previewLimits, type AccessIssue } from './access-widget'
import { configuration, type Decision, type StoredOffer } from './access-widgets'
import { McpDiscoveryQuery, type ServiceChoice } from './discovery.query'

export type Action = 'configure' | 'save' | 'continue' | 'check' | 'cancel' | 'resume'
type Transition = Pick<StoredOffer, 'step' | 'input' | 'launch' | 'issue'> | Decision
type Selection = { input?: PreviewInput; enabled?: string[] }

export function selection(offer: StoredOffer, action: Action, fields: Record<string, unknown>): Selection {
    const step = offer.step
    if (offer.busy) throw new ConflictException()
    if (action === 'resume' && step.kind === 'resume' && offer.decision) return {}
    if (offer.decision) throw new ConflictException()
    if (action === 'cancel') return {}
    if (action === 'configure' && step.kind === 'configure' && !step.provider)
        return { input: configuration(step, fields) }
    if (action === 'save' && step.kind === 'tools' && offer.input) {
        const enabled = step.tools.filter((_, i) => fields['tool' + i] === true)
        if (!enabled.length) throw new BadRequestException(t('server-ai:McpAccess.Choose'))
        return { enabled }
    }
    if (action === 'check' && step.kind === 'login' && offer.launch) return {}
    if (
        action === 'continue' &&
        (step.kind === 'authorize' || step.kind === 'connector' || (step.kind === 'configure' && step.provider))
    )
        return {}
    throw new ConflictException()
}

function retry(entry: ServiceChoice, input: PreviewInput | undefined, issue: AccessIssue): Transition {
    const step = firstStep(entry)
    if (step.kind === 'configure' && input && !entry.connector) {
        const auth = input.server.auth
        const url = new URL(input.server.url)
        // Query parameters may include a credential. Never echo them in a retry card.
        step.url = url.search ? '' : url.href
        step.previousName = input.name
        if (auth?.type === 'oauth') {
            step.previousIdentity = auth.binding
            step.previousScopes = auth.scopes?.join(' ')
        } else step.previousIdentity = 'none'
    }
    return { step, issue }
}

function sameConnector(input: PreviewInput, entry: ServiceChoice) {
    const auth = input.server.auth
    return (
        auth?.type === 'connector' &&
        entry.connector?.provider === auth.provider &&
        entry.connector.bindingId === auth.bindingId &&
        entry.url === input.server.url
    )
}

@Injectable()
export class McpAccessWorkflow {
    constructor(
        private readonly queries: QueryBus,
        private readonly oauth: McpConsumerOAuthService,
        private readonly setup: McpSetupService,
        private readonly toolsets: XpertToolsetService,
        private readonly connectors: ConnectorService,
        private readonly config: ConfigService
    ) {}

    async service(offer: StoredOffer, id = offer.target) {
        const catalog = await this.queries.execute(new McpDiscoveryQuery(offer.scope, id))
        const entry = catalog.services.find((s) => s.id === id)
        if (!entry || entry.action === 'ask-admin') throw new ForbiddenException()
        return entry
    }

    async discard(offer: StoredOffer, input = offer.input) {
        if (input?.draftId) await this.oauth.cancelDraft(offer.scope.workspaceId, input.draftId).catch(() => undefined)
    }

    // Read status before locking the card: cancel must still be able to win during a slow status request.
    async loginState(offer: StoredOffer, entry: ServiceChoice) {
        if (offer.input?.draftId)
            return (await this.oauth.draftStatus(offer.scope.workspaceId, offer.input.draftId)).status
        if (offer.input && !sameConnector(offer.input, entry)) throw new ForbiddenException()
        if (offer.input) return entry.connector.connected ? 'connected' : 'pending'
        if (offer.launch && 'bindingId' in offer.launch)
            return entry.action === 'connector' && entry.bindingId === offer.launch.bindingId ? 'pending' : 'connected'
        return offer.launch && entry.revision && 'revision' in offer.launch && entry.revision === offer.launch.revision
            ? 'pending'
            : 'connected'
    }

    // Apply the same bounds at preview and save. A remote server may return a different list on every call.
    private async checkedTools(workspaceId: string, input: PreviewInput) {
        const { tools } = await this.setup.preview(workspaceId, input)
        const names = tools.map((tool) => tool.name)
        if (!names.length) throw new PreviewError('no_tools')
        if (names.length > previewLimits.maxTools) throw new PreviewError('too_many_tools')
        if (
            new Set(names).size !== names.length ||
            names.some(
                (name) => typeof name !== 'string' || !name.length || name.length > previewLimits.maxToolNameLength
            )
        )
            throw new PreviewError('invalid_tools')
        return tools
    }

    private async preview(offer: StoredOffer, input: PreviewInput): Promise<Transition> {
        const tools = await this.checkedTools(offer.scope.workspaceId, input)
        return { step: { kind: 'tools', tools: tools.map((tool) => tool.name) }, input }
    }

    private async save(offer: StoredOffer, entry: ServiceChoice, enabled: string[]) {
        const input = offer.input
        const { workspaceId } = offer.scope
        if (entry.action !== 'configure' || !input) throw new ForbiddenException()
        if (input.server.auth?.type === 'connector' && (!sameConnector(input, entry) || !entry.connector.connected))
            throw new ForbiddenException()
        if (input.draftId) return this.setup.commit(workspaceId, { ...input, draftId: input.draftId, enabled })
        // Re-fetch the definitions. No schema, credential or enabled tool name is taken from the client.
        const tools = await this.checkedTools(workspaceId, input)
        if (enabled.some((name) => !tools.some((t) => t.name === name))) throw new ConflictException()
        return this.toolsets.create({
            name: input.name,
            workspaceId,
            category: XpertToolsetCategoryEnum.MCP,
            type: MCPServerType.HTTP,
            schema: JSON.stringify({ mcpServers: { '': input.server } }),
            options: { disableToolDefault: true },
            tools: tools.map((tool) => ({ ...tool, disabled: !enabled.includes(tool.name) }))
        })
    }

    private login(url: string, input?: PreviewInput, revision?: string): Transition {
        const endpoint = new URL(url)
        if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password)
            throw new BadRequestException()
        return { step: { kind: 'login', host: endpoint.host }, launch: { url: endpoint.href, revision }, input }
    }

    async advance(
        offer: StoredOffer,
        entry: ServiceChoice,
        choice: Selection,
        loginStatus?: string
    ): Promise<Transition> {
        const { workspaceId } = offer.scope
        const step = offer.step
        let input = choice.input ?? offer.input
        let phase: AccessIssue = 'oauth_failed'
        try {
            if (choice.enabled) {
                phase = 'save_failed'
                const saved = await this.save(offer, entry, choice.enabled)
                phase = 'save_unknown'
                const checked = await this.service(offer, saved.id)
                return checked.action === 'ready'
                    ? { status: 'connected', serviceId: saved.id }
                    : { status: 'failed', reason: 'unavailable' }
            }
            if (step.kind === 'login') {
                if (loginStatus === 'pending') return { step, input, launch: offer.launch, issue: 'pending' }
                if (loginStatus !== 'connected') throw new BadRequestException()
            }
            if (entry.action === 'ready') return { status: 'connected', serviceId: entry.id }
            if (entry.action === 'authorize' || entry.action === 'authorize-organization') {
                const shared = entry.action === 'authorize-organization'
                if (
                    step.kind !== 'authorize' ||
                    !entry.revision ||
                    step.revision !== entry.revision ||
                    step.shared !== shared
                )
                    return { step: firstStep(entry) }
                const auth = await this.oauth.begin(
                    {
                        workspaceId,
                        toolsetId: entry.id,
                        serverName: entry.serverName ?? '',
                        revision: entry.revision,
                        redirectUri: mcpCallbackUrl(this.config)
                    },
                    !shared
                )
                if (auth.authorizationUrl) return this.login(auth.authorizationUrl, undefined, entry.revision)
                const checked = await this.service(offer)
                return checked.action === 'ready'
                    ? { status: 'connected', serviceId: checked.id }
                    : { step: firstStep(checked) }
            }
            if (entry.action === 'connector') {
                if (!entry.bindingId || step.kind !== 'connector' || step.bindingId !== entry.bindingId)
                    return { step: firstStep(entry) }
                return { step: { kind: 'login', connector: true, host: '' }, launch: { bindingId: entry.bindingId } }
            }
            if (entry.action !== 'configure') throw new ForbiddenException()
            if (step.kind === 'configure') {
                const current = firstStep(entry)
                if (
                    current.kind !== 'configure' ||
                    step.canShare !== current.canShare ||
                    step.provider !== current.provider ||
                    step.bindingId !== current.bindingId ||
                    step.mode !== current.mode ||
                    (step.provider && step.url !== current.url)
                )
                    return { step: current }
                if (entry.connector && entry.url) {
                    phase = 'connector_failed'
                    const { provider, connected } = entry.connector
                    const bindingId =
                        entry.connector.bindingId ??
                        (
                            await this.connectors.createBinding({
                                scope: { type: 'workspace', workspaceId },
                                provider,
                                authorizationMode: 'shared'
                            })
                        ).id
                    input = previewInput.parse({
                        name: entry.name,
                        server: {
                            type: MCPServerType.HTTP,
                            url: entry.url,
                            auth: { type: 'connector', provider, bindingId, resource: entry.url }
                        }
                    })
                    if (!connected)
                        return { step: { kind: 'login', host: '', connector: true }, input, launch: { bindingId } }
                } else if (input?.server.auth?.type === 'oauth') {
                    const { binding, scopes } = input.server.auth
                    const auth = await this.oauth.beginDraft(
                        workspaceId,
                        { url: input.server.url, binding, scopes },
                        mcpCallbackUrl(this.config)
                    )
                    input = { ...input, draftId: auth.toolsetId }
                    if (auth.status !== 'connected') {
                        if (!auth.authorizationUrl) throw new BadRequestException()
                        return this.login(auth.authorizationUrl, input)
                    }
                }
            }
            if (!input) throw new ForbiddenException()
            phase = 'preview_failed'
            return await this.preview(offer, input)
        } catch (error) {
            await this.discard(offer, input)
            if (
                phase === 'save_unknown' ||
                (phase === 'save_failed' &&
                    !(error instanceof PreviewError) &&
                    (!(error instanceof HttpException) || error.getStatus() >= 500))
            )
                return { status: 'failed', reason: 'save_unknown' }
            if (error instanceof ForbiddenException) return { status: 'failed', reason: 'denied' }
            const detail = error instanceof HttpException ? error.getResponse() : null
            if (detail && typeof detail === 'object' && 'code' in detail) {
                if (detail.code === 'client_required') phase = 'client_required'
                if (detail.code === 'consent_changed') return { step: firstStep(await this.service(offer)) }
            }
            return retry(entry, input, error instanceof PreviewError ? error.issue : phase)
        }
    }
}
class PreviewError extends Error {
    constructor(readonly issue: AccessIssue) {
        super(issue)
    }
}
