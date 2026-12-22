import type {
    IXpert,
    PluginMarketplaceAppAssistantSuite,
    PluginTemplateApplicationSummary,
    TXpertTeamDraft
} from '@xpert-ai/contracts'
import { AiModelTypeEnum } from '@xpert-ai/contracts'
import { NotFoundException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { In, type FindOperator } from 'typeorm'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { PluginApplicationSuiteService } from './plugin-application-suite.service'
import { XpertService } from '../../xpert/xpert.service'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import type { PluginTemplateInstallCommand } from '../commands/install-template.command'

jest.mock('@xpert-ai/plugin-sdk', () => ({ RequestContext: { getLanguageCode: () => 'en-US' } }))
jest.mock('../../xpert/xpert.entity', () => ({ Xpert: class Xpert {} }))
jest.mock('../../xpert/xpert.service', () => ({ XpertService: class XpertService {} }))
jest.mock('../../xpert-template/xpert-template.service', () => ({
    XpertTemplateService: class XpertTemplateService {}
}))
jest.mock('../plugin-application-installation.entity', () => ({
    PluginApplicationInstallation: class PluginApplicationInstallation {}
}))

const pluginName = '@example/automotive-app'
const suite: PluginMarketplaceAppAssistantSuite = {
    version: '2',
    coordinatorAgentKey: 'Agent_Coordinator',
    roles: [{ key: 'quality', templateKey: 'quality', primaryAgentKey: 'Agent_Quality' }],
    standaloneAssistants: [{ key: 'master_data', templateKey: 'master-data', primaryAgentKey: 'Agent_MasterData' }]
}
const application: PluginTemplateApplicationSummary = {
    id: `${pluginName}:automotive-app`,
    pluginName,
    appName: 'automotive-app',
    scope: 'organization',
    displayName: 'Automotive App',
    assistantTemplateKey: 'coordinator',
    config: {
        scope: 'organization',
        assistantTemplateKey: 'coordinator',
        assistantSuite: suite,
        workspace: { mode: 'dedicated', name: 'Automotive Workspace', sharing: 'organization' }
    }
}
async function harness(definitionSuite = suite) {
    const installation = Object.assign(new PluginApplicationInstallation(), {
        id: 'installation-001',
        tenantId: 'tenant-001',
        organizationId: 'org-001',
        workspaceId: 'workspace-001',
        resourceRefs: {}
    })
    const teams = new Map<string, IXpert>()
    let sequence = 0
    const definitions = [
        { templateKey: 'coordinator', primaryAgentKey: definitionSuite.coordinatorAgentKey },
        ...definitionSuite.roles,
        ...(definitionSuite.standaloneAssistants ?? [])
    ]
    const bus = {
        execute: jest.fn(async (command: PluginTemplateInstallCommand) => {
            const definition = definitions.find((entry) => `${pluginName}:${entry.templateKey}` === command.templateId)
            if (!definition) throw new Error('Unexpected template')
            const id = `assistant-${++sequence}`
            const assistant = {
                id,
                name: command.basic.name,
                title: command.basic.title,
                copilotModel: command.basic.copilotModel,
                tenantId: installation.tenantId,
                organizationId: installation.organizationId,
                workspaceId: command.workspaceId,
                agent: { key: definition.primaryAgentKey },
                latest: command.publish,
                publishAt: command.publish ? new Date() : null,
                options: {
                    templateSource: { pluginName, templateKey: definition.templateKey, templateId: command.templateId }
                },
                draft: { team: { name: id, agent: { key: definition.primaryAgentKey } }, nodes: [], connections: [] }
            } as IXpert
            teams.set(id, assistant)
            return { xpert: { id } }
        })
    }
    const xperts = {
        assertCanAuthorById: jest.fn(async (_id: string) => undefined),
        findAll: jest.fn().mockRejectedValue(new Error('No workspace access')),
        getTeam: jest.fn(async (id: string) => {
            const team = teams.get(id)
            if (!team) throw new NotFoundException()
            return team
        }),
        validateName: jest.fn(async () => true),
        saveDraft: jest.fn(async (id: string, draft: TXpertTeamDraft) => {
            teams.get(id).draft = draft
        }),
        publish: jest.fn(async (id: string) => {
            const team = teams.get(id)
            team.graph = structuredClone({ nodes: team.draft.nodes, connections: team.draft.connections })
            team.draft = null
            team.publishAt = new Date()
            team.latest = true
        }),
        delete: jest.fn(async (id: string) => {
            teams.delete(id)
        })
    }
    const templates = { getTemplateDetail: jest.fn(async (_templateId: string) => ({ pluginName })) }
    const repo = {
        manager: {
            find: jest.fn(
                async (_entity, { where }: { where: { workspaceId: string; id: FindOperator<string[]> }[] }) =>
                    [...teams.values()].filter((team) =>
                        where.some(
                            ({ workspaceId, id }) => team.workspaceId === workspaceId && id.value.includes(team.id)
                        )
                    )
            )
        },
        save: jest.fn(async (value: PluginApplicationInstallation) => value)
    }
    const module = await Test.createTestingModule({
        providers: [
            PluginApplicationSuiteService,
            { provide: CommandBus, useValue: bus },
            { provide: XpertService, useValue: xperts },
            { provide: XpertTemplateService, useValue: templates },
            { provide: getRepositoryToken(PluginApplicationInstallation), useValue: repo }
        ]
    }).compile()
    const service = module.get(PluginApplicationSuiteService)
    return { service, installation, teams, bus, xperts, templates, repo }
}

describe('application suite standalone Assistant provisioning', () => {
    it('plans only missing Assistants, including a legacy coordinator reference, without writing ownership', async () => {
        const h = await harness()
        await expect(h.service.pendingTemplates(application, null)).resolves.toEqual([
            'quality',
            'master-data',
            'coordinator'
        ])
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        delete h.installation.resourceRefs.assistant
        const refs = { ...h.installation.resourceRefs }
        h.repo.save.mockClear()
        await expect(h.service.pendingTemplates(application, h.installation)).resolves.toEqual([])
        h.teams.delete(h.installation.resourceRefs['role:master_data'])
        await expect(h.service.pendingTemplates(application, h.installation)).resolves.toEqual(['master-data'])
        expect(h.installation.resourceRefs).toEqual(refs)
        expect(h.repo.save).not.toHaveBeenCalled()
        h.teams.get(h.installation.resourceRefs['role:quality']).organizationId = 'foreign'
        await expect(h.service.pendingTemplates(application, h.installation)).rejects.toThrow(
            'application_suite_scope_mismatch'
        )
    })

    it('passes the chosen model to every new Assistant and preserves bindings on retry', async () => {
        const h = await harness()
        const primaryModel = { copilotId: 'connection', model: 'selected', modelType: AiModelTypeEnum.LLM }
        await h.service.ensure(application, h.installation, h.installation.workspaceId, { primaryModel })
        expect(h.bus.execute).toHaveBeenCalledTimes(3)
        for (const [command] of h.bus.execute.mock.calls) expect(command.basic.copilotModel).toEqual(primaryModel)
        h.bus.execute.mockClear()
        h.xperts.saveDraft.mockClear()
        await h.service.ensure(application, h.installation, h.installation.workspaceId, {
            primaryModel: { ...primaryModel, model: 'other' }
        })
        expect(h.bus.execute).not.toHaveBeenCalled()
        for (const [, draft] of h.xperts.saveDraft.mock.calls) expect(draft.team.copilotModel).toEqual(primaryModel)
        for (const assistant of h.teams.values()) expect(assistant.copilotModel).toEqual(primaryModel)
    })

    it('checks bound resources without caller ACLs and never treats a failed query as a missing resource', async () => {
        const h = await harness()
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        h.xperts.getTeam.mockClear()
        const { resourceRefs, xpertId, workspaceId } = h.installation
        const standalone = resourceRefs['role:master_data']
        resourceRefs['workspace:role:master_data'] = 'original-workspace'
        h.teams.get(standalone).workspaceId = 'original-workspace'
        await expect(h.service.healthy(application, h.installation)).resolves.toBe(true)
        expect(h.xperts.getTeam).not.toHaveBeenCalled()
        expect(h.xperts.findAll).not.toHaveBeenCalled()
        expect(h.repo.manager.find).toHaveBeenCalledTimes(1)
        expect(h.repo.manager.find).toHaveBeenCalledWith(
            expect.any(Function),
            expect.objectContaining({
                where: [
                    {
                        tenantId: h.installation.tenantId,
                        organizationId: h.installation.organizationId,
                        workspaceId,
                        id: In([xpertId, resourceRefs['role:quality']])
                    },
                    {
                        tenantId: h.installation.tenantId,
                        organizationId: h.installation.organizationId,
                        workspaceId: 'original-workspace',
                        id: In([standalone])
                    }
                ],
                relations: ['agent'],
                loadEagerRelations: false
            })
        )
        h.repo.manager.find.mockRejectedValueOnce(new Error('denied'))
        await expect(h.service.healthy(application, h.installation)).rejects.toThrow('denied')
    })

    it('preserves explicit standalone workspace associations across health checks and repair', async () => {
        const h = await harness()
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        const id = h.installation.resourceRefs['role:master_data']
        h.teams.get(id).workspaceId = 'original-workspace'
        expect(await h.service.healthy(application, h.installation)).toBe(false)
        h.installation.resourceRefs['workspace:role:master_data'] = 'original-workspace'
        expect(await h.service.healthy(application, h.installation)).toBe(true)
        await expect(h.service.pendingTemplates(application, h.installation)).resolves.toEqual([])
        const count = h.teams.size
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        expect(h.teams.size).toBe(count)
        expect(h.teams.get(id).workspaceId).toBe('original-workspace')
        expect(h.xperts.assertCanAuthorById).toHaveBeenCalledWith(id)
        h.xperts.assertCanAuthorById.mockRejectedValueOnce(new Error('denied'))
        await expect(h.service.ensure(application, h.installation, h.installation.workspaceId)).rejects.toThrow(
            'denied'
        )
        h.xperts.assertCanAuthorById.mockRejectedValueOnce(new Error('denied'))
        await expect(h.service.pendingTemplates(application, h.installation)).rejects.toThrow('denied')
    })
    it('keeps all suite roles and retry receipts inside each personal installation', async () => {
        const h = await harness()
        const app: PluginTemplateApplicationSummary = {
            ...application,
            scope: 'personal',
            config: { ...application.config, scope: ['organization', 'personal'] }
        }
        Object.assign(h.installation, { declaredScope: 'personal', ownerUserId: 'alice' })
        const other = Object.assign(new PluginApplicationInstallation(), h.installation, {
            id: 'installation-002',
            workspaceId: 'workspace-002',
            ownerUserId: 'bob',
            resourceRefs: {}
        })
        const first = await h.service.ensure(app, h.installation, h.installation.workspaceId)
        const second = await h.service.ensure(app, other, other.workspaceId)
        expect(first.id).not.toBe(second.id)
        const firstIds = new Set(Object.values(h.installation.resourceRefs))
        for (const [key, id] of Object.entries(other.resourceRefs)) {
            if (key === 'assistant' || key.startsWith('role:')) expect(firstIds.has(id)).toBe(false)
        }
        for (const [key, id] of Object.entries(other.resourceRefs)) {
            if (key === 'assistant' || key.startsWith('role:'))
                expect(h.teams.get(id).workspaceId).toBe('workspace-002')
        }
        await h.service.ensure(app, h.installation, h.installation.workspaceId)
        expect(h.teams.size).toBe(6)
    })

    it('validates all template provenance before creating resources', async () => {
        const h = await harness()
        await h.service.validate(application)
        expect(h.templates.getTemplateDetail.mock.calls.map((call) => call[0])).toEqual([
            `${pluginName}:coordinator`,
            `${pluginName}:quality`,
            `${pluginName}:master-data`
        ])
        h.templates.getTemplateDetail.mockResolvedValueOnce({ pluginName: '@example/other-app' })
        await expect(h.service.validate(application)).rejects.toThrow('application_suite_template_provenance_mismatch')
        expect(h.bus.execute).not.toHaveBeenCalled()
    })
    it('publishes independent Assistants without delegation, and retries without duplicates', async () => {
        const h = await harness()
        const coordinator = await h.service.ensure(application, h.installation, h.installation.workspaceId)
        expect(h.teams.size).toBe(3)
        const standaloneId = h.installation.resourceRefs['role:master_data']
        expect(h.teams.get(standaloneId).publishAt).toBeTruthy()
        expect(h.teams.get(standaloneId).workspaceId).toBe(coordinator.workspaceId)
        expect(coordinator.graph.nodes.filter((node) => node.type === 'xpert').map((node) => node.key)).toEqual([
            h.installation.resourceRefs['role:quality']
        ])
        expect(coordinator.graph.connections).toHaveLength(1)
        await expect(h.service.healthy(application, h.installation)).resolves.toBe(true)
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        expect(h.bus.execute).toHaveBeenCalledTimes(3)
        expect(coordinator.graph.connections).toHaveLength(1)
    })
    it('upgrades a role-only installation by adding the missing standalone Assistant', async () => {
        const h = await harness()
        const old = {
            ...application,
            config: {
                ...application.config,
                assistantSuite: { ...suite, version: '1', standaloneAssistants: undefined }
            }
        }
        const coordinator = await h.service.ensure(old, h.installation, h.installation.workspaceId)
        const originalId = coordinator.id
        const qualityId = h.installation.resourceRefs['role:quality']
        coordinator.description = 'Human-owned configuration'
        await expect(h.service.healthy(application, h.installation)).resolves.toBe(false)
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        expect(h.installation.xpertId).toBe(originalId)
        expect(h.installation.resourceRefs['role:quality']).toBe(qualityId)
        expect(coordinator.description).toBe('Human-owned configuration')
        expect(h.bus.execute).toHaveBeenCalledTimes(3)
        expect(h.installation.resourceRefs['suite:version']).toBe('2')
    })
    it('detects and repairs deleted standalone Assistants without replacing business roles', async () => {
        const h = await harness()
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        h.teams.delete(h.installation.resourceRefs['role:master_data'])
        await expect(h.service.healthy(application, h.installation)).resolves.toBe(false)
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        expect(h.bus.execute).toHaveBeenCalledTimes(4)
        await expect(h.service.healthy(application, h.installation)).resolves.toBe(true)
    })
    it('retains owned partial resources and resumes without duplicates after publication fails', async () => {
        const h = await harness()
        const old = {
            ...application,
            config: {
                ...application.config,
                assistantSuite: { ...suite, version: '1', standaloneAssistants: undefined }
            }
        }
        await h.service.ensure(old, h.installation, h.installation.workspaceId)
        const refs = { ...h.installation.resourceRefs }
        const existingIds = [...h.teams.keys()]
        h.xperts.publish.mockRejectedValueOnce(new Error('publish_failed'))
        await expect(h.service.ensure(application, h.installation, h.installation.workspaceId)).rejects.toThrow(
            'publish_failed'
        )
        expect(h.installation.resourceRefs).toMatchObject(refs)
        expect([...h.teams.keys()]).toEqual(expect.arrayContaining(existingIds))
        expect(h.xperts.delete).not.toHaveBeenCalled()
        const ids = [...h.teams.keys()]
        await expect(h.service.healthy(application, h.installation)).resolves.toBe(false)
        await h.service.ensure(application, h.installation, h.installation.workspaceId)
        expect([...h.teams.keys()]).toEqual(ids)
        await expect(h.service.healthy(application, h.installation)).resolves.toBe(true)
    })
    it.each(['tenantId', 'organizationId', 'workspaceId'] as const)(
        'rejects a standalone Assistant with mismatched %s',
        async (field) => {
            const h = await harness()
            await h.service.ensure(application, h.installation, h.installation.workspaceId)
            h.teams.get(h.installation.resourceRefs['role:master_data'])[field] = 'other-scope'
            await expect(h.service.healthy(application, h.installation)).resolves.toBe(false)
            await expect(h.service.ensure(application, h.installation, h.installation.workspaceId)).rejects.toThrow(
                'application_suite_scope_mismatch'
            )
            expect(h.xperts.delete).not.toHaveBeenCalled()
        }
    )
    it('publishes nested dependencies before callers and checks their bindings on repair', async () => {
        const nestedSuite: PluginMarketplaceAppAssistantSuite = {
            ...suite,
            coordinatorRoleKeys: ['quality'],
            roles: [
                { ...suite.roles[0], externalRoleKeys: ['writer'] },
                { key: 'writer', templateKey: 'writer', primaryAgentKey: 'Agent_Writer', externalRoleKeys: ['images'] },
                { key: 'images', templateKey: 'images', primaryAgentKey: 'Agent_Images' }
            ]
        }
        const nested = { ...application, config: { ...application.config, assistantSuite: nestedSuite } }
        const h = await harness(nestedSuite)
        const coordinator = await h.service.ensure(nested, h.installation, h.installation.workspaceId)
        const refs = { ...h.installation.resourceRefs }
        expect(h.xperts.publish.mock.calls.map(([id]) => id)).toEqual([
            refs['role:images'],
            refs['role:writer'],
            refs['role:quality'],
            refs['role:master_data'],
            coordinator.id
        ])
        expect(coordinator.graph.connections.map((edge) => edge.to)).toEqual([refs['role:quality']])
        const writer = h.teams.get(refs['role:writer'])
        expect(writer.graph.connections.map((edge) => edge.to)).toEqual([refs['role:images']])
        writer.graph.connections[0].required = false
        await expect(h.service.healthy(nested, h.installation)).resolves.toBe(false)
        await h.service.ensure(nested, h.installation, h.installation.workspaceId)
        expect(h.installation.resourceRefs).toEqual(refs)
        await expect(h.service.healthy(nested, h.installation)).resolves.toBe(true)
        writer.organizationId = 'other'
        await expect(h.service.healthy(nested, h.installation)).resolves.toBe(false)
    })
    it('repairs an entry-only installation in place', async () => {
        const h = await harness()
        const coordinator = await h.service.ensure(application, h.installation, h.installation.workspaceId)
        h.teams.delete(h.installation.resourceRefs['role:quality'])
        h.teams.delete(h.installation.resourceRefs['role:master_data'])
        coordinator.graph = { nodes: [], connections: [] }
        coordinator.slug = 'keep-original-slug'
        coordinator.environmentId = 'keep-environment'
        h.installation.resourceRefs = { assistant: coordinator.id }
        const repaired = await h.service.ensure(application, h.installation, h.installation.workspaceId)
        expect(repaired.id).toBe(coordinator.id)
        expect(repaired.slug).toBe('keep-original-slug')
        expect(repaired.draft).toBeNull()
        expect(h.xperts.publish).toHaveBeenLastCalledWith(coordinator.id, false, 'keep-environment', expect.any(String))
        expect(h.teams.size).toBe(3)
        await expect(h.service.healthy(application, h.installation)).resolves.toBe(true)
    })
})
