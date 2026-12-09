import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'

const integration = process.env.NOTIFICATIONS_PG_URL ? describe : describe.skip
integration('notification provider migration', () => {
    const schema = 'notification_upgrade_' + randomUUID().replace(/-/g, '')
    let db: DataSource
    beforeAll(async () => {
        db = await new DataSource({
            type: 'postgres',
            url: process.env.NOTIFICATIONS_PG_URL,
            extra: { options: '-c search_path=' + schema + ',public' }
        }).initialize()
        await db.query('CREATE SCHEMA "' + schema + '"')
        await db.query(`CREATE TABLE plugin_application_installation (id uuid primary key, "tenantId" uuid, notifications jsonb);
            CREATE TABLE agent_output_preference (id uuid primary key, "tenantId" uuid, "organizationId" uuid, "userId" uuid, kind text, channel text, enabled boolean, revision int, "integrationId" uuid, "targetDigest" text);
            CREATE TABLE agent_output_delivery (id uuid primary key, "tenantId" uuid, "organizationId" uuid, "userId" uuid, kind text, channel text, "preferenceRevision" int, "attemptId" uuid, state text, reason text);
            CREATE TABLE action_notification_delivery (id uuid primary key, "tenantId" uuid, "installationId" uuid, "createdAt" timestamptz default now(), "attemptId" uuid, state text, reason text);
            CREATE TABLE notification_outbox (id uuid primary key, payload jsonb, state text, "leaseId" uuid, "leaseUntil" timestamptz, "lastError" text);`)
    })
    afterAll(async () => {
        if (db?.isInitialized) {
            await db.query('DROP SCHEMA "' + schema + '" CASCADE')
            await db.destroy()
        }
    })
    it('preserves settings and history, cancels only old pending work, and is idempotent', async () => {
        const tenant = randomUUID(),
            app = randomUUID(),
            connection = randomUUID(),
            preference = randomUUID()
        const settings = {
            revision: 7,
            lark: { enabled: true, integrationId: connection, mode: 'decision' },
            email: { enabled: false, smtpId: null }
        }
        await db.query('INSERT INTO plugin_application_installation VALUES ($1,$2,$3)', [app, tenant, settings])
        await db.query(
            'INSERT INTO agent_output_preference (id,"tenantId",channel,enabled,revision,"integrationId") VALUES ($1,$2,$3,true,4,$4)',
            [preference, tenant, 'lark', connection]
        )
        await db.query(
            'INSERT INTO action_notification_delivery (id,"tenantId","installationId",state) VALUES ($1,$2,$3,$4)',
            [randomUUID(), tenant, app, 'pending']
        )
        await db.query(
            'INSERT INTO action_notification_delivery (id,"tenantId","installationId",state,"attemptId") VALUES ($1,$2,$3,$4,$5)',
            [randomUUID(), tenant, app, 'pending', randomUUID()]
        )
        const migration = readFileSync(
            join(__dirname, '../migrations/20261207010000-notification-channel-providers.sql'),
            'utf8'
        )
        await db.query(migration)
        const [{ notifications }] = await db.query('SELECT notifications FROM plugin_application_installation')
        expect(notifications).toEqual({
            schemaVersion: 2,
            revision: 7,
            channels: {
                lark: { enabled: true, configVersion: 1, config: { integrationId: connection, mode: 'decision' } },
                email: { enabled: false, configVersion: 1, config: { smtpId: '' } }
            }
        })
        expect((await db.query('SELECT state FROM action_notification_delivery')).map((r) => r.state).sort()).toEqual([
            'cancelled',
            'unknown'
        ])
        expect(
            (await db.query('SELECT value FROM notification_channel_upgrade_archive WHERE kind=$1', ['application']))[0]
                .value
        ).toEqual(settings)
        const newId = randomUUID()
        await db.query(
            'INSERT INTO action_notification_delivery (id,"tenantId","installationId",state) VALUES ($1,$2,$3,$4)',
            [newId, tenant, app, 'pending']
        )
        await db.query(migration)
        expect((await db.query('SELECT state FROM action_notification_delivery WHERE id=$1', [newId]))[0].state).toBe(
            'pending'
        )
        expect((await db.query('SELECT revision FROM agent_output_preference'))[0].revision).toBe(5)
        expect(
            await db.query(
                readFileSync(
                    join(__dirname, '../migrations/checks/20261207010000-notification-channel-providers.sql'),
                    'utf8'
                )
            )
        ).toEqual([])
    })
})
