import { z } from 'zod'

export const FILES_VIEW_PROVIDER = 'platform.workspace-files'
export const FILES_VIEW_KEY = `${FILES_VIEW_PROVIDER}__files`
export const FILES_VIEW_SLOT = 'project.files'
export const FILE_TRANSFER_LIMIT = 25 * 1024 * 1024

// Presentation describes a server-bound volume; these values are never accepted as authority from the frame.
export const filesVolumeSchema = z.enum([
    'projects',
    'users',
    'knowledges',
    'skills',
    'xperts',
    'user-xperts',
    'workspaces',
    'environment',
    'runtime-jobs'
])
export const filesCapabilitiesSchema = z.object({
    canList: z.boolean(),
    canRead: z.boolean(),
    canWrite: z.boolean(),
    canDelete: z.boolean()
})
export const filesDescriptorSchema = z.object({
    catalog: filesVolumeSchema,
    key: z.string(),
    capabilities: filesCapabilitiesSchema
})
export const workspaceFileSchema = z.object({
    filePath: z.string(),
    fullPath: z.string().optional(),
    fileType: z.string().optional(),
    mimeType: z.string().optional(),
    size: z.number().optional(),
    hasChildren: z.boolean().optional(),
    contents: z.string().optional(),
    previewText: z.string().optional(),
    capabilities: filesCapabilitiesSchema.optional()
})
export type FilesDescriptor = z.infer<typeof filesDescriptorSchema>
export type FilesCapabilities = z.infer<typeof filesCapabilitiesSchema>
export type WorkspaceFile = z.infer<typeof workspaceFileSchema>

export const relativeFilePath = z
    .string()
    .max(4096)
    .refine(
        (value) =>
            !/[\\\x00-\x1f]/.test(value) && value.split('/').every((part) => !!part && part !== '.' && part !== '..'),
        'A relative workspace path is required'
    )
export const directoryPath = z.union([z.literal(''), relativeFilePath])
export const pathInput = z.object({ path: relativeFilePath }).strict()
export const listInput = z.object({ path: directoryPath.default('') }).strict()
export const saveInput = pathInput.extend({ content: z.string().max(5 * 1024 * 1024) }).strict()
export const downloadSchema = z.object({
    name: z.string(),
    mimeType: z.string(),
    base64: z.string(),
    size: z.number().max(FILE_TRANSFER_LIMIT)
})
