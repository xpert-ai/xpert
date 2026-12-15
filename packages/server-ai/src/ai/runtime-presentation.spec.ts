import { lastValueFrom, of, throwError, toArray } from 'rxjs'
import { runtimeMessageContent, runtimeStream, runtimeStreamPayload } from './runtime-presentation'
import { platformFailure } from '../plugin-resource/app-platform/platform-error'
import i18next, { t } from 'i18next'
import { serializeRunStreamPayload } from '../shared/stream/run-stream-payload'

describe('application user presentation boundary', () => {
    it.each(['on_agent_start', 'on_agent_end'])('keeps only public sub-agent correlation on %s', (event) => {
        const identity = { invocationKind: 'sub_agent', sourceToolCallId: 'call' }
        const data = { id: 'child', parentId: 'root', status: 'running' }
        const project = (metadata: object, name = event) =>
            runtimeStreamPayload(
                serializeRunStreamPayload({
                    type: 'event',
                    event: name,
                    data: { ...data, inputs: { input: 'private' }, metadata: { ...metadata, model: 'private' } }
                })
            )
        expect(project(identity)).toEqual({ type: 'event', event, data: { ...data, ...identity } })
        expect(project({ ...identity, presentation: 'runtime' })).toBeNull()
        expect(project({ ...identity, invocationKind: 'external_assistant' })).toEqual({ type: 'event', event, data })
        expect(project({ sourceToolCallId: 'call' })).toEqual({ type: 'event', event, data })
        expect(project({ ...identity, sourceToolCallId: { private: true } })).toEqual({
            type: 'event',
            event,
            data: { ...data, invocationKind: 'sub_agent' }
        })
        expect(project(identity, 'on_message_start')).toEqual({ type: 'event', event: 'on_message_start', data })
    })

    it('omits background executions before their metadata is stripped', () => {
        const data = { id: 'background', metadata: { presentation: 'runtime' } }
        for (const event of ['on_agent_start', 'on_agent_end']) {
            expect(runtimeStreamPayload({ type: 'event', event, data })).toBeNull()
        }
    })

    it('restores presentation on legacy title progress during replay', () => {
        const event = {
            type: 'event',
            event: 'on_chat_event',
            data: { type: 'conversation_title_summary', status: 'success' }
        }
        expect(serializeRunStreamPayload(event)).toEqual({ ...event, data: { ...event.data, presentation: 'runtime' } })
    })

    const replyId = '00000000-0000-4000-8000-000000000001'
    const inlineWidget = {
        id: 'inline',
        type: 'component' as const,
        data: { type: 'Widget' as const, category: 'Dashboard' as const, widgets: [] }
    }
    it.each([false, true])(
        'keeps streamed text when a Redis end event has no content (restricted=%s)',
        async (restricted) => {
            const end = serializeRunStreamPayload({
                type: 'event',
                event: 'on_message_end',
                data: { id: replyId, role: 'ai', content: 'Full text', status: 'success' }
            })
            const events = await lastValueFrom(
                runtimeStream(of({ id: '42-0', data: JSON.stringify(end) }), restricted, async () => [
                    { messageId: replyId, widget: inlineWidget }
                ]).pipe(toArray())
            )
            expect(events).toHaveLength(2)
            expect(events[0].data).toEqual({ type: 'message', data: { ...inlineWidget, messageId: replyId } })
            const last = typeof events[1].data === 'string' ? JSON.parse(events[1].data) : events[1].data
            expect(last.data).not.toHaveProperty('content')
            expect(events[1].id).toBe('42-0')
        }
    )

    it('restores inline widgets inside a reconnect snapshot without changing its cursor or message order', async () => {
        const before = { type: 'text' as const, text: 'Before' }
        const after = { type: 'text' as const, text: 'After' }
        const placeholder = { ...inlineWidget, data: { ...inlineWidget.data, widgets: [] } }
        const snapshot = {
            version: 1,
            threadId: 'thread',
            runId: 'run',
            segmentId: 'segment',
            revision: 1,
            cursor: '42-0',
            savedAt: '2026-11-20T00:00:00Z',
            activeMessageId: replyId,
            messages: [{ id: replyId, role: 'ai', executionId: 'run', content: [before, placeholder, after] }]
        }
        const event = { id: '42-0', data: { type: 'stream_snapshot', snapshot, continuous: true } }
        const projected = await lastValueFrom(
            runtimeStream(of(event), false, async () => [{ messageId: replyId, widget: inlineWidget }])
        )
        expect(projected).toEqual({
            ...event,
            data: {
                ...event.data,
                snapshot: {
                    ...snapshot,
                    messages: [{ ...snapshot.messages[0], content: [before, inlineWidget, after] }]
                }
            }
        })
        expect(await lastValueFrom(runtimeStream(of(event), true, async () => []).pipe(toArray()))).toEqual([])
    })
    it.each(['163097', 163097, null, 'invalid'])(
        'retains terminal events with persisted duration %p in live and replay presentation',
        async (elapsedTime) => {
            const event = {
                type: 'event',
                event: 'on_agent_end',
                data: { id: 'child', parentId: 'root', status: 'success', elapsedTime, inputs: { secret: true } }
            }
            for (const data of [event, JSON.stringify(event)]) {
                const result = await lastValueFrom(runtimeStream(of({ data }), true))
                const payload = typeof result.data === 'string' ? JSON.parse(result.data) : result.data
                expect(payload).toEqual({
                    type: 'event',
                    event: 'on_agent_end',
                    data: {
                        id: 'child',
                        parentId: 'root',
                        status: 'success',
                        ...(elapsedTime === 'invalid' || elapsedTime === null ? {} : { elapsedTime: 163097 })
                    }
                })
            }
        }
    )
    beforeAll(async () => {
        await i18next.init({
            lng: 'en',
            resources: {
                en: {
                    'server-ai': {
                        Error: {
                            application_credit_limit: 'Your available credits are insufficient.',
                            application_skill_sync_conflict: 'Retry after workspace file updates finish.'
                        }
                    }
                }
            }
        })
    })
    it.each([true, false])(
        'forwards the published tool row unchanged in live and replay streams (restricted=%s)',
        async (restricted) => {
            const row = {
                type: 'component' as const,
                id: 'tool-1',
                executionId: 'child',
                data: {
                    category: 'Tool' as const,
                    toolPresentation: 'redacted',
                    tool: 'lookup',
                    title: '查询状态',
                    icon: { type: 'emoji', value: '🔎' },
                    input: null,
                    output: false
                }
            }
            const message = { type: 'message', data: row }
            const live = await lastValueFrom(runtimeStream(of({ data: message }), restricted))
            expect((live.data as typeof message).data).toBe(row)
            const replay = await lastValueFrom(runtimeStream(of({ data: JSON.stringify(message) }), restricted))
            expect(typeof replay.data === 'string' ? JSON.parse(replay.data) : replay.data).toEqual(message)
            expect(runtimeMessageContent([row])[0]).toBe(row)
        }
    )

    it.each([false, true])(
        'attaches only the receipt widget to the restricted assistant reply (Redis=%s)',
        async (redis) => {
            const id = '6ee51e30-de77-4a61-8d82-e34b9a1edbc6'
            const forged = {
                id: 'untrusted',
                type: 'component',
                data: { category: 'Dashboard', type: 'Widget', widgets: [] }
            }
            const widget = { ...forged, id: 'receipt' } as const
            const text = { type: 'text', text: 'Choose a project.' }
            const payload = {
                type: 'event',
                event: 'on_message_end',
                data: {
                    id,
                    role: 'ai',
                    content: [forged, { type: 'reasoning', text: 'private' }, text],
                    private: 'diagnostic'
                }
            }
            const event = { id: '42-0', data: redis ? JSON.stringify(payload) : payload }
            const resolve = jest.fn().mockResolvedValue([{ messageId: id, widget }])
            const projected = await lastValueFrom(runtimeStream(of(event), true, resolve))
            expect(resolve).toHaveBeenCalledWith([id])
            expect(projected).toEqual({
                id: '42-0',
                data: { type: 'event', event: 'on_message_end', data: { id, role: 'ai', content: [text, widget] } }
            })
            resolve.mockResolvedValue([{ messageId: 'another reply', widget }])
            expect((await lastValueFrom(runtimeStream(of(event), true, resolve))).data).toEqual(
                runtimeStreamPayload(payload)
            )
        }
    )

    it('omits private tool diagnostics, widgets and unmarked partials from the application transcript', () => {
        for (const data of [
            { category: 'Tool', tool: 'lookup', output: 'provider response' },
            { category: 'Dashboard', tool: 'lookup' },
            { status: 'fail' }
        ]) {
            const row = { type: 'component' as const, id: 'call', data }
            expect(runtimeStreamPayload({ type: 'message', data: row })).toBeNull()
            expect(runtimeMessageContent([row])).toEqual([])
        }
    })

    it.each([undefined, 'live-app-lease'])(
        'preserves an authorized App reference in live, replay and history (lease=%s)',
        async (appInstanceToken) => {
            const reference = {
                type: 'McpApp' as const,
                appInstanceId: 'settings-app',
                appInstanceToken,
                resourceUri: 'ui://xpert/middleware/project-settings',
                toolName: 'configure_project',
                toolCallId: 'configure-call',
                executionId: 'run',
                title: { en_US: 'Project settings', zh_Hans: '项目设置' },
                status: 'success' as const
            }
            const row = {
                type: 'component' as const,
                id: 'configure-call',
                executionId: 'run',
                agentKey: 'private-agent',
                data: {
                    ...reference,
                    category: 'Dashboard' as const,
                    input: { private: 'diagnostic-input' },
                    output: 'diagnostic-output',
                    toolInput: { scope: 'commercial' },
                    toolResult: { content: [{ type: 'text', text: 'business-data' }] },
                    data: reference,
                    html: '<script>private</script>'
                }
            }
            const expected = {
                type: 'component',
                id: row.id,
                executionId: 'run',
                data: { ...reference, category: 'Dashboard' }
            }
            expect(runtimeMessageContent([row])).toEqual([expected])
            for (const data of [{ type: 'message', data: row }, JSON.stringify({ type: 'message', data: row })]) {
                const result = await lastValueFrom(runtimeStream(of({ data }), true))
                expect(result.data).toEqual({ type: 'message', data: expected })
                expect(JSON.stringify(result)).not.toMatch(/private|diagnostic|toolInput|toolResult|business-data/)
            }
        }
    )

    it.each([
        { type: 'Dashboard' },
        { type: 'McpApp', appInstanceId: '' },
        { type: 'McpApp', resourceUri: 'https://untrusted.test' },
        { type: 'McpApp', toolName: '' }
    ])('does not promote an invalid widget to an App reference: %j', (invalid) => {
        const row = {
            type: 'component' as const,
            id: 'call',
            data: {
                category: 'Dashboard' as const,
                type: 'McpApp',
                appInstanceId: 'app',
                resourceUri: 'ui://settings',
                toolName: 'configure',
                ...invalid
            }
        }
        expect(runtimeMessageContent([row])).toEqual([])
        expect(runtimeStreamPayload({ type: 'message', data: row })).toBeNull()
    })

    it('keeps business replies and execution lifecycle without nested entities or execution inputs', () => {
        expect(
            runtimeStreamPayload({
                type: 'message',
                data: {
                    type: 'text',
                    text: 'Your document is ready',
                    id: 'reply',
                    executionId: 'run',
                    agentKey: 'internal',
                    metadata: { secret: 'secret' }
                }
            })
        ).toEqual({
            type: 'message',
            data: { type: 'text', text: 'Your document is ready', id: 'reply', executionId: 'run' }
        })
        const result = runtimeStreamPayload({
            type: 'event',
            event: 'on_agent_start',
            data: {
                id: 'run',
                title: 'Analysis',
                status: 'running',
                inputs: 'system prompt',
                xpert: { graph: 'private' },
                metadata: { model: 'private' }
            }
        })
        expect(result).toEqual({
            type: 'event',
            event: 'on_agent_start',
            data: { id: 'run', title: 'Analysis', status: 'running' }
        })
    })

    it('applies the same content projection to persisted history and preserves file delivery receipts', () => {
        const delivery = {
            type: 'file_activity' as const,
            id: 'receipt',
            executionId: 'run',
            agentKey: 'internal',
            data: {
                version: 1 as const,
                receiptId: 'receipt',
                toolCallId: 'tool',
                updatedAt: '2026-10-29T00:00:00Z',
                kind: 'delivery' as const,
                status: 'success' as const,
                outputs: []
            }
        }
        expect(
            runtimeMessageContent([{ type: 'text', text: 'Done' }, { type: 'reasoning', text: 'private' }, delivery])
        ).toEqual([
            { type: 'text', text: 'Done' },
            { ...delivery, agentKey: undefined }
        ])
    })

    it('bounds errors while leaving operator diagnostics unchanged', async () => {
        const raw = { data: { type: 'event', event: 'on_error', data: 'https://provider.test?key=secret' } }
        const restricted = await lastValueFrom(runtimeStream(of(raw), true).pipe(toArray()))
        expect(JSON.stringify(restricted)).not.toContain('secret')
        const failure = await lastValueFrom(
            runtimeStream(
                throwError(() => Error('key=secret')),
                true
            ).pipe(toArray())
        )
        expect(JSON.stringify(failure)).not.toContain('secret')
        expect(await lastValueFrom(runtimeStream(of(raw), false))).toBe(raw)
    })

    it('preserves explicit business failure reasons in live, replayed and terminal events', async () => {
        const failure = platformFailure('application_credit_limit', 402)
        const message = t('server-ai:Error.application_credit_limit')
        expect(failure.getResponse()).toEqual({ code: 'application_credit_limit', message })
        const raw = {
            type: 'event',
            event: 'on_message_end',
            data: {
                id: 'reply',
                status: 'error',
                error: failure.message,
                inputs: 'private prompt'
            }
        }
        const expected = {
            type: 'event',
            event: 'on_message_end',
            data: { id: 'reply', status: 'error', error: message }
        }
        expect(runtimeStreamPayload(raw)).toEqual(expected)
        const replay = await lastValueFrom(runtimeStream(of({ data: JSON.stringify(raw) }), true))
        expect(replay.data).toEqual(expected)
        const caught = await lastValueFrom(
            runtimeStream(
                throwError(() => failure),
                true
            )
        )
        expect(caught.data).toEqual({ type: 'event', event: 'on_error', data: message })
    })

    it('shows the skill sync message in live and replayed conversation errors', async () => {
        const failure = platformFailure('application_skill_sync_conflict', 409)
        const event = {
            type: 'event',
            event: 'on_conversation_end',
            data: { status: 'error', error: failure.message }
        }
        const visible = { ...event, data: { status: 'error', error: 'Retry after workspace file updates finish.' } }
        expect(runtimeStreamPayload(event)).toEqual(visible)
        const replay = await lastValueFrom(runtimeStream(of({ data: JSON.stringify(event) }), true))
        expect(replay.data).toEqual(visible)
    })

    it.each([
        'APP_PLATFORM_FAILURE:application_credit_limit\nprovider secret',
        'APP_PLATFORM_FAILURE:application_maintenance_actor_invalid',
        'https://provider.test?key=private',
        { code: 'application_credit_limit', message: 'private' }
    ])('does not expose unrecognized or untrusted execution error details', (error) => {
        const result = runtimeStreamPayload({
            type: 'event',
            event: 'on_conversation_end',
            data: { status: 'error', error }
        })
        expect(JSON.stringify(result)).not.toMatch(/private|provider|maintenance_actor|APP_PLATFORM_FAILURE/)
        expect(result).toMatchObject({ data: { status: 'error', error: expect.any(String) } })
    })
})
