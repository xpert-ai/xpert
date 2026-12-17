import { z } from 'zod/v3'

export const marketplaceApplicationsQuery = z.object({}).strict()

export const marketplaceApplicationIdentity = z
	.object({
		pluginName: z
			.string()
			.trim()
			.min(1)
			.max(214)
			.regex(/^(@[a-z0-9-]+\/)?[a-z0-9._-]+$/),
		appName: z.string().trim().min(1).max(256),
		installationScope: z.literal('organization').default('organization')
	})
	.strict()
