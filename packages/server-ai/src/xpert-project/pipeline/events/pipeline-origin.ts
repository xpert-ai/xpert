import { z } from 'zod/v3'
import {
    clientSecretGrantSourceSchema,
    SecretTokenBindingType,
    type IApiPrincipal,
    type TClientSecretGrantSource
} from '@xpert-ai/contracts'

// A callback is bound at launch. A session can delegate scope, never its own credentials.
const callbackBase = z.object({ version: z.literal(1), projectId: z.string().uuid() }).strict()
const callbackSchema = z.discriminatedUnion('kind', [
    callbackBase.extend({ kind: z.literal('user') }),
    callbackBase.extend({
        kind: z.literal('assistant'),
        audience: z.string().uuid(),
        source: z.custom<TClientSecretGrantSource>((value) => clientSecretGrantSourceSchema.safeParse(value).success)
    })
])

export function capturePipelineCallback(principal: IApiPrincipal | null, projectId: string, userId: string) {
    if (principal === null) return callbackSchema.parse({ version: 1, kind: 'user', projectId })
    if (
        principal.principalType !== 'client_secret' ||
        principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
        principal.resourceScope?.kind !== 'assistant' ||
        !principal.clientSecretId ||
        principal.id !== userId ||
        !principal.clientSecretExpiresAt ||
        !(principal.clientSecretExpiresAt.getTime() > Date.now()) ||
        !principal.grantSource ||
        (principal.grantSource.kind === 'project' && principal.grantSource.projectId !== projectId)
    )
        return undefined
    const captured = callbackSchema.safeParse({
        version: 1,
        kind: 'assistant',
        projectId,
        audience: principal.resourceScope.xpertId,
        source: principal.grantSource
    })
    return captured.success ? captured.data : undefined
}

/** Host-captured routing identity. Credentials and user-supplied callback destinations are excluded. */
export const pipelineOriginSchema = z
    .object({
        userId: z.string().uuid(),
        callback: callbackSchema.optional(),
        assistant: z
            .object({
                xpertId: z.string().uuid(),
                agentKey: z.string().min(1),
                conversationId: z.string().uuid(),
                threadId: z.string().min(1).max(128),
                executionId: z.string().uuid(),
                startedAt: z.string().datetime()
            })
            .strict()
            .optional()
    })
    .strict()
    .refine(({ callback, assistant }) => Boolean(callback) === Boolean(assistant))
export type PipelineOrigin = z.output<typeof pipelineOriginSchema>
