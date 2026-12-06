jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile, symlink, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import type { AgentInvocation, AgentInvocationScope } from '@xpert-ai/plugin-sdk'
import { XpertProject } from '../entities/project.entity'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import { VOLUME_CLIENT, VolumeHandle } from '../../shared/volume/volume'
import { ProjectTaskReportFilesService } from './project-task-report-files.service'
import {
    projectTaskImplementationResult,
    projectTaskReportFile,
    projectTaskReportPath,
    projectTaskReportOrigin
} from './project-task-report-file'
import { projectTaskReworkPrompt, projectTaskPriorReviewPrompt } from './project-task-feedback-prompt'

async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'project-report-files-'))
    const scope: AgentInvocationScope = {
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        userId: randomUUID(),
        projectId: randomUUID(),
        workspaceId: randomUUID(),
        conversationId: randomUUID(),
        parentExecutionId: randomUUID(),
        callerAgentKey: 'main'
    }
    const projectOwner = randomUUID()
    const report = '# Full review\n![screenshot](data:image/png;base64,' + 'a'.repeat(3 * 1024 * 1024) + ')\n中文结论'
    const invocation: AgentInvocation = {
        id: randomUUID(),
        revision: 4,
        scope,
        status: 'succeeded',
        result: { text: report },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        request: {
            callId: 'review',
            input: { prompt: 'Review' },
            target: {
                bindingId: randomUUID(),
                provider: 'test',
                reference: 'review',
                revision: '1',
                configuration: {}
            },
            dispatch: {
                version: 1,
                requestId: randomUUID(),
                sourceMessageId: 'review',
                replyTo: {
                    type: 'project_agent',
                    projectId: scope.projectId,
                    agentKey: 'general_agent',
                    conversationId: scope.conversationId,
                    threadId: 'thread'
                },
                projectTask: {
                    projectId: scope.projectId,
                    projectTaskId: randomUUID(),
                    taskExecutionId: randomUUID(),
                    purpose: {
                        type: 'review',
                        implementationExecutionId: randomUUID(),
                        implementationInvocationId: randomUUID(),
                        specificationDigest: 'a'.repeat(64),
                        evidence: []
                    }
                }
            }
        }
    }
    const projects = {
        findOneBy: jest.fn(async () => ({
            id: scope.projectId,
            tenantId: scope.tenantId,
            ownerId: projectOwner,
            status: 'active'
        }))
    }
    const records = { findOneBy: jest.fn(async () => ({ invocation })) }
    const volume = new VolumeHandle(
        { catalog: 'projects', tenantId: scope.tenantId, projectId: scope.projectId },
        root,
        root,
        ''
    )
    const volumes = { resolve: jest.fn(() => volume) }
    const module = await Test.createTestingModule({
        providers: [
            ProjectTaskReportFilesService,
            { provide: VOLUME_CLIENT, useValue: volumes },
            {
                provide: DataSource,
                useValue: {
                    getRepository: (entity: unknown) => {
                        if (entity === XpertProject) return projects
                        if (entity === AgentInvocationEntity) return records
                        throw new Error('Unexpected entity')
                    }
                }
            }
        ]
    }).compile()
    const file = projectTaskReportFile('review_report', invocation.id, invocation.revision, report)
    return {
        root,
        scope,
        projectOwner,
        invocation,
        records,
        projects,
        volumes,
        file,
        report,
        service: module.get(ProjectTaskReportFilesService),
        cleanup: async () => {
            await module.close()
            await rm(root, { recursive: true, force: true })
        }
    }
}

describe('Project evidence file handoff', () => {
    let f: Awaited<ReturnType<typeof fixture>>
    beforeEach(async () => {
        f = await fixture()
    })
    afterEach(async () => {
        await f.cleanup()
    })

    it('keeps a 3 MiB report intact while both downstream prompts contain only file references', async () => {
        await f.service.prepare(f.scope, [f.file])
        const path = join(f.root, projectTaskReportPath(f.file))
        expect(await readFile(path, 'utf8')).toBe(f.report)
        const context = {
            reviewExecutionId: randomUUID(),
            invocationId: f.invocation.id,
            revision: f.invocation.revision,
            report: f.report,
            reportDigest: f.file.sha256,
            decision: 'rework',
            feedback: 'Fix the demonstrated issue'
        }
        for (const prompt of [
            projectTaskReworkPrompt(context, f.file),
            projectTaskPriorReviewPrompt(context, f.file)
        ]) {
            expect(Buffer.byteLength(prompt)).toBeLessThan(4096)
            expect(prompt).toContain(projectTaskReportPath(f.file))
            expect(prompt).toContain(f.file.sha256)
            expect(prompt).not.toContain('data:image')
            expect(prompt).toContain(context.feedback)
        }
        expect(f.volumes.resolve).toHaveBeenCalledWith(expect.objectContaining({ userId: f.projectOwner }))
        expect(f.records.findOneBy).toHaveBeenCalledWith({
            id: f.invocation.id,
            tenantId: f.scope.tenantId,
            organizationId: f.scope.organizationId,
            ownerId: f.scope.userId
        })
        await f.service.prepare(f.scope, [f.file])
        expect(await readFile(path, 'utf8')).toBe(f.report)
    })

    it.each(['revision', 'result', 'project', 'status'] as const)(
        'rejects source %s drift before publishing',
        async (field) => {
            if (field === 'revision') f.invocation.revision++
            if (field === 'result') f.invocation.result.text = 'Changed result'
            if (field === 'project') f.invocation.scope = { ...f.scope, projectId: randomUUID() }
            if (field === 'status') f.invocation.status = 'running'
            await expect(f.service.prepare(f.scope, [f.file])).rejects.toThrow()
            await expect(readFile(join(f.root, projectTaskReportPath(f.file)))).rejects.toMatchObject({
                code: 'ENOENT'
            })
        }
    )

    it.each(['changed', 'symlink', 'hardlink'] as const)(
        'refuses an existing %s file without overwriting it',
        async (kind) => {
            await f.service.prepare(f.scope, [f.file])
            const path = join(f.root, projectTaskReportPath(f.file))
            const original = join(f.root, 'preserved.md')
            await writeFile(original, f.report)
            await rm(path)
            if (kind === 'changed') await writeFile(path, 'tampered')
            if (kind === 'symlink') await symlink(original, path)
            if (kind === 'hardlink') await link(original, path)
            await expect(f.service.prepare(f.scope, [f.file])).rejects.toThrow()
            expect(await readFile(original, 'utf8')).toBe(f.report)
            expect(await readFile(path, 'utf8')).toBe(kind === 'changed' ? 'tampered' : f.report)
        }
    )

    it('preserves the entire implementation result with a hash independent of JSONB key order', async () => {
        f.invocation.request.dispatch.projectTask.purpose = { type: 'implementation' }
        const text = projectTaskImplementationResult({ text: f.report, data: { b: 2, a: 'check' } })
        f.invocation.result = { data: { a: 'check', b: 2 }, text: f.report }
        const file = projectTaskReportFile('implementation_result', f.invocation.id, f.invocation.revision, text)
        await f.service.prepare(f.scope, [file])
        expect(JSON.parse(await readFile(join(f.root, projectTaskReportPath(file)), 'utf8'))).toEqual(
            f.invocation.result
        )
    })

    it('rejects a persisted path traversal before accessing a volume', async () => {
        await expect(f.service.prepare(f.scope, [{ ...f.file, invocationId: '../other-project' }])).rejects.toThrow()
        expect(f.records.findOneBy).not.toHaveBeenCalled()
    })

    it('keeps the original report path for relative assets without copying its body into metadata', () => {
        f.invocation.result.report = { status: 'completed', path: 'output/review.md', sha256: f.file.sha256 }
        const origin = projectTaskReportOrigin(f.invocation)
        expect(origin).toEqual({ reportPath: 'output/review.md' })
        const file = projectTaskReportFile('review_report', f.invocation.id, f.invocation.revision, f.report, origin)
        expect(JSON.stringify(file)).toContain('output/review.md')
        expect(JSON.stringify(file)).not.toContain('data:image')
    })
})
