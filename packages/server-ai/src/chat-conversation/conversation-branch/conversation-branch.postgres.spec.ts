import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { getDefaultTenantId, setDefaultTenantId } from '@xpert-ai/plugin-sdk'
import { COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING } from '@xpert-ai/contracts'
import { buildCandidateBatchSql } from '../../copilot-checkpoint/retention.sql'

// Explicit opt-in, isolated schema; never uses the platform's configured database.
const connectionString = process.env.CHATKIT_BRANCH_TEST_DATABASE_URL
const postgres = connectionString ? describe : describe.skip
postgres('conversation branch PostgreSQL migration and retention', () => {
    const client = new Client({ connectionString })
    const defaultTenantId = randomUUID()
    const previousDefaultTenantId = getDefaultTenantId()
    const schema = `branch_test_${randomUUID().replace(/-/g, '')}`
    beforeAll(async () => {
        setDefaultTenantId(defaultTenantId)
        await client.connect()
        await client.query(`CREATE SCHEMA "${schema}"`)
        await client.query(`SET search_path TO "${schema}"`)
        await client.query(`
            CREATE TABLE chat_message (id uuid PRIMARY KEY, "tenantId" text, "organizationId" text,
                "deletedAt" timestamptz, "createdInThreadId" text, "inputCheckpoint" jsonb);
            CREATE TABLE chat_conversation (id uuid PRIMARY KEY, "createdById" text);
            CREATE TABLE chat_conversation_thread ("threadId" text, "runControl" jsonb, "tenantId" text, "organizationId" text);
            CREATE TABLE copilot_checkpoint (id uuid PRIMARY KEY, thread_id text, checkpoint_ns text,
                checkpoint_id text, parent_id text, "tenantId" text, "organizationId" text, "createdAt" timestamptz);
            ALTER TABLE copilot_checkpoint ADD COLUMN type text DEFAULT 'json', ADD COLUMN metadata bytea DEFAULT '{"parents":{}}';
            CREATE TABLE xpert_agent_execution ("threadId" text, "tenantId" text, "organizationId" text, metadata jsonb, status text);
            ALTER TABLE xpert_agent_execution ADD COLUMN "checkpointNs" text, ADD COLUMN "checkpointId" text;
            CREATE TABLE tenant_setting ("tenantId" uuid, name text, value text);
            CREATE TABLE copilot_checkpoint_writes ("tenantId" text, "organizationId" text, thread_id text, checkpoint_ns text, checkpoint_id text, "createdAt" timestamptz);
        `)
    })
    afterAll(async () => {
        setDefaultTenantId(previousDefaultTenantId)
        await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
        await client.end()
    })

    it('applies the nullable migration twice without fabricating old message anchors', async () => {
        const id = randomUUID()
        await client.query('INSERT INTO chat_message (id) VALUES ($1)', [id])
        const migration = await readFile(join(__dirname, '../migrations/20260922-conversation-branch.sql'), 'utf8')
        await client.query(migration)
        await client.query(migration)
        expect(
            (await client.query('SELECT "outputCheckpoint", "historicalAgentRuns" FROM chat_message WHERE id=$1', [id]))
                .rows
        ).toEqual([{ outputCheckpoint: null, historicalAgentRuns: null }])
    })

    it('retains sealed roots and namespace heads while collecting expired intermediate steps', async () => {
        await client.query('INSERT INTO tenant_setting VALUES ($1, $2, $3)', [
            defaultTenantId,
            COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
            'true'
        ])
        const ids = {
            ancestor: randomUUID(),
            sealed: randomUUID(),
            future: randomUUID(),
            zHead: randomUUID(),
            otherOrg: randomUUID(),
            child: randomUUID()
        }
        for (const [name, id] of Object.entries(ids)) {
            await client.query(
                `INSERT INTO copilot_checkpoint VALUES ($1, 'thread', $2, $3, $4, 'tenant', $5, now()-interval '365 days')`,
                [
                    id,
                    name === 'child' ? 'subgraph' : '',
                    name,
                    name === 'sealed' ? 'ancestor' : null,
                    name === 'otherOrg' ? 'other-org' : 'org'
                ]
            )
        }
        await client.query(
            'INSERT INTO chat_message (id, "tenantId", "organizationId", "outputCheckpoint") VALUES ($1, $2, $3, $4)',
            [
                randomUUID(),
                'tenant',
                'org',
                {
                    agentRuns: { version: 1, runs: [] },
                    checkpoints: [
                        { threadId: 'thread', checkpointNs: '', checkpointId: 'sealed' },
                        { threadId: 'thread', checkpointNs: 'subgraph', checkpointId: 'child' }
                    ]
                }
            ]
        )
        const candidates = await client.query(buildCandidateBatchSql(), [
            COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
            'copilotCheckpointRetentionDays',
            5,
            3650,
            1000,
            defaultTenantId
        ])
        expect(candidates.rows.map((row: { id: string }) => row.id).sort()).toEqual([ids.ancestor, ids.future].sort())
    })
})
