import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Column, Entity, getMetadataArgsStorage, PrimaryColumn } from 'typeorm'
import { mcpTestDatabase } from '../../mcp-publication/testing/database'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import type { Snapshot } from './compare'
import { writeToolSnapshot } from './policy'

const column = getMetadataArgsStorage().columns.find(
    (entry) => entry.target === XpertToolset && entry.propertyName === 'mcpToolSnapshot'
)

@Entity('xpert_toolset')
class Toolset {
    @PrimaryColumn('uuid') id: string
    @Column('uuid') tenantId: string
    @Column('uuid') organizationId: string
    @Column('uuid') workspaceId: string
    @Column('varchar') name: string
    @Column({ type: 'timestamp', nullable: true }) updatedAt?: Date
    @Column({ type: 'uuid', nullable: true }) updatedById?: string
    @Column(column.options) mcpToolSnapshot?: Snapshot
}

const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const integration = url ? it : it.skip

integration('protects the snapshot on create, edit and copy, and migrates existing installations once', async () => {
    const { db, close } = await mcpTestDatabase(url, [Toolset])
    try {
        const migrate = readFileSync(join(__dirname, 'migrations/001-mcp-tool-snapshot.sql'), 'utf8')
        await db.query('ALTER TABLE xpert_toolset DROP COLUMN "mcpToolSnapshot"')
        await db.query(migrate)
        await db.synchronize()
        const repo = db.getRepository(Toolset)
        const id = randomUUID()
        const item = {
            id,
            tenantId: randomUUID(),
            organizationId: randomUUID(),
            workspaceId: randomUUID(),
            name: 'docs'
        }
        const read = () => repo.findOne({ where: { id }, select: { id: true, mcpToolSnapshot: true } })
        await repo.save({ ...item, mcpToolSnapshot: { target: 'forged', tools: {} } })
        expect((await read()).mcpToolSnapshot).toBeNull()
        await db.query(
            'CREATE TABLE mcp_tool_review ("toolsetId" uuid, "tenantId" uuid, "organizationId" uuid, "workspaceId" uuid, snapshot jsonb)'
        )
        await db.query('INSERT INTO mcp_tool_review VALUES ($1, $2, $3, $4, $5)', [
            id,
            item.tenantId,
            item.organizationId,
            item.workspaceId,
            {
                target: 'service',
                approved: { read: { hash: 'first', explicit: false }, write: { hash: 'old', explicit: true } },
                pending: { write: 'new', missing: null },
                legacyPending: ['missing']
            }
        ])
        await db.query(migrate)
        const snapshot = (await read()).mcpToolSnapshot
        expect(snapshot).toEqual({
            target: 'service',
            tools: {
                read: { hash: 'first', explicit: false },
                write: { hash: null, explicit: true },
                missing: { hash: null, explicit: false }
            }
        })
        const userId = randomUUID()
        const upgraded = { target: 'current', tools: {}, upgradedById: userId, upgradedAt: new Date().toISOString() }
        await expect(
            db.transaction((tx) => writeToolSnapshot(tx, { ...item, workspaceId: randomUUID() }, upgraded, userId))
        ).rejects.toMatchObject({ status: 409 })
        expect((await read()).mcpToolSnapshot).toEqual(snapshot)
        await db.transaction((tx) => writeToolSnapshot(tx, item, upgraded, userId))
        expect((await repo.findOneBy({ id })).updatedById).toBe(userId)
        await db.query(migrate)
        await repo.save({ ...item, name: 'renamed', mcpToolSnapshot: { target: 'forged', tools: {} } })
        expect((await read()).mcpToolSnapshot).toEqual(upgraded)
        expect((await repo.findOneBy({ id })).mcpToolSnapshot).toBeUndefined()
        const copyId = randomUUID()
        await repo.insert({ ...item, id: copyId, mcpToolSnapshot: snapshot })
        expect(
            (await repo.findOne({ where: { id: copyId }, select: { id: true, mcpToolSnapshot: true } })).mcpToolSnapshot
        ).toBeNull()
    } finally {
        await close()
    }
})
