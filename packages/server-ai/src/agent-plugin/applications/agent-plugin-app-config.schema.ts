import {
    applicationNotificationDeclarationSchema,
    AiModelTypeEnum,
    type AgentPluginAppConfig
} from '@xpert-ai/contracts'
import { z } from 'zod/v3'

const text = z.union([
    z.string().trim().min(1).max(20000),
    z.object({ en_US: z.string().min(1), zh_Hans: z.string().optional(), zh_Hant: z.string().optional() }).strict()
])
const key = z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(64)
const scope = z.enum(['personal', 'organization'])

/** Screenshots are package files or public HTTPS URLs, never host filesystem paths. */
export const applicationImageSchema = z
    .string()
    .max(1000)
    .refine((value) => {
        if (value.startsWith('https://')) {
            try {
                const url = new URL(value)
                return !url.username && !url.password && !url.hash
            } catch {
                return false
            }
        }
        return (
            /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)*\.(png|jpg|jpeg|webp|gif|svg)$/.test(value) &&
            !value.split('/').some((part) => part === '.' || part === '..')
        )
    }, 'Use a package-relative image path or an HTTPS URL without credentials')

export const agentPluginAppConfigSchema = z
    .object({
        scope: z.union([
            scope,
            z
                .array(scope)
                .min(1)
                .max(2)
                .refine((values) => new Set(values).size === values.length)
        ]),
        notifications: applicationNotificationDeclarationSchema.optional(),
        assistantTemplateKey: key,
        workspace: z
            .object({
                mode: z.literal('dedicated'),
                name: text,
                description: text.optional(),
                sharing: z.literal('private').optional()
            })
            .strict(),
        knowledgebases: z
            .array(
                z
                    .object({
                        key,
                        name: text,
                        description: text.optional(),
                        permission: z.enum(['organization', 'private']),
                        applicationTags: z.array(z.string().min(1).max(100)).max(30).optional(),
                        graphRag: z.object({ enabled: z.boolean() }).strict().optional()
                    })
                    .strict()
            )
            .max(30)
            .refine((items) => new Set(items.map(({ key }) => key)).size === items.length)
            .optional(),
        modelRequirements: z
            .object({
                primary: z.boolean().optional(),
                embedding: z.boolean().optional(),
                vision: z.boolean().optional(),
                speechToText: z.boolean().optional(),
                embeddingLabel: text.optional(),
                visionLabel: text.optional(),
                auxiliary: z
                    .array(
                        z
                            .object({
                                provider: z.string().min(1),
                                model: z.string().min(1),
                                modelType: z.nativeEnum(AiModelTypeEnum)
                            })
                            .strict()
                    )
                    .max(30)
                    .optional()
            })
            .strict()
            .optional(),
        presentation: z
            .object({
                tagline: text.optional(),
                longDescription: text.optional(),
                developer: z.string().max(200).optional(),
                screenshots: z.array(applicationImageSchema).max(20).optional(),
                features: z
                    .array(
                        z
                            .object({
                                key,
                                title: text,
                                description: text.optional(),
                                icon: z
                                    .object({ type: z.literal('emoji'), value: z.string().max(100) })
                                    .strict()
                                    .optional()
                            })
                            .strict()
                    )
                    .max(30)
                    .optional(),
                useCases: z.array(text).max(30).optional(),
                dataScope: text.optional(),
                initializationSummary: text.optional(),
                initializationSteps: z.array(text).max(30).optional()
            })
            .strict()
            .optional(),
        entry: z
            .object({ type: z.literal('assistant-chat') })
            .strict()
            .optional()
    })
    .strict() as z.ZodType<AgentPluginAppConfig>
