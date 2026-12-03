import { randomUUID } from 'node:crypto'
import { Reflector } from '@nestjs/core'
import {
    DefaultRuntimeCapabilityRegistry,
    SkillEngineeringRuntimeCapability,
    createRuntimeCapability,
    type SkillEngineeringApi
} from '@xpert-ai/plugin-sdk'
import type { AuthorManagedSkill, SkillFeedbackInput, SkillTriageInput } from '@xpert-ai/contracts'
import { RuntimeCapabilityProviderExplorer } from '../../shared/runtime/runtime-capability-provider-explorer.service'
import { ListProjectDeliveryBindingsQuery } from '../../xpert-project/queries/index'
import { StartSkillDeliveryCommand, SubmitSkillChangeCommand } from './commands/index'
import { SkillEngineeringRuntimeService } from './skill-engineering-runtime.service'

describe('skill engineering runtime boundary', () => {
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        skillId = randomUUID(),
        projectId = randomUUID()
    const requestId = randomUUID(),
        snapshotId = randomUUID(),
        bindingId = randomUUID()
    let actor: { tenantId: string; organizationId: string; userId: string }, api: SkillEngineeringApi
    let skill: {
        id: string
        engineeringProjectId: string
        draftSnapshotId: string | null
        reviewerIds: string[]
        maintainerId: string
        revision: number
        evaluationSuiteId: string
    }
    let bytes: Buffer, size: number
    const governance = {
        get: jest.fn(),
        identity: () => actor,
        summary: jest.fn(),
        snapshot: jest.fn(),
        catalog: jest.fn()
    }
    const improvement = {
        skillRequests: jest.fn(),
        triage: jest.fn(),
        author: jest.fn(),
        recentReads: jest.fn(),
        submitFeedback: jest.fn()
    }
    const requests = { mine: jest.fn(), choose: jest.fn(), verificationExecutions: jest.fn(), verify: jest.fn() }
    const projects = { assertCanRead: jest.fn() },
        commands = { execute: jest.fn() },
        queries = { execute: jest.fn() }
    const page = { page: 2, pageSize: 5, search: 'units' }
    const triage: SkillTriageInput = { expectedRevision: 2, kind: 'capability_gap', summary: 'Add cm' }
    const author = (): AuthorManagedSkill => ({
        requestId: randomUUID(),
        expectedRevision: 2,
        files: [{ path: 'scripts/convert.py', content: 'print(1)' }]
    })
    const feedback = (): SkillFeedbackInput => ({
        requestKey: randomUUID(),
        skillId,
        projectId,
        executionId: randomUUID(),
        versionId: 'v1',
        summary: 'Add cm',
        expected: 'cm included',
        actual: 'only meters',
        share: 'summary_and_execution_reference'
    })
    const read = (overrides = {}) => api.readFile({ skillId, path: 'SKILL.md', expectedRevision: 2, ...overrides })
    beforeEach(() => {
        jest.resetAllMocks()
        actor = { tenantId, organizationId, userId: randomUUID() }
        skill = {
            id: skillId,
            engineeringProjectId: projectId,
            draftSnapshotId: snapshotId,
            reviewerIds: [],
            maintainerId: actor.userId,
            revision: 2,
            evaluationSuiteId: randomUUID()
        }
        governance.get.mockImplementation(async () => skill)
        governance.summary.mockReturnValue({ id: skillId, name: 'Units', revision: 2 })
        projects.assertCanRead.mockResolvedValue({ role: 'editor', project: { id: projectId, status: 'active' } })
        queries.execute.mockResolvedValue([{ id: bindingId, title: 'Skill delivery' }])
        ;((bytes = Buffer.from('# Skill\n转换长度')), (size = bytes.length))
        governance.snapshot.mockImplementation(async () => {
            const manifest = {
                files: [{ path: 'SKILL.md', size, sha256: 'a'.repeat(64) }],
                packageHash: 'b'.repeat(64)
            }
            return { row: { manifest }, bundle: { manifest, files: new Map([['SKILL.md', bytes]]) } }
        })
        const service = new SkillEngineeringRuntimeService(
            governance as never,
            improvement as never,
            requests as never,
            projects as never,
            commands as never,
            queries as never
        )
        const registry = new DefaultRuntimeCapabilityRegistry()
        new RuntimeCapabilityProviderExplorer(
            { getProviders: () => [{ instance: service }] } as never,
            new Reflector(),
            registry
        ).onModuleInit()
        api = registry.require(createRuntimeCapability<SkillEngineeringApi>(SkillEngineeringRuntimeCapability.id))
    })
    it('resolves the existing stable capability without exposing Workbench registration or suite configuration', () => {
        expect(api).toBeInstanceOf(SkillEngineeringRuntimeService)
        expect('register' in api).toBe(false)
        expect('freezeEvaluation' in api).toBe(false)
    })
    it('returns only a draft manifest, safe delivery choices and advisory live permissions', async () => {
        const result = await api.get(skillId)
        expect(result).toMatchObject({
            id: skillId,
            packageHash: 'b'.repeat(64),
            deliveryBindings: [{ id: bindingId, title: 'Skill delivery' }],
            permissions: { author: true, triage: true, freezeEvaluation: false }
        })
        expect(queries.execute.mock.calls[0][0]).toBeInstanceOf(ListProjectDeliveryBindingsQuery)
        expect(queries.execute.mock.calls[0][0].context).toEqual({ actor, projectId })
        expect(result).not.toHaveProperty('reviewerIds')
        expect(result).not.toHaveProperty('evaluationCases')
        expect(result).not.toHaveProperty('content')
    })
    it('recomputes caller permissions for each call instead of caching the first actor', async () => {
        await api.get(skillId)
        actor = { ...actor, userId: randomUUID() }
        skill.reviewerIds = [actor.userId]
        expect((await api.get(skillId)).permissions).toEqual({ author: false, triage: true, freezeEvaluation: true })
        expect(queries.execute.mock.calls[1][0].context.actor.userId).toBe(actor.userId)
    })
    it.each(['reader', 'archived'])('hides start choices and write permissions for %s access', async (kind) => {
        skill.reviewerIds = [actor.userId]
        projects.assertCanRead.mockResolvedValue({
            role: kind === 'reader' ? 'viewer' : 'owner',
            project: { id: projectId, status: kind === 'archived' ? 'archived' : 'active' }
        })
        expect((await api.get(skillId)).deliveryBindings).toEqual([])
        expect((await api.get(skillId)).permissions).toEqual({ author: false, triage: false, freezeEvaluation: false })
        expect(queries.execute).not.toHaveBeenCalled()
    })
    it('propagates live access denial without returning snapshot content', async () => {
        governance.get.mockRejectedValue(new Error('forbidden'))
        await expect(read()).rejects.toThrow('forbidden')
        expect(governance.snapshot).not.toHaveBeenCalled()
    })
    it('reads only a declared UTF-8 runtime file at the inspected revision', async () => {
        expect(await read()).toEqual({
            path: 'SKILL.md',
            content: bytes.toString(),
            sha256: 'a'.repeat(64),
            revision: 2
        })
        expect(governance.snapshot).toHaveBeenCalledWith(skillId, snapshotId)
        await expect(read({ path: 'evaluation/answers.json' })).rejects.toMatchObject({
            response: { code: 'skill_file_not_found' }
        })
    })
    it('rejects stale draft revisions before reading snapshot bytes', async () => {
        await expect(read({ expectedRevision: 1 })).rejects.toMatchObject({
            response: { code: 'skill_draft_revision_conflict' }
        })
        expect(governance.snapshot).not.toHaveBeenCalled()
    })
    it.each([Buffer.from([0xff]), Buffer.from('text\0binary')])(
        'rejects binary or non-UTF-8 content',
        async (value) => {
            bytes = value
            await expect(read()).rejects.toMatchObject({ response: { code: 'skill_text_file_required' } })
        }
    )
    it.each(['manifest', 'bytes'])('enforces the 128 KiB limit on %s', async (source) => {
        if (source === 'manifest') size = 128 * 1024 + 1
        else bytes = Buffer.alloc(128 * 1024 + 1, 'x')
        await expect(read()).rejects.toMatchObject({ response: { code: 'skill_file_too_large_for_tool' } })
    })
    it('fails clearly when no draft snapshot exists', async () => {
        skill.draftSnapshotId = null
        await expect(api.get(skillId)).rejects.toMatchObject({ response: { code: 'skill_snapshot_not_found' } })
        await expect(read()).rejects.toMatchObject({ response: { code: 'skill_snapshot_not_found' } })
    })
    it('delegates engineering operations to their existing services and typed commands', async () => {
        const candidate = author(),
            submit = { requestId: randomUUID(), expectedRevision: 2, requestIds: [requestId] }
        commands.execute.mockResolvedValue({
            changeId: 'change',
            status: 'preparing',
            candidateInput: { private: true }
        })
        await api.catalog(page)
        await api.requests(skillId, page)
        await api.triage(requestId, triage)
        await api.author(skillId, candidate)
        expect(await api.submit(skillId, submit)).toEqual({ changeId: 'change', status: 'preparing' })
        expect(governance.catalog).toHaveBeenCalledWith(page)
        expect(improvement.skillRequests).toHaveBeenCalledWith(skillId, 2, 5)
        expect(improvement.triage).toHaveBeenCalledWith(requestId, triage)
        expect(improvement.author).toHaveBeenCalledWith(skillId, candidate)
        expect(commands.execute).toHaveBeenCalledWith(new SubmitSkillChangeCommand(skillId, submit))
        const start = { skillId, improvementRequestId: requestId, bindingId }
        await api.startDelivery(start)
        expect(commands.execute).toHaveBeenCalledWith(new StartSkillDeliveryCommand(start))
    })
    it('applies the requestIds default before dispatching a submitted skill change', async () => {
        commands.execute.mockResolvedValue({ changeId: 'change', status: 'preparing' })
        expect(await api.submit(skillId, { requestId, expectedRevision: 2 } as never)).toEqual({
            changeId: 'change',
            status: 'preparing'
        })
        expect(commands.execute).toHaveBeenCalledWith(
            new SubmitSkillChangeCommand(skillId, { requestId, expectedRevision: 2, requestIds: [] })
        )
    })
    it('delegates consumer feedback and verification without requiring engineering membership', async () => {
        const body = feedback(),
            choice = { expectedRevision: 2, choice: 'defer' as const }
        const verdict = {
            expectedRevision: 3,
            executionId: randomUUID(),
            versionId: 'v2',
            verdict: 'confirmed' as const,
            summary: 'Works'
        }
        await api.mine(page)
        await api.recentReads(projectId)
        await api.feedback(body)
        await api.choose(requestId, choice)
        await api.verificationExecutions(requestId)
        await api.verify(requestId, verdict)
        expect(requests.mine).toHaveBeenCalledWith(2, 5)
        expect(improvement.recentReads).toHaveBeenCalledWith(projectId)
        expect(improvement.submitFeedback).toHaveBeenCalledWith(body)
        expect(requests.choose).toHaveBeenCalledWith(requestId, choice)
        expect(requests.verificationExecutions).toHaveBeenCalledWith(requestId)
        expect(requests.verify).toHaveBeenCalledWith(requestId, verdict)
        expect(governance.get).not.toHaveBeenCalled()
    })
    it.each<[string, () => unknown]>([
        [
            'startDelivery',
            () => api.startDelivery({ skillId, improvementRequestId: requestId, bindingId, actor: {} } as never)
        ],
        ['catalog', () => api.catalog({ ...page, pageSize: 101 })],
        ['get', () => api.get('invalid-id')],
        ['readFile', () => read({ path: '../SKILL.md' })],
        ['readFile extra', () => read({ snapshotId: randomUUID() })],
        ['requests', () => api.requests(skillId, { ...page, tenantId } as never)],
        ['triage', () => api.triage(requestId, { ...triage, actor: {} } as never)],
        ['author', () => api.author(skillId, { ...author(), files: [{ path: '../secret', content: 'x' }] })],
        ['submit', () => api.submit(skillId, { requestId, expectedRevision: 2, requestIds: [], work: {} } as never)],
        ['mine', () => api.mine({ ...page, organizationId } as never)],
        ['recentReads', () => api.recentReads('bad-id')],
        ['feedback', () => api.feedback({ ...feedback(), userId: actor.userId } as never)],
        ['choose', () => api.choose(requestId, { expectedRevision: 2, choice: 'adopt' })],
        ['verificationExecutions', () => api.verificationExecutions('bad-id')],
        ['verify', () => api.verify(requestId, {} as never)]
    ])('validates %s at the plugin boundary before domain work', async (_name, run) => {
        await expect(Promise.resolve().then(run)).rejects.toMatchObject({ response: { code: 'skill_request_invalid' } })
        for (const fn of [
            governance.get,
            governance.catalog,
            ...Object.values(improvement),
            ...Object.values(requests),
            commands.execute
        ])
            expect(fn).not.toHaveBeenCalled()
    })
})
