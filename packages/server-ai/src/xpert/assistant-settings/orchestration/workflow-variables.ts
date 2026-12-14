import { selector, type WorkflowConfig } from './workflow.schema'
export type Variable = { path: string; type: string; writable: boolean; owner?: string }
export type Source = { key: string; kind?: string; config?: WorkflowConfig }
export function variablesFor(state: Variable[], nodes: Source[]): Variable[] {
    const list: Variable[] = [
        ...state,
        { path: 'human.input', type: 'string', writable: false },
        { path: 'human.files', type: 'array[file]', writable: false }
    ]
    for (const node of nodes) {
        const add = (name: string, type = 'string') =>
            list.push({ path: node.key.toLowerCase() + '_channel.' + name, type, owner: node.key, writable: false })
        if (!node.kind) {
            add('output')
            add('error')
            add('messages', 'array[message]')
        }
        if (node.config?.type === 'answer') {
            add('message')
            add('messages', 'array[message]')
        }
        if (node.config?.type === 'template') add('output')
        if (node.config?.type === 'agent-workflow')
            for (const p of node.config.toolParameters ?? []) add('args.' + p.name, p.type)
    }
    return list
}
// Map only typed references and Mustache paths. Code, constants and arbitrary text are not IDs.
export function mapReferences(value: WorkflowConfig, map: (path: string, write?: boolean) => string): WorkflowConfig {
    const text = (s: string) =>
        s.replace(
            /(\{\{\{?\s*[#^/&]?\s*)([^{}\s]+)(\s*\}\}\}?)/g,
            (all, prefix: string, path: string, suffix: string) =>
                selector.safeParse(path).success ? prefix + map(path) + suffix : all
        )
    switch (value.type) {
        case 'if-else':
            return {
                ...value,
                cases: value.cases.map((c) => ({
                    ...c,
                    conditions: c.conditions.map((p) => ({ ...p, variableSelector: map(p.variableSelector) }))
                }))
            }
        case 'template':
            return { ...value, inputParams: value.inputParams?.map((p) => ({ ...p, variable: map(p.variable) })) }
        case 'assigner':
            return {
                ...value,
                assigners: value.assigners.map((p) => ({
                    ...p,
                    variableSelector: map(p.variableSelector, true),
                    value: p.inputType === 'variable' ? map(p.value) : p.value
                }))
            }
        case 'answer':
            return { ...value, promptTemplate: text(value.promptTemplate) }
        case 'agent-workflow': {
            const source = value.returnSource
            if (source?.type === 'variable')
                return { ...value, returnSource: { ...source, variableSelector: map(source.variableSelector) } }
            if (source?.type === 'template')
                return { ...value, returnSource: { ...source, template: text(source.template) } }
            return value
        }
        case 'end':
            return value
    }
}
export function validReferences(config: WorkflowConfig, variables: Variable[]) {
    let valid = true
    mapReferences(config, (path, write) => {
        if (!variables.some((v) => v.path === path && (!write || v.writable))) valid = false
        return path
    })
    return valid
}
