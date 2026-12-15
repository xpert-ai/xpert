import { BullModule, getQueueToken } from '@nestjs/bull'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import type { Queue } from 'bull'
import { MembershipService } from '../../membership/membership.service'
import { MembershipBillingService } from '../../membership/consumption/membership-billing.service'
import { MembershipRecordsService } from '../../membership/members/membership-records.service'
import { UserMembership } from '../../membership/user-membership.entity'
import { MembershipPeriod } from '../../membership/membership-period.entity'
import {
    MembershipPeriodStatusEnum,
    MembershipLedgerSourceEnum,
    AiModelTypeEnum,
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessSourceEnum,
    ModelUsageReport,
    ModelUsagePricingSnapshot
} from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import { DataSource, Table } from 'typeorm'
import { coreEntities } from '@xpert-ai/server-core'
import { ALL_AI_ENTITIES } from '../../core/entities'
import { MembershipPointLedger } from '../../membership/membership-point-ledger.entity'
import { ExceedingLimitException } from '../../core/errors'
import { legacyTokenFingerprint } from './model-usage-settlement-input'
import { ModelUsageSettlementService, USAGE_INGRESS_QUEUE } from './model-usage-settlement.service'
import { ModelUsageLedgerService } from './model-usage-ledger.service'
import { CopilotTokenUsageDeliveryService } from '../../copilot-user/copilot-token-usage-delivery.service'
import { ModelUsageDeliveryReceipt } from './model-usage-delivery-receipt.entity'
import { CopilotUserService } from '../../copilot-user/copilot-user.service'
import { CopilotOrganizationService } from '../../copilot-organization/copilot-organization.service'
import { CopilotUser } from '../../copilot-user/copilot-user.entity'
import { CopilotOrganization } from '../../copilot-organization/copilot-organization.entity'

function fixture() {
    const userId = randomUUID(),
        copilotId = randomUUID()
    const scope = {
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        userId,
        originId: randomUUID(),
        threadId: randomUUID(),
        copilotId,
        providerScopeId: randomUUID(),
        provider: 'vendor',
        copilotOrganizationId: null,
        modelAccess: {
            allowed: true,
            channel: ModelAccessChannelEnum.Xpert,
            billableUserId: userId,
            copilotId,
            copilotModelId: 'embed',
            provider: 'vendor',
            model: 'embed',
            modelType: AiModelTypeEnum.TEXT_EMBEDDING,
            accessSource: ModelAccessSourceEnum.Plan,
            multiplier: 1,
            scope: ModelAccessOwnershipScopeEnum.Tenant,
            planId: randomUUID()
        }
    }
    const report: ModelUsageReport = {
        model: 'embed',
        modelType: AiModelTypeEnum.TEXT_EMBEDDING,
        operation: AiModelTypeEnum.TEXT_EMBEDDING,
        requestId: randomUUID(),
        modality: 'text',
        recordedAt: new Date('2026-12-01T13:00:00.000Z'),
        metrics: [{ unit: 'token', promptTokens: 9, authority: 'provider' }]
    }
    const pricing: ModelUsagePricingSnapshot = {
        capturedAt: '2026-12-14T00:00:00.000Z',
        rules: [
            {
                id: 'rule',
                version: 'v1',
                unit: 'token',
                unit_size: 1,
                unit_price: 0.01,
                currency: 'CNY',
                token_type: 'total',
                charge_type: 'paid',
                effective_from: '2026-01-01T00:00:00.000Z'
            }
        ]
    }
    return { scope, report, pricing }
}

const url = process.env.XPERT_USAGE_READ_TEST_DATABASE_URL
const postgres = url ? describe : describe.skip
postgres('Model usage settlement / PostgreSQL', () => {
    const schema = 'model_receipt_' + randomUUID().replaceAll('-', '')
    let db: DataSource
    beforeAll(async () => {
        if (!new URL(url).pathname.endsWith('_test')) throw new Error('Dedicated test database required')
        db = await new DataSource({
            type: 'postgres',
            url,
            schema,
            entities: [...coreEntities, ...ALL_AI_ENTITIES],
            uuidExtension: 'pgcrypto',
            extra: { options: '-c search_path=' + schema + ',public' }
        }).initialize()
        const runner = db.createQueryRunner()
        try {
            await runner.createSchema(schema)
            for (const entity of [
                MembershipPeriod,
                UserMembership,
                MembershipPointLedger,
                ModelUsageDeliveryReceipt,
                CopilotUser,
                CopilotOrganization
            ]) {
                const metadata = db.getMetadata(entity)
                await runner.createTable(Table.create(metadata, db.driver))
            }
        } finally {
            await runner.release()
        }
    }, 30000)
    afterAll(async () => {
        if (db?.isInitialized) {
            await db.query('DROP SCHEMA "' + schema + '" CASCADE')
            await db.destroy()
        }
    })
    function setup() {
        const repo = db.getRepository(ModelUsageDeliveryReceipt)
        const billing = { settleModelUsage: jest.fn().mockResolvedValue({ status: 'charged', exceeded: false }) }
        const delivery = new CopilotTokenUsageDeliveryService(
            new CopilotUserService(db.getRepository(CopilotUser)),
            new CopilotOrganizationService(db.getRepository(CopilotOrganization), {} as never)
        )
        const build = () => new ModelUsageSettlementService(repo, delivery, billing as never)
        const service = new ModelUsageLedgerService(db.getRepository(MembershipPointLedger), {} as never, build())
        return { ...fixture(), service, repo, billing, delivery, build }
    }
    it.each(['paid', 'free', 'unpriced'])('uses provider counts for %s calls', async (status) => {
        const { scope, report, pricing, service, billing } = setup()
        if (status === 'unpriced') pricing.rules = []
        if (status === 'free') Object.assign(pricing.rules[0], { charge_type: 'free', unit_price: 0 })
        expect((await service.recordUsage(scope, report, pricing)).settlementStatus).toBe(
            status === 'unpriced' ? 'review' : 'completed'
        )
        const fact = await db.manager.findOneByOrFail(MembershipPointLedger, { requestId: report.requestId })
        expect(fact).toMatchObject({
            totalTokens: 9,
            authority: 'provider',
            pricingStatus: status === 'paid' ? 'priced' : status,
            threadId: scope.threadId,
            originId: scope.originId
        })
        expect(billing.settleModelUsage).toHaveBeenCalledTimes(status === 'paid' ? 1 : 0)
        if (status === 'paid')
            expect(billing.settleModelUsage).toHaveBeenCalledWith(
                expect.objectContaining({ tokenUsed: 9, settlementAmount: 0.09 })
            )
        expect(await db.manager.findOneByOrFail(CopilotUser, { tenantId: scope.tenantId })).toMatchObject({
            tokenUsed: 9,
            usageHour: fact.usageHour
        })
    })
    it('admits simultaneous duplicate reports once and delivers one token receipt', async () => {
        const { scope, report, pricing, service } = setup()
        const results = await Promise.all([
            service.recordUsage(scope, report, pricing),
            service.recordUsage(scope, report, pricing)
        ])
        expect(results.filter((r) => r.recorded)).toHaveLength(1)
        expect(results[0].ledgerIds).toEqual(results[1].ledgerIds)
        expect(await db.manager.countBy(ModelUsageDeliveryReceipt, { requestId: report.requestId })).toBe(1)
        expect((await db.manager.findOneByOrFail(CopilotUser, { tenantId: scope.tenantId })).tokenUsed).toBe(9)
    })
    it('replays an identical final report, rejects changed identity, extra metrics and repricing before insert', async () => {
        const { scope, report, pricing, service, billing } = setup()
        await service.recordUsage(scope, report, pricing)
        expect((await service.recordUsage(scope, report, pricing)).recorded).toBe(false)
        await expect(service.recordUsage({ ...scope, originId: 'changed' }, report, pricing)).rejects.toThrow()
        await expect(
            service.recordUsage(
                { ...scope, modelAccess: { ...scope.modelAccess, billableUserId: randomUUID() } },
                report,
                pricing
            )
        ).rejects.toThrow()
        await expect(
            service.recordUsage(
                scope,
                { ...report, metrics: [...report.metrics, { unit: 'request', quantity: 1, authority: 'provider' }] },
                pricing
            )
        ).rejects.toThrow()
        await expect(service.recordUsage(scope, report, { ...pricing, rules: [] })).rejects.toThrow()
        expect(await db.manager.countBy(MembershipPointLedger, { requestId: report.requestId })).toBe(1)
        expect(billing.settleModelUsage).toHaveBeenCalledTimes(1)
    })
    async function fundedUsage(allowPersonalPoints = false) {
        const { scope, report, pricing, repo, delivery } = setup()
        const members = db.getRepository(UserMembership)
        const periods = db.getRepository(MembershipPeriod)
        const facts = db.getRepository(MembershipPointLedger)
        const { tenantId, userId } = scope
        const planId = scope.modelAccess.planId
        const periodStart = new Date('2026-12-01T00:00:00Z')
        const periodEnd = new Date('2027-01-01T00:00:00Z')
        const member = await members.save(
            members.create({
                tenantId,
                userId,
                planId,
                currentPeriodStart: periodStart,
                currentPeriodEnd: periodEnd,
                pointsGranted: 10,
                pointsUsed: 0
            })
        )
        const period = await periods.save(
            periods.create({
                tenantId,
                userId,
                planId,
                membershipId: member.id,
                periodStart,
                periodEnd,
                planSnapshot: {},
                pointsGranted: 10,
                status: MembershipPeriodStatusEnum.Active
            })
        )
        const records = new MembershipRecordsService(facts, {} as never, members, undefined, periods)
        const billing = new MembershipBillingService({} as never, {} as never, records, {} as never, db, facts)
        Object.assign(scope.modelAccess, {
            entitlement: {
                membershipId: member.id,
                membershipPeriodId: period.id,
                organizationId: null,
                planId,
                allowPersonalPoints,
                runtimeOrganizationId: scope.organizationId,
                periodStart: periodStart.toISOString(),
                multiplier: 1,
                cnyPerPoint: 1
            }
        })
        const build = () => new ModelUsageSettlementService(repo, delivery, billing as never)
        const service = new ModelUsageLedgerService(facts, {} as never, build())
        return {
            scope,
            report,
            pricing,
            repo,
            delivery,
            members,
            periods,
            facts,
            member,
            period,
            periodEnd,
            records,
            billing,
            build,
            service,
            tenantId
        }
    }

    async function llmUsage() {
        const f = await fundedUsage(true)
        const { scope } = f
        Object.assign(scope.modelAccess, {
            modelType: AiModelTypeEnum.LLM,
            model: 'endpoint',
            copilotModelId: 'endpoint'
        })
        const report = {
            modelType: AiModelTypeEnum.LLM,
            model: 'provider-alias',
            requestId: randomUUID(),
            totalTokens: 13,
            priceCurrency: 'CNY',
            priceAmount: 2,
            recordedAt: new Date('2026-12-14T12:00:00Z')
        }
        return { ...f, report }
    }

    it('settles a delayed LLM charge against the original period with the original rate and no live policy', async () => {
        const {
            scope,
            report,
            service,
            members,
            member,
            periods,
            period,
            billing,
            repo,
            build,
            periodEnd,
            facts,
            records
        } = await llmUsage()
        const rate = jest.spyOn(records, 'resolveTenantCnyPerPoint').mockResolvedValue(2)
        jest.spyOn(billing, 'settleModelUsage').mockRejectedValueOnce(new Error('failed before debit'))
        await expect(service.recordTokenUsage(scope, report)).rejects.toThrow('before debit')
        await periods.update(period.id, { status: MembershipPeriodStatusEnum.Completed })
        await members.update(member.id, { currentPeriodStart: periodEnd, pointsUsed: 0, planId: randomUUID() })
        await repo.update({ requestId: report.requestId }, { retryAt: new Date(0) })
        await Promise.all([build().retryPending(), build().retryPending()])
        await service.recordTokenUsage(scope, report)
        expect(rate).not.toHaveBeenCalled()
        expect(await members.findOneByOrFail({ id: member.id })).toMatchObject({ pointsUsed: 0, pointsTotalUsed: 2 })
        expect((await periods.findOneByOrFail({ id: period.id })).pointsUsed).toBe(2)
        const charges = await facts.findBy({ tenantId: scope.tenantId, source: MembershipLedgerSourceEnum.Usage })
        expect(charges).toHaveLength(1)
        expect(charges[0]).toMatchObject({ planId: period.planId, pointsDelta: -2, recordedAt: report.recordedAt })
        expect((await repo.findOneByOrFail({ requestId: report.requestId })).status).toBe('completed')
        const plan = { rateLimits: [{ period: 'cycle', pointLimit: 1 }] }
        await expect(
            billing.assertRateLimits({ ...member, plan, currentPeriodStart: periodEnd } as never)
        ).resolves.toBeUndefined()
        await expect(billing.assertRateLimits({ ...member, plan } as never)).rejects.toBeInstanceOf(
            ExceedingLimitException
        )
    })

    it('commits a Grant debit and wallet supplement once when acknowledgement is lost and callbacks race', async () => {
        const { scope, report, service, members, member, repo, build, facts, records } = await llmUsage()
        const { tenantId, userId } = scope
        const grantId = randomUUID()
        Object.assign(scope.modelAccess, { accessSource: ModelAccessSourceEnum.Grant, grantId })
        await members.update(member.id, { pointsUsed: 9 })
        await facts.insert({ tenantId, userId, source: MembershipLedgerSourceEnum.PersonalAdjustment, pointsDelta: 3 })
        const ack = jest.spyOn(repo, 'update').mockRejectedValueOnce(new Error('lost acknowledgement'))
        await expect(service.recordTokenUsage(scope, report)).rejects.toThrow('lost acknowledgement')
        ack.mockRestore()
        await repo.update({ requestId: report.requestId }, { retryAt: new Date(0) })
        await Promise.all([
            build().retryPending(),
            service.recordTokenUsage(scope, report),
            service.recordTokenUsage(scope, report)
        ])
        expect((await members.findOneByOrFail({ id: member.id })).pointsUsed).toBe(10)
        expect(await records.getPersonalPointsBalance(tenantId, userId)).toBe(2)
        const rows = await facts.findBy({ tenantId, modelGrantId: grantId })
        expect(rows).toHaveLength(2)
        const primary = rows.find((r) => r.source === MembershipLedgerSourceEnum.Usage)
        expect(primary).toMatchObject({ pointsDelta: -1, tokenUsed: 13, excessPoints: 0 })
        expect(rows.find((r) => r.source === MembershipLedgerSourceEnum.PersonalUsage)).toMatchObject({
            pointsDelta: -1,
            tokenUsed: 0,
            sourceReference: primary.sourceReference + ':personal'
        })
        expect((await repo.findOneByOrFail({ requestId: report.requestId })).status).toBe('completed')
    })

    it('keeps wallet-only admission independent of a subsequently active plan', async () => {
        const { scope, report, service, member, members, records, facts, repo } = await llmUsage()
        const { tenantId, userId } = scope
        Object.assign(scope.modelAccess, {
            entitlement: {
                personalPointsOnly: true,
                organizationId: null,
                planId: member.planId,
                runtimeOrganizationId: scope.organizationId,
                allowPersonalPoints: true,
                cnyPerPoint: 1,
                multiplier: 1
            }
        })
        await facts.insert({ tenantId, userId, source: MembershipLedgerSourceEnum.PersonalAdjustment, pointsDelta: 1 })
        for (let i = 0; i < 2; i++)
            await expect(service.recordTokenUsage(scope, report)).rejects.toBeInstanceOf(ExceedingLimitException)
        expect((await members.findOneByOrFail({ id: member.id })).pointsUsed).toBe(0)
        expect(await records.getPersonalPointsBalance(tenantId, userId)).toBe(0)
        expect(await facts.countBy({ tenantId, source: MembershipLedgerSourceEnum.PersonalUsage })).toBe(1)
        expect(await repo.findOneByOrFail({ requestId: report.requestId })).toMatchObject({
            status: 'completed',
            membershipLimitExceeded: true
        })
    })

    it.each(['missing_exchange_rate', 'missing_entitlement', 'unpriced'])(
        'holds %s for review without guessing a payer or repricing',
        async (reason) => {
            const { scope, report, service, repo, build, facts } = await llmUsage()
            if (reason === 'missing_exchange_rate') report.priceCurrency = 'ZZZ'
            if (reason === 'missing_entitlement') Reflect.deleteProperty(scope.modelAccess, 'entitlement')
            if (reason === 'unpriced') report.priceAmount = undefined
            const review = { settlementStatus: 'review', review: [{ metricKey: 'token', reason }] }
            expect(await service.recordTokenUsage(scope, report)).toMatchObject({ ...review, recorded: true })
            await build().retryPending()
            expect(await service.recordTokenUsage(scope, report)).toMatchObject({ ...review, recorded: false })
            expect(await repo.findOneByOrFail({ requestId: report.requestId })).toMatchObject({
                status: 'review',
                completedAt: null,
                retryAt: null,
                attempts: 0,
                billing: { review: [{ metricKey: 'token', reason }] }
            })
            expect(await facts.countBy({ tenantId: scope.tenantId, source: MembershipLedgerSourceEnum.Usage })).toBe(0)
            expect((await db.manager.findOneByOrFail(CopilotUser, { tenantId: scope.tenantId })).tokenUsed).toBe(13)
        }
    )

    const redisPort = Number(process.env.XPERT_USAGE_TEST_REDIS_PORT)
    const withRedis = redisPort ? it : it.skip
    withRedis(
        'recovers an initial database outage through the Nest Bull processor and PostgreSQL',
        async () => {
            const { scope, report, repo, facts, delivery, billing, member, members } = await llmUsage()
            const app = await Test.createTestingModule({
                imports: [
                    BullModule.registerQueue({
                        name: USAGE_INGRESS_QUEUE,
                        prefix: 'test-' + randomUUID(),
                        redis: { host: '127.0.0.1', port: redisPort }
                    })
                ],
                providers: [
                    { provide: getRepositoryToken(ModelUsageDeliveryReceipt), useValue: repo },
                    { provide: CopilotTokenUsageDeliveryService, useValue: delivery },
                    { provide: MembershipService, useValue: billing },
                    ModelUsageSettlementService
                ]
            }).compile()
            try {
                await app.init()
                const settlement = app.get(ModelUsageSettlementService)
                const queue = app.get<Queue>(getQueueToken(USAGE_INGRESS_QUEUE))
                const service = new ModelUsageLedgerService(facts, {} as never, settlement)
                const complete = new Promise<void>((resolve, reject) => {
                    queue.once('completed', () => resolve())
                    queue.once('failed', (_job, error) => reject(error))
                })
                const failure = jest
                    .spyOn(repo.manager, 'transaction')
                    .mockRejectedValueOnce(new Error('database unavailable'))
                try {
                    await expect(service.recordTokenUsage(scope, report)).rejects.toThrow('database unavailable')
                } finally {
                    failure.mockRestore()
                }
                await complete
                await settlement.retryPending()
                expect((await members.findOneByOrFail({ id: member.id })).pointsUsed).toBe(2)
                expect((await repo.findOneByOrFail({ requestId: report.requestId })).status).toBe('completed')
                expect((await service.recordTokenUsage(scope, report)).recorded).toBe(false)
                expect(
                    await facts.countBy({ tenantId: scope.tenantId, source: MembershipLedgerSourceEnum.Usage })
                ).toBe(1)
            } finally {
                await app.close()
            }
        },
        20000
    )

    it('recovers a lost first write without resending a model request or duplicating a later replay', async () => {
        const { scope, report, repo, facts, delivery, billing, build, member, members } = await llmUsage()
        const queue = { add: jest.fn() }
        const settlement = new ModelUsageSettlementService(repo, delivery, billing as never, queue as never)
        const service = new ModelUsageLedgerService(facts, {} as never, settlement)
        const failure = jest.spyOn(repo.manager, 'transaction').mockRejectedValueOnce(new Error('database unavailable'))
        await expect(service.recordTokenUsage(scope, report)).rejects.toThrow('database unavailable')
        failure.mockRestore()
        expect(await repo.countBy({ requestId: report.requestId })).toBe(0)
        expect(queue.add).toHaveBeenCalledTimes(1)
        const job = { data: JSON.parse(JSON.stringify(queue.add.mock.calls[0][0])) }
        for (const pointsDelta of [99, '0.0000000001', '0', '', null, false, undefined]) {
            const invalid = structuredClone(job)
            invalid.data.entries[0].pointsDelta = pointsDelta
            await expect(build().recoverAdmission(invalid as never)).rejects.toThrow()
        }
        expect(await repo.countBy({ requestId: report.requestId })).toBe(0)
        for (const patch of [
            { settlementAmount: 0 },
            { settlementAmount: 20 },
            { priceAmount: 3 },
            { totalTokens: 99 },
            { recordedAt: new Date(0).toISOString() },
            { id: randomUUID() }
        ]) {
            const invalid = structuredClone(job)
            Object.assign(invalid.data.entries[0], patch)
            await expect(build().recoverAdmission(invalid as never)).rejects.toThrow()
        }
        for (const patch of [
            { signature: undefined },
            { payloadFingerprint: 'x' },
            { billing: { ...job.data.billing, modelAccess: { ...job.data.billing.modelAccess, multiplier: 10 } } }
        ]) {
            await expect(build().recoverAdmission({ data: { ...job.data, ...patch } } as never)).rejects.toThrow()
        }
        expect(await repo.countBy({ requestId: report.requestId })).toBe(0)
        expect(await facts.countBy({ tenantId: scope.tenantId })).toBe(0)
        const legacy = structuredClone(job)
        legacy.data.entries[0].pointsDelta = '0.0000000000'
        await build().recoverAdmission(legacy as never)
        await build().retryPending()
        await build().recoverAdmission(job as never)
        expect((await service.recordTokenUsage(scope, report)).recorded).toBe(false)
        expect((await members.findOneByOrFail({ id: member.id })).pointsUsed).toBe(2)
        expect(await facts.countBy({ tenantId: scope.tenantId, source: MembershipLedgerSourceEnum.Usage })).toBe(1)
        await expect(service.recordTokenUsage(scope, { ...report, totalTokens: 14 })).rejects.toThrow()
        expect(queue.add).toHaveBeenCalledTimes(1)
    })

    it('does not double debit if the process fails after a real membership commit and the plan renews', async () => {
        const {
            scope,
            report,
            pricing,
            repo,
            members,
            periods,
            facts,
            member,
            period,
            periodEnd,
            build,
            service,
            tenantId
        } = await fundedUsage()
        const original = repo.update.bind(repo)
        const interrupt = jest.spyOn(repo, 'update').mockImplementationOnce(async (key, patch) => {
            if (patch.status === 'completed') throw new Error('lost acknowledgement')
            return original(key, patch)
        })
        await expect(service.recordUsage(scope, report, pricing)).rejects.toThrow('lost acknowledgement')
        interrupt.mockRestore()
        expect((await members.findOneByOrFail({ id: member.id })).pointsUsed).toBe(0.09)
        await periods.update(period.id, { status: MembershipPeriodStatusEnum.Completed })
        await members.update(member.id, { currentPeriodStart: periodEnd, pointsUsed: 0, pointsTotalUsed: 0.09 })
        await repo.update({ requestId: report.requestId }, { retryAt: new Date(0) })
        await build().retryPending()
        expect((await repo.findOneByOrFail({ requestId: report.requestId })).status).toBe('completed')
        expect(await facts.countBy({ tenantId, source: MembershipLedgerSourceEnum.Usage })).toBe(1)
        expect((await members.findOneByOrFail({ id: member.id })).pointsUsed).toBe(0)
        expect((await periods.findOneByOrFail({ id: period.id })).pointsUsed).toBe(0.09)
        expect((await db.manager.findOneByOrFail(CopilotUser, { tenantId })).tokenUsed).toBe(9)
    })
    it('preserves numeric facts for redelivery if receipt insertion fails after the fact INSERT', async () => {
        const { scope, report, repo, facts, delivery, billing, build, member, members } = await llmUsage()
        const queue = { add: jest.fn() }
        const settlement = new ModelUsageSettlementService(repo, delivery, billing as never, queue as never)
        const service = new ModelUsageLedgerService(facts, {} as never, settlement)
        const table = `"${schema}"."model_usage_delivery_receipt"`
        await db.query(`ALTER TABLE ${table} ADD CONSTRAINT reject_receipt CHECK (false) NOT VALID`)
        try {
            await expect(service.recordTokenUsage(scope, report)).rejects.toMatchObject({
                constraint: 'reject_receipt'
            })
        } finally {
            await db.query(`ALTER TABLE ${table} DROP CONSTRAINT reject_receipt`)
        }
        expect(await facts.countBy({ requestId: report.requestId })).toBe(0)
        expect(await repo.countBy({ requestId: report.requestId })).toBe(0)
        expect(queue.add).toHaveBeenCalledTimes(1)
        const job = { data: JSON.parse(JSON.stringify(queue.add.mock.calls[0][0])) }
        const [fact] = job.data.entries
        expect(fact.pointsDelta).toBe(0)
        await build().recoverAdmission(job as never)
        await build().retryPending()
        await build().recoverAdmission(job as never)
        expect(await service.recordTokenUsage(scope, report)).toMatchObject({ recorded: false, ledgerIds: [fact.id] })
        expect((await repo.findOneByOrFail({ requestId: report.requestId })).status).toBe('completed')
        expect((await members.findOneByOrFail({ id: member.id })).pointsUsed).toBe(2)
        expect(await facts.countBy({ tenantId: scope.tenantId, source: MembershipLedgerSourceEnum.Usage })).toBe(1)
        expect((await db.manager.findOneByOrFail(CopilotUser, { tenantId: scope.tenantId })).tokenUsed).toBe(13)
    })
    it('rejects an oversized provider scope without persisting a partial report', async () => {
        const { scope, report, pricing, repo, service } = setup()
        const tooLong = 'x'.repeat(192)
        await expect(service.recordUsage({ ...scope, providerScopeId: tooLong }, report, pricing)).rejects.toThrow()
        expect(await repo.countBy({ requestId: report.requestId })).toBe(0)
        expect(await db.manager.countBy(MembershipPointLedger, { requestId: report.requestId })).toBe(0)
    })
    it('recovers a non-token image charge and tolerates new delivery timestamps without repricing', async () => {
        const { scope, report, pricing, service, billing, repo, build } = setup()
        scope.modelAccess.modelType = AiModelTypeEnum.IMAGE
        Object.assign(report, {
            modelType: AiModelTypeEnum.IMAGE,
            operation: 'text_to_image',
            modality: 'image',
            metrics: [
                { key: 'a', unit: 'generation', quantity: 1, authority: 'provider' },
                { key: 'b', unit: 'generation', quantity: 2, authority: 'provider' }
            ]
        })
        pricing.rules = [
            {
                id: 'image',
                version: 'v1',
                unit: 'generation',
                unit_size: 1,
                unit_price: 0.2,
                currency: 'CNY',
                charge_type: 'paid',
                effective_from: '2026-01-01T00:00:00.000Z'
            }
        ]
        billing.settleModelUsage.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('debit interrupted'))
        await expect(service.recordUsage(scope, report, pricing)).rejects.toThrow('debit interrupted')
        await repo.update({ requestId: report.requestId }, { retryAt: new Date(0) })
        await build().retryPending()
        expect(
            (
                await service.recordUsage(
                    scope,
                    { ...report, recordedAt: new Date(), metrics: [...report.metrics].reverse() },
                    { ...pricing, capturedAt: new Date().toISOString() }
                )
            ).recorded
        ).toBe(false)
        expect(await repo.findOneByOrFail({ requestId: report.requestId })).toMatchObject({
            status: 'completed',
            userRollupDeliveredAt: null,
            retryAt: null
        })
        expect(billing.settleModelUsage.mock.calls.map(([c]) => c.settlementAmount)).toEqual([0.2, 0.4, 0.2, 0.4])
        expect(new Set(billing.settleModelUsage.mock.calls.map(([c]) => c.sourceReference)).size).toBe(2)
        expect(await db.manager.countBy(CopilotUser, { tenantId: scope.tenantId })).toBe(0)
    })
    it('delivers native LLM tokens once and returns the original limit after a recovered charge', async () => {
        const { scope, service, billing, repo, build } = setup()
        scope.modelAccess.modelType = AiModelTypeEnum.LLM
        const input = { ...scope, tokenLimit: 7 }
        const report = {
            requestId: randomUUID(),
            model: 'embed',
            modelType: AiModelTypeEnum.LLM,
            totalTokens: 8,
            priceAmount: 0.2,
            priceCurrency: 'CNY'
        }
        billing.settleModelUsage.mockRejectedValueOnce(new Error('debit interrupted'))
        await expect(service.recordTokenUsage(input, report)).rejects.toThrow('debit interrupted')
        const row = await repo.findOneByOrFail({ requestId: report.requestId })
        expect(row.status).toBe('pending')
        expect(row.userRollupDeliveredAt).toBeTruthy()
        await repo.update(row.id, { retryAt: new Date(0) })
        await build().retryPending()
        const replay = await service.recordTokenUsage({ ...input, tokenLimit: 100 }, report)
        expect(replay).toMatchObject({
            recorded: false,
            delivery: { userTokenLimitExceeded: true, organizationTokenLimitExceeded: true }
        })
        expect(await db.manager.findOneByOrFail(CopilotUser, { tenantId: scope.tenantId })).toMatchObject({
            tokenUsed: 8
        })
        expect(billing.settleModelUsage).toHaveBeenCalledTimes(2)
        await expect(service.recordTokenUsage(input, { ...report, totalTokens: 9 })).rejects.toThrow()
    })
    it('will not debit a pre-upgrade token receipt, even if its retry date is set', async () => {
        const { scope, service, billing, repo, build } = setup()
        scope.modelAccess.modelType = AiModelTypeEnum.LLM
        const report = { requestId: randomUUID(), model: 'embed', modelType: AiModelTypeEnum.LLM, totalTokens: 11 }
        await service.recordTokenUsage(scope, report)
        const row = await repo.findOneByOrFail({ requestId: report.requestId })
        await repo.update(row.id, {
            status: 'completed',
            completedAt: new Date(),
            billing: null,
            payloadFingerprint: legacyTokenFingerprint({ ...scope, threadId: scope.originId }, report)
        })
        expect((await service.recordTokenUsage(scope, report)).recorded).toBe(false)
        await expect(service.recordTokenUsage(scope, { ...report, totalTokens: 12 })).rejects.toThrow()
        await repo.update(row.id, { status: 'pending', retryAt: new Date(0) })
        await build().retryPending()
        expect((await repo.findOneByOrFail({ id: row.id })).attempts).toBe(0)
        expect(billing.settleModelUsage).not.toHaveBeenCalled()
    })
    it('distinguishes a committed debit with overage from a failed debit', async () => {
        const { scope, report, pricing, service, billing, repo } = setup()
        billing.settleModelUsage.mockImplementationOnce(async (input) => {
            await db.manager.insert(MembershipPointLedger, {
                source: MembershipLedgerSourceEnum.Usage,
                userId: input.userId,
                tenantId: input.tenantId,
                sourceReference: input.sourceReference,
                pointsDelta: 0,
                excessPoints: 1
            })
            return { status: 'charged', exceeded: true }
        })
        await expect(service.recordUsage(scope, report, pricing)).rejects.toBeInstanceOf(ExceedingLimitException)
        expect(await repo.findOneByOrFail({ requestId: report.requestId })).toMatchObject({
            status: 'completed',
            membershipLimitExceeded: true
        })
        await expect(service.recordUsage(scope, report, pricing)).rejects.toBeInstanceOf(ExceedingLimitException)
        expect(billing.settleModelUsage).toHaveBeenCalledTimes(1)
    })
    it.each(['tokens', 'debit'])('recovers an interrupted %s stage after restart', async (stage) => {
        const { scope, report, pricing, service, repo, billing, delivery, build } = setup()
        const fail = new Error('injected')
        if (stage === 'tokens') jest.spyOn(delivery, 'deliver').mockRejectedValueOnce(fail)
        else billing.settleModelUsage.mockRejectedValueOnce(fail)
        await expect(service.recordUsage(scope, report, pricing)).rejects.toThrow('injected')
        const row = await repo.findOneByOrFail({ requestId: report.requestId })
        expect(row.completedAt).toBeNull()
        expect(!!row.userRollupDeliveredAt).toBe(stage === 'debit')
        await repo.update(row.id, { retryAt: new Date(0) })
        await Promise.all([build().retryPending(), build().retryPending()])
        expect((await repo.findOneByOrFail({ id: row.id })).completedAt).toBeTruthy()
        expect(await db.manager.countBy(ModelUsageDeliveryReceipt, { requestId: report.requestId })).toBe(1)
        expect((await db.manager.findOneByOrFail(CopilotOrganization, { tenantId: scope.tenantId })).tokenUsed).toBe(9)
        expect(billing.settleModelUsage).toHaveBeenCalledTimes(stage === 'tokens' ? 1 : 2)
        expect(billing.settleModelUsage.mock.calls[0][0].sourceReference).toBe(
            billing.settleModelUsage.mock.lastCall[0].sourceReference
        )
    })
})
