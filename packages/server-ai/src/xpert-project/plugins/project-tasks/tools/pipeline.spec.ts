jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { BadRequestException, ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common'
import { GraphInterrupt } from '@langchain/langgraph'
import type { StructuredToolInterface } from '@langchain/core/tools'
import { TaskControlRejected } from '@xpert-ai/server-core'
import {
    projectPipelineStartSchema,
    type ProjectPipelineJsonValue,
    type ProjectPipelineStart
} from '@xpert-ai/contracts'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import i18next from 'i18next'
import en from '../../../../i18n/en.json'
import { ExecutionCancelledError } from '../../../../execution-control/execution-cancelled.error'
import { AgentInvocationAuthorizationError } from '../../../../agent-invocation/invocation-errors'
import { createStartPipelineTool } from './pipeline'

function fixture() {
    const context = {
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        userId: randomUUID(),
        projectId: randomUUID()
    }
    const scope = {
        projectId: context.projectId,
        actor: { tenantId: context.tenantId, organizationId: context.organizationId, userId: context.userId }
    }
    const binding = { id: randomUUID(), configuration: { template: { title: 'Example' } } }
    const bindings = {
        list: jest.fn().mockResolvedValue({ items: [binding], next: null }),
        get: jest.fn().mockResolvedValue(binding)
    }
    const receipt = { instanceId: randomUUID(), runId: randomUUID(), roundId: randomUUID(), revision: 1 }
    const start = jest.fn(async (_scope: ProjectPipelineContext, request: ProjectPipelineStart) => {
        projectPipelineStartSchema.parse(request)
        return receipt
    })
    const permission = jest.fn(async () => undefined)
    const create = (): StructuredToolInterface => createStartPipelineTool(context, bindings, { start }, permission)
    return { context, scope, binding, bindings, receipt, start, permission, create, tool: create() }
}

beforeAll(async () => {
    await i18next.init({ lng: 'en', resources: { en: { 'server-ai': en } } })
})

describe('Project Pipeline launch tool', () => {
    it('uses the sole binding, empty context and configured title by default', async () => {
        const f = fixture()
        await expect(f.tool.invoke({})).resolves.toEqual(f.receipt)
        expect(f.permission).toHaveBeenCalledTimes(1)
        expect(f.bindings.list).toHaveBeenCalledWith(f.scope, { protocol: 3, limit: 2 })
        expect(f.start).toHaveBeenCalledWith(f.scope, {
            bindingId: f.binding.id,
            context: {},
            title: 'Example',
            triggerKey: expect.any(String)
        })
    })

    it('ignores display summaries when building a start request and its trigger key', async () => {
        const f = fixture()
        const context = { changeSummary: 'Nested business value' }
        await f.tool.invoke({ context, changeSummary: '启动流水线' })
        await f.create().invoke({ context })
        expect(f.start.mock.calls[0]).toEqual(f.start.mock.calls[1])
        expect(f.start.mock.calls[0][1].context).toEqual(context)
        expect(f.start.mock.calls[0][1]).not.toHaveProperty('changeSummary')
        for (const extra of [{ changeSummary: 42 }, { changeSummary: 'x'.repeat(241) }, { unexpected: true }])
            await expect(f.tool.invoke(extra)).rejects.toThrow()
        expect(f.permission).toHaveBeenCalledTimes(2)
        expect(f.start).toHaveBeenCalledTimes(2)
    })

    it('reuses canonical input identity after reconstruction and allows an intentional new run', async () => {
        const f = fixture(),
            requestId = randomUUID()
        await f.tool.invoke({ context: { path: 'brief.md', notes: 'Chinese narration' } })
        await f.create().invoke({ context: { notes: 'Chinese narration', path: 'brief.md' }, title: 'Changed label' })
        await f.tool.invoke({ context: { path: 'brief.md', notes: 'Chinese narration' }, requestId })
        expect(f.start.mock.calls[1][1].triggerKey).toBe(f.start.mock.calls[0][1].triggerKey)
        expect(f.start.mock.calls[2][1].triggerKey).toBe(requestId)
    })

    it.each([{ items: [] }, { items: [{ id: 'one' }, { id: 'two' }] }])(
        'does not infer a binding when the list is not unique: %j',
        async ({ items }) => {
            const f = fixture()
            f.bindings.list.mockResolvedValue({ items: items.map((item) => ({ ...f.binding, ...item })), next: null })
            await expect(f.tool.invoke({})).resolves.toMatchObject({
                started: false,
                code: 'PIPELINE_BINDING_REQUIRED',
                hasMore: false
            })
            expect(f.start).not.toHaveBeenCalled()
        }
    )

    it('does not treat a paginated single item as the only binding', async () => {
        const f = fixture()
        f.bindings.list.mockResolvedValue({ items: [f.binding], next: randomUUID() })
        await expect(f.tool.invoke({})).resolves.toMatchObject({ started: false, hasMore: true })
        expect(f.start).not.toHaveBeenCalled()
    })

    it.each<{ context: ProjectPipelineJsonValue }>([
        { context: 'brief.md' },
        { context: ['one.md', 'two.md'] },
        { context: 3 },
        { context: true },
        { context: null }
    ])('passes arbitrary JSON context unchanged: %j', async ({ context }) => {
        const f = fixture()
        await f.tool.invoke({ bindingId: f.binding.id, context })
        expect(f.bindings.list).not.toHaveBeenCalled()
        expect(f.bindings.get).toHaveBeenCalledWith(f.scope, f.binding.id, { protocol: 3 })
        expect(f.start).toHaveBeenCalledWith(f.scope, expect.objectContaining({ context }))
    })

    it('keeps user-provided actor and settings within business context', async () => {
        const f = fixture()
        const context = {
            actor: { userId: 'untrusted' },
            projectId: 'other-project',
            parameters: { agentProjectApp: 'other-app' }
        }
        await f.tool.invoke({ context })
        expect(f.start).toHaveBeenCalledWith(f.scope, expect.objectContaining({ context }))
    })

    it.each([{ objectKey: 'old-path.md' }, { tenantId: randomUUID() }])(
        'rejects removed or scope-overriding fields: %j',
        async (input) => {
            const f = fixture()
            await expect(f.tool.invoke(input)).rejects.toThrow()
            expect(f.bindings.list).not.toHaveBeenCalled()
            expect(f.start).not.toHaveBeenCalled()
        }
    )

    it('checks project permission before catalog or start access', async () => {
        const f = fixture(),
            denied = new ForbiddenException()
        f.permission.mockRejectedValue(denied)
        await expect(f.tool.invoke({})).rejects.toBe(denied)
        expect(f.bindings.list).not.toHaveBeenCalled()
        expect(f.start).not.toHaveBeenCalled()
    })

    it('retains catalog diagnostics and reports that no launch was attempted', async () => {
        const f = fixture(),
            diagnostic = { code: 'PIPELINE_CLIENT_UPGRADE_REQUIRED', path: ['protocol'], message: 'Upgrade required' }
        f.bindings.get.mockRejectedValue(new BadRequestException(diagnostic))
        await expect(f.tool.invoke({ bindingId: f.binding.id })).resolves.toMatchObject({
            outcome: 'not_started',
            error: diagnostic
        })
        expect(f.start).not.toHaveBeenCalled()
    })

    it('preserves the original start conflict instead of hiding its details', async () => {
        const f = fixture(),
            diagnostic = {
                code: 'TRIGGER_CONFIGURATION_CONFLICT',
                message: 'Saved input differs',
                runId: f.receipt.runId
            }
        f.start.mockRejectedValue(new ConflictException(diagnostic))
        await expect(f.tool.invoke({})).resolves.toMatchObject({
            bindingId: f.binding.id,
            outcome: 'not_confirmed',
            error: diagnostic
        })
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('does not replay a lost response automatically and keeps the same launch identity on an explicit retry', async () => {
        const f = fixture()
        f.start.mockRejectedValueOnce(new Error('Response lost after commit'))
        const input = { context: 'brief.md' }
        await expect(f.tool.invoke(input)).resolves.toMatchObject({
            outcome: 'not_confirmed',
            error: { message: 'Response lost after commit' }
        })
        expect(f.start).toHaveBeenCalledTimes(1)
        await expect(f.create().invoke({ ...input, bindingId: f.binding.id })).resolves.toEqual(f.receipt)
        expect(f.start.mock.calls[1]).toEqual(f.start.mock.calls[0])
    })

    it.each([
        new ForbiddenException(),
        new UnauthorizedException(),
        new GraphInterrupt(),
        new ExecutionCancelledError(randomUUID(), 'Cancelled'),
        new TaskControlRejected('paused'),
        new AgentInvocationAuthorizationError(new Error('Revoked')),
        new DOMException('Cancelled', 'AbortError')
    ])('preserves authorization and lifecycle failures (%s)', async (error) => {
        const f = fixture()
        f.start.mockRejectedValue(error)
        await expect(f.tool.invoke({})).rejects.toBe(error)
        expect(f.start).toHaveBeenCalledTimes(1)
    })
})
