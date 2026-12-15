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
    type ConversationRuntimeApi,
    type IMessageWidgetProvider,
    type MessageWidgetReference
} from '@xpert-ai/plugin-sdk'
import { SecretTokenBindingType, MCPServerType } from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import type { RedisClientType } from 'redis'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { oauthDraft, previewInput, type PreviewInput } from '../mcp-setup.schema'
import { normalizeTrustedUrl } from '../../mcp/oauth-network'
import { accessWidget, allowedIdentities, provider, type AccessCard, type AccessIssue } from './access-widget'

import type { DiscoveryScope } from './discovery.query'

export type Offer = AccessCard & { threadId: string; scope: DiscoveryScope; target: string }
export type Decision =
    | { status: 'connected'; serviceId: string }
    | { status: 'failed' | 'cancelled'; reason?: AccessIssue }
export type StoredOffer = Offer & {
    messageId?: string
    input?: PreviewInput
    launch?: { url: string; revision?: string } | { bindingId: string }
    receipt?: string
    decision?: Decision
    busy?: boolean
}

// Compare the entire issued card so concurrent submissions, delivery and nonce rotation cannot overwrite each other.
const replaceOffer = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
return 1
`
const ttl = 900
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

// Only validated public presentation fields may reach the message. The signed-in launch endpoint
// and the server workflow read the private draft under the original actor's key.
@MessageWidgetProvider(provider)
export class McpAccessWidgets implements IMessageWidgetProvider {
    readonly visibleInRestrictedSessions = true
    constructor(@Inject(REDIS_CLIENT) private readonly redis: Pick<RedisClientType, 'get' | 'set' | 'eval'>) {}

    async claim(executionId: string, target: string) {
        return !!(await this.redis.set(key(executionId) + ':offer:' + target, '1', { NX: true, EX: ttl }))
    }

    async show(runtime: ConversationRuntimeApi, offer: Omit<Offer, 'nonce'>) {
        const nonce = randomUUID()
        // Recovering the publishing task must not reset an already submitted card.
        const issued = await this.redis.set(key(offer.id), JSON.stringify({ ...offer, nonce }), { EX: ttl, NX: true })
        if (!issued) throw new ConflictException()
        await runtime.publishWidget(this, { provider, widgetId: offer.id })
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
                actor.resourceScope.xpertId !== offer.scope?.xpertId)
        )
            return null
        if (
            !offer.scope ||
            offer.scope.tenantId !== RequestContext.currentTenantId() ||
            offer.scope.organizationId !== RequestContext.getOrganizationId() ||
            offer.scope.userId !== RequestContext.currentUserId()
        )
            return null
        return offer
    }

    async require(id: string, nonce: unknown) {
        const offer = await this.read(id)
        if (!offer || offer.nonce !== nonce) throw new NotFoundException()
        return offer
    }

    async result(id: string, threadId: string, target: string, resumed: unknown) {
        const offer = await this.read(id)
        if (
            !offer ||
            offer.threadId !== threadId ||
            offer.target !== target ||
            !resumed ||
            typeof resumed !== 'object' ||
            !('receipt' in resumed) ||
            !offer.receipt ||
            resumed.receipt !== offer.receipt
        )
            return null
        return offer.decision
    }

    // Claim before a side effect. A lost compare-and-set must never be retried against a newer step.
    async change(current: StoredOffer, patch: Partial<StoredOffer>) {
        const next = { ...current, ...patch, nonce: randomUUID() }
        const updated = await this.redis.eval(replaceOffer, {
            keys: [key(current.id)],
            arguments: [JSON.stringify(current), JSON.stringify(next)]
        })
        if (updated !== 1) throw new ConflictException()
        return next
    }

    async resolve(refs: readonly MessageWidgetReference[]) {
        const cards = await Promise.all(
            refs.map(async (ref) => {
                const offer = await this.read(ref.widgetId)
                if (!offer || offer.threadId !== ref.threadId || (offer.messageId && offer.messageId !== ref.messageId))
                    return null
                // A history reload must not offer the same single-use form again during a slow preview.
                const card: AccessCard = {
                    id: offer.id,
                    name: offer.name,
                    nonce: offer.nonce,
                    issue: offer.busy ? undefined : offer.issue,
                    step: offer.busy ? { kind: 'processing' } : offer.step
                }
                return { messageId: ref.messageId, widget: accessWidget(card, RequestContext.getLanguageCode()) }
            })
        )
        return cards.filter((card) => !!card)
    }
}

@Module({ imports: [RedisModule], providers: [McpAccessWidgets], exports: [McpAccessWidgets] })
export class McpAccessWidgetModule {}

// Neither ownership nor server configuration is obtained from the browser's form fields.
export function configuration(
    step: Extract<AccessCard['step'], { kind: 'configure' }>,
    fields: Record<string, unknown>
): PreviewInput {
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
    const parsed = oauthDraft.shape.scopes.safeParse(identity !== 'none' && scopes ? scopes.split(/\s+/) : undefined)
    if (!parsed.success) throw new BadRequestException(t('server-ai:McpAccess.InvalidScopes'))

    return previewInput.parse({
        name,
        server: {
            type: MCPServerType.HTTP,
            url: endpoint.href,
            auth: identity === 'none' ? { type: 'none' } : { type: 'oauth', binding: identity, scopes: parsed.data }
        }
    })
}
