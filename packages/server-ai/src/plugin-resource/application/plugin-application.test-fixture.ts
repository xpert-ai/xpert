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
        applicationSetup: { resetRemovedWorkspace: jest.fn() },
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
