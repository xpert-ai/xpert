import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons'
import { z } from 'zod/v3'

function hasValidPathSegments(value: string): boolean {
  return (
    !/[\\\x00-\x1f\x7f]/.test(value) &&
    !/^[A-Za-z]:/.test(value) &&
    value.split('/').every((part) => part.length > 0 && part === part.trim() && part !== '.' && part !== '..')
  )
}

/** Portable Agent input; filesystem containment and authorization remain with the host. */
export const workspaceRelativeFilePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    hasValidPathSegments,
    'Use a workspace-relative file path with non-empty segments; no absolute paths, traversal or surrounding whitespace.'
  )

/** Directory discovery also accepts the workspace root and a trailing directory slash. */
export const workspaceRelativeDirectoryPathSchema = z
  .string()
  .transform((value) => (value.endsWith('/') ? value.slice(0, -1) : value))
  .pipe(z.union([z.literal('.'), workspaceRelativeFilePathSchema]))

/** File operand in the active sandbox's POSIX path namespace. */
export const workspaceToolFilePathSchema = z
  .string()
  .max(1024)
  .refine(
    (value) => hasValidPathSegments(value.replace(/^\//, '')),
    'Use a relative file path or an absolute path inside the current sandbox working directory.'
  )

/** Directory operand in the same namespace, including the working directory itself. */
export const workspaceToolDirectoryPathSchema = z.union([
  z.literal('/'),
  z
    .string()
    .transform((value) => value.replace(/\/$/, ''))
    .pipe(z.union([z.literal('.'), workspaceToolFilePathSchema]))
])

/** Canonical workspace identity of a validated tool operand. */
export function relativeWorkspaceToolPath(
  input: string,
  workingDirectory: string | undefined,
  directory = false
): string {
  if (!input.startsWith('/')) {
    return directory ? workspaceRelativeDirectoryPathSchema.parse(input) : workspaceRelativeFilePathSchema.parse(input)
  }
  if (!workingDirectory?.startsWith('/')) throw new Error('An absolute sandbox working directory is required.')
  const root = workingDirectory.replace(/\/+$/, '')
  if (directory && input === (root || '/')) return '.'
  if (!input.startsWith(root + '/') || input.length === root.length + 1) {
    throw new Error('The path must be inside the current sandbox working directory.')
  }
  return workspaceRelativeFilePathSchema.parse(input.slice(root.length + 1))
}

/** Host-owned metadata lets plugins observe file intent without guessing tool names. */
export const workspaceFileMutationMetadata = {
  workspaceFileOperation: { type: 'mutation', pathArgument: 'file_path' }
} as const

const mutationMetadata = z.object({
  workspaceFileOperation: z.object({
    type: z.literal('mutation'),
    pathArgument: z.string().min(1)
  })
})

export function workspaceFileMutationPath(metadata: unknown, args: Record<string, unknown>): string | undefined {
  const descriptor = mutationMetadata.safeParse(metadata)
  if (!descriptor.success) return undefined
  const path = workspaceToolFilePathSchema.safeParse(args[descriptor.data.workspaceFileOperation.pathArgument])
  if (!path.success) return undefined
  if (!path.data.startsWith('/')) return path.data
  const sandbox = AsyncLocalStorageProviderSingleton.getRunnableConfig()?.configurable?.sandbox
  const root = sandbox?.backend?.workingDirectory || sandbox?.workingDirectory
  try {
    return relativeWorkspaceToolPath(path.data, typeof root === 'string' ? root : undefined)
  } catch {
    return undefined
  }
}
