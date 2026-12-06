import {
    getPluginApplicationScopes,
    type PluginApplicationScope,
    type PluginTemplateApplicationSummary
} from '@xpert-ai/contracts'
import type { PortablePlugin } from '../packages/agent-plugin-parser'

/** One optional App per package; stable identity is independent of title, version and Project App keys. */
export function agentPluginApplication(
    descriptor: PortablePlugin,
    scope?: PluginApplicationScope
): PluginTemplateApplicationSummary | undefined {
    const config = descriptor.appConfig
    if (!config) return undefined
    const pluginName = `agent-plugin/${descriptor.name}`
    return {
        id: `${pluginName}:${descriptor.name}`,
        pluginName,
        appName: descriptor.name,
        displayName: descriptor.extension?.interface?.displayName ?? descriptor.name,
        description: descriptor.extension?.interface?.description ?? descriptor.description,
        icon: descriptor.extension?.interface?.icon
            ? { type: 'image', value: descriptor.extension.interface.icon }
            : undefined,
        scope: scope ?? getPluginApplicationScopes(config.scope)[0],
        assistantTemplateKey: config.assistantTemplateKey,
        templateId: `${pluginName}/${config.assistantTemplateKey}`,
        config: { ...config, workspace: { ...config.workspace, sharing: 'private' } }
    }
}
