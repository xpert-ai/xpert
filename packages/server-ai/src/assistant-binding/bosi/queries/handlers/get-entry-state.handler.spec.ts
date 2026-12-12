import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { AssistantBindingScope, AssistantCode } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AssistantBindingService } from '../../../assistant-binding.service'
import { PublishedXpertAccessService } from '../../../../xpert/published-access'
import { GetBosiEntryStateHandler } from './get-entry-state.handler'

describe('canonical personal Bosi onboarding state', () => {
    const bindings = { getBinding: jest.fn() }
    const published = { getAccessiblePublishedXpert: jest.fn() }
    const commands = { execute: jest.fn() }
    let handler: GetBosiEntryStateHandler
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            providers: [
                GetBosiEntryStateHandler,
                { provide: AssistantBindingService, useValue: bindings },
                { provide: PublishedXpertAccessService, useValue: published },
                { provide: CommandBus, useValue: commands }
            ]
        }).compile()
        handler = module.get(GetBosiEntryStateHandler)
    })
    beforeEach(() => {
        jest.resetAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        commands.execute.mockResolvedValue({ id: 'user' })
    })
    afterEach(() => jest.restoreAllMocks())
    it('recognizes an existing accessible published Bosi without recreating or modifying it', async () => {
        const binding = { assistantId: 'existing', enabled: true, desktopBootstrap: { phase: 'ready' } }
        bindings.getBinding.mockResolvedValue(binding)
        published.getAccessiblePublishedXpert.mockResolvedValue({ id: 'existing' })
        expect(await handler.execute()).toBe('completed')
        expect(bindings.getBinding).toHaveBeenCalledWith(AssistantCode.BOSI, AssistantBindingScope.USER)
        expect(published.getAccessiblePublishedXpert).toHaveBeenCalledWith('existing')
        expect(binding.desktopBootstrap.phase).toBe('ready')
    })
    it('distinguishes missing and resumable setup without using unrelated Assistant counts', async () => {
        bindings.getBinding.mockResolvedValue(null)
        expect(await handler.execute()).toBe('not_started')
        bindings.getBinding.mockResolvedValue({ desktopBootstrap: { phase: 'installing' } })
        expect(await handler.execute()).toBe('in_progress')
    })
    it('preserves an intentionally disabled personal binding', async () => {
        bindings.getBinding.mockResolvedValue({ assistantId: 'existing', enabled: false })
        expect(await handler.execute()).toBe('unavailable')
        expect(published.getAccessiblePublishedXpert).not.toHaveBeenCalled()
    })
    it.each([new ForbiddenException(), new NotFoundException()])(
        'does not recreate an inaccessible bound Assistant',
        async (error) => {
            bindings.getBinding.mockResolvedValue({ assistantId: 'existing' })
            published.getAccessiblePublishedXpert.mockRejectedValue(error)
            expect(await handler.execute()).toBe('unavailable')
        }
    )
    it('requires live organization access and does not mistake infrastructure failure for an uninitialized Bosi', async () => {
        commands.execute.mockResolvedValue(null)
        expect(await handler.execute()).toBe('unavailable')
        expect(bindings.getBinding).not.toHaveBeenCalled()
        commands.execute.mockResolvedValue({ id: 'user' })
        bindings.getBinding.mockResolvedValue({ assistantId: 'existing' })
        published.getAccessiblePublishedXpert.mockRejectedValue(new Error('Database unavailable'))
        await expect(handler.execute()).rejects.toThrow('Database unavailable')
    })
})
