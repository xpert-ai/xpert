import { randomUUID } from 'node:crypto'
import { ForbiddenException, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { PluginApplicationService } from '../application/plugin-application.service'
import { ApplicationRoleSharingService } from './role-sharing.service'
import { ApplicationRoleSharingController } from './role-sharing.controller'

const scope = { pluginName: '@example/app', appName: 'test', installationScope: 'organization' }
const query = new URLSearchParams(scope).toString()
const key = 'assistant:role:reviewer'
const user = randomUUID()
const selection = { userIds: [user], groupIds: [], revision: null }
const initialization = {
    ...scope,
    operationId: randomUUID(),
    roleAssignments: { [key]: { roleKey: 'reviewer', appointmentId: null } }
}
const input = { initialization, sharing: { [key]: selection } }

describe('Organization Assistant sharing setup HTTP boundary', () => {
    const applications = { resolveSharingApplication: jest.fn(), initialize: jest.fn() }
    const sharing = { form: jest.fn(), candidates: jest.fn() }
    let app: INestApplication
    let url: string
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [ApplicationRoleSharingController],
            providers: [
                { provide: PluginApplicationService, useValue: applications },
                { provide: ApplicationRoleSharingService, useValue: sharing }
            ]
        }).compile()
        app = module.createNestApplication()
        await app.listen(0, '127.0.0.1')
        url = (await app.getUrl()) + '/plugin-applications/'
    })
    afterAll(() => app.close())
    beforeEach(() => {
        jest.resetAllMocks()
        applications.resolveSharingApplication.mockResolvedValue({ application: scope })
        applications.initialize.mockResolvedValue({ status: 'ready' })
        sharing.form.mockResolvedValue({ canManage: true, rows: {} })
        sharing.candidates.mockResolvedValue({ items: [], total: 0 })
    })
    const submit = (body: object) =>
        fetch(url + 'initialize-with-sharing', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
    it('checks the setup scope and converts directory queries without accepting organization overrides', async () => {
        expect((await fetch(url + 'role-sharing?' + query)).status).toBe(200)
        expect(sharing.form).toHaveBeenCalledWith({ application: scope })
        expect((await fetch(url + 'role-sharing/users?' + query + '&search=%20Alice%20&skip=30')).status).toBe(200)
        expect(sharing.candidates).toHaveBeenCalledWith({ ...scope, search: 'Alice', skip: 30 }, false)
        expect((await fetch(url + 'role-sharing/groups?' + query)).status).toBe(200)
        expect(sharing.candidates).toHaveBeenLastCalledWith({ ...scope, search: '', skip: 0 }, true)
        expect((await fetch(url + 'role-sharing/users?' + query + '&organizationId=' + user)).status).toBe(400)
        expect((await fetch(url + 'role-sharing/groups?' + query + '&skip=-1')).status).toBe(400)
        expect((await fetch(url + 'role-sharing?' + query.replace('organization', 'personal'))).status).toBe(400)
    })
    it('keeps lookup forbidden when application initialization is forbidden', async () => {
        applications.resolveSharingApplication.mockRejectedValue(new ForbiddenException())
        expect((await fetch(url + 'role-sharing/users?' + query)).status).toBe(403)
        expect(sharing.candidates).not.toHaveBeenCalled()
    })
    it('binds a separate sharing selection to declared assignments and preserves authorization errors', async () => {
        expect((await submit(input)).status).toBe(201)
        expect(applications.initialize).toHaveBeenCalledWith(initialization, {}, input.sharing)
        applications.initialize.mockRejectedValue(new ForbiddenException())
        expect((await submit(input)).status).toBe(403)
    })
    it.each([
        { ...input, organizationId: user },
        { ...input, initialization: { ...initialization, installationScope: 'personal' } },
        { ...input, initialization: { ...initialization, roleAssignments: {} } },
        {
            ...input,
            initialization: { ...initialization, roleAssignments: { [key]: { roleKey: null, appointmentId: null } } }
        },
        { ...input, sharing: {} },
        { ...input, sharing: { [key]: { ...selection, xpertId: user } } },
        { ...input, sharing: { [key]: { ...selection, revision: 'wrong' } } },
        { ...input, sharing: { [key]: { ...selection, userIds: [user, user] } } },
        { ...input, sharing: { [key]: { ...selection, groupIds: ['invalid'] } } }
    ])('rejects malformed or mismatched role sharing before setup %#', async (body) => {
        expect((await submit(body)).status).toBe(400)
        expect(applications.initialize).not.toHaveBeenCalled()
    })
})
