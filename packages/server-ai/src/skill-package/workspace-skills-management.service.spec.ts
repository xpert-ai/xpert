jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: {
        currentUser: jest.fn(() => ({ id: 'user-1', tenantId: 'tenant-1' })),
        currentTenantId: jest.fn(() => 'tenant-1'),
        hasPermission: jest.fn(() => true)
    }
}))

jest.mock('../skill-repository/types', () => ({
    getWorkspaceSkillsRoot: jest.fn(() => '/tmp/workspace-skills-management-test')
}))

jest.mock('../skill-repository/repository-index/skill-repository-index.service', () => ({
    SkillRepositoryIndexService: class SkillRepositoryIndexService {}
}))

jest.mock('./skill-package.service', () => ({ SkillPackageService: class SkillPackageService {} }))
jest.mock('./skill-package.entity', () => ({ SkillPackage: class SkillPackage {} }))
jest.mock('../xpert-workspace/workspace-management-target-resolver.service', () => ({
    WorkspaceManagementTargetResolver: class WorkspaceManagementTargetResolver {}
}))

import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WorkspaceSkillsManagementService } from './workspace-skills-management.service'

const packageRecord = (overrides: Record<string, unknown> = {}) => ({
    id: 'package-1',
    workspaceId: 'workspace-1',
    name: 'Demo skill',
    visibility: 'private',
    packagePath: 'demo-skill',
    metadata: {
        name: 'demo-skill',
        version: '1.0.0',
        visibility: 'private',
        description: { en_US: 'Demo' }
    },
    ...overrides
})

describe('WorkspaceSkillsManagementService', () => {
    const root = '/tmp/workspace-skills-management-test'
    let service: WorkspaceSkillsManagementService
    let packages: {
        getAllByWorkspace: jest.Mock
        getSkillPackageFiles: jest.Mock
        installSkillPackage: jest.Mock
    }
    let indexes: {
        findMarketplace: jest.Mock
        findOneInOrganizationOrTenant: jest.Mock
    }
    let targetResolver: { resolve: jest.Mock }

    beforeEach(async () => {
        await rm(root, { recursive: true, force: true })
        await mkdir(join(root, 'demo-skill', 'scripts'), { recursive: true })
        await writeFile(join(root, 'demo-skill', 'SKILL.md'), '# Demo\n', 'utf8')
        await writeFile(join(root, 'demo-skill', 'scripts', 'run.sh'), 'echo ok\n', 'utf8')
        packages = {
            getAllByWorkspace: jest
                .fn()
                .mockImplementation((_workspace: string, options: { where?: { skillIndexId?: string } }) =>
                    Promise.resolve(
                        options?.where?.skillIndexId ? { items: [], total: 0 } : { items: [packageRecord()], total: 1 }
                    )
                ),
            getSkillPackageFiles: jest.fn().mockResolvedValue([
                {
                    filePath: 'SKILL.md',
                    fileType: 'md',
                    size: 7,
                    updatedAt: new Date('2026-01-01T00:00:00.000Z')
                },
                {
                    filePath: 'scripts',
                    fileType: 'directory',
                    hasChildren: true,
                    children: [
                        {
                            filePath: 'run.sh',
                            fileType: 'sh',
                            size: 9,
                            updatedAt: new Date('2026-01-01T00:00:00.000Z')
                        }
                    ]
                }
            ]),
            installSkillPackage: jest.fn()
        }
        indexes = {
            findMarketplace: jest.fn().mockResolvedValue({ items: [], total: 0 }),
            findOneInOrganizationOrTenant: jest.fn().mockResolvedValue({
                id: 'index-1',
                repositoryId: 'repo-1',
                skillId: 'demo-skill',
                skillPath: 'demo-skill',
                version: '1.0.0',
                repository: { id: 'repo-1', name: 'Local', provider: 'file' }
            })
        }
        targetResolver = {
            resolve: jest.fn().mockResolvedValue({ status: 'ok', target: { workspaceId: 'workspace-1' } })
        }
        service = new WorkspaceSkillsManagementService(packages as never, indexes as never, targetResolver as never)
    })

    afterAll(async () => rm(root, { recursive: true, force: true }))

    it('returns paged catalog DTOs without absolute paths', async () => {
        const result = await service.catalog('workspace-1', { page: 1, pageSize: 10 })
        expect(result.status).toBe('ok')
        const installed = result.installed as { items: Array<Record<string, unknown>>; total: number }
        expect(installed).toMatchObject({ total: 1 })
        expect(installed.items[0]).not.toHaveProperty('skillMdPath')
        expect(installed.items[0].packagePath).toBe('demo-skill')
    })

    it('inspects and reads only allowlisted text files', async () => {
        const inspected = await service.inspect('workspace-1', { skillRef: { id: 'package-1' } })
        expect(inspected.status).toBe('ok')
        const revision = inspected.revision as string
        const read = await service.readFile('workspace-1', {
            skillRef: { id: 'package-1' },
            path: 'scripts/run.sh',
            expectedRevision: revision
        })
        expect(read).toMatchObject({ status: 'ok', contents: 'echo ok\n' })
        expect(
            await service.readFile('workspace-1', { skillRef: { id: 'package-1' }, path: '../SKILL.md' })
        ).toMatchObject({
            status: 'rejected'
        })
    })

    it('returns a structured revision conflict and previews without installing', async () => {
        const conflict = await service.inspect('workspace-1', {
            skillRef: { id: 'package-1' },
            expectedRevision: 'stale'
        })
        expect(conflict).toMatchObject({ status: 'conflict', code: 'revision_conflict' })
        const preview = await service.installPreview('workspace-1', { indexId: 'index-1' })
        expect(preview).toMatchObject({ status: 'ok', alreadyInstalled: true, indexId: 'index-1' })
        expect(packages.installSkillPackage).not.toHaveBeenCalled()
    })

    it('installs only after the preview revision and explicit confirmation', async () => {
        const index = {
            id: 'index-1',
            repositoryId: 'repo-1',
            skillId: 'demo-skill',
            skillPath: 'demo-skill',
            version: '1.0.0',
            repository: { id: 'repo-1', name: 'Local', provider: 'file' }
        }
        indexes.findOneInOrganizationOrTenant.mockResolvedValue(index)
        packages.getAllByWorkspace.mockImplementation(
            (_workspace: string, options: { where?: { skillIndexId?: string } }) =>
                Promise.resolve(
                    options?.where?.skillIndexId ? { items: [], total: 0 } : { items: [packageRecord()], total: 1 }
                )
        )
        const preview = await service.installPreview('workspace-1', { indexId: 'index-1' })
        packages.installSkillPackage.mockResolvedValue(packageRecord({ skillIndexId: 'index-1' }))
        const result = await service.install('workspace-1', {
            indexId: 'index-1',
            expectedRevision: preview.previewRevision as string,
            confirmed: true
        })
        expect(result).toMatchObject({ status: 'ok', applied: true, outcome: 'applied', indexId: 'index-1' })
        expect(packages.installSkillPackage).toHaveBeenCalledWith('workspace-1', 'index-1')
    })

    it('does not install when the preview revision is stale or confirmation is absent', async () => {
        await expect(
            service.install('workspace-1', { indexId: 'index-1', expectedRevision: 'stale', confirmed: true })
        ).resolves.toMatchObject({ status: 'conflict' })
        expect(packages.installSkillPackage).not.toHaveBeenCalled()
    })

    it('rejects a symlink that resolves outside the skill package', async () => {
        const outside = '/tmp/workspace-skills-management-outside.txt'
        await writeFile(outside, 'secret\n', 'utf8')
        await symlink(outside, join(root, 'demo-skill', 'scripts', 'outside.txt'))
        packages.getSkillPackageFiles.mockResolvedValueOnce([
            {
                filePath: 'scripts',
                fileType: 'directory',
                hasChildren: true,
                children: [{ filePath: 'outside.txt', fileType: 'txt', size: 7, updatedAt: new Date() }]
            }
        ])
        await expect(
            service.readFile('workspace-1', { skillRef: { id: 'package-1' }, path: 'scripts/outside.txt' })
        ).resolves.toMatchObject({ status: 'rejected' })
        await rm(outside, { force: true })
    })
})
