import { XpertService } from '../../xpert/xpert.service'
import { XpertProfileIdentityService } from '../../xpert/profile/index'
import { ApplicationRuntimeService } from '../../plugin-resource/application-runtime/application-runtime.service'
import { XpertProjectXpertBindingService } from '../../xpert-project/services/project-xpert-binding.service'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Test } from '@nestjs/testing'
import { ProjectPolicy } from '../../authorization/project.policy'
import { reports } from '../../authorization/project-plugin-reads.test-fixture'
import { pluginReadKey } from '../../authorization/project-plugin-reads'
import { AgentViewHostDefinition } from './agent-view-host.definition'
import { timeline, files } from '../../xpert-project/views/project-views'
import {
    AIPermissionsEnum,
    XpertTypeEnum,
    XpertResolvedViewHostContext,
    XpertViewHostContext
} from '@xpert-ai/contracts'
import { PublicPluginViews, AuthorizationModule, type PolicyScope } from '@xpert-ai/server-core'
import { ForbiddenException } from '@nestjs/common'
import { XpertProjectService } from '../../xpert-project/project.service'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { ProjectViewHostDefinition } from './project-view-host.definition'

describe('ProjectViewHostDefinition', () => {
    afterEach(() => jest.restoreAllMocks())

    it('projects a single scoped policy batch onto both member hosts and denies missing role evidence', async () => {
        const load = jest.fn(async (scope: PolicyScope) => ({
            ...scope,
            rules: [
                { action: 'file.read', effect: 'allow' },
                { action: 'task.read', effect: 'allow' },
                { action: 'task.update', effect: 'allow' },
                { action: 'file.download', effect: 'deny' },
                { action: pluginReadKey(reports), effect: 'allow' },
                { action: pluginReadKey(reports, 'summary'), effect: 'allow' },
                { action: pluginReadKey(reports, 'report.preview'), effect: 'deny' }
            ]
        }))
        class Source {
            load = load
        }
        const project = { id: 'p', name: 'Project', status: 'active' }
        const membership = { project, role: 'editor' }
        const module = await Test.createTestingModule({
            imports: [AuthorizationModule.forRoot([ProjectPolicy], { source: Source })],
            providers: [
                ProjectViewHostDefinition,
                AgentViewHostDefinition,
                { provide: PublicPluginViews, useValue: { list: async () => [reports] } },
                {
                    provide: XpertProjectAccessService,
                    useValue: { assertCanRead: async () => membership, assertCanUseXpert: async () => membership }
                },
                { provide: XpertProjectService, useValue: { findOne: async () => project } },
                { provide: XpertProjectXpertBindingService, useValue: { normalize: jest.fn() } },
                {
                    provide: XpertService,
                    useValue: { findOneByIdWithinTenant: async () => ({ id: 'a', type: XpertTypeEnum.Agent }) }
                },
                {
                    provide: XpertProfileIdentityService,
                    useValue: { resolve: async () => ({ instanceId: 'a', currentId: 'a', versionIds: ['a'] }) }
                },
                { provide: ApplicationRuntimeService, useValue: { resolveInstallation: async () => null } }
            ]
        })
            .useMocker(() => ({}))
            .compile()
        try {
            jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'editor', tenantId: 't' })
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
            for (const host of [module.get(ProjectViewHostDefinition), module.get(AgentViewHostDefinition)]) {
                const resolved =
                    host instanceof AgentViewHostDefinition
                        ? await host.resolve('a', { runtimeScope: { projectId: 'p' } })
                        : await host.resolve('p')
                const context: XpertResolvedViewHostContext = {
                    ...resolved.context,
                    tenantId: 't',
                    organizationId: 'org',
                    userId: 'editor',
                    hostType: host.hostType,
                    hostId: resolved.hostSnapshot.id,
                    slots: host.slots
                }
                const access = await resolved.permissions(context)
                expect(access?.levels).toEqual(['read', 'edit'])
                expect(access?.allows?.(timeline.viewKey, 'change')).toBe(true)
                expect(access?.allows?.(timeline.viewKey, 'pipeline-retry')).toBe(false)
                expect(access?.allows?.(files.viewKey, 'read')).toBe(true)
                expect(access?.allows?.(files.viewKey, 'download')).toBe(false)
                expect(access?.allows?.(reports.viewKey)).toBe(true)
                expect(access?.allows?.(reports.viewKey, 'summary')).toBe(true)
                expect(access?.allows?.(reports.viewKey, 'report.preview')).toBe(false)
                context.runtimeScope.projectAccess = null
                await expect(resolved.permissions(context)).rejects.toThrow(ForbiddenException)
            }
            expect(load).toHaveBeenCalledTimes(2)
            expect(load).toHaveBeenCalledWith({
                tenantId: 't',
                organizationId: 'org',
                resourceKind: 'project',
                resourceId: 'p'
            })
        } finally {
            await module.close()
        }
    })

    it('rejects a Project view host when the caller has global view permission but is not a Project member', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission === AIPermissionsEnum.CHAT_VIEW
        )
        const projectAccessService = {
            assertCanRead: jest.fn().mockRejectedValue(new ForbiddenException())
        }
        const definition = new ProjectViewHostDefinition(
            {} as XpertProjectService,
            projectAccessService as unknown as XpertProjectAccessService,
            {} as never,
            {} as never,
            { evaluateMany: jest.fn() }
        )

        await expect(definition.canRead({ hostId: 'victim-project' } as XpertViewHostContext)).resolves.toBe(false)
        expect(projectAccessService.assertCanRead).toHaveBeenCalledWith('victim-project')
    })

    it('allows a Project member with the required global permission', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission === AIPermissionsEnum.XPERT_EDIT
        )
        const projectAccessService = {
            assertCanRead: jest.fn().mockResolvedValue({ project: { id: 'project-1' }, role: 'member' })
        }
        const definition = new ProjectViewHostDefinition(
            {} as XpertProjectService,
            projectAccessService as unknown as XpertProjectAccessService,
            {} as never,
            {} as never,
            { evaluateMany: jest.fn() }
        )

        await expect(definition.canRead({ hostId: 'project-1' } as XpertViewHostContext)).resolves.toBe(true)
    })

    it('aggregates bound expert features and makes archived Projects read-only', async () => {
        const projectService = {
            findOne: jest.fn().mockResolvedValue({
                id: 'project-1',
                name: 'Project One',
                status: 'archived',
                workspaceId: 'workspace-1',
                xperts: [
                    {
                        id: 'xpert-1',
                        name: 'DOCX Expert',
                        features: { docx_editor: { enabled: true } }
                    },
                    {
                        id: 'xpert-2',
                        name: 'Office Expert',
                        features: { office_editor: { enabled: true } }
                    }
                ]
            })
        }
        const projectAccessService = {
            assertCanRead: jest.fn().mockResolvedValue({ role: 'owner' })
        }
        const xpertBindingService = { normalize: jest.fn().mockResolvedValue(undefined) }
        const definition = new ProjectViewHostDefinition(
            projectService as never,
            projectAccessService as never,
            xpertBindingService as never,
            { get: jest.fn() } as never,
            { evaluateMany: jest.fn() }
        )

        const resolved = await definition.resolve('project-1')

        expect(xpertBindingService.normalize).toHaveBeenCalled()
        expect(resolved.context.capabilities).toEqual({
            features: ['docx_editor', 'office_editor'],
            featureProviders: {
                docx_editor: [{ xpertId: 'xpert-1', name: 'DOCX Expert' }],
                office_editor: [{ xpertId: 'xpert-2', name: 'Office Expert' }]
            }
        })
        expect(resolved.context.runtimeScope).toMatchObject({
            projectId: 'project-1',
            dataScopeKey: 'project:project-1',
            projectAccess: { role: 'owner', canRead: true, canEdit: false, canManage: false },
            workspaceFiles: { catalog: 'projects', scopeId: 'project-1', projectId: 'project-1' }
        })
    })
})
