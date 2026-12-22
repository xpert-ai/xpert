import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import {
    IXpert,
    TXpertTeamDraft,
    LanguagesEnum,
    XpertTypeEnum,
    PluginTemplateApplicationSummary
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApplicationUpdateService } from './application-update.service'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { TemplateInstallationLocks } from '../template-installation/template-installation-locks'
import { XpertService } from '../../xpert/xpert.service'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { XpertSyncTemplateCommand } from '../../xpert/commands/sync-template.command'
import { XpertPublishCommand } from '../../xpert/commands/publish.command'
import { applicationReleaseSchema } from './application-update.schema'

const application: PluginTemplateApplicationSummary = {
    id: 'plugin:app',
    pluginName: 'plugin',
    appName: 'app',
    displayName: 'App',
    scope: 'organization',
    assistantTemplateKey: 'main',
    config: {
        scope: 'organization',
        assistantTemplateKey: 'main',
        workspace: { mode: 'dedicated', name: 'App' },
        assistantSuite: {
            version: 'v2',
            coordinatorAgentKey: 'Main',
            roles: [{ key: 'child', templateKey: 'child', primaryAgentKey: 'Child' }]
        }
    }
}
const operationId = '5ba81aa5-978e-4664-9f81-f66dcd3e5ddb'
const input = { pluginName: 'plugin', appName: 'app', operationId, resume: false }

describe('App update uses the shared suite release engine', () => {
    let service: ApplicationUpdateService, installation: PluginApplicationInstallation
    let teams: Map<string, IXpert>, events: string[], failPublish: boolean, locked: boolean
    let losePublishResponse: boolean
    const xperts = { assertCanAuthorById: jest.fn(), getTeam: jest.fn(), saveDraft: jest.fn() }
    const templates = { getTemplateDetail: jest.fn() }
    const repository = { findOneByOrFail: jest.fn(), update: jest.fn() }
    const commands = { execute: jest.fn() }
    const locks = {
        databaseForExecution: async () => ({
            transaction: async (run) => run({ query: async () => [{ acquired: !locked }] })
        })
    }
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            providers: [
                ApplicationUpdateService,
                { provide: XpertService, useValue: xperts },
                { provide: XpertTemplateService, useValue: templates },
                { provide: CommandBus, useValue: commands },
                { provide: TemplateInstallationLocks, useValue: locks },
                { provide: getRepositoryToken(PluginApplicationInstallation), useValue: repository }
            ]
        }).compile()
        service = module.get(ApplicationUpdateService)
    })
    it('hides update for a deleted assistant but keeps failures visible on actual updates', async () => {
        xperts.assertCanAuthorById.mockRejectedValueOnce(new NotFoundException())
        await expect(service.canUpdate(installation)).resolves.toBe(false)
        xperts.getTeam.mockRejectedValueOnce(new NotFoundException())
        await expect(service.canUpdate(installation)).resolves.toBe(false)
        xperts.assertCanAuthorById.mockRejectedValueOnce(new Error('database unavailable'))
        await expect(service.canUpdate(installation)).rejects.toThrow('database unavailable')
        xperts.assertCanAuthorById.mockRejectedValueOnce(new NotFoundException())
        await expect(service.progress(installation)).rejects.toBeInstanceOf(NotFoundException)
    })

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.English)
        failPublish = false
        losePublishResponse = false
        locked = false
        events = []
        installation = Object.assign(new PluginApplicationInstallation(), {
            id: 'installation',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            xpertId: 'main',
            status: 'ready',
            resourceRefs: { 'role:child': 'child', assistant: 'main', 'suite:version': 'v1' }
        })
        teams = new Map(
            ['main', 'child'].map((id) => {
                const agent = { key: id === 'main' ? 'Main' : 'Child', name: id }
                const team: IXpert = {
                    id,
                    slug: id,
                    type: XpertTypeEnum.Agent,
                    name: `custom-${id}`,
                    title: `Custom ${id}`,
                    tenantId: 'tenant',
                    organizationId: 'org',
                    workspaceId: 'workspace',
                    latest: true,
                    version: '1',
                    publishAt: new Date(),
                    environmentId: 'instance-env',
                    copilotModel: { copilotId: 'local', model: 'custom' },
                    agent,
                    options: { templateSource: { templateId: `plugin:${id}`, pluginName: 'plugin', templateKey: id } },
                    graph: {
                        nodes: [{ key: agent.key, type: 'agent', entity: agent, position: { x: 0, y: 0 } }],
                        connections: []
                    }
                }
                return [id, team]
            })
        )
        repository.findOneByOrFail.mockImplementation(async () => structuredClone(installation))
        repository.update.mockImplementation(async (_where, patch) => {
            Object.assign(installation, structuredClone(patch))
            return { affected: 1 }
        })
        xperts.assertCanAuthorById.mockResolvedValue(undefined)
        xperts.getTeam.mockImplementation(async (id: string) => structuredClone(teams.get(id)))
        xperts.saveDraft.mockImplementation(async (id: string, draft: TXpertTeamDraft) => {
            teams.get(id).draft = structuredClone(draft)
        })
        templates.getTemplateDetail.mockImplementation(async (id: string) => ({
            id,
            key: id,
            name: id.split(':')[1],
            pluginName: 'plugin',
            pluginVersion: '2',
            export_data: 'updated definition and skills'
        }))
        commands.execute.mockImplementation(async (command: XpertSyncTemplateCommand | XpertPublishCommand) => {
            const team = teams.get(command instanceof XpertSyncTemplateCommand ? command.xpertId : command.id)
            if (command instanceof XpertSyncTemplateCommand) {
                events.push(`sync:${team.id}`)
                const { graph, draft, ...instance } = team
                team.draft = { ...structuredClone(graph), team: structuredClone(instance) }
                return
            }
            if (command.resumePublished) {
                expect(command.expectedPublishedVersion).toBe(team.version)
                events.push(`resume:${team.id}`)
                return
            }
            events.push(`publish:${team.id}`)
            if (failPublish && team.id === 'main') throw new Error('publication failed')
            team.copilotModel = team.draft.team.copilotModel
            team.graph = { nodes: team.draft.nodes, connections: team.draft.connections }
            for (const node of team.graph.nodes) {
                if (node.type === 'agent' && node.entity.copilotModel)
                    node.entity.copilotModel = { referencedId: null, ...node.entity.copilotModel }
            }
            const primary = team.graph.nodes.find((node) => node.type === 'agent' && node.key === team.agent.key)
            if (primary?.type === 'agent') team.agent = primary.entity
            team.version = String(Number(team.version) + 1)
            team.draft = null
            if (losePublishResponse && team.id === 'child') throw new Error('publication response lost')
        })
    })
    afterEach(() => jest.restoreAllMocks())

    it('applies an explicitly adopted platform model before recording and publishing the suite', async () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('operator')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        const model = { copilotId: 'platform', model: 'next-model' }
        for (const team of teams.values()) {
            team.agent.copilotModel = { copilotId: 'previous', model: 'old-primary' }
            team.graph.nodes.push({
                key: 'Specialist',
                type: 'agent',
                position: { x: 0, y: 0 },
                entity: {
                    key: 'Specialist',
                    leaderKey: team.agent.key,
                    copilotModel: { copilotId: 'specialized', model: 'vision' }
                }
            })
            team.graph.connections.push({
                key: team.agent.key + '/Specialist',
                type: 'agent',
                from: team.agent.key,
                to: 'Specialist'
            })
        }
        const vision = { copilotId: 'vision-provider', model: 'visual-model' }
        await service.update(application, installation, '2', input, undefined, {
            primaryModel: model,
            visionModel: vision
        })
        expect([...teams.values()].every((team) => team.copilotModel.model === 'next-model')).toBe(true)
        for (const team of teams.values()) {
            expect(team.graph.nodes.find((node) => node.key === team.agent.key).entity).toMatchObject({
                copilotModel: model,
                copilotModelId: null
            })
            expect(team.graph.nodes.find((node) => node.key === 'Specialist').entity).toMatchObject({
                copilotModel: { copilotId: 'specialized', model: 'vision' },
                options: { fallback: { enabled: true, copilotModel: vision } }
            })
            expect(
                team.graph.nodes
                    .filter((node) => node.type === 'agent')
                    .every((node) => node.entity.options.fallback.copilotModel.model === vision.model)
            ).toBe(true)
        }
        expect(installation.updateRelease.status).toBe('completed')
    })

    it('prepares the whole suite, publishes children first and preserves instance models/environment', async () => {
        const result = await service.update(application, installation, '2', input)
        expect(result.status).toBe('completed')
        expect(result.completed).toBe(2)
        expect(events).toEqual(['sync:child', 'sync:main', 'publish:child', 'publish:main'])
        expect(teams.get('main')).toMatchObject({
            id: 'main',
            name: 'custom-main',
            environmentId: 'instance-env',
            copilotModel: { model: 'custom' }
        })
        expect(installation.resourceRefs['suite:version']).toBe('v2')
        expect(JSON.stringify(installation.updateRelease)).not.toContain('custom-main')
        await service.update(application, installation, '2', input)
        expect(events).toHaveLength(4)
    })

    const standaloneApp = (): PluginTemplateApplicationSummary => ({
        ...application,
        config: {
            ...application.config,
            assistantSuite: {
                version: 'v2',
                coordinatorAgentKey: 'Main',
                roles: [],
                coordinatorRoleKeys: [],
                standaloneAssistants: application.config.assistantSuite.roles
            }
        }
    })

    it('explicitly associates an existing standalone Assistant without moving or recreating it', async () => {
        delete installation.resourceRefs['role:child']
        teams.get('child').workspaceId = 'daily-workspace'
        const result = await service.update(standaloneApp(), installation, '2', {
            ...input,
            standaloneBindings: [{ key: 'child', xpertId: 'child' }]
        })
        expect(result.completed).toBe(2)
        expect(installation.resourceRefs).toMatchObject({
            'role:child': 'child',
            'workspace:role:child': 'daily-workspace'
        })
        expect(teams.get('child')).toMatchObject({ id: 'child', workspaceId: 'daily-workspace', slug: 'child' })
        expect(teams.get('main').graph.connections).toEqual([])
        events = []
        await service.update(standaloneApp(), installation, '2', { ...input, operationId: 'next' })
        expect(events).toEqual(['sync:child', 'sync:main', 'publish:child', 'publish:main'])
    })

    it.each(['permission', 'organization', 'provenance', 'draft', 'delegated'])(
        'rejects invalid standalone binding: %s',
        async (failure) => {
            delete installation.resourceRefs['role:child']
            if (failure === 'permission') xperts.assertCanAuthorById.mockRejectedValue(new ForbiddenException())
            if (failure === 'organization') teams.get('child').organizationId = 'foreign'
            if (failure === 'provenance') teams.get('child').options.templateSource.templateKey = 'unrelated'
            if (failure === 'draft') {
                const team = teams.get('child')
                team.draft = { team, ...team.graph }
            }
            await expect(
                service.update(failure === 'delegated' ? application : standaloneApp(), installation, '2', {
                    ...input,
                    standaloneBindings: [{ key: 'child', xpertId: 'child' }]
                })
            ).rejects.toThrow()
            expect(events).toEqual([])
            expect(repository.update).not.toHaveBeenCalled()
        }
    )

    it('resumes a failed associated update using persisted membership and rechecks its workspace', async () => {
        delete installation.resourceRefs['role:child']
        teams.get('child').workspaceId = 'daily-workspace'
        failPublish = true
        await expect(
            service.update(standaloneApp(), installation, '2', {
                ...input,
                standaloneBindings: [{ key: 'child', xpertId: 'child' }]
            })
        ).rejects.toThrow()
        failPublish = false
        await service.update(standaloneApp(), installation, '2', { ...input, resume: true })
        expect(events.filter((event) => event === 'publish:child')).toHaveLength(1)
        teams.get('child').workspaceId = 'moved'
        await expect(
            service.update(standaloneApp(), installation, '2', { ...input, operationId: 'next' })
        ).rejects.toThrow()
    })

    it('persists failure and resumes without synchronizing or publishing successful children twice', async () => {
        failPublish = true
        await expect(service.update(application, installation, '2', input)).rejects.toThrow()
        expect(installation.updateRelease.status).toBe('failed')
        expect((await service.progress(installation)).completed).toBe(1)
        failPublish = false
        const resumed = await service.update(application, installation, '2', { ...input, resume: true })
        expect(resumed.status).toBe('completed')
        expect(events.filter((x) => x === 'sync:child')).toHaveLength(1)
        expect(events.filter((x) => x === 'publish:child')).toHaveLength(1)
    })

    it('retains the publication comparison hash through persisted-schema parsing and resumes mixed Agent models', async () => {
        for (const team of teams.values()) {
            team.agent.copilotModel = { copilotId: 'new', model: 'new' }
            team.graph.nodes.push({
                key: 'Existing',
                type: 'agent',
                position: { x: 0, y: 0 },
                entity: {
                    key: 'Existing',
                    leaderKey: team.agent.key,
                    copilotModel: { copilotId: 'existing', model: 'existing', referencedId: null }
                }
            })
        }
        losePublishResponse = true
        await expect(service.update(application, installation, '2', input)).rejects.toThrow()
        const parsed = applicationReleaseSchema.parse(JSON.parse(JSON.stringify(installation.updateRelease)))
        expect(parsed.receipt.entries.child.publishedGraphHash).toMatch(/^[a-f0-9]{64}$/)
        installation.updateRelease = parsed
        losePublishResponse = false
        const resumed = await service.update(application, installation, '2', { ...input, resume: true })
        expect(resumed.status).toBe('completed')
        expect(events.filter((event) => event === 'publish:child')).toHaveLength(1)
        expect(events.filter((event) => event === 'sync:child')).toHaveLength(1)
        expect(events).toContain('resume:child')
        expect(teams.get('child').version).toBe('2')
    })

    it('rejects permission loss and cross-scope targets before mutating any Assistant', async () => {
        xperts.assertCanAuthorById.mockImplementation(async (id: string) => {
            if (id === 'child') throw new ForbiddenException()
        })
        await expect(service.update(application, installation, '2', input)).rejects.toThrow()
        expect(events).toEqual([])
        xperts.assertCanAuthorById.mockResolvedValue(undefined)
        teams.get('child').organizationId = 'other'
        await expect(service.update(application, installation, '2', { ...input, resume: true })).rejects.toThrow()
        expect(events).toEqual([])
    })

    it('refuses unpublished instance drafts before claiming or mutating a release', async () => {
        const team = teams.get('child')
        team.draft = { team, ...team.graph }
        await expect(service.update(application, installation, '2', input)).rejects.toThrow()
        expect(events).toEqual([])
        expect(repository.update).not.toHaveBeenCalled()
    })

    it('does not mutate Assistants when initialization wins the atomic claim', async () => {
        repository.update.mockResolvedValueOnce({ affected: 0 })
        await expect(service.update(application, installation, '2', input)).rejects.toThrow()
        expect(events).toEqual([])
    })

    it('prevents another replica or a new release from replacing unfinished checkpoints', async () => {
        locked = true
        await expect(service.update(application, installation, '2', input)).rejects.toThrow()
        expect(repository.update).not.toHaveBeenCalled()
        locked = false
        failPublish = true
        await expect(service.update(application, installation, '2', input)).rejects.toThrow()
        const checkpoint = structuredClone(installation.updateRelease)
        await expect(
            service.update(application, installation, '2', { ...input, operationId: 'other' })
        ).rejects.toThrow()
        expect(installation.updateRelease).toEqual(checkpoint)
    })
})
