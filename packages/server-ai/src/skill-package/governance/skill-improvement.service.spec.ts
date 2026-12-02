import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ForbiddenException } from '@nestjs/common'
import { AIMessage, ToolMessage } from '@langchain/core/messages'
import { DataSource, SelectQueryBuilder, type EntityManager } from 'typeorm'
import { randomUUID } from 'node:crypto'
import type { AuthorManagedSkill, SkillFeedbackInput, SkillTriageInput } from '@xpert-ai/contracts'
import { SkillImprovementService } from './skill-improvement.service'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillGitSourceService } from './skill-git-source.service'
import { SkillDeliveryPreparationService } from './skill-delivery-preparation.service'
import { SkillSnapshotStore } from './snapshot-store.service'
import {
    ManagedSkill,
    ManagedSkillSnapshot,
    ManagedSkillAuthorOperation,
    SkillImprovementRequest
} from './skill-governance.entities'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { CapabilityVersionEntity } from '../../agent-evolution/entities/evolution.entities'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { assembleSkillPackage, type SkillPackageBytes } from './package-snapshot'
import { ReadManagedExecutionSkillsCommand } from '../../xpert-project/commands/index'

const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
const scope = { tenantId: actor.tenantId, organizationId: actor.organizationId }
const projectId = randomUUID(),
    engineeringProjectId = randomUUID(),
    skillId = randomUUID(),
    executionId = randomUUID()
const source = { repositoryId: randomUUID(), commit: 'a'.repeat(40), skillPath: 'skills/units' }
const changeRequest = {
    provider: 'gitea',
    repositoryId: source.repositoryId,
    externalId: '9',
    displayId: '#9',
    url: 'https://git.example.test/team/skills/pulls/9'
}
const feedback = (): SkillFeedbackInput => ({
    requestKey: randomUUID(),
    projectId,
    skillId,
    executionId,
    versionId: 'SKILL-EVO-unit',
    summary: 'Add centimeters',
    expected: '123.450000 cm',
    actual: 'Only meters',
    share: 'summary_and_execution_reference'
})
const nativeRead = () =>
    new ToolMessage({
        name: 'read_skill_file',
        tool_call_id: 'call-1',
        content: 'Instructions',
        artifact: {
            type: 'xpert_skill_usage',
            usage: {
                skillId,
                name: 'Units',
                version: 'SKILL-EVO-unit',
                executionId,
                source: { type: 'project', id: projectId },
                activation: 'read',
                toolCallId: 'call-1',
                loadedAt: '2026-12-02T00:00:00.000Z'
            }
        }
    }).toDict()

describe('feedback and candidate authorization with replayable delivery', () => {
    const manager = new DataSource({ type: 'postgres' }).manager
    const requests = manager.getRepository(SkillImprovementRequest),
        executions = manager.getRepository(XpertAgentExecution)
    const versions = manager.getRepository(CapabilityVersionEntity),
        skills = manager.getRepository(ManagedSkill)
    const snapshots = manager.getRepository(ManagedSkillSnapshot),
        operations = manager.getRepository(ManagedSkillAuthorOperation)
    const projects = { assertCanRead: jest.fn(), readableProjects: jest.fn() }
    const governance = {
        identity: () => actor,
        scope: () => scope,
        skills,
        snapshots,
        get: jest.fn(),
        summary: (row: ManagedSkill) => ({
            id: row.id,
            revision: row.revision,
            source: row.source,
            changeRequest: row.changeRequest,
            pullRequestUrl: row.pullRequestUrl
        }),
        snapshot: jest.fn(),
        saveSnapshot: jest.fn(),
        artifact: (row: ManagedSkillSnapshot) => ({ uri: `skill-snapshot:${row.id}`, hash: row.artifactHash })
    }
    const git = { candidate: jest.fn(), snapshot: jest.fn() },
        files = { get: jest.fn() }
    const delivery = {
        guard: jest.fn(),
        selection: jest.fn(),
        validateCandidateRequests: jest.fn(),
        candidate: jest.fn(),
        ensure: jest.fn()
    }
    const command = jest.fn(),
        query = jest.fn()
    let service: SkillImprovementService,
        bundle: SkillPackageBytes,
        snapshot: ManagedSkillSnapshot,
        skill: ManagedSkill,
        request: SkillImprovementRequest,
        execution: XpertAgentExecution
    let builder: SelectQueryBuilder<XpertAgentExecution>
    let savedFeedback: SkillImprovementRequest | null, savedOperation: ManagedSkillAuthorOperation | null
    let skillSave: jest.SpyInstance, requestSave: jest.SpyInstance
    beforeEach(async () => {
        jest.restoreAllMocks()
        jest.resetAllMocks()
        savedFeedback = null
        savedOperation = null
        bundle = await assembleSkillPackage(source, async (path) => ({
            content: Buffer.from(
                path === '.skill-package.json'
                    ? JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md'] })
                    : '---\nname: Units\ndescription: Units\n---\nConvert'
            ),
            executable: false
        }))
        snapshot = Object.assign(new ManagedSkillSnapshot(), {
            ...scope,
            id: randomUUID(),
            skillId,
            artifactHash: 'b'.repeat(64),
            manifest: bundle.manifest
        })
        skill = Object.assign(new ManagedSkill(), {
            ...scope,
            id: skillId,
            engineeringProjectId,
            source,
            name: 'Units',
            revision: 1,
            reviewerIds: [randomUUID()]
        })
        request = Object.assign(new SkillImprovementRequest(), {
            ...scope,
            id: randomUUID(),
            skillId,
            projectId,
            submittedById: actor.userId,
            revision: 1,
            feedback: feedback(),
            triage: null,
            changeId: null,
            deliveryAttempts: [],
            deliveryHistory: []
        })
        execution = Object.assign(new XpertAgentExecution(), {
            ...scope,
            id: executionId,
            createdById: actor.userId,
            messages: [nativeRead()],
            createdAt: new Date()
        })
        builder = new SelectQueryBuilder<XpertAgentExecution>(manager.connection)
        for (const method of ['leftJoin', 'innerJoin', 'where', 'orderBy', 'addOrderBy', 'take'] as const)
            jest.spyOn(builder, method).mockReturnThis()
        jest.spyOn(builder, 'getOne').mockImplementation(async () => execution)
        jest.spyOn(builder, 'getMany').mockImplementation(async () => [execution])
        jest.spyOn(executions, 'createQueryBuilder').mockReturnValue(builder)
        jest.spyOn(manager, 'transaction').mockImplementation(
            async (run: string | ((manager: EntityManager) => Promise<unknown>)) => {
                if (typeof run !== 'function') throw new Error('Unexpected transaction options')
                return run(manager)
            }
        )
        jest.spyOn(manager, 'findOneOrFail').mockResolvedValue(request)
        jest.spyOn(manager, 'update').mockImplementation(async (_entity, _criteria, partial) => {
            Object.assign(request, partial)
            return { affected: 1, raw: [], generatedMaps: [] }
        })
        jest.spyOn(skills, 'findOne').mockImplementation(async () => skill)
        jest.spyOn(skills, 'find').mockResolvedValue([skill])
        skillSave = jest.spyOn(skills, 'save').mockImplementation(async () => skill)
        jest.spyOn(operations, 'findOneBy').mockImplementation(async () => savedOperation)
        jest.spyOn(operations, 'create').mockImplementation((value) =>
            Object.assign(new ManagedSkillAuthorOperation(), value)
        )
        jest.spyOn(operations, 'save').mockImplementation(
            async (value) => (savedOperation = Object.assign(new ManagedSkillAuthorOperation(), value))
        )
        jest.spyOn(requests, 'findOneBy').mockImplementation(async (where) =>
            !Array.isArray(where) && 'requestKey' in where ? savedFeedback : request
        )
        jest.spyOn(requests, 'findOneByOrFail').mockImplementation(async () => request)
        jest.spyOn(requests, 'create').mockImplementation((value) =>
            Object.assign(new SkillImprovementRequest(), { id: randomUUID() }, value)
        )
        requestSave = jest
            .spyOn(requests, 'save')
            .mockImplementation(async (value) => (savedFeedback = Object.assign(new SkillImprovementRequest(), value)))
        jest.spyOn(requests, 'find').mockImplementation(async () => [request])
        jest.spyOn(requests, 'findAndCount').mockImplementation(async () => [[request], 1])
        jest.spyOn(snapshots, 'findOneBy').mockResolvedValue(snapshot)
        jest.spyOn(versions, 'findOneBy').mockResolvedValue(
            Object.assign(new CapabilityVersionEntity(), { value: { artifact: governance.artifact(snapshot) } })
        )
        governance.get.mockResolvedValue(skill)
        governance.snapshot.mockResolvedValue({ row: snapshot, bundle })
        governance.saveSnapshot.mockResolvedValue(snapshot)
        files.get.mockResolvedValue(bundle)
        command.mockResolvedValue([
            {
                id: skillId,
                managedVersion: {
                    skillId,
                    versionId: 'SKILL-EVO-unit',
                    source,
                    packageHash: bundle.manifest.packageHash
                }
            }
        ])
        query.mockResolvedValue({ messages: execution.messages })
        git.candidate.mockResolvedValue({ source, changeRequest })
        git.snapshot.mockResolvedValue(bundle)
        delivery.selection.mockResolvedValue({ id: randomUUID(), templateRef: 'skill_engineering.delivery@1.0.0' })
        delivery.ensure.mockResolvedValue({
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            revision: 2
        })
        projects.readableProjects.mockResolvedValue([{ project: { id: projectId } }])
        const module = await Test.createTestingModule({
            providers: [
                SkillImprovementService,
                { provide: SkillGovernanceService, useValue: governance },
                { provide: getRepositoryToken(SkillImprovementRequest), useValue: requests },
                { provide: getRepositoryToken(XpertAgentExecution), useValue: executions },
                { provide: getRepositoryToken(CapabilityVersionEntity), useValue: versions },
                { provide: XpertProjectAccessService, useValue: projects },
                { provide: CommandBus, useValue: { execute: command } },
                { provide: QueryBus, useValue: { execute: query } },
                { provide: SkillGitSourceService, useValue: git },
                { provide: SkillDeliveryPreparationService, useValue: delivery },
                { provide: SkillSnapshotStore, useValue: files }
            ]
        }).compile()
        service = module.get(SkillImprovementService)
    })
    it('records the authorized task on triage and candidate evidence before advancing delivery', async () => {
        const operationId = randomUUID()
        delivery.guard.mockResolvedValue(operationId)
        request.deliveryAttempts = [
            {
                id: randomUUID(),
                bindingId: randomUUID(),
                mode: 'assistant',
                triage: null,
                candidate: null,
                changeId: null
            }
        ]
        const input: SkillTriageInput = {
            expectedRevision: request.revision,
            kind: 'skill_defect',
            summary: 'Fix this task'
        }
        await service.triage(request.id, input)
        expect(request.deliveryAttempts[0].triageOperationId).toBe(operationId)
        expect(delivery.guard).toHaveBeenCalledWith(
            manager,
            { actor, projectId: skill.engineeringProjectId },
            'triage',
            skill.id,
            [request.id]
        )
        const authored = { ...authorInput(), requestId: operationId, improvementRequestIds: [request.id] }
        await service.author(skillId, authored)
        expect(delivery.candidate).toHaveBeenCalledWith(
            manager,
            { actor, projectId: skill.engineeringProjectId },
            skillId,
            [request.id],
            expect.objectContaining({ operationId, snapshotId: snapshot.id })
        )
    })
    it('rejects inactive delivery work before modifying feedback or contacting the Git source', async () => {
        delivery.guard.mockRejectedValue(new Error('inactive work'))
        await expect(
            service.triage(request.id, { expectedRevision: request.revision, kind: 'skill_defect', summary: 'Fix' })
        ).rejects.toThrow('inactive work')
        await expect(service.author(skillId, authorInput())).rejects.toThrow('inactive work')
        expect(git.candidate).not.toHaveBeenCalled()
        expect(skillSave).not.toHaveBeenCalled()
        expect(delivery.ensure).not.toHaveBeenCalled()
    })
    it('accepts native evidence from a business Project without requiring engineering membership', async () => {
        governance.get.mockRejectedValue(new ForbiddenException())
        const input = feedback()
        expect(await service.submitFeedback(input)).toMatchObject({
            skillId,
            projectId,
            summary: input.summary,
            revision: 1
        })
        expect(projects.assertCanRead).toHaveBeenCalledWith(projectId)
        expect(governance.get).not.toHaveBeenCalled()
        expect(governance.snapshot).not.toHaveBeenCalled()
        expect(command).toHaveBeenCalledWith(new ReadManagedExecutionSkillsCommand(projectId, executionId))
        expect(builder.where).toHaveBeenCalledWith(expect.stringContaining('e."createdById" = :userId'), {
            ...actor,
            projectId,
            executionId
        })
        expect(snapshots.findOneBy).toHaveBeenCalledWith({ ...scope, id: snapshot.id, skillId })
        expect(savedFeedback).toMatchObject({ ...scope, submittedById: actor.userId, feedback: input })
    })
    it('does not query executions after business Project access is revoked', async () => {
        projects.assertCanRead.mockRejectedValue(new ForbiddenException())
        await expect(service.submitFeedback(feedback())).rejects.toBeInstanceOf(ForbiddenException)
        expect(executions.createQueryBuilder).not.toHaveBeenCalled()
        expect(requestSave).not.toHaveBeenCalled()
    })
    it.each([
        'owner',
        'tenant',
        'organization',
        'model_prose',
        'wrong_version',
        'wrong_package',
        'wrong_source',
        'wrong_snapshot'
    ] as const)('rejects mismatched %s evidence before saving feedback', async (scenario) => {
        if (scenario === 'owner') execution.createdById = randomUUID()
        if (scenario === 'tenant') execution.tenantId = randomUUID()
        if (scenario === 'organization') execution.organizationId = randomUUID()
        if (scenario === 'model_prose') execution.messages = [new AIMessage('I ran the skill').toDict()]
        if (scenario === 'wrong_version') command.mockResolvedValue([])
        if (scenario === 'wrong_package') snapshot.manifest = { ...snapshot.manifest, packageHash: 'c'.repeat(64) }
        if (scenario === 'wrong_source')
            snapshot.manifest = { ...snapshot.manifest, source: { ...source, commit: 'd'.repeat(40) } }
        if (scenario === 'wrong_snapshot') snapshot.artifactHash = 'd'.repeat(64)
        const code = ['owner', 'tenant', 'organization'].includes(scenario)
            ? 'skill_execution_not_owned'
            : scenario === 'model_prose'
              ? 'skill_read_evidence_required'
              : scenario === 'wrong_snapshot'
                ? 'skill_snapshot_manifest_mismatch'
                : 'skill_execution_binding_mismatch'
        await expect(service.submitFeedback(feedback())).rejects.toMatchObject({ response: { code } })
        expect(requestSave).not.toHaveBeenCalled()
    })
    it('reads checkpoint evidence when messages were not persisted inline', async () => {
        execution.messages = undefined
        expect(await service.submitFeedback(feedback())).toMatchObject({ skillId })
        expect(query).toHaveBeenCalledWith(expect.objectContaining({ id: executionId }))
    })
    it('replays equal feedback despite JSONB field order and rejects reuse with changed contents', async () => {
        const input = feedback()
        const first = await service.submitFeedback(input)
        if (!savedFeedback) throw new Error('Expected feedback')
        savedFeedback.feedback = Object.fromEntries(Object.entries(input).reverse()) as SkillFeedbackInput
        expect(await service.submitFeedback({ ...input })).toEqual(first)
        expect(requestSave).toHaveBeenCalledTimes(1)
        await expect(service.submitFeedback({ ...input, actual: 'Changed' })).rejects.toMatchObject({
            response: { code: 'skill_feedback_request_conflict' }
        })
    })
    it('reconciles a concurrent duplicate feedback insert without creating another request', async () => {
        const input = feedback()
        requestSave.mockImplementationOnce(async (value: SkillImprovementRequest) => {
            savedFeedback = value
            throw { code: '23505' }
        })
        await expect(service.submitFeedback(input)).resolves.toMatchObject({ skillId, summary: input.summary })
        expect(requestSave).toHaveBeenCalledTimes(1)
    })
    it('only shares expected/actual with authorized engineers', async () => {
        const result = await service.skillRequests(skillId, 2, 5)
        expect(governance.get).toHaveBeenCalledWith(skillId, 'read')
        expect(requests.findAndCount).toHaveBeenCalledWith(
            expect.objectContaining({ where: { ...scope, skillId }, skip: 5, take: 5 })
        )
        expect(result.items[0]).not.toHaveProperty('feedback')
        expect(result.items[0]).not.toHaveProperty('executionId')
        expect(result.items[0]).toMatchObject({ expected: request.feedback.expected, actual: request.feedback.actual })
    })
    it('retries delivery reconciliation after triage persisted, without creating a second attempt', async () => {
        const input: SkillTriageInput = { expectedRevision: 1, kind: 'capability_gap', summary: 'Add cm output' }
        delivery.ensure.mockRejectedValueOnce(new Error('Pipeline temporarily unavailable'))
        await expect(service.triage(request.id, input)).rejects.toThrow('Pipeline temporarily unavailable')
        expect(request.revision).toBe(2)
        expect(request.deliveryAttempts).toHaveLength(1)
        const attemptId = request.deliveryAttempts[0].id
        await expect(service.triage(request.id, input)).resolves.toMatchObject({
            revision: 2,
            delivery: { revision: 2 }
        })
        expect(request.deliveryAttempts.map((a) => a.id)).toEqual([attemptId])
        expect(manager.update).toHaveBeenCalledTimes(1)
    })
    it.each(['revision', 'project', 'prepared', 'submitted'] as const)(
        'rejects %s triage conflicts without advancing delivery',
        async (scenario) => {
            const input: SkillTriageInput = {
                expectedRevision: scenario === 'revision' ? 3 : 1,
                kind: 'capability_gap',
                summary: 'Add cm',
                ...(scenario === 'project' ? { engineeringProjectId: randomUUID() } : {})
            }
            if (scenario === 'submitted') request.changeId = `EVO-${randomUUID()}`
            if (scenario === 'prepared')
                request.deliveryAttempts = [
                    {
                        id: randomUUID(),
                        bindingId: randomUUID(),
                        triage: input,
                        changeId: null,
                        candidate: {
                            snapshotId: snapshot.id,
                            artifactHash: snapshot.artifactHash,
                            source,
                            changeRequest
                        }
                    }
                ]
            await expect(service.triage(request.id, input)).rejects.toThrow()
            expect(manager.update).not.toHaveBeenCalled()
            expect(delivery.ensure).not.toHaveBeenCalled()
        }
    )
    const authorInput = (): AuthorManagedSkill => ({
        requestId: randomUUID(),
        expectedRevision: 1,
        improvementRequestIds: [],
        files: [{ path: 'SKILL.md', content: 'Updated' }]
    })
    it.each(['reviewer', 'revision', 'untriaged'] as const)(
        'rejects %s authoring before Git mutation',
        async (scenario) => {
            if (scenario === 'reviewer') skill.reviewerIds = [actor.userId]
            if (scenario === 'revision') skill.revision = 3
            if (scenario === 'untriaged')
                delivery.validateCandidateRequests.mockRejectedValue(new Error('Untriaged feedback'))
            await expect(
                service.author(skillId, { ...authorInput(), improvementRequestIds: [request.id] })
            ).rejects.toThrow()
            expect(git.candidate).not.toHaveBeenCalled()
            expect(skillSave).not.toHaveBeenCalled()
        }
    )
    it('persists a provider-neutral candidate receipt and returns it on a replay after later edits', async () => {
        const input = { ...authorInput(), improvementRequestIds: [request.id] }
        const first = await service.author(skillId, input)
        expect(first).toMatchObject({ revision: 2, changeRequest })
        expect(savedOperation).toMatchObject({ changeRequest, snapshotId: snapshot.id, revision: 2, pullRequest: null })
        expect(delivery.candidate).toHaveBeenCalledWith(
            manager,
            { actor, projectId: engineeringProjectId },
            skillId,
            [request.id],
            expect.objectContaining({
                source,
                changeRequest,
                artifactHash: snapshot.artifactHash,
                snapshotId: snapshot.id
            })
        )
        skill.revision = 10
        skill.source = { ...source, commit: 'f'.repeat(40) }
        skill.changeRequest = { ...changeRequest, externalId: '10' }
        expect(await service.author(skillId, input)).toEqual(first)
        expect(git.candidate).toHaveBeenCalledTimes(1)
        expect(delivery.candidate).toHaveBeenCalledTimes(1)
        expect(delivery.ensure).toHaveBeenCalledTimes(2)
        await expect(
            service.author(skillId, { ...input, files: [{ path: 'SKILL.md', content: 'Other' }] })
        ).rejects.toMatchObject({ response: { code: 'skill_author_request_conflict' } })
    })
    it('does not mutate draft state or link requests when candidate retrieval fails', async () => {
        git.snapshot.mockRejectedValue(new Error('Candidate unavailable'))
        await expect(service.author(skillId, authorInput())).rejects.toThrow('Candidate unavailable')
        expect(skillSave).not.toHaveBeenCalled()
        expect(delivery.candidate).not.toHaveBeenCalled()
        expect(operations.save).not.toHaveBeenCalled()
    })
    it('rejects duplicate paths and excessive total bytes before any Git call', async () => {
        const input = authorInput()
        for (const files of [
            [...input.files, ...input.files],
            Array.from({ length: 9 }, (_, i) => ({ path: `file${i}.txt`, content: 'x'.repeat(2 * 1024 * 1024) }))
        ]) {
            await expect(service.author(skillId, { ...input, files })).rejects.toMatchObject({
                response: { code: 'skill_candidate_file_limits' }
            })
        }
        expect(git.candidate).not.toHaveBeenCalled()
    })
})
