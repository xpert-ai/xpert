import { ConflictException } from '@nestjs/common'
import { EnqueueFileParseCommand } from '../enqueue-file-parse.command'
import { ParseFileAssetCommand } from '../parse-file-asset.command'
import { EnqueueFileParseHandler } from './enqueue-file-parse.handler'

it.each([true, false])(
    'does not overwrite status when a competing parse is rejected (inline=%s)',
    async (runInline) => {
        const asset = { id: 'file-1', parseMode: 'deep', status: 'ready', error: null }
        const repository = { findOneByOrFail: jest.fn().mockResolvedValue(asset), save: jest.fn() }
        const conflict = new ConflictException({ code: 'file_understanding_mutation_busy' })
        const bus = { execute: jest.fn().mockRejectedValue(conflict) }
        const handler = Reflect.construct(EnqueueFileParseHandler, [repository, bus]) as EnqueueFileParseHandler
        const pending = handler.execute(new EnqueueFileParseCommand(asset.id, { runInline }))
        if (runInline) await expect(pending).rejects.toBe(conflict)
        else {
            expect(await pending).toBe(asset)
            await new Promise<void>((resolve) => setImmediate(resolve))
        }
        expect(bus.execute).toHaveBeenCalledWith(new ParseFileAssetCommand(asset.id))
        expect(repository.save).not.toHaveBeenCalled()
        expect(asset.status).toBe('ready')
    }
)

it('delegates parseMode none to the guarded parser instead of writing outside its lease', async () => {
    const repository = {
        findOneByOrFail: jest.fn().mockResolvedValue({ id: 'file-1', parseMode: 'none' }),
        save: jest.fn()
    }
    const bus = { execute: jest.fn().mockResolvedValue({ id: 'file-1', status: 'ready' }) }
    const handler = Reflect.construct(EnqueueFileParseHandler, [repository, bus]) as EnqueueFileParseHandler
    await expect(handler.execute(new EnqueueFileParseCommand('file-1'))).resolves.toEqual({
        id: 'file-1',
        status: 'ready'
    })
    expect(bus.execute).toHaveBeenCalledWith(new ParseFileAssetCommand('file-1'))
    expect(repository.save).not.toHaveBeenCalled()
})
