import type { AgentMiddlewareTemplatePolicy } from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import {
    COMPRESSION_PRESERVE_THRESHOLD,
    DEFAULT_COMPRESSION_TOKEN_THRESHOLD,
    PROTECTED_USER_TURNS
} from './context-compression.shared'

const contextCompressionOptions = z
    .object({
        threshold: z.number().finite().min(0).max(1).optional(),
        preserveFraction: z.number().finite().min(0).max(1).optional(),
        enableTwoPhaseCompression: z.boolean().optional(),
        protectedUserTurns: z.number().int().nonnegative().optional()
    })
    .strict()
    .default({})

/** Keeps only deterministic, credential-free compression settings in Assistant templates. */
export const contextCompressionTemplatePolicy: AgentMiddlewareTemplatePolicy = {
    kind: 'options',
    exportOptions(options) {
        const value = contextCompressionOptions.parse(options)
        return {
            threshold: value.threshold ?? DEFAULT_COMPRESSION_TOKEN_THRESHOLD,
            preserveFraction: value.preserveFraction ?? COMPRESSION_PRESERVE_THRESHOLD,
            enableTwoPhaseCompression: value.enableTwoPhaseCompression ?? true,
            protectedUserTurns: value.protectedUserTurns ?? PROTECTED_USER_TURNS
        }
    },
    importOptions(options) {
        return contextCompressionOptions.parse(options)
    }
}
