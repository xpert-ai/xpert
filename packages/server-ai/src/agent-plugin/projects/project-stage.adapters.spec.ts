jest.mock('./project-runtime.service', () => ({
    AgentProjectRuntime: class {},
    projectAppConflict: (code: string) => new Error(code)
}))
import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeProjectAppFixture } from './project-app-fixture'
import { parseProjectApp } from './project-app-parser'
import { portablePackageDigest } from '../packages/portable-package-files'
import type { ProjectPipelineAssistantContext } from '@xpert-ai/plugin-sdk'
import { AgentProjectStageOperations, AgentProjectStageCompletion } from './project-stage.adapters'
import { AgentProjectRuntime } from './project-runtime.service'
import { AgentProjectEvidence } from './project-evidence.service'
import { pipelineAssistantTaskId } from '../../xpert-project/pipeline/runtime/pipeline-assistant-task'

const roots: string[] = []
afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'project-stage-'))
    roots.push(root)
    await writeProjectAppFixture(root)
    const app = await parseProjectApp(root, 'app/project.json')
    const pkg = { rootPath: root, digest: await portablePackageDigest(root, true) }
    const c: ProjectPipelineAssistantContext = {
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
        projectId: randomUUID(),
        work: {
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            nodeInstanceId: randomUUID(),
            operationId: randomUUID(),
            generation: 1,
            inputDigest: 'a'.repeat(64)
        },
        idempotencyKey: 'key',
        inputs: {},
        context: { requirementsFile: 'brief.md' },
        parameters: {},
        subjects: [],
        executor: {
            xpertId: randomUUID(),
            workspaceId: randomUUID(),
            publishedVersion: '1',
            executionId: randomUUID(),
            conversationId: randomUUID()
        }
    }
    const readAcceptance = jest.fn(async () => ({ taskId: pipelineAssistantTaskId(c, c.work.operationId) }))
    const row = { context: c, result: null }
    const store = {
        begin: jest.fn(async () => ({ stage: 'produce' })),
        app: jest.fn(async () => ({ app, pkg })),
        stage: jest.fn(async () => row),
        current: jest.fn()
    }
    const evidence = { read: jest.fn(), submit: jest.fn(async () => ({ evidence: { digest: 'b'.repeat(64) } })) }
    const commands = { execute: jest.fn(async (_command: object) => readAcceptance()) }
    const module = await Test.createTestingModule({
        providers: [
            AgentProjectStageOperations,
            AgentProjectStageCompletion,
            { provide: AgentProjectRuntime, useValue: store },
            { provide: AgentProjectEvidence, useValue: evidence },
            { provide: CommandBus, useValue: commands }
        ]
    }).compile()
    return {
        root,
        c,
        row,
        store,
        evidence,
        commands,
        readAcceptance,
        operations: module.get(AgentProjectStageOperations),
        completion: module.get(AgentProjectStageCompletion)
    }
}
describe('automatic file stage collection', () => {
    it('passes current Project paths, generic context and installed skill instructions without preparing copies', async () => {
        const f = await fixture()
        const prepared = await f.operations.prepare(f.c)
        expect(prepared.context.projectTaskId).toBe(pipelineAssistantTaskId(f.c, f.c.work.operationId))
        expect(prepared.prompt).toContain('installed example skill')
        expect(prepared.prompt).toContain('Produce the requested files.')
        expect(prepared.prompt).toContain(JSON.stringify(f.c.context, null, 2))
        expect(prepared.prompt).toContain(`.agent-project/runs/${f.c.work.runId}/produce/video.mp4`)
        expect(prepared.prompt).toContain(`.agent-project/runs/${f.c.work.runId}/review/review.md`)
        expect(prepared.prompt).not.toMatch(/context.json|stage-instructions|inputs\/|agent_project_(context|submit)/)
        expect(f.evidence.read).not.toHaveBeenCalled()
        expect(f.commands.execute.mock.calls[0][0]).toMatchObject({
            title: 'produce',
            requirements: expect.arrayContaining(['Produce the requested files.'])
        })
    })
    it('accepts business context without a requirements file field', async () => {
        const f = await fixture()
        const context = { topic: 'Quarterly summary', options: ['short', 'Chinese'] }
        const prepared = await f.operations.prepare({ ...f.c, context })
        expect(prepared.prompt).toContain(JSON.stringify(context, null, 2))
        expect(prepared.prompt).not.toContain('requirementsFile')
    })
    it('reuses file paths across stages and retries, and separates new runs', async () => {
        const f = await fixture()
        const initial = await f.operations.prepare(f.c)
        const output = `.agent-project/runs/${f.c.work.runId}/produce/video.mp4`
        f.store.begin.mockResolvedValue({ stage: 'review' })
        const review = await f.operations.prepare({
            ...f.c,
            work: { ...f.c.work, operationId: randomUUID() }
        })
        expect(initial.prompt).toContain(output)
        expect(review.prompt).toContain(output)
        expect(review.prompt).toContain('Independently inspect the fixed candidate.')
        const retry = await f.operations.prepare({ ...f.c, work: { ...f.c.work, generation: 2 } })
        expect(retry.prompt).toContain(output)
        const next = await f.operations.prepare({ ...f.c, work: { ...f.c.work, runId: randomUUID() } })
        expect(next.prompt).not.toContain(output)
    })
    it('does not create a task when the installed instructions have changed unexpectedly', async () => {
        const f = await fixture()
        await writeFile(join(f.root, 'skills/example/produce.md'), 'Unexpected replacement')
        await expect(f.operations.prepare(f.c)).rejects.toMatchObject({
            response: { code: 'AGENT_PLUGIN_STORAGE_CORRUPT' }
        })
        expect(f.commands.execute).not.toHaveBeenCalled()
    })
    it('collects formal acceptance for exactly the default summary', async () => {
        const f = await fixture()
        expect(await f.operations.collect(f.c)).toEqual({ result: { digest: 'b'.repeat(64) } })
        expect(f.evidence.submit).toHaveBeenCalledWith(
            f.c,
            f.c.executor.conversationId,
            f.c.work.operationId,
            pipelineAssistantTaskId(f.c, f.c.work.operationId)
        )
    })
    it('does not treat a finished Assistant as accepted work', async () => {
        const f = await fixture()
        f.readAcceptance.mockResolvedValue(null)
        expect(await f.operations.collect(f.c)).toBeNull()
        expect(f.evidence.submit).not.toHaveBeenCalled()
    })
    it('rejects a different operation conversation before reading acceptance', async () => {
        const f = await fixture()
        await expect(
            f.operations.collect({ ...f.c, executor: { ...f.c.executor, conversationId: randomUUID() } })
        ).rejects.toThrow('EXECUTOR_SCOPE_MISMATCH')
        expect(f.readAcceptance).not.toHaveBeenCalled()
    })
})

describe('file stage completion', () => {
    it('advances only from sealed acceptance evidence for this operation', async () => {
        const f = await fixture()
        const ref = {
            resolverRef: 'platform.file-stage-evidence@1',
            objectKey: f.c.work.operationId,
            version: '1',
            digest: 'a'.repeat(64)
        }
        f.evidence.read.mockResolvedValue({ work: f.c.work })
        const receipt = { status: 'succeeded' as const, outputs: { result: ref } }
        expect(await f.completion.evaluate(f.c, receipt)).toEqual({ status: 'accepted', evidence: [ref] })
        f.evidence.read.mockResolvedValue({ work: { ...f.c.work, operationId: randomUUID() } })
        await expect(f.completion.evaluate(f.c, receipt)).rejects.toThrow('EVIDENCE_IDENTITY_MISMATCH')
    })
    it('does not advance from a successful execution without accepted evidence', async () => {
        const f = await fixture()
        expect(await f.completion.evaluate(f.c, { status: 'succeeded', outputs: {} })).toMatchObject({
            status: 'rejected'
        })
        expect(f.evidence.read).not.toHaveBeenCalled()
    })
})
