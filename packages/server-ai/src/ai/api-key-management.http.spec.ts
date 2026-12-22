jest.mock('../xpert-workspace/workspace-access.service', () => ({
    XpertWorkspaceAccessService: class XpertWorkspaceAccessService {}
}))
jest.mock('../knowledgebase/management/knowledgebase.service', () => ({
    KnowledgebaseService: class KnowledgebaseService {}
}))

import { randomUUID } from 'node:crypto'
import { ForbiddenException, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApiKeyService } from '@xpert-ai/server-core'
import { KnowledgebaseApiKeyController } from '../knowledgebase/management/knowledgebase-api-key.controller'
import { KnowledgebaseService } from '../knowledgebase/management/knowledgebase.service'
import { WorkspaceApiKeyController } from '../xpert-workspace/workspace-api-key.controller'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'

describe.each(['workspace', 'knowledgebase'] as const)('%s API key management', (kind) => {
    const target = { id: randomUUID(), tenantId: 'tenant', organizationId: 'organization' }
    const resourceScope = kind === 'workspace' ? { kind, workspaceId: target.id } : { kind, knowledgebaseId: target.id }
    const keyId = randomUUID()
    const authorize = jest.fn()
    const keys = { create: jest.fn(), list: jest.fn(), revoke: jest.fn() }
    let app: INestApplication
    let path: string

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [kind === 'workspace' ? WorkspaceApiKeyController : KnowledgebaseApiKeyController],
            providers: [
                { provide: XpertWorkspaceAccessService, useValue: { assertCanManage: authorize } },
                { provide: KnowledgebaseService, useValue: { assertKnowledgebaseWriteAccess: authorize } },
                { provide: ApiKeyService, useValue: keys }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        path = (await app.getUrl()) + '/' + target.id + '/api-keys'
    })
    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(target.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(target.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('issuer')
        authorize.mockResolvedValue(kind === 'workspace' ? { workspace: target } : target)
        keys.create.mockResolvedValue({ id: keyId })
        keys.list.mockResolvedValue([])
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(() => app?.close())

    const issue = (body: object) =>
        fetch(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })
    it('derives the actor and scope and checks access again for list and revoke', async () => {
        expect((await issue({ name: ' Test ', validUntil: '2030-01-01T00:00:00Z' })).status).toBe(201)
        expect(keys.create).toHaveBeenCalledWith({
            userId: 'issuer',
            resourceScope,
            name: 'Test',
            validUntil: new Date('2030-01-01T00:00:00Z')
        })
        const list = await fetch(path)
        expect(list.headers.get('cache-control')).toBe('no-store')
        expect(await list.json()).toEqual([])
        expect(keys.list).toHaveBeenCalledWith({ resourceScope })
        expect((await fetch(path + '/' + keyId, { method: 'DELETE' })).status).toBe(204)
        expect(keys.revoke).toHaveBeenCalledWith({ resourceScope }, keyId)
        expect(authorize).toHaveBeenCalledTimes(3)
    })

    it('rejects client bindings and rechecks the organization', async () => {
        expect((await issue({ userId: 'other', resourceScope })).status).toBe(400)
        expect(authorize).not.toHaveBeenCalled()
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue('other')
        expect((await issue({})).status).toBe(403)
        expect(keys.create).not.toHaveBeenCalled()
    })

    it('cannot read or revoke keys after losing management rights', async () => {
        authorize.mockRejectedValue(new ForbiddenException())
        expect((await fetch(path)).status).toBe(403)
        expect((await fetch(path + '/' + keyId, { method: 'DELETE' })).status).toBe(403)
        expect(keys.list).not.toHaveBeenCalled()
        expect(keys.revoke).not.toHaveBeenCalled()
    })
})
