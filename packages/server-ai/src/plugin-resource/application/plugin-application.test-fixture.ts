import { ListAgentPluginApplicationsQuery } from '../../agent-plugin/applications/queries/list-applications.query'
import { SYSTEM_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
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

export function createService(
    contents: unknown[],
    scopeKey = SYSTEM_GLOBAL_SCOPE,
    queryBus: { execute?: (query: object) => Promise<unknown> } = {},
    marketplace: object = {}
) {
    return withToolsets(
        new PluginApplicationService(
            {} as never,
            { validate: jest.fn(), save: jest.fn() } as never,
            { findOne: jest.fn().mockResolvedValue(null) } as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {
                execute: (query: object) =>
                    query instanceof ListAgentPluginApplicationsQuery ? Promise.resolve([]) : queryBus.execute?.(query)
            } as never,
            {} as never,
            [
                {
                    name: '@acme/plugin-example-app',
                    packageName: '@acme/plugin-example-app@0.2.2',
                    scopeKey,
                    instance: {
                        meta: {
                            name: '@acme/plugin-example-app',
                            version: '0.2.2',
                            targetAppMeta: {
                                xpert: { marketplace: { ...marketplace, contents } }
                            }
                        }
                    }
                }
            ] as never
        )
    )
}
