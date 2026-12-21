import { ProjectPluginRead } from '../../../agent-plugin/catalog/project-plugin-read'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { QueryBus } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import { ProjectPipelineContributionRegistry } from '@xpert-ai/plugin-sdk'
import { projectPipelineConfigurationSchema } from '@xpert-ai/contracts'
import { XpertProject } from '../../entities/project.entity'
import { XpertProjectTypeService } from '../../services/project-type.service'
import { participantsFixture } from '../queries/participants.fixture'
import { ProjectPipelineRunEntity, ProjectPipelineNodeEntity } from '../persistence/pipeline.entity'
import { ProjectPipelineAppointmentsService } from './pipeline-appointments.service'

async function fixture() {
    const { input, assistantId, context } = participantsFixture()
    const installationId = randomUUID()
    const source = { kind: 'plugin', pluginName: 'example', scopeKey: context.actor.organizationId }
    const config = projectPipelineConfigurationSchema.parse({
        schemaVersion: 1,
        template: input.definition,
        binding: {
            ...input.binding,
            templateRef: 'participants@1.0.0',
            limits: { maxConcurrentExecutions: 1, maxTechnicalAttemptsPerNode: 1 }
        }
    })
    const writer = config.binding.executorBindings.writer
    if (writer.kind !== 'assistant') throw new Error('Missing test slot')
    const current = { xpertId: assistantId, appointmentId: writer.appointmentId, installationId, roleKey: 'author' }
    const execute = jest.fn().mockResolvedValue([current])
    const manager = {
        findOneByOrFail: jest.fn(async (type) =>
            type === ProjectPipelineRunEntity
                ? { definitionId: randomUUID(), bindingSnapshot: config.binding }
                : type === ProjectPipelineNodeEntity
                  ? { nodeKey: 'author' }
                  : { definition: config.template }
        )
    }
    const module = await Test.createTestingModule({
        providers: [
            ProjectPipelineAppointmentsService,
            {
                provide: getRepositoryToken(XpertProject),
                useValue: {
                    manager,
                    findOne: jest.fn().mockResolvedValue({
                        ...input.definition.projectTypes[0],
                        applicationInstallationId: installationId
                    })
                }
            },
            {
                provide: ProjectPipelineContributionRegistry,
                useValue: { listForActor: () => [{ configurations: [config] }], getSource: () => source }
            },
            {
                provide: XpertProjectTypeService,
                useValue: {
                    resolve: async () => ({
                        pluginName: 'example',
                        appName: 'ledger',
                        scopeKey: context.actor.organizationId
                    })
                }
            },
            { provide: QueryBus, useValue: { execute } }
        ]
    }).compile()
    return {
        module,
        service: module.get(ProjectPipelineAppointmentsService),
        config,
        context,
        current,
        source,
        execute,
        writer
    }
}

describe('Project Assistant appointments', () => {
    it('shares the project, type and appointments only within one listing while checking each template', async () => {
        const { module, service, context, current, execute, config, source } = await fixture()
        try {
            jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(context.actor.tenantId)
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(context.actor.organizationId)
            const read = { context, plugins: new ProjectPluginRead() }
            const types = jest.spyOn(module.get(XpertProjectTypeService), 'resolve')
            const projects = module.get(getRepositoryToken(XpertProject))
            execute.mockResolvedValueOnce([
                current,
                { ...current, roleKey: 'unrelated' },
                { ...current, installationId: randomUUID() }
            ])
            await expect(service.eligible(context, config, read)).resolves.toEqual([current])
            await expect(service.eligible(context, config, read)).resolves.toEqual([current])
            const other = structuredClone(config)
            other.binding.templateRef = 'other@1.0.0'
            other.template.key = 'other'
            await expect(service.eligible(context, other, read)).resolves.toEqual([])
            await expect(service.eligible({ ...context, projectId: randomUUID() }, config, read)).rejects.toThrow()
            expect(projects.findOne).toHaveBeenCalledTimes(1)
            expect(types).toHaveBeenCalledTimes(1)
            expect(execute).toHaveBeenCalledTimes(1)
            execute.mockResolvedValue([])
            await expect(
                service.eligible(context, config, { context, plugins: new ProjectPluginRead() })
            ).resolves.toEqual([])
            expect(execute).toHaveBeenCalledTimes(2)
            expect(types).toHaveBeenCalledTimes(2)
            source.pluginName = 'different-provider'
            await expect(service.eligible(context, config, read)).resolves.toEqual([])
        } finally {
            jest.restoreAllMocks()
            await module.close()
        }
    })

    it('rechecks the persisted slot after dismissal, reappointment and changes of role, app or Assistant', async () => {
        const { module, service, context, current, execute } = await fixture()
        try {
            const work = { runId: randomUUID(), nodeInstanceId: randomUUID(), roundId: randomUUID() }
            await expect(service.assertOperation(context, work, current.xpertId)).resolves.toBeUndefined()
            await expect(service.assertOperation(context, work, randomUUID())).rejects.toThrow()
            for (const rows of [
                [],
                [{ ...current, appointmentId: randomUUID() }],
                [{ ...current, roleKey: 'other' }],
                [{ ...current, installationId: randomUUID() }],
                [{ ...current, xpertId: randomUUID() }]
            ]) {
                execute.mockResolvedValueOnce(rows)
                await expect(service.assertOperation(context, work, current.xpertId)).rejects.toThrow()
            }
        } finally {
            await module.close()
        }
    })
    it('does not authorize unselected templates or use another plugin to supply the definition', async () => {
        const { module, service, context, config, writer, source } = await fixture()
        try {
            await expect(service.assertCurrent(context, config)).resolves.toBeUndefined()
            source.pluginName = 'different'
            await expect(service.eligible(context, config)).resolves.toEqual([])
            source.pluginName = 'example'
            writer.appointmentId = null
            writer.selectionKey = null
            await expect(service.assertCurrent(context, config)).rejects.toThrow()
        } finally {
            await module.close()
        }
    })
})
