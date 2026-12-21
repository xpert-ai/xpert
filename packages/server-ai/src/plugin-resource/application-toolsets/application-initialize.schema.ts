import { llmRoleSchema } from '../../copilot/llm-defaults'
import { applicationNotificationSettingsSchema } from '@xpert-ai/contracts'
import { applicationInstallationScopeSchema } from '../application/application-scope.schema'
import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import { organizationSettingsSchema } from '../application-setup/organization-settings.schema'
import { z } from 'zod/v3'

const identifier = z.string().trim().min(1).max(255)

/** Only option IDs are accepted. Credentials and ownership stay in their owning APIs. The selected scope is validated against trusted metadata. */
export const applicationInitializeSchema = z
    .object({
        installationScope: applicationInstallationScopeSchema,
        pluginName: identifier,
        appName: identifier,
        operationId: identifier,
        primaryModelId: identifier.optional(),
        primaryModelRole: llmRoleSchema.optional(),
        embeddingModelId: identifier.optional(),
        visionModelId: identifier.optional(),
        speechToTextModelId: identifier.optional(),
        organizationSettings: organizationSettingsSchema.optional(),
        notifications: applicationNotificationSettingsSchema.optional(),
        roleAssignments: z
            .record(
                z
                    .string()
                    .max(255)
                    .regex(/^assistant:(primary|(role|standalone):.+)$/),
                z
                    .object({
                        appointmentId: z.string().uuid().nullable(),
                        roleKey: identifier.nullable()
                    })
                    .strict()
                    .transform(({ roleKey, appointmentId }) => ({ roleKey, appointmentId }))
            )
            .optional(),
        toolsets: z
            .array(z.object({ key: identifier, toolsetId: z.string().uuid() }).strict())
            .max(100)
            .optional()
    })
    .strict()
    .refine((input) => !(input.primaryModelRole && input.primaryModelId))
    .refine((input) => new Set(input.toolsets?.map((item) => item.key)).size === (input.toolsets?.length ?? 0))
    // Explicit output properties retain required fields even in host builds without strictNullChecks.
    .transform((input) => ({
        ...(input.installationScope ? { installationScope: input.installationScope } : {}),
        ...(input.roleAssignments ? { roleAssignments: input.roleAssignments } : {}),
        ...(input.notifications ? { notifications: input.notifications } : {}),
        pluginName: input.pluginName,
        appName: input.appName,
        operationId: input.operationId,
        ...(input.primaryModelRole ? { primaryModelRole: input.primaryModelRole } : {}),
        ...(input.primaryModelId ? { primaryModelId: input.primaryModelId } : {}),
        ...(input.embeddingModelId ? { embeddingModelId: input.embeddingModelId } : {}),
        ...(input.visionModelId ? { visionModelId: input.visionModelId } : {}),
        ...(input.speechToTextModelId ? { speechToTextModelId: input.speechToTextModelId } : {}),
        ...(input.organizationSettings ? { organizationSettings: input.organizationSettings } : {}),
        ...(input.toolsets
            ? { toolsets: input.toolsets.map((item) => ({ key: item.key, toolsetId: item.toolsetId })) }
            : {})
    }))

export type ApplicationInitializeInput = z.output<typeof applicationInitializeSchema>

export function invalidApplicationInitializeRequest() {
    return new BadRequestException(
        t('server-ai:Error.ApplicationInitializeRequestInvalid', {
            defaultValue:
                'Invalid application setup request. Refresh the application and select its configurations again.'
        })
    )
}
