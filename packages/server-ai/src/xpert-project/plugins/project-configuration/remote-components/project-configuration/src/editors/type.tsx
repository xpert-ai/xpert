import { useState, useEffect, useRef, useId } from 'react'
import { z } from 'zod'
import {
    Button,
    Label,
    RadioGroup,
    RadioGroupItem,
    Collapsible,
    CollapsibleTrigger,
    CollapsibleContent
} from '@xpert-ai/shadcn-ui'
import { projectConfigurationValuesSchema, type ProjectConfigurationValues } from '@xpert-ai/contracts'
import { action, labelSchema, useEditor, Status, type EditorProps } from './shared'
import { fieldSchema, SchemaForm } from './schema-form'
import { configurationI18n } from '../i18n'
const typeSchema = z.object({
    revision: z.number(),
    schema: fieldSchema.optional(),
    canEdit: z.boolean(),
    formValues: projectConfigurationValuesSchema,
    options: z.record(
        z.object({
            dependencies: z.array(z.string()),
            items: z.array(z.object({ value: z.string(), label: labelSchema }))
        })
    ),
    requests: z.array(z.object({ id: z.string(), title: z.string(), values: projectConfigurationValuesSchema })),
    pendingConfirmationId: z.string().optional()
})
function shortRequestTitle(title: string) {
    const characters = Array.from(title.trim().replace(/\s+/g, ' '))
    return characters.length > 64 ? characters.slice(0, 64).join('') + '…' : characters.join('')
}
export function TypeEditor({ overview, permissions, locale, initialRequest }: EditorProps) {
    const t = configurationI18n(locale)
    const operationId = useId()
    const state = useEditor(() => action('type-form', {}, typeSchema), [])
    const editable = permissions.can('project.configuration.manage') && state.data?.canEdit
    const [values, setValues] = useState<ProjectConfigurationValues>({})
    const [options, setOptions] = useState<z.infer<typeof typeSchema>['options']>({})
    const [requestId, setRequestId] = useState('')
    const [loadingOptions, setLoadingOptions] = useState(false)
    const [optionsError, setOptionsError] = useState('')
    const [saved, setSaved] = useState(false)
    const sequence = useRef(0)

    async function loadOptions(next: ProjectConfigurationValues) {
        const version = ++sequence.current
        setLoadingOptions(true)
        setOptionsError('')
        try {
            const data = await action('type-form', { values: next }, typeSchema)
            if (version === sequence.current) setOptions(data.options)
        } catch (error) {
            if (version === sequence.current) setOptionsError(error instanceof Error ? error.message : t.t('failed'))
        } finally {
            if (version === sequence.current) setLoadingOptions(false)
        }
    }
    useEffect(() => {
        if (!state.data) return
        const data = state.data
        const selected =
            data.requests.find((r) => r.id === initialRequest) ??
            data.requests.find((r) => r.id === data.pendingConfirmationId) ??
            (data.requests.length === 1 ? data.requests[0] : undefined)
        setRequestId(selected?.id ?? '')
        const next = { ...data.formValues, ...selected?.values }
        setValues(next)
        setOptions(data.options)
        if (selected) void loadOptions(next)
        else setLoadingOptions(false)
        return () => {
            sequence.current++
        }
    }, [state.data, initialRequest])

    function change(next: ProjectConfigurationValues) {
        setSaved(false)
        const changed = new Set(Object.keys({ ...values, ...next }).filter((key) => values[key] !== next[key]))
        // Resolve dependent selections transitively and discard them before fetching new choices.
        for (let pass = 0; pass < Object.keys(options).length; pass++) {
            for (const [key, field] of Object.entries(options)) {
                if (!changed.has(key) && field.dependencies.some((dependency) => changed.has(dependency))) {
                    next[key] = ''
                    changed.add(key)
                }
            }
        }
        setValues(next)
        if ([...changed].some((key) => options[key])) void loadOptions(next)
    }
    function chooseRequest(id: string) {
        setSaved(false)
        const selected = state.data?.requests.find((r) => r.id === id)
        setRequestId(selected?.id ?? '')
        const next = { ...state.data?.formValues, ...selected?.values }
        setValues(next)
        void loadOptions(next)
    }
    return (
        <form
            className="@container space-y-4"
            onSubmit={(event) => {
                event.preventDefault()
                if (editable && !loadingOptions && !optionsError)
                    void state.run(async () => {
                        try {
                            await action(
                                'type-save',
                                {
                                    revision: state.data!.revision,
                                    values,
                                    ...(requestId ? { confirmationId: requestId } : {})
                                },
                                z.unknown()
                            )
                            setSaved(true)
                        } catch (error) {
                            // Refresh the persisted revision even when continuation failed after a successful save.
                            if (requestId) {
                                const persisted = await action('type-form', {}, typeSchema)
                                if (persisted.revision !== state.data!.revision) state.setData(persisted)
                            }
                            throw error
                        }
                    })
            }}
        >
            <p className="text-sm text-muted-foreground">
                {t.t('duration', {
                    hours: t.number(overview.effectiveMaxDurationSeconds / 3600),
                    ceiling: t.number(overview.tenantMaxDurationSeconds / 3600)
                })}
            </p>
            {!!state.data?.requests.length && (
                <fieldset className="min-w-0 space-y-3">
                    <legend id={operationId} className="text-sm font-medium">
                        {t.t('afterSave')}
                    </legend>
                    <RadioGroup
                        aria-labelledby={operationId}
                        value={requestId || '__none__'}
                        onValueChange={chooseRequest}
                        disabled={!editable || state.busy || loadingOptions}
                        className="gap-3"
                    >
                        <div className="flex items-center gap-3">
                            <RadioGroupItem value="__none__" id={`${operationId}-only`} />
                            <Label htmlFor={`${operationId}-only`}>{t.t('configurationOnly')}</Label>
                        </div>
                        {state.data.requests.map((item) => (
                            <div key={item.id} className="flex min-w-0 items-start gap-3">
                                <RadioGroupItem value={item.id} id={`${operationId}-${item.id}`} className="mt-0.5" />
                                <div className="min-w-0 flex-1 space-y-1">
                                    <Label
                                        htmlFor={`${operationId}-${item.id}`}
                                        className="block break-words leading-5"
                                    >
                                        {t.t('continueRequest', { title: shortRequestTitle(item.title) })}
                                    </Label>
                                    <Collapsible>
                                        <CollapsibleTrigger asChild>
                                            <Button type="button" variant="link" className="group">
                                                <span className="group-data-[state=open]:hidden">
                                                    {t.t('showFullRequest')}
                                                </span>
                                                <span className="hidden group-data-[state=open]:inline">
                                                    {t.t('hideFullRequest')}
                                                </span>
                                            </Button>
                                        </CollapsibleTrigger>
                                        <CollapsibleContent>
                                            <p className="whitespace-pre-wrap break-words py-2 text-sm text-muted-foreground">
                                                {item.title}
                                            </p>
                                        </CollapsibleContent>
                                    </Collapsible>
                                </div>
                            </div>
                        ))}
                    </RadioGroup>
                </fieldset>
            )}
            {state.data?.pendingConfirmationId && <p role="status">{t.t('continuationPending')}</p>}
            <Status error={state.error || optionsError} busy={state.busy || loadingOptions} locale={locale} />
            {state.data?.schema && (
                <SchemaForm
                    className="grid grid-cols-1 items-start gap-x-6 gap-y-4 @min-[42rem]:grid-cols-2"
                    schema={state.data.schema}
                    values={values}
                    options={options}
                    onChange={change}
                    locale={locale}
                    disabled={!editable || state.busy || loadingOptions}
                />
            )}
            {editable && state.data?.schema && (
                <Button type="submit" disabled={state.busy || loadingOptions || !!optionsError}>
                    {t.t(requestId ? 'confirmAndContinue' : 'saveSettings')}
                </Button>
            )}
            {saved && !state.error && (
                <p role="status" className="text-sm text-muted-foreground">
                    {t.t('saved')}
                </p>
            )}
        </form>
    )
}
