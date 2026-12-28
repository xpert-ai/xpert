import { BadRequestException, forwardRef, Inject, Optional } from '@nestjs/common'
import {
    AGENT_WORKBENCH_SLOT,
    WORKBENCH_NAVIGATION_OPEN_COMMAND,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewActionRequest,
    type XpertViewActionResult,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import { ViewExtensionProvider, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { z } from 'zod'
import { builtinIconDefinition } from '../../../shared/icons/builtin-icons'
import { WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE } from './workspace-management-feature'
import { builtinRemoteEntry } from '../../../view-extension/builtin-remote-entry'
import { WorkspaceManagementTargetResolver } from '../../workspace-management-target-resolver.service'
import { WorkspaceSkillsManagementService } from '../../../skill-package/workspace-skills-management.service'
import { WorkspaceToolsetsManagementService } from '../../../xpert-toolset/workspace-toolsets-management.service'
import { WorkspaceXpertsManagementService } from '../../../xpert/workspace-xperts-management.service'
import { WorkspaceDatabasesManagementService } from '../../../xpert-table/workspace-databases-management.service'
import { WorkspaceEnvironmentsManagementService } from '../../../environment/workspace-environments-management.service'
import { WorkspaceKnowledgebasesManagementService } from '../../../knowledgebase/workspace-knowledgebases-management.service'
import { WorkspaceConnectorsManagementService } from '../../../connector/workspace-connectors-management.service'
import { WORKSPACE_XPERTS_MANAGEMENT_FEATURE } from '../../../xpert/plugins/workspace-xperts-management'
import { WORKSPACE_DATABASES_MANAGEMENT_FEATURE } from '../../../xpert-table/plugins/workspace-databases-management'
import { WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE } from '../../../environment/plugins/workspace-environments-management'
import { WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE } from '../../../knowledgebase/plugins/workspace-knowledgebases-management'
import { WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE } from '../../../connector/plugins/workspace-connectors-management'
import {
    workspaceMcpBindingApplyInputSchema,
    workspaceMcpBindingPreviewInputSchema,
    workspaceMcpCapabilitiesInputSchema,
    workspaceToolsetInspectInputSchema,
    workspaceToolsetsCatalogInputSchema
} from '../../../xpert-toolset/workspace-toolsets-management.schemas'
import {
    workspaceXpertDiffInputSchema,
    workspaceXpertInspectInputSchema,
    workspaceXpertsCatalogInputSchema
} from '../../../xpert/workspace-xperts-management.schemas'
import {
    workspaceDatabaseHealthInputSchema,
    workspaceDatabaseSchemasInputSchema,
    workspaceDatabaseTablesInputSchema,
    workspaceDatabasesCatalogInputSchema
} from '../../../xpert-table/workspace-databases-management.schemas'
import {
    workspaceEnvironmentDefaultInputSchema,
    workspaceEnvironmentInspectInputSchema,
    workspaceEnvironmentsCatalogInputSchema
} from '../../../environment/workspace-environments-management.schemas'
import {
    workspaceKnowledgebaseDocumentsInputSchema,
    workspaceKnowledgebaseIndexStatusInputSchema,
    workspaceKnowledgebasesCatalogInputSchema
} from '../../../knowledgebase/workspace-knowledgebases-management.schemas'
import {
    workspaceConnectorHealthInputSchema,
    workspaceConnectorInspectInputSchema,
    workspaceConnectorsCatalogInputSchema,
    workspacePluginResourcesCatalogInputSchema
} from '../../../connector/workspace-connectors-management.schemas'
import { WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE } from '../../../xpert-toolset/plugins/workspace-toolsets-management'
import {
    workspaceSkillInstallPreviewInputSchema,
    workspaceSkillInspectInputSchema,
    workspaceSkillReadFileInputSchema,
    workspaceSkillsCatalogInputSchema
} from '../../../skill-package/workspace-skills-management.schemas'
import { WORKSPACE_SKILLS_MANAGEMENT_FEATURE } from '../../../skill-package/plugins/workspace-skills-management'

/**
 * Unified workspace management workbench. Skills are the first resource wired into
 * this shell. Additional resource handlers can be added without changing the view
 * contract or the remote component entry.
 */
export const WORKSPACE_MANAGEMENT_WORKBENCH_VIEW = 'workspace-management-workbench'
const PROVIDER = WORKSPACE_SKILLS_MANAGEMENT_FEATURE
const ensureManagementProjectInput = z
    .object({
        workspaceId: z.string().trim().min(1),
        name: z.string().trim().min(1).max(240).optional(),
        description: z.string().trim().max(500).optional()
    })
    .strict()

@ViewExtensionProvider(PROVIDER)
export class WorkspaceManagementWorkbenchViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly management: WorkspaceSkillsManagementService,
        private readonly targetResolver: WorkspaceManagementTargetResolver,
        @Optional()
        @Inject(forwardRef(() => WorkspaceToolsetsManagementService))
        private readonly toolsets?: WorkspaceToolsetsManagementService,
        @Optional()
        @Inject(forwardRef(() => WorkspaceXpertsManagementService))
        private readonly xperts?: WorkspaceXpertsManagementService,
        @Optional()
        @Inject(forwardRef(() => WorkspaceDatabasesManagementService))
        private readonly databases?: WorkspaceDatabasesManagementService,
        @Optional()
        @Inject(forwardRef(() => WorkspaceEnvironmentsManagementService))
        private readonly environments?: WorkspaceEnvironmentsManagementService,
        @Optional()
        @Inject(forwardRef(() => WorkspaceKnowledgebasesManagementService))
        private readonly knowledgebases?: WorkspaceKnowledgebasesManagementService,
        @Optional()
        @Inject(forwardRef(() => WorkspaceConnectorsManagementService))
        private readonly connectors?: WorkspaceConnectorsManagementService
    ) {}

    supports(context: XpertResolvedViewHostContext) {
        return (
            context.hostType === 'agent' &&
            Boolean(
                context.capabilities?.features?.some((feature) =>
                    [
                        WORKSPACE_SKILLS_MANAGEMENT_FEATURE,
                        WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE,
                        WORKSPACE_XPERTS_MANAGEMENT_FEATURE,
                        WORKSPACE_DATABASES_MANAGEMENT_FEATURE,
                        WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE,
                        WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE,
                        WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE
                    ].includes(feature)
                )
            )
        )
    }

    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (slot !== AGENT_WORKBENCH_SLOT || !this.supports(context)) return []
        const icon = builtinIconDefinition('skill')
        return [
            {
                key: WORKSPACE_MANAGEMENT_WORKBENCH_VIEW,
                title: { en_US: 'Workspace management', zh_Hans: '工作区管理' },
                description: {
                    en_US: 'Manage workspace resources from one workbench, including skills, toolsets, assistants, databases, environments, knowledge bases, and connectors.',
                    zh_Hans: '在一个工作台中管理工作区资源，包括技能、工具集、助理、数据库、环境、知识库与连接器。'
                },
                icon,
                hostType: 'agent',
                slot,
                order: 51,
                source: { provider: PROVIDER },
                refreshable: true,
                activation: { requiredFeatures: [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE] },
                workbench: { openMode: 'on-demand', menu: { enabled: true, order: 51, icon } },
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: WORKSPACE_MANAGEMENT_WORKBENCH_VIEW },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: { supportsParameters: true, supportsSearch: true, supportsPagination: true }
                },
                clientCommands: [
                    {
                        key: WORKBENCH_NAVIGATION_OPEN_COMMAND,
                        label: { en_US: 'Switch ChatKit Project', zh_Hans: '切换 ChatKit 项目' }
                    }
                ],
                actions: [
                    {
                        key: 'create-management-project',
                        label: { en_US: 'Create workspace management Project', zh_Hans: '创建工作区管理项目' },
                        actionType: 'invoke',
                        placement: 'toolbar',
                        inputSchema: {
                            type: 'object',
                            properties: {
                                workspaceId: { type: 'string', minLength: 1 },
                                name: { type: 'string', minLength: 1, maxLength: 240 },
                                description: { type: 'string', maxLength: 500 }
                            },
                            required: ['workspaceId'],
                            additionalProperties: false
                        }
                    },
                    {
                        key: 'apply-mcp-binding',
                        label: { en_US: 'Apply MCP binding', zh_Hans: '应用 MCP 绑定' },
                        actionType: 'invoke',
                        placement: 'toolbar',
                        inputSchema: {
                            type: 'object',
                            properties: {
                                projectId: { type: 'string', format: 'uuid' },
                                toolsetRef: {
                                    type: 'object',
                                    properties: {
                                        id: { type: 'string', format: 'uuid' },
                                        name: { type: 'string', minLength: 1, maxLength: 200 }
                                    },
                                    additionalProperties: false
                                },
                                assistantId: { type: 'string', format: 'uuid' },
                                enabled: {
                                    oneOf: [
                                        {
                                            type: 'array',
                                            items: { type: 'string', minLength: 1, maxLength: 300 },
                                            minItems: 1,
                                            maxItems: 1000
                                        },
                                        { type: 'null' }
                                    ]
                                } as never,
                                expectedRevision: { type: 'string', minLength: 1, maxLength: 128 },
                                confirmed: { type: 'boolean', const: true }
                            },
                            required: [
                                'projectId',
                                'toolsetRef',
                                'assistantId',
                                'enabled',
                                'expectedRevision',
                                'confirmed'
                            ],
                            additionalProperties: false
                        }
                    }
                ]
            }
        ]
    }

    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, WORKSPACE_MANAGEMENT_WORKBENCH_VIEW, 'Workspace management')
    }

    async getViewData(context: XpertResolvedViewHostContext, key: string, query: XpertViewQuery) {
        if (key !== WORKSPACE_MANAGEMENT_WORKBENCH_VIEW || !this.supports(context)) {
            throw new BadRequestException('Workspace management workbench is unavailable')
        }

        const parameters = query.parameters ?? {}
        const operation = parameters.operation
        if (operation === 'targets') {
            const enabledFeatures = new Set(context.capabilities?.features ?? [])
            return {
                item: {
                    status: 'ok',
                    summary:
                        'Listed workspaces that the current user can manage and their management Project bindings.',
                    targets: await this.targetResolver.listAvailableTargets(),
                    currentProjectId: context.runtimeScope?.projectId ?? null,
                    resources: [
                        ...(enabledFeatures.has(WORKSPACE_SKILLS_MANAGEMENT_FEATURE) ? ['skills'] : []),
                        ...(enabledFeatures.has(WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE) ? ['toolsets'] : []),
                        ...(enabledFeatures.has(WORKSPACE_XPERTS_MANAGEMENT_FEATURE) ? ['xperts'] : []),
                        ...(enabledFeatures.has(WORKSPACE_DATABASES_MANAGEMENT_FEATURE) ? ['databases'] : []),
                        ...(enabledFeatures.has(WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE) ? ['env'] : []),
                        ...(enabledFeatures.has(WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE) ? ['knowledgebases'] : []),
                        ...(enabledFeatures.has(WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE) ? ['connectors'] : [])
                    ]
                }
            }
        }
        const resource = typeof parameters.resource === 'string' ? parameters.resource : 'skills'
        if (resource === 'toolsets' || resource === 'mcp') {
            if (!context.capabilities?.features?.includes(WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE)) {
                throw new BadRequestException('Workspace toolsets management is not enabled')
            }
            if (!this.toolsets) throw new BadRequestException('Workspace toolsets management is unavailable')
            if (operation === 'inspect') {
                const parsed = workspaceToolsetInspectInputSchema.safeParse({
                    projectId: parameters.projectId,
                    toolsetRef: {
                        ...(parameters.toolsetId !== undefined ? { id: parameters.toolsetId } : {}),
                        ...(parameters.toolsetName !== undefined ? { name: parameters.toolsetName } : {})
                    },
                    expectedRevision: parameters.expectedRevision
                })
                if (!parsed.success) throw new BadRequestException('Invalid workspace toolset inspect query')
                return { item: await this.toolsets.inspect(parsed.data.projectId, parsed.data) }
            }
            if (operation === 'capabilities') {
                const parsed = workspaceMcpCapabilitiesInputSchema.safeParse({
                    projectId: parameters.projectId,
                    toolsetRef: {
                        ...(parameters.toolsetId !== undefined ? { id: parameters.toolsetId } : {}),
                        ...(parameters.toolsetName !== undefined ? { name: parameters.toolsetName } : {})
                    },
                    expectedRevision: parameters.expectedRevision
                })
                if (!parsed.success) throw new BadRequestException('Invalid workspace MCP capabilities query')
                return { item: await this.toolsets.mcpCapabilities(parsed.data.projectId, parsed.data) }
            }
            if (operation === 'binding-preview') {
                const parsed = workspaceMcpBindingPreviewInputSchema.safeParse({
                    projectId: parameters.projectId,
                    toolsetRef: {
                        ...(parameters.toolsetId !== undefined ? { id: parameters.toolsetId } : {}),
                        ...(parameters.toolsetName !== undefined ? { name: parameters.toolsetName } : {})
                    },
                    ...(parameters.assistantId !== undefined ? { assistantId: parameters.assistantId } : {}),
                    ...(parameters.enabled !== undefined ? { enabled: parameters.enabled } : {}),
                    expectedRevision: parameters.expectedRevision
                })
                if (!parsed.success) throw new BadRequestException('Invalid workspace MCP binding preview query')
                return { item: await this.toolsets.bindingPreview(parsed.data.projectId, parsed.data) }
            }
            const parsed = workspaceToolsetsCatalogInputSchema.safeParse({
                ...(parameters.projectId !== undefined ? { projectId: parameters.projectId } : {}),
                ...(parameters.category !== undefined ? { category: parameters.category } : {}),
                ...(query.search !== undefined ? { search: query.search } : {}),
                ...(query.page !== undefined ? { page: query.page } : {}),
                ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {})
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace toolsets query')
            return { item: await this.toolsets.catalog(parsed.data.projectId, parsed.data) }
        }
        if (resource === 'xperts') {
            if (!context.capabilities?.features?.includes(WORKSPACE_XPERTS_MANAGEMENT_FEATURE)) {
                throw new BadRequestException('Workspace assistants management is not enabled')
            }
            if (!this.xperts) throw new BadRequestException('Workspace assistants management is unavailable')
            if (operation === 'inspect' || operation === 'diff') {
                const input = {
                    projectId: parameters.projectId,
                    assistantRef:
                        parameters.xpertId || parameters.assistantId
                            ? { id: parameters.xpertId ?? parameters.assistantId }
                            : parameters.xpertName
                              ? { name: parameters.xpertName }
                              : { slug: parameters.xpertSlug },
                    expectedRevision: parameters.expectedRevision,
                    ...(parameters.maxChanges !== undefined ? { maxChanges: parameters.maxChanges } : {})
                }
                const parsed = (
                    operation === 'diff' ? workspaceXpertDiffInputSchema : workspaceXpertInspectInputSchema
                ).safeParse(input)
                if (!parsed.success) throw new BadRequestException(`Invalid workspace assistant ${operation} query`)
                return {
                    item: await (operation === 'diff'
                        ? this.xperts.diff(parsed.data.projectId, parsed.data)
                        : this.xperts.inspect(parsed.data.projectId, parsed.data))
                }
            }
            const parsed = workspaceXpertsCatalogInputSchema.safeParse({
                ...(parameters.projectId !== undefined ? { projectId: parameters.projectId } : {}),
                ...(query.search !== undefined ? { search: query.search } : {}),
                ...(query.page !== undefined ? { page: query.page } : {}),
                ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {})
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace assistants query')
            return { item: await this.xperts.catalog(parsed.data.projectId, parsed.data) }
        }
        if (resource === 'databases') {
            if (!context.capabilities?.features?.includes(WORKSPACE_DATABASES_MANAGEMENT_FEATURE)) {
                throw new BadRequestException('Workspace databases management is not enabled')
            }
            if (!this.databases) throw new BadRequestException('Workspace databases management is unavailable')
            const databaseRef = parameters.databaseId
                ? { id: parameters.databaseId }
                : { name: parameters.databaseName }
            if (operation === 'schemas' || operation === 'tables' || operation === 'health') {
                const input = {
                    projectId: parameters.projectId,
                    databaseRef,
                    ...(operation === 'tables'
                        ? {
                              ...(parameters.schema !== undefined ? { schema: parameters.schema } : {}),
                              ...(parameters.table !== undefined ? { table: parameters.table } : {}),
                              ...(query.search !== undefined ? { search: query.search } : {}),
                              ...(query.page !== undefined ? { page: query.page } : {}),
                              ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {}),
                              ...(parameters.expectedRevision !== undefined
                                  ? { expectedRevision: parameters.expectedRevision }
                                  : {})
                          }
                        : operation === 'schemas' && parameters.expectedRevision !== undefined
                          ? { expectedRevision: parameters.expectedRevision }
                          : {})
                }
                const schema =
                    operation === 'schemas'
                        ? workspaceDatabaseSchemasInputSchema
                        : operation === 'tables'
                          ? workspaceDatabaseTablesInputSchema
                          : workspaceDatabaseHealthInputSchema
                const parsed = schema.safeParse(input)
                if (!parsed.success) throw new BadRequestException(`Invalid workspace database ${operation} query`)
                return {
                    item: await (operation === 'schemas'
                        ? this.databases.schemas(parsed.data.projectId, parsed.data)
                        : operation === 'tables'
                          ? this.databases.tables(parsed.data.projectId, parsed.data)
                          : this.databases.health(parsed.data.projectId, parsed.data))
                }
            }
            const parsed = workspaceDatabasesCatalogInputSchema.safeParse({
                ...(parameters.projectId !== undefined ? { projectId: parameters.projectId } : {}),
                ...(query.search !== undefined ? { search: query.search } : {}),
                ...(query.page !== undefined ? { page: query.page } : {}),
                ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {})
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace databases query')
            return { item: await this.databases.catalog(parsed.data.projectId, parsed.data) }
        }
        if (resource === 'env' || resource === 'environments') {
            if (!context.capabilities?.features?.includes(WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE)) {
                throw new BadRequestException('Workspace environments management is not enabled')
            }
            if (!this.environments) throw new BadRequestException('Workspace environments management is unavailable')
            if (operation === 'inspect') {
                const parsed = workspaceEnvironmentInspectInputSchema.safeParse({
                    projectId: parameters.projectId,
                    environmentRef: parameters.environmentId
                        ? { id: parameters.environmentId }
                        : { name: parameters.environmentName },
                    expectedRevision: parameters.expectedRevision
                })
                if (!parsed.success) throw new BadRequestException('Invalid workspace environment inspect query')
                return { item: await this.environments.inspect(parsed.data.projectId, parsed.data) }
            }
            if (operation === 'default') {
                const parsed = workspaceEnvironmentDefaultInputSchema.safeParse({
                    projectId: parameters.projectId,
                    expectedRevision: parameters.expectedRevision
                })
                if (!parsed.success) throw new BadRequestException('Invalid workspace environment default query')
                return { item: await this.environments.default(parsed.data.projectId, parsed.data) }
            }
            const parsed = workspaceEnvironmentsCatalogInputSchema.safeParse({
                ...(parameters.projectId !== undefined ? { projectId: parameters.projectId } : {}),
                ...(query.search !== undefined ? { search: query.search } : {}),
                ...(query.page !== undefined ? { page: query.page } : {}),
                ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {})
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace environments query')
            return { item: await this.environments.catalog(parsed.data.projectId, parsed.data) }
        }
        if (resource === 'knowledgebases' || resource === 'knowledgebase') {
            if (!context.capabilities?.features?.includes(WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE)) {
                throw new BadRequestException('Workspace knowledge bases management is not enabled')
            }
            if (!this.knowledgebases)
                throw new BadRequestException('Workspace knowledge bases management is unavailable')
            const knowledgebaseRef = parameters.knowledgebaseId
                ? { id: parameters.knowledgebaseId }
                : { name: parameters.knowledgebaseName }
            if (operation === 'documents') {
                const parsed = workspaceKnowledgebaseDocumentsInputSchema.safeParse({
                    projectId: parameters.projectId,
                    knowledgebaseRef,
                    ...(query.search !== undefined ? { search: query.search } : {}),
                    ...(query.page !== undefined ? { page: query.page } : {}),
                    ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {}),
                    ...(parameters.status !== undefined ? { status: parameters.status } : {}),
                    ...(parameters.expectedRevision !== undefined
                        ? { expectedRevision: parameters.expectedRevision }
                        : {})
                })
                if (!parsed.success) throw new BadRequestException('Invalid workspace knowledge-base documents query')
                return { item: await this.knowledgebases.documentsStatus(parsed.data.projectId, parsed.data) }
            }
            if (operation === 'index' || operation === 'index_status' || operation === 'index-status') {
                const parsed = workspaceKnowledgebaseIndexStatusInputSchema.safeParse({
                    projectId: parameters.projectId,
                    knowledgebaseRef,
                    expectedRevision: parameters.expectedRevision
                })
                if (!parsed.success) throw new BadRequestException('Invalid workspace knowledge-base index query')
                return { item: await this.knowledgebases.indexStatus(parsed.data.projectId, parsed.data) }
            }
            const parsed = workspaceKnowledgebasesCatalogInputSchema.safeParse({
                ...(parameters.projectId !== undefined ? { projectId: parameters.projectId } : {}),
                ...(query.search !== undefined ? { search: query.search } : {}),
                ...(query.page !== undefined ? { page: query.page } : {}),
                ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {})
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace knowledge bases query')
            return { item: await this.knowledgebases.catalog(parsed.data.projectId, parsed.data) }
        }
        if (resource === 'connectors' || resource === 'plugin_resources' || resource === 'plugin-resources') {
            if (!context.capabilities?.features?.includes(WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE)) {
                throw new BadRequestException('Workspace connectors management is not enabled')
            }
            if (!this.connectors) throw new BadRequestException('Workspace connectors management is unavailable')
            if (operation === 'inspect' || operation === 'health') {
                const connectorRef = parameters.connectorId
                    ? { id: parameters.connectorId }
                    : { provider: parameters.connectorProvider ?? parameters.connectorName }
                const input = {
                    projectId: parameters.projectId,
                    connectorRef,
                    expectedRevision: parameters.expectedRevision
                }
                const schema =
                    operation === 'inspect' ? workspaceConnectorInspectInputSchema : workspaceConnectorHealthInputSchema
                const parsed = schema.safeParse(input)
                if (!parsed.success) throw new BadRequestException(`Invalid workspace connector ${operation} query`)
                return {
                    item: await (operation === 'inspect'
                        ? this.connectors.inspect(parsed.data.projectId, parsed.data)
                        : this.connectors.health(parsed.data.projectId, parsed.data))
                }
            }
            if (
                operation === 'resources' ||
                operation === 'plugin_resources' ||
                operation === 'plugin-resources' ||
                resource === 'plugin_resources' ||
                resource === 'plugin-resources'
            ) {
                const parsed = workspacePluginResourcesCatalogInputSchema.safeParse({
                    ...(parameters.projectId !== undefined ? { projectId: parameters.projectId } : {}),
                    ...(parameters.pluginName !== undefined ? { pluginName: parameters.pluginName } : {}),
                    ...(parameters.target !== undefined ? { target: parameters.target } : {}),
                    ...(parameters.xpertId !== undefined ? { xpertId: parameters.xpertId } : {}),
                    ...(parameters.agentKey !== undefined ? { agentKey: parameters.agentKey } : {}),
                    ...(query.search !== undefined ? { search: query.search } : {}),
                    ...(query.page !== undefined ? { page: query.page } : {}),
                    ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {})
                })
                if (!parsed.success) throw new BadRequestException('Invalid workspace Plugin Resources query')
                return { item: await this.connectors.pluginResourcesCatalog(parsed.data.projectId, parsed.data) }
            }
            const parsed = workspaceConnectorsCatalogInputSchema.safeParse({
                ...(parameters.projectId !== undefined ? { projectId: parameters.projectId } : {}),
                ...(query.search !== undefined ? { search: query.search } : {}),
                ...(query.page !== undefined ? { page: query.page } : {}),
                ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {})
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace connectors query')
            return { item: await this.connectors.catalog(parsed.data.projectId, parsed.data) }
        }
        if (resource !== 'skills') {
            throw new BadRequestException(`Workspace resource is not available: ${resource}`)
        }
        if (!context.capabilities?.features?.includes(WORKSPACE_SKILLS_MANAGEMENT_FEATURE)) {
            throw new BadRequestException('Workspace skills management is not enabled')
        }
        if (operation === 'inspect') {
            const parsed = workspaceSkillInspectInputSchema.safeParse({
                projectId: parameters.projectId,
                skillRef: { id: parameters.skillId },
                expectedRevision: parameters.expectedRevision
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace skill inspect query')
            return { item: await this.management.inspect(parsed.data.projectId, parsed.data) }
        }
        if (operation === 'read') {
            const parsed = workspaceSkillReadFileInputSchema.safeParse({
                projectId: parameters.projectId,
                skillRef: { id: parameters.skillId },
                path: parameters.path,
                expectedRevision: parameters.expectedRevision
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace skill file query')
            return { item: await this.management.readFile(parsed.data.projectId, parsed.data) }
        }
        if (operation === 'install-preview') {
            const parsed = workspaceSkillInstallPreviewInputSchema.safeParse({
                projectId: parameters.projectId,
                indexId: parameters.indexId,
                expectedRevision: parameters.expectedRevision
            })
            if (!parsed.success) throw new BadRequestException('Invalid workspace skill install preview query')
            return { item: await this.management.installPreview(parsed.data.projectId, parsed.data) }
        }

        const parsed = workspaceSkillsCatalogInputSchema.safeParse({
            projectId: parameters.projectId,
            ...(query.search !== undefined ? { search: query.search } : {}),
            ...(query.page !== undefined ? { page: query.page } : {}),
            ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {})
        })
        if (!parsed.success) throw new BadRequestException('Invalid workspace skills query')
        return { item: await this.management.catalog(parsed.data.projectId, parsed.data) }
    }

    async executeViewAction(
        context: XpertResolvedViewHostContext,
        key: string,
        actionKey: string,
        request: XpertViewActionRequest
    ): Promise<XpertViewActionResult> {
        if (key !== WORKSPACE_MANAGEMENT_WORKBENCH_VIEW || !this.supports(context)) {
            throw new BadRequestException('Workspace management workbench is unavailable')
        }
        if (actionKey === 'apply-mcp-binding') {
            if (!context.capabilities?.features?.includes(WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE)) {
                throw new BadRequestException('Workspace toolsets management is not enabled')
            }
            if (!this.toolsets) throw new BadRequestException('Workspace toolsets management is unavailable')
            const input = workspaceMcpBindingApplyInputSchema.parse(request.input ?? {})
            const item = await this.toolsets.bindingApply(input.projectId, input)
            return { success: item.status === 'ok', data: { item }, refresh: item.status === 'ok' }
        }
        if (actionKey !== 'create-management-project') {
            throw new BadRequestException('Unsupported workspace management workbench action')
        }
        const input = ensureManagementProjectInput.parse(request.input ?? {})
        const target = input.description
            ? await this.targetResolver.ensureManagementProject(
                  input.workspaceId,
                  context.hostId,
                  input.name,
                  input.description
              )
            : await this.targetResolver.ensureManagementProject(input.workspaceId, context.hostId, input.name)
        return { success: true, data: { status: 'ok', target }, refresh: true }
    }
}
