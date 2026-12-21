import * as titles from '../notifications/pipeline-notification-title'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { CommandBus } from '@nestjs/cqrs'
import { ProjectPipelineRecoveryNotificationSource } from './pipeline-recovery-notification.source'
import { ProjectPipelineRecoveryService, type PipelineRecoveryActions } from './pipeline-recovery.service'
import { ActionNotificationSources } from '../../../user-notification/actions/action-notification.sources'
import { ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'

jest.mock('@xpert-ai/server-core', () => ({
    ResolveExecutionIdentityCommand: class {},
    runWithExecutionIdentity: async (_identity: unknown, callback: () => Promise<unknown>) => callback()
}))
jest.mock('../../entities/project.entity', () => ({ XpertProject: class XpertProject {} }))
jest.mock('../../entities/project-membership.entity', () => ({
    XpertProjectMembership: class XpertProjectMembership {}
}))
jest.mock('../persistence/pipeline.entity', () => ({
    ProjectPipelineOperationEntity: class ProjectPipelineOperationEntity {},
    ProjectPipelineInstanceEntity: class ProjectPipelineInstanceEntity {},
    ProjectPipelineRunEntity: class ProjectPipelineRunEntity {}
}))
jest.mock('../../services/project-access-runtime.service', () => ({ ProjectAccessRuntimeService: class {} }))
jest.mock('./pipeline-recovery.service', () => ({ ProjectPipelineRecoveryService: class {} }))
jest.mock('./pipeline-recovery-record', () => ({ recoveryVersion: () => 'version' }))

it('routes only authorized managers to the exact Bosi node and closes stale or completed recovery', async () => {
    const row = Object.assign(new ProjectPipelineOperationEntity(), {
        id: 'operation',
        state: 'failed',
        kind: 'operation',
        instanceId: 'pipeline',
        runId: 'run',
        roundId: 'round',
        nodeInstanceId: 'node',
        projectId: 'project',
        tenantId: 'tenant',
        organizationId: 'org',
        context: { projectId: 'project', actor: { tenantId: 'tenant', organizationId: 'org', userId: 'owner' } }
    })
    const presentation = (state: PipelineRecoveryActions['recoveryState']): PipelineRecoveryActions => ({
        operationId: row.id,
        messages: [{ en_US: 'Failure details remain visible' }],
        items: [],
        notificationLabel: { run: 'Delivery', node: 'Verify' },
        recoveryState: state
    })
    const describe = jest.fn(async (c: { actor: { userId: string } }) =>
        presentation(c.actor.userId === 'manager' ? 'available' : 'unavailable')
    )
    const members = jest.fn().mockResolvedValue([{ userId: 'manager' }, { userId: 'revoked' }])
    const inspection = jest.spyOn(titles, 'currentInspectionRun').mockResolvedValue({ title: 'Delivery' })
    const labels = jest.spyOn(titles, 'pipelineNotificationNodes').mockResolvedValue(() => 'Verify')
    const assertManage = jest.fn(async (c: { actor: { userId: string } }) => {
        if (c.actor.userId !== 'manager') throw new (await import('@nestjs/common')).ForbiddenException()
        return { role: 'manager' }
    })
    const module = await Test.createTestingModule({
        providers: [
            ProjectPipelineRecoveryNotificationSource,
            ActionNotificationSources,
            {
                provide: DataSource,
                useValue: {
                    manager: {
                        findBy: members,
                        findOneBy: async (entity: { name: string }) =>
                            entity.name === 'XpertProject'
                                ? { name: 'Project', status: 'active', ownerId: 'owner' }
                                : row
                    }
                }
            },
            { provide: CommandBus, useValue: { execute: async () => ({}) } },
            { provide: ProjectPipelineRecoveryService, useValue: { describe } },
            { provide: ProjectAccessRuntimeService, useValue: { assertManage } }
        ]
    }).compile()
    const source = module.get(ProjectPipelineRecoveryNotificationSource)
    try {
        expect(await source.describe(row)).toMatchObject({
            recipientIds: ['manager'],
            presentation: {
                state: 'pending',
                title: 'Delivery · Verify · 流程执行失败，可手动恢复 / Pipeline recovery available',
                workbench: { target: 'project.pipelines', pipelineNodeId: 'node', pipelineInstanceId: 'pipeline' }
            }
        })
        expect(members.mock.calls[0][1]).toMatchObject({ role: 'manager', projectId: 'project' })
        describe.mockClear()
        await expect(
            source.resolve({ tenantId: 'tenant', userId: 'manager' }, source.reference(row))
        ).resolves.toMatchObject({ state: 'pending' })
        expect(describe).toHaveBeenCalledTimes(1)
        expect(await source.resolve({ tenantId: 'tenant', userId: 'owner' }, source.reference(row))).toBeNull()
        expect(
            await source.resolve(
                { tenantId: 'tenant', userId: 'manager' },
                { ...source.reference(row), version: 'old' }
            )
        ).toBeNull()
        const unavailable = new Error('PIPELINE_ADAPTER_UNAVAILABLE')
        describe.mockRejectedValue(unavailable)
        expect(await source.resolve({ tenantId: 'tenant', userId: 'manager' }, source.reference(row))).toBeNull()
        // Workers must defer the source instead of closing its durable pending notification.
        await expect(source.describe(row)).rejects.toBe(unavailable)
        describe.mockRejectedValue(new Error('unexpected failure'))
        await expect(source.resolve({ tenantId: 'tenant', userId: 'manager' }, source.reference(row))).rejects.toThrow(
            'unexpected failure'
        )
        describe.mockImplementation(async (c) =>
            presentation(c.actor.userId === 'manager' ? 'checking' : 'unavailable')
        )
        expect(await source.resolve({ tenantId: 'tenant', userId: 'manager' }, source.reference(row))).toMatchObject({
            state: 'pending'
        })
        row.state = 'accepted'
        expect(await source.describe(row)).toBeNull()
        row.state = 'failed'
        // Informational messages are not an actionable recovery state.
        describe.mockResolvedValue(presentation('unavailable'))
        expect(await source.describe(row)).toBeNull()
        row.state = 'unknown'
        expect(await source.describe(row)).toMatchObject({
            recipientIds: ['manager'],
            presentation: { state: 'pending', title: expect.stringContaining('执行结果待检查') }
        })
        expect(labels).not.toHaveBeenCalled()
        await expect(
            source.resolve({ tenantId: 'tenant', userId: 'revoked' }, source.reference(row))
        ).resolves.toBeNull()
        expect(labels).not.toHaveBeenCalled()
        await expect(
            source.resolve({ tenantId: 'tenant', userId: 'manager' }, source.reference(row))
        ).resolves.toMatchObject({
            title: 'Delivery · Verify · 执行结果待检查 / Execution outcome requires inspection'
        })
        expect(labels).toHaveBeenCalledTimes(1)
        inspection.mockResolvedValue(undefined)
        expect(await source.describe(row)).toBeNull()
    } finally {
        jest.restoreAllMocks()
        await module.close()
    }
})
