import type { PluginTemplateApplicationSummary } from '@xpert-ai/contracts'

/** File-package entry templates use their own canonical catalog ID. Native role templates keep their namespace. */
export function applicationTemplateId(application: PluginTemplateApplicationSummary, key: string) {
    return key === application.assistantTemplateKey && application.templateId
        ? application.templateId
        : `${application.pluginName}:${key}`
}
