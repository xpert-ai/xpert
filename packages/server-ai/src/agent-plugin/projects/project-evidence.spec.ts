jest.mock('./project-runtime.service', () => ({
    AgentProjectRuntime: class {},
    projectAppConflict: (code: string) => new Error(code)
}))
jest.mock('../../artifacts/artifacts.service', () => ({ ArtifactsService: class {} }))
import { CommandBus } from '@nestjs/cqrs'
import { ArtifactsService } from '../../artifacts/artifacts.service'
import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import { AgentProjectEvidence, projectEvidenceRef } from './project-evidence.service'
import { AgentProjectRuntime } from './project-runtime.service'
import { projectStageEvidenceSchema } from './project-evidence.schema'
import { type ProjectTaskAcceptanceReceipt } from '@xpert-ai/plugin-sdk'
import { pipelineAssistantTaskId } from '../../xpert-project/pipeline/runtime/pipeline-assistant-task'
import { type ProjectPipelineEvidenceRef } from '@xpert-ai/contracts'
import { ReadProjectTaskAcceptanceCommand } from '../../xpert-project/commands/index'

async function fixture(pipeline = false) {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const scope = { actor, projectId: randomUUID() },
        conversationId = randomUUID()
    const work = {
        instanceId: randomUUID(),
        runId: randomUUID(),
        roundId: randomUUID(),
        nodeInstanceId: randomUUID(),
        operationId: randomUUID(),
        generation: 1,
        inputDigest: 'a'.repeat(64)
    }
    const taskId = pipelineAssistantTaskId(scope, work.operationId)
    const appRef = {
        bindingId: randomUUID(),
        version: '1',
        digest: 'b'.repeat(64),
        key: 'production',
        ...(pipeline ? { kind: 'pipeline_template' as const, contentDigest: 'c'.repeat(64) } : {})
    }
    const context = {
        ...scope,
        work,
        executor: { conversationId, userId: actor.userId, workspaceId: randomUUID() },
        context: { requirementsFile: 'brief.md' },
        parameters: { agentProjectApp: appRef },
        inputs: {}
    }
    const material = (fileName: string, content: string) => ({
        artifact: { id: randomUUID(), ...scope.actor, projectId: scope.projectId },
        version: { id: randomUUID(), workspaceFileRef: { filePath: 'immutable-content' } },
        fileName,
        buffer: Buffer.from(content),
        mimeType: 'text/plain'
    })
    const materials = [material('source.txt', 'accepted source')]
    const acceptance: ProjectTaskAcceptanceReceipt = {
        projectId: scope.projectId,
        conversationId,
        taskId,
        taskRevision: 1,
        decisionId: randomUUID(),
        review: { mode: 'execution', executionId: randomUUID(), reportDigest: 'd'.repeat(64) },
        artifacts: materials.map((file) => ({ artifactId: file.artifact.id, versionId: file.version.id }))
    }
    const readAcceptance = jest.fn(async (): Promise<ProjectTaskAcceptanceReceipt | null> => acceptance)
    const readArtifactVersion = jest.fn(async (ref: { artifactId: string; artifactVersionId: string }) =>
        materials.find((file) => file.artifact.id === ref.artifactId && file.version.id === ref.artifactVersionId)
    )
    let sealed: ReturnType<typeof projectStageEvidenceSchema.parse> | null = null
    const stage = { files: ['source.txt'], requireExecutionReview: false }
    const app = {
        declaration: {
            stages: { produce: stage, review: { files: ['review.md'], requireExecutionReview: false } }
        }
    }
    let result: ProjectPipelineEvidenceRef | null = null
    const acceptedHistory = new Map<string, ProjectTaskAcceptanceReceipt>()
    const readHistoricalAcceptance = jest.fn(async (id: string) => acceptedHistory.get(id) ?? null)
    const commands = {
        execute: jest.fn(async (command: ReadProjectTaskAcceptanceCommand) =>
            command.decisionId ? readHistoricalAcceptance(command.decisionId) : readAcceptance()
        )
    }
    const row = { id: work.operationId, stage: 'produce', context }
    const store = {
        stage: jest.fn(async () => ({ ...row, result })),
        assertActive: jest.fn(async () => undefined),
        source: jest.fn(async () => ({ stages: app.declaration.stages, reference: appRef }))
    }
    const module = await Test.createTestingModule({
        providers: [
            AgentProjectEvidence,
            { provide: AgentProjectRuntime, useValue: store },
            { provide: CommandBus, useValue: commands },
            { provide: ArtifactsService, useValue: { readArtifactVersion } }
        ]
    }).compile()
    const service = module.get(AgentProjectEvidence)
    const submit = async () => {
        const receipt = await service.submit(scope, conversationId, work.operationId, taskId)
        // Model the existing Pipeline worker's operation receipt, not a plugin-owned stage row.
        if (!result) {
            acceptedHistory.set(acceptance.decisionId, structuredClone(acceptance))
            result = receipt.evidence
            sealed = await service.read(scope, result)
        }
        return receipt
    }
    return {
        scope,
        conversationId,
        taskId,
        work,
        materials,
        material,
        acceptance,
        readAcceptance,
        readHistoricalAcceptance,
        acceptedHistory,
        readArtifactVersion,
        store,
        service,
        submit,
        stage,
        app,
        evidence: () => sealed
    }
}

describe('file-only stage evidence from formal task acceptance', () => {
    it('seals ordinary accepted files without reading a manifest or parsing their contents', async () => {
        const f = await fixture()
        f.materials[0].fileName = 'result.json'
        f.materials[0].buffer = Buffer.from('not JSON, interpreted by the executor')
        f.stage.files = ['result.json']
        await expect(f.submit()).resolves.toMatchObject({ submitted: true })
        expect(f.evidence()).toMatchObject({
            work: f.work,
            previousDigest: null,
            taskId: f.taskId,
            decisionId: f.acceptance.decisionId
        })
        expect(f.evidence()).not.toHaveProperty('manifest')
        expect(f.evidence()).not.toHaveProperty('snapshotId')
        expect(f.evidence()).not.toHaveProperty('requirementsSha256')
        expect(f.evidence().artifacts).toHaveLength(1)
        expect(f.evidence().artifacts[0].sha256).toMatch(/^[a-f0-9]{64}$/)
    })
    it('seals the exact Pipeline template reference into formal acceptance evidence', async () => {
        const f = await fixture(true)
        await expect(f.submit()).resolves.toMatchObject({ submitted: true })
        expect(f.evidence().app).toMatchObject({ kind: 'pipeline_template', contentDigest: 'c'.repeat(64) })
    })
    it('requires every declared filename among the formally accepted artifacts', async () => {
        const f = await fixture()
        f.stage.files.push('review.md')
        await expect(f.submit()).rejects.toThrow('REQUIRED_FILE_MISSING')
        const report = f.material('review.md', '# Review\nAll checks passed.')
        f.materials.push(report)
        await expect(f.submit()).rejects.toThrow('REQUIRED_FILE_MISSING')
        f.acceptance.artifacts.push({ artifactId: report.artifact.id, versionId: report.version.id })
        await expect(f.submit()).resolves.toMatchObject({ submitted: true })
    })
    it('rejects ambiguous filenames and unsafe file names', async () => {
        const f = await fixture()
        const duplicate = f.material('source.txt', 'another version')
        f.materials.push(duplicate)
        f.acceptance.artifacts.push({ artifactId: duplicate.artifact.id, versionId: duplicate.version.id })
        await expect(f.submit()).rejects.toThrow('UNIQUE_OUTPUT_FILES_REQUIRED')
        f.materials[1].fileName = '../outside.txt'
        await expect(f.submit()).rejects.toThrow()
        expect(f.evidence()).toBeNull()
    })
    it('requires the exact host-owned summary task before reading acceptance', async () => {
        const f = await fixture()
        await expect(f.service.submit(f.scope, f.conversationId, f.work.operationId, randomUUID())).rejects.toThrow(
            'STAGE_TASK_MISMATCH'
        )
        expect(f.readAcceptance).not.toHaveBeenCalled()
    })
    it('does not equate writing a report or finishing execution with acceptance', async () => {
        const f = await fixture()
        f.readAcceptance.mockResolvedValue(null)
        await expect(f.submit()).rejects.toThrow('FORMAL_ACCEPTANCE_REQUIRED')
        expect(f.evidence()).toBeNull()
    })
    it('keeps independent execution review as a formal task policy', async () => {
        const f = await fixture()
        f.stage.requireExecutionReview = true
        f.readAcceptance.mockResolvedValue({ ...f.acceptance, review: null })
        await expect(f.submit()).rejects.toThrow('EXECUTION_REVIEW_REQUIRED')
        f.readAcceptance.mockResolvedValue({
            ...f.acceptance,
            review: { ...f.acceptance.review, mode: 'evidence_only' }
        })
        await expect(f.submit()).rejects.toThrow('EXECUTION_REVIEW_REQUIRED')
        f.readAcceptance.mockResolvedValue(f.acceptance)
        await expect(f.submit()).resolves.toMatchObject({ submitted: true })
    })
    it('replays sealed evidence without re-reading or accepting files again', async () => {
        const f = await fixture(),
            first = await f.submit()
        expect(first.evidence).toEqual(projectEvidenceRef(f.evidence()))
        const calls = f.readArtifactVersion.mock.calls.length
        expect(await f.submit()).toEqual(first)
        expect(f.readArtifactVersion).toHaveBeenCalledTimes(calls)
    })
    it('resolves the accepted decision and original Artifact versions after current acceptance changes', async () => {
        const f = await fixture()
        const first = await f.submit(),
            original = structuredClone(f.evidence())
        f.readAcceptance.mockResolvedValue(null)
        f.store.stage.mockResolvedValue({
            ...(await f.store.stage()),
            result: { ...first.evidence, version: randomUUID() }
        })
        expect(await f.service.read(f.scope, first.evidence)).toEqual(original)
        expect(first.evidence.version).toBe(original.decisionId)
        expect(f.readHistoricalAcceptance).toHaveBeenLastCalledWith(original.decisionId)
        await expect(f.service.read(f.scope, { ...first.evidence, version: randomUUID() })).rejects.toThrow(
            'FORMAL_ACCEPTANCE_REQUIRED'
        )
    })

    it.each(['tenant', 'organization', 'project', 'conversation', 'task', 'stale', 'acceptance'])(
        'rejects %s mismatch without sealing',
        async (change) => {
            const f = await fixture()
            if (change === 'tenant') f.materials[0].artifact.tenantId = randomUUID()
            if (change === 'organization') f.materials[0].artifact.organizationId = randomUUID()
            if (change === 'project') f.materials[0].artifact.projectId = randomUUID()
            if (change === 'conversation') f.acceptance.conversationId = randomUUID()
            if (change === 'task') f.acceptance.taskId = randomUUID()
            if (change === 'stale') f.store.assertActive.mockRejectedValue(new Error('STAGE_NOT_ACTIVE'))
            if (change === 'acceptance')
                f.readAcceptance
                    .mockResolvedValueOnce(f.acceptance)
                    .mockResolvedValueOnce({ ...f.acceptance, taskRevision: 2 })
            await expect(f.submit()).rejects.toThrow()
            expect(f.evidence()).toBeNull()
        }
    )
    it.each(['user', 'conversation'] as const)(
        'rejects a different executor %s before reading files',
        async (change) => {
            const f = await fixture()
            await expect(
                f.service.submit(
                    change === 'user' ? { ...f.scope, actor: { ...f.scope.actor, userId: randomUUID() } } : f.scope,
                    change === 'conversation' ? randomUUID() : f.conversationId,
                    f.work.operationId,
                    f.taskId
                )
            ).rejects.toThrow('EXECUTOR_SCOPE_MISMATCH')
            expect(f.readAcceptance).not.toHaveBeenCalled()
            expect(f.readArtifactVersion).not.toHaveBeenCalled()
        }
    )
    it.each(['digest', 'producerOperationId', 'resolverRef', 'schemaRef'] as const)(
        'rejects a modified evidence %s',
        async (field) => {
            const f = await fixture()
            const { evidence } = await f.submit()
            const changed = { ...evidence, [field]: field === 'digest' ? '0'.repeat(64) : randomUUID() }
            await expect(f.service.read(f.scope, changed)).rejects.toThrow('EVIDENCE_IDENTITY_MISMATCH')
        }
    )
    it.each([0, 10485761])('accepts files under the Artifact storage policy: %s', async (size) => {
        const f = await fixture()
        f.materials[0].buffer = Buffer.alloc(size)
        await expect(f.submit()).resolves.toMatchObject({ submitted: true })
        expect(f.evidence().artifacts[0].size).toBe(size)
    })
    it('propagates immutable Artifact read failures rather than substituting editable files', async () => {
        const f = await fixture()
        f.readArtifactVersion.mockRejectedValue(new Error('Artifact content checksum mismatch'))
        await expect(f.submit()).rejects.toThrow('checksum mismatch')
        expect(f.evidence()).toBeNull()
    })
})
