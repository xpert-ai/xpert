import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Injectable, OnModuleInit } from '@nestjs/common'
import { getConfig } from '@xpert-ai/server-config'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { pluginDependenciesSchema } from '../application-dependencies/plugin-dependency-plan'

const catalogSchema = z.array(
	z
		.object({
			pluginName: z.string().regex(/^(@[a-z0-9-]+\/)?[a-z0-9-]+$/),
			appName: z.string().trim().min(1),
			version: z.string().trim().min(1),
			pluginDependencies: pluginDependenciesSchema.default([]),
			displayName: z.object({ en_US: z.string(), zh_Hans: z.string() }).strict()
		})
		.strict()
		.transform((item) => ({
			pluginName: item.pluginName,
			appName: item.appName,
			version: item.version,
			displayName: { en_US: item.displayName.en_US, zh_Hans: item.displayName.zh_Hans },
			pluginDependencies: item.pluginDependencies.map((dependency) => ({
				pluginName: dependency.pluginName,
				version: dependency.version
			}))
		}))
)

export type SetupApplicationRecommendation = z.output<typeof catalogSchema>[number]

@Injectable()
export class SetupApplicationCatalog implements OnModuleInit {
	// All setup handlers share one validated startup snapshot; invalid configuration must fail bootstrap.
	private recommendations: SetupApplicationRecommendation[] = []

	onModuleInit() {
		this.recommendations = readSetupApplicationCatalog()
	}

	getAll(): readonly SetupApplicationRecommendation[] {
		return this.recommendations
	}

	find(pluginName: string, appName: string): SetupApplicationRecommendation | undefined {
		return this.recommendations.find((item) => item.pluginName === pluginName && item.appName === appName)
	}
}

/** Read the single deployment-owned catalog; never fall back to a bundled list. */
export function readSetupApplicationCatalog(): SetupApplicationRecommendation[] {
	const filePath = join(getConfig().assetOptions.serverRoot, 'config', 'applications.json')
	let content: string
	try {
		content = readFileSync(filePath, 'utf8')
	} catch {
		throw new Error(
			t('server-ai:Error.SetupApplicationConfigUnreadable', {
				interpolation: { escapeValue: false },
				defaultValue:
					'Cannot read application configuration {{filePath}}. Create a readable JSON array file before starting the API; use [] for no recommended applications.',
				filePath
			})
		)
	}
	let value: unknown
	try {
		value = JSON.parse(content)
	} catch {
		throw new Error(
			t('server-ai:Error.SetupApplicationConfigInvalidJson', {
				interpolation: { escapeValue: false },
				defaultValue:
					'Application configuration {{filePath}} is not valid JSON. Correct it before restarting the API.',
				filePath
			})
		)
	}
	const parsed = catalogSchema.safeParse(value)
	if (!parsed.success) {
		throw new Error(
			t('server-ai:Error.SetupApplicationConfigInvalid', {
				interpolation: { escapeValue: false },
				defaultValue:
					'Invalid application configuration {{filePath}}: {{fields}}. Check the fields before restarting the API.',
				filePath,
				fields: parsed.error.issues.map((issue) => `${issue.path.join('.') || '$'} (${issue.code})`).join(', ')
			})
		)
	}
	const identities = new Set<string>()
	for (const [index, item] of parsed.data.entries()) {
		const identity = `${item.pluginName}:${item.appName}`
		if (identities.has(identity)) {
			throw new Error(
				t('server-ai:Error.SetupApplicationConfigInvalid', {
					interpolation: { escapeValue: false },
					defaultValue:
						'Invalid application configuration {{filePath}}: {{fields}}. Check the fields before restarting the API.',
					filePath,
					fields: `${index}.pluginName/appName (duplicate)`
				})
			)
		}
		identities.add(identity)
	}
	return parsed.data
}
