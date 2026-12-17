import { z } from 'zod/v3'
import { iconDefinitionSchema } from '@xpert-ai/contracts'

/** Package exports are a runtime boundary; reject malformed declarations before registration. */
export const artifactTypeDefinitionSchema = z
  .object({
    contentTypeId: z.string().trim().min(1).max(200).optional(),
    icon: iconDefinitionSchema.optional(),
    title: z
      .object({
        en_US: z.string().trim().min(1).max(200),
        zh_Hans: z.string().trim().min(1).max(200).optional(),
        zh_Hant: z.string().trim().min(1).max(200).optional()
      })
      .strict()
      .optional(),
    kinds: z.array(z.enum(['html', 'markdown', 'pdf', 'pptx', 'image', 'file', 'site', 'presentation'])).min(1),
    collection: z.object({ allowCopy: z.boolean() }).strict().optional(),
    tokenSharing: z
      .object({ queryOperations: z.array(z.string().min(1).max(80)).min(1).max(16) })
      .strict()
      .optional(),
    useGrants: z
      .object({
        audience: z.literal('group'),
        permission: z.literal('read'),
        queryOperations: z.array(z.string().min(1).max(80)).max(32).optional()
      })
      .strict()
      .optional(),
    versioning: z
      .object({ mode: z.literal('draft-only') })
      .strict()
      .optional(),
    content: z
      .object({ mimeTypes: z.array(z.string().min(1)).min(1), maxBytes: z.number().int().positive() })
      .strict()
      .optional(),
    sharing: z
      .object({
        projectAccess: z.enum(['link-audience', 'public-snapshot']).optional(),
        accessModes: z
          .array(
            z.enum([
              'owner_only',
              'workspace_all',
              'organization_all',
              'custom_principals',
              'public_link',
              'signed_preview',
              'token_link'
            ])
          )
          .min(1),
        versionModes: z.array(z.enum(['latest', 'version'])).min(1),
        maxTtlSeconds: z.number().int().positive().optional(),
        allowDownload: z.boolean(),
        mutableLinks: z.boolean(),
        descriptor: z.boolean(),
        shareKey: z.string().min(1).optional()
      })
      .strict()
      .optional(),
    presentation: z.discriminatedUnion('mode', [
      z.object({ mode: z.literal('file') }).strict(),
      z.object({ mode: z.literal('snapshot') }).strict(),
      z.object({ mode: z.literal('authenticated'), allowDownloads: z.boolean().optional() }).strict()
    ])
  })
  .strict()
  .refine(
    (definition) => !definition.tokenSharing || definition.presentation.mode === 'authenticated',
    'Token query shares require an authenticated presentation provider'
  )
  .refine(
    (definition) => !definition.useGrants || definition.presentation.mode === 'authenticated',
    'Group use grants require an authenticated presentation'
  )
  .refine(
    (definition) =>
      definition.sharing?.projectAccess !== 'link-audience' ||
      (definition.presentation.mode === 'authenticated' &&
        definition.sharing.accessModes.every((mode) =>
          ['organization_all', 'workspace_all', 'custom_principals'].includes(mode)
        )),
    'Project link audiences require authenticated organization, workspace or explicit-principal sharing'
  )
  .refine(
    ({ sharing, presentation, content, collection, kinds }) =>
      sharing?.projectAccess !== 'public-snapshot' ||
      (presentation.mode === 'file' &&
        kinds.every((kind) => kind === 'image') &&
        content?.mimeTypes.every((mime) => mime === 'image/png') &&
        collection?.allowCopy === false &&
        Boolean(sharing.shareKey) &&
        sharing.accessModes.every((mode) => mode === 'public_link') &&
        sharing.versionModes.every((mode) => mode === 'version') &&
        !sharing.allowDownload &&
        !sharing.mutableLinks &&
        !sharing.descriptor),
    'Public Project snapshots require a fixed, immutable, inline PNG share without copy or descriptor access'
  )
