import { fileOperations, projectHostAccess } from '../xpert-project/services/project-action.policy'
import { builtinIcon } from '../shared/icons/builtin-icons'
import { t } from 'i18next'
import { BadRequestException, Inject } from '@nestjs/common'
import { z } from 'zod'
import {
    AGENT_WORKBENCH_SLOT,
    WORKSPACE_FILES_FEATURE,
    type XpertResolvedViewHostContext,
    type XpertExtensionViewManifest,
    type XpertViewActionRequest
} from '@xpert-ai/contracts'
import {
    ViewExtensionProvider,
    type IXpertViewExtensionProvider,
    type XpertViewFileActionFile
} from '@xpert-ai/plugin-sdk'
import { builtinRemoteEntry } from '../view-extension/builtin-remote-entry'
import { WorkspaceFilesBindingService } from './files-binding.service'
import {
    FILES_VIEW_PROVIDER,
    FILES_VIEW_SLOT,
    FILE_TRANSFER_LIMIT,
    listInput,
    pathInput,
    saveInput,
    workspaceFileSchema
} from './model'
import { downloadFiles } from './files-download'

const label = (en_US: string, zh_Hans: string) => ({ en_US, zh_Hans })
function input<T>(schema: z.ZodType<T>, value: XpertViewActionRequest['input']): T {
    const parsed = schema.safeParse(value)
    if (!parsed.success)
        throw new BadRequestException(
            t('server-ai:Error.WorkspaceFilesRequestInvalid', { defaultValue: 'Invalid workspace file request' })
        )
    return parsed.data
}

@ViewExtensionProvider(FILES_VIEW_PROVIDER)
export class WorkspaceFilesViewProvider implements IXpertViewExtensionProvider {
    constructor(
        @Inject(WorkspaceFilesBindingService) private readonly bindings: Pick<WorkspaceFilesBindingService, 'bind'>
    ) {}
    supports(context: XpertResolvedViewHostContext) {
        return ['project', 'agent', 'user'].includes(context.hostType)
    }
    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        const agent = context.hostType === 'agent'
        if (
            !this.supports(context) ||
            slot !== (agent ? AGENT_WORKBENCH_SLOT : context.hostType === 'user' ? 'user.files' : FILES_VIEW_SLOT)
        )
            return []
        const project = context.hostType === 'project' || (agent && !!context.runtimeScope?.projectId)
        const required = (key: string) =>
            project ? { requiredHostAccess: projectHostAccess(fileOperations, key) } : {}
        return [
            {
                key: 'files',
                title:
                    agent && !project
                        ? { en_US: 'Resource library', zh_Hans: '资料库', zh_Hant: '資料庫' }
                        : label('Files', '文件'),
                hostType: context.hostType,
                slot,
                source: { provider: FILES_VIEW_PROVIDER },
                refreshable: true,
                icon: {
                    type: 'svg',
                    value: builtinIcon('files')
                },
                ...(agent
                    ? {
                          activation: { requiredFeatures: [WORKSPACE_FILES_FEATURE] },
                          workbench: { openMode: 'on-demand' as const, menu: { enabled: true, order: 20 } }
                      }
                    : {}),
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'workspace-files' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: { mode: 'platform', cache: { enabled: false } },
                clientCommands: [
                    { key: 'workspace.files.editor.open', label: label('Open editor', '打开编辑器'), required: false }
                ],
                actions: [
                    ...['list', 'read', 'download', 'save', 'delete'].map((key) => ({
                        key,
                        ...required(key),
                        label: label('Files', '文件'),
                        actionType: 'invoke' as const
                    })),
                    {
                        key: 'upload',
                        ...required('upload'),
                        label: label('Upload', '上传'),
                        actionType: 'invoke',
                        transport: 'file'
                    }
                ]
            }
        ]
    }
    async getViewData(context: XpertResolvedViewHostContext) {
        return { item: await (await this.bindings.bind(context)).describe() }
    }
    async executeViewAction(
        context: XpertResolvedViewHostContext,
        _view: string,
        action: string,
        request: XpertViewActionRequest
    ) {
        const files = await this.bindings.bind(context)
        if (action === 'list') {
            const { path } = input(listInput, request.input)
            // Strip public URLs and storage metadata: all reads stay behind the authorized bridge.
            return { success: true, data: (await files.list(path)).map((file) => workspaceFileSchema.parse(file)) }
        }
        const { path } = input(action === 'save' ? saveInput : pathInput, request.input)
        switch (action) {
            case 'read':
                return {
                    success: true,
                    data: {
                        ...workspaceFileSchema.parse(await files.read(path)),
                        capabilities: (await files.describe()).capabilities
                    }
                }
            case 'download':
                return { success: true, data: await downloadFiles(await files.download(path)) }
            case 'save':
                return {
                    success: true,
                    data: workspaceFileSchema.parse(await files.save(path, input(saveInput, request.input).content))
                }
            case 'delete':
                await files.delete(path)
                return { success: true }
            default:
                throw new BadRequestException(
                    t('server-ai:Error.WorkspaceFilesActionUnsupported', { defaultValue: 'Unsupported file action' })
                )
        }
    }
    async executeViewFileAction(
        context: XpertResolvedViewHostContext,
        _view: string,
        action: string,
        request: XpertViewActionRequest,
        file: XpertViewFileActionFile
    ) {
        if (action !== 'upload' || file.buffer.length > FILE_TRANSFER_LIMIT)
            throw new BadRequestException(
                t('server-ai:Error.WorkspaceFilesUploadInvalid', {
                    defaultValue: 'Invalid upload or file exceeds 25 MB'
                })
            )
        const { path } = input(listInput, request.input)
        const { path: name } = input(pathInput, { path: file.originalname })
        if (name.includes('/'))
            throw new BadRequestException(
                t('server-ai:Error.WorkspaceFilesNameRequired', { defaultValue: 'A file name is required' })
            )
        const files = await this.bindings.bind(context)
        return {
            success: true,
            data: workspaceFileSchema.parse(await files.uploadToFolder(path, { ...file, originalname: name }))
        }
    }
    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'workspace-files', 'Files')
    }
}
