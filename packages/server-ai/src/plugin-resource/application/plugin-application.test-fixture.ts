import { PluginApplicationService } from './plugin-application.service'
import { ApplicationAssistantModelsService } from './application-assistant-models.service'

export function withToolsets(service: PluginApplicationService) {
    Object.assign(service, {
        primaryDefaults: { resolve: jest.fn().mockResolvedValue({ selected: null }) },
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
