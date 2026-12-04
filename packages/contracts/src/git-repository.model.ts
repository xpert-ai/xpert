import { z } from 'zod/v3'

/** Exact Git object identity; branch names are never immutable source references. */
export const gitCommitSchema = z.string().regex(/^[a-f0-9]{40}$/)
export const gitRepositoryPathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (value) =>
      !value.includes('\\') &&
      !value.startsWith('/') &&
      value
        .split('/')
        .every(
          (segment) =>
            !!segment && segment !== '.' && segment !== '..' && segment !== '.git' && !/[\x00-\x1f\x7f]/.test(segment)
        ),
    'Use a normalized relative path without traversal or Git metadata'
  )

/** A host-local repository scopes an opaque provider ID (PR, MR or another review system). */
export const gitChangeRequestSchema = z
  .object({
    // Preserve source-registry keys, including namespaced plugin registrations.
    provider: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^\s\x00-\x1f\x7f]+$/),
    repositoryId: z.string().uuid(),
    externalId: z.string().trim().min(1).max(200),
    displayId: z.string().min(1).max(200).optional(),
    url: z
      .string()
      .url()
      .refine((value) => {
        const url = new URL(value)
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      })
  })
  .strict()
export type GitChangeRequest = z.infer<typeof gitChangeRequestSchema>

/** Availability describes transport operations, not the caller's authorization. */
export interface GitRepositoryCapabilities {
  readRevision: boolean
  writeCandidate: boolean
  changeRequests: boolean
  publicationReachability: boolean
}
