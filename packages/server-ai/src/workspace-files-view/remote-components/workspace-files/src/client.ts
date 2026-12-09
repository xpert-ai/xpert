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
export const canWriteWorkspaceFile = (file: WorkspaceFile) => file.capabilities?.canWrite === true
type Options = { signal?: AbortSignal }

// Bind once per frame scope. Async preparation cannot redirect an upload after an organization/context switch.
export function createFilesClient(descriptor: FilesDescriptor) {
    const send = scopedRequest()
    async function action<T>(
        scope: WorkspaceFileScope,
        key: string,
        input: object,
        schema: z.ZodType<T>,
        options?: Options
    ) {
        if (scope.key !== descriptor.key) throw new Error('View context changed')
        options?.signal?.throwIfAborted()
        const response = z
            .object({ success: z.boolean(), message: z.string().optional(), data: z.unknown().optional() })
            .parse(await send('executeAction', { actionKey: key, input }))
        options?.signal?.throwIfAborted()
        if (!response.success) throw new Error(response.message || 'Request failed')
        return schema.parse(response.data)
    }
    return {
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
                if (scope.key !== descriptor.key) throw new Error('View context changed')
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
