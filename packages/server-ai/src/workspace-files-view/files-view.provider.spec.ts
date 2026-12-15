import { BadRequestException, ForbiddenException } from '@nestjs/common'
import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { WorkspaceFilesViewProvider } from './files-view.provider'
import type { WorkspaceFilesBinding } from './files-binding'

describe('Workspace Files View protocol', () => {
    const context: XpertResolvedViewHostContext = {
        hostType: 'project',
        hostId: 'bound-project',
        userId: 'actor',
        tenantId: 'tenant',
        slots: []
    }
    const capabilities = { canList: true, canRead: true, canWrite: false, canDelete: false }
    function fixture() {
        const denied = async () => {
            throw new ForbiddenException()
        }
        const list = jest.fn(async () => [
            { filePath: 'notes.md', url: 'private-storage-url', fileUrl: 'private-storage-url' }
        ])
        const files: WorkspaceFilesBinding = {
            describe: async () => ({ catalog: 'projects', key: 'bound-project', capabilities }),
            list,
            read: async (path) => ({ filePath: path }),
            download: denied,
            save: denied,
            uploadToFolder: denied,
            delete: denied
        }
        const bind = jest.fn(async () => files)
        return { view: new WorkspaceFilesViewProvider({ bind }), bind, list }
    }
    it('publishes one shared entry for Project, Agent Workbench and current-user hosts', () => {
        const { view } = fixture()
        for (const [hostType, slot] of [
            ['project', 'project.files'],
            ['agent', 'agent.workbench'],
            ['user', 'user.files']
        ]) {
            const [manifest] = view.getViewManifests({ ...context, hostType }, slot)
            expect(manifest.key).toBe('files')
            expect(manifest.view.type).toBe('remote_component')
            const upload = manifest.actions.find((action) => action.key === 'upload')
            expect(upload.transport).toBe('file')
            expect(upload.requiredHostAccess).toBe(hostType === 'project' ? 'edit' : undefined)
            const download = manifest.actions.find((action) => action.key === 'download')
            expect(download.requiredHostAccess).toBe(hostType === 'project' ? 'read' : undefined)
        }
        expect(view.getViewManifests(context, 'task.management')).toEqual([])
    })
    it('offers an on-demand library to assistants and leaves project and user files unchanged', () => {
        const { view } = fixture()
        const agent = { ...context, hostType: 'agent' }
        const [library] = view.getViewManifests(agent, 'agent.workbench')
        expect(library).toMatchObject({
            key: 'files',
            title: { en_US: 'Resource library', zh_Hans: '资料库', zh_Hant: '資料庫' },
            workbench: { openMode: 'on-demand', menu: { enabled: true } }
        })
        const [project] = view.getViewManifests(
            {
                ...agent,
                runtimeScope: {
                    projectId: 'p',
                    conversationId: null,
                    dataScopeKey: 'project:p',
                    workspaceFiles: { catalog: 'projects', scopeId: 'p', projectId: 'p' }
                }
            },
            'agent.workbench'
        )
        const [personal] = view.getViewManifests({ ...context, hostType: 'user' }, 'user.files')
        expect(project.title).toEqual({ en_US: 'Files', zh_Hans: '文件' })
        expect(personal.title).toEqual(project.title)
    })
    it('keeps storage URLs out of the frame and returns server capabilities', async () => {
        const { view } = fixture()
        expect(await view.executeViewAction(context, 'files', 'list', { input: { path: '' } })).toEqual({
            success: true,
            data: [{ filePath: 'notes.md' }]
        })
        expect(await view.executeViewAction(context, 'files', 'read', { input: { path: 'notes.md' } })).toEqual({
            success: true,
            data: { filePath: 'notes.md', capabilities }
        })
    })
    it('rejects path traversal and scope overrides before invoking file operations', async () => {
        const { view, list } = fixture()
        for (const input of [{ path: '../private' }, { path: '', catalog: 'users' }, { path: '', projectId: 'other' }])
            await expect(view.executeViewAction(context, 'files', 'list', { input })).rejects.toBeInstanceOf(
                BadRequestException
            )
        expect(list).not.toHaveBeenCalled()
    })
    it('delegates each mutation to current domain authorization without replaying failures', async () => {
        const { view, bind } = fixture()
        await expect(
            view.executeViewAction(context, 'files', 'save', { input: { path: 'notes.md', content: 'new' } })
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect(bind).toHaveBeenCalledTimes(1)
        await expect(
            view.executeViewFileAction(
                context,
                'files',
                'upload',
                { input: { path: '' } },
                {
                    originalname: '../notes.md',
                    buffer: Buffer.alloc(0)
                }
            )
        ).rejects.toBeInstanceOf(BadRequestException)
        expect(bind).toHaveBeenCalledTimes(1)
    })
})
