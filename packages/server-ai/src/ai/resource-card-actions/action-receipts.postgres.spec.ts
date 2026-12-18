import { randomUUID } from 'node:crypto'
import { DataSource, Entity, PrimaryColumn } from 'typeorm'
import type { ResourceCardActionRequest } from '@xpert-ai/contracts'
import { ResourceCardActionReceipt } from './action-receipt.entity'
import { ResourceCardActionReceipts } from './action-receipts.service'
import { digest, result } from './action-result'

// Run only against a disposable, explicitly selected test database. Never inherit the platform URL.
class Subject {
    @PrimaryColumn('uuid') id: string
}
@Entity()
class Tenant extends Subject {}
@Entity()
class Organization extends Subject {}
@Entity()
class User extends Subject {}

const databaseUrl = process.env.RESOURCE_CARD_TEST_DATABASE_URL
const postgres = databaseUrl ? describe : describe.skip
const schema = 'card_action_' + randomUUID().replace(/-/g, '')
const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
const scope = { sourceDigest: digest('source'), resourceDigest: digest('resource'), canIssueReview: false }
function action(operation = 'quote'): ResourceCardActionRequest {
    return {
        protocolVersion: 1,
        actionId: 'inventory:resource-card.' + operation,
        cardId: 'stock-card',
        messageId: randomUUID(),
        groupId: randomUUID(),
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
        input: {},
        expectedRevision: 7
    }
}

postgres('ResourceCard action receipts across workers', () => {
    let db: DataSource
    let receipts: ResourceCardActionReceipts
    beforeAll(async () => {
        db = await new DataSource({
            type: 'postgres',
            url: databaseUrl,
            schema,
            entities: [ResourceCardActionReceipt, Tenant, Organization, User]
        }).initialize()
        await db.query('CREATE SCHEMA "' + schema + '"')
        await db.synchronize()
        await db.getRepository(Tenant).insert({ id: actor.tenantId })
        await db.getRepository(Organization).insert({ id: actor.organizationId })
        receipts = new ResourceCardActionReceipts(db)
    })
    afterAll(async () => {
        if (db?.isInitialized) {
            try {
                await db.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE')
            } finally {
                await db.destroy()
            }
        }
    })
    it('deduplicates success, encrypts sensitive text, and scopes retries to the same actor, source and request', async () => {
        const request = action()
        const receipt = { ...result(request, 'success'), revision: 7, data: { text: 'Private authorized content' } }
        const invoke = jest.fn(async () => receipt)
        await expect(receipts.once(actor, request, scope, undefined, invoke)).resolves.toEqual(receipt)
        const row = await db
            .getRepository(ResourceCardActionReceipt)
            .findOneByOrFail({ keyDigest: digest(request.idempotencyKey) })
        expect(row.encryptedResult).not.toContain('Private authorized content')
        expect(row).toMatchObject({
            expectedRevision: '7',
            revision: '7',
            outcome: 'success',
            resourceDigest: scope.resourceDigest
        })
        const worker = new ResourceCardActionReceipts(db)
        await expect(
            worker.once(actor, { ...request, requestId: randomUUID() }, scope, undefined, invoke)
        ).resolves.toEqual(receipt)
        await expect(
            worker.once(actor, { ...request, input: { unexpected: true } }, scope, undefined, invoke)
        ).resolves.toMatchObject({ outcome: 'invalid' })
        await expect(
            worker.once(actor, request, { ...scope, sourceDigest: digest('new') }, undefined, invoke)
        ).resolves.toMatchObject({ outcome: 'stale' })
        expect(invoke).toHaveBeenCalledTimes(1)
        await worker.once({ ...actor, userId: randomUUID() }, request, scope, undefined, invoke)
        expect(invoke).toHaveBeenCalledTimes(2)
    })
    it('never replays in-flight or ambiguous actions and stores explicit rejections', async () => {
        const worker = new ResourceCardActionReceipts(db)
        const request = action()
        const observed: string[] = []
        const invoke = jest.fn(async () => {
            const concurrent = await worker.once(actor, request, scope, undefined, () =>
                Promise.resolve(result(request, 'success'))
            )
            observed.push(concurrent.outcome)
            throw Error('ambiguous')
        })
        for (let i = 0; i < 2; i++) {
            await expect(receipts.once(actor, request, scope, undefined, invoke)).resolves.toMatchObject({
                outcome: 'unknown',
                retryable: false
            })
        }
        expect(invoke).toHaveBeenCalledTimes(1)
        expect(observed).toEqual(['unknown'])
        const other = action()
        const deny = jest.fn(async () => result(other, 'forbidden'))
        for (let i = 0; i < 2; i++)
            await expect(worker.once(actor, other, scope, undefined, deny)).resolves.toEqual(result(other, 'forbidden'))
        expect(deny).toHaveBeenCalledTimes(1)
    })
    it('allows exactly one worker to claim an issued review across different idempotency keys', async () => {
        const prepare = action('review'),
            confirm = action('confirm'),
            ticket = randomUUID()
        const send = jest.fn(async () => result(confirm, 'success'))
        await expect(receipts.once(actor, confirm, scope, ticket, send)).resolves.toMatchObject({
            outcome: 'forbidden'
        })
        await receipts.once(actor, prepare, { ...scope, canIssueReview: true }, undefined, async () => ({
            ...result(prepare, 'success'),
            data: { ticket }
        }))
        await expect(
            receipts.once({ ...actor, userId: randomUUID() }, confirm, scope, ticket, send)
        ).resolves.toMatchObject({ outcome: 'forbidden' })
        const outcomes = await Promise.all(
            [confirm, { ...confirm, idempotencyKey: randomUUID() }].map((request) =>
                new ResourceCardActionReceipts(db).once(actor, request, scope, ticket, send)
            )
        )
        expect(outcomes.map((r) => r.outcome).sort()).toEqual(['invalid', 'success'])
        expect(send).toHaveBeenCalledTimes(1)
    })
})
