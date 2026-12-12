import { useContext } from 'react'
import { SchemaForm, type SchemaFormProps, type SchemaFormValues, type SchemaWidgetProps } from '@xpert-ai/shadcn-ui'
import { z } from 'zod'
import { label, model } from './model'
import { Choice, Checks, Field, Pending, Text, useData } from './ui'
import { Locale, useText } from './i18n'
import { ModelPicker } from './models'
import { SkillPicker } from './skill-picker'
import { Interrupt } from './interrupt'
import { items, schema, strings } from './provider-schema'
import { providerIcon, ProviderAvatar } from './identity'

const remote = z.array(
    z.object({ value: z.string(), label, icon: providerIcon, avatarUrl: z.string().nullish().catch(undefined) })
)
const links = new Map([
    ['/api/connector/provider-options', 'connectorProviders'],
    ['/api/connector/select-options', 'connectors'],
    ['/api/skill-repository/select-options', 'repositories'],
    ['/api/integration/select-options', 'integrations']
])

function Remote({ field, title, value, onChange, dependencies, required }: SchemaWidgetProps) {
    const { t, local } = useText()
    const ui = field['x-ui']
    const [path, query] = (ui?.selectUrl ?? '').split('?')
    const resource = links.get(path)
    const params = new URLSearchParams(query)
    for (const [name, v] of Object.entries(dependencies)) {
        if (typeof v === 'string') params.set(name, v)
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
                set={onChange}
                hint={t('resourceIdRequired')}
            />
        )
    const byValue = new Map(data.data?.map((item) => [item.value, item]))
    const icon = (key: string) => {
        const item = byValue.get(key)
        if (!item || resource === 'repositories') return null
        return <ProviderAvatar icon={item.icon} avatarUrl={item.avatarUrl} compact />
    }
    const options = (data.data ?? []).map((m): [string, string] => [m.value, local(m.label, m.value)])
    return (
        <>
            <Pending state={data} />
            {ui?.multiple ? (
                <Field title={title}>
                    <Checks value={strings.safeParse(value).data ?? []} items={options} icon={icon} set={onChange} />
                </Field>
            ) : (
                <Choice
                    title={title}
                    value={typeof value === 'string' ? value : ''}
                    set={onChange}
                    options={options}
                    icon={icon}
                    empty={required ? undefined : t('unset')}
                />
            )}
        </>
    )
}

type Props = Pick<SchemaFormProps, 'context' | 'include'> & {
    definition: z.output<typeof schema>
    values: SchemaFormValues
    set: (next: SchemaFormValues) => void
    skills?: z.output<typeof items>
    tools?: string[]
    variables?: string[]
}

export function SettingsSchemaForm({
    definition,
    values,
    set,
    include,
    context,
    skills = [],
    tools = [],
    variables = []
}: Props) {
    const locale = useContext(Locale)
    const { t } = useText()
    if (definition === null)
        return (
            <p role="alert" className="text-sm text-destructive">
                {t('invalidProviderSchema')}
            </p>
        )
    if (!definition) return null
    return (
        <SchemaForm
            schema={definition}
            value={values}
            onChange={set}
            context={context}
            include={include}
            locale={locale}
            columns={2}
            widgets={{
                'skills-select': ({ title, value, onChange }) => (
                    <SkillPicker
                        title={title}
                        skills={skills}
                        value={strings.safeParse(value).data ?? []}
                        set={onChange}
                    />
                ),
                'agent-interrupt-on': ({ title, value, onChange }) => (
                    <Interrupt title={title} value={value} tools={tools} set={onChange} />
                ),
                'ai-model-select': ({ title, value, field, onChange }) => {
                    const type = field['x-ui']?.inputs?.modelType
                    return (
                        <ModelPicker
                            title={title}
                            type={typeof type === 'string' ? type : undefined}
                            value={model.safeParse(value).data ?? null}
                            set={(m) => onChange(m ?? undefined)}
                        />
                    )
                },
                remoteSelect: (props) => <Remote {...props} />
            }}
            renderVariablePicker={({ value, onChange }) =>
                variables.length > 0 && (
                    <Choice
                        title={t('insertVariable')}
                        options={variables.map((v) => [v, v])}
                        set={(v) => onChange(String(value ?? '') + '{{' + v + '}}')}
                    />
                )
            }
        />
    )
}
