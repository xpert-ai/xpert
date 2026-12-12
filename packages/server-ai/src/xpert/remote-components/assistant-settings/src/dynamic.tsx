import { Interrupt } from './interrupt'
import { useState } from 'react'
import { Textarea } from '@xpert-ai/shadcn-ui'
import { z } from 'zod'
import { label, model } from './model'
import { ModelPicker } from './models'
import { Choice, Checks, Field, Group, Num, Pending, Text, Toggle, useData } from './ui'
import { useText } from './i18n'

const condition = z.object({
    name: z.string(),
    source: z.string().optional(),
    value: z.unknown(),
    values: z.array(z.unknown()).optional(),
    not: z.boolean().optional(),
    exists: z.boolean().optional()
})
const field = z.object({
    type: z.string().optional(),
    title: label,
    description: label,
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    default: z.unknown(),
    enum: z.array(z.unknown()).optional(),
    properties: z.record(z.unknown()).optional(),
    required: z.array(z.string()).optional(),
    format: z.string().optional(),
    writeOnly: z.boolean().optional(),
    'x-ui': z
        .object({
            component: z.string().optional(),
            multiple: z.boolean().optional(),
            selectUrl: z.string().optional(),
            enumLabels: z.record(label).optional(),
            variable: z.boolean().optional(),
            visibleWhen: z.union([condition, z.array(condition)]).optional(),
            depends: z
                .array(
                    z.union([
                        z.string(),
                        z.object({ name: z.string(), alias: z.string().optional(), source: z.string().optional() })
                    ])
                )
                .optional()
        })
        .optional()
})
export const schema = z
    .object({ properties: z.record(z.unknown()).default({}), required: z.array(z.string()).optional() })
    .nullish()
export type Options = Record<string, unknown>
const item = z.object({ id: z.string(), name: z.string() })
export const items = z.array(item)
const remote = z.array(z.object({ value: z.string(), label }))
const strings = z.array(z.string())
const record = z.record(z.unknown())
const links: Map<string, string> = new Map([
    ['/api/connector/provider-options', 'connectorProviders'],
    ['/api/connector/select-options', 'connectors'],
    ['/api/skill-repository/select-options', 'repositories'],
    ['/api/integration/select-options', 'integrations']
])

export function selectedSkillIds(definition: z.output<typeof schema>, values: Options) {
    const selected = new Set<string>()
    for (const [name, raw] of Object.entries(definition?.properties ?? {})) {
        const property = field.safeParse(raw).data
        if (property?.['x-ui']?.component !== 'skills-select') continue
        for (const id of strings.safeParse(values[name] ?? property.default).data ?? []) selected.add(id)
    }
    return selected
}

function Remote({
    url,
    title,
    value,
    set,
    multiple,
    depends,
    values
}: {
    url: string
    title: string
    value: unknown
    set: (v: unknown) => void
    multiple?: boolean
    depends: NonNullable<z.output<typeof field>['x-ui']>['depends']
    values: Options
}) {
    const { t, local } = useText()
    const [path, query] = url.split('?')
    const resource = links.get(path)
    const params = new URLSearchParams(query)
    for (const d of depends ?? []) {
        const dep = typeof d === 'string' ? { name: d } : d
        const val = values[dep.name]
        if (dep.source !== 'context' && typeof val === 'string') params.set(dep.alias ?? dep.name, val)
    }
    const data = useData(
        resource ?? '',
        remote,
        { provider: params.get('provider'), features: params.get('features') },
        !!resource
    )
    if (!resource)
        return (
            <Text
                title={title}
                value={typeof value === 'string' ? value : ''}
                set={set}
                hint={t('resourceIdRequired')}
            />
        )
    const options = (data.data ?? []).map((m): [string, string] => [m.value, local(m.label, m.value)])
    return (
        <>
            <Pending state={data} />
            {multiple ? (
                <Field title={title}>
                    <Checks value={strings.safeParse(value).data ?? []} items={options} set={set} />
                </Field>
            ) : (
                <Choice
                    title={title}
                    value={typeof value === 'string' ? value : ''}
                    set={set}
                    options={options}
                    empty={t('unset')}
                />
            )}
        </>
    )
}

function Structured({ title, value, set }: { title: string; value: unknown; set: (v: unknown) => void }) {
    const { t } = useText()
    const [src, update] = useState(JSON.stringify(value, null, 2))
    const [error, fail] = useState(false)
    return (
        <Field title={title}>
            <Textarea
                className="min-h-32 font-mono"
                aria-label={title}
                value={src}
                onChange={(e) => {
                    const next = e.target.value
                    update(next)
                    try {
                        set(JSON.parse(next))
                        fail(false)
                    } catch {
                        fail(true)
                        set(next)
                    }
                }}
            />
            {error && (
                <p role="alert" className="text-destructive">
                    {t('invalidJson')}
                </p>
            )}
        </Field>
    )
}

export function Dynamic({
    definition,
    values,
    set,
    skills = [],
    variables = [],
    tools = []
}: {
    definition: z.output<typeof schema>
    values: Options
    set: (v: Options) => void
    skills?: z.output<typeof items>
    variables?: string[]
    tools?: string[]
}) {
    const { t, local } = useText()
    return (
        <>
            {Object.entries(definition?.properties ?? {}).map(([key, raw]) => {
                const parsed = field.safeParse(raw)
                if (!parsed.success) return null
                const f = parsed.data
                const ui = f['x-ui']
                const conditions = ui?.visibleWhen
                if (
                    conditions &&
                    !(Array.isArray(conditions) ? conditions : [conditions]).every((c) => {
                        if (c.source === 'context') return true
                        const v = values[c.name]
                        const ok =
                            c.exists !== undefined
                                ? (v != null) === c.exists
                                : c.values
                                  ? c.values.includes(v)
                                  : c.value === v
                        return c.not ? !ok : ok
                    })
                )
                    return null
                const component = ui?.component
                if (f.writeOnly || component === 'password' || f.format === 'password') return null
                const title = local(f.title, key) + (definition?.required?.includes(key) ? ' *' : '')
                const value = values[key] ?? f.default
                const edit = (next: unknown) => set({ ...values, [key]: next })
                const render = () => {
                    if (component === 'agent-interrupt-on')
                        return <Interrupt title={title} value={value} set={edit} tools={tools} />
                    if (component === 'skills-select')
                        return (
                            <Field title={title}>
                                <Checks
                                    items={skills.map((s) => [s.id, s.name])}
                                    value={strings.safeParse(value).data ?? []}
                                    set={edit}
                                />
                            </Field>
                        )
                    if (component === 'ai-model-select')
                        return <ModelPicker title={title} value={model.safeParse(value).data ?? null} set={edit} />
                    if (component === 'remoteSelect' && ui?.selectUrl)
                        return (
                            <Remote
                                title={title}
                                url={ui.selectUrl}
                                depends={ui.depends}
                                values={values}
                                value={value}
                                set={edit}
                                multiple={ui.multiple}
                            />
                        )
                    if (f.enum)
                        return (
                            <Choice
                                title={title}
                                value={String(value ?? '')}
                                options={f.enum.map((e) => [String(e), local(ui?.enumLabels?.[String(e)], String(e))])}
                                set={(v) => edit(f.enum?.find((e) => String(e) === v))}
                            />
                        )
                    if (f.type === 'object' && f.properties)
                        return (
                            <Group title={title}>
                                <Dynamic
                                    definition={{ properties: f.properties, required: f.required }}
                                    values={record.safeParse(value).data ?? {}}
                                    set={edit}
                                    skills={skills}
                                    variables={variables}
                                    tools={tools}
                                />
                            </Group>
                        )
                    if (f.type === 'boolean') return <Toggle title={title} value={value === true} set={edit} />
                    if (f.type === 'integer' || f.type === 'number')
                        return (
                            <Num
                                title={title}
                                min={f.minimum}
                                max={f.maximum}
                                value={typeof value === 'number' ? value : NaN}
                                set={edit}
                            />
                        )
                    if (f.type === 'object' || f.type === 'array')
                        return <Structured title={title} value={value ?? (f.type === 'array' ? [] : {})} set={edit} />
                    return (
                        <Text
                            title={title}
                            value={typeof value === 'string' ? value : ''}
                            area={component === 'textarea' || component === 'code-editor'}
                            set={edit}
                        />
                    )
                }
                return (
                    <div key={key} className="grid min-w-0 gap-1">
                        {render()}
                        {f.description && (
                            <p className="text-xs leading-relaxed text-muted-foreground">{local(f.description)}</p>
                        )}
                        {ui?.variable && variables.length > 0 && (
                            <Choice
                                title={t('insertVariable')}
                                options={variables.map((v) => [v, v])}
                                set={(v) => edit(String(value ?? '') + '{{' + v + '}}')}
                            />
                        )}
                    </div>
                )
            })}
        </>
    )
}
