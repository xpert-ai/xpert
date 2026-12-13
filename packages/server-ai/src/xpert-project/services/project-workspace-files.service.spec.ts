import { projectAuthorization } from '../../authorization/project-authorization.test-fixture'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { withProjectViewRead } from './project-view-read-access'
import { files, timeline } from '../views/project-views'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AssertAppPlatformUploadCommand } from '../../shared/app-platform-resource-policy'
import { VolumeHandle } from '../../shared/volume'
import { XpertProjectAccessService } from './project-access.service'
import { XpertProjectContentService } from './project-content.service'
import { XpertProjectWorkspaceFilesService } from './project-workspace-files.service'

describe('XpertProjectWorkspaceFilesService', () => {
    let root: string
    let accessService: {
        assertCanRead: jest.Mock
        assertCanEdit: jest.Mock
    }
    let contentService: {
        initializeById: jest.Mock
        updateInstructions: jest.Mock
        writeSkillFile: jest.Mock
        deleteSkillPath: jest.Mock
    }
    let service: XpertProjectWorkspaceFilesService
    let assertUnmanaged: jest.Mock
    let commands: { execute: jest.Mock }

    beforeEach(async () => {
        root = await mkdtemp(path.join(tmpdir(), 'xpert-project-files-'))
        await Promise.all([
            mkdir(path.join(root, 'skills'), { recursive: true }),
            mkdir(path.join(root, 'shared'), { recursive: true }),
            writeFile(path.join(root, 'project.md'), 'Project instructions')
        ])
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('editor')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        const project = {
            id: 'project-1',
            status: 'active',
            organizationId: 'org',
            tenantId: 'tenant-1',
            ownerId: 'owner-1'
        }
        accessService = {
            assertCanRead: jest.fn().mockResolvedValue({ project, role: 'editor' }),
            assertCanEdit: jest.fn().mockResolvedValue({ project, role: 'editor' })
        }
        contentService = {
            initializeById: jest.fn().mockResolvedValue(undefined),
            updateInstructions: jest.fn(async (_projectId: string, content: string) =>
                writeFile(path.join(root, 'project.md'), content)
            ),
            writeSkillFile: jest.fn(async (_projectId: string, filePath: string, content: string) => {
                const target = path.join(root, filePath)
                await mkdir(path.dirname(target), { recursive: true })
                await writeFile(target, content)
            }),
            deleteSkillPath: jest.fn().mockResolvedValue(undefined)
        }
        const volume = new VolumeHandle(
            { tenantId: 'tenant-1', catalog: 'projects', projectId: 'project-1' },
            root,
            root,
            'http://localhost/project/project-1'
        )
        commands = { execute: jest.fn().mockResolvedValue(undefined) }
        assertUnmanaged = jest.fn().mockResolvedValue(undefined)
        service = new XpertProjectWorkspaceFilesService(
            accessService as unknown as XpertProjectAccessService,
            contentService as unknown as XpertProjectContentService,
            { resolve: jest.fn().mockReturnValue(volume) },
            { assertUnmanaged } as never,
            commands as never,
            projectAuthorization
        )
    })

    afterEach(async () => {
        jest.restoreAllMocks()
        await rm(root, { recursive: true, force: true })
    })

    it('enforces policy denials before touching governed paths or uploading, even for an editor', async () => {
        const evaluate = jest.spyOn(projectAuthorization, 'evaluateMany').mockResolvedValue({
            'file.read': true,
            'file.download': true,
            'file.update': false,
            'file.delete': false,
            'file.upload': false
        })
        await expect(service.describe('project-1')).resolves.toMatchObject({
            capabilities: { canList: true, canRead: true, canWrite: false, canDelete: false }
        })
        await expect(service.save('project-1', 'project.md', 'changed')).rejects.toThrow(ForbiddenException)
        await expect(service.delete('project-1', 'skills/a')).rejects.toThrow(ForbiddenException)
        await expect(
            service.uploadToFolder('project-1', 'shared', {
                originalname: 'file.txt',
                buffer: Buffer.from('test'),
                mimetype: 'text/plain'
            })
        ).rejects.toThrow(ForbiddenException)
        expect(contentService.updateInstructions).not.toHaveBeenCalled()
        expect(contentService.deleteSkillPath).not.toHaveBeenCalled()
        expect(commands.execute).not.toHaveBeenCalled()
        evaluate.mockResolvedValueOnce({ 'file.read': false, 'file.download': false })
        await expect(service.read('project-1', 'shared/file.txt')).rejects.toThrow(ForbiddenException)
        expect(contentService.initializeById).not.toHaveBeenCalled()
    })

    it('uses the same file service without initializing or editing storage under a scoped grant', async () => {
        const scope = {
            projectId: 'project-1',
            tenantId: 'tenant-1',
            ownerId: 'owner-1',
            userId: 'visitor',
            organizationId: 'org',
            viewKey: files.viewKey,
            readActions: ['list', 'read', 'download']
        }
        const { projectId, tenantId, userId, organizationId } = scope
        const principal = {
            principalType: 'client_secret' as const,
            id: userId,
            tenantId,
            requestedOrganizationId: organizationId,
            resourceScope: { kind: 'project' as const, projectId }
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        await withProjectViewRead(scope, async () => {
            await expect(service.describe(projectId)).resolves.toMatchObject({
                capabilities: { canList: true, canRead: true, canWrite: false, canDelete: false }
            })
            await writeFile(path.join(root, 'skills/SKILL.md'), 'Skill')
            await writeFile(path.join(root, 'shared/report.md'), 'Report')
            await symlink('../project.md', path.join(root, 'shared/link.md'))
            await symlink('../skills', path.join(root, 'shared/alias'))
            const listing = await service.list(projectId, '', 5)
            expect(listing.map((file) => file.filePath)).toEqual(['shared'])
            expect(listing[0].children?.map((file) => file.filePath)).toEqual(['report.md'])
            for (const folder of ['skills', 'shared/alias']) {
                await expect(service.list(projectId, folder)).rejects.toThrow(ForbiddenException)
                await expect(service.download(projectId, folder)).rejects.toThrow(ForbiddenException)
            }
            for (const file of ['project.md', 'skills/SKILL.md', 'shared/link.md', 'shared/alias/SKILL.md']) {
                await expect(service.read(projectId, file)).rejects.toThrow(ForbiddenException)
                await expect(service.read(projectId, file, { metadataOnly: true })).rejects.toThrow(ForbiddenException)
                await expect(service.download(projectId, file)).rejects.toThrow(ForbiddenException)
            }
            expect((await service.read(projectId, 'shared/report.md')).contents).toBe('Report')
            const target = await service.download(projectId, 'shared')
            if (target.type !== 'directory') throw new Error('Expected directory download')
            const paths = []
            for await (const entry of target.entries) paths.push(entry.archivePath)
            expect(paths).toEqual(['report.md'])
            await expect(service.read('other', 'project.md')).rejects.toThrow(ForbiddenException)
            await expect(service.save(projectId, 'project.md', 'updated')).rejects.toThrow(ForbiddenException)
            await expect(service.save(projectId, 'skills/a/SKILL.md', 'updated')).rejects.toThrow(ForbiddenException)
            await expect(service.delete(projectId, 'shared/test')).rejects.toThrow(ForbiddenException)
            await expect(
                service.uploadToFolder(projectId, 'shared', { originalname: 'test', buffer: Buffer.from('test') })
            ).rejects.toThrow(ForbiddenException)
        })
        await withProjectViewRead({ ...scope, readActions: ['list', 'read'] }, async () => {
            expect((await service.read(projectId, 'shared/report.md', { metadataOnly: true })).filePath).toBe(
                'shared/report.md'
            )
            await expect(service.download(projectId, 'shared/report.md')).rejects.toThrow(ForbiddenException)
        })
        await expect(service.list(projectId)).rejects.toThrow(ForbiddenException)
        await expect(
            withProjectViewRead({ ...scope, viewKey: timeline.viewKey }, () => service.list(projectId))
        ).rejects.toThrow(ForbiddenException)
        expect(accessService.assertCanRead).not.toHaveBeenCalled()
        expect(accessService.assertCanEdit).not.toHaveBeenCalled()
        expect(contentService.initializeById).not.toHaveBeenCalled()
        expect(contentService.updateInstructions).not.toHaveBeenCalled()
        expect(contentService.writeSkillFile).not.toHaveBeenCalled()
        expect(commands.execute).not.toHaveBeenCalled()
    })

    it('rejects an oversized upload before writing Project files', async () => {
        const failure = new Error('upload too large')
        commands.execute.mockRejectedValueOnce(failure)
        await expect(
            service.uploadToFolder('project-1', 'shared', {
                originalname: 'new.txt',
                buffer: Buffer.from('oversized')
            })
        ).rejects.toBe(failure)
        expect(commands.execute).toHaveBeenCalledWith(new AssertAppPlatformUploadCommand(9))
        await expect(readFile(path.join(root, 'shared/new.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
        expect(contentService.initializeById).not.toHaveBeenCalled()
    })

    it('does not let legacy Project text saving overwrite a collaborative resource', async () => {
        await writeFile(path.join(root, 'shared', 'collaborative.md'), 'accepted content')
        assertUnmanaged.mockRejectedValue(new ForbiddenException('managed document'))
        await expect(service.save('project-1', 'shared/collaborative.md', 'replacement')).rejects.toThrow(
            'managed document'
        )
        expect(await readFile(path.join(root, 'shared', 'collaborative.md'), 'utf8')).toBe('accepted content')
        expect(assertUnmanaged).toHaveBeenCalledWith('tenant-1', 'project-1', 'shared/collaborative.md', false)
    })

    it('uses read permission and returns Project workspace files through the shared file model', async () => {
        const files = await service.list('project-1')
        const projectFile = await service.read('project-1', 'project.md')

        expect(accessService.assertCanRead).toHaveBeenCalledWith('project-1')
        expect(files.some((file) => file.filePath === 'project.md')).toBe(true)
        expect(projectFile.contents).toBe('Project instructions')
    })

    it('routes governed Project Content writes through the Project Content service', async () => {
        await service.save('project-1', 'project.md', 'Updated instructions')
        await service.save('project-1', 'skills/research/SKILL.md', '# Research')

        expect(contentService.updateInstructions).toHaveBeenCalledWith('project-1', 'Updated instructions')
        expect(contentService.writeSkillFile).toHaveBeenCalledWith(
            'project-1',
            'skills/research/SKILL.md',
            '# Research'
        )
    })

    it('edits ordinary Project files with edit permission', async () => {
        await writeFile(path.join(root, 'shared', 'notes.md'), 'Before')

        await service.save('project-1', 'shared/notes.md', 'After')

        expect(accessService.assertCanEdit).toHaveBeenCalledWith('project-1')
        await expect(readFile(path.join(root, 'shared', 'notes.md'), 'utf8')).resolves.toBe('After')
    })

    it('blocks generic upload and delete operations from bypassing Project Content rules', async () => {
        await expect(
            service.uploadToFolder('project-1', 'skills', {
                originalname: 'SKILL.md',
                buffer: Buffer.from('# Skill')
            })
        ).rejects.toBeInstanceOf(BadRequestException)
        await expect(service.delete('project-1', 'project.md')).rejects.toBeInstanceOf(ForbiddenException)
    })
})
