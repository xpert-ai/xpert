import { ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Reflector } from '@nestjs/core'
import { IApiPrincipal, SecretTokenBindingType } from '@xpert-ai/contracts'
import { Repository } from 'typeorm'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { WorkbenchFilesAuthGuard } from './workbench-files-auth.guard'

class TestGuard extends WorkbenchFilesAuthGuard {
    protected override authenticateClientSecret() {
        return true
    }
}

describe('Workbench files route authorization', () => {
    const principal = {
        id: 'user',
        tenantId: 'tenant',
        principalType: 'client_secret',
        clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
        resourceScope: { kind: 'assistant', xpertId: 'assistant' },
        apiKey: {
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            tenantId: 'tenant',
            organizationId: 'org'
        }
    } as IApiPrincipal
    function context(user = principal): ExecutionContext {
        const request = {
            headers: { 'x-client-secret': 'cs-x-test' },
            user,
            params: { conversationId: 'conversation' }
        }
        return {
            getHandler: () => () => undefined,
            getClass: () => TestGuard,
            switchToHttp: () => ({
                getRequest: () => request,
                getResponse: () => ({ headersSent: false, setHeader: jest.fn() })
            })
        } as unknown as ExecutionContext
    }
    function setup(conversation: Partial<ChatConversation> | null) {
        const findOneBy = jest.fn().mockResolvedValue(conversation)
        const guard = new TestGuard(
            new Reflector(),
            { findOneBy } as unknown as Repository<ChatConversation>,
            { execute: jest.fn() } as unknown as CommandBus,
            { execute: jest.fn() } as unknown as QueryBus
        )
        return { guard, findOneBy }
    }
    it('loads the persisted conversation before allowing access', async () => {
        const { guard, findOneBy } = setup({
            id: 'conversation',
            xpertId: 'assistant',
            tenantId: 'tenant',
            organizationId: 'org'
        })
        await expect(guard.canActivate(context())).resolves.toBe(true)
        expect(findOneBy).toHaveBeenCalledWith({ id: 'conversation' })
    })
    it('rejects a conversation from another Assistant', async () => {
        const { guard } = setup({ xpertId: 'other', tenantId: 'tenant', organizationId: 'org' })
        await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException)
    })
    it.each([SecretTokenBindingType.PUBLIC, SecretTokenBindingType.PUBLIC_XPERT])(
        'does not query conversation data for %s',
        async (clientSecretBindingType) => {
            const { guard, findOneBy } = setup(null)
            await expect(guard.canActivate(context({ ...principal, clientSecretBindingType }))).rejects.toBeInstanceOf(
                ForbiddenException
            )
            expect(findOneBy).not.toHaveBeenCalled()
        }
    )
    it('returns not found for a missing conversation', async () => {
        const { guard } = setup(null)
        await expect(guard.canActivate(context())).rejects.toBeInstanceOf(NotFoundException)
    })
})
