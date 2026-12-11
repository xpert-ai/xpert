import { t } from 'i18next'

export const dependencyMessages = {
	Complex: 'Plugin dependency constraints are too complex.',
	Cycle: 'Plugin dependency cycle: {{path}}',
	Limit: 'An application cannot require more than 64 plugins.',
	Conflict:
		'Plugin {{pluginName}} at version {{version}} is incompatible with required version {{range}}. Update the dependency configuration or resolve the installed version first.',
	Unresolved: 'Plugin dependency versions could not be resolved.',
	Definition: 'Application definition unavailable: {{app}}',
	NotInstalled: 'Plugin is not installed: {{pluginName}}',
	Version: 'Plugin version unavailable: {{pluginName}}',
	Install: 'Plugin installation failed: {{pluginName}}',
	Forbidden: 'You cannot install the required plugin: {{pluginName}}',
	Scope: 'This application does not support organization initialization.',
	Pending: 'The system is restarting. Waiting for all application plugins to become available.',
	Metadata: 'Cannot read dependency metadata for {{pluginName}}. Try again when the package registry is available.'
} as const

export function dependencyMessage(key: keyof typeof dependencyMessages, values: Record<string, string> = {}) {
	const defaultValue = dependencyMessages[key]
	return (
		t(`server-ai:Error.ApplicationPlugin${key}`, { defaultValue, ...values }) ||
		defaultValue.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? name)
	)
}
