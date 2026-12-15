import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { RequestContext, type ConversationRuntimeApi } from '@xpert-ai/plugin-sdk'
import { SecretTokenBindingType, type IApiPrincipal } from '@xpert-ai/contracts'
import { messageOffersWidgetAction } from '../../ai/widgets/message-widget-action.schema'
import { McpAccessActions, McpAccessWidgets } from './access-widgets'
import { provider, type AccessStep } from './access-widget'

async function setup(step: AccessStep = { kind: 'configure', canShare: false }, waitForTransition = false) {
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
    jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
    const data = new Map<string, { value: string; expires: number }>()
    const read = (key: string) => {
        const item = data.get(key)
        return item && item.expires > Date.now() ? item : undefined
    }
    const redis = {
        get: async (k: string) => read(k)?.value,
        set: async (k: string, v: string, options: { NX?: boolean; EX: number }) => {
            expect(options.EX).toBeGreaterThan(0)
            if (options.NX && read(k)) return null
            data.set(k, { value: v, expires: Date.now() + options.EX * 1000 })
            return 'OK'
        },
        eval: jest.fn(async (_script: string, options: { keys: string[]; arguments: string[] }) => {
            const current = read(options.keys[0])
            if (!current || current.value !== options.arguments[0]) return 0
            current.value = options.arguments[1]
            return 1
        })
    }
    const cards = new McpAccessWidgets(Object.assign(Object.create(null), redis))
    if (!waitForTransition) jest.spyOn(cards, 'waitForNextCard').mockResolvedValue({})
    const { actions } = new McpAccessActions(cards)
    const runtime: ConversationRuntimeApi = { publishWidget: jest.fn() }
    const offer = {
        id: randomUUID(),
        threadId: 'thread',
        xpertId: 'assistant',
        name: 'GitHub',
        target: 'template:git',
        step
    }
    const nonce = await cards.show(runtime, offer)
    const ref = { threadId: offer.threadId, widgetId: offer.id, messageId: randomUUID(), provider }
    const ctx = {
        ...ref,
        fields: {
            nonce,
            name: 'GitHub',
            url: 'https://example.test/mcp',
            identity: 'user',
            scopes: '  repo  read:org '
        }
    }
    const consume = () => cards.consume(offer.xpertId, offer.id, nonce)
    return { cards, runtime, offer, ref, nonce, ctx, actions, consume, redis }
}

describe('MCP message widgets', () => {
    afterEach(() => {
        jest.useRealTimers()
        jest.restoreAllMocks()
    })

    it.each(['tools', 'retry'] as const)('keeps Next pending until the host receives the %s card', async (stage) => {
        jest.useFakeTimers()
        const { cards, offer, runtime, actions, ctx, ref, consume } = await setup(undefined, true)
        const finished = jest.fn()
        const submission = actions.configure.execute(ctx).then(finished)
        await jest.advanceTimersByTimeAsync(200)
        expect((await consume()).answer).toMatchObject({ action: 'configure' })
        await jest.advanceTimersByTimeAsync(4200)
        expect(finished).not.toHaveBeenCalled()
        const [pending] = await cards.resolve([ref])
        expect(messageOffersWidgetAction([pending.widget], offer.id, 'mcp.access.configure')).toBe(false)
        await expect(actions.configure.execute(ctx)).rejects.toThrow(ConflictException)
        expect((await consume()).answer).toBeNull()
        const next =
            stage === 'tools'
                ? await cards.show(runtime, { ...offer, step: { kind: 'tools', tools: ['read'] } })
                : await cards.show(runtime, { ...offer, issue: 'preview_failed' })
        await jest.advanceTimersByTimeAsync(2800)
        expect(finished).not.toHaveBeenCalled()
        await cards.consume(offer.xpertId, offer.id, next)
        await jest.advanceTimersByTimeAsync(800)
        expect(finished).toHaveBeenCalledWith({})
        await submission
        const [fresh] = await cards.resolve([ref])
        expect(
            messageOffersWidgetAction(
                [fresh.widget],
                offer.id,
                stage === 'tools' ? 'mcp.access.save' : 'mcp.access.configure'
            )
        ).toBe(true)
    })

    it('finishes an action on a terminal card without waiting for another client tool', async () => {
        jest.useFakeTimers()
        const { actions, ctx, consume, cards, runtime, offer } = await setup(undefined, true)
        const submission = actions.cancel.execute(ctx)
        await jest.advanceTimersByTimeAsync(200)
        expect((await consume()).answer).toEqual({ action: 'cancel' })
        await cards.show(runtime, { ...offer, step: { kind: 'cancelled' } })
        await jest.advanceTimersByTimeAsync(800)
        await expect(submission).resolves.toEqual({})
    })

    it('delivers a submission once even when the host returns after a minute and the UI has timed out', async () => {
        jest.useFakeTimers()
        const { actions, ctx, consume } = await setup(undefined, true)
        const submission = actions.configure.execute(ctx)
        await jest.advanceTimersByTimeAsync(46_000)
        await expect(submission).resolves.toEqual({ refresh: 'thread' })
        await jest.advanceTimersByTimeAsync(15_000)
        await expect(actions.configure.execute(ctx)).rejects.toThrow(ConflictException)
        const results = await Promise.all([consume(), consume()])
        expect(results.filter((item) => item.answer)).toMatchObject([{ answer: { action: 'configure' } }])
        expect((await consume()).answer).toBeNull()
        await expect(actions.configure.execute(ctx)).rejects.toThrow(ConflictException)
    })

    it('keeps an editable form on write failure and an unclaimed answer on delivery failure', async () => {
        const { actions, ctx, consume, redis, cards, ref, offer } = await setup()
        redis.eval.mockRejectedValueOnce(new Error('write failed'))
        await expect(actions.configure.execute(ctx)).rejects.toThrow('write failed')
        expect((await consume()).answer).toBeNull()
        const [{ widget }] = await cards.resolve([ref])
        expect(messageOffersWidgetAction([widget], offer.id, 'mcp.access.configure')).toBe(true)
        await actions.configure.execute(ctx)
        redis.eval.mockRejectedValueOnce(new Error('delivery failed'))
        await expect(consume()).rejects.toThrow('delivery failed')
        expect((await consume()).answer).toMatchObject({ action: 'configure' })
        expect((await consume()).answer).toBeNull()
    })

    it('does not extend the issued card lifetime on submit', async () => {
        jest.useFakeTimers()
        const { actions, ctx, consume, cards, ref } = await setup()
        jest.advanceTimersByTime(899_000)
        await actions.configure.execute(ctx)
        jest.advanceTimersByTime(1_001)
        await expect(consume()).rejects.toThrow(NotFoundException)
        expect(await cards.resolve([ref])).toEqual([])
    })

    it('allows correcting an invalid URL immediately without starting a transition', async () => {
        const { actions, ctx, cards, ref, offer } = await setup(undefined, true)
        await expect(actions.configure.execute({ ...ctx, fields: { ...ctx.fields, url: '' } })).rejects.toThrow(
            BadRequestException
        )
        const [{ widget }] = await cards.resolve([ref])
        expect(messageOffersWidgetAction([widget], offer.id, 'mcp.access.configure')).toBe(true)
    })

    it('issues one offer per service and execution and rotates the nonce on retry', async () => {
        const { cards, offer, runtime, nonce, actions, ctx, ref } = await setup()
        expect(await cards.claim('run', offer.target)).toBe(true)
        expect(await cards.claim('run', offer.target)).toBe(false)
        expect(await cards.claim('next', offer.target)).toBe(true)
        await actions.configure.execute(ctx)
        const next = await cards.show(runtime, { ...offer, issue: 'client_required' })
        expect(next).not.toEqual(nonce)
        await expect(actions.configure.execute(ctx)).rejects.toThrow(ConflictException)
        const [{ widget }] = await cards.resolve([ref])
        expect(JSON.stringify(widget)).toContain(ctx.fields.url)
    })
    it('keeps the user’s corrections instead of reinstating the model draft when retrying', async () => {
        const { cards, runtime, offer, ctx, actions, ref, consume } = await setup({
            kind: 'configure',
            canShare: false,
            initialIdentity: 'none',
            url: 'https://draft.example.test/mcp'
        })
        const name = 'Edited service'
        await actions.configure.execute({ ...ctx, fields: { ...ctx.fields, name } })
        expect((await consume()).answer).toMatchObject({ scopes: ['repo', 'read:org'] })
        await cards.show(runtime, { ...offer, step: { kind: 'login', host: 'example.test' } })
        await cards.show(runtime, { ...offer, issue: 'oauth_failed' })
        const [{ widget }] = await cards.resolve([ref])
        expect(widget.data.widgets[0].messages).toContainEqual({
            dataModelUpdate: expect.objectContaining({
                contents: [
                    { key: 'name', valueString: name },
                    { key: 'url', valueString: ctx.fields.url },
                    { key: 'scopes', valueString: 'repo read:org' }
                ]
            })
        })
        const components = widget.data.widgets[0].messages.flatMap((m) => m.surfaceUpdate?.components ?? [])
        expect(components.find((item) => item.component?.Button)).toMatchObject({
            component: {
                Button: {
                    action: { context: expect.arrayContaining([{ key: 'identity', value: { literalString: 'user' } }]) }
                }
            }
        })
    })

    it('drops the older URL and OAuth scopes after a new public submission with query parameters', async () => {
        const { cards, runtime, offer, ctx, actions, ref, consume } = await setup({
            kind: 'configure',
            canShare: false,
            url: 'https://initial.example.test/mcp'
        })
        await actions.configure.execute(ctx)
        await consume()
        const retry = { ...offer, issue: 'preview_failed' as const }
        const nonce = await cards.show(runtime, retry)
        const url = 'https://other.example.test/mcp?region=east'
        await actions.configure.execute({
            ...ctx,
            fields: { ...ctx.fields, nonce, name: 'Other', identity: 'none', url }
        })
        expect((await cards.consume(offer.xpertId, offer.id, nonce)).answer).toEqual({
            action: 'configure',
            name: 'Other',
            identity: 'none',
            url
        })
        await cards.show(runtime, retry)
        const [{ widget }] = await cards.resolve([ref])
        const contents = widget.data.widgets[0].messages.flatMap((m) => m.dataModelUpdate?.contents ?? [])
        expect(contents).toEqual([
            { key: 'name', valueString: 'Other' },
            { key: 'url', valueString: '' }
        ])
        expect(JSON.stringify(widget)).not.toContain('region=east')
    })

    it('validates OAuth scope count and length before consuming the form and accepts the draft limits', async () => {
        const { actions, ctx, consume } = await setup()
        const submit = (scopes: string) => actions.configure.execute({ ...ctx, fields: { ...ctx.fields, scopes } })
        await expect(submit('r'.repeat(257))).rejects.toThrow(BadRequestException)
        await expect(submit(Array.from({ length: 101 }, (_, i) => 'r' + i).join(' '))).rejects.toThrow(
            BadRequestException
        )
        expect((await consume()).answer).toBeNull()
        const scopes = Array.from({ length: 100 }, (_, i) => String(i).padStart(256, 'r'))
        await submit(scopes.join(' '))
        expect((await consume()).answer).toMatchObject({ scopes })
    })

    it('does not render or accept OAuth scopes for a public-only service', async () => {
        const { actions, ctx, cards, ref, consume } = await setup({ kind: 'configure', canShare: true, mode: 'none' })
        const [{ widget }] = await cards.resolve([ref])
        expect(JSON.stringify(widget)).not.toContain('/scopes')
        await actions.configure.execute({ ...ctx, fields: { ...ctx.fields, identity: 'none' } })
        expect((await consume()).answer).toEqual({
            action: 'configure',
            name: ctx.fields.name,
            url: ctx.fields.url,
            identity: 'none'
        })
    })

    it('offers a separate set of fields for each allowed authentication choice', async () => {
        const { cards, ref } = await setup({ kind: 'configure', canShare: true })
        const [{ widget }] = await cards.resolve([ref])
        const surface = widget.data.widgets[0]
        const components = surface.messages.flatMap((m) => m.surfaceUpdate?.components ?? [])
        expect(surface.serverActions).toEqual(['mcp.access.configure', 'mcp.access.cancel'])
        expect(surface.messages).toContainEqual({
            beginRendering: expect.objectContaining({ styles: { tabsVariant: 'radio' } })
        })
        const buttons = components.filter((item) => item.component?.Button)
        const configure = (identity: string) => ({
            component: {
                Button: {
                    action: {
                        name: 'mcp.access.configure',
                        context: [
                            { key: 'nonce' },
                            { key: 'identity', value: { literalString: identity } },
                            { key: 'name' },
                            { key: 'url' },
                            ...(identity === 'none' ? [] : [{ key: 'scopes', value: { path: '/scopes' } }])
                        ]
                    }
                }
            }
        })
        expect(buttons).toMatchObject([configure('user'), {}, configure('organization'), {}, configure('none'), {}])
    })

    it('only offers the Connector action when the resource belongs to a provider', async () => {
        const { actions, ctx, cards, ref, offer, consume } = await setup({
            kind: 'configure',
            mode: 'connect',
            canShare: true
        })
        const [{ widget }] = await cards.resolve([ref])
        expect(messageOffersWidgetAction([widget], offer.id, 'mcp.access.configure')).toBe(false)
        await expect(actions.configure.execute(ctx)).rejects.toThrow(ForbiddenException)
        await actions.continue.execute(ctx)
        expect((await consume()).answer).toEqual({ action: 'continue' })
    })

    it('publishes a registered widget and delivers the allowed form fields only once to the signed-in host', async () => {
        const { cards, runtime, ref, offer, nonce, ctx, actions, consume } = await setup()
        expect(runtime.publishWidget).toHaveBeenCalledWith(cards, { provider, widgetId: offer.id })
        const [{ widget }] = await cards.resolve([ref])
        expect(messageOffersWidgetAction([widget], offer.id, 'mcp.access.configure')).toBe(true)
        expect(messageOffersWidgetAction([widget], offer.id, 'mcp.access.save')).toBe(false)
        expect(JSON.stringify(widget)).not.toContain('organization')
        expect((await consume()).answer).toBeNull()
        await actions.configure.execute({
            ...ctx,
            fields: { ...ctx.fields, accessToken: 'must-not-leave', target: 'other' }
        })
        await expect(cards.consume('other', offer.id, nonce)).rejects.toThrow(NotFoundException)
        await expect(consume()).resolves.toEqual({
            target: offer.target,
            answer: {
                action: 'configure',
                identity: 'user',
                url: ctx.fields.url,
                name: 'GitHub',
                scopes: ['repo', 'read:org']
            }
        })
        await expect(actions.configure.execute(ctx)).rejects.toThrow(ConflictException)
        expect((await consume()).answer).toBeNull()
    })
    it('isolates threads, tenants, organizations, users and assistant sessions', async () => {
        const { cards, ref, ctx, actions, consume, offer } = await setup()
        expect(await cards.resolve([{ ...ref, threadId: 'other' }])).toEqual([])
        await expect(actions.cancel.execute({ ...ctx, threadId: 'other' })).rejects.toThrow(ConflictException)
        for (const method of ['currentUserId', 'getOrganizationId', 'currentTenantId'] as const) {
            const spy = jest.mocked(RequestContext[method])
            spy.mockReturnValueOnce('other')
            expect(await cards.resolve([ref])).toEqual([])
            spy.mockReturnValueOnce('other')
            await expect(actions.cancel.execute(ctx)).rejects.toThrow(ConflictException)
            spy.mockReturnValueOnce('other')
            await expect(consume()).rejects.toThrow(NotFoundException)
        }
        const actor = (xpertId: string) =>
            ({
                clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
                resourceScope: { kind: 'assistant', xpertId }
            }) as IApiPrincipal
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(actor('other'))
        expect(await cards.resolve([ref])).toEqual([])
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(actor(offer.xpertId))
        expect(await cards.resolve([ref])).toHaveLength(1)
        await actions.cancel.execute(ctx)
        await expect(consume()).rejects.toThrow(NotFoundException)
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(null)
        expect((await consume()).answer).toEqual({ action: 'cancel' })
    })
    it('rejects credential-bearing URLs, unoffered identity, invalid actions and stale cards', async () => {
        const { cards, runtime, offer, ctx, actions, consume } = await setup()
        for (const url of [
            'https://username:secret@example.test/mcp',
            'https://example.test/mcp?access_token=test',
            'https://example.test/mcp?api-key=test'
        ]) {
            await expect(actions.configure.execute({ ...ctx, fields: { ...ctx.fields, url } })).rejects.toThrow(
                BadRequestException
            )
        }
        await expect(
            actions.configure.execute({ ...ctx, fields: { ...ctx.fields, identity: 'organization' } })
        ).rejects.toThrow(ForbiddenException)
        await expect(actions.continue.execute(ctx)).rejects.toThrow(ConflictException)
        await cards.show(runtime, { ...offer, step: { kind: 'login', host: 'example.test' } })
        await expect(actions.cancel.execute(ctx)).rejects.toThrow(ConflictException)
        await expect(consume()).rejects.toThrow(NotFoundException)
    })
    it('accepts only checked, offered tool names and a single concurrent submission', async () => {
        const { ctx, actions, consume } = await setup({ kind: 'tools', tools: ['read', 'write'] })
        await expect(
            actions.save.execute({ ...ctx, fields: { ...ctx.fields, tool2: true, tool1: 'true' } })
        ).rejects.toThrow(BadRequestException)
        const request = { ...ctx, fields: { ...ctx.fields, tool0: true, tool2: true, enabled: ['write'] } }
        const replies = await Promise.allSettled([actions.save.execute(request), actions.save.execute(request)])
        expect(replies.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        expect((await consume()).answer).toEqual({ action: 'save', enabled: ['read'] })
    })
})
