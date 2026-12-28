import {
    MiddlewareTemplateResolver,
    restoreTemplateMiddleware
} from '../../xpert-template/lifecycle/portable-middleware'
import { IWFNMiddleware, TemplateUpgradeInput, TXpertTeamDraft } from '@xpert-ai/contracts'
import { portableDraft, PortableTemplate } from '../../xpert-template/lifecycle/portable-template'

/** Keeps local identity/models/bindings. Imported runtime nodes contain only portable adapter fields. */
export function mergeTemplateUpgrade(
    current: TXpertTeamDraft,
    incoming: PortableTemplate,
    input: TemplateUpgradeInput,
    resolve: MiddlewareTemplateResolver
): TXpertTeamDraft {
    const draft = structuredClone(current)
    const source = portableDraft(incoming)
    if (input.choices.presentation === 'replace') Object.assign(draft.team, incoming.presentation)
    if (input.choices.instructions === 'replace') {
        const primary = draft.team.agent?.key
        const keyFor = (key: string) => (key === incoming.instructions.primary ? primary : key)
        const importedAgents = source.nodes.filter((node) => node.type === 'agent')
        draft.nodes = [
            ...draft.nodes.filter((node) => node.type !== 'agent'),
            ...importedAgents.map((node) => {
                const key = keyFor(node.key)
                const old = current.nodes.find((item) => item.type === 'agent' && item.key === key)
                const mergedEntity = {
                    ...(old?.type === 'agent' ? old.entity : {}),
                    ...node.entity,
                    key
                }
                const {
                    parameters: _parameters,
                    outputVariables: _outputVariables,
                    promptTemplates: _promptTemplates,
                    ...portableEntity
                } = mergedEntity
                return {
                    ...node,
                    key,
                    position: old?.position ?? node.position,
                    entity: portableEntity
                }
            })
        ]
    }
    if (input.choices.runtime === 'replace') {
        const primary = draft.team.agent?.key
        const keyFor = (key: string) => (key === incoming.instructions.primary ? primary : key)
        // Provider-declared dependency nodes are reconciled by the installer, never copied from another instance.
        const dependencyNodes = current.nodes.filter(
            (node) =>
                node.type === 'workflow' &&
                node.entity.type === 'middleware' &&
                resolve((node.entity as IWFNMiddleware).provider)?.template?.kind === 'dependencies'
        )
        const dependencyKeys = new Set(dependencyNodes.map((node) => node.key))
        const runtime = restoreTemplateMiddleware(source, resolve, current).nodes.filter(
            (node) => node.type !== 'agent'
        )
        draft.nodes = [...draft.nodes.filter((node) => node.type === 'agent'), ...runtime, ...dependencyNodes]
        draft.connections = [
            ...source.connections.map((edge) => ({ ...edge, from: keyFor(edge.from), to: keyFor(edge.to) })),
            ...current.connections.filter((edge) => dependencyKeys.has(edge.to))
        ]
        draft.team.features = {
            ...draft.team.features,
            sandbox: {
                ...draft.team.features?.sandbox,
                enabled: incoming.runtime.sandbox,
                ...(incoming.runtime.sandboxProvider ? { provider: incoming.runtime.sandboxProvider } : {})
            }
        }
    }
    if (input.choices.definition === 'replace') {
        draft.team.options = {
            ...draft.team.options,
            templateDefinition: source.template,
            operationPolicy: incoming.definition.policy
        }
    }
    return draft
}
