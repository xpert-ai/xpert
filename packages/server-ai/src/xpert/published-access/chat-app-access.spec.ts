import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { hasPublicChatApp } from './chat-app-access'

const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
const integration = url ? it : it.skip

integration(
    'revokes old public chat credentials while keeping display access on the same published Assistant',
    async () => {
        if (!new URL(url).pathname.startsWith('/xpert_execution_test_')) throw Error('Dedicated test database required')
        const schema = 'public_chat_app_' + randomUUID().replace(/-/g, '')
        const db = await new DataSource({
            type: 'postgres',
            url,
            extra: { options: '-c search_path=' + schema }
        }).initialize()
        const allowed = (workbench = false) => hasPublicChatApp(db, 'tenant', 'org', 'assistant', workbench)
        try {
            await db.query(`CREATE SCHEMA ${schema}`)
            await db.query(`CREATE TABLE xpert (
            id text, "tenantId" text, "organizationId" text, "publishAt" timestamp,
            "deletedAt" timestamp, latest boolean, active boolean, app json
        )`)
            await db.query(`INSERT INTO xpert VALUES (
            'assistant','tenant','org',now(),null,true,true,'{"enabled":true,"public":true}'
        )`)
            expect(await allowed()).toBe(true)
            await db.query(`UPDATE xpert SET app = '{"enabled":true,"public":true,"publicWorkbenchOnly":true}'`)
            expect(await allowed()).toBe(false)
            expect(await allowed(true)).toBe(true)
            expect(await hasPublicChatApp(db, 'tenant', 'other-org', 'assistant', true)).toBe(false)
            await db.query(`UPDATE xpert SET app = '{"enabled":true,"public":false,"publicWorkbenchOnly":true}'`)
            expect(await allowed(true)).toBe(false)
        } finally {
            await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
            await db.destroy()
        }
    }
)
