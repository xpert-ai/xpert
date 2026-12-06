jest.mock('../xpert.service', () => ({ XpertService: class XpertService {} }))
import { ForbiddenException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { XpertService } from '../xpert.service'
import { XpertArchiveCommand } from '../commands/archive.command'
import { AssistantManagementController } from './assistant-management.controller'

describe('Assistant management boundary', () => {
    it('requires live authoring access to read management metadata and dispatches archival through CQRS', async () => {
        const service = {
            assertCanAuthorById: jest.fn(),
            findOne: jest.fn(async () => ({
                name: 'assistant-internal-key',
                title: 'Shared expert',
                active: false,
                privateField: 'not exposed'
            }))
        }
        const commands = { execute: jest.fn(async () => ({ archived: true, triggerCleanupComplete: true })) }
        const module = await Test.createTestingModule({
            controllers: [AssistantManagementController],
            providers: [
                { provide: XpertService, useValue: service },
                { provide: CommandBus, useValue: commands }
            ]
        }).compile()
        const controller = module.get(AssistantManagementController)
        await expect(controller.get('assistant')).resolves.toEqual({
            canManage: true,
            name: 'Shared expert',
            archived: true
        })
        expect(service.assertCanAuthorById).toHaveBeenCalledWith('assistant')
        service.assertCanAuthorById.mockRejectedValue(new ForbiddenException())
        service.findOne.mockClear()
        await expect(controller.get('assistant')).rejects.toMatchObject({ status: 403 })
        expect(service.findOne).not.toHaveBeenCalled()
        await controller.archive('assistant', {})
        expect(commands.execute).toHaveBeenCalledWith(new XpertArchiveCommand('assistant'))
        await module.close()
    })

    it.each([undefined, null, ''])('uses the expert name when no display title is set (%s)', async (title) => {
        const service = {
            assertCanAuthorById: jest.fn(),
            findOne: jest.fn(async () => ({ name: 'Legacy expert', title, active: true }))
        }
        const module = await Test.createTestingModule({
            controllers: [AssistantManagementController],
            providers: [
                { provide: XpertService, useValue: service },
                { provide: CommandBus, useValue: { execute: jest.fn() } }
            ]
        }).compile()
        await expect(module.get(AssistantManagementController).get('assistant')).resolves.toEqual({
            canManage: true,
            name: 'Legacy expert',
            archived: false
        })
        await module.close()
    })
})
