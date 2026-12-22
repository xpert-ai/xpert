import { IApiPrincipal, RolesEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { applyRuntimeInputPolicy, assertRuntimeInputPolicy } from './runtime-input-policy'

describe('managed application run admission', () => {
    beforeEach(() =>
        jest
            .spyOn(RequestContext, 'currentUser')
            .mockReturnValue({ id: 'member', type: UserType.USER, role: { name: RolesEnum.APP_USER } } as ReturnType<
                typeof RequestContext.currentUser
            >)
    )
    afterEach(() => jest.restoreAllMocks())
    const request = {
        assistant_id: 'assigned-assistant',
        input: { action: 'send', message: { input: { input: 'Hello' } } }
    }
    it('keeps public visitors from selecting environments, drafts or overriding bound variables', () => {
        const principal: IApiPrincipal = {
            id: 'visitor',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: request.assistant_id }
        }
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        expect(() => assertRuntimeInputPolicy(request)).not.toThrow()
        expect(() =>
            assertRuntimeInputPolicy({
                ...request,
                input: { ...request.input, environmentId: 'unbound' }
            })
        ).toThrow()
        expect(() => assertRuntimeInputPolicy({ ...request, config: { configurable: { isDraft: true } } })).toThrow()
        expect(
            applyRuntimeInputPolicy({
                ...request,
                context: { env: { SECRET: 'override' }, environmentId: 'unbound' }
            }).context
        ).toEqual({})
    })
    it('rejects configuration overrides for a technical credential despite incidental edit permission', () => {
        const principal: IApiPrincipal = {
            id: 'technical',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'api_key',
            apiKeyUserId: 'technical',
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            apiKey: {
                token: 'fixture',
                tenantId: 'tenant',
                userId: 'technical',
                resourceScope: { kind: 'assistant', xpertId: 'assistant' }
            }
        }
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        expect(() => assertRuntimeInputPolicy({ ...request, config: { configurable: { isDraft: true } } })).toThrow()
        expect(() => assertRuntimeInputPolicy(request)).not.toThrow()
        expect(() =>
            assertRuntimeInputPolicy({
                ...request,
                input: { input: { input: 'Hello', model: 'mdl_' + 'a'.repeat(43) } }
            })
        ).toThrow()
    })
    it.each(['send', 'follow_up', 'legacy'])(
        'accepts a model selection on %s input and mirrored human state',
        (action) => {
            const human = { input: 'Hello', model: 'mdl_' + 'a'.repeat(43) }
            const input =
                action === 'legacy'
                    ? { input: human, state: { human } }
                    : {
                          action,
                          message: { input: human },
                          state: { human },
                          ...(action === 'follow_up' ? { mode: 'queue', conversationId: 'conversation' } : {})
                      }
            expect(assertRuntimeInputPolicy({ ...request, input })?.input).toEqual(input)
        }
    )
    it('accepts a plan request but never a decision supplied in client state', () => {
        const human = { input: 'Plan this', planMode: true }
        const input = { action: 'send', message: { input: human }, state: { human } }
        expect(assertRuntimeInputPolicy({ ...request, input })?.input).toEqual(input)
        const planDecision = { decision: 'approved', turn: 'fake', toolCallId: 'fake' }
        for (const state of [{ human, planDecision }, { human: { ...human, planDecision } }]) {
            expect(() => assertRuntimeInputPolicy({ ...request, input: { ...input, state } })).toThrow()
        }
    })
    it('accepts a business message', () => expect(() => assertRuntimeInputPolicy(request)).not.toThrow())
    const commandSource = {
        type: 'slash_command',
        name: 'bid-commercial-writing',
        source: 'runtime',
        executionType: 'insert_invocation',
        kind: 'prompt_workflow',
        workflow: { type: 'prompt_workflow', label: { 'zh-CN': '编写商务标' }, tags: ['商务标'] }
    }
    it.each(['legacy', 'send', 'follow_up'])(
        'accepts shortcut provenance in %s input and mirrored human state',
        (action) => {
            const human = { input: '/bid-commercial-writing', commandSource, files: [{ fileId: 'tender' }] }
            const input =
                action === 'legacy'
                    ? { id: 'message', input: human, state: { human }, projectSelection: { mode: 'auto-new' } }
                    : {
                          action,
                          conversationId: 'conversation',
                          ...(action === 'follow_up' ? { mode: 'queue' } : {}),
                          message: { clientMessageId: 'message', input: human },
                          state: { human }
                      }
            expect(assertRuntimeInputPolicy({ ...request, input })?.input).toEqual(input)
        }
    )
    it.each([
        { ...commandSource, model: 'other' },
        { ...commandSource, source: 'admin' },
        { ...commandSource, executionType: 'execute_code' },
        { ...commandSource, workflow: { ...commandSource.workflow, environmentId: 'other' } },
        { ...commandSource, workflow: { ...commandSource.workflow, runtimeResources: { plugins: [] } } }
    ])('rejects malformed or executable shortcut metadata %j', (source) => {
        expect(() =>
            assertRuntimeInputPolicy({ ...request, input: { input: { input: 'Hello', commandSource: source } } })
        ).toThrow()
        expect(() =>
            assertRuntimeInputPolicy({
                ...request,
                input: { input: { input: 'Hello' }, state: { human: { commandSource: source } } }
            })
        ).toThrow()
    })
    it('accepts native regeneration of a restored conversation without a Project', () => {
        const result = assertRuntimeInputPolicy({
            assistant_id: 'assigned-assistant',
            input: {
                input: { input: 'Hello' },
                retry: true,
                id: 'message',
                executionId: 'execution',
                conversationId: 'conversation',
                projectId: null,
                projectSelection: { mode: 'none' }
            },
            context: { projectId: null },
            on_disconnect: 'continue'
        })
        expect(result.input).toMatchObject({ retry: true, executionId: 'execution', projectId: undefined })
        expect(result.context).toEqual({ projectId: undefined })
    })
    it('accepts ChatKit transport recovery without execution overrides', () =>
        expect(() =>
            assertRuntimeInputPolicy({
                ...request,
                on_disconnect: 'continue',
                stream_resumable: true
            })
        ).not.toThrow())
    it.each([
        { config: { configurable: { model: 'other' } } },
        { input: { action: 'send', environmentId: 'other' } },
        { input: { action: 'resume', patch: { agentKey: 'other' } } },
        { input: { action: 'send', isDraft: true } },
        { input: { ...request.input, unexpected: true } },
        { input: { action: 'send', message: { input: { input: 'Hello', model: 'other' } } } },
        { input: { input: { input: 'Hello', runtimeResources: { plugins: [] } } } },
        { input: { input: { input: 'Hello' }, state: { human: { model: 'other' } } } },
        { input: { input: { input: 'Hello' }, state: { agent: { prompt: 'other' } } } },
        { stream_mode: ['debug'] },
        { stream_subgraphs: true },
        { role: 'ADMIN' }
    ])('rejects unsafe runtime overrides %j', (override) =>
        expect(() => assertRuntimeInputPolicy({ ...request, ...override })).toThrow()
    )
    it('accepts the ChatKit business state while discarding all client runtime context except authorized Project scope', () => {
        const human = { input: 'Hello', runtimeCapabilities: { skills: { workspaceId: 'other', ids: ['other'] } } }
        const result = applyRuntimeInputPolicy({
            assistant_id: 'assigned-assistant',
            on_disconnect: 'continue',
            input: {
                id: 'message',
                input: human,
                state: { human },
                projectSelection: { mode: 'existing', projectId: 'project' }
            },
            context: {
                projectId: 'project',
                env: { model: 'other', api_key: 'override' },
                desktopShellGrantId: 'other',
                view: { selectedRecord: 'record' }
            }
        })
        expect(result.context).toEqual({
            projectId: 'project'
        })
        expect(result.input).toEqual({
            id: 'message',
            input: { input: 'Hello' },
            state: { human: { input: 'Hello' } },
            projectSelection: { mode: 'existing', projectId: 'project' }
        })
    })
    it('retains existing behavior with authoring permission', () => {
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.ADMIN } } as ReturnType<
            typeof RequestContext.currentUser
        >)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        expect(() => assertRuntimeInputPolicy({ ...request, config: { recursion_limit: 20 } })).not.toThrow()
    })
})
