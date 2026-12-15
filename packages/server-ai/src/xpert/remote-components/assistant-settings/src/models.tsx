import { useState, type ReactNode } from 'react'
import { z } from 'zod'
import { Button } from '@xpert-ai/shadcn-ui'
import { SlidersHorizontal, ChevronDown, Plus } from '@/icons/hugeicons'
import { identity, label, move, type Model, type Values, type Patch } from './model'
import { Choice, Group, Num, Pending, Sort, Text, Toggle, useData } from './ui'
import { useText } from './i18n'
import { ModelCascader, display } from './model-cascader'

const catalogs = z.array(
    z.object({
        copilotId: z.string(),
        provider: z.string().nullish(),
        providerKey: z.string().nullish(),
        model: z.string(),
        modelType: z.string(),
        label,
        display: display.optional()
    })
)
const rules = z.array(
    z.object({
        name: z.string().optional(),
        label,
        type: z.string(),
        min: z.number().nullish(),
        max: z.number().nullish(),
        options: z.array(z.string()).nullish(),
        default: z.unknown()
    })
)

type PickerProps = {
    title: string
    value: Model | null
    set: (value: Model | null) => void
    type?: string
    inherit?: boolean
    actions?: ReactNode
}

type CatalogEntry = {
    id: string
    label: string
    model: string
    copilotId: string
    display: z.output<typeof display>
}

export function useCatalog(type: string) {
    const { local, t } = useText()
    const source = useData('models', catalogs, { modelType: type })
    const items = source.data?.map<CatalogEntry>((m) => ({
        id: identity(m),
        label: local(m.label, m.model) || m.model,
        model: m.model,
        copilotId: m.copilotId,
        display: m.display ?? {
            provider: { id: m.providerKey ?? m.provider ?? '', label: m.providerKey ?? m.provider ?? '' },
            connectionName: m.provider
        }
    }))
    // A provider can expose the same model through multiple unnamed connections.
    const rows = new Map<string, CatalogEntry[]>()
    for (const item of items ?? []) {
        const key = JSON.stringify([item.display.provider?.id, item.label, item.display.connectionName?.trim() || ''])
        const group = rows.get(key) ?? []
        group.push(item)
        rows.set(key, group)
    }
    for (const group of rows.values()) {
        if (group.length < 2) continue
        const connections = new Set(group.map((item) => item.copilotId))
        const uniquePrefixes = new Set([...connections].map((id) => id.slice(0, 8))).size === connections.size
        for (const item of group) {
            const name = item.display.connectionName?.trim() || t('modelConnection')
            const suffix = uniquePrefixes ? item.copilotId.slice(0, 8) : item.copilotId
            const connectionName = connections.size > 1 ? [name, suffix].join(' · ') : name
            const detail = connections.size < group.length ? [connectionName, item.model].join(' / ') : connectionName
            item.display = { ...item.display, connectionName: detail }
        }
    }
    return { ...source, data: items }
}

export function ModelPicker({ type = 'llm', ...props }: PickerProps) {
    const catalog = useCatalog(type)
    return catalog.data ? <ModelField {...props} type={type} catalog={catalog.data} /> : <Pending state={catalog} />
}

function ModelField({
    title,
    value,
    set,
    type = 'llm',
    inherit,
    actions,
    catalog
}: PickerProps & { catalog: CatalogEntry[] }) {
    const { t, local } = useText()
    const [expanded, expand] = useState(false)
    const id = identity(value)
    const selected = catalog.find((m) => m.id === id)
    const params = useData(
        'rules',
        rules,
        { modelType: type, model: selected?.model, copilotId: selected?.copilotId },
        !!selected && expanded
    )
    return (
        <div className="grid min-w-0 grid-cols-1 content-start gap-1.5">
            <ModelCascader
                title={title}
                value={id}
                unavailableName={value?.model}
                inherit={inherit}
                actions={actions}
                models={catalog}
                set={(key) => {
                    if (key === id) return
                    const item = catalog.find((m) => m.id === key)
                    set(item ? { model: item.model, copilotId: item.copilotId, modelType: type } : null)
                    expand(false)
                }}
            />
            {selected && value && (
                <>
                    <Button
                        variant="ghost"
                        size="sm"
                        className="-ml-2 justify-self-start text-muted-foreground"
                        aria-expanded={expanded}
                        onClick={() => expand(!expanded)}
                    >
                        <SlidersHorizontal />
                        {expanded ? t('hideParameters') : t('modelParameters')}
                        <ChevronDown className={expanded ? 'rotate-180' : ''} />
                    </Button>
                    {expanded && (
                        <div className="grid min-w-0 grid-cols-1 gap-4 rounded-lg bg-muted/50 p-4 @xl:grid-cols-2">
                            <Pending state={params} />
                            {params.data?.map((rule) => {
                                const key = rule.name
                                if (!key) return null
                                const val = value.options?.[key] ?? rule.default
                                const edit = (v: unknown) => set({ ...value, options: { ...value.options, [key]: v } })
                                const title = local(rule.label, key)
                                if (rule.options?.length)
                                    return (
                                        <Choice
                                            key={key}
                                            title={title}
                                            value={String(val ?? '')}
                                            set={edit}
                                            options={rule.options.map((v) => [v, v])}
                                        />
                                    )
                                if (rule.type === 'boolean')
                                    return <Toggle key={key} title={title} value={val === true} set={edit} />
                                if (rule.type === 'float' || rule.type === 'int')
                                    return (
                                        <Num
                                            key={key}
                                            title={title}
                                            value={typeof val === 'number' ? val : NaN}
                                            min={rule.min ?? undefined}
                                            max={rule.max ?? undefined}
                                            step={rule.type === 'float' ? 0.01 : 1}
                                            set={(v) => edit(Number.isFinite(v) ? v : null)}
                                        />
                                    )
                                return <Text key={key} title={title} value={String(val ?? '')} set={edit} />
                            })}
                            <Button variant="outline" onClick={() => set({ ...value, options: {} })}>
                                {t('useModelDefaults')}
                            </Button>
                        </div>
                    )}
                </>
            )}
        </div>
    )
}

export function Models({ models, patch }: { models: Values['models']; patch: Patch }) {
    const { t } = useText()
    const catalog = useCatalog('llm')
    if (!catalog.data) return <Pending state={catalog} />
    const items = catalog.data
    return (
        <>
            <ModelField
                catalog={items}
                title={t('primaryModel')}
                value={models.primary}
                set={(primary) => patch('models', { ...models, primary })}
            />
            <Group
                title={t('alternativeModels')}
                action={
                    <Button
                        variant="outline"
                        onClick={() => patch('models', { ...models, allowed: [...models.allowed, {}] })}
                    >
                        <Plus />
                        {t('addModel')}
                    </Button>
                }
            >
                {models.allowed.map((item, i) => (
                    <ModelField
                        catalog={items}
                        key={i}
                        title={t('modelNumber', i + 1)}
                        value={item}
                        set={(value) =>
                            patch('models', {
                                ...models,
                                allowed: models.allowed.map((m, j) => (i === j ? (value ?? {}) : m))
                            })
                        }
                        actions={
                            <Sort
                                i={i}
                                n={models.allowed.length}
                                onMove={(to) => patch('models', { ...models, allowed: move(models.allowed, i, to) })}
                                remove={() =>
                                    patch('models', {
                                        ...models,
                                        allowed: models.allowed.filter((_, j) => i !== j)
                                    })
                                }
                            />
                        }
                    />
                ))}
                {!models.allowed.length && <p className="text-sm text-muted-foreground">{t('onlyPrimary')}</p>}
            </Group>
        </>
    )
}
