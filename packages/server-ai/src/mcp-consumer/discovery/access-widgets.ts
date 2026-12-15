import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Inject,
    Module,
    NotFoundException
} from '@nestjs/common'
import { REDIS_CLIENT, RedisModule } from '@xpert-ai/server-core'
import {
    MessageWidgetProvider,
    RequestContext,
    WidgetActionProvider,
    type ConversationRuntimeApi,
    type IMessageWidgetProvider,
    type IWidgetActionProvider,
    type MessageWidgetReference,
    type WidgetActionContext
} from '@xpert-ai/plugin-sdk'
import { SecretTokenBindingType } from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import type { RedisClientType } from 'redis'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { oauthDraft } from '../mcp-setup.schema'
import { normalizeTrustedUrl } from '../../mcp/oauth-network'
import { accessWidget, allowedIdentities, provider, type AccessCard } from './access-widget'

type Offer = AccessCard & { threadId: string; xpertId: string; target: string }
type RetryForm = Pick<
    Extract<AccessCard['step'], { kind: 'configure' }>,
    'url' | 'previousName' | 'previousIdentity' | 'previousScopes'
>
type StoredOffer = Offer & {
    retryForm?: RetryForm
    // Absent while editable, present until claimed, null after delivery.
    answer?: Record<string, unknown> | null
}

// Compare the entire issued card so concurrent submissions, delivery and nonce rotation cannot overwrite each other.
const replaceOffer = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
return 1
`
const ttl = 900
const transitionTimeoutMs = 45_000
const form = z.object({
    name: z.string().trim().min(1).max(120),
    url: z.string().trim().url().max(4096),
    identity: z.enum(['user', 'organization', 'none']),
    scopes: z.string().trim().nullish()
})

function invalid() {
    return new BadRequestException(t('server-ai:McpAccess.Invalid'))
}
function key(id: string) {
    const tenant = RequestContext.currentTenantId()
    const org = RequestContext.getOrganizationId()
    const user = RequestContext.currentUserId()
    if (!tenant || !org || !user) throw new ForbiddenException()
    return ['mcp', 'card', tenant, org, user, id].join(':')
}

// The host consumes one validated choice, never a grant. The host's normal workspace
// endpoints still authorize all network, OAuth and save operations.
@MessageWidgetProvider(provider)
export class McpAccessWidgets implements IMessageWidgetProvider {
    readonly visibleInRestrictedSessions = true
    constructor(@Inject(REDIS_CLIENT) private readonly redis: Pick<RedisClientType, 'get' | 'set' | 'eval'>) {}

    async claim(executionId: string, target: string) {
        return !!(await this.redis.set(key(executionId) + ':offer:' + target, '1', { NX: true, EX: ttl }))
    }

    async show(runtime: ConversationRuntimeApi, offer: Omit<Offer, 'nonce'>) {
        const nonce = randomUUID()
        const terminal =
            offer.step.kind === 'connected' || offer.step.kind === 'cancelled' || offer.step.kind === 'failed'
        const previous =
            !terminal && (offer.issue || offer.step.kind !== 'configure') ? await this.read(offer.id) : null
        const retryForm =
            previous?.threadId === offer.threadId &&
            previous.xpertId === offer.xpertId &&
            previous.target === offer.target
                ? previous.retryForm
                : undefined
        if (retryForm && offer.issue && offer.step.kind === 'configure')
            offer = { ...offer, step: { ...offer.step, ...retryForm } }
        await this.redis.set(key(offer.id), JSON.stringify({ ...offer, nonce, retryForm }), { EX: ttl })
        await runtime.publishWidget(this, { provider, widgetId: offer.id })
        // Terminal cards have no client tool to acknowledge their arrival.
        if (terminal) {
            await this.redis.set(key(offer.id) + ':presented', nonce, { EX: ttl })
        }
        return nonce
    }

    private async read(id: string) {
        const value = await this.redis.get(key(id))
        if (!value) return null
        const offer: StoredOffer = JSON.parse(value)
        const actor = RequestContext.currentApiPrincipal()
        if (
            actor &&
            (actor.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
                actor.resourceScope?.kind !== 'assistant' ||
                actor.resourceScope.xpertId !== offer.xpertId)
        )
            return null
        return offer
    }

    private async replace(current: StoredOffer, next: StoredOffer) {
        const updated = await this.redis.eval(replaceOffer, {
            keys: [key(current.id)],
            arguments: [JSON.stringify(current), JSON.stringify(next)]
        })
        return updated === 1
    }

    async resolve(refs: readonly MessageWidgetReference[]) {
        const cards = await Promise.all(
            refs.map(async (ref) => {
                const offer = await this.read(ref.widgetId)
                if (!offer || offer.threadId !== ref.threadId) return null
                // A history reload must not offer the same single-use form again during a slow preview.
                const card: AccessCard =
                    offer.answer !== undefined ? { ...offer, issue: undefined, step: { kind: 'processing' } } : offer
                return { messageId: ref.messageId, widget: accessWidget(card, RequestContext.getLanguageCode()) }
            })
        )
        return cards.filter((card) => !!card)
    }

    async submit({ threadId, widgetId, fields }: WidgetActionContext, action: string) {
        const offer = await this.read(widgetId)
        if (!offer || offer.threadId !== threadId || fields.nonce !== offer.nonce || offer.answer !== undefined)
            throw new ConflictException()
        const { step, nonce } = offer
        let retryForm = offer.retryForm
        let answer: Record<string, unknown>
        if (action === 'cancel') answer = { action }
        else if (action === 'configure' && step.kind === 'configure') {
            const result = form.safeParse(fields)
            if (!result.success) throw invalid()
            const { url, name, identity, scopes } = result.data
            if (!allowedIdentities(step).includes(identity)) throw new ForbiddenException()
            const endpoint = normalizeTrustedUrl(url, 'MCP')
            for (const k of endpoint.searchParams.keys()) {
                if (
                    /^(?:x?apikey|(?:access|refresh|id|auth|api)?token|(?:client)?secret|password|auth|authorization)$/.test(
                        k.trim().toLowerCase().replace(/[-_]/g, '')
                    )
                )
                    throw invalid()
            }
            answer = { action, name, url: endpoint.href, identity }
            const parsed = oauthDraft.shape.scopes.safeParse(
                identity !== 'none' && scopes ? scopes.split(/\s+/) : undefined
            )
            if (!parsed.success) throw new BadRequestException(t('server-ai:McpAccess.InvalidScopes'))
            if (parsed.data) answer.scopes = parsed.data
            // Never put query parameters in a retry card or fall back to an older endpoint.
            retryForm = {
                url: endpoint.search ? '' : endpoint.href,
                previousName: name,
                previousIdentity: identity,
                previousScopes: parsed.data?.join(' ')
            }
        } else if (action === 'save' && step.kind === 'tools') {
            const enabled = step.tools.filter((_, i) => fields['tool' + i] === true)
            if (!enabled.length) throw new BadRequestException(t('server-ai:McpAccess.Choose'))
            answer = { action, enabled }
        } else if (
            action === 'continue' &&
            (['authorize', 'connector'].includes(step.kind) ||
                (step.kind === 'configure' && (step.mode === 'connect' || step.mode === 'reuse')))
        )
            answer = { action }
        else throw new ConflictException()
        if (!(await this.replace(offer, { ...offer, answer, retryForm }))) throw new ConflictException()
        return this.waitForNextCard(widgetId, nonce)
    }

    // Keep the form busy until the host has the replacement. Publishing a
    // widget alone does not mean its stream has reached the browser yet.
    async waitForNextCard(widgetId: string, nonce: string): Promise<{ refresh?: 'thread' }> {
        const presented = key(widgetId) + ':presented'
        const deadline = Date.now() + transitionTimeoutMs
        for (let interval = 100; Date.now() < deadline; interval = Math.min(interval * 2, 750)) {
            await new Promise<void>((resolve) => setTimeout(resolve, interval))
            const current = await this.redis.get(presented)
            if (current && current !== nonce && (await this.read(widgetId))?.nonce === current) return {}
        }
        // Never repeat an accepted action if the host closes during a transition.
        return { refresh: 'thread' }
    }

    async consume(xpertId: string, id: string, nonce: string) {
        const offer = await this.read(id)
        if (!offer || offer.xpertId !== xpertId || offer.nonce !== nonce || RequestContext.currentApiPrincipal())
            throw new NotFoundException()
        // The authenticated host polls only after receiving this step's nonce.
        const presented = key(id) + ':presented'
        if ((await this.redis.get(presented)) !== nonce) {
            await this.redis.set(presented, nonce, { EX: ttl })
        }
        const answer = offer.answer && (await this.replace(offer, { ...offer, answer: null })) ? offer.answer : null
        return { target: offer.target, answer }
    }
}

@WidgetActionProvider(provider)
export class McpAccessActions implements IWidgetActionProvider {
    constructor(private readonly widgets: McpAccessWidgets) {}
    readonly actions = {
        configure: { execute: (ctx: WidgetActionContext) => this.widgets.submit(ctx, 'configure') },
        save: { execute: (ctx: WidgetActionContext) => this.widgets.submit(ctx, 'save') },
        continue: { execute: (ctx: WidgetActionContext) => this.widgets.submit(ctx, 'continue') },
        cancel: { execute: (ctx: WidgetActionContext) => this.widgets.submit(ctx, 'cancel') }
    }
}

@Module({ imports: [RedisModule], providers: [McpAccessWidgets, McpAccessActions], exports: [McpAccessWidgets] })
export class McpAccessWidgetModule {}
