import { getConfig } from '@xpert-ai/server-config'
import { ProjectManagedSkillStore } from './project-managed-skill.store'
import { SkillSnapshotStoreModule } from '../../skill-package/governance/snapshot-store.module'
import { ForbiddenException } from '@nestjs/common'
import { CommandBus, CqrsModule } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { ToolMessage } from '@langchain/core/messages'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VolumeClient, VolumeHandle } from '../../shared/volume'
import {
    skillBytesHash,
    skillPackageHash,
    type SkillPackageBytes
} from '../../skill-package/governance/package-snapshot'
import { hasManagedSkillRead } from '../../skill-package/governance/skill-execution-evidence'
import { SkillMetadataLoader } from '../../skill-package/plugins/skills-middleware/skill-metadata'
import { registerSkillUsages, skillReadResult } from '../../skill-package/plugins/skills-middleware/skill-usage'
import { noAssistantPrincipal } from '../../xpert/assistant-principal/testing/no-assistant-principal.fixture'
import {
    AdoptManagedProjectSkillCommand,
    ReadManagedExecutionSkillsCommand,
    ResolveManagedProjectSkillsCommand,
    type ManagedProjectSkillAdoption
} from '../commands/index'
import { AdoptManagedProjectSkillHandler } from '../commands/handlers/adopt-managed-project-skill.handler'
import { ReadManagedExecutionSkillsHandler } from '../commands/handlers/read-managed-execution-skills.handler'
import { ResolveManagedProjectSkillsHandler } from '../commands/handlers/resolve-managed-project-skills.handler'
import { CommandHandlers } from '../commands/handlers/index'
import { XpertProjectAccessService } from './project-access.service'
import { XpertProjectContentService } from './project-content.service'

let mockDataRoot: string
jest.mock('@xpert-ai/server-config', () => {
    const actual = jest.requireActual('@xpert-ai/server-config')
    return { ...actual, getConfig: jest.fn(actual.getConfig) }
})

class RuntimeMetadata extends SkillMetadataLoader {
    load(projectId: string, executionId?: string, selected?: ReadonlySet<string>) {
        return this.loadProjectSkillMetadata(
            '/runtime/.xpert/skills',
            '17e5961d-51b2-413c-a83a-36d6247215f1',
            projectId,
            selected,
            executionId
        )
    }
}

describe('managed Project skills through host CQRS and runtime metadata', () => {
    const projectId = randomUUID(),
        skillId = randomUUID(),
        repositoryId = randomUUID()
    const project = {
        id: projectId,
        tenantId: '17e5961d-51b2-413c-a83a-36d6247215f1',
        organizationId: '27e5961d-51b2-413c-a83a-36d6247215f1',
        ownerId: 'owner',
        status: 'active'
    }
    const handlers = [
        AdoptManagedProjectSkillHandler,
        ReadManagedExecutionSkillsHandler,
        ResolveManagedProjectSkillsHandler
    ]
    let root: string, volume: VolumeHandle, content: XpertProjectContentService, bus: CommandBus, module: TestingModule
    let metadata: RuntimeMetadata
    let role: 'editor' | 'member' | null

    const input = (text: string, revision: number): ManagedProjectSkillAdoption => {
        const files = new Map([
            ['SKILL.md', Buffer.from(`---\nname: Example\ndescription: Adopted Project rules\n---\n${text}`)]
        ])
        const entries = [...files].map(([path, bytes]) => ({
            path,
            size: bytes.length,
            sha256: skillBytesHash(bytes),
            executable: false
        }))
        const source = { repositoryId, skillPath: 'skills/example', commit: 'a'.repeat(40) }
        const bundle: SkillPackageBytes = {
            files,
            manifest: {
                schemaVersion: 1,
                source,
                files: entries,
                dependencies: [],
                packageHash: skillPackageHash(entries, [])
            }
        }
        return {
            bundle,
            expectedRevision: revision - 1,
            name: 'Example',
            description: 'Adopted Project rules',
            version: `release-${revision}`,
            binding: {
                skillId,
                versionId: `release-${revision}`,
                revision,
                source,
                packageHash: bundle.manifest.packageHash,
                adoptionId: randomUUID()
            }
        }
    }

    beforeEach(async () => {
        role = 'editor'
        project.status = 'active'
        root = await mkdtemp(join(tmpdir(), 'managed-project-runtime-'))
        mockDataRoot = await mkdtemp(join(tmpdir(), 'managed-platform-runtime-'))
        jest.mocked(getConfig).mockReturnValue({
            ...getConfig(),
            assetOptions: { ...getConfig().assetOptions, dataPath: mockDataRoot }
        })
        volume = new VolumeHandle(
            { tenantId: '17e5961d-51b2-413c-a83a-36d6247215f1', catalog: 'projects', projectId },
            root,
            root,
            ''
        )
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('17e5961d-51b2-413c-a83a-36d6247215f1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('27e5961d-51b2-413c-a83a-36d6247215f1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('actor')
        const access = new XpertProjectAccessService(
            {
                findOne: jest.fn(async (options) =>
                    options.where.id === projectId &&
                    options.where.tenantId === '17e5961d-51b2-413c-a83a-36d6247215f1' &&
                    options.where.organizationId === '27e5961d-51b2-413c-a83a-36d6247215f1'
                        ? project
                        : null
                )
            } as never,
            { findOne: jest.fn(async () => (role ? { role } : null)) } as never,
            {} as never,
            noAssistantPrincipal
        )
        content = new XpertProjectContentService({ resolve: () => volume } as never, access, {} as never, {} as never)
        module = await Test.createTestingModule({
            imports: [CqrsModule.forRoot(), SkillSnapshotStoreModule],
            providers: [
                ...handlers,
                ProjectManagedSkillStore,
                { provide: XpertProjectAccessService, useValue: access },
                { provide: XpertProjectContentService, useValue: content }
            ]
        }).compile()
        await module.init()
        bus = module.get(CommandBus)
        metadata = new RuntimeMetadata({} as never, {} as never)
        Reflect.set(metadata, 'commandBus', bus)
        jest.spyOn(VolumeClient, '_getWorkspaceRoot').mockReturnValue(root)
    })

    afterEach(async () => {
        await module?.close()
        jest.restoreAllMocks()
        await rm(root, { recursive: true, force: true })
        await rm(mockDataRoot, { recursive: true, force: true })
    })

    it('registers each operation once and uses current files while preserving historical references through upgrades', async () => {
        for (const handler of handlers)
            expect(CommandHandlers.filter((registered) => registered === handler)).toHaveLength(1)
        const first = input('first', 1),
            run1 = randomUUID()
        await bus.execute(new AdoptManagedProjectSkillCommand(projectId, first))
        const loaded = await metadata.load(projectId, run1)
        expect(loaded).toMatchObject([{ id: skillId, version: 'release-1', runtimeSource: 'project' }])
        expect(loaded[0].localPath).toBe(volume.path(`skills/${skillId}`))
        expect(loaded[0].path).toBe(`/runtime/skills/${skillId}/SKILL.md`)
        await expect(volume.readFile(`.xpert/task-contexts/${run1}/context.json`)).rejects.toMatchObject({
            code: 'ENOENT'
        })
        const usage = registerSkillUsages(loaded, [], { projectId })[0]
        const [, artifact] = skillReadResult('first', usage, {
            configurable: { executionId: run1 },
            toolCall: { id: 'read-1', name: 'read_skill_file', args: {} }
        })
        const observation = new ToolMessage({
            content: 'first',
            name: 'read_skill_file',
            tool_call_id: 'read-1',
            artifact
        }).toDict()
        expect(
            hasManagedSkillRead([observation], { executionId: run1, projectId, skillId, versionId: 'release-1' })
        ).toBe(true)
        const second = input('second', 2)
        await bus.execute(new AdoptManagedProjectSkillCommand(projectId, second))
        await expect(metadata.load(projectId, run1)).rejects.toMatchObject({
            response: { code: 'skill_execution_version_changed' }
        })
        expect(await volume.readFile(`skills/${skillId}/SKILL.md`)).toContain('second')
        expect(await metadata.load(projectId, randomUUID())).toMatchObject([{ version: 'release-2' }])
        expect(await bus.execute(new ReadManagedExecutionSkillsCommand(projectId, run1))).toMatchObject([
            { managedVersion: first.binding }
        ])
        expect(
            hasManagedSkillRead([observation], { executionId: run1, projectId, skillId, versionId: 'release-2' })
        ).toBe(false)
    })

    it('honors selection and disabled state without falling back to same-ID local files', async () => {
        const first = input('first', 1),
            run1 = randomUUID()
        await bus.execute(new AdoptManagedProjectSkillCommand(projectId, first))
        await metadata.load(projectId, run1)
        expect(await metadata.load(projectId, run1)).toHaveLength(1)
        expect(await metadata.load(projectId, undefined, new Set(['other']))).toEqual([])
        await content.setSkillEnabled(projectId, skillId, false)
        const second = input('second', 2)
        await bus.execute(new AdoptManagedProjectSkillCommand(projectId, second))
        expect(await metadata.load(projectId, run1)).toEqual([])
        expect(await metadata.load(projectId)).toEqual([])
        expect(await content.listSkills(projectId)).toMatchObject({
            items: [{ enabled: false, managedVersion: second.binding }]
        })
        expect(await bus.execute(new ReadManagedExecutionSkillsCommand(projectId, run1))).toMatchObject([
            { managedVersion: first.binding }
        ])
    })

    it('requires an execution ID for selected managed skills and does not create missing feedback evidence', async () => {
        await bus.execute(new AdoptManagedProjectSkillCommand(projectId, input('first', 1)))
        await expect(metadata.load(projectId)).rejects.toThrow()
        const missing = randomUUID()
        await expect(bus.execute(new ReadManagedExecutionSkillsCommand(projectId, missing))).rejects.toMatchObject({
            code: 'ENOENT'
        })
        await expect(volume.readFile(`.xpert/task-contexts/${missing}/context.json`)).rejects.toMatchObject({
            code: 'ENOENT'
        })
        await expect(bus.execute(new ReadManagedExecutionSkillsCommand(projectId, '../other'))).rejects.toThrow()
    })

    it('uses real Project membership policy for adoption, execution and historical feedback reads', async () => {
        const first = input('first', 1)
        role = 'member'
        await expect(bus.execute(new AdoptManagedProjectSkillCommand(projectId, first))).rejects.toBeInstanceOf(
            ForbiddenException
        )
        role = 'editor'
        await bus.execute(new AdoptManagedProjectSkillCommand(projectId, first))
        role = 'member'
        const runId = randomUUID()
        expect(await bus.execute(new ResolveManagedProjectSkillsCommand(projectId, runId))).toHaveLength(1)
        role = null
        await expect(bus.execute(new ResolveManagedProjectSkillsCommand(projectId, runId))).rejects.toBeInstanceOf(
            ForbiddenException
        )
        await expect(bus.execute(new ReadManagedExecutionSkillsCommand(projectId, runId))).rejects.toBeInstanceOf(
            ForbiddenException
        )
        role = 'editor'
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue('another-organization')
        await expect(bus.execute(new AdoptManagedProjectSkillCommand(projectId, first))).rejects.toBeInstanceOf(
            ForbiddenException
        )
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue('27e5961d-51b2-413c-a83a-36d6247215f1')
        jest.mocked(RequestContext.currentTenantId).mockReturnValue('another-tenant')
        await expect(bus.execute(new ResolveManagedProjectSkillsCommand(projectId, runId))).rejects.toBeInstanceOf(
            ForbiddenException
        )
        jest.mocked(RequestContext.currentTenantId).mockReturnValue('17e5961d-51b2-413c-a83a-36d6247215f1')
        project.status = 'archived'
        await expect(bus.execute(new ResolveManagedProjectSkillsCommand(projectId, runId))).rejects.toBeInstanceOf(
            ForbiddenException
        )
    })

    it('removes current files on uninstall and preserves historical execution references', async () => {
        const first = input('first', 1),
            runId = randomUUID()
        await bus.execute(new AdoptManagedProjectSkillCommand(projectId, first))
        await metadata.load(projectId, runId)
        const installed = (await content.listSkills(projectId)).items[0]
        expect(await content.readSkillFile(projectId, installed.path)).toMatchObject({
            content: first.bundle.files.get('SKILL.md')!.toString()
        })
        await expect(content.writeSkillFile(projectId, installed.path, 'overwrite')).rejects.toThrow()
        await expect(content.deleteSkillPath(projectId, `skills/${skillId}`)).rejects.toThrow()
        await content.uninstallSkill(projectId, skillId)
        await expect(volume.readFile(installed.path)).rejects.toMatchObject({ code: 'ENOENT' })
        expect(await content.listSkills(projectId)).toEqual({ items: [], total: 0 })
        expect(await metadata.load(projectId, runId)).toEqual([])
        expect(await bus.execute(new ReadManagedExecutionSkillsCommand(projectId, runId))).toMatchObject([
            { managedVersion: first.binding }
        ])
    })
})
