import { randomUUID } from 'node:crypto'
import { IncomingMessage } from 'node:http'
import { Socket } from 'node:net'
import { UnauthorizedException } from '@nestjs/common'
import { SecretTokenBindingType, type TEnterpriseH5TokenScope, UserType } from '@xpert-ai/contracts'
import { DataSource } from 'typeorm'
import { SecretTokenStrategy } from '../../../server/src/secret-token/secret-token.strategy'
import { clientSecretQueries } from './client-secret.test-fixture'

const url = process.env.XPERT_PUBLIC_CHAT_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const schema = `public_chat_${randomUUID().replace(/-/g, '')}`
const currentId = randomUUID(),
    historicalId = randomUUID(),
    tenantId = randomUUID(),
    organizationId = randomUUID()

integration('live public session scope on PostgreSQL', () => {
    let database: DataSource
    beforeAll(async () => {
        database = new DataSource({ type: 'postgres', url, extra: { options: `-c search_path=${schema},public` } })
        await database.initialize()
        await database.query(`CREATE SCHEMA "${schema}"`)
        await database.query(`CREATE TABLE xpert (
			id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, slug text,
			latest boolean, active boolean, "publishAt" timestamptz, "deletedAt" timestamptz, app jsonb
		)`)
    })
    beforeEach(async () => {
        await database.query('DELETE FROM xpert')
        for (const [id, latest] of [
            [currentId, true],
            [historicalId, false]
        ]) {
            await database.query(
                `INSERT INTO xpert (id, "tenantId", "organizationId", slug, latest, active, "publishAt", app)
				VALUES ($1, $2, $3, 'studio', $4, true, now(), '{"enabled":true,"public":true}')`,
                [id, tenantId, organizationId, latest]
            )
        }
    })
    afterAll(async () => {
        if (database?.isInitialized) {
            try {
                await database.query(`DROP SCHEMA "${schema}" CASCADE`)
            } finally {
                await database.destroy()
            }
        }
    })

    function fixture(
        entityId = currentId,
        scope = { tenantId, organizationId: organizationId as string | null },
        enterpriseH5Scope?: TEnterpriseH5TokenScope
    ) {
        const token = {
            id: randomUUID(),
            type: enterpriseH5Scope ? SecretTokenBindingType.ENTERPRISE_XPERT : SecretTokenBindingType.PUBLIC_XPERT,
            enterpriseH5Scope,
            entityId,
            ...scope,
            createdById: 'visitor',
            validUntil: new Date(Date.now() + 60_000)
        }
        const users = {
            findOneByIdWithinTenant: jest.fn().mockResolvedValue({
                id: 'visitor',
                tenantId: scope.tenantId,
                type: enterpriseH5Scope ? UserType.USER : UserType.COMMUNICATION
            })
        }
        const strategy = new SecretTokenStrategy(
            { findBySecret: jest.fn().mockResolvedValue(token) } as never,
            {} as never,
            clientSecretQueries(users, database)
        )
        return {
            users,
            authenticate: () =>
                new Promise<unknown>((resolve, reject) => {
                    Object.assign(strategy, { success: resolve, error: reject, fail: reject })
                    const request = new IncomingMessage(new Socket())
                    request.headers = { 'x-client-secret': 'cs-x-fixture', 'organization-id': randomUUID() }
                    strategy.authenticate(request, { session: false })
                })
        }
    }

    it('rejects an old published snapshot even while its public flag remains enabled', async () => {
        await expect(fixture().authenticate()).resolves.toMatchObject({
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: currentId }
        })
        const historical = fixture(historicalId)
        await expect(historical.authenticate()).rejects.toBeInstanceOf(UnauthorizedException)
        expect(historical.users.findOneByIdWithinTenant).not.toHaveBeenCalled()
    })

    it('rechecks the current public setting on every use of an already-issued credential', async () => {
        const session = fixture()
        await expect(session.authenticate()).resolves.toBeDefined()
        await database.query(`UPDATE xpert SET app = '{"enabled":true,"public":false}' WHERE id = $1`, [currentId])
        await expect(session.authenticate()).rejects.toBeInstanceOf(UnauthorizedException)
        await expect(fixture(historicalId).authenticate()).rejects.toBeInstanceOf(UnauthorizedException)
        await database.query(`UPDATE xpert SET app = '{"enabled":true,"public":true}' WHERE id = $1`, [currentId])
        await expect(session.authenticate()).resolves.toBeDefined()
    })

    it.each([
        `app = '{"enabled":false,"public":true}'`,
        'active = false',
        'latest = false',
        '"publishAt" = NULL',
        '"deletedAt" = now()'
    ])('rejects issued credentials after publication availability changes: %s', async (update) => {
        const session = fixture()
        await expect(session.authenticate()).resolves.toBeDefined()
        await database.query(`UPDATE xpert SET ${update} WHERE id = $1`, [currentId])
        await expect(session.authenticate()).rejects.toBeInstanceOf(UnauthorizedException)
    })

    it('pins the persisted tenant and organization, including tenant-only Assistants', async () => {
        await expect(
            fixture(currentId, { tenantId: randomUUID(), organizationId }).authenticate()
        ).rejects.toBeInstanceOf(UnauthorizedException)
        await expect(
            fixture(currentId, { tenantId, organizationId: randomUUID() }).authenticate()
        ).rejects.toBeInstanceOf(UnauthorizedException)
        await expect(fixture(currentId, { tenantId, organizationId: null }).authenticate()).rejects.toBeInstanceOf(
            UnauthorizedException
        )
        await database.query('UPDATE xpert SET "organizationId" = NULL, active = NULL WHERE id = $1', [currentId])
        await expect(fixture(currentId, { tenantId, organizationId: null }).authenticate()).resolves.toBeDefined()
    })

    it('pins the exact enterprise channel without requiring public access and rechecks it on every use', async () => {
        const channel: TEnterpriseH5TokenScope = { platform: 'dingtalk', integrationId: 'integration' }
        const session = fixture(currentId, { tenantId, organizationId }, channel)
        const app = {
            enabled: true,
            public: false,
            channels: { dingtalk: { enabled: true, integrationId: channel.integrationId } }
        }
        const save = () => database.query('UPDATE xpert SET app = $1 WHERE id = $2', [app, currentId])
        await save()
        await expect(session.authenticate()).resolves.toMatchObject({
            clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
            enterpriseH5Scope: channel,
            resourceScope: { kind: 'assistant', xpertId: currentId }
        })
        await expect(fixture().authenticate()).rejects.toBeInstanceOf(UnauthorizedException)
        await expect(
            fixture(currentId, { tenantId, organizationId: randomUUID() }, channel).authenticate()
        ).rejects.toBeInstanceOf(UnauthorizedException)
        await expect(
            fixture(currentId, { tenantId: randomUUID(), organizationId }, channel).authenticate()
        ).rejects.toBeInstanceOf(UnauthorizedException)
        app.channels.dingtalk.integrationId = 'changed'
        await save()
        await expect(session.authenticate()).rejects.toBeInstanceOf(UnauthorizedException)
        app.channels.dingtalk = { enabled: false, integrationId: channel.integrationId }
        await save()
        await expect(session.authenticate()).rejects.toBeInstanceOf(UnauthorizedException)
        app.channels.dingtalk.enabled = true
        app.enabled = false
        await save()
        await expect(session.authenticate()).rejects.toBeInstanceOf(UnauthorizedException)
    })
})
