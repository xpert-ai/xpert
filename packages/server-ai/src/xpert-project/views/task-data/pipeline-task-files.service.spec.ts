import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { ProjectTaskRuntimeReadService } from '../../runtime/project-task-runtime-read.service'
import { ProjectPipelineOperationEntity } from '../../pipeline/persistence/pipeline.entity'
import { PipelineTaskFilesService } from './pipeline-task-files.service'
import { timeline } from '../project-views'

async function fixture() {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const projectId = randomUUID(),
        taskId = randomUUID(),
        executionId = randomUUID()
    const origin = { xpertId: randomUUID(), conversationId: randomUUID() }
    const operation = {
        id: randomUUID(),
        nodeInstanceId: randomUUID(),
        instanceId: randomUUID(),
        runId: randomUUID(),
        roundId: randomUUID()
    }
    const execution = { id: executionId, taskId, sourceKey: operation.id, status: 'succeeded' }
    const detail = jest.fn().mockResolvedValue({
        id: taskId,
        controlKind: 'pipeline',
        sourceKey: operation.nodeInstanceId,
        pipelineInstanceId: operation.instanceId,
        executions: [execution]
    })
    const findOneBy = jest.fn(async (entity) =>
        entity === ProjectPipelineOperationEntity ? operation : { origin: { assistant: origin } }
    )
    const file = { viewKey: 'example__files', fileKey: 'file', targetId: 'opaque' }
    const output = { title: 'build.zip', description: 'verified', file }
    const result = {
        runId: operation.runId,
        roundId: operation.roundId,
        cards: [{ content: [{ kind: 'file-list', files: [output, output] }] }]
    }
    const execute = jest.fn().mockResolvedValue(result)
    const resource = {
        reference: { ...actor, projectId, scopeId: projectId, catalog: 'projects', source: 'platform.workspace.files' },
        fileName: output.title
    }
    const resolveViewFileResource = jest.fn().mockResolvedValue({ resource })
    const module = await Test.createTestingModule({
        providers: [
            PipelineTaskFilesService,
            { provide: DataSource, useValue: { manager: { findOneBy } } },
            { provide: QueryBus, useValue: { execute } },
            { provide: ViewExtensionService, useValue: { resolveViewFileResource } },
            { provide: ProjectTaskRuntimeReadService, useValue: { get: detail } }
        ]
    }).compile()
    const service = module.get(PipelineTaskFilesService)
    const context = { actor, projectId }
    const list = async () => service.list(context, await detail(), executionId)
    const download = (targetId: string) =>
        service.download(context, { targetId, fileKey: 'pipeline-output', purpose: 'download' })
    return {
        actor,
        projectId,
        executionId,
        taskId,
        operation,
        execution,
        detail,
        findOneBy,
        execute,
        resolveViewFileResource,
        resource,
        origin,
        file,
        list,
        download
    }
}

describe('Pipeline task files', () => {
    it('uses only the accepted operation of the selected task, with no provider address in the response', async () => {
        const f = await fixture()
        const files = await f.list()
        expect(files).toEqual([{ title: 'build.zip', description: 'verified', targetId: expect.any(String) }])
        expect(f.findOneBy).toHaveBeenCalledWith(
            ProjectPipelineOperationEntity,
            expect.objectContaining({
                state: 'accepted',
                id: f.operation.id,
                instanceId: f.operation.instanceId,
                nodeInstanceId: f.operation.nodeInstanceId,
                projectId: f.projectId,
                tenantId: f.actor.tenantId,
                organizationId: f.actor.organizationId
            })
        )
        expect(f.execute).toHaveBeenCalledWith(expect.objectContaining({ presentOperationId: f.operation.id }))
        await expect(f.download(files[0].targetId)).resolves.toEqual(f.resource)
        expect(f.execute).toHaveBeenCalledTimes(2)
        expect(f.resolveViewFileResource).toHaveBeenCalledWith(
            'agent',
            f.origin.xpertId,
            f.file.viewKey,
            { fileKey: f.file.fileKey, targetId: f.file.targetId, purpose: 'download' },
            { runtimeScope: { projectId: f.projectId, conversationId: f.origin.conversationId } }
        )
    })
    it('rejects a forged target, a changed resource or a different execution', async () => {
        const f = await fixture()
        const [{ targetId }] = await f.list()
        for (const target of [
            '../../other',
            targetId.replace(f.executionId, randomUUID()),
            targetId.replace(f.taskId, randomUUID())
        ])
            await expect(f.download(target)).rejects.toThrow()
        f.file.targetId = 'changed'
        await expect(f.download(targetId)).rejects.toThrow()
        expect(f.resolveViewFileResource).not.toHaveBeenCalled()
    })
    it('checks current task access and the final file scope again at download', async () => {
        const f = await fixture()
        const [{ targetId }] = await f.list()
        f.detail.mockRejectedValueOnce(Error('revoked'))
        await expect(f.download(targetId)).rejects.toThrow('revoked')
        expect(f.resolveViewFileResource).not.toHaveBeenCalled()
        f.resource.reference.projectId = randomUUID()
        await expect(f.download(targetId)).rejects.toThrow()
    })
    it('skips unsuccessful attempts, ordinary tasks and recursive references', async () => {
        const f = await fixture()
        f.execution.status = 'failed'
        expect(await f.list()).toEqual([])
        f.detail.mockResolvedValueOnce({ id: f.taskId, controlKind: 'ordinary', executions: [] })
        expect(await f.list()).toEqual([])
        expect(f.execute).not.toHaveBeenCalled()
        f.execution.status = 'succeeded'
        f.file.viewKey = timeline.viewKey
        expect(await f.list()).toEqual([])
    })
})
