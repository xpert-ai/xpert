jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { AIPermissionsEnum, type IUser, type TXpertProjectAccessRole } from '@xpert-ai/contracts'
import { RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import type { INestApplication } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import type { NextFunction, Request, Response } from 'express'
import { RequestContextMiddleware as LegacyContextMiddleware } from '../../../../../server/src/core/context/request-context.middleware'
import { EndpointPermissionInterceptor } from '../../../../../server/src/shared/guards/endpoint-permission.interceptor'
import { noAssistantPrincipal } from '../../../xpert/assistant-principal/testing/no-assistant-principal.fixture'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { ProjectPipelineCatalogController } from './pipeline-catalog.controller'
import { ProjectPipelineCatalogService } from './pipeline-catalog.service'

describe('Pipeline configuration HTTP Project permissions', () => {
    let app: INestApplication, base: string
    let actor: IUser | undefined, organizationId: string
    const bindingId = randomUUID()
    const project = { id: 'project', ownerId: 'owner', tenantId: 'tenant', organizationId: 'org', status: 'active' }
    const memberships = new Map<string, TXpertProjectAccessRole>()
    const catalog = {
        list: jest.fn(async () => ({ items: [] })),
        configure: jest.fn(async () => ({ bindingId, revision: 1 })),
        bindings: jest.fn(async () => ({ items: [{ id: bindingId }], next: null })),
        binding: jest.fn(async () => ({ id: bindingId }))
    }
    const projects = {
        findOne: jest.fn(async ({ where }: { where: { id: string; tenantId: string; organizationId: string } }) =>
            where.id === project.id &&
            where.tenantId === project.tenantId &&
            where.organizationId === project.organizationId
                ? project
                : null
        )
    }
    const members = {
        findOne: jest.fn(
            async ({
                where
            }: {
                where: { projectId: string; userId: string; tenantId: string; organizationId: string }
            }) => {
                const role = memberships.get(where.userId)
                return role &&
                    where.projectId === project.id &&
                    where.tenantId === project.tenantId &&
                    where.organizationId === project.organizationId
                    ? { role }
                    : null
            }
        )
    }
    const selectActor = (id: string, grants: AIPermissionsEnum[] = []) => {
        actor = {
            id,
            tenantId: 'tenant',
            roleId: 'role',
            role: {
                id: 'role',
                rolePermissions: grants.map((permission) => ({
                    permission,
                    enabled: true,
                    tenantId: 'tenant',
                    roleId: 'role'
                }))
            }
        } as IUser
    }
    const configure = (extra = {}) =>
        fetch(`${base}/catalog/configure`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                requestId: randomUUID(),
                contributionKey: 'skill_engineering',
                templateRef: 'skill_engineering.delivery@1.0.0',
                appointmentIds: {},
                parameters: {},
                ...extra
            })
        })

    beforeAll(async () => {
        const access = new XpertProjectAccessService(
            projects as never,
            members as never,
            {} as never,
            noAssistantPrincipal
        )
        const module = await Test.createTestingModule({
            controllers: [ProjectPipelineCatalogController],
            providers: [
                { provide: XpertProjectAccessService, useValue: access },
                { provide: ProjectPipelineCatalogService, useValue: catalog }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        app.use((request: Request, _response: Response, next: NextFunction) => {
            request.user = actor
            request.headers['organization-id'] = organizationId
            next()
        })
        for (const middleware of [new LegacyContextMiddleware(), new RequestContextMiddleware()])
            app.use(middleware.use.bind(middleware))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        base = `${await app.getUrl()}/project/pipelines`
    })
    beforeEach(() => {
        jest.clearAllMocks()
        memberships.clear()
        organizationId = 'org'
        project.status = 'active'
        selectActor('owner')
    })
    afterAll(async () => app?.close())

    it.each(['owner', 'manager'])(
        'allows the Project %s through every configuration route without organization-wide grants',
        async (id) => {
            selectActor(id)
            if (id === 'manager') memberships.set(id, 'manager')
            for (const suffix of [
                'catalog?protocol=3',
                'configurations?protocol=3',
                `configurations/${bindingId}?protocol=3`
            ])
                expect((await fetch(`${base}/${suffix}`)).status).toBe(200)
            expect((await configure()).status).toBe(200)
            expect(catalog.configure).toHaveBeenCalledWith(
                { projectId: 'project', actor: { tenantId: 'tenant', organizationId: 'org', userId: id } },
                expect.objectContaining({ contributionKey: 'skill_engineering' }),
                false,
                undefined
            )
        }
    )
    it.each(['editor', 'member'] as const)(
        'allows %s catalog discovery but denies configuration reads and writes',
        async (role) => {
            selectActor('reader')
            memberships.set('reader', role)
            expect((await fetch(`${base}/catalog`)).status).toBe(200)
            for (const suffix of ['configurations', `configurations/${bindingId}`])
                expect((await fetch(`${base}/${suffix}`)).status).toBe(403)
            expect((await configure()).status).toBe(403)
            expect(catalog.configure).not.toHaveBeenCalled()
            expect(catalog.bindings).not.toHaveBeenCalled()
            expect(catalog.binding).not.toHaveBeenCalled()
        }
    )
    it('does not grant a nonmember access through an organization-wide management permission', async () => {
        selectActor('outsider', [AIPermissionsEnum.XPERT_PROJECT_MANAGE])
        expect((await fetch(`${base}/catalog`)).status).toBe(403)
        expect((await configure()).status).toBe(403)
        expect(catalog.list).not.toHaveBeenCalled()
        expect(catalog.configure).not.toHaveBeenCalled()
    })
    it('rechecks membership after a successful configuration request', async () => {
        selectActor('manager')
        memberships.set('manager', 'manager')
        expect((await configure()).status).toBe(200)
        memberships.delete('manager')
        expect((await configure()).status).toBe(403)
        expect(catalog.configure).toHaveBeenCalledTimes(1)
    })
    it.each(['anonymous', 'tenant', 'organization'])(
        'denies %s scope mismatches before configuration access',
        async (scope) => {
            if (scope === 'anonymous') actor = undefined
            else if (scope === 'tenant') actor!.tenantId = 'other-tenant'
            else organizationId = 'other-org'
            expect((await fetch(`${base}/configurations`)).status).toBe(403)
            expect((await configure()).status).toBe(403)
            expect(catalog.bindings).not.toHaveBeenCalled()
            expect(catalog.configure).not.toHaveBeenCalled()
        }
    )
    it('denies configuration changes to an archived Project', async () => {
        project.status = 'archived'
        expect((await configure()).status).toBe(403)
        expect(catalog.configure).not.toHaveBeenCalled()
    })
    it('rejects client-supplied actor scope at the HTTP boundary', async () => {
        expect((await configure({ actor: { userId: 'other-user' } })).status).toBe(400)
        expect(catalog.configure).not.toHaveBeenCalled()
    })
})
