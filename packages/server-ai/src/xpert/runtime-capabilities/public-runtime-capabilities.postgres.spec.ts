jest.mock('../../skill-package/skill-package.entity', () => ({ SkillPackage: class SkillPackage {} }))

import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema } from 'typeorm'
import { SkillPackage } from '../../skill-package/skill-package.entity'
import { PublicRuntimeCapabilitiesService } from './public-runtime-capabilities.service'
import type { SkillRepositoryIndex } from '../../skill-repository/repository-index/skill-repository-index.entity'
import type { Xpert } from '../xpert.entity'

const url = process.env.XPERT_PUBLIC_CHAT_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const schema = `public_skills_${randomUUID().replace(/-/g, '')}`
const xpert = { tenantId: 'tenant', organizationId: 'org', workspaceId: 'workspace' } as Xpert

integration('published runtime skill selection / PostgreSQL', () => {
    let database: DataSource, service: PublicRuntimeCapabilitiesService
    beforeAll(async () => {
        database = new DataSource({
            type: 'postgres',
            url,
            schema,
            extra: { options: `-c search_path=${schema},public` },
            entities: [
                new EntitySchema({
                    name: 'RepositoryFixture',
                    tableName: 'repository',
                    columns: {
                        id: { type: 'text', primary: true },
                        name: { type: 'text' },
                        provider: { type: 'text' }
                    }
                }),
                new EntitySchema<SkillRepositoryIndex>({
                    name: 'IndexFixture',
                    tableName: 'skill_index',
                    columns: {
                        id: { type: 'text', primary: true },
                        name: { type: 'text' },
                        skillId: { type: 'text' },
                        description: { type: 'text' },
                        repositoryId: { type: 'text' }
                    },
                    relations: {
                        repository: {
                            type: 'many-to-one',
                            target: 'RepositoryFixture',
                            joinColumn: { name: 'repositoryId' }
                        }
                    }
                }),
                new EntitySchema<SkillPackage>({
                    name: 'SkillPackage',
                    target: SkillPackage,
                    tableName: 'skill_package',
                    columns: {
                        id: { type: 'text', primary: true },
                        tenantId: { type: 'text' },
                        organizationId: { type: 'text', nullable: true },
                        workspaceId: { type: 'text' },
                        name: { type: 'jsonb' },
                        metadata: { type: 'jsonb' },
                        runtimeResourceOnly: { type: 'boolean', default: false },
                        sharedSkillId: { type: 'text', nullable: true },
                        instructions: { type: 'jsonb', nullable: true },
                        packagePath: { type: 'text', nullable: true },
                        skillIndexId: { type: 'text', nullable: true },
                        deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true }
                    },
                    relations: {
                        skillIndex: {
                            type: 'many-to-one',
                            target: 'IndexFixture',
                            joinColumn: { name: 'skillIndexId' }
                        }
                    }
                })
            ]
        })
        await database.initialize()
        await database.query(`CREATE SCHEMA "${schema}"`)
        await database.synchronize()
        await database.query(
            `INSERT INTO repository VALUES ('selected-repo','Selected','fixture'),('private-repo','Private','fixture')`
        )
        await database.query(
            `INSERT INTO skill_index VALUES ('index','Selected','skill','Description','selected-repo'),('private-index','Private','private','Private','private-repo')`
        )
        service = new PublicRuntimeCapabilitiesService({} as never, database.getRepository(SkillPackage))
    })
    beforeEach(async () => {
        await database.getRepository(SkillPackage).clear()
        await database.getRepository(SkillPackage).save(
            [
                'explicit',
                'default',
                'disabled',
                'unbound',
                'foreign-tenant',
                'foreign-org',
                'foreign-workspace',
                'deleted'
            ].map((id) => ({
                id,
                tenantId: id === 'foreign-tenant' ? 'other' : 'tenant',
                organizationId: id === 'foreign-org' ? 'other' : 'org',
                workspaceId: id === 'foreign-workspace' ? 'other' : 'workspace',
                name: id,
                metadata: { description: { en_US: 'Public presentation' } },
                instructions: { system: 'PRIVATE INSTRUCTIONS' },
                packagePath: '/private/source',
                skillIndexId: id === 'unbound' ? 'private-index' : 'index',
                deletedAt: id === 'deleted' ? new Date() : null
            }))
        )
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
    const read = () =>
        service.findSkills(xpert, {
            skillIds: new Set(['explicit', 'foreign-tenant', 'foreign-org', 'foreign-workspace', 'deleted']),
            repositoryDefaults: [{ repositoryId: 'selected-repo', disabledSkillIds: new Set(['disabled']) }]
        })
    it('returns only selected skills within the exact publication scope and excludes private payloads', async () => {
        const rows = await read()
        expect(rows.map((row) => row.id).sort()).toEqual(['default', 'explicit'])
        expect(rows[0].skillIndex.repository.name).toBe('Selected')
        for (const row of rows) {
            expect(row.instructions).toBeUndefined()
            expect(row.packagePath).toBeUndefined()
        }
    })
    it('does not turn empty selection into workspace discovery', async () => {
        expect(await service.findSkills(xpert, { skillIds: new Set(), repositoryDefaults: [] })).toEqual([])
    })
    it('rechecks removed repository bindings and soft deletion', async () => {
        await database.getRepository(SkillPackage).update('default', { skillIndexId: 'private-index' })
        await database.getRepository(SkillPackage).softDelete('explicit')
        expect(await read()).toEqual([])
    })
    it('keeps tenant-scoped selections separate from organization content', async () => {
        expect(
            await service.findSkills(
                { ...xpert, organizationId: null },
                {
                    skillIds: new Set(['explicit']),
                    repositoryDefaults: []
                }
            )
        ).toEqual([])
        await database.getRepository(SkillPackage).update('explicit', { organizationId: null })
        expect(
            (
                await service.findSkills(
                    { ...xpert, organizationId: null },
                    {
                        skillIds: new Set(['explicit']),
                        repositoryDefaults: []
                    }
                )
            ).map((row) => row.id)
        ).toEqual(['explicit'])
    })
})
