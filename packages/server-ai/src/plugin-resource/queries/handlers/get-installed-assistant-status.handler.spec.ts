import { ForbiddenException } from '@nestjs/common'
import { CommandBus, CqrsModule, QueryBus } from '@nestjs/cqrs'
import { Test, TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ResolveUserOrganizationAccessCommand } from '@xpert-ai/server-core'
import { In } from 'typeorm'
import { XpertWorkspaceAccessService } from '../../../xpert-workspace/workspace-access.service'
import { PluginResourceInstallation } from '../../plugin-resource-installation.entity'
import { TemplateInstallationEntity } from '../../template-installation/template-installation.entity'
import { GetInstalledAssistantStatusQuery } from '../get-installed-assistant-status.query'
import { GetInstalledAssistantStatusHandler } from './get-installed-assistant-status.handler'

describe('GetInstalledAssistantStatusHandler', () => {
    const scope = { tenantId: 'tenant', organizationId: 'org', userId: 'author' }
    const row = { workspaceId: 'workspace', idempotencyKey: 'thread.1', pendingAuthInstallationIds: ['a', 'b'] }
    const findOne = jest.fn()
    const countBy = jest.fn()
    const assertCanAuthor = jest.fn()
    const membership = jest.fn()
    let module: TestingModule
    const query = (prefix = 'thread.') =>
        module.get(QueryBus).execute(new GetInstalledAssistantStatusQuery('assistant', prefix))

    beforeAll(async () => {
        module = await Test.createTestingModule({
            imports: [CqrsModule.forRoot()],
            providers: [
                GetInstalledAssistantStatusHandler,
                { provide: getRepositoryToken(TemplateInstallationEntity), useValue: { findOne } },
                { provide: getRepositoryToken(PluginResourceInstallation), useValue: { countBy } },
                { provide: XpertWorkspaceAccessService, useValue: { assertCanAuthor } },
                { provide: CommandBus, useValue: { execute: membership } }
            ]
        }).compile()
        await module.init()
    })
    afterAll(async () => module.close())

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(scope.userId)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        membership.mockResolvedValue({ id: scope.userId })
        findOne.mockResolvedValue(row)
    })
    afterEach(() => jest.restoreAllMocks())

    it('counts only ready, enabled connections in the authorized workspace on every lookup', async () => {
        countBy.mockResolvedValueOnce(1).mockResolvedValueOnce(2)
        await expect(query()).resolves.toEqual({ pendingAuthorizations: 1 })
        expect(membership).toHaveBeenCalledWith(new ResolveUserOrganizationAccessCommand(scope))
        expect(findOne).toHaveBeenCalledWith(
            expect.objectContaining({ where: { ...scope, assistantId: 'assistant', status: 'succeeded' } })
        )
        expect(assertCanAuthor).toHaveBeenCalledWith(row.workspaceId)
        expect(countBy).toHaveBeenCalledWith({
            id: In(row.pendingAuthInstallationIds),
            workspaceId: row.workspaceId,
            tenantId: scope.tenantId,
            organizationId: scope.organizationId,
            enabled: true,
            status: 'ready'
        })
        await expect(query()).resolves.toEqual({ pendingAuthorizations: 0 })
        expect(membership).toHaveBeenCalledTimes(2)
    })

    it('hides missing installations and rejects empty or unrelated source prefixes', async () => {
        await expect(query('')).resolves.toBeNull()
        await expect(query('other.')).resolves.toBeNull()
        findOne.mockResolvedValueOnce(null)
        await expect(query()).resolves.toBeNull()
        expect(assertCanAuthor).not.toHaveBeenCalled()
        expect(countBy).not.toHaveBeenCalled()
    })

    it('checks edit access even when there are no connections to count', async () => {
        findOne.mockResolvedValue({ ...row, pendingAuthInstallationIds: [] })
        await expect(query()).resolves.toEqual({ pendingAuthorizations: 0 })
        assertCanAuthor.mockRejectedValueOnce(new ForbiddenException())
        await expect(query()).rejects.toThrow(ForbiddenException)
        expect(countBy).not.toHaveBeenCalled()
    })

    it('rejects a lost membership or a resource credential before reading an installation', async () => {
        membership.mockResolvedValueOnce(null)
        await expect(query()).rejects.toThrow(ForbiddenException)
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue({ principalType: 'api_key' })
        await expect(query()).rejects.toThrow(ForbiddenException)
        expect(membership).toHaveBeenCalledTimes(1)
        expect(findOne).not.toHaveBeenCalled()
    })
})
