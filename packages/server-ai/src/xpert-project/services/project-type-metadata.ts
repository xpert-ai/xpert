import { Logger } from '@nestjs/common'
import { projectDirectory } from '../pipeline/setup/project-directory'
import { parseProjectConfigurationDefinition } from '../configuration/project-configuration.schema'
import type { I18nObject, IconDefinition, XpertProjectTypeDefinition } from '@xpert-ai/contracts'
import { t } from 'i18next'

export interface ProjectApplicationDefinition {
    name: string
    setupDirectory?: ReturnType<typeof projectDirectory>
    displayName?: string | I18nObject
    projectTypes: XpertProjectTypeDefinition[]
}

function isText(value: unknown): value is string | I18nObject {
    return (
        typeof value === 'string' ||
        (!!value &&
            typeof value === 'object' &&
            !Array.isArray(value) &&
            Object.values(value).every((item) => item === undefined || typeof item === 'string'))
    )
}

function projectTypeIcon(value: unknown): IconDefinition | undefined {
    if (value === undefined) return undefined
    if (
        !value ||
        typeof value !== 'object' ||
        !('type' in value) ||
        !('value' in value) ||
        !['image', 'svg', 'font', 'emoji', 'lottie'].includes(String(value.type)) ||
        typeof value.value !== 'string' ||
        ('color' in value && typeof value.color !== 'string') ||
        ('size' in value && typeof value.size !== 'number') ||
        ('alt' in value && typeof value.alt !== 'string') ||
        ('style' in value &&
            (!value.style ||
                typeof value.style !== 'object' ||
                Array.isArray(value.style) ||
                !Object.values(value.style).every((item) => typeof item === 'string')))
    ) {
        throw new Error('Invalid Project type icon')
    }
    return value as IconDefinition
}

function projectTaskConcurrency(value: unknown): XpertProjectTypeDefinition['taskConcurrency'] {
    if (value === undefined) return undefined
    if (
        !value ||
        typeof value !== 'object' ||
        !('maxConcurrentTasks' in value) ||
        typeof value.maxConcurrentTasks !== 'number' ||
        !Number.isSafeInteger(value.maxConcurrentTasks) ||
        value.maxConcurrentTasks < 1
    )
        throw new Error(t('server-ai:Error.ProjectTypeInvalid'))
    return { maxConcurrentTasks: value.maxConcurrentTasks }
}

/** Parse only the current platform's trusted loaded App metadata, once at the boundary. */
export function projectApplicationDefinitions(value: unknown): ProjectApplicationDefinition[] {
    if (!value || typeof value !== 'object' || !('xpert' in value)) return []
    const target = value.xpert
    if (!target || typeof target !== 'object' || !('marketplace' in target)) return []
    const marketplace = target.marketplace
    if (
        !marketplace ||
        typeof marketplace !== 'object' ||
        !('contents' in marketplace) ||
        !Array.isArray(marketplace.contents)
    )
        return []
    const result: ProjectApplicationDefinition[] = []
    for (const item of marketplace.contents) {
        const app: unknown = item
        if (
            app &&
            typeof app === 'object' &&
            'projectPipelines' in app &&
            (!('type' in app) || app.type !== 'app' || !('projectTypes' in app))
        )
            Logger.warn('Invalid projectPipelines contribution', 'ProjectDirectory')
        if (!app || typeof app !== 'object' || !('type' in app) || app.type !== 'app' || !('projectTypes' in app))
            continue
        if (!('name' in app) || typeof app.name !== 'string' || !app.name.trim() || !Array.isArray(app.projectTypes)) {
            throw new Error('Invalid Project application definition')
        }
        const types: XpertProjectTypeDefinition[] = []
        for (const item of app.projectTypes) {
            const type: unknown = item
            if (
                !type ||
                typeof type !== 'object' ||
                !('key' in type) ||
                typeof type.key !== 'string' ||
                !/^[a-z][a-z0-9_-]{0,99}$/.test(type.key) ||
                !('title' in type) ||
                !isText(type.title) ||
                !('binding' in type) ||
                !type.binding ||
                typeof type.binding !== 'object' ||
                !('kind' in type.binding)
            ) {
                throw new Error('Invalid Project type definition')
            }
            const icon = projectTypeIcon('icon' in type ? type.icon : undefined)
            const configuration = parseProjectConfigurationDefinition(
                'configuration' in type ? type.configuration : undefined
            )
            const taskConcurrency = projectTaskConcurrency('taskConcurrency' in type ? type.taskConcurrency : undefined)
            if (type.binding.kind === 'project')
                types.push({
                    key: type.key,
                    title: type.title,
                    icon,
                    taskConcurrency,
                    configuration,
                    binding: { kind: 'project' }
                })
            else if (
                type.binding.kind === 'entity' &&
                'providerKey' in type.binding &&
                typeof type.binding.providerKey === 'string' &&
                type.binding.providerKey.trim()
            ) {
                types.push({
                    key: type.key,
                    title: type.title,
                    icon,
                    taskConcurrency,
                    configuration,
                    binding: { kind: 'entity', providerKey: type.binding.providerKey }
                })
            } else throw new Error('Invalid Project type binding')
        }
        let setupDirectory: ReturnType<typeof projectDirectory> | undefined
        if ('projectPipelines' in app && app.projectPipelines !== undefined) {
            try {
                setupDirectory = projectDirectory(
                    app.projectPipelines,
                    'appConfig' in app ? app.appConfig : undefined,
                    types.filter((type) => type.binding.kind === 'project').map((type) => type.key)
                )
            } catch (error) {
                Logger.warn(
                    'Disabled projectPipelines for ' +
                        app.name +
                        ': ' +
                        (error instanceof Error ? error.message : 'Invalid directory'),
                    'ProjectDirectory'
                )
            }
        }
        result.push({
            name: app.name,
            displayName: 'displayName' in app && isText(app.displayName) ? app.displayName : app.name,
            ...(setupDirectory ? { setupDirectory } : {}),
            projectTypes: types
        })
    }
    return result
}
