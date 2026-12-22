import { z } from 'zod/v3'
import { applicationDetailQuerySchema } from '../application/application-scope.schema'

export const managementScopeSchema = z.object({ installationScope: z.enum(['personal', 'organization']) }).strict()
export const managementTargetSchema = applicationDetailQuerySchema.extend(managementScopeSchema.shape).strict()
export const managementOwnerSchema = z.object({ workspaceId: z.string().uuid() }).strict()
export const confirmResetSchema = managementTargetSchema
    .extend({
        acknowledgeArchive: z.literal(true).optional(),
        version: z.string().regex(/^\d{13}\.[a-f0-9]{64}$/)
    })
    .strict()

export type ManagementScope = z.output<typeof managementScopeSchema>['installationScope']
export type ManagementTarget = z.output<typeof managementTargetSchema>
export type ConfirmReset = z.output<typeof confirmResetSchema>
