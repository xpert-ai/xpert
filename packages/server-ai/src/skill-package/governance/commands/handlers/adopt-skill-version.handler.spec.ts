import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getConfig } from '@xpert-ai/server-config'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { SKILL_EVOLUTION_TARGET, type EvolutionChange } from '@xpert-ai/contracts'
import { AdoptSkillVersionCommand } from '../index'
import { AdoptSkillVersionHandler } from './adopt-skill-version.handler'
import { AdoptManagedProjectSkillHandler } from '../../../../xpert-project/commands/handlers/adopt-managed-project-skill.handler'
import { AdoptManagedProjectSkillCommand } from '../../../../xpert-project/commands/index'
import { ProjectManagedSkillStore } from '../../../../xpert-project/services/project-managed-skill.store'
import { VolumeHandle } from '../../../../shared/volume/volume'
import { readProjectSkillManifest } from '../../../../shared/volume/project-skill-manifest'
import { SkillSnapshotStore } from '../../snapshot-store.service'
import { assembleSkillPackage, type SkillPackageBytes } from '../../package-snapshot'
import { ManagedSkillSnapshot } from '../../skill-governance.entities'
import { CapabilityVersionEntity } from '../../../../agent-evolution/entities/evolution.entities'

jest.mock('@xpert-ai/server-config', () => {
    const actual = jest.requireActual('@xpert-ai/server-config')
    return { ...actual, getConfig: jest.fn(actual.getConfig) }
})
describe('published adoption through real Project files and private snapshot storage', () => {
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() },
        projectId = randomUUID(),
        skillId = randomUUID()
    let root: string,
        dataRoot: string,
        handler: AdoptSkillVersionHandler,
        store: SkillSnapshotStore,
        bundle: SkillPackageBytes
    let version: CapabilityVersionEntity,
        snapshot: ManagedSkillSnapshot,
        change: Pick<EvolutionChange, 'changeId' | 'targetId' | 'status' | 'candidateInput'> & {
            receipt: { changeId: string; resource: { resourceId: string; hash: string } }
        }
    const access = { assertCanEdit: jest.fn() },
        versions = { findOneBy: jest.fn(), manager: {} }
    const get = jest.fn(),
        skillRows = { findOneBy: jest.fn() },
        snapshots = { findOneBy: jest.fn() },
        query = jest.fn()
    const input = () => ({ requestId: randomUUID(), projectId, versionId: version.versionId, expectedRevision: 0 })
    beforeEach(async () => {
        jest.resetAllMocks()
        root = await mkdtemp(join(tmpdir(), 'skill-adoption-workarea-'))
        dataRoot = await mkdtemp(join(tmpdir(), 'skill-adoption-private-'))
        jest.mocked(getConfig).mockReturnValue({ assetOptions: { dataPath: dataRoot } } as never)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
        store = new SkillSnapshotStore()
        bundle = await assembleSkillPackage(
            { repositoryId: randomUUID(), skillPath: 'skills/units', commit: 'a'.repeat(40) },
            async (path) => ({
                executable: false,
                content: Buffer.from(
                    path === '.skill-package.json'
                        ? JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md'] })
                        : '---\nname: units\ndescription: Convert units\n---\nUse exact arithmetic'
                )
            })
        )
        const hash = await store.put(bundle)
        snapshot = Object.assign(new ManagedSkillSnapshot(), {
            ...scope,
            id: randomUUID(),
            skillId,
            artifactHash: hash,
            manifest: bundle.manifest
        })
        version = Object.assign(new CapabilityVersionEntity(), {
            ...scope,
            targetId: SKILL_EVOLUTION_TARGET,
            versionId: 'SKILL-EVO-v1',
            sourceCandidateId: 'EVO-v1',
            artifactHash: hash,
            value: {
                sourceCandidateId: 'EVO-v1',
                semanticVersion: '1',
                artifact: { uri: `skill-snapshot:${snapshot.id}`, hash }
            }
        })
        change = {
            changeId: 'EVO-v1',
            targetId: SKILL_EVOLUTION_TARGET,
            status: 'published',
            candidateInput: {
                skillId,
                snapshotId: randomUUID(),
                baselineSnapshotId: randomUUID(),
                suiteId: randomUUID(),
                revision: 2,
                requestIds: []
            },
            receipt: { changeId: 'EVO-v1', resource: { resourceId: version.versionId, hash } }
        }
        access.assertCanEdit.mockImplementation(async (id: string) => {
            if (id !== projectId) throw new Error('No engineering Project access')
            return { project: { id: projectId } }
        })
        get.mockRejectedValue(new Error('No engineering Project access'))
        skillRows.findOneBy.mockResolvedValue({ id: skillId, name: 'Units', description: 'Conversion' })
        snapshots.findOneBy.mockImplementation(async (where) => (where.skillId === snapshot.skillId ? snapshot : null))
        versions.findOneBy.mockResolvedValue(version)
        query.mockImplementation(async () => change)
        const volume = await new VolumeHandle({ ...scope, catalog: 'projects', projectId }, root, root, '').ensureRoot()
        const installer = new AdoptManagedProjectSkillHandler(
            access as never,
            {
                initialize: async () => {
                    await volume.writeFile('skills/.project-skills.json', JSON.stringify({ version: 1, items: [] }), {
                        createOnly: true
                    })
                    return volume
                }
            } as never,
            new ProjectManagedSkillStore(store)
        )
        handler = new AdoptSkillVersionHandler(
            { scope: () => scope, get, skills: skillRows, snapshots } as never,
            access as never,
            store,
            { execute: (command: AdoptManagedProjectSkillCommand) => installer.execute(command) } as never,
            { execute: query } as never,
            versions as never
        )
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await rm(root, { recursive: true, force: true })
        await rm(dataRoot, { recursive: true, force: true })
    })
    it('adopts and retries without engineering membership, exposing only the current package', async () => {
        const body = input(),
            command = new AdoptSkillVersionCommand(skillId, body)
        const first = await handler.execute(command)
        expect(await handler.execute(command)).toEqual(first)
        expect(first.managedVersion).toMatchObject({
            versionId: version.versionId,
            revision: 1,
            adoptionId: body.requestId
        })
        expect(get).not.toHaveBeenCalled()
        expect(versions.findOneBy).toHaveBeenCalledWith({
            ...scope,
            targetId: SKILL_EVOLUTION_TARGET,
            versionId: body.versionId
        })
        expect(await readdir(join(root, 'skills', skillId))).toEqual(['SKILL.md'])
        expect(await readFile(join(root, 'skills', skillId, 'SKILL.md'))).toEqual(bundle.files.get('SKILL.md'))
        expect((await readProjectSkillManifest(root)).items).toHaveLength(1)
    })
    it.each(['approved', 'pending_approval', 'test_failed'])(
        'rejects a stored version whose change is only %s',
        async (status) => {
            change.status = status as EvolutionChange['status']
            await expect(handler.execute(new AdoptSkillVersionCommand(skillId, input()))).rejects.toMatchObject({
                response: { code: 'skill_published_version_not_found' }
            })
            expect(await readdir(root)).toEqual([])
        }
    )
    it('rejects forged release hashes, unrelated skill snapshots and revoked Project access', async () => {
        const original = change.receipt.resource.hash
        change.receipt.resource.hash = 'c'.repeat(64)
        await expect(handler.execute(new AdoptSkillVersionCommand(skillId, input()))).rejects.toMatchObject({
            response: { code: 'skill_published_version_not_found' }
        })
        change.receipt.resource.hash = original
        snapshot.skillId = randomUUID()
        await expect(handler.execute(new AdoptSkillVersionCommand(skillId, input()))).rejects.toMatchObject({
            response: { code: 'skill_snapshot_manifest_mismatch' }
        })
        snapshot.skillId = skillId
        access.assertCanEdit.mockRejectedValue(new Error('revoked'))
        await expect(handler.execute(new AdoptSkillVersionCommand(skillId, input()))).rejects.toThrow('revoked')
        expect(await readdir(root)).toEqual([])
    })
    it('does not roll a newer binding back when an old adoption is replayed', async () => {
        const old = input()
        await handler.execute(new AdoptSkillVersionCommand(skillId, old))
        version.versionId = 'SKILL-EVO-v2'
        change.receipt.resource.resourceId = version.versionId
        await handler.execute(new AdoptSkillVersionCommand(skillId, { ...input(), expectedRevision: 1 }))
        version.versionId = old.versionId
        change.receipt.resource.resourceId = old.versionId
        await expect(handler.execute(new AdoptSkillVersionCommand(skillId, old))).rejects.toThrow()
        expect((await readProjectSkillManifest(root)).items[0].managedVersion.versionId).toBe('SKILL-EVO-v2')
    })
})
