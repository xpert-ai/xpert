jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { ProjectPipelineBindingEntity, ProjectPipelineRunEntity } from '../persistence/pipeline.entity'
import { managedPipelineFixture } from './testing/pipeline-managed.fixture'

const integration = process.env.XPERT_PIPELINE_TEST_DATABASE_URL ? describe : describe.skip
integration('automatic App configuration concurrency', () => {
    const fixture = managedPipelineFixture()
    it('creates one binding for simultaneous initializations and never starts work', async () => {
        const receipts = await Promise.all(
            Array.from({ length: 3 }, () =>
                fixture.start.configure(
                    fixture.context,
                    { requestId: randomUUID(), configuration: fixture.configuration },
                    true
                )
            )
        )
        expect(new Set(receipts.map((receipt) => receipt.bindingId)).size).toBe(1)
        expect(await fixture.db.getRepository(ProjectPipelineBindingEntity).count()).toBe(1)
        expect(await fixture.db.getRepository(ProjectPipelineRunEntity).count()).toBe(0)
    })
    it('preserves an existing manual binding', async () => {
        const original = await fixture.start.configure(fixture.context, {
            requestId: randomUUID(),
            configuration: fixture.configuration
        })
        const reused = await fixture.start.configure(
            fixture.context,
            {
                requestId: randomUUID(),
                configuration: fixture.configuration
            },
            true
        )
        expect(reused).toEqual(original)
        expect(await fixture.db.getRepository(ProjectPipelineBindingEntity).count()).toBe(1)
        expect(await fixture.db.getRepository(ProjectPipelineRunEntity).count()).toBe(0)
    })
})
