import { Button, Input, Label } from '@xpert-ai/shadcn-ui'
import {
    WorkflowVariablePicker,
    WorkflowCondition,
    WorkflowExpression,
    type WorkflowVariable
} from '@xpert-ai/shadcn-ui/workflow-editor'
import { Plus, Trash2 } from '@/icons/hugeicons'
import { Choice, Toggle } from '../ui'
import { useText } from '../i18n'
import {
    unary,
    operator,
    type WorkflowConfig,
    type StepKind
} from '../../../../assistant-settings/orchestration/workflow.schema'
import type { Graph } from './model'
export function initialConfig(type: StepKind, graph: Graph): WorkflowConfig {
    switch (type) {
        case 'if-else':
            return { type, cases: [branch('case_1')] }
        case 'agent-workflow':
            return { type, toolName: '', toolParameters: [] }
        case 'assigner':
            return { type, assigners: [assignment('item_1', graph.variables.find((v) => v.writable)?.path ?? '')] }
        case 'answer':
            return { type, promptTemplate: '' }
        case 'template':
            return { type, code: '', inputParams: [] }
        case 'end':
            return { type }
    }
}
function nextId(ids: string[], prefix: string) {
    let n = 1
    while (ids.includes(prefix + n)) n++
    return prefix + n
}
const condition = (id: string) => ({ id, variableSelector: 'human.input', comparisonOperator: 'not-empty' as const })
const branch = (caseId: string) => ({ caseId, logicalOperator: 'and' as const, conditions: [condition('condition_1')] })
const assignment = (id: string, variableSelector: string) => ({
    id,
    variableSelector,
    inputType: 'variable' as const,
    value: 'human.input',
    operation: 'overwrite' as const
})
export function TextField({ title, value, onChange }: { title: string; value: string; onChange: (s: string) => void }) {
    return (
        <Label className="grid min-w-0 gap-2">
            {title}
            <Input aria-label={title} value={value} onChange={(e) => onChange(e.target.value)} />
        </Label>
    )
}
function replace<T>(items: T[], i: number, v: T) {
    return items.map((item, j) => (i === j ? v : item))
}
function without<T>(items: T[], i: number) {
    return items.filter((_, j) => i !== j)
}
type Props = {
    config: WorkflowConfig
    change: (c: WorkflowConfig) => void
    variables: WorkflowVariable[]
    graph: Graph
    id: string
}
export function StepFields({ config, change, variables, graph, id }: Props) {
    const { t } = useText()
    const labels = {
        search: t('wf.searchVar'),
        empty: t('wf.emptyVar'),
        variable: t('wf.variable'),
        operator: t('wf.operator'),
        value: t('wf.value')
    }
    const picker = (value: string, onChange: (v: string) => void, items = variables, label = labels.variable) => (
        <WorkflowVariablePicker label={label} labels={labels} value={value} variables={items} onChange={onChange} />
    )
    const expression = (label: string, value: string, onChange: (v: string) => void, items = variables) => (
        <WorkflowExpression
            label={label}
            insertLabel={t('wf.insert')}
            variables={items}
            labels={labels}
            value={value}
            onChange={onChange}
        />
    )
    const add = (label: string, onClick: () => void) => (
        <Button variant="outline" size="sm" onClick={onClick}>
            <Plus />
            {label}
        </Button>
    )
    const remove = (onClick: () => void, disabled = false) => (
        <Button variant="ghost" size="icon-sm" aria-label={t('wf.remove')} disabled={disabled} onClick={onClick}>
            <Trash2 />
        </Button>
    )
    switch (config.type) {
        case 'end':
            return <p className="text-sm text-muted-foreground">{t('wf.endHint')}</p>
        case 'answer':
            return (
                <>
                    {expression(t('wf.expression'), config.promptTemplate, (promptTemplate) =>
                        change({ ...config, promptTemplate })
                    )}
                    <Toggle title={t('flow.mute')} value={!!config.mute} set={(mute) => change({ ...config, mute })} />
                </>
            )
        case 'template': {
            const inputs = config.inputParams ?? []
            const set = (inputParams: typeof inputs) => change({ ...config, inputParams })
            return (
                <>
                    {inputs.map((input, i) => (
                        <div key={i} className="grid min-w-0 gap-2 border-t pt-3">
                            <div className="flex items-end gap-2">
                                <TextField
                                    title={t('wf.alias')}
                                    value={input.name}
                                    onChange={(name) => set(replace(inputs, i, { ...input, name }))}
                                />
                                {remove(() => set(without(inputs, i)))}
                            </div>
                            {picker(input.variable, (variable) => set(replace(inputs, i, { ...input, variable })))}
                        </div>
                    ))}
                    {add(t('wf.addInput'), () =>
                        set([
                            ...inputs,
                            {
                                name: nextId(
                                    inputs.map((p) => p.name),
                                    'input_'
                                ),
                                variable: 'human.input'
                            }
                        ])
                    )}
                    {expression(
                        t('wf.code'),
                        config.code,
                        (code) => change({ ...config, code }),
                        inputs.filter((p) => p.name).map((p) => ({ path: p.name }))
                    )}
                </>
            )
        }
        case 'agent-workflow': {
            const params = config.toolParameters ?? []
            const set = (toolParameters: typeof params) => change({ ...config, toolParameters })
            const result = config.returnSource ?? { type: 'last_message' }
            return (
                <>
                    <TextField
                        title={t('wf.tool')}
                        value={config.toolName}
                        onChange={(toolName) => change({ ...config, toolName })}
                    />
                    <p className="text-xs text-muted-foreground">{t('wf.toolHint')}</p>
                    <TextField
                        title={t('description')}
                        value={config.toolDescription ?? ''}
                        onChange={(toolDescription) => change({ ...config, toolDescription })}
                    />
                    {params.map((p, i) => (
                        <div key={i} className="grid gap-2 border-t pt-3">
                            <div className="flex items-end gap-2">
                                <TextField
                                    title={t('wf.arg')}
                                    value={p.name}
                                    onChange={(name) => set(replace(params, i, { ...p, name }))}
                                />
                                {remove(() => set(without(params, i)))}
                            </div>
                            <Choice
                                title={t('wf.type')}
                                value={p.type}
                                options={(['string', 'number', 'boolean'] as const).map((k) => [k, t(`flow.${k}`)])}
                                set={(type) => {
                                    if (type === 'string' || type === 'number' || type === 'boolean')
                                        set(replace(params, i, { ...p, type }))
                                }}
                            />
                            <Toggle
                                title={t('wf.optional')}
                                value={!!p.optional}
                                set={(optional) => set(replace(params, i, { ...p, optional }))}
                            />
                        </div>
                    ))}
                    {add(t('wf.addArg'), () =>
                        set([
                            ...params,
                            {
                                type: 'string',
                                name: nextId(
                                    params.map((p) => p.name),
                                    'arg_'
                                )
                            }
                        ])
                    )}
                    <Choice
                        title={t('wf.return')}
                        value={result.type}
                        options={[
                            ['last_message', t('wf.last')],
                            ['variable', t('wf.variable')],
                            ['template', t('wf.returnTemplate')]
                        ]}
                        set={(type) =>
                            change({
                                ...config,
                                returnSource:
                                    type === 'variable'
                                        ? { type, variableSelector: '' }
                                        : type === 'template'
                                          ? { type, template: '' }
                                          : { type: 'last_message' }
                            })
                        }
                    />
                    {result.type === 'variable' &&
                        picker(result.variableSelector, (variableSelector) =>
                            change({ ...config, returnSource: { type: 'variable', variableSelector } })
                        )}
                    {result.type === 'template' &&
                        expression(t('wf.returnTemplate'), result.template, (template) =>
                            change({ ...config, returnSource: { type: 'template', template } })
                        )}
                    <Toggle
                        title={t('wf.isEnd')}
                        value={!!config.isEnd}
                        set={(isEnd) => change({ ...config, isEnd })}
                    />
                </>
            )
        }
        case 'assigner': {
            const rows = config.assigners
            const targets = graph.variables.filter((v) => v.writable)
            const set = (assigners: typeof rows) => change({ ...config, assigners })
            if (!targets.length) return <p className="text-sm text-muted-foreground">{t('wf.noState')}</p>
            return (
                <>
                    <p className="text-xs text-muted-foreground">{t('wf.assignHint')}</p>
                    {rows.map((r, i) => (
                        <div key={r.id} className="grid min-w-0 gap-2 border-t pt-2">
                            <div className="flex items-center justify-between">
                                <strong>{t('wf.target')}</strong>
                                {rows.length > 1 && remove(() => set(without(rows, i)))}
                            </div>
                            {picker(
                                r.variableSelector,
                                (variableSelector) => set(replace(rows, i, { ...r, variableSelector })),
                                targets,
                                t('wf.target')
                            )}
                            <Choice
                                title={t('wf.source')}
                                value={r.inputType}
                                options={[
                                    ['variable', t('wf.variable')],
                                    ['constant', t('wf.constant')]
                                ]}
                                set={(inputType) =>
                                    set(
                                        replace(rows, i, {
                                            ...r,
                                            inputType: inputType === 'constant' ? 'constant' : 'variable',
                                            value: ''
                                        })
                                    )
                                }
                            />
                            {r.inputType === 'constant' ? (
                                <TextField
                                    title={t('wf.value')}
                                    value={r.value}
                                    onChange={(value) => set(replace(rows, i, { ...r, value }))}
                                />
                            ) : (
                                picker(r.value, (value) => set(replace(rows, i, { ...r, value })))
                            )}
                        </div>
                    ))}
                    {add(t('wf.addAssignment'), () =>
                        set([
                            ...rows,
                            assignment(
                                nextId(
                                    rows.map((r) => r.id),
                                    'item_'
                                ),
                                targets[0].path
                            )
                        ])
                    )}
                </>
            )
        }
        case 'if-else': {
            const rows = config.cases
            const set = (cases: typeof rows) => change({ ...config, cases })
            const operators = operator.options.map((op) => ({
                id: op,
                label: t(op === 'empty' ? 'wf.isEmpty' : `wf.${op}`),
                unary: unary(op)
            }))
            return (
                <>
                    {rows.map((r, i) => {
                        const wired = graph.routes.some((c) => c.from === id && c.port === r.caseId)
                        const update = (conditions: typeof r.conditions) => set(replace(rows, i, { ...r, conditions }))
                        return (
                            <section key={r.caseId} className="grid min-w-0 gap-3 border-t pt-3">
                                <div className="flex items-center justify-between">
                                    <strong>{t('wf.branch', i + 1)}</strong>
                                    {rows.length > 1 && remove(() => set(without(rows, i)), wired)}
                                </div>
                                {wired && rows.length > 1 && (
                                    <span className="text-xs text-muted-foreground">{t('wf.wired')}</span>
                                )}
                                {r.conditions.length > 1 && (
                                    <Choice
                                        title={t('wf.match')}
                                        options={[
                                            ['and', t('wf.all')],
                                            ['or', t('wf.any')]
                                        ]}
                                        value={r.logicalOperator}
                                        set={(v) =>
                                            set(replace(rows, i, { ...r, logicalOperator: v === 'and' ? 'and' : 'or' }))
                                        }
                                    />
                                )}
                                {r.conditions.map((c, j) => (
                                    <div key={c.id} className="grid min-w-0 gap-1">
                                        <WorkflowCondition
                                            labels={labels}
                                            variables={variables}
                                            value={c}
                                            operators={operators}
                                            onChange={(v) =>
                                                update(
                                                    replace(r.conditions, j, {
                                                        ...c,
                                                        ...v,
                                                        varType: variables.find((x) => x.path === v.variableSelector)
                                                            ?.type
                                                    })
                                                )
                                            }
                                        />
                                        {r.conditions.length > 1 && remove(() => update(without(r.conditions, j)))}
                                    </div>
                                ))}
                                {add(t('wf.addCondition'), () =>
                                    update([
                                        ...r.conditions,
                                        condition(
                                            nextId(
                                                r.conditions.map((c) => c.id),
                                                'condition_'
                                            )
                                        )
                                    ])
                                )}
                            </section>
                        )
                    })}
                    {add(t('wf.addBranch'), () =>
                        set([
                            ...rows,
                            branch(
                                nextId(
                                    rows.map((r) => r.caseId),
                                    'case_'
                                )
                            )
                        ])
                    )}
                    <span className="border-t pt-2 text-muted-foreground">{t('wf.else')}</span>
                </>
            )
        }
    }
}
