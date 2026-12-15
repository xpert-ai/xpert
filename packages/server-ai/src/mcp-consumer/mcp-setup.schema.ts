import { MCPServerType } from '@xpert-ai/contracts'
import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import { z } from 'zod/v3'

export const oauthDraft = z
    .object({
        url: z.string().url().max(4096),
        binding: z.enum(['user', 'organization']),
        scopes: z.array(z.string().min(1).max(256)).max(100).optional()
    })
    .strict()

const server = z
    .object({
        type: z.literal(MCPServerType.HTTP),
        url: oauthDraft.shape.url,
        headers: z.record(z.string().regex(/^[a-zA-Z0-9_-]+$/), z.string().max(8192)).optional(),
        auth: z
            .discriminatedUnion('type', [
                z.object({ type: z.literal('none') }).strict(),
                z.object({ type: z.literal('manual_header') }).strict(),
                z
                    .object({
                        type: z.literal('api_key'),
                        headerName: z.string().regex(/^[a-zA-Z0-9_-]+$/),
                        value: z.string().min(1)
                    })
                    .strict(),
                z
                    .object({
                        type: z.literal('connector'),
                        provider: z.string().min(1).max(180),
                        bindingId: z.string().uuid(),
                        resource: z.string().url().max(4096)
                    })
                    .strict(),
                oauthDraft.omit({ url: true }).extend({ type: z.literal('oauth') })
            ])
            .optional(),
        toolNamePrefix: z.string().max(100).optional(),
        useNodeEventSource: z.boolean().optional(),
        automaticSSEFallback: z.boolean().optional(),
        defaultToolTimeout: z.number().positive().optional(),
        reconnect: z
            .object({
                enabled: z.boolean().optional(),
                maxAttempts: z.number().int().optional(),
                delayMs: z.number().optional()
            })
            .strict()
            .optional()
    })
    .strict()
    .transform((input) => {
        const auth = input.auth
        const base = { ...input, type: MCPServerType.HTTP as const }
        switch (auth?.type) {
            case 'oauth':
                return { ...base, auth: { type: auth.type, binding: auth.binding, scopes: auth.scopes } }
            case 'connector':
                return {
                    ...base,
                    auth: {
                        type: auth.type,
                        provider: auth.provider,
                        bindingId: auth.bindingId,
                        resource: auth.resource
                    }
                }
            case 'api_key':
                return { ...base, auth: { type: auth.type, headerName: auth.headerName, value: auth.value } }
            case 'none':
            case 'manual_header':
                return { ...base, auth: { type: auth.type } }
            default:
                return { ...base, auth: undefined }
        }
    })

export const previewInput = z
    .object({
        name: z.string().trim().min(1).max(191),
        server,
        draftId: z.string().uuid().optional()
    })
    .strict()

export const commitInput = previewInput.extend({
    draftId: z.string().uuid(),
    enabled: z.array(z.string()),
    description: z.string().max(10000).nullish(),
    avatar: z.object({ url: z.string().max(100000) }).optional()
})

export type OAuthDraft = z.output<typeof oauthDraft>
export type PreviewInput = z.output<typeof previewInput>
export type CommitInput = z.output<typeof commitInput>
export const invalidSetup = () =>
    new BadRequestException(
        t('server-ai:Error.McpSetupInvalid', {
            defaultValue: 'Check the MCP address, permissions and sign-in, then try again.'
        })
    )
