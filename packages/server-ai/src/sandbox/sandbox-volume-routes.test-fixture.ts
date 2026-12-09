import { ForbiddenException, type ExecutionContext, UnauthorizedException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'
import { I18nService } from 'nestjs-i18n'
import { VOLUME_CLIENT, VolumeHandle as RuntimeVolumeHandle } from '../shared/volume/volume'
import { WorkspacePathMapperFactory } from '../shared/volume/workspace-path-mapper.factory'
import { SuperAdminOrganizationScopeService } from '../shared/super-admin-organization-scope.service'
import { SandboxManagedServiceService } from './sandbox-managed-service.service'
import { SandboxConversationContextService } from './sandbox-conversation-context.service'
import { SandboxPreviewSessionService } from './sandbox-preview-session.service'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { SandboxController } from './sandbox.controller'

type RouteFixture = {
    commandBus: object
    queryBus: object
    sandboxConversationContextService: object
    sandboxManagedServiceService: object
    sandboxPreviewSessionService: object
    organizationScopeService: object
    projectAccessService: { assertCanRead: jest.Mock }
    volumeClient: { resolve: jest.Mock }
}

export function registerVolumeRouteTests(fixture: () => RouteFixture) {
    let commandBus: RouteFixture['commandBus']
    let queryBus: RouteFixture['queryBus']
    let sandboxConversationContextService: RouteFixture['sandboxConversationContextService']
    let sandboxManagedServiceService: RouteFixture['sandboxManagedServiceService']
    let sandboxPreviewSessionService: RouteFixture['sandboxPreviewSessionService']
    let organizationScopeService: RouteFixture['organizationScopeService']
    let projectAccessService: RouteFixture['projectAccessService']
    let volumeClient: RouteFixture['volumeClient']
    describe('registered volume routes', () => {
        beforeEach(() => {
            ;({
                commandBus,
                queryBus,
                sandboxConversationContextService,
                sandboxManagedServiceService,
                sandboxPreviewSessionService,
                organizationScopeService,
                projectAccessService,
                volumeClient
            } = fixture())
        })
        it('keeps the Project route authenticated while the compatibility wildcard remains public', () => {
            expect(Reflect.getMetadata('isPublic', SandboxController.prototype.getProjectVolumeFile)).not.toBe(true)
            expect(Reflect.getMetadata('isPublic', SandboxController.prototype.getVolumeFile)).toBe(true)
        })

        it('routes anonymous Project URLs to the authenticated Project handler', async () => {
            const app = await startRouteTestApp()
            try {
                const response = await fetch(`${await app.getUrl()}/volume/project/project-1/project.md`)
                expect(response.status).toBe(401)
                expect(projectAccessService.assertCanRead).not.toHaveBeenCalled()
            } finally {
                await app.close()
            }
        })

        it.each([
            'runtime-jobs/job-1/.platform/inputs/source.snapshot',
            'plugin-operations/user-1/operation-1/private.txt'
        ])('rejects isolated execution files through the anonymous volume route: %s', async (filePath) => {
            const app = await startRouteTestApp()
            try {
                const response = await fetch(`${await app.getUrl()}/volume/${filePath}`)
                expect(response.status).toBe(403)
                expect(RuntimeVolumeHandle.openFileSnapshot).not.toHaveBeenCalled()
            } finally {
                await app.close()
            }
        })

        it.each(['non-member', 'removed member', 'cross-tenant actor'])(
            'rejects a %s through the registered Project route',
            async () => {
                projectAccessService.assertCanRead.mockRejectedValueOnce(new ForbiddenException('project unavailable'))
                const app = await startRouteTestApp()
                try {
                    const response = await fetch(`${await app.getUrl()}/volume/project/project-1/project.md`, {
                        headers: { authorization: 'Bearer test' }
                    })
                    expect(response.status).toBe(403)
                    expect(projectAccessService.assertCanRead).toHaveBeenCalledWith('project-1')
                    expect(volumeClient.resolve).not.toHaveBeenCalled()
                } finally {
                    await app.close()
                }
            }
        )

        it.each(['project.md', 'skills/pdf/SKILL.md', 'shared/report.txt', 'agents/xpert-1/output.txt'])(
            'protects Project content through the registered route: %s',
            async (filePath) => {
                volumeClient.resolve.mockReturnValue({ serverRoot: '/missing/project-1' })
                const app = await startRouteTestApp()
                try {
                    const response = await fetch(`${await app.getUrl()}/volume/project/project-1/${filePath}`, {
                        headers: { authorization: 'Bearer test' }
                    })
                    expect(response.status).toBe(404)
                    expect(projectAccessService.assertCanRead).toHaveBeenCalledWith('project-1')
                    expect(volumeClient.resolve).toHaveBeenCalledWith({
                        tenantId: 'tenant-1',
                        catalog: 'projects',
                        projectId: 'project-1'
                    })
                } finally {
                    await app.close()
                }
            }
        )

        it('rejects a caller-selected tenant through the registered Project route', async () => {
            const app = await startRouteTestApp()
            try {
                const response = await fetch(
                    `${await app.getUrl()}/volume/project/project-1/shared/report.txt?tenant=tenant-2`,
                    { headers: { authorization: 'Bearer test' } }
                )
                expect(response.status).toBe(403)
                expect(volumeClient.resolve).not.toHaveBeenCalled()
            } finally {
                await app.close()
            }
        })

        it('ignores a matching tenant hint when resolving the registered Project route', async () => {
            volumeClient.resolve.mockReturnValue({ serverRoot: '/missing/project-1' })
            const app = await startRouteTestApp()
            try {
                const response = await fetch(
                    `${await app.getUrl()}/volume/project/project-1/shared/report.txt?tenant=tenant-1`,
                    { headers: { authorization: 'Bearer test' } }
                )
                expect(response.status).toBe(404)
                expect(volumeClient.resolve).toHaveBeenCalledWith({
                    tenantId: 'tenant-1',
                    catalog: 'projects',
                    projectId: 'project-1'
                })
            } finally {
                await app.close()
            }
        })

        it('rejects an anonymous Xpert symlink whose canonical target is Project content', async () => {
            const close = jest.fn().mockResolvedValue(undefined)
            jest.spyOn(RuntimeVolumeHandle, 'openFileSnapshot').mockResolvedValueOnce({
                fileHandle: { close } as never,
                filePath: '/sandbox/tenant-1/project/project-1/project.md',
                volumeRelativePath: 'project/project-1/project.md',
                descriptorPath: '/proc/self/fd/12',
                fileStat: { isFile: () => true, size: 1 } as never
            })
            const app = await startRouteTestApp()
            try {
                const response = await fetch(
                    `${await app.getUrl()}/volume/xpert/xpert-1/project-link/project.md?tenant=tenant-1`
                )
                expect(response.status).toBe(403)
                expect(close).toHaveBeenCalledTimes(1)
            } finally {
                await app.close()
            }
        })

        it('keeps the old shared Xpert URL on the anonymous compatibility route', async () => {
            const app = await startRouteTestApp()
            try {
                const response = await fetch(`${await app.getUrl()}/volume/xpert/xpert-1/report.txt?tenant=tenant-1`)
                expect(response.status).toBe(404)
                expect(projectAccessService.assertCanRead).not.toHaveBeenCalled()
                expect(RuntimeVolumeHandle.openFileSnapshot).toHaveBeenCalledWith(
                    '/sandbox/tenant-1',
                    'xpert/xpert-1/report.txt'
                )
            } finally {
                await app.close()
            }
        })

        async function startRouteTestApp() {
            const moduleRef = await Test.createTestingModule({
                controllers: [SandboxController],
                providers: [
                    { provide: I18nService, useValue: {} },
                    { provide: CommandBus, useValue: commandBus },
                    { provide: QueryBus, useValue: queryBus },
                    { provide: SandboxConversationContextService, useValue: sandboxConversationContextService },
                    { provide: SandboxManagedServiceService, useValue: sandboxManagedServiceService },
                    { provide: SandboxPreviewSessionService, useValue: sandboxPreviewSessionService },
                    { provide: SuperAdminOrganizationScopeService, useValue: organizationScopeService },
                    { provide: WorkspacePathMapperFactory, useValue: {} },
                    { provide: XpertProjectAccessService, useValue: projectAccessService },
                    { provide: VOLUME_CLIENT, useValue: volumeClient }
                ]
            }).compile()
            const app = moduleRef.createNestApplication()
            app.useGlobalGuards({
                canActivate(context: ExecutionContext) {
                    if (Reflect.getMetadata('isPublic', context.getHandler())) return true
                    const request = context.switchToHttp().getRequest<Request>()
                    if (request.headers.authorization) return true
                    throw new UnauthorizedException()
                }
            })
            await app.listen(0, '127.0.0.1')
            return app
        }
    })
}
