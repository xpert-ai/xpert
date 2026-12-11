jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import { ArtifactsService } from '../../artifacts/artifacts.service'
import { ProjectTaskFileDeliveryService } from './project-task-file-delivery.service'
import { XpertProjectTask } from '../entities/project-task.entity'
import { EntityManager, type DataSource, Repository } from 'typeorm'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import type { ProjectTaskDecisionInput } from '@xpert-ai/contracts'

async function fixture() {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const task: XpertProjectTask = Object.assign(new XpertProjectTask(), {
        id: randomUUID(),
        projectId: randomUUID(),
        fileDelivery: { version: 1, operationId: randomUUID(), files: ['implement.md'], requireExecutionReview: false }
    })
    const input: ProjectTaskDecisionInput = {
        taskId: task.id,
        requestId: randomUUID(),
        expectedRevision: 1,
        implementationExecutionId: randomUUID(),
        specificationDigest: 'a'.repeat(64),
        outcome: 'accept',
        rationale: 'Verified',
        checks: [],
        evidence: [{ type: 'artifact', artifactId: randomUUID(), versionId: randomUUID() }]
    }
    const read = jest.fn(async () => ({ artifact: { ...actor, projectId: task.projectId }, fileName: 'implement.md' }))
    const module = await Test.createTestingModule({
        providers: [
            ProjectTaskFileDeliveryService,
            { provide: ArtifactsService, useValue: { readArtifactVersion: read } }
        ]
    }).compile()
    const manager = new EntityManager({} as DataSource)
    const repository = new Repository(XpertProjectTaskExecution, manager)
    jest.spyOn(repository, 'findOneBy').mockResolvedValue(null)
    jest.spyOn(manager, 'getRepository').mockReturnValue(repository)
    const validate = () => module.get(ProjectTaskFileDeliveryService).validate(task, input, actor, manager)
    return { task, input, read, validate }
}
it('requires readable exact immutable versions before acceptance', async () => {
    const f = await fixture()
    await f.validate()
    expect(f.read).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'copy' }), expect.anything())
})
it.each(['none', 'missing', 'scope', 'duplicate', 'unavailable', 'review'] as const)(
    'rejects %s without accepting',
    async (kind) => {
        const f = await fixture()
        if (kind === 'none') f.input.evidence = []
        if (kind === 'missing') f.task.fileDelivery.files = ['verify.md']
        if (kind === 'scope')
            f.read.mockResolvedValue({
                artifact: {
                    tenantId: randomUUID(),
                    organizationId: randomUUID(),
                    userId: randomUUID(),
                    projectId: randomUUID()
                },
                fileName: 'implement.md'
            })
        if (kind === 'duplicate') f.input.evidence.push(f.input.evidence[0])
        if (kind === 'unavailable') f.read.mockRejectedValue(Error('missing immutable version'))
        if (kind === 'review') f.task.fileDelivery.requireExecutionReview = true
        await expect(f.validate()).rejects.toMatchObject({ response: { applied: false } })
    }
)
it('does not require artifacts for ordinary tasks or rework', async () => {
    const f = await fixture()
    f.input.outcome = 'rework'
    await f.validate()
    f.input.outcome = 'accept'
    f.task.fileDelivery = null
    await f.validate()
    expect(f.read).not.toHaveBeenCalled()
})
