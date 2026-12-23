import type { AgentExecutionRunnerFactory } from './execution-runner'
import { ManagedRuntimeService } from './managed/managed-runtime.service'
import { AuthorizeProjectPipelineRuntimeCommand } from '../xpert-project/pipeline/runtime/pipeline-runtime-access.command'
jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { DiscoveryService, Reflector } from '@nestjs/core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import { AssistantTaskRuntimeStrategy } from './assistant-task-adapter'
import { ExecuteGroupTaskCommand, ResolveGroupTaskTargetCommand } from '../chat-group/group-project/group-task.commands'
import {
    AgentExecutionRunner,
    projectPipelineInvocationScopeSchema,
    AgentExecutionRunnerCapability,
    AgentInvocationScope,
    AgentSandboxProcess,
    AgentSandboxProcessCapability,
    AgentTarget,
    AgentRunnerReceipt,
    AgentRuntimeRegistry,
    BUILTIN_GLOBAL_SCOPE,
    IAgentRuntimeStrategy,
    RuntimeIdentityScope,
    RequestContext,
    DefaultRuntimeCapabilityRegistry,
    ProjectAccessRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import { Repository } from 'typeorm'
import { AgentInvocationFactoryService } from './invocation-factory.service'
import { AgentInvocationEntity, AgentRuntimeBindingEntity } from './invocation.entity'
import { AgentInvocationRuntime, invocationError } from './invocation-runtime'
import { MemoryInvocationStore } from './invocation-test-store'
import { AgentInvocationsController } from './invocations.controller'
import { AgentRuntimeBindingsController } from './runtime-bindings.controller'
import { NativeAgentInvocationReader } from './native-invocation-reader'

const bindingId = '00000000-0000-4000-8000-000000000010'

function fixture(runners?: AgentExecutionRunnerFactory) {
    const binding: { enabled: boolean; workspaceIds: string[]; target: AgentTarget } = {
        enabled: true,
        workspaceIds: ['workspace'],
        target: {
            bindingId,
            provider: 'remote',
            reference: 'profile',
            revision: '1',
            configuration: { profileVersion: '1' }
        }
    }
    const repository = {
        findOneBy: jest.fn(async () => (binding.enabled ? binding : null)),
        find: jest.fn(async () => [{ ...binding, id: bindingId, title: 'Remote runtime' }])
    }
    const query = {
        execute: jest.fn(async () => ({
            agent: { team: { tenantId: 'tenant', organizationId: 'org', workspaceId: 'workspace' } }
        }))
    }
    const provider: IAgentRuntimeStrategy = {
        capabilities: { recovery: 'session', interactions: false, cancellation: false, background: true },
        start: jest.fn(async () => ({ status: 'succeeded' as const, result: { text: 'done' } })),
        inspect: jest.fn()
    }
    const registry = new AgentRuntimeRegistry({} as DiscoveryService, new Reflector())
    registry.register('remote', provider, { kind: 'builtin', scopeKey: BUILTIN_GLOBAL_SCOPE })
    const runtime = new AgentInvocationRuntime(new MemoryInvocationStore(), registry)
    const projects = {
        assertAssistant: jest.fn(),
        assertEdit: jest.fn(),
        assertManage: jest.fn(),
        listReadable: jest.fn()
    }
    const capabilities = new DefaultRuntimeCapabilityRegistry().register(ProjectAccessRuntimeCapability, projects)
    const managed = { assertEnabled: jest.fn(), list: jest.fn(), resolve: jest.fn(), deployment: jest.fn() }
    const sandboxProcesses = { forScope: jest.fn<AgentSandboxProcess, [Readonly<AgentInvocationScope>]>() }
    const factory = new AgentInvocationFactoryService(
        repository as unknown as Repository<AgentRuntimeBindingEntity>,
        query as unknown as QueryBus,
        runtime,
        capabilities,
        managed as unknown as ManagedRuntimeService,
        sandboxProcesses,
        undefined,
        undefined,
        undefined,
        runners
    )
    const identity: RuntimeIdentityScope = {
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'user',
        workspaceId: 'workspace',
        xpertId: 'assistant',
        executionId: 'parent',
        agentKey: 'leader'
    }
    return {
        binding,
        repository,
        query,
        provider,
        factory,
        managed,
        sandboxProcesses,
        projects,
        capabilities,
        identity,
        api: factory.createScopedApi(identity),
        registry,
        runtime
    }
}

function runnerFixture(scope: Readonly<AgentInvocationScope>) {
    return {
        start: jest.fn(async (invocationId: string, checkpoint: (receipt: AgentRunnerReceipt) => Promise<void>) => {
            const receipt: AgentRunnerReceipt = {
                version: 1,
                invocationId,
                environment: { type: 'sandbox', environmentId: 'environment', instanceId: `instance-${scope.userId}` },
                processId: `process-${invocationId}`,
                grantId: `grant-${invocationId}`,
                workingDirectory: '/workspace',
                tool: { id: 'test-worker', version: '1' }
            }
            await checkpoint(receipt)
            return receipt
        }),
        inspect: jest.fn(async () => ({ state: 'running' as const })),
        request: jest.fn(async () => ({})),
        collectArtifacts: jest.fn(async () => []),
        stop: jest.fn(async () => ({ state: 'exited' as const }))
    } satisfies AgentExecutionRunner
}

describe('Runtime background target admission', () => {
    let f: ReturnType<typeof fixture>
    const scope: AgentInvocationScope = {
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'user',
        workspaceId: 'workspace',
        callerXpertId: 'assistant',
        callerAgentKey: 'leader',
        parentExecutionId: 'parent'
    }
    beforeEach(() => {
        f = fixture()
        f.binding.target.provider = 'opencode'
        f.binding.target.configuration = { executionEnvironment: { type: 'computer' } }
        f.registry.register('opencode', f.provider, { kind: 'builtin', scopeKey: BUILTIN_GLOBAL_SCOPE })
    })
    it('authorizes the binding and checks background support without launching work', async () => {
        const target = await f.factory.resolveBackgroundTarget(scope, bindingId)
        expect(target).toEqual(f.binding.target)
        expect(target).not.toBe(f.binding.target)
        expect(f.managed.assertEnabled).toHaveBeenCalledWith(scope, f.binding, undefined)
        expect(f.provider.start).not.toHaveBeenCalled()
    })
    it('rejects disabled bindings and unauthorized workspaces', async () => {
        f.binding.enabled = false
        await expect(f.factory.resolveBackgroundTarget(scope, bindingId)).rejects.toMatchObject({ code: 'NotFound' })
        f.binding.enabled = true
        f.binding.workspaceIds = ['other-workspace']
        await expect(f.factory.resolveBackgroundTarget(scope, bindingId)).rejects.toMatchObject({ code: 'NotFound' })
        expect(f.provider.start).not.toHaveBeenCalled()
    })
    it('propagates environment authorization failures', async () => {
        f.managed.assertEnabled.mockRejectedValue(new Error('Environment permission revoked'))
        await expect(f.factory.resolveBackgroundTarget(scope, bindingId)).rejects.toThrow(
            'Environment permission revoked'
        )
        expect(f.provider.start).not.toHaveBeenCalled()
    })
    it('requires an installed background provider', async () => {
        f.binding.target.provider = 'missing'
        await expect(f.factory.resolveBackgroundTarget(scope, bindingId)).rejects.toMatchObject({
            code: 'ProviderUnavailable'
        })
        f.binding.target.provider = 'opencode'
        f.provider.capabilities.background = false
        await expect(f.factory.resolveBackgroundTarget(scope, bindingId)).rejects.toMatchObject({ code: 'Unsupported' })
    })
})

describe('Agent invocation factory and controller boundaries', () => {
    it('injects sandbox access only into the authorized call using its persisted execution identity', async () => {
        const f = fixture()
        const process: AgentSandboxProcess = {
            prepare: jest.fn(),
            start: jest.fn(),
            inspect: jest.fn(),
            stop: jest.fn(),
            logs: jest.fn(),
            readFile: jest.fn(),
            writeFile: jest.fn()
        }
        f.binding.target.configuration.deploymentRevision = 'sandbox-revision'
        f.sandboxProcesses.forScope.mockReturnValue(process)
        jest.spyOn(f.runtime, 'resolveIdentityScope').mockImplementation(async (scope) => ({
            ...scope,
            parentExecutionId: 'original-attempt'
        }))
        jest.mocked(f.provider.start).mockImplementation(async (_request, context) => {
            expect(context.capabilities.require(AgentSandboxProcessCapability)).toBe(process)
            expect(f.sandboxProcesses.forScope).toHaveBeenLastCalledWith(context.scope)
            expect(context.scope.parentExecutionId).toBe('original-attempt')
            return { status: 'succeeded', result: { text: 'done' } }
        })
        await f.api.start({ target: await f.api.resolve(bindingId), callId: 'sandbox-call', input: { prompt: 'task' } })
        expect(f.provider.start).toHaveBeenCalledTimes(1)
        expect(f.capabilities.get(AgentSandboxProcessCapability)).toBeUndefined()
        f.binding.enabled = false
        f.sandboxProcesses.forScope.mockClear()
        await expect(
            f.api.start({ target: f.binding.target, callId: 'revoked', input: { prompt: 'task' } })
        ).rejects.toThrow()
        expect(f.sandboxProcesses.forScope).not.toHaveBeenCalled()
    })
    it('does not expose sandbox access to an unmanaged target', async () => {
        const f = fixture()
        jest.mocked(f.provider.start).mockImplementation(async (_request, context) => {
            expect(context.capabilities.get(AgentSandboxProcessCapability)).toBeUndefined()
            return { status: 'succeeded', result: { text: 'done' } }
        })
        await f.api.start({ target: await f.api.resolve(bindingId), callId: 'unmanaged', input: { prompt: 'task' } })
        expect(f.provider.start).toHaveBeenCalledTimes(1)
        expect(f.sandboxProcesses.forScope).not.toHaveBeenCalled()
    })
    it('keeps observation and cancellation authorized after launch deployment drift without admitting new work', async () => {
        const f = fixture()
        jest.replaceProperty(f.provider, 'capabilities', { ...f.provider.capabilities, cancellation: true })
        jest.mocked(f.provider.start).mockResolvedValue({
            status: 'running',
            handle: { sessionId: 'session', runId: 'run' }
        })
        jest.mocked(f.provider.inspect).mockResolvedValue({
            status: 'running',
            handle: { sessionId: 'session', runId: 'run' }
        })
        f.provider.cancel = jest.fn(async () => ({ status: 'cancelling' as const }))
        const target = await f.api.resolve(bindingId)
        const started = await f.api.start({ target, callId: 'original', input: { prompt: 'task' } })
        f.managed.assertEnabled.mockImplementation(async (_scope, _binding, control) => {
            if (!control) throw invocationError('ProviderUnavailable')
        })
        await expect(f.api.inspect(started.id)).resolves.toMatchObject({ id: started.id, status: 'running' })
        await expect(f.api.cancel(started.id)).resolves.toMatchObject({ id: started.id, status: 'cancelling' })
        expect(f.provider.cancel).toHaveBeenCalledTimes(1)
        await expect(f.api.resolve(bindingId)).rejects.toMatchObject({ code: 'ProviderUnavailable' })
        await expect(f.api.start({ target, callId: 'new', input: { prompt: 'task' } })).rejects.toThrow()
        expect(f.provider.start).toHaveBeenCalledTimes(1)
        f.binding.enabled = false
        await expect(f.api.inspect(started.id)).rejects.toThrow()
        await expect(f.api.cancel(started.id)).rejects.toThrow()
        expect(f.provider.cancel).toHaveBeenCalledTimes(1)
    })
    it('binds the runner to the persisted call identity after its admitting execution resumes', async () => {
        const scopes: Readonly<AgentInvocationScope>[] = []
        const f = fixture({
            createScopedRunner(scope) {
                scopes.push(scope)
                return runnerFixture(scope)
            }
        })
        jest.spyOn(f.runtime, 'resolveIdentityScope').mockImplementation(async (scope) => ({
            ...scope,
            parentExecutionId: 'original-attempt'
        }))
        jest.mocked(f.provider.start).mockImplementation(async (_request, context) => {
            expect(scopes.at(-1)).toEqual(context.scope)
            expect(context.scope.parentExecutionId).toBe('original-attempt')
            const receipt = await context.capabilities
                .require(AgentExecutionRunnerCapability)
                .start(context.invocationId, async () => undefined)
            return { status: 'running', handle: { sessionId: 'session', runId: context.invocationId, runner: receipt } }
        })
        const request = { target: await f.api.resolve(bindingId), callId: 'resumed-call', input: { prompt: 'task' } }
        const first = await f.api.start(request)
        const resumed = f.factory.createScopedApi({ ...f.identity, executionId: 'resumed-attempt' })
        expect((await resumed.start(request)).id).toBe(first.id)
        expect(f.provider.start).toHaveBeenCalledTimes(1)
        expect(scopes.every((scope) => scope.parentExecutionId === 'original-attempt')).toBe(true)
        expect(f.identity.executionId).toBe('parent')
    })
    it('discovers managed presets before listing bindings in a new Project workspace', async () => {
        const f = fixture()
        const scope: AgentInvocationScope = {
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user',
            workspaceId: 'workspace',
            projectId: 'project',
            conversationId: 'conversation',
            callerXpertId: 'assistant',
            parentExecutionId: 'parent',
            callerAgentKey: 'leader'
        }
        f.managed.list.mockResolvedValue([{ provider: 'remote', reference: 'profile' }])
        f.managed.resolve.mockImplementation(async () => {
            expect(f.repository.find).not.toHaveBeenCalled()
            return f.binding.target
        })
        const describe = jest.fn(() => ({ reviewModes: ['execution' as const] }))
        await expect(f.factory.listProjectBindings(scope, describe)).resolves.toEqual([
            { bindingId, title: 'Remote runtime', provider: 'remote', revision: '1', reviewModes: ['execution'] }
        ])
        expect(describe).toHaveBeenCalledWith(f.binding.target)
        expect(f.managed.resolve).toHaveBeenCalledWith(scope, { provider: 'remote', reference: 'profile' })
        expect(f.projects.assertEdit).toHaveBeenCalled()
        expect(f.provider.start).not.toHaveBeenCalled()
    })

    it('lists current runtimes when a retained binding references an unavailable deployment', async () => {
        const f = fixture()
        const scope: AgentInvocationScope = {
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user',
            workspaceId: 'workspace',
            projectId: 'project',
            conversationId: 'conversation',
            callerXpertId: 'assistant',
            parentExecutionId: 'parent',
            callerAgentKey: 'leader'
        }
        const retiredId = '00000000-0000-4000-8000-000000000011'
        const retired = { ...f.binding, target: { ...f.binding.target, bindingId: retiredId, revision: 'retired' } }
        f.managed.list.mockResolvedValue([])
        f.repository.find.mockResolvedValue([
            { ...retired, id: retiredId, title: 'Retired runtime' },
            { ...f.binding, id: bindingId, title: 'Remote runtime' }
        ])
        f.repository.findOneBy.mockImplementation(async ({ id } = { id: bindingId }) =>
            id === retiredId ? retired : f.binding
        )
        f.managed.assertEnabled.mockImplementation(async (_scope, binding) => {
            if (binding.target.revision === 'retired') throw invocationError('ProviderUnavailable')
        })
        await expect(f.factory.listProjectBindings(scope)).resolves.toEqual([
            { bindingId, title: 'Remote runtime', provider: 'remote', revision: '1' }
        ])
        await expect(f.factory.createCapturedApi(scope).resolve(retiredId)).rejects.toMatchObject({
            code: 'ProviderUnavailable'
        })
        f.managed.assertEnabled.mockRejectedValue(new Error('unexpected authorization failure'))
        await expect(f.factory.listProjectBindings(scope)).rejects.toThrow('unexpected authorization failure')
        expect(f.provider.start).not.toHaveBeenCalled()
    })

    it('does not discover or persist Project runtime bindings after access is revoked', async () => {
        const f = fixture()
        f.projects.assertEdit.mockRejectedValue(new Error('project access revoked'))
        await expect(
            f.factory.listProjectBindings({
                tenantId: 'tenant',
                organizationId: 'org',
                userId: 'user',
                workspaceId: 'workspace',
                projectId: 'project',
                conversationId: 'conversation',
                callerXpertId: 'assistant',
                parentExecutionId: 'parent',
                callerAgentKey: 'leader'
            })
        ).rejects.toThrow('project access revoked')
        expect(f.managed.list).not.toHaveBeenCalled()
        expect(f.managed.resolve).not.toHaveBeenCalled()
        expect(f.repository.find).not.toHaveBeenCalled()
    })

    it('uses the existing native task strategy for group transport and permits bounded result inspection', async () => {
        const f = fixture()
        f.registry.register('xpert-task', new AssistantTaskRuntimeStrategy(), {
            kind: 'builtin',
            scopeKey: BUILTIN_GLOBAL_SCOPE
        })
        const target = {
            bindingId,
            provider: 'xpert-task',
            reference: randomUUID(),
            revision: '1',
            configuration: {
                executionContext: {
                    type: 'group_member',
                    groupId: randomUUID(),
                    participantId: bindingId,
                    sourceParticipantId: randomUUID(),
                    projectId: randomUUID()
                }
            }
        }
        const execute = jest.fn(async (command: ResolveGroupTaskTargetCommand | ExecuteGroupTaskCommand) => {
            if (command instanceof ResolveGroupTaskTargetCommand) return target
            expect(command).toBeInstanceOf(ExecuteGroupTaskCommand)
            return { status: 'succeeded', result: { text: '42' } }
        })
        const factory = new AgentInvocationFactoryService(
            f.repository as unknown as Repository<AgentRuntimeBindingEntity>,
            f.query as unknown as QueryBus,
            f.runtime,
            f.capabilities,
            f.managed as unknown as ManagedRuntimeService,
            { forScope: jest.fn() },
            undefined,
            { execute } as unknown as CommandBus
        )
        const api = factory.createScopedApi(f.identity)
        const request = { target, callId: 'group-task', input: { prompt: 'Calculate the answer' } }
        const first = await api.start(request)
        expect((await api.start(request)).id).toBe(first.id)
        expect(execute.mock.calls.filter(([command]) => command instanceof ExecuteGroupTaskCommand)).toHaveLength(1)
        expect(await api.awaitResult(first.id)).toMatchObject({ status: 'succeeded', result: { text: '42' } })
        expect(f.repository.findOneBy).not.toHaveBeenCalled()
        execute.mockRejectedValueOnce(new Error('group member revoked'))
        await expect(api.inspect(first.id)).rejects.toThrow('group member revoked')
    })
    it('never falls back to a registry runner when no host runner is installed', async () => {
        const f = fixture()
        const createScopedRunner = jest.fn(runnerFixture)
        f.capabilities.register('platform.agent_execution.runner.factory', { createScopedRunner })
        f.capabilities.register('host-only', { secretReference: 'private' })
        await f.api.start({ target: await f.api.resolve(bindingId), callId: 'without-runner', input: { prompt: 'x' } })
        const context = jest.mocked(f.provider.start).mock.calls[0][1]
        expect(createScopedRunner).not.toHaveBeenCalled()
        expect(context.capabilities.has(AgentExecutionRunnerCapability)).toBe(false)
        expect(context.capabilities.has('platform.agent_execution.runner.factory')).toBe(false)
        expect(context.capabilities.has('host-only')).toBe(false)
    })

    it('isolates runner scopes for concurrent users and Assistants, and recreates them when inspecting', async () => {
        const scopes: Readonly<AgentInvocationScope>[] = []
        const runners: ReturnType<typeof runnerFixture>[] = []
        const f = fixture({
            createScopedRunner(scope) {
                expect(Object.isFrozen(scope)).toBe(true)
                expect(Reflect.set(scope, 'userId', 'injected')).toBe(false)
                scopes.push(scope)
                const runner = runnerFixture(scope)
                runners.push(runner)
                return runner
            }
        })
        f.capabilities.register('host-only', {})
        jest.mocked(f.provider.start).mockImplementation(async (request, context) => {
            expect(context.capabilities.has('platform.agent_execution.runner.factory')).toBe(false)
            expect(context.capabilities.has('host-only')).toBe(false)
            const runner = context.capabilities.require(AgentExecutionRunnerCapability)
            const receipt = await runner.start(context.invocationId, async (receipt) => {
                await context.checkpoint({
                    status: 'running',
                    handle: { sessionId: 'pending', runId: request.operationId, runner: receipt }
                })
            })
            return { status: 'running', handle: { sessionId: 'session', runId: request.operationId, runner: receipt } }
        })
        jest.mocked(f.provider.inspect).mockImplementation(async (handle, context) => {
            if (!handle.runner) throw new Error('Expected runner receipt')
            await context.capabilities.require(AgentExecutionRunnerCapability).inspect(handle.runner)
            return { status: 'running', handle }
        })
        const other = f.factory.createScopedApi({
            ...f.identity,
            userId: 'other-user',
            xpertId: 'other-assistant',
            executionId: 'other-parent'
        })
        // API construction captures identity; later caller mutation cannot retarget it.
        f.identity.userId = 'mutated-user'
        const target = await f.api.resolve(bindingId)
        const [first, second] = await Promise.all([
            f.api.start({ target, callId: 'first', input: { prompt: 'x' } }),
            other.start({ target, callId: 'second', input: { prompt: 'y' } })
        ])
        expect(
            scopes.map(({ userId, callerXpertId, parentExecutionId }) => [userId, callerXpertId, parentExecutionId])
        ).toEqual([
            ['user', 'assistant', 'parent'],
            ['other-user', 'other-assistant', 'other-parent']
        ])
        expect(first.handle.runner).toMatchObject({ invocationId: first.id, tool: { id: 'test-worker' } })
        expect(second.handle.runner).toMatchObject({ invocationId: second.id, environment: { type: 'sandbox' } })
        expect(first.handle.runner.grantId).not.toBe(second.handle.runner.grantId)
        expect(runners[0]).not.toBe(runners[1])
        await f.api.inspect(first.id)
        expect(scopes[2]).toEqual(scopes[0])
        expect(runners[2]).not.toBe(runners[0])
        expect(runners[2].inspect).toHaveBeenCalledWith(first.handle.runner)
        expect(runners[0].inspect).not.toHaveBeenCalled()
        await expect(other.inspect(first.id)).rejects.toThrow()
        expect(f.provider.inspect).toHaveBeenCalledTimes(1)
    })

    it('rejects modified bindings before any runner launch', async () => {
        const runner = runnerFixture({
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user',
            parentExecutionId: 'parent',
            callerAgentKey: 'leader'
        })
        const f = fixture({ createScopedRunner: () => runner })
        await expect(
            f.api.start({
                target: { ...(await f.api.resolve(bindingId)), configuration: { profileVersion: 'injected' } },
                callId: 'invalid',
                input: { prompt: 'x' }
            })
        ).rejects.toThrow()
        expect(f.provider.start).not.toHaveBeenCalled()
        expect(runner.start).not.toHaveBeenCalled()
    })

    it('requires durable Pipeline origin authorization before resolving and rechecks it before start', async () => {
        const f = fixture(),
            operationId = randomUUID(),
            projectId = randomUUID(),
            workspaceId = randomUUID()
        const origin = {
            operationId,
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            nodeInstanceId: randomUUID(),
            generation: 1,
            inputDigest: 'a'.repeat(64)
        }
        const scope: AgentInvocationScope = {
            tenantId: randomUUID(),
            organizationId: randomUUID(),
            userId: randomUUID(),
            projectId,
            workspaceId,
            callerType: 'project_pipeline',
            callerAgentKey: 'pipeline_node',
            parentExecutionId: `pipeline-operation:${operationId}`,
            pipelineOrigin: origin
        }
        f.binding.workspaceIds = [workspaceId]
        const commands = { execute: jest.fn(async () => undefined) }
        const factory = new AgentInvocationFactoryService(
            f.repository as unknown as Repository<AgentRuntimeBindingEntity>,
            f.query as unknown as QueryBus,
            f.runtime,
            f.capabilities,
            f.managed as unknown as ManagedRuntimeService,
            { forScope: jest.fn() },
            undefined,
            commands as unknown as CommandBus
        )
        const api = factory.createCapturedApi(scope),
            target = await api.resolve(bindingId)
        expect(commands.execute).toHaveBeenCalledWith(
            new AuthorizeProjectPipelineRuntimeCommand(projectPipelineInvocationScopeSchema.parse(scope), bindingId)
        )
        expect(f.query.execute).not.toHaveBeenCalled()
        const request = { target, callId: operationId, input: { prompt: 'Read neutral input' } }
        await expect(api.start({ ...request, callId: randomUUID() })).rejects.toThrow()
        expect(f.provider.start).not.toHaveBeenCalled()
        const first = await api.start(request)
        expect(first.scope).toEqual(scope)
        commands.execute.mockImplementationOnce(async () => {
            request.input.prompt = 'Mutated during authorization'
        })
        await expect(api.start(request)).resolves.toMatchObject({
            request: { input: { prompt: 'Read neutral input' } }
        })
        expect(f.provider.start).toHaveBeenCalledTimes(1)
        commands.execute.mockRejectedValue(new Error('origin revoked'))
        await expect(api.start(request)).rejects.toThrow()
        expect(f.provider.start).toHaveBeenCalledTimes(1)
        await expect(f.factory.createCapturedApi(scope).resolve(bindingId)).rejects.toThrow()
    })
    it('rejects forged Pipeline origins and Computer targets without a delegated conversation', async () => {
        const f = fixture(),
            operationId = randomUUID(),
            workspaceId = randomUUID()
        const scope: AgentInvocationScope = {
            tenantId: randomUUID(),
            organizationId: randomUUID(),
            userId: randomUUID(),
            projectId: randomUUID(),
            workspaceId,
            callerType: 'project_pipeline',
            callerAgentKey: 'pipeline_node',
            parentExecutionId: `pipeline-operation:${operationId}`,
            pipelineOrigin: {
                operationId,
                instanceId: randomUUID(),
                runId: randomUUID(),
                roundId: randomUUID(),
                nodeInstanceId: randomUUID(),
                generation: 1,
                inputDigest: 'a'.repeat(64)
            }
        }
        f.binding.workspaceIds = [workspaceId]
        const commands = { execute: jest.fn(async () => undefined) }
        const factory = new AgentInvocationFactoryService(
            f.repository as unknown as Repository<AgentRuntimeBindingEntity>,
            f.query as unknown as QueryBus,
            f.runtime,
            f.capabilities,
            f.managed as unknown as ManagedRuntimeService,
            { forScope: jest.fn() },
            undefined,
            commands as unknown as CommandBus
        )
        for (const patch of [
            { callerXpertId: randomUUID() },
            { conversationId: randomUUID() },
            { parentExecutionId: 'fabricated' }
        ])
            await expect(factory.createCapturedApi({ ...scope, ...patch }).resolve(bindingId)).rejects.toThrow()
        expect(commands.execute).not.toHaveBeenCalled()
        f.binding.target.configuration = Object.assign(
            { profileVersion: '1' },
            { executionEnvironment: { type: 'computer' } }
        )
        await expect(factory.resolveBackgroundTarget(scope, bindingId)).rejects.toThrow()
        expect(f.provider.start).not.toHaveBeenCalled()
    })

    it('binds managed discovery to each caller and revalidates the selected target', async () => {
        const f = fixture()
        const selection = { provider: 'remote', reference: 'profile' }
        f.managed.list.mockResolvedValue([selection])
        f.managed.resolve.mockResolvedValue(f.binding.target)
        for (const userId of ['first-user', 'second-user']) {
            const api = f.factory.createScopedApi({ ...f.identity, userId, conversationId: `conversation-${userId}` })
            expect(await api.listManaged()).toEqual([selection])
            expect(f.managed.list).toHaveBeenLastCalledWith(
                expect.objectContaining({ userId, conversationId: `conversation-${userId}`, workspaceId: 'workspace' })
            )
            expect(await api.resolveManaged(selection)).toEqual(f.binding.target)
            expect(f.managed.assertEnabled).toHaveBeenLastCalledWith(
                expect.objectContaining({ userId }),
                f.binding,
                undefined
            )
        }
        f.managed.assertEnabled.mockRejectedValueOnce(new Error('managed runtime disabled'))
        await expect(f.api.resolveManaged(selection)).rejects.toThrow('managed runtime disabled')
        expect(f.provider.start).not.toHaveBeenCalled()
    })
    it('exposes deployment secrets only through an authorized per-caller capability, including cross-copy keys', async () => {
        const f = fixture()
        f.binding.target.configuration = Object.assign({ profileVersion: '1' }, { deploymentRevision: 'revision' })
        f.managed.deployment.mockImplementation(async (scope) => ({ secretFor: scope.userId }))
        const captured = []
        f.provider.start = jest.fn(async (_request, context) => {
            const capability = context.capabilities.require<{ resolve(): Promise<{ secretFor: string }> }>({
                id: 'platform.agent_runtime.deployment'
            })
            captured.push(capability)
            return { status: 'succeeded' as const, result: { text: (await capability.resolve()).secretFor } }
        })
        for (const userId of ['first-user', 'second-user']) {
            const api = f.factory.createScopedApi({ ...f.identity, userId })
            const task = await api.start({
                target: await api.resolve(bindingId),
                callId: userId,
                input: { prompt: 'test' }
            })
            expect(task.result.text).toBe(userId)
            expect(JSON.stringify(task.request.target)).not.toContain('secretFor')
        }
        f.binding.enabled = false
        await expect(captured[0].resolve()).rejects.toThrow()
        expect(f.managed.deployment).toHaveBeenCalledTimes(2)
    })
    it('checks current project edit access before managed discovery or binding creation', async () => {
        const f = fixture()
        f.projects.assertEdit.mockRejectedValue(new Error('project access revoked'))
        const api = f.factory.createScopedApi({ ...f.identity, projectId: 'project' })
        await expect(api.listManaged()).rejects.toThrow('project access revoked')
        await expect(api.resolveManaged({ provider: 'remote', reference: 'profile' })).rejects.toThrow(
            'project access revoked'
        )
        expect(f.managed.list).not.toHaveBeenCalled()
        expect(f.managed.resolve).not.toHaveBeenCalled()
    })
    it('resolves workspace-authorized immutable bindings and rejects modified configuration', async () => {
        const f = fixture()
        const target = await f.api.resolve(bindingId)
        await expect(
            f.api.start({
                target: { ...target, configuration: { profileVersion: 'injected' } },
                callId: 'one',
                input: { prompt: 'x' }
            })
        ).rejects.toThrow()
        expect(f.provider.start).not.toHaveBeenCalled()
        expect((await f.api.start({ target, callId: 'one', input: { prompt: 'x' } })).result.text).toBe('done')
    })
    it('revalidates grants and disablement for cached invocations', async () => {
        const f = fixture()
        const request = { target: await f.api.resolve(bindingId), callId: 'one', input: { prompt: 'x' } }
        const run = await f.api.start(request)
        f.binding.enabled = false
        await expect(f.api.inspect(run.id)).rejects.toThrow()
        await expect(f.api.start(request)).rejects.toThrow()
    })
    it('compares binding configuration independently of JSONB property order', async () => {
        const f = fixture()
        f.binding.target.configuration = Object.assign(
            { profileVersion: '1' },
            { executionEnvironment: { type: 'computer' } }
        )
        const target = await f.api.resolve(bindingId)
        target.configuration = { executionEnvironment: { type: 'computer' }, profileVersion: '1' }
        await expect(f.api.start({ target, callId: 'ordered', input: { prompt: 'x' } })).resolves.toMatchObject({
            status: 'succeeded'
        })
    })
    it('fails when Assistant organization or workspace differs from caller scope', async () => {
        const f = fixture()
        const api = f.factory.createScopedApi({ ...f.identity, organizationId: 'other' })
        await expect(api.resolve(bindingId)).rejects.toThrow()
        expect(f.repository.findOneBy).not.toHaveBeenCalled()
    })
    it('revalidates project access before dispatch', async () => {
        const f = fixture()
        f.projects.assertEdit.mockRejectedValue(new Error('project access revoked'))
        const api = f.factory.createScopedApi({ ...f.identity, projectId: 'project' })
        await expect(api.resolve(bindingId)).rejects.toThrow('project access revoked')
        expect(f.provider.start).not.toHaveBeenCalled()
    })
    it('does not permit HTTP control of another owner invocation', async () => {
        const f = fixture()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('attacker')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        const records = { findOneBy: jest.fn().mockResolvedValue(null) }
        const controller = new AgentInvocationsController(
            records as unknown as Repository<AgentInvocationEntity>,
            f.factory,
            {} as NativeAgentInvocationReader
        )
        await expect(controller.cancel('11111111-1111-4111-a111-111111111111')).rejects.toThrow()
        expect(records.findOneBy).toHaveBeenCalledWith(
            expect.objectContaining({ ownerId: 'attacker', tenantId: 'tenant', organizationId: 'org' })
        )
        jest.restoreAllMocks()
    })
    it('requires an administrator before accepting a binding mutation', async () => {
        const f = fixture()
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(null)
        const controller = new AgentRuntimeBindingsController({} as Repository<AgentRuntimeBindingEntity>, f.registry)
        await expect(controller.create({})).rejects.toThrow()
        jest.restoreAllMocks()
    })
    it.each(['xpert:assistant:entry', 'assistant-task:caller:target', 'invalid'])(
        'rejects non-UUID binding %s before querying storage',
        async (id) => {
            const f = fixture()
            await expect(f.api.resolve(id)).rejects.toMatchObject({ code: 'InvalidRequest' })
            expect(f.repository.findOneBy).not.toHaveBeenCalled()
            expect(f.query.execute).not.toHaveBeenCalled()
            expect(f.provider.start).not.toHaveBeenCalled()
        }
    )
})
