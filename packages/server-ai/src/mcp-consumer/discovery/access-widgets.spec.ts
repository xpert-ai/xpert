import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { RequestContext, type ConversationRuntimeApi } from '@xpert-ai/plugin-sdk'
import { SecretTokenBindingType, type IApiPrincipal } from '@xpert-ai/contracts'
import { messageOffersWidgetAction } from '../../ai/widgets/message-widget-action.schema'
import { createExecutionIdentity } from '@xpert-ai/server-core'
import { of } from 'rxjs'
import { RunCreateStreamCommand } from '../../ai/commands/run-create-stream.command'
import { McpAccessWidgets, type StoredOffer } from './access-widgets'
import { McpAccessActions } from './access-actions'
import { McpAccessWorkflow } from './access-workflow'
import { McpDiscoveryQuery, type ServiceChoice } from './discovery.query'
import { accessCheckpoint } from './access-resume'
import { provider, firstStep, type AccessStep } from './access-widget'

const manual: ServiceChoice = { id: 'setup:manual', name: 'Example', action: 'configure' }
const form = { url: 'https://example.test/mcp', name: 'Example', identity: 'none' }
const scope = { userId: 'user', tenantId: 'tenant', organizationId: 'org', xpertId: 'assistant', workspaceId: 'space' }
const draft = randomUUID()
const redirect = 'https://login.test/authorize?state=confidential'

async function setup(step: AccessStep = { kind: 'configure', canShare: false }, entry: ServiceChoice = manual) {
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
    const runtime: ConversationRuntimeApi = { publishWidget: jest.fn() }
    const offer = { id: randomUUID(), threadId: 'thread', scope, name: entry.name, target: entry.id, step }
    const nonce = await cards.show(runtime, offer)
    const ref = { threadId: 'thread', widgetId: offer.id, messageId: randomUUID(), provider }
    const ctx = { ...ref, fields: { nonce, ...form } }
    const current = (): StoredOffer => JSON.parse(read('mcp:card:tenant:org:user:' + offer.id).value)
    const saved = { id: randomUUID(), name: 'Saved', action: 'ready' }
    const checkpoint = {
        checkpoint: { id: 'cp' },
        pendingWrites: [
            ['task', '__interrupt__', [{ id: 'pending', value: { type: 'mcp_access', widgetId: offer.id } }]]
        ]
    }
    const queries = Object.assign(Object.create(null), {
        execute: jest.fn(async (q: unknown) =>
            q instanceof McpDiscoveryQuery ? { services: [entry, saved] } : checkpoint
        )
    })
    const resume = jest.fn().mockResolvedValue({ stream: of() })
    const identity = createExecutionIdentity(
        { id: 'user', tenantId: 'tenant' },
        { kind: 'user', userId: 'user', tenantId: 'tenant', organizationId: 'org' }
    )
    const commands = Object.assign(Object.create(null), {
        execute: jest.fn(async (cmd: unknown) => (cmd instanceof RunCreateStreamCommand ? resume(cmd) : identity))
    })
    const oauth = {
        begin: jest.fn().mockResolvedValue({ authorizationUrl: redirect }),
        beginDraft: jest.fn().mockResolvedValue({ authorizationUrl: redirect, toolsetId: draft }),
        draftStatus: jest.fn().mockResolvedValue({ status: 'connected' }),
        cancelDraft: jest.fn().mockResolvedValue({})
    }
    const preview = jest
        .fn()
        .mockResolvedValue({ tools: [{ name: 'read', description: 'private schema' }, { name: 'write' }] })
    const commit = jest.fn().mockResolvedValue(saved)
    const create = jest.fn().mockResolvedValue(saved)
    const createBinding = jest.fn().mockResolvedValue({ id: randomUUID() })
    const workflow = new McpAccessWorkflow(
        queries,
        Object.assign(Object.create(null), oauth),
        Object.assign(Object.create(null), { preview, commit }),
        Object.assign(Object.create(null), { create }),
        Object.assign(Object.create(null), { createBinding }),
        Object.assign(Object.create(null), { get: () => 'https://xpert.test' })
    )
    const handler = new McpAccessActions(cards, workflow, commands, queries)
    const actions = handler.actions
    const act = (action: keyof typeof actions, fields = {}) =>
        actions[action].execute({ ...ref, fields: { nonce: current().nonce, ...fields } })
    const browser = (returned = false) => handler.browser(scope.xpertId, offer.id, current().nonce, returned)
    return {
        cards,
        current,
        offer,
        runtime,
        ref,
        ctx,
        actions,
        act,
        handler,
        browser,
        saved,
        queries,
        checkpoint,
        resume,
        preview,
        commit,
        create,
        createBinding,
        oauth,
        workflow,
        redis
    }
}
afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
})

describe('MCP server widget actions', () => {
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

    it('only accepts the issued service, checked tool names and server receipt', async () => {
        const { cards, act, ref, offer, ctx, actions, runtime, current, create, preview, resume, saved, oauth } =
            await setup()
        expect(runtime.publishWidget).toHaveBeenCalledWith(cards, { provider, widgetId: offer.id })
        await expect(actions.configure.execute(ctx)).resolves.toEqual({ refresh: 'thread' })
        expect(oauth.beginDraft).not.toHaveBeenCalled()
        const [{ widget }] = await cards.resolve([ref])
        expect(messageOffersWidgetAction([widget], offer.id, 'mcp.access.save')).toBe(true)
        expect(JSON.stringify(widget)).not.toContain('private schema')
        await expect(actions.configure.execute(ctx)).rejects.toThrow(NotFoundException)
        await expect(act('save', { enabled: ['write'], tool9: true })).rejects.toThrow(BadRequestException)
        await act('save', { tool0: true, tool1: 'true', workspaceId: 'other', url: 'https://fake.test' })
        expect(preview).toHaveBeenCalledTimes(2)
        expect(create).toHaveBeenCalledWith(
            expect.objectContaining({
                workspaceId: 'space',
                schema: expect.stringContaining(form.url),
                tools: [
                    expect.objectContaining({ name: 'read', disabled: false }),
                    expect.objectContaining({ name: 'write', disabled: true })
                ]
            })
        )
        const { receipt } = current()
        expect(resume).toHaveBeenCalledWith(
            expect.objectContaining({
                threadId: 'thread',
                mcpResume: { interruptId: 'pending', checkpointId: 'cp', widgetId: offer.id },
                runCreate: expect.objectContaining({
                    input: {
                        action: 'resume',
                        target: { aiMessageId: ref.messageId },
                        decision: { type: 'confirm', payload: { pending: { receipt } } }
                    }
                })
            })
        )
        expect(await cards.result(offer.id, 'thread', manual.id, { receipt })).toEqual({
            status: 'connected',
            serviceId: saved.id
        })
        expect(await cards.result(offer.id, 'thread', manual.id, { receipt: 'forged' })).toBeNull()
        expect(JSON.stringify(await cards.resolve([ref]))).not.toContain(receipt)
        await expect(act('save', { tool0: true })).rejects.toThrow(ConflictException)
    })
    it('retries run admission with the saved decision without repeating a save', async () => {
        const { act, resume, create, current } = await setup()
        resume.mockRejectedValueOnce(new ConflictException())
        await act('configure', form)
        await act('save', { tool0: true })
        const { receipt, step } = current()
        expect(step.kind).toBe('resume')
        await expect(act('cancel')).rejects.toThrow(ConflictException)
        await act('resume')
        expect(current()).toMatchObject({ receipt, step: { kind: 'connected' } })
        expect(create).toHaveBeenCalledTimes(1)
        expect(resume).toHaveBeenCalledTimes(2)
    })
    it('leaves Next pending and rejects repeat submissions during slow preview', async () => {
        const { act, actions, ctx, preview, cards, ref, current } = await setup()
        let finish: () => void
        const started = new Promise<void>((resolve) =>
            preview.mockImplementationOnce(
                () =>
                    new Promise((done) => {
                        finish = () => done({ tools: [{ name: 'read' }] })
                        resolve()
                    })
            )
        )
        const pending = act('configure', form)
        await started
        expect(current().busy).toBe(true)
        const [{ widget }] = await cards.resolve([ref])
        expect(widget.data.widgets[0].serverActions).toEqual([])
        await expect(actions.configure.execute(ctx)).rejects.toThrow(NotFoundException)
        finish()
        await pending
        expect(current().step.kind).toBe('tools')
        expect(preview).toHaveBeenCalledTimes(1)
    })
    it('lets only one concurrent save take effect', async () => {
        const { act, create } = await setup()
        await act('configure', form)
        const outcomes = await Promise.allSettled([act('save', { tool0: true }), act('save', { tool1: true })])
        expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
        expect(create).toHaveBeenCalledTimes(1)
    })
    it('rotates the nonce, keeps the original expiry, and rejects unrelated interrupts', async () => {
        jest.useFakeTimers()
        const { offer, cards, act, checkpoint, queries, ctx, current, ref } = await setup()
        expect(await cards.claim('execution', offer.target)).toBe(true)
        expect(await cards.claim('execution', offer.target)).toBe(false)
        jest.advanceTimersByTime(30000)
        await act('configure', form)
        expect(current().nonce).not.toEqual(ctx.fields.nonce)
        const expected = await accessCheckpoint(queries, 'thread', offer.id)
        checkpoint.checkpoint.id = 'other'
        await expect(accessCheckpoint(queries, 'thread', offer.id, expected)).rejects.toThrow(ConflictException)
        checkpoint.pendingWrites = []
        await expect(act('save', { tool0: true })).rejects.toThrow(ConflictException)
        jest.advanceTimersByTime(870000)
        expect(await cards.resolve([ref])).toEqual([])
    })
    it('preserves the current card during graph replay and accepts cancellation after service removal', async () => {
        const { cards, act, ref, offer, runtime, current, workflow } = await setup()
        await act('configure', form)
        await expect(cards.show(runtime, offer)).rejects.toThrow(ConflictException)
        expect(current().step.kind).toBe('tools')
        expect(await cards.resolve([{ ...ref, messageId: randomUUID() }])).toEqual([])
        jest.spyOn(workflow, 'service').mockRejectedValue(new ForbiddenException())
        await expect(act('save', { tool0: true })).rejects.toThrow(ForbiddenException)
        await act('cancel')
        expect(current().step.kind).toBe('cancelled')
    })
    it('isolates threads, tenants, organizations, users and assistant sessions', async () => {
        const { cards, ref, ctx, actions } = await setup()
        expect(await cards.resolve([{ ...ref, threadId: 'other' }])).toEqual([])
        await expect(actions.cancel.execute({ ...ctx, threadId: 'other' })).rejects.toThrow(ConflictException)
        for (const method of ['currentUserId', 'getOrganizationId', 'currentTenantId'] as const) {
            const spy = jest.mocked(RequestContext[method])
            spy.mockReturnValueOnce('other')
            expect(await cards.resolve([ref])).toEqual([])
            spy.mockReturnValueOnce('other')
            await expect(actions.cancel.execute(ctx)).rejects.toThrow(NotFoundException)
        }
        const actor = (xpertId: string) =>
            ({
                clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
                resourceScope: { kind: 'assistant', xpertId }
            }) as IApiPrincipal
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(actor('other'))
        expect(await cards.resolve([ref])).toEqual([])
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(actor('assistant'))
        expect(await cards.resolve([ref])).toHaveLength(1)
    })
    it('rejects unoffered authentication and invalid fields before consuming a step', async () => {
        const { act, current, ctx, oauth } = await setup()
        for (const url of [
            'bad',
            'https://secret@example.test',
            'https://example.test?api_key=secret',
            'https://example.test?accessToken=secret'
        ])
            await expect(act('configure', { ...form, url })).rejects.toThrow()
        await expect(act('configure', { ...form, identity: 'organization' })).rejects.toThrow(ForbiddenException)
        await expect(act('continue')).rejects.toThrow(ConflictException)
        for (const scopes of ['r'.repeat(257), 'r '.repeat(101)])
            await expect(act('configure', { ...form, identity: 'user', scopes })).rejects.toThrow(BadRequestException)
        expect(current().nonce).toBe(ctx.fields.nonce)
        await act('configure', { ...form, identity: 'user', scopes: '  repo  read:org ' })
        expect(oauth.beginDraft).toHaveBeenCalledWith(
            'space',
            { binding: 'user', url: form.url, scopes: ['repo', 'read:org'] },
            expect.any(String)
        )
    })
    it('never includes OAuth fields on a public-only service', async () => {
        const entry: ServiceChoice = { ...manual, id: 'template:docs', authType: 'none' }
        const { act, cards, ref, current } = await setup(firstStep(entry), entry)
        expect(JSON.stringify(await cards.resolve([ref]))).not.toContain('/scopes')
        await expect(act('configure', { ...form, identity: 'user' })).rejects.toThrow(ForbiddenException)
        await act('configure', { ...form, scopes: 'discard' })
        expect(current().input.server.auth).toEqual({ type: 'none' })
    })
    it('retains editable fields on failure without echoing query credentials', async () => {
        const { act, current, preview } = await setup()
        preview.mockRejectedValue(new Error('unavailable'))
        await act('configure', { ...form, name: 'Corrected' })
        expect(current()).toMatchObject({
            issue: 'preview_failed',
            step: { previousName: 'Corrected', url: form.url, previousIdentity: 'none' }
        })
        await act('configure', { ...form, url: form.url + '?opaque=private' })
        expect(JSON.stringify(current())).not.toContain('private')
    })
    it.each([
        [[], 'no_tools'],
        [['duplicate', 'duplicate'], 'invalid_tools'],
        [['x'.repeat(257)], 'invalid_tools'],
        [Array.from({ length: 513 }, (_, i) => String(i)), 'too_many_tools']
    ] as const)('rejects unsupported previews %#', async (names, issue) => {
        const { act, preview, current } = await setup()
        preview.mockResolvedValue({ tools: names.map((name) => ({ name })) })
        await act('configure', form)
        expect(current()).toMatchObject({ issue, step: { kind: 'configure' } })
    })
    it('keeps all 512 tool choices at the preview limit', async () => {
        const { act, preview, current } = await setup()
        const tools = Array.from({ length: 512 }, (_, i) => ({ name: String(i) }))
        preview.mockResolvedValue({ tools })
        await act('configure', form)
        expect(current().step).toMatchObject({ kind: 'tools', tools: tools.map((t) => t.name) })
    })
    it('keeps draft credentials off the surface, rechecks the grant and commits only after preview', async () => {
        const { act, oauth, cards, ref, preview, commit, current, browser, create } = await setup()
        await act('configure', { ...form, identity: 'user' })
        const [{ widget }] = await cards.resolve([ref])
        expect(JSON.stringify(widget)).not.toContain(draft)
        expect(JSON.stringify(widget)).not.toContain('confidential')
        expect(widget.data.widgets[0].serverActions).toEqual(['mcp.access.cancel', 'mcp.access.check'])
        oauth.draftStatus.mockResolvedValueOnce({ status: 'pending' }).mockResolvedValueOnce({ status: 'pending' })
        expect(await browser()).toEqual({ url: redirect })
        await browser(true)
        expect(preview).not.toHaveBeenCalled()
        expect(current().issue).toBe('pending')
        await act('check')
        expect(preview).toHaveBeenCalledTimes(1)
        await act('save', { tool1: true })
        expect(commit).toHaveBeenCalledWith('space', expect.objectContaining({ draftId: draft, enabled: ['write'] }))
        expect(create).not.toHaveBeenCalled()
    })
    it('discards the draft if cancellation wins a slow status query', async () => {
        const { act, oauth, browser, current, preview, resume } = await setup()
        await act('configure', { ...form, identity: 'user' })
        let finish: () => void
        const started = new Promise<void>((resolve) =>
            oauth.draftStatus.mockImplementationOnce(
                () =>
                    new Promise((done) => {
                        finish = () => done({ status: 'connected' })
                        resolve()
                    })
            )
        )
        const pending = browser(true)
        await started
        await act('cancel')
        finish()
        await expect(pending).rejects.toThrow(ConflictException)
        expect(oauth.cancelDraft).toHaveBeenCalledWith('space', draft)
        expect(preview).not.toHaveBeenCalled()
        expect(resume).toHaveBeenCalledTimes(1)
        expect(current().decision).toEqual({ status: 'cancelled' })
    })
    it('requests new consent for changed scope and never trusts a client-supplied revision', async () => {
        const entry: ServiceChoice = { id: randomUUID(), name: 'Example', action: 'authorize', revision: 'old' }
        const { act, oauth, browser, current } = await setup(firstStep(entry), entry)
        entry.action = 'authorize-organization'
        entry.revision = 'changed'
        await act('continue', { shared: true, revision: 'changed' })
        expect(oauth.begin).not.toHaveBeenCalled()
        expect(current().step).toMatchObject({ kind: 'authorize', shared: true, revision: 'changed' })
        await act('continue', { shared: false, revision: 'old' })
        expect(oauth.begin).toHaveBeenCalledWith(
            expect.objectContaining({ revision: 'changed', toolsetId: entry.id }),
            false
        )
        expect(await browser()).toEqual({ url: redirect })
        entry.revision = 'new'
        await expect(browser()).rejects.toThrow(ConflictException)
        await act('check')
        expect(current().step).toMatchObject({ kind: 'authorize', revision: 'new' })
    })
    it('offers only the approved Connector binding and waits until the catalog confirms it', async () => {
        const entry: ServiceChoice = {
            ...manual,
            id: 'provider:example',
            url: form.url,
            connector: { provider: 'example', connected: false }
        }
        const { act, browser, preview, createBinding, current, cards, ref } = await setup(firstStep(entry), entry)
        await expect(act('configure', form)).rejects.toThrow(ConflictException)
        await act('continue', { bindingId: 'spoof' })
        const { id } = await createBinding.mock.results[0].value
        const [{ widget }] = await cards.resolve([ref])
        const buttons = widget.data.widgets[0].messages
            .flatMap((m) => m.surfaceUpdate?.components ?? [])
            .map((c) => c.component?.Button)
            .filter(Boolean)
        expect(buttons.find((b) => b.action.name === 'mcp.access.login').action.context).toContainEqual({
            key: 'launchType',
            value: { literalString: 'connector' }
        })
        expect(buttons.filter((b) => b.primary)).toHaveLength(1)
        expect(JSON.stringify(widget)).not.toContain(id)
        entry.connector.bindingId = id
        expect(await browser()).toEqual({ bindingId: id })
        await browser(true)
        expect(preview).not.toHaveBeenCalled()
        entry.connector.connected = true
        await act('check')
        expect(current().step.kind).toBe('tools')
        entry.connector.bindingId = randomUUID()
        await act('save', { tool0: true })
        expect(current().decision).toEqual({ status: 'failed', reason: 'denied' })
    })
})
