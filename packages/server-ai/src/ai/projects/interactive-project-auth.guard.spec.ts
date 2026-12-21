jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { ForbiddenException } from '@nestjs/common'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { XpertProjectAuthGuard } from '../../xpert-project/guards'
import { InteractiveProjectAuthGuard } from './interactive-project-auth.guard'

describe('interactive project credential scope', () => {
    afterEach(() => {
        jest.restoreAllMocks()
    })
    let guard: InteractiveProjectAuthGuard
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            providers: [InteractiveProjectAuthGuard, { provide: QueryBus, useValue: {} }]
        }).compile()
        guard = module.get(InteractiveProjectAuthGuard)
    })
    async function authenticate(selectors: Record<string, string>, type = SecretTokenBindingType.USER_XPERT) {
        const request = { headers: { ...selectors } }
        jest.spyOn(XpertProjectAuthGuard.prototype, 'canActivate').mockImplementation(async () => {
            request.headers['tenant-id'] = 'tenant'
            request.headers['organization-id'] = 'organization'
            return true
        })
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            id: 'actor',
            tenantId: 'tenant',
            requestedOrganizationId: 'organization',
            type: UserType.USER,
            principalType: 'client_secret',
            clientSecretBindingType: type,
            resourceScope: { kind: 'assistant', xpertId: 'entry' }
        })
        return guard.canActivate(new ExecutionContextHost([request]))
    }
    it('retains the verified credential scope when selectors are absent or match', async () => {
        await expect(authenticate({})).resolves.toBe(true)
        await expect(authenticate({ 'organization-id': 'organization', 'tenant-id': 'tenant' })).resolves.toBe(true)
    })
    it('fails closed when authentication has replaced a mismatching organization or tenant header', async () => {
        await expect(authenticate({ 'organization-id': 'elsewhere' })).rejects.toThrow(ForbiddenException)
        await expect(authenticate({ 'tenant-id': 'elsewhere' })).rejects.toThrow(ForbiddenException)
    })
    it('rejects credentials outside interactive user sessions without a public resource decision', async () => {
        await expect(authenticate({}, SecretTokenBindingType.API_KEY)).rejects.toThrow(ForbiddenException)
        await expect(authenticate({}, SecretTokenBindingType.PUBLIC)).rejects.toThrow(ForbiddenException)
    })
})
