import {
    AGENT_WORKBENCH_SLOT,
    WORKBENCH_NAVIGATION_OPEN_COMMAND,
    type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { WORKSPACE_SKILLS_MANAGEMENT_FEATURE } from '../../../skill-package/plugins/workspace-skills-management'
import { WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE } from '../../../xpert-toolset/plugins/workspace-toolsets-management'
import { WORKSPACE_XPERTS_MANAGEMENT_FEATURE } from '../../../xpert/plugins/workspace-xperts-management'
import { WORKSPACE_DATABASES_MANAGEMENT_FEATURE } from '../../../xpert-table/plugins/workspace-databases-management'
import { WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE } from '../../../environment/plugins/workspace-environments-management'
import { WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE } from '../../../knowledgebase/plugins/workspace-knowledgebases-management'
import { WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE } from '../../../connector/plugins/workspace-connectors-management'
import { WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE } from './workspace-management-feature'
import { WorkspaceManagementWorkbenchViewProvider } from './workspace-management-workbench-view.provider'

const context: XpertResolvedViewHostContext = {
    hostType: 'agent',
    hostId: 'assistant-1',
    tenantId: 'tenant-1',
    organizationId: 'org-1',
    userId: 'user-1',
    workspaceId: 'workspace-1',
    slots: [{ key: AGENT_WORKBENCH_SLOT, mode: 'sections' }],
    capabilities: { features: [WORKSPACE_SKILLS_MANAGEMENT_FEATURE] }
}

describe('WorkspaceManagementWorkbenchViewProvider', () => {
    it('declares one unified workbench view when Skills management is enabled', () => {
        const provider = new WorkspaceManagementWorkbenchViewProvider({} as never, {} as never)
        const [manifest] = provider.getViewManifests(context, AGENT_WORKBENCH_SLOT)

        expect(manifest).toMatchObject({
            key: 'workspace-management-workbench',
            activation: { requiredFeatures: [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE] },
            view: { component: { entry: 'workspace-management-workbench' } }
        })
        expect(manifest.clientCommands).toEqual(
            expect.arrayContaining([expect.objectContaining({ key: WORKBENCH_NAVIGATION_OPEN_COMMAND })])
        )
        expect(provider.getViewManifests({ ...context, capabilities: { features: [] } }, AGENT_WORKBENCH_SLOT)).toEqual(
            []
        )
        expect(
            provider.getViewManifests(
                { ...context, capabilities: { features: [WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE] } },
                AGENT_WORKBENCH_SLOT
            )
        ).toHaveLength(1)
        expect(manifest.actions).toEqual(
            expect.arrayContaining([expect.objectContaining({ key: 'apply-mcp-binding' })])
        )
    })

    it('routes Skills catalog and management operations through the existing bounded service', async () => {
        const management = {
            catalog: jest.fn().mockResolvedValue({ status: 'ok', resource: 'catalog' }),
            inspect: jest.fn().mockResolvedValue({ status: 'ok', resource: 'inspect' }),
            readFile: jest.fn().mockResolvedValue({ status: 'ok', resource: 'read' }),
            installPreview: jest.fn().mockResolvedValue({ status: 'ok', resource: 'preview' })
        }
        const resolver = { listAvailableTargets: jest.fn().mockResolvedValue([]) }
        const provider = new WorkspaceManagementWorkbenchViewProvider(management as never, resolver as never)
        const projectId = '11111111-1111-4111-8111-111111111111'
        const skillId = '22222222-2222-4222-8222-222222222222'

        await provider.getViewData(context, 'workspace-management-workbench', {
            search: 'docs',
            page: 2,
            pageSize: 10,
            parameters: { resource: 'skills', projectId }
        } as never)
        await provider.getViewData(context, 'workspace-management-workbench', {
            parameters: { resource: 'skills', operation: 'inspect', projectId, skillId }
        } as never)
        await provider.getViewData(context, 'workspace-management-workbench', {
            parameters: { resource: 'skills', operation: 'read', projectId, skillId, path: 'SKILL.md' }
        } as never)
        await provider.getViewData(context, 'workspace-management-workbench', {
            parameters: { resource: 'skills', operation: 'install-preview', projectId, indexId: 'index-1' }
        } as never)

        expect(management.catalog).toHaveBeenCalledWith(projectId, { projectId, search: 'docs', page: 2, pageSize: 10 })
        expect(management.inspect).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ skillRef: { id: skillId } })
        )
        expect(management.readFile).toHaveBeenCalledWith(projectId, expect.objectContaining({ path: 'SKILL.md' }))
        expect(management.installPreview).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ indexId: 'index-1' })
        )
    })

    it('returns current runtime Project with target bindings', async () => {
        const resolver = { listAvailableTargets: jest.fn().mockResolvedValue([{ projectId: 'project-1' }]) }
        const provider = new WorkspaceManagementWorkbenchViewProvider({} as never, resolver as never)
        const result = await provider.getViewData(
            { ...context, runtimeScope: { projectId: 'project-1', conversationId: null } } as never,
            'workspace-management-workbench',
            { parameters: { operation: 'targets' } } as never
        )
        expect(result).toEqual(
            expect.objectContaining({
                item: expect.objectContaining({ currentProjectId: 'project-1', targets: [{ projectId: 'project-1' }] })
            })
        )
    })

    it('routes Toolsets catalog, inspect, capabilities, and binding preview through the unified workbench', async () => {
        const management = {
            catalog: jest.fn().mockResolvedValue({ status: 'ok', resource: 'catalog' }),
            inspect: jest.fn().mockResolvedValue({ status: 'ok', resource: 'inspect' }),
            mcpCapabilities: jest.fn().mockResolvedValue({ status: 'ok', resource: 'capabilities' }),
            bindingPreview: jest.fn().mockResolvedValue({ status: 'ok', resource: 'preview' }),
            bindingApply: jest.fn().mockResolvedValue({ status: 'ok', outcome: 'applied' })
        }
        const resolver = { listAvailableTargets: jest.fn().mockResolvedValue([]) }
        const provider = new WorkspaceManagementWorkbenchViewProvider(
            {} as never,
            resolver as never,
            management as never
        )
        const toolsetsContext = {
            ...context,
            capabilities: { features: [WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE] }
        }
        const projectId = '11111111-1111-4111-8111-111111111111'
        const toolsetId = '22222222-2222-4222-8222-222222222222'

        await provider.getViewData(toolsetsContext, 'workspace-management-workbench', {
            search: 'mcp',
            page: 1,
            pageSize: 10,
            parameters: { resource: 'toolsets', projectId, category: 'mcp' }
        } as never)
        await provider.getViewData(toolsetsContext, 'workspace-management-workbench', {
            parameters: { resource: 'toolsets', operation: 'inspect', projectId, toolsetId }
        } as never)
        await provider.getViewData(toolsetsContext, 'workspace-management-workbench', {
            parameters: { resource: 'toolsets', operation: 'capabilities', projectId, toolsetId }
        } as never)
        await provider.getViewData(toolsetsContext, 'workspace-management-workbench', {
            parameters: { resource: 'toolsets', operation: 'binding-preview', projectId, toolsetId }
        } as never)

        expect(management.catalog).toHaveBeenCalledWith(projectId, {
            projectId,
            category: 'mcp',
            search: 'mcp',
            page: 1,
            pageSize: 10
        })
        expect(management.inspect).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ toolsetRef: { id: toolsetId } })
        )
        expect(management.mcpCapabilities).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ toolsetRef: { id: toolsetId } })
        )
        expect(management.bindingPreview).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ toolsetRef: { id: toolsetId } })
        )
    })

    it('routes a confirmed MCP binding action through the unified workbench', async () => {
        const management = { bindingApply: jest.fn().mockResolvedValue({ status: 'ok', outcome: 'applied' }) }
        const provider = new WorkspaceManagementWorkbenchViewProvider({} as never, {} as never, management as never)
        const toolsetsContext = {
            ...context,
            capabilities: { features: [WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE] }
        }
        await expect(
            provider.executeViewAction(toolsetsContext, 'workspace-management-workbench', 'apply-mcp-binding', {
                input: {
                    projectId: '11111111-1111-4111-8111-111111111111',
                    toolsetRef: { id: '22222222-2222-4222-8222-222222222222' },
                    assistantId: '33333333-3333-4333-8333-333333333333',
                    enabled: null,
                    expectedRevision: 'r1',
                    confirmed: true
                }
            })
        ).resolves.toMatchObject({ success: true, refresh: true })
        expect(management.bindingApply).toHaveBeenCalledWith(
            '11111111-1111-4111-8111-111111111111',
            expect.objectContaining({ assistantId: '33333333-3333-4333-8333-333333333333', confirmed: true })
        )
    })

    it('does not expose a resource operation when its management capability is disabled', async () => {
        const management = {
            catalog: jest.fn(),
            inspect: jest.fn(),
            mcpCapabilities: jest.fn(),
            bindingPreview: jest.fn(),
            bindingApply: jest.fn()
        }
        const provider = new WorkspaceManagementWorkbenchViewProvider({} as never, {} as never, management as never)

        await expect(
            provider.getViewData(context, 'workspace-management-workbench', {
                parameters: { resource: 'toolsets' }
            } as never)
        ).rejects.toThrow('Workspace toolsets management is not enabled')
        expect(management.catalog).not.toHaveBeenCalled()
    })

    it('routes all remaining resource queries through their bounded services', async () => {
        const xperts = {
            catalog: jest.fn().mockResolvedValue({ status: 'ok', resource: 'xperts-catalog' }),
            inspect: jest.fn().mockResolvedValue({ status: 'ok', resource: 'xperts-inspect' }),
            diff: jest.fn().mockResolvedValue({ status: 'ok', resource: 'xperts-diff' })
        }
        const databases = {
            catalog: jest.fn().mockResolvedValue({ status: 'ok', resource: 'databases-catalog' }),
            schemas: jest.fn().mockResolvedValue({ status: 'ok', resource: 'schemas' }),
            tables: jest.fn().mockResolvedValue({ status: 'ok', resource: 'tables' }),
            health: jest.fn().mockResolvedValue({ status: 'ok', resource: 'database-health' })
        }
        const environments = {
            catalog: jest.fn().mockResolvedValue({ status: 'ok', resource: 'env-catalog' }),
            inspect: jest.fn().mockResolvedValue({ status: 'ok', resource: 'env-inspect' }),
            default: jest.fn().mockResolvedValue({ status: 'ok', resource: 'env-default' })
        }
        const knowledgebases = {
            catalog: jest.fn().mockResolvedValue({ status: 'ok', resource: 'knowledgebases-catalog' }),
            documentsStatus: jest.fn().mockResolvedValue({ status: 'ok', resource: 'documents' }),
            indexStatus: jest.fn().mockResolvedValue({ status: 'ok', resource: 'index' })
        }
        const connectors = {
            catalog: jest.fn().mockResolvedValue({ status: 'ok', resource: 'connectors-catalog' }),
            inspect: jest.fn().mockResolvedValue({ status: 'ok', resource: 'connector-inspect' }),
            health: jest.fn().mockResolvedValue({ status: 'ok', resource: 'connector-health' }),
            pluginResourcesCatalog: jest.fn().mockResolvedValue({ status: 'ok', resource: 'plugin-resources' })
        }
        const resolver = { listAvailableTargets: jest.fn().mockResolvedValue([]) }
        const provider = new WorkspaceManagementWorkbenchViewProvider(
            {} as never,
            resolver as never,
            undefined,
            xperts as never,
            databases as never,
            environments as never,
            knowledgebases as never,
            connectors as never
        )
        const projectId = '11111111-1111-4111-8111-111111111111'
        const databaseId = '22222222-2222-4222-8222-222222222222'
        const environmentId = '33333333-3333-4333-8333-333333333333'
        const knowledgebaseId = '44444444-4444-4444-8444-444444444444'
        const connectorId = '55555555-5555-4555-8555-555555555555'
        const allFeatures = [
            WORKSPACE_XPERTS_MANAGEMENT_FEATURE,
            WORKSPACE_DATABASES_MANAGEMENT_FEATURE,
            WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE,
            WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE,
            WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE
        ]
        const allContext = { ...context, capabilities: { features: allFeatures } } as never

        await provider.getViewData(allContext, 'workspace-management-workbench', {
            search: 'sales',
            page: 2,
            pageSize: 10,
            parameters: { resource: 'xperts', projectId }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: {
                resource: 'xperts',
                operation: 'inspect',
                projectId,
                xpertId: 'assistant-1',
                expectedRevision: 'r1'
            }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: {
                resource: 'xperts',
                operation: 'diff',
                projectId,
                xpertId: 'assistant-1',
                expectedRevision: 'r1',
                maxChanges: 10
            }
        } as never)

        await provider.getViewData(allContext, 'workspace-management-workbench', {
            search: 'orders',
            page: 2,
            pageSize: 10,
            parameters: { resource: 'databases', projectId }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: { resource: 'databases', operation: 'schemas', projectId, databaseId, expectedRevision: 'r2' }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            search: 'customer',
            page: 2,
            pageSize: 10,
            parameters: {
                resource: 'databases',
                operation: 'tables',
                projectId,
                databaseId,
                schema: 'public',
                expectedRevision: 'r2'
            }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: { resource: 'databases', operation: 'health', projectId, databaseId }
        } as never)

        await provider.getViewData(allContext, 'workspace-management-workbench', {
            search: 'prod',
            page: 2,
            pageSize: 10,
            parameters: { resource: 'env', projectId }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: { resource: 'env', operation: 'inspect', projectId, environmentId, expectedRevision: 'r3' }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: { resource: 'env', operation: 'default', projectId, expectedRevision: 'r3' }
        } as never)

        await provider.getViewData(allContext, 'workspace-management-workbench', {
            search: 'docs',
            page: 2,
            pageSize: 10,
            parameters: { resource: 'knowledgebases', projectId }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            search: 'guide',
            page: 2,
            pageSize: 10,
            parameters: {
                resource: 'knowledgebases',
                operation: 'documents',
                projectId,
                knowledgebaseId,
                status: 'finish',
                expectedRevision: 'r4'
            }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: {
                resource: 'knowledgebases',
                operation: 'index_status',
                projectId,
                knowledgebaseId,
                expectedRevision: 'r4'
            }
        } as never)

        await provider.getViewData(allContext, 'workspace-management-workbench', {
            search: 'slack',
            page: 2,
            pageSize: 10,
            parameters: { resource: 'connectors', projectId }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: { resource: 'connectors', operation: 'inspect', projectId, connectorId, expectedRevision: 'r5' }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            parameters: { resource: 'connectors', operation: 'health', projectId, connectorId, expectedRevision: 'r5' }
        } as never)
        await provider.getViewData(allContext, 'workspace-management-workbench', {
            search: 'component',
            page: 2,
            pageSize: 10,
            parameters: {
                resource: 'connectors',
                operation: 'resources',
                projectId,
                pluginName: '@xpert/example',
                target: 'workspace'
            }
        } as never)

        expect(xperts.catalog).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ search: 'sales', page: 2, pageSize: 10 })
        )
        expect(xperts.inspect).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ assistantRef: { id: 'assistant-1' }, expectedRevision: 'r1' })
        )
        expect(xperts.diff).toHaveBeenCalledWith(projectId, expect.objectContaining({ maxChanges: 10 }))
        expect(databases.catalog).toHaveBeenCalledWith(projectId, expect.objectContaining({ search: 'orders' }))
        expect(databases.schemas).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ databaseRef: { id: databaseId }, expectedRevision: 'r2' })
        )
        expect(databases.tables).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ schema: 'public', search: 'customer' })
        )
        expect(databases.health).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ databaseRef: { id: databaseId } })
        )
        expect(environments.catalog).toHaveBeenCalledWith(projectId, expect.objectContaining({ search: 'prod' }))
        expect(environments.inspect).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ environmentRef: { id: environmentId }, expectedRevision: 'r3' })
        )
        expect(environments.default).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ expectedRevision: 'r3' })
        )
        expect(knowledgebases.catalog).toHaveBeenCalledWith(projectId, expect.objectContaining({ search: 'docs' }))
        expect(knowledgebases.documentsStatus).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ knowledgebaseRef: { id: knowledgebaseId }, status: 'finish' })
        )
        expect(knowledgebases.indexStatus).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ knowledgebaseRef: { id: knowledgebaseId }, expectedRevision: 'r4' })
        )
        expect(connectors.catalog).toHaveBeenCalledWith(projectId, expect.objectContaining({ search: 'slack' }))
        expect(connectors.inspect).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ connectorRef: { id: connectorId }, expectedRevision: 'r5' })
        )
        expect(connectors.health).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ connectorRef: { id: connectorId }, expectedRevision: 'r5' })
        )
        expect(connectors.pluginResourcesCatalog).toHaveBeenCalledWith(
            projectId,
            expect.objectContaining({ pluginName: '@xpert/example', target: 'workspace', search: 'component' })
        )
    })

    it('reports enabled resources in targets and gates disabled remaining resources', async () => {
        const resolver = { listAvailableTargets: jest.fn().mockResolvedValue([{ projectId: 'project-1' }]) }
        const xperts = { catalog: jest.fn() }
        const provider = new WorkspaceManagementWorkbenchViewProvider(
            {} as never,
            resolver as never,
            undefined,
            xperts as never
        )
        const enabledContext = {
            ...context,
            runtimeScope: { projectId: 'project-1', conversationId: null },
            capabilities: {
                features: [WORKSPACE_SKILLS_MANAGEMENT_FEATURE, WORKSPACE_XPERTS_MANAGEMENT_FEATURE]
            }
        } as never
        const result = await provider.getViewData(enabledContext, 'workspace-management-workbench', {
            parameters: { operation: 'targets' }
        } as never)
        expect(result).toEqual(
            expect.objectContaining({
                item: expect.objectContaining({
                    currentProjectId: 'project-1',
                    resources: ['skills', 'xperts']
                })
            })
        )
        await expect(
            provider.getViewData(enabledContext, 'workspace-management-workbench', {
                parameters: { resource: 'databases', projectId: 'project-1' }
            } as never)
        ).rejects.toThrow('Workspace databases management is not enabled')
        expect(xperts.catalog).not.toHaveBeenCalled()
    })
})
