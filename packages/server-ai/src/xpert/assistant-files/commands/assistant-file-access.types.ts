import type { TemplateDependencyLock, TemplateFiles } from '@xpert-ai/contracts'
import type { XpertDataVolumeScope } from '../../../shared/volume'

export type AssistantFileOperation = 'read' | 'write' | 'delete' | 'capabilities'
export type AssistantFileEntry = 'runtime' | 'authoring'

export type AssistantFileCapabilities = {
    canList: boolean
    canRead: boolean
    canWrite: boolean
    canDelete: boolean
}

export type AssistantFileAccess = {
    dependencyLocks?: TemplateDependencyLock[]
    initialFiles?: TemplateFiles
    scope: XpertDataVolumeScope
    capabilities: AssistantFileCapabilities
}
