import { applicationInstallationScopeSchema } from '../application/application-scope.schema'
import { z } from 'zod/v3'

const identity = {
    installationScope: applicationInstallationScopeSchema,
    pluginName: z.string().trim().min(1).max(255),
    appName: z.string().trim().min(1).max(255)
}

export const applicationSetupSchema = z
    .object(identity)
    .strict()
    .transform((input) => ({
        ...(input.installationScope ? { installationScope: input.installationScope } : {}),
        pluginName: input.pluginName,
        appName: input.appName
    }))

export const applicationBindToolsetSchema = z
    .object({
        ...identity,
        key: z.string().trim().min(1).max(255),
        toolsetId: z.string().uuid()
    })
    .strict()
    .transform((input) => ({
        ...(input.installationScope ? { installationScope: input.installationScope } : {}),
        pluginName: input.pluginName,
        appName: input.appName,
        key: input.key,
        toolsetId: input.toolsetId
    }))

export const applicationBindConnectorSchema = z
    .object({
        ...identity,
        key: z.string().trim().min(1).max(255),
        bindingId: z.string().uuid()
    })
    .strict()
    .transform((input) => ({
        ...(input.installationScope ? { installationScope: input.installationScope } : {}),
        pluginName: input.pluginName,
        appName: input.appName,
        key: input.key,
        bindingId: input.bindingId
    }))

export type ApplicationSetupInput = z.output<typeof applicationSetupSchema>
export type ApplicationBindToolsetInput = z.output<typeof applicationBindToolsetSchema>
export type ApplicationBindConnectorInput = z.output<typeof applicationBindConnectorSchema>
