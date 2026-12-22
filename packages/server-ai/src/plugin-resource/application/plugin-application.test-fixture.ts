import { DataSource, EntityManager } from 'typeorm'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { ApplicationAssistantModelsService } from './application-assistant-models.service'
import { PluginApplicationService } from './plugin-application.service'

export function withToolsets(service: PluginApplicationService) {
    Object.assign(service, {
        assistantModels: new ApplicationAssistantModelsService(
            service['xpertRepo'],
            service['workspaceRepo'],
            { getTemplateModelSetup: jest.fn().mockResolvedValue({ requiresModel: false }) } as never,
            service['assistantSuites'],
            service['queryBus']
        ),
        initializationLocks: { run: async (_key: string, action: () => Promise<unknown>) => action() },
        applicationAccess: {
            assertMembership: jest.fn().mockResolvedValue(undefined),
            assertCanInitialize: jest.fn().mockResolvedValue(undefined)
        },
        applicationToolsets: {
            preflight: jest.fn().mockResolvedValue([]),
            prepare: jest.fn().mockResolvedValue([]),
            ensure: jest.fn().mockResolvedValue(undefined),
            rollback: jest.fn().mockResolvedValue(undefined),
            healthy: jest.fn().mockResolvedValue(true)
        }
    })
    return service
}

export function removedWorkspaceManager(row: PluginApplicationInstallation) {
    const manager = new DataSource({ type: 'postgres' }).manager
    Object.assign(manager, {
        transaction: async <T>(run: (transaction: EntityManager) => Promise<T>) => run(manager)
    })
    jest.spyOn(manager, 'findOne').mockResolvedValue(row)
    jest.spyOn(manager.getRepository(XpertWorkspace), 'findOne').mockResolvedValue(null)
    jest.spyOn(manager.getRepository(PluginApplicationInstallation), 'update').mockResolvedValue({
        affected: 1,
        raw: [],
        generatedMaps: []
    })
    jest.spyOn(manager, 'update').mockResolvedValue({ affected: 1, raw: [], generatedMaps: [] })
    return manager
}
