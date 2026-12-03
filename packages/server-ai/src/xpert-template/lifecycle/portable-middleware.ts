import {
    IWFNMiddleware,
    TXpertTeamDraft,
    AssistantTemplateDependencies,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import {
    AgentMiddlewareDefinition,
    AgentMiddlewareTemplatePolicy,
    middlewareTemplateOptionsSchema
} from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { BadRequestException } from '@nestjs/common'
import { z } from 'zod'

export type MiddlewareTemplateResolver = (provider: string) => AgentMiddlewareDefinition | undefined

const emptyOptions = z.object({}).strict().default({})
/** Default only for registered providers; upgrades must not silently discard existing local options. */
const emptyMiddlewareTemplatePolicy: AgentMiddlewareTemplatePolicy = {
    kind: 'options',
    exportOptions: (options) => emptyOptions.parse(options),
    importOptions: (options, previousOptions) => {
        emptyOptions.parse(previousOptions)
        return emptyOptions.parse(options)
    }
}

function unsupported(provider: string): never {
    throw new BadRequestException(
        t('server-ai:Error.TemplateMiddlewareUnsupported', {
            provider,
            defaultValue: 'Middleware {{provider}} is unavailable or cannot be restored from template options.'
        })
    )
}
function invalidOptions(provider: string): never {
    throw new BadRequestException(
        t('server-ai:Error.TemplateMiddlewareOptionsInvalid', {
            provider,
            defaultValue: 'Middleware {{provider}} has invalid or non-portable configuration.'
        })
    )
}

function missingPolicy(provider: string): never {
    throw new BadRequestException(
        t('server-ai:Error.TemplateMiddlewarePolicyRequired', {
            provider,
            defaultValue:
                'Middleware {{provider}} has non-empty or invalid options. Declare a template migration policy to share configuration.'
        })
    )
}

/** Uses empty options by default; custom policies may project settings or delegate to the dependency installer. */
export function projectMiddlewareOptions(
    node: IWFNMiddleware,
    dependencies: AssistantTemplateDependencies | undefined,
    resolve: MiddlewareTemplateResolver
) {
    const definition = resolve(node.provider)
    if (!definition) unsupported(node.provider)
    const policy = definition.template ?? emptyMiddlewareTemplatePolicy
    try {
        if (policy.kind === 'dependencies') {
            policy.validateDependencies(dependencies)
            return null
        }
        return middlewareTemplateOptionsSchema.parse(policy.exportOptions(structuredClone(node.options)))
    } catch {
        // Provider validation errors can contain instance credentials. Return only a stable, localized reason.
        if (!definition.template) missingPolicy(node.provider)
        invalidOptions(node.provider)
    }
}

/** Validates before installation/upgrade, restoring local bindings only through the same provider. */
export function restoreTemplateMiddleware(
    draft: TXpertTeamDraft,
    resolve: MiddlewareTemplateResolver,
    previous?: TXpertTeamDraft
): TXpertTeamDraft {
    const result = structuredClone(draft)
    for (const node of result.nodes) {
        if (node.type !== 'workflow' || node.entity.type !== WorkflowNodeTypeEnum.MIDDLEWARE) continue
        const middleware = node.entity as IWFNMiddleware
        const definition = resolve(middleware.provider)
        if (!definition) unsupported(middleware.provider)
        const policy = definition.template ?? emptyMiddlewareTemplatePolicy
        if (policy.kind !== 'options') unsupported(middleware.provider)
        const old = previous?.nodes.find((item) => item.key === node.key)
        const oldMiddleware =
            old?.type === 'workflow' && old.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE
                ? (old.entity as IWFNMiddleware)
                : undefined
        try {
            middleware.options = middlewareTemplateOptionsSchema.parse(
                policy.importOptions(
                    middleware.options,
                    oldMiddleware?.provider === middleware.provider ? structuredClone(oldMiddleware.options) : undefined
                )
            )
        } catch {
            if (!definition.template) missingPolicy(middleware.provider)
            invalidOptions(middleware.provider)
        }
    }
    return result
}
