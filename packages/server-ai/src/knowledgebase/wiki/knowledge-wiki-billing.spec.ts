import { createHarness, job, knowledgebase, wikiRecord } from './knowledge-wiki-billing.test-fixture'

describe('Wiki usage outbox', () => {
    function setup() {
        const h = createHarness()
        const kb = structuredClone(knowledgebase)
        const run = () =>
            h.service.invokeMapModel(
                job as never,
                kb as never,
                'handbook.md',
                [{ id: 'chunk-1', content: 'Xpert is an AI platform.' }],
                0
            )
        return { ...h, kb, run }
    }

    it('retries the original charge across JSON persistence and model removal without rerunning inference', async () => {
        const h = setup()
        h.commandBus.execute.mockRejectedValueOnce(new Error('ledger unavailable'))
        await expect(h.run()).rejects.toThrow('ledger unavailable')
        const row = h.invocations[0]
        row.tokenUsage = JSON.parse(JSON.stringify(row.tokenUsage))
        Reflect.deleteProperty(h.kb, 'wikiModel')
        await h.run()
        await h.run()
        expect(h.invoke).toHaveBeenCalledTimes(1)
        expect(h.commandBus.execute).toHaveBeenCalledTimes(2)
        for (const [command] of h.commandBus.execute.mock.calls) {
            expect(command.input).toMatchObject({ ...wikiRecord(), requestId: row.requestId })
            expect(command.input).not.toHaveProperty('copilot')
        }
        expect(row.billingStatus).toBe('delivered')
    })

    it('retains business success but never acknowledges or auto-retries a review receipt', async () => {
        const h = setup()
        h.commandBus.execute.mockResolvedValueOnce('review')
        await h.run()
        await h.run()
        expect(h.invocations[0]).toMatchObject({ status: 'succeeded', billingStatus: 'review' })
        expect(h.commandBus.execute).toHaveBeenCalledTimes(1)
    })

    it('preserves the original model error and the recorded cost if the provider fails after reporting', async () => {
        const h = setup()
        h.invoke.mockRejectedValueOnce(new Error('stream interrupted'))
        await expect(h.run()).rejects.toThrow('stream interrupted')
        expect(h.invocations[0]).toMatchObject({
            status: 'indeterminate',
            billingStatus: 'delivered',
            tokenUsage: { totalTokens: 15 }
        })
        expect(h.commandBus.execute).toHaveBeenCalledTimes(1)
        await expect(h.run()).rejects.toThrow()
        expect(h.invoke).toHaveBeenCalledTimes(1)
        expect(h.commandBus.execute).toHaveBeenCalledTimes(1)
    })

    it('does not acknowledge an otherwise successful response without actual usage', async () => {
        const h = setup()
        h.modelRuntime.createModelClient.mockResolvedValueOnce({ withStructuredOutput: h.withStructuredOutput })
        await h.run()
        expect(h.invocations[0]).toMatchObject({ status: 'succeeded', billingStatus: 'review' })
        expect(h.commandBus.execute).not.toHaveBeenCalled()
    })

    it('does not use current access or prices when a historic invocation lacks billing evidence', async () => {
        const h = setup()
        await h.run()
        const row = h.invocations[0]
        row.billingStatus = 'failed'
        row.tokenUsage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
        await h.run()
        expect(row.billingStatus).toBe('review')
        expect(h.commandBus.execute).toHaveBeenCalledTimes(1)
    })

    it('deduplicates SDK callback IDs and persists each distinct charged call', async () => {
        const h = setup()
        h.modelRuntime.createModelClient.mockImplementationOnce(async (_model, options) => {
            options.captureTokenRecord(wikiRecord())
            options.captureTokenRecord(wikiRecord())
            options.captureTokenRecord({ ...wikiRecord(), requestId: 'second' })
            return { withStructuredOutput: h.withStructuredOutput }
        })
        await h.run()
        expect(h.invocations[0].tokenUsage?.totalTokens).toBe(30)
        expect(h.commandBus.execute).toHaveBeenCalledTimes(2)
        expect(new Set(h.commandBus.execute.mock.calls.map(([c]) => c.input.requestId)).size).toBe(2)
    })
})
