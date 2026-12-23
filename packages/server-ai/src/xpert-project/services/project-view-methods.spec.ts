// Fixed pre-migration expectations. Mixed Project APIs retain throwing write methods on read callbacks.
import { ForbiddenException } from '@nestjs/common'
import { ViewOperations, type PluginViewInvocation } from '@xpert-ai/server-core'
import * as sdk from '@xpert-ai/plugin-sdk'
import { hostCapabilityBindings } from '../../runtime-bindings'
import { ProjectKnowledgeRuntimeService } from '../../knowledgebase/runtime/project-knowledge-runtime.service'
import { ProjectConfigurationRuntimeService } from '../configuration/runtime/project-configuration-runtime.service'
import { ProjectPipelineCatalogService } from '../pipeline/configuration/pipeline-catalog.service'
import { ProjectPipelineConfigurationService } from '../pipeline/configuration/project-pipeline-configuration.service'
import { ProjectPipelineProviderActionsService } from '../pipeline/provider-actions/provider-actions.service'
import { ProjectPipelineAnalyticsService } from '../pipeline/queries/pipeline-analytics.service'
import { ProjectPipelinePortfolioService } from '../pipeline/queries/pipeline-portfolio.service'
import { ProjectPipelineQueryService } from '../pipeline/queries/pipeline-query.service'
import { ProjectPipelineCommandsService } from '../pipeline/runtime/pipeline-commands.service'
import { ProjectPipelineEvidenceAccessService } from '../pipeline/runtime/pipeline-evidence-access.service'
import { ProjectTasksRuntimeService } from '../runtime/project-tasks-runtime.service'
import { ProjectAccessRuntimeService } from './project-access-runtime.service'
import { ProjectFilesRuntimeService } from './project-files-runtime.service'
import { ProjectProvisioningRuntimeService } from './project-provisioning-runtime.service'

const cases: { key: sdk.RuntimeCapabilityKey<unknown>; provider: object; read: string[]; write: string[] }[] = [
    {
        key: sdk.ProjectKnowledgeRuntimeCapability,
        provider: Object.create(ProjectKnowledgeRuntimeService.prototype),
        read: [],
        write: ['ensureBinding']
    },
    {
        key: sdk.ProjectConfigurationRuntimeCapability,
        provider: Object.create(ProjectConfigurationRuntimeService.prototype),
        read: [
            'getOverview',
            'getRuntimeConfiguration',
            'get',
            'form',
            'listAvailableAssistants',
            'listMemberCandidates',
            'listSkillCatalog',
            'listAutomations',
            'getAutomationOptions',
            'listConnectors',
            'getConnectorAuthorizationStatus'
        ],
        write: [
            'update',
            'addAssistant',
            'removeAssistant',
            'addMember',
            'updateMemberRole',
            'removeMember',
            'transferOwnership',
            'inviteMember',
            'revokeInvitation',
            'installSkill',
            'setSkillEnabled',
            'removeSkill',
            'deleteProject',
            'saveAutomation',
            'pauseAutomation',
            'resumeAutomation',
            'deleteAutomation',
            'proposeAutomationRunAs',
            'acceptAutomationRunAs',
            'updateAutomationConnectors',
            'addConnector',
            'removeConnector',
            'cancelConnectorAuthorization',
            'connectConnector',
            'updateInstructions',
            'uploadSkill'
        ]
    },
    {
        key: sdk.ProjectPipelineCatalogRuntimeCapability,
        provider: Object.create(ProjectPipelineCatalogService.prototype),
        read: ['bindings', 'binding', 'list'],
        write: ['configure']
    },
    {
        key: sdk.ProjectPipelineConfigurationRuntimeCapability,
        provider: Object.create(ProjectPipelineConfigurationService.prototype),
        read: ['check'],
        write: []
    },
    {
        key: sdk.ProjectPipelineProviderActionsRuntimeCapability,
        provider: Object.create(ProjectPipelineProviderActionsService.prototype),
        read: ['list'],
        write: ['submit']
    },
    {
        key: sdk.ProjectPipelineAnalyticsRuntimeCapability,
        provider: Object.create(ProjectPipelineAnalyticsService.prototype),
        read: ['read'],
        write: []
    },
    {
        key: sdk.ProjectPipelinePortfolioRuntimeCapability,
        provider: Object.create(ProjectPipelinePortfolioService.prototype),
        read: ['read'],
        write: []
    },
    {
        key: sdk.ProjectPipelinesRuntimeCapability,
        provider: Object.create(ProjectPipelineQueryService.prototype),
        read: ['list', 'graph', 'rounds'],
        write: ['refresh', 'synchronize']
    },
    {
        key: sdk.ProjectPipelineCommandsRuntimeCapability,
        provider: Object.create(ProjectPipelineCommandsService.prototype),
        read: [],
        write: ['configure', 'start', 'decide', 'nextRound', 'cancel', 'retry']
    },
    {
        key: sdk.ProjectPipelineEvidenceRuntimeCapability,
        provider: Object.create(ProjectPipelineEvidenceAccessService.prototype),
        read: ['read'],
        write: []
    },
    {
        key: sdk.ProjectTasksRuntimeCapability,
        provider: Object.create(ProjectTasksRuntimeService.prototype),
        read: ['readAcceptance', 'graph', 'resolveExecution'],
        write: ['refresh', 'change']
    },
    {
        key: sdk.ProjectAccessRuntimeCapability,
        provider: Reflect.construct(ProjectAccessRuntimeService, []),
        read: ['listReadable', 'assertManage', 'assertEdit', 'assertAssistant'],
        write: []
    },
    {
        key: sdk.ProjectFilesRuntimeCapability,
        provider: Object.create(ProjectFilesRuntimeService.prototype),
        read: ['list', 'read'],
        write: ['write', 'mkdir', 'move']
    },
    {
        key: sdk.ProjectProvisioningRuntimeCapability,
        provider: Object.create(ProjectProvisioningRuntimeService.prototype),
        read: [],
        write: ['ensure']
    }
]
const bindings = hostCapabilityBindings()
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'member' }
const view: PluginViewInvocation = {
    key: 'example',
    operation: ViewOperations.ReadData,
    restricted: false,
    isDraft: false,
    features: [],
    context: { ...actor, hostType: 'project', hostId: 'project', slots: [] }
}
const action = { operation: ViewOperations.ExecuteAction, actionKey: 'update' }

describe.each(cases)('$key.id Project View permissions', ({ key, provider, read, write }) => {
    const parent = new sdk.DefaultRuntimeCapabilityRegistry().register(key.id, provider)
    const all = [...read, ...write].sort()
    function bind(change: Partial<PluginViewInvocation>, requested?: string[]) {
        const permission = requested && { type: 'runtime' as const, capability: key.id, operations: requested }
        return bindings.bind({
            id: key.id,
            parent,
            permission,
            check: jest.fn(),
            chain: [{ ...actor, pluginName: 'example', scopeKey: 'org', view: { ...view, ...change } }]
        })
    }
    it('preserves the legacy API across entries, reads, file callbacks and actions', () => {
        const entry = key === sdk.ProjectAccessRuntimeCapability
        expect(Object.keys(bind({ operation: ViewOperations.ReadEntry }) ?? {}).sort()).toEqual(entry ? all : [])
        expect(bind({ ...action, restricted: true })).toBeUndefined()
        for (const operation of [ViewOperations.ExecuteAction, ViewOperations.ExecuteFileAction]) {
            expect(Object.keys(bind({ ...action, operation }) ?? {}).sort()).toEqual(all)
        }
        for (const operation of [
            ViewOperations.ReadData,
            ViewOperations.ExecuteAction,
            ViewOperations.ExecuteFileAction,
            'file'
        ] as const) {
            const api = bind({ operation })
            if (!read.length) {
                expect(api).toBeUndefined()
                continue
            }
            expect(Object.keys(api ?? {}).sort()).toEqual(all)
            expect(Object.isFrozen(api)).toBe(true)
            for (const name of write) {
                expect(() => Reflect.apply(Reflect.get(api!, name), api, [])).toThrow(ForbiddenException)
            }
        }
    })
    it('limits an explicit grant to its operation and hides APIs with no usable method', () => {
        expect(bind(action, [])).toBeUndefined()
        expect(bind(action, ['internalQuery', 'forCaller', 'constructor'])).toBeUndefined()
        for (const name of all) {
            expect(Object.keys(bind(action, [name]) ?? {})).toEqual([name])
            expect(Object.keys(bind({}, [name]) ?? {})).toEqual(read.includes(name) ? [name] : [])
        }
        if (read.length && write.length) {
            const api = bind({}, [read[0], write[0]])
            expect(Object.keys(api ?? {}).sort()).toEqual([read[0], write[0]].sort())
            expect(() => Reflect.apply(Reflect.get(api!, write[0]), api, [])).toThrow(ForbiddenException)
        }
    })
})
