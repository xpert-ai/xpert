import { randomUUID } from 'node:crypto'
import { ToolMessage } from '@langchain/core/messages'
import {
    SKILL_EVOLUTION_TARGET,
    XpertAgentExecutionStatusEnum,
    type SkillAdoptionChoiceInput,
    type SkillVerificationInput
} from '@xpert-ai/contracts'
import { SkillRequestService } from './skill-request.service'
import { SkillImprovementService } from './skill-improvement.service'
import { SkillImprovementRequest } from './skill-governance.entities'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { ListProjectSkillsCommand, ReadManagedExecutionSkillsCommand } from '../../xpert-project/commands/index'
import { AdoptSkillVersionCommand } from './commands/index'

const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
const scope = { tenantId: actor.tenantId, organizationId: actor.organizationId }
const projectId = randomUUID(),
    skillId = randomUUID(),
    executionId = randomUUID()
const nativeRead = (version = 'v2') =>
    new ToolMessage({
        name: 'read_skill_file',
        tool_call_id: 'read-1',
        content: 'Instructions',
        artifact: {
            type: 'xpert_skill_usage',
            usage: {
                skillId,
                name: 'Units',
                version,
                executionId,
                source: { type: 'project', id: projectId },
                activation: 'read',
                toolCallId: 'read-1',
                loadedAt: new Date().toISOString()
            }
        }
    }).toDict()

const copyRow = (row: SkillImprovementRequest): SkillImprovementRequest =>
    Object.assign(new SkillImprovementRequest(), JSON.parse(JSON.stringify(row)), {
        adoptedAt: row.adoptedAt ? new Date(row.adoptedAt) : null
    })

describe('user-owned adoption choice and execution verification', () => {
    let row: SkillImprovementRequest, service: SkillRequestService, execution: XpertAgentExecution
    const project = { id: projectId, status: 'active' }
    const access = { assertCanRead: jest.fn(), assertCanUse: jest.fn() },
        readable = jest.fn()
    const requests = {
        findOne: jest.fn(),
        findAndCount: jest.fn(),
        save: jest.fn(),
        manager: { transaction: jest.fn() }
    }
    const query = jest.fn(),
        adopt = jest.fn(),
        reads = jest.fn(),
        installed = jest.fn(),
        messages = jest.fn()
    const builder = {
        leftJoin: jest.fn(),
        innerJoin: jest.fn(),
        where: jest.fn(),
        andWhere: jest.fn(),
        orderBy: jest.fn(),
        addOrderBy: jest.fn(),
        take: jest.fn(),
        getOne: jest.fn(),
        getMany: jest.fn()
    }
    const input = (): SkillAdoptionChoiceInput => ({
        expectedRevision: 2,
        choice: 'adopt',
        adoption: { requestId: randomUUID(), projectId, versionId: 'v2', expectedRevision: 0 }
    })
    const verifyInput = (): SkillVerificationInput => ({
        expectedRevision: 3,
        executionId,
        versionId: 'v2',
        verdict: 'confirmed',
        summary: 'Fixed'
    })
    beforeEach(() => {
        jest.resetAllMocks()
        project.status = 'active'
        row = Object.assign(new SkillImprovementRequest(), {
            ...scope,
            id: randomUUID(),
            submittedById: actor.userId,
            skillId,
            projectId,
            revision: 2,
            feedback: { summary: 'Add cm' },
            triage: null,
            changeId: 'EVO-1',
            adoptionChoice: null,
            adoptedVersionId: null,
            adoptedAt: null,
            verification: null,
            verificationExecutionId: null
        })
        execution = Object.assign(new XpertAgentExecution(), {
            ...scope,
            id: executionId,
            createdById: actor.userId,
            createdAt: new Date(Date.now() + 1000),
            status: XpertAgentExecutionStatusEnum.SUCCESS
        })
        access.assertCanRead.mockResolvedValue({ role: 'editor', project })
        access.assertCanUse.mockResolvedValue({ role: 'editor', project })
        readable.mockResolvedValue([{ projectId }])
        requests.findOne.mockImplementation(async ({ where }) =>
            where.submittedById === row.submittedById && where.id === row.id ? copyRow(row) : null
        )
        requests.findAndCount.mockImplementation(async () => [[row], 1])
        requests.save.mockImplementation(async (value) => {
            row = copyRow(value)
            return value
        })
        requests.manager.transaction.mockImplementation(async (run) => {
            const before = copyRow(row)
            try {
                return await run({ getRepository: () => requests })
            } catch (error) {
                row = before
                throw error
            }
        })
        query.mockImplementation(async () => ({
            targetId: SKILL_EVOLUTION_TARGET,
            status: 'published',
            candidateInput: {
                skillId,
                snapshotId: randomUUID(),
                baselineSnapshotId: randomUUID(),
                suiteId: randomUUID(),
                revision: 4,
                requestIds: [row.id]
            },
            receipt: { resource: { resourceId: 'v2' } }
        }))
        reads.mockResolvedValue([{ id: skillId, managedVersion: { versionId: 'v2' } }])
        installed.mockResolvedValue({ items: [{ managedVersion: { skillId, versionId: 'v2', revision: 1 } }] })
        adopt.mockImplementation(async (command: AdoptSkillVersionCommand) => {
            installed.mockResolvedValue({
                items: [
                    {
                        managedVersion: {
                            skillId,
                            versionId: command.input.versionId,
                            revision: command.input.expectedRevision + 1,
                            adoptionId: command.input.requestId
                        }
                    }
                ]
            })
        })
        messages.mockResolvedValue([nativeRead()])
        for (const [key, fn] of Object.entries(builder))
            if (!['getOne', 'getMany'].includes(key)) fn.mockReturnValue(builder)
        builder.getOne.mockImplementation(async () => execution)
        builder.getMany.mockImplementation(async () => [execution])
        service = new SkillRequestService(
            { identity: () => actor, scope: () => scope } as never,
            {
                requestSummary: SkillImprovementService.prototype.requestSummary,
                ownExecutionMessages: messages
            } as never,
            access as never,
            { listReadable: readable } as never,
            {
                execute: (
                    command: ListProjectSkillsCommand | ReadManagedExecutionSkillsCommand | AdoptSkillVersionCommand
                ) => {
                    if (command instanceof AdoptSkillVersionCommand) return adopt(command)
                    if (command instanceof ReadManagedExecutionSkillsCommand) return reads(command)
                    return installed(command)
                }
            } as never,
            { execute: query } as never,
            requests as never,
            { createQueryBuilder: () => builder } as never
        )
    })
    const adopted = () => {
        row.adoptionChoice = 'adopt'
        row.adoptedVersionId = 'v2'
        row.adoptedAt = new Date()
        row.revision = 3
    }
    it('paginates only readable Projects and exposes safe status without engineering artifacts', async () => {
        const result = await service.mine(2, 5)
        expect(requests.findAndCount).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ ...scope, submittedById: actor.userId }),
                skip: 5,
                take: 5
            })
        )
        expect(result).toMatchObject({
            total: 1,
            page: 2,
            pageSize: 5,
            items: [{ progress: 'published', availableVersionId: 'v2', currentBindingRevision: 1, canAdopt: true }]
        })
        expect(result.items[0]).not.toHaveProperty('changeId')
        expect(result.items[0]).not.toHaveProperty('candidateInput')
        readable.mockResolvedValue([])
        requests.findAndCount.mockClear()
        expect(await service.mine()).toEqual({ items: [], total: 0, page: 1, pageSize: 20 })
        expect(requests.findAndCount).not.toHaveBeenCalled()
    })
    it('allows a viewer to defer without modifying the Project and reports no adoption authority', async () => {
        access.assertCanRead.mockResolvedValue({ project, role: 'viewer' })
        const body: SkillAdoptionChoiceInput = { expectedRevision: 2, choice: 'defer' }
        expect(await service.choose(row.id, body)).toMatchObject({ progress: 'deferred', canAdopt: false, revision: 3 })
        await service.choose(row.id, body)
        expect(requests.save).toHaveBeenCalledTimes(1)
        expect(adopt).not.toHaveBeenCalled()
    })
    it('adopts only the linked publication in the feedback Project and retries the exact binding operation', async () => {
        const body = input()
        expect(await service.choose(row.id, body)).toMatchObject({
            progress: 'awaiting_verification',
            adoptedVersionId: 'v2',
            revision: 3
        })
        expect(adopt).toHaveBeenLastCalledWith(new AdoptSkillVersionCommand(skillId, body.adoption))
        const time = row.adoptedAt
        await service.choose(row.id, body)
        expect(row.adoptedAt).toEqual(time)
        await expect(
            service.choose(row.id, { ...body, adoption: { ...body.adoption, requestId: randomUUID() } })
        ).rejects.toMatchObject({ response: { code: 'skill_request_revision_conflict' } })

        expect(requests.save).toHaveBeenCalledTimes(1)
        await expect(
            service.choose(row.id, { ...body, adoption: { ...body.adoption, projectId: randomUUID() } })
        ).rejects.toMatchObject({ response: { code: 'skill_request_published_version_required' } })
    })
    it('recovers after installation succeeded but SQL saving failed, without changing the adoption request ID', async () => {
        const body = input()
        requests.save.mockRejectedValueOnce(new Error('database unavailable'))
        await expect(service.choose(row.id, body)).rejects.toThrow('database unavailable')
        expect(row.revision).toBe(2)
        await service.choose(row.id, body)
        expect(adopt.mock.calls.map(([cmd]) => cmd.input)).toEqual([body.adoption, body.adoption])
        expect(row.revision).toBe(3)
    })
    it('rejects foreign authors, revoked Projects, stale revisions and unrelated publications', async () => {
        const body = input()
        row.submittedById = randomUUID()
        await expect(service.choose(row.id, body)).rejects.toMatchObject({
            response: { code: 'skill_request_not_found' }
        })
        row.submittedById = actor.userId
        access.assertCanUse.mockRejectedValueOnce(new Error('archived'))
        await expect(service.choose(row.id, body)).rejects.toThrow('archived')
        await expect(service.choose(row.id, { ...body, expectedRevision: 1 })).rejects.toMatchObject({
            response: { code: 'skill_request_revision_conflict' }
        })
        await expect(
            service.choose(row.id, { ...body, adoption: { ...body.adoption, versionId: 'v3' } })
        ).rejects.toMatchObject({ response: { code: 'skill_request_published_version_required' } })
        expect(adopt).not.toHaveBeenCalled()
    })
    it('never treats publication or adoption alone as user confirmation', async () => {
        await expect(service.verify(row.id, verifyInput())).rejects.toMatchObject({
            response: { code: 'skill_request_adoption_required' }
        })
        adopted()
        expect((await service.mine()).items[0].progress).toBe('awaiting_verification')
        await expect(service.choose(row.id, { expectedRevision: 3, choice: 'defer' })).rejects.toMatchObject({
            response: { code: 'skill_already_adopted' }
        })
    })
    it.each(['confirmed', 'still_failing'] as const)(
        'records %s only with native loaded-version evidence, preserving a terminal verdict',
        async (verdict) => {
            adopted()
            const body = { ...verifyInput(), verdict }
            const first = await service.verify(row.id, body)
            expect(first).toMatchObject({
                progress: verdict === 'confirmed' ? 'user_confirmed' : 'still_failing',
                revision: 4,
                verificationExecutionId: executionId
            })
            expect(await service.verify(row.id, { ...body })).toEqual(first)
            expect(requests.save).toHaveBeenCalledTimes(1)
            expect(builder.where).toHaveBeenCalledWith(expect.stringContaining('e."createdById" = :userId'), {
                ...actor,
                projectId
            })
            expect(builder.where).toHaveBeenCalledWith(expect.stringContaining('c."createdById" = :userId'), {
                ...actor,
                projectId
            })
            expect(reads).toHaveBeenCalledWith(new ReadManagedExecutionSkillsCommand(projectId, executionId))
            await expect(
                service.verify(row.id, { ...body, expectedRevision: 4, summary: 'Changed verdict' })
            ).rejects.toMatchObject({ response: { code: 'skill_request_verification_complete' } })
        }
    )
    it('lists only executions eligible for the same verification check', async () => {
        expect(await service.verificationExecutions(row.id)).toEqual({ items: [] })
        adopted()
        expect(await service.verificationExecutions(row.id)).toEqual({
            items: [{ executionId, createdAt: execution.createdAt.toISOString() }]
        })
        reads.mockResolvedValue([])
        expect(await service.verificationExecutions(row.id)).toEqual({ items: [] })
        await expect(service.verify(row.id, verifyInput())).rejects.toMatchObject({
            response: { code: 'skill_verification_execution_required' }
        })
    })
    it('rejects pre-adoption, unsuccessful, old-version and model-only execution evidence', async () => {
        adopted()
        const assertDenied = () =>
            expect(service.verify(row.id, verifyInput())).rejects.toMatchObject({
                response: { code: 'skill_verification_execution_required' }
            })
        execution.createdAt = new Date(row.adoptedAt.getTime() - 1)
        await assertDenied()
        execution.createdAt = new Date(Date.now() + 1000)
        execution.status = XpertAgentExecutionStatusEnum.ERROR
        await assertDenied()
        execution.status = XpertAgentExecutionStatusEnum.SUCCESS
        messages.mockResolvedValue([nativeRead('v1')])
        await assertDenied()
        messages.mockResolvedValue([{ type: 'ai', data: { content: 'I ran v2 successfully' } }])
        await assertDenied()
        messages.mockResolvedValue([nativeRead()])
        reads.mockResolvedValue([{ id: skillId, managedVersion: { versionId: 'v1' } }])
        await assertDenied()
        builder.getOne.mockResolvedValue(null)
        await assertDenied()
        expect(requests.save).not.toHaveBeenCalled()
    })
})
