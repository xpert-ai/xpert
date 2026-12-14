import { createViewPermissions } from '../../../../shared/view-permissions'
import { z } from 'zod'
import { scopedRequest } from '@xpert-ai/plugin-sdk/remote-component'
import {
    downloadSchema,
    workspaceFileSchema,
    FILE_TRANSFER_LIMIT,
    type FilesDescriptor,
    type WorkspaceFile
} from '../../../model'

export type XpertWorkspaceFile = WorkspaceFile
export type WorkspaceFileScope = FilesDescriptor
export type FileEditorHandle = { dirty: boolean; save: () => Promise<void> }
export function filePermissions(scope: WorkspaceFileScope, file?: WorkspaceFile) {
    const grants = scope.capabilities
    return createViewPermissions({
        'file.list': grants.canList,
        'file.read': grants.canRead,
        'file.download': grants.canRead,
        'file.update': grants.canWrite && (!file || file.capabilities?.canWrite === true),
        'file.upload': grants.canWrite,
        'file.delete': grants.canDelete
    })
}
type Options = { signal?: AbortSignal }

// Bind once per frame scope. Async preparation cannot redirect an upload after an organization/context switch.
export function createFilesClient(descriptor: FilesDescriptor) {
    const send = scopedRequest()
    const permissions = filePermissions(descriptor)
    const requirements = {
        list: 'file.list',
        read: 'file.read',
        download: 'file.download',
        save: 'file.update',
        upload: 'file.upload',
        delete: 'file.delete'
    } as const
    function requireAction(scope: WorkspaceFileScope, key: keyof typeof requirements) {
        if (scope.key !== descriptor.key) throw new Error('View context changed')
        if (!permissions.can(requirements[key])) throw new Error('File action unavailable')
    }
    async function action<T>(
        scope: WorkspaceFileScope,
        key: keyof typeof requirements,
        input: object,
        schema: z.ZodType<T>,
        options?: Options
    ) {
        requireAction(scope, key)
        options?.signal?.throwIfAborted()
        const response = z
            .object({ success: z.boolean(), message: z.string().optional(), data: z.unknown().optional() })
            .parse(await send('executeAction', { actionKey: key, input }))
        options?.signal?.throwIfAborted()
        if (!response.success) throw new Error(response.message || 'Request failed')
        return schema.parse(response.data)
    }
    return {
        permissions,
        workbench: {
            listFiles: (scope: WorkspaceFileScope, path: string, options?: Options) =>
                action(scope, 'list', { path }, z.array(workspaceFileSchema), options),
            readFile: (scope: WorkspaceFileScope, path: string, options?: Options) =>
                action(scope, 'read', { path }, workspaceFileSchema, options),
            saveFile: (scope: WorkspaceFileScope, path: string, content: string, options?: Options) =>
                action(scope, 'save', { path, content }, workspaceFileSchema, options),
            deleteFile: (scope: WorkspaceFileScope, path: string, options?: Options) =>
                action(scope, 'delete', { path }, z.undefined(), options),
            downloadFile: async (scope: WorkspaceFileScope, path: string, options?: Options) => {
                const result = await action(scope, 'download', { path }, downloadSchema, options)
                const bytes = Uint8Array.from(atob(result.base64), (character) => character.charCodeAt(0))
                if (bytes.length !== result.size || bytes.length > FILE_TRANSFER_LIMIT)
                    throw new Error('Invalid download')
                return new Blob([bytes], { type: result.mimeType })
            },
            uploadFile: async (scope: WorkspaceFileScope, path: string, file: Blob, name: string) => {
                requireAction(scope, 'upload')
                if (file.size > FILE_TRANSFER_LIMIT) throw new Error('File transfer exceeds 25 MB')
                const buffer = await file.arrayBuffer()
                const result = z
                    .object({
                        success: z.boolean(),
                        message: z.string().optional(),
                        data: workspaceFileSchema.optional()
                    })
                    .parse(
                        await send('executeFileAction', {
                            actionKey: 'upload',
                            input: { path },
                            file: { name, type: file.type, buffer }
                        })
                    )
                if (!result.success || !result.data) throw new Error(result.message || 'Upload failed')
                return result.data
            }
        }
    }
}
export type Client = ReturnType<typeof createFilesClient>
