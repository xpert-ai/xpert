import { randomUUID } from 'node:crypto'
import { ConflictException } from '@nestjs/common'
import { DataSource, EntitySchema } from 'typeorm'
import { checkChatAppUpdate, writeChatApp, type AppSnapshot } from './chat-app-update'

const row = {
    id: 'app',
    tenantId: 'tenant',
    organizationId: 'org',
    workspaceId: 'workspace',
    businessAreaId: null,
    latest: true,
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    app: { enabled: true, public: true, publicWorkbenchOnly: false }
}

describe('Assistant web access settings', () => {
    const current = { ...row, app: { ...row.app, publicWorkbenchOnly: true } }
    it('rejects a previous settings window even when only a channel was edited', () => {
        const patch = { ...row.app, channels: { dingtalk: { enabled: false } } }
        const stale = '"2026-11-30T00:00:00.000Z"'
        expect(() => checkChatAppUpdate(current, patch, '"2026-12-01T00:00:00.000Z/false"')).toThrow(ConflictException)
        expect(() => checkChatAppUpdate(current, patch, stale)).toThrow(ConflictException)
        expect(() => checkChatAppUpdate(current, patch, undefined)).toThrow(ConflictException)
        expect(() => checkChatAppUpdate(current, patch, '"2026-12-01T00:00:00.000Z/true"')).not.toThrow()
    })
    it('preserves legacy updates when they leave the anonymous mode unchanged', () => {
        expect(() => checkChatAppUpdate(current, { ...current.app, enabled: false }, undefined)).not.toThrow()
        expect(() => checkChatAppUpdate(row, { public: false }, undefined)).not.toThrow()
    })

    const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
    const integration = url ? it : it.skip
    integration('keeps the newer restriction if another settings write is already in flight', async () => {
        if (!new URL(url).pathname.startsWith('/xpert_execution_test_')) throw Error('Dedicated test database required')
        const schema = 'app_settings_' + randomUUID().replace(/-/g, '')
        const entity = new EntitySchema<AppSnapshot>({
            name: 'SettingsAssistant',
            columns: {
                id: { type: String, primary: true },
                tenantId: { type: String },
                organizationId: { type: String },
                workspaceId: { type: String },
                businessAreaId: { type: String, nullable: true },
                latest: { type: Boolean },
                updatedAt: { type: Date, updateDate: true },
                updatedById: { type: String, nullable: true },
                deletedAt: { type: Date, nullable: true },
                app: { type: 'json', nullable: true }
            }
        })
        const db = await new DataSource({ type: 'postgres', url, schema, entities: [entity] }).initialize()
        try {
            await db.query(`CREATE SCHEMA ${schema}`)
            await db.synchronize()
            const repository = db.getRepository(entity)
            await repository.insert(row)
            const snapshot = await repository.findOneByOrFail({ id: row.id })
            await repository.update(row.id, { latest: false })
            await expect(writeChatApp(repository, snapshot, current.app, 'stale-version')).rejects.toThrow(
                ConflictException
            )
            await repository.update(row.id, { latest: true })
            await writeChatApp(repository, snapshot, current.app, 'first')
            await expect(writeChatApp(repository, snapshot, row.app, 'stale')).rejects.toThrow(ConflictException)
            expect(await repository.findOneByOrFail({ id: row.id })).toMatchObject({
                app: current.app,
                updatedById: 'first'
            })
        } finally {
            await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
            await db.destroy()
        }
    })
})
