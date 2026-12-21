import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createHash } from 'node:crypto'
import type { ExecutionControlStore } from '../execution-control.store'
import { executionToolReceipts } from './execution-tool-receipts'

async function fixture() {
    const admit = jest.fn()
    const settle = jest.fn()
    const module = await Test.createTestingModule({
        providers: [{ provide: 'store', useValue: { admit, settle } }]
    }).compile()
    const debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation()
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    const callbacks = executionToolReceipts(module.get<ExecutionControlStore>('store'), 'root-execution')
    const start = () =>
        callbacks.handleToolStart?.(
            { lc: 1, type: 'not_implemented', id: ['private-tool'] },
            'sensitive-input',
            'private-run',
            undefined,
            undefined,
            {
                executionId: 'private-child'
            }
        )
    return { admit, settle, callbacks, start, debug, warn, module }
}

afterEach(() => jest.restoreAllMocks())

it('correlates admission and callbacks without exposing identifiers, inputs or results', async () => {
    const { callbacks, start, admit, settle, debug, warn, module } = await fixture()
    try {
        await start()
        await callbacks.handleToolEnd?.('sensitive-result', 'private-run')
        await callbacks.handleToolEnd?.('late-result', 'private-run')
        expect(admit).toHaveBeenCalledWith('private-child', 'private-run', 'root-execution')
        expect(settle).toHaveBeenCalledTimes(1)
        expect(settle).toHaveBeenCalledWith('private-child', 'private-run')
        const expected = {
            event: 'execution.tool_receipt',
            executionKey: createHash('sha256').update('private-child').digest('hex').slice(0, 16),
            workKey: createHash('sha256').update('private-run').digest('hex').slice(0, 16)
        }
        expect(debug.mock.calls).toEqual([
            [{ ...expected, phase: 'admitted' }],
            [{ ...expected, phase: 'end_callback' }]
        ])
        expect(warn).not.toHaveBeenCalled()
    } finally {
        await module.close()
    }
})

it('preserves original admission and settlement errors and emits only bounded diagnostics', async () => {
    const { callbacks, start, admit, settle, debug, warn, module } = await fixture()
    try {
        const privateError = new Error('sensitive-diagnostic')
        admit.mockRejectedValueOnce(privateError)
        await expect(start()).rejects.toBe(privateError)
        await callbacks.handleToolError?.(privateError, 'private-run')
        expect(settle).not.toHaveBeenCalled()
        await start()
        settle.mockRejectedValueOnce(privateError)
        await expect(callbacks.handleToolError?.(privateError, 'private-run')).rejects.toBe(privateError)
        expect(warn).toHaveBeenNthCalledWith(1, expect.objectContaining({ phase: 'admission_unconfirmed' }))
        expect(warn).toHaveBeenNthCalledWith(2, expect.objectContaining({ phase: 'settlement_unconfirmed' }))
        expect(debug).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'error_callback' }))
        expect(JSON.stringify([warn.mock.calls, debug.mock.calls])).not.toMatch(/sensitive|private-|root-execution/)
    } finally {
        await module.close()
    }
})

it('keeps execution control operational when the logger is unavailable', async () => {
    const { callbacks, start, settle, debug, module } = await fixture()
    try {
        debug.mockImplementation(() => {
            throw new Error('logger unavailable')
        })
        await start()
        await callbacks.handleToolEnd?.('result', 'private-run')
        expect(settle).toHaveBeenCalledTimes(1)
    } finally {
        await module.close()
    }
})
