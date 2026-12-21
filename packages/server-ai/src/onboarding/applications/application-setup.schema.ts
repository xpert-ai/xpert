import { z } from 'zod/v3'
import { applicationNotificationSettingsSchema } from '@xpert-ai/contracts'
import { applicationDetailQuerySchema } from '../../plugin-resource/application/application-scope.schema'
import { applicationInitializeSchema } from '../../plugin-resource/application-toolsets/application-initialize.schema'
import {
    applicationBindToolsetSchema,
    applicationBindConnectorSchema,
    applicationSetupSchema
} from '../../plugin-resource/application-setup/application-setup.schema'
import { saveOrganizationSettingsSchema } from '../../plugin-resource/application-setup/organization-settings.schema'

const organizationScope = z.literal('organization').default('organization')
const isOrganization = (input: { installationScope?: string }) =>
    !input.installationScope || input.installationScope === 'organization'
const inOrganization = <T extends { installationScope?: string }>(input: T) => ({
    ...input,
    installationScope: 'organization' as const
})

export const setupApplicationsQuery = z.object({ installationScope: organizationScope }).strict()
export const setupApplicationDetailQuery = applicationDetailQuerySchema.extend({ installationScope: organizationScope })
export const setupApplicationInitialize = applicationInitializeSchema.refine(isOrganization).transform(inOrganization)
export const setupApplicationPrepare = applicationSetupSchema.refine(isOrganization).transform(inOrganization)
export const setupApplicationBindConnector = applicationBindConnectorSchema
    .refine(isOrganization)
    .transform(inOrganization)
export const setupApplicationBindToolset = applicationBindToolsetSchema.refine(isOrganization).transform(inOrganization)
export const setupApplicationSettings = saveOrganizationSettingsSchema
    .extend({ installationScope: organizationScope })
    .transform(inOrganization)
export const setupApplicationNotifications = applicationSetupSchema
    .innerType()
    .extend({
        installationScope: organizationScope,
        notifications: applicationNotificationSettingsSchema
    })
    .strict()
    .transform(inOrganization)
