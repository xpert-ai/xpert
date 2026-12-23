import { ModelFeature } from '@xpert-ai/contracts'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages'
import type {
    ArtifactRecord,
    ArtifactVersionRecord,
    CreateArtifactInput,
    EnsureArtifactVersionInput,
    WorkspacePortableFileReference,
    WorkspaceRuntimeWriteInput
} from '@xpert-ai/plugin-sdk'
import { END, MemorySaver, MessagesAnnotation, START, StateGraph } from '@langchain/langgraph'
import sharp from 'sharp'
import i18next from 'i18next'
import { ToolImageArtifacts, type ToolImageArtifactsOptions } from './tool-image-artifacts'
import type { ToolImageTextResultPolicy } from './tool-image-messages'

const scope = { tenantId: 'tenant', organizationId: 'org', userId: 'user', conversationId: 'conversation' }
const source = { pluginName: 'test.images', resourceType: 'image', presentationSource: 'sandbox' as const }
const toolName = 'test_screenshot'

function fixture(textResultPolicy?: ToolImageTextResultPolicy, options?: ToolImageArtifactsOptions) {
    let artifact: ArtifactRecord
    let version: ArtifactVersionRecord
    let buffer: Buffer
    const reference: WorkspacePortableFileReference = {
        source: 'platform.workspace.files',
        catalog: 'users',
        scopeId: 'user',
        ...scope,
        filePath: 'image.png',
        workspacePath: '/workspace/image.png'
    }
    const files = {
        writeRuntimeBuffer: jest.fn(async (input: WorkspaceRuntimeWriteInput) => {
            buffer = input.buffer
            const name = input.fileName ?? 'image.png'
            return { name, filePath: name, workspacePath: `/workspace/${name}`, catalog: 'users' as const, reference }
        }),
        readRuntimeBuffer: jest.fn(async () => ({
            name: 'image.png',
            filePath: 'image.png',
            workspacePath: '/workspace/image.png',
            catalog: 'users' as const,
            reference,
            buffer
        }))
    }
    const artifacts = {
        createArtifact: jest.fn(async (input: CreateArtifactInput) => {
            artifact = {
                id: 'artifact',
                kind: 'image',
                status: 'active',
                ...input.scope,
                ...input.source,
                metadata: input.metadata
            }
            return artifact
        }),
        ensureArtifactVersion: jest.fn(async (input: EnsureArtifactVersionInput) => {
            version = { ...input, id: 'version', versionNumber: 1, status: 'active' }
            return { version, outcome: 'created' as const }
        }),
        getArtifact: jest.fn(async () => artifact),
        listArtifactVersions: jest.fn(async () => [version])
    }
    const images = new ToolImageArtifacts(artifacts, files, scope, source, textResultPolicy, options)
    const save = async (background = '#336699') => {
        const png = await sharp({ create: { width: 8, height: 6, channels: 3, background } })
            .png()
            .toBuffer()
        const presentation = await images.save({ buffer: png, mimeType: 'image/png', title: 'Screenshot' })
        const message = new ToolMessage({
            name: toolName,
            tool_call_id: 'call',
            content: 'Captured',
            artifact: presentation
        })
        const messages = [
            new AIMessage({ content: '', tool_calls: [{ name: toolName, id: 'call', args: {} }] }),
            message
        ]
        return { png, presentation, messages }
    }
    return {
        files,
        artifacts,
        images,
        save,
        setBuffer: (value: Buffer) => {
            buffer = value
        }
    }
}

describe('Tool image artifacts', () => {
    beforeAll(async () => {
        await i18next.init({ lng: 'en', resources: {} })
    })
    it.each(['missing', 'changed', 'revoked', 'deleted', 'file_missing', 'scope', 'batch_limit'] as const)(
        'reports %s image evidence without changing history or replaying the operation',
        async (failure) => {
            const f = fixture(undefined, { unavailableImages: 'report', includeRecentImages: false })
            const { messages, presentation } = await f.save()
            const receipt = messages[1]
            if (!(receipt instanceof ToolMessage)) throw new Error('Expected tool receipt')
            if (failure === 'missing') receipt.artifact = undefined
            if (failure === 'changed') f.setBuffer(Buffer.from('changed'))
            if (failure === 'revoked') f.artifacts.getArtifact.mockRejectedValueOnce(new ForbiddenException())
            if (failure === 'deleted') f.artifacts.getArtifact.mockRejectedValueOnce(new NotFoundException())
            if (failure === 'file_missing')
                f.files.readRuntimeBuffer.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' }))
            if (failure === 'scope')
                f.artifacts.getArtifact.mockResolvedValueOnce({
                    ...(await f.artifacts.getArtifact()),
                    userId: 'another-user'
                })
            if (failure === 'batch_limit') presentation.attachments = Array(4).fill(presentation.attachments[0])
            const original = JSON.stringify(messages)
            const input = await f.images.prepareModelInput(messages, [toolName])
            expect(input.requirements).toBeUndefined()
            expect(input.messages).toHaveLength(2)
            expect(input.messages[1]).toMatchObject({ name: toolName, tool_call_id: 'call', status: 'error' })
            expect(JSON.parse(String(input.messages[1].content))).toMatchObject({
                code: failure === 'batch_limit' ? 'tool_image_batch_limit' : 'tool_image_unavailable',
                observationUnavailable: true,
                operationReceipt: 'Captured'
            })
            if (failure !== 'batch_limit') {
                const receipt = JSON.parse(String(input.messages[1].content))
                if (failure === 'missing') expect(receipt.message).toContain('valid image attachment')
                else if (failure === 'changed') expect(receipt.message).toContain('failed verification')
                else expect(receipt.message).toContain('missing or inaccessible')
            }
            expect(JSON.stringify(input)).not.toContain('data:image')
            expect(JSON.stringify(messages)).toBe(original)
            if (['revoked', 'deleted', 'scope', 'missing', 'batch_limit'].includes(failure))
                expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
        }
    )
    it('keeps verified parallel images when another call has no usable image', async () => {
        const f = fixture(undefined, { unavailableImages: 'report', includeRecentImages: false })
        const { messages } = await f.save()
        const request = new AIMessage({
            content: '',
            tool_calls: [
                { name: toolName, id: 'call', args: {} },
                { name: toolName, id: 'missing', args: {} }
            ]
        })
        const missing = new ToolMessage({
            name: toolName,
            tool_call_id: 'missing',
            content: 'Action applied; image lost'
        })
        const input = await f.images.prepareModelInput([request, messages[1], missing], [toolName])
        expect(input.requirements?.features).toContain(ModelFeature.VISION)
        expect(input.messages[2]).toMatchObject({ tool_call_id: 'missing', status: 'error' })
        expect(String(input.messages[2].content)).toContain('Action applied; image lost')
        expect(JSON.stringify(input.messages[3])).toContain('data:image/png;base64,')
        expect(f.files.readRuntimeBuffer).toHaveBeenCalledTimes(1)
    })
    it.each([new Error('database unavailable'), new DOMException('Cancelled', 'AbortError')])(
        'does not turn unexpected or cancelled reads into image diagnostics: %s',
        async (error) => {
            const f = fixture(undefined, { unavailableImages: 'report' })
            const { messages } = await f.save()
            f.artifacts.getArtifact.mockRejectedValueOnce(error)
            await expect(f.images.prepareModelInput(messages, [toolName])).rejects.toBe(error)
        }
    )
    it('does not repair missing tool replies by inventing image failures', async () => {
        const f = fixture(undefined, { unavailableImages: 'report' })
        const { messages } = await f.save()
        const request = new AIMessage({
            content: '',
            tool_calls: [
                { name: toolName, id: 'call', args: {} },
                { name: toolName, id: 'missing', args: {} }
            ]
        })
        await expect(f.images.prepareModelInput([request, messages[1]], [toolName])).rejects.toThrow('incomplete')
    })
    it('retains current pixels when system context surrounds tool receipts', async () => {
        const { images, save, files } = fixture(undefined, { includeRecentImages: false })
        const { messages, png } = await save()
        const guidance = new SystemMessage('Use the actual observation')
        const input = [messages[0], guidance, messages[1], guidance]
        const checkpoint = JSON.stringify(input)
        const result = await images.prepareModelInput(input, [toolName])
        expect(result.requirements?.features).toContain(ModelFeature.VISION)
        expect(JSON.stringify(result.messages.at(-1).content)).toContain(png.toString('base64'))
        expect(files.readRuntimeBuffer).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(input)).toBe(checkpoint)
    })
    it('keeps round validation and new-user boundaries with system context', async () => {
        const { images, save } = fixture(undefined, { includeRecentImages: false })
        const { messages } = await save()
        const guidance = new SystemMessage('Evidence context')
        const incomplete = new AIMessage({
            content: '',
            tool_calls: [
                { name: toolName, id: 'call', args: {} },
                { name: toolName, id: 'missing', args: {} }
            ]
        })
        await expect(
            images.prepareModelInput([incomplete, guidance, messages[1], guidance], [toolName])
        ).rejects.toThrow('incomplete')
        const nextTurn = await images.prepareModelInput(
            [...messages, new HumanMessage('New task'), guidance],
            [toolName]
        )
        expect(nextTurn.requirements).toBeUndefined()
        expect(JSON.stringify(nextTurn.messages)).not.toContain('data:image')
    })
    it.each(['text', 'blocks'] as const)(
        'supplies only current pixels and removes historical %s coordinates',
        async (format) => {
            const f = fixture(undefined, { includeRecentImages: false })
            const previous = await f.save('#112233')
            const current = await f.save('#ff3300')
            const oldFrame = 'Historical frame: left=257, top=0, width=485, height=1000'
            const messages = [
                previous.messages[0],
                new ToolMessage({
                    name: toolName,
                    tool_call_id: 'call',
                    content: format === 'text' ? oldFrame : [{ type: 'text', text: oldFrame }],
                    artifact: previous.presentation
                }),
                new AIMessage({ content: '', tool_calls: [{ name: toolName, id: 'crop', args: {} }] }),
                new ToolMessage({
                    name: toolName,
                    tool_call_id: 'crop',
                    content: 'Current magnified observation',
                    artifact: current.presentation
                })
            ]
            const original = JSON.stringify(messages)
            const input = await f.images.prepareModelInput(messages, [toolName])
            expect(input.messages[1].content).toContain('Historical image output is not current visual input')
            expect((input.messages[1] as ToolMessage).artifact).toBeUndefined()
            expect(JSON.stringify(input.messages)).not.toContain(oldFrame)
            const inspection = JSON.stringify(input.messages.at(-1)?.content)
            expect(inspection.match(/data:image\/png;base64/g)).toHaveLength(1)
            expect(inspection).toContain(current.png.toString('base64'))
            expect(inspection).not.toContain(previous.png.toString('base64'))
            expect(inspection).toContain('Current magnified observation')
            expect(f.files.readRuntimeBuffer).toHaveBeenCalledTimes(1)
            expect(JSON.stringify(messages)).toBe(original)
        }
    )
    it('does not revive older images when the current image round fails in current-only mode', async () => {
        const f = fixture(undefined, { includeRecentImages: false })
        const previous = await f.save()
        const messages = [
            ...previous.messages,
            new AIMessage({ content: '', tool_calls: [{ name: toolName, id: 'failed', args: {} }] }),
            new ToolMessage({ name: toolName, tool_call_id: 'failed', status: 'error', content: 'Capture failed' })
        ]
        const original = JSON.stringify(messages)
        const input = await f.images.prepareModelInput(messages, [toolName])
        expect(input.requirements).toBeUndefined()
        expect(input.messages).toHaveLength(messages.length)
        expect(input.messages[1].content).toContain('Historical image output is not current visual input')
        expect((input.messages[1] as ToolMessage).artifact).toBeUndefined()
        expect(input.messages.at(-1)?.content).toBe('Capture failed')
        expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
        expect(JSON.stringify(messages)).toBe(original)
    })
    it.each([undefined, {}, { includeRecentImages: undefined }, { includeRecentImages: true }])(
        'includes recent comparison images with options %j, rechecks access, and leaves checkpoints unchanged',
        async (options) => {
            const first = fixture(),
                second = fixture()
            const a = await first.save(),
                b = await second.save('#ff3300')
            const firstArtifact = await first.artifacts.getArtifact()
            const otherArtifact = { ...(await second.artifacts.getArtifact()), id: 'other' }
            const [v] = await second.artifacts.listArtifactVersions()
            const otherVersion = {
                ...v,
                id: 'other-version',
                artifactId: 'other',
                workspaceFileRef: { ...v.workspaceFileRef!, filePath: 'other.png' }
            }
            const api = new ToolImageArtifacts(
                {
                    ...first.artifacts,
                    getArtifact: async (id) => (id === 'other' ? otherArtifact : firstArtifact),
                    listArtifactVersions: async (input) =>
                        input.artifactId === 'other' ? [otherVersion] : first.artifacts.listArtifactVersions()
                },
                {
                    ...first.files,
                    readRuntimeBuffer: async (reference) => ({
                        ...(await first.files.readRuntimeBuffer()),
                        buffer: typeof reference !== 'string' && reference.filePath === 'other.png' ? b.png : a.png
                    })
                },
                scope,
                source,
                undefined,
                options
            )
            const messages = [
                ...a.messages,
                new AIMessage({ content: '', tool_calls: [{ name: toolName, id: 'other-call', args: {} }] }),
                new ToolMessage({
                    name: toolName,
                    tool_call_id: 'other-call',
                    content: 'Other document',
                    artifact: {
                        ...b.presentation,
                        attachments: b.presentation.attachments.map((image) => ({
                            ...image,
                            artifactId: 'other',
                            artifactVersionId: 'other-version'
                        }))
                    }
                })
            ]
            const original = JSON.stringify(messages)
            const result = await api.prepareModelInput(messages, [toolName])
            expect(JSON.stringify(result.messages.at(-1)?.content).match(/data:image\/png;base64/g)).toHaveLength(2)
            expect(JSON.stringify(messages)).toBe(original)
            const calls = ['b1', 'b2', 'b3'].map((id) => ({ id, name: toolName, args: {} }))
            const current = messages.at(-1) as ToolMessage
            const fullRound = [
                ...a.messages,
                new AIMessage({ content: '', tool_calls: calls }),
                ...calls.map(
                    (call) =>
                        new ToolMessage({
                            name: toolName,
                            tool_call_id: call.id,
                            content: current.content,
                            artifact: current.artifact
                        })
                )
            ]
            const bounded = await api.prepareModelInput(fullRound, [toolName])
            expect(JSON.stringify(bounded.messages.at(-1)?.content).match(/data:image\/png;base64/g)).toHaveLength(3)
            firstArtifact.status = 'archived'
            await expect(api.prepareModelInput(messages, [toolName])).rejects.toThrow()
        }
    )
    it('hydrates images from multiple action tools while allowing non-image results in the same family', async () => {
        const f = fixture()
        const { presentation } = await f.save()
        const messages = [
            new AIMessage({
                content: '',
                tool_calls: [
                    { name: 'desktop_action', id: 'action', args: {} },
                    { name: 'desktop_apps', id: 'apps', args: {} }
                ]
            }),
            new ToolMessage({
                name: 'desktop_action',
                tool_call_id: 'action',
                content: 'Observed',
                artifact: presentation
            }),
            new ToolMessage({ name: 'desktop_apps', tool_call_id: 'apps', content: 'Released' })
        ]
        const result = await f.images.messagesForModel(messages, ['desktop_action'])
        expect(result).toHaveLength(4)
        expect(JSON.stringify(result[3].content)).toContain('data:image/png;base64,')
        expect(JSON.stringify(messages)).not.toContain('base64')
        expect(await f.images.messagesForModel(messages, ['unrelated_tool'])).toBe(messages)
    })

    describe('host-approved text receipts', () => {
        const textPolicy: ToolImageTextResultPolicy = (call, content) =>
            call.name === toolName && call.args.action === 'list' && content === '{"items":[]}'
        const call = { name: toolName, id: 'list', args: { action: 'list' } }
        const receipt = () => new ToolMessage({ name: toolName, tool_call_id: call.id, content: '{"items":[]}' })
        const round = () => [new AIMessage({ content: '', tool_calls: [call] }), receipt()]

        it('continues without image storage or vision for a validated non-visual operation', async () => {
            const f = fixture(textPolicy)
            const messages = round()
            const original = JSON.stringify(messages)
            const result = await f.images.prepareModelInput(messages, [toolName])
            expect(result.messages).toBe(messages)
            expect(result.requirements).toBeUndefined()
            expect(JSON.stringify(messages)).toBe(original)
            expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
            expect(f.artifacts.getArtifact).not.toHaveBeenCalled()
        })
        it('keeps validated text receipts when system context separates calls and replies', async () => {
            const f = fixture(textPolicy)
            const current = round()
            const guidance = new SystemMessage('Use the actual result')
            const messages = [current[0], guidance, current[1], guidance]
            const result = await f.images.prepareModelInput(messages, [toolName])
            expect(result.messages).toBe(messages)
            expect(result.requirements).toBeUndefined()
            expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
        })

        it('still requires an image unless the host explicitly enables a text policy', async () => {
            await expect(fixture().images.prepareModelInput(round(), [toolName])).rejects.toThrow()
        })

        it('hydrates a visual operation alongside a text receipt from the same tool', async () => {
            const f = fixture(textPolicy)
            const { presentation } = await f.save()
            const text = receipt()
            const messages = [
                new AIMessage({
                    content: '',
                    tool_calls: [call, { name: toolName, id: 'image', args: { action: 'capture' } }]
                }),
                text,
                new ToolMessage({ name: toolName, tool_call_id: 'image', content: 'Captured', artifact: presentation })
            ]
            const original = JSON.stringify(messages)
            const result = await f.images.prepareModelInput(messages, [toolName])
            expect(result.messages).toHaveLength(4)
            expect(result.messages[1]).toBe(text)
            expect(result.requirements).toEqual({ features: [ModelFeature.VISION] })
            expect(JSON.stringify(result.messages.at(-1)?.content)).toContain('data:image/png;base64,')
            expect(f.files.readRuntimeBuffer).toHaveBeenCalledTimes(1)
            expect(JSON.stringify(messages)).toBe(original)
        })

        it.each(['visual action', 'invalid receipt', 'unmatched call ID', 'wrong tool name', 'incomplete round'])(
            'rejects %s even when a text policy is enabled',
            async (variant) => {
                const f = fixture(textPolicy)
                const request = variant === 'visual action' ? { ...call, args: { action: 'capture' } } : call
                const calls =
                    variant === 'incomplete round'
                        ? [request, { name: 'another_tool', id: 'missing', args: {} }]
                        : [request]
                const messages = [
                    new AIMessage({ content: '', tool_calls: calls }),
                    new ToolMessage({
                        name: variant === 'wrong tool name' ? 'another_tool' : toolName,
                        tool_call_id: variant === 'unmatched call ID' ? 'other' : call.id,
                        content: variant === 'invalid receipt' ? '{"items":"invalid"}' : '{"items":[]}'
                    })
                ]
                await expect(f.images.prepareModelInput(messages, [toolName])).rejects.toThrow()
                expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
            }
        )

        it.each(['artifact', 'inline image', 'structured image'])(
            'does not let a text policy bypass validation of %s content',
            async (variant) => {
                const f = fixture(() => true)
                const messages = [
                    new AIMessage({ content: '', tool_calls: [call] }),
                    new ToolMessage({
                        name: toolName,
                        tool_call_id: call.id,
                        content:
                            variant === 'structured image'
                                ? [{ type: 'image_url', image_url: { url: 'data:image/png;base64,SECRET' } }]
                                : variant === 'inline image'
                                  ? 'data:image/png;base64,SECRET'
                                  : '{"items":[]}',
                        artifact: variant === 'artifact' ? { invalid: true } : undefined
                    })
                ]
                await expect(f.images.prepareModelInput(messages, [toolName])).rejects.toThrow()
                expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
            }
        )

        it('preserves historical text receipts without replaying old image bytes', async () => {
            const f = fixture(textPolicy)
            const { messages: screenshot } = await f.save()
            const messages = [...screenshot, ...round(), new AIMessage('Done'), new HumanMessage('Continue')]
            const original = JSON.stringify(messages)
            const result = await f.images.prepareModelInput(messages, [toolName])
            expect(result.messages[3].content).toBe('{"items":[]}')
            expect(result.requirements).toBeUndefined()
            expect(JSON.stringify(result.messages)).not.toContain('base64')
            expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
            expect(JSON.stringify(messages)).toBe(original)
        })

        it('does not authorize a receipt using a call from before an intervening user message', async () => {
            const f = fixture(textPolicy)
            const messages = [round()[0], new HumanMessage('Continue'), receipt(), new AIMessage('Done')]
            const result = await f.images.prepareModelInput(messages, [toolName])
            expect(result.messages[2].content).not.toBe('{"items":[]}')
        })
    })

    it('stores one binary path for repeated content and returns reference-only presentation', async () => {
        const f = fixture()
        const first = await f.save()
        const second = await f.save()
        expect(first.presentation).toEqual(second.presentation)
        expect(first.presentation.attachments[0]).toMatchObject({
            type: 'image',
            artifactId: 'artifact',
            artifactVersionId: 'version',
            width: 8,
            height: 6
        })
        const writes = f.files.writeRuntimeBuffer.mock.calls
        expect(writes[0][0].fileName).toBe(writes[1][0].fileName)
        expect(writes[0][0].buffer).toBeInstanceOf(Buffer)
        expect(f.artifacts.createArtifact.mock.calls[0][0].scope).toEqual({
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user'
        })
        expect(JSON.stringify(first.presentation)).not.toMatch(/data:|base64|workspacePath|buffer/i)
    })

    it('hydrates only model input without changing persisted messages, and supports retries and resumes', async () => {
        const f = fixture()
        const { messages } = await f.save()
        const serialized = JSON.stringify(messages)
        const forwarded = await f.images.messagesForModel(messages, toolName)
        expect(forwarded).toHaveLength(3)
        expect(forwarded[2]).toBeInstanceOf(HumanMessage)
        expect(JSON.stringify(forwarded[2].content)).toContain('data:image/png;base64,')
        expect(JSON.stringify(messages)).toBe(serialized)
        expect(serialized).not.toContain('base64')
        // A fresh facade recovers from immutable storage, not an in-memory batch.
        const resumed = new ToolImageArtifacts(f.artifacts, f.files, scope, source)
        expect((await resumed.messagesForModel(messages, toolName))[2].content).toEqual(forwarded[2].content)
        expect((await f.images.messagesForModel(messages, toolName))[2].content).toEqual(forwarded[2].content)
    })

    it('keeps image bytes out of graph checkpoints while the model receives them', async () => {
        const f = fixture()
        const { messages } = await f.save()
        const graph = new StateGraph(MessagesAnnotation)
            .addNode('inspect-image', async (state) => {
                const modelMessages = await f.images.messagesForModel(state.messages, toolName)
                expect(JSON.stringify(modelMessages.at(-1)?.content)).toContain('data:image/png;base64,')
                return { messages: [new AIMessage('Image inspected')] }
            })
            .addEdge(START, 'inspect-image')
            .addEdge('inspect-image', END)
            .compile({ checkpointer: new MemorySaver() })
        const config = { configurable: { thread_id: 'tool-image-checkpoint-test' } }
        await graph.invoke({ messages }, config)
        const state = await graph.getState(config)
        expect(JSON.stringify(state.values)).toContain('artifactVersionId')
        for await (const checkpoint of graph.getStateHistory(config)) {
            expect(JSON.stringify(checkpoint.values)).not.toMatch(/data:image|base64|iVBOR/)
        }
    })

    it.each(['tenantId', 'organizationId', 'userId', 'conversationId'] as const)(
        'rejects %s scope changes before reading bytes',
        async (key) => {
            const f = fixture()
            const { messages } = await f.save()
            const foreign = new ToolImageArtifacts(f.artifacts, f.files, { ...scope, [key]: 'other' }, source)
            await expect(foreign.messagesForModel(messages, toolName)).rejects.toThrow()
            expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
        }
    )

    it('rejects forged versions, missing references, changed bytes and unavailable artifacts', async () => {
        const f = fixture()
        const { messages, presentation } = await f.save()
        presentation.attachments[0].artifactVersionId = 'different'
        await expect(f.images.messagesForModel(messages, toolName)).rejects.toMatchObject({
            causeCode: 'verification_failed'
        })
        expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
        presentation.attachments[0].artifactVersionId = 'version'
        f.setBuffer(Buffer.from('changed'))
        await expect(f.images.messagesForModel(messages, toolName)).rejects.toThrow()
        f.artifacts.listArtifactVersions.mockResolvedValue([])
        await expect(f.images.messagesForModel(messages, toolName)).rejects.toThrow()
        f.artifacts.getArtifact.mockRejectedValue(new Error('Revoked'))
        await expect(f.images.messagesForModel(messages, toolName)).rejects.toThrow('Revoked')
    })

    it('does not replay historical images or hydrate incomplete or failed tool batches', async () => {
        const f = fixture()
        const { messages } = await f.save()
        const history = [...messages, new AIMessage('done'), new HumanMessage('Continue')]
        expect(await f.images.messagesForModel(history, toolName)).toEqual(history)
        expect(await f.images.messagesForModel(messages.slice(0, 1), toolName)).toHaveLength(1)
        expect(await f.images.messagesForModel(messages, 'another_tool')).toBe(messages)
        const failed = [
            messages[0],
            new ToolMessage({ content: 'Failure', status: 'error', name: toolName, tool_call_id: 'call' })
        ]
        expect((await f.images.prepareModelInput(failed, [toolName])).requirements).toBeUndefined()
        expect((await f.images.messagesForModel(failed, toolName))[1].content).toBe('Failure')
        expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
    })

    it('limits parallel images and rejects malformed presentation without echoing it', async () => {
        const f = fixture()
        const { presentation } = await f.save()
        const calls = Array.from({ length: 4 }, (_, index) => ({ name: toolName, id: `call-${index}`, args: {} }))
        const messages = [
            new AIMessage({ content: '', tool_calls: calls }),
            ...calls.map(
                (call) =>
                    new ToolMessage({
                        content: 'Captured',
                        name: toolName,
                        tool_call_id: call.id,
                        artifact: presentation
                    })
            )
        ]
        await expect(f.images.messagesForModel(messages, toolName)).rejects.toThrow()
        expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
        const bad = new ToolMessage({
            content: 'Captured',
            name: toolName,
            tool_call_id: 'call',
            artifact: { type: 'xpert.tool-output', version: 1, attachments: [{ data: 'SECRET_DATA_URL' }] }
        })
        await expect(
            f.images.messagesForModel(
                [new AIMessage({ content: '', tool_calls: [{ name: toolName, id: 'call', args: {} }] }), bad],
                toolName
            )
        ).rejects.not.toThrow('SECRET_DATA_URL')
    })

    it('rejects invalid, oversized and MIME-mismatched image data before storing anything', async () => {
        const f = fixture()
        for (const buffer of [Buffer.from('invalid'), Buffer.alloc(6_000_001)]) {
            await expect(f.images.save({ buffer, mimeType: 'image/png', title: 'Bad' })).rejects.toThrow()
        }
        const jpeg = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } })
            .jpeg()
            .toBuffer()
        await expect(f.images.save({ buffer: jpeg, mimeType: 'image/png', title: 'Bad' })).rejects.toThrow()
        expect(f.files.writeRuntimeBuffer).not.toHaveBeenCalled()
    })

    it('projects two parallel image replies with exact call IDs and summaries and requires vision', async () => {
        const f = fixture(),
            { presentation } = await f.save()
        const messages = [
            new AIMessage({
                content: '',
                tool_calls: [
                    { name: toolName, id: 'call-a', args: {} },
                    { name: toolName, id: 'call-b', args: {} }
                ]
            }),
            ...['b', 'a'].map(
                (id) =>
                    new ToolMessage({
                        name: toolName,
                        tool_call_id: `call-${id}`,
                        content: `candidate-${id}`,
                        artifact: presentation
                    })
            )
        ]
        const input = await f.images.prepareModelInput(messages, [toolName])
        expect(input.requirements).toEqual({ features: [ModelFeature.VISION] })
        const content = JSON.stringify(input.messages.at(-1)?.content)
        expect(content).toContain('call-a')
        expect(content).toContain('candidate-a')
        expect(content).toContain('call-b')
        expect(content).toContain('candidate-b')
        expect(content.match(/data:image\/png;base64,/g)).toHaveLength(2)
        expect(JSON.stringify(messages)).not.toContain('base64')
    })

    it.each([{ counts: [4] }, { counts: [2, 2] }])(
        'reports excessive images across tool batches $counts before loading artifacts',
        async ({ counts }) => {
            const f = fixture(),
                { presentation } = await f.save()
            const calls = counts.map((_, index) => ({ name: toolName, id: `batch-${index}`, args: {} }))
            const messages = [
                new AIMessage({ content: '', tool_calls: calls }),
                ...calls.map(
                    (call, index) =>
                        new ToolMessage({
                            name: toolName,
                            tool_call_id: call.id,
                            content: 'Captured pages',
                            artifact: {
                                ...presentation,
                                attachments: Array.from({ length: counts[index] }, () => presentation.attachments[0])
                            }
                        })
                )
            ]
            const original = JSON.stringify(messages)
            await expect(f.images.prepareModelInput(messages, [toolName])).rejects.toMatchObject({
                status: 400,
                message: 'At most three tool images can be inspected in one model step.'
            })
            expect(f.artifacts.getArtifact).not.toHaveBeenCalled()
            expect(f.artifacts.listArtifactVersions).not.toHaveBeenCalled()
            expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
            expect(JSON.stringify(messages)).toBe(original)
        }
    )

    it('accepts three images from one tool without truncating or changing the checkpoint', async () => {
        const f = fixture(),
            { presentation } = await f.save()
        const messages = [
            new AIMessage({ content: '', tool_calls: [{ name: toolName, id: 'batch', args: {} }] }),
            new ToolMessage({
                name: toolName,
                tool_call_id: 'batch',
                content: 'Three pages',
                artifact: { ...presentation, attachments: Array.from({ length: 3 }, () => presentation.attachments[0]) }
            })
        ]
        const original = JSON.stringify(messages)
        const input = await f.images.prepareModelInput(messages, [toolName])
        expect(input.requirements).toEqual({ features: [ModelFeature.VISION] })
        expect(JSON.stringify(input.messages.at(-1)?.content).match(/data:image\/png;base64,/g)).toHaveLength(3)
        expect(f.files.readRuntimeBuffer).toHaveBeenCalledTimes(3)
        expect(JSON.stringify(messages)).toBe(original)
    })

    it('still rejects malformed image references in oversized batches without echoing them', async () => {
        const f = fixture(),
            { presentation } = await f.save()
        const messages = [
            new AIMessage({ content: '', tool_calls: [{ name: toolName, id: 'batch', args: {} }] }),
            new ToolMessage({
                name: toolName,
                tool_call_id: 'batch',
                content: 'Captured pages',
                artifact: {
                    ...presentation,
                    attachments: [
                        ...Array.from({ length: 3 }, () => presentation.attachments[0]),
                        { data: 'SECRET_IMAGE_BYTES' }
                    ]
                }
            })
        ]
        await expect(f.images.prepareModelInput(messages, [toolName])).rejects.toMatchObject({
            status: 400,
            causeCode: 'invalid_output',
            message: 'The image tool did not return a valid image attachment and summary.'
        })
        expect(f.artifacts.getArtifact).not.toHaveBeenCalled()
        expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
    })

    it.each([
        'missing artifact',
        'legacy structured bytes',
        'legacy serialized bytes',
        'wrong reply name',
        'duplicate call ID',
        'extra reply',
        'missing parallel reply'
    ])('rejects a current image round with %s before reading pixels', async (variant) => {
        const f = fixture(),
            { presentation } = await f.save()
        const calls = [{ name: toolName, id: 'call', args: {} }]
        const legacy = [
            { type: 'text', text: 'candidate' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,SECRET' } }
        ]
        const replies = [
            new ToolMessage({
                name: variant === 'wrong reply name' ? 'other' : toolName,
                tool_call_id: 'call',
                content:
                    variant === 'legacy structured bytes'
                        ? legacy
                        : variant === 'legacy serialized bytes'
                          ? JSON.stringify(legacy)
                          : 'candidate',
                artifact: variant === 'missing artifact' ? undefined : presentation
            })
        ]
        if (variant === 'duplicate call ID') calls.push(calls[0])
        if (variant === 'extra reply')
            replies.push(
                new ToolMessage({ name: toolName, tool_call_id: 'other', content: 'extra', artifact: presentation })
            )
        if (variant === 'missing parallel reply') calls.push({ name: 'another_tool', id: 'missing', args: {} })
        await expect(
            f.images.prepareModelInput([new AIMessage({ content: '', tool_calls: calls }), ...replies], [toolName])
        ).rejects.toThrow()
        expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
    })

    it.each(['structured', 'serialized'] as const)(
        'cleans historical %s legacy image bytes only in outbound clones',
        async (variant) => {
            const f = fixture()
            const legacy = [
                { type: 'text', text: 'previous candidate' },
                { type: 'image_url', image_url: { url: 'data:image/png;base64,SECRET' } }
            ]
            const tool = new ToolMessage({
                id: 'message-id',
                name: toolName,
                tool_call_id: 'old-call',
                content: variant === 'structured' ? legacy : JSON.stringify(legacy),
                artifact: { data: 'BASE64_ARTIFACT' }
            })
            const messages = [
                new AIMessage({ content: '', tool_calls: [{ name: toolName, id: 'old-call', args: {} }] }),
                tool,
                new AIMessage('done'),
                new HumanMessage('continue')
            ]
            const original = JSON.stringify(messages)
            const result = await f.images.prepareModelInput(messages, [toolName])
            expect(result.requirements).toBeUndefined()
            expect(JSON.stringify(result.messages)).not.toMatch(/SECRET|data:image|BASE64_ARTIFACT/)
            expect(result.messages[1]).toMatchObject({ id: 'message-id', tool_call_id: 'old-call', name: toolName })
            expect(JSON.stringify(messages)).toBe(original)
            expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
        }
    )

    it('does not hydrate error replies even when they contain an artifact', async () => {
        const f = fixture(),
            { messages, presentation } = await f.save()
        const failed = [
            messages[0],
            new ToolMessage({
                name: toolName,
                tool_call_id: 'call',
                status: 'error',
                content: 'The asset was removed. Select another candidate.',
                artifact: presentation
            })
        ]
        const input = await f.images.prepareModelInput(failed, [toolName])
        expect(input.messages[1].content).toContain('Select another candidate')
        expect(input.requirements).toBeUndefined()
        expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
    })

    it('rejects forged dimensions and uses real checksum verification even when the size matches', async () => {
        const f = fixture(),
            { messages, presentation } = await f.save()
        presentation.attachments[0].width += 1
        await expect(f.images.prepareModelInput(messages, [toolName])).rejects.toThrow()
        expect(f.files.readRuntimeBuffer).not.toHaveBeenCalled()
        presentation.attachments[0].width -= 1
        const original = (await f.files.readRuntimeBuffer()).buffer
        f.setBuffer(Buffer.alloc(original.length))
        await expect(f.images.prepareModelInput(messages, [toolName])).rejects.toThrow()
    })
})
