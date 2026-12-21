import { ProjectSetup } from './project-setup'
import { bindingPage } from './binding-page'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { useEffect, useRef, useState } from 'react'
import { Settings2, XIcon } from '@/icons/hugeicons'
import {
    Button,
    Dialog,
    DialogTrigger,
    DialogContent,
    DialogClose,
    DialogHeader,
    DialogFooter,
    Checkbox,
    Textarea,
    Label,
    DialogTitle,
    DialogDescription,
    Input,
    Select,
    SelectTrigger,
    SelectValue,
    SelectContent,
    SelectItem
} from '@xpert-ai/shadcn-ui'
import {
    checkProjectPipelineHostCompatibility,
    configureProjectPipelineFromForm,
    projectPipelineCatalogSchema,
    agentPipelineTemplateReferenceSchema,
    type ProjectPipelineCatalog,
    type ProjectPipelineNativeModelBudget,
    type ProjectPipelineConfiguration,
    type ProjectPipelineSavedConfiguration,
    type ProjectPipelineJsonValue,
    type ProjectPipelineParameterField,
    type ProjectPipelineRuntimeSelection,
    resolveI18nText
} from '@xpert-ai/contracts'
import { z } from 'zod'
import { request } from '../bridge'
import { openProjectWorkspace } from './navigation'
import { RuntimeConfiguration } from './runtime-configuration'
import { initialRuntimeSelections, runtimeSelectionState } from './runtime-selection'
import { BudgetConfiguration } from './budget-configuration'
import { PipelineCommandAccess } from './command-access'
import { pipelineConfigurationTexts } from './configuration-i18n'

const label = (value: unknown, locale: string, fallback = '') => resolveI18nText(value, locale) ?? fallback
const itemKey = (item: ProjectPipelineCatalog['items'][number]) =>
    JSON.stringify([item.contributionKey, item.configuration.binding.templateRef])

export function PipelineConfiguration({
    locale,
    projectId,
    initialOpen = false,
    onConfigured,
    onResponsibilities
}: {
    locale: string
    projectId?: string
    initialOpen?: boolean
    onConfigured?: () => void
    onResponsibilities?: () => void
}) {
    const t = pipelineConfigurationTexts(locale)
    const [catalog, setCatalog] = useState<ProjectPipelineCatalog | null>(null),
        [open, setOpen] = useState(initialOpen)
    const [selected, setSelected] = useState(''),
        [appointmentIds, setAppointmentIds] = useState<Record<string, string>>({})
    const [includeVersions, setIncludeVersions] = useState(false)
    const [runtimes, setRuntimes] = useState<Record<string, ProjectPipelineRuntimeSelection>>({})
    const [parameters, setParameters] = useState<Record<string, ProjectPipelineJsonValue>>({})
    const [nativeModelBudget, setNativeModelBudget] = useState<ProjectPipelineNativeModelBudget>()
    const [membershipRevision, setMembershipRevision] = useState(0)
    const [formRevision, setFormRevision] = useState(0)
    const [error, setError] = useState(''),
        [busy, setBusy] = useState(false),
        [saved, setSaved] = useState(false)
    const [bindings, setBindings] = useState<ProjectPipelineSavedConfiguration[]>([]),
        [next, setNext] = useState<string | null>(null)
    const [unavailable, setUnavailable] = useState<Array<ProjectPipelineConfiguration['template']['title']>>([])
    const requestKey = useRef<{ input: string; id: string } | null>(null)
    const commandUnavailable = catalog?.commandCapability?.allowed !== true
    useEffect(() => {
        let active = true
        void request('executeAction', {
            actionKey: includeVersions ? 'pipeline-template-versions' : 'pipeline-catalog',
            input: { protocol: 3 }
        })
            .then((value) => {
                const result = z.object({ success: z.literal(true), data: projectPipelineCatalogSchema }).parse(value)
                if (active) {
                    setCatalog(result.data)
                    setError('')
                }
            })
            .catch(() => {
                if (active) setError(t.unavailable)
            })
        return () => {
            active = false
        }
    }, [open, includeVersions, t.unavailable, membershipRevision])
    useEffect(() => {
        if (!open || !catalog?.canManage) return
        let active = true
        void request('executeAction', { actionKey: 'pipeline-configurations', input: { protocol: 3 } })
            .then((value) => {
                const page = z.object({ success: z.literal(true), data: bindingPage }).parse(value).data
                if (active) {
                    setBindings(page.items)
                    setUnavailable(page.unavailable)
                    setNext(page.next)
                }
            })
            .catch(() => {
                if (active) setError(t.unavailable)
            })
        return () => {
            active = false
        }
    }, [open, catalog?.canManage, saved, t.unavailable])
    const item = catalog?.items.find((item) => itemKey(item) === selected)
    const incompatible =
        !!item &&
        checkProjectPipelineHostCompatibility(
            item.configuration.template,
            item.configuration.binding,
            catalog?.hostCapabilities ?? { protocols: [], features: {} }
        ).length > 0
    const eligible = (slot: string) => {
        const executor = item?.configuration.binding.executorBindings?.[slot]
        return (
            item?.assistants.filter(
                (candidate) => executor?.kind === 'assistant' && candidate.roleKey === executor.roleKey
            ) ?? []
        )
    }
    const unavailableSlots =
        item?.form?.assistantSlots.filter(
            (field) =>
                appointmentIds[field.slot] &&
                !eligible(field.slot).some((assistant) => assistant.appointmentId === appointmentIds[field.slot])
        ) ?? []
    const incompleteSelection = item?.form?.assistantSlots.some((field) => !appointmentIds[field.slot]) ?? false
    const runtimeState =
        item?.form && catalog
            ? runtimeSelectionState(item.form, runtimes, catalog)
            : { unavailable: [], incomplete: false }
    const choose = (key: string, copy?: ProjectPipelineConfiguration) => {
        const selected = catalog?.items.find((item) => itemKey(item) === key)
        const configuration = copy ?? selected?.configuration
        requestKey.current = null
        setSelected(key)
        setSaved(false)
        setError('')
        setFormRevision((revision) => revision + 1)
        setNativeModelBudget(
            selected?.form?.nativeModelBudget ? configuration?.binding.limits?.nativeModelBudget : undefined
        )
        setParameters(
            Object.fromEntries(
                (selected?.form?.parameters ?? []).map((field) => [
                    field.key,
                    configuration!.binding.parameters[field.key]
                ])
            )
        )
        setAppointmentIds(
            Object.fromEntries(
                (selected?.form?.assistantSlots ?? []).map((field) => {
                    const slot = copy?.binding.executorBindings?.[field.slot]
                    return [field.slot, slot?.kind === 'assistant' ? (slot.appointmentId ?? '') : '']
                })
            )
        )
        setRuntimes(
            selected?.form && configuration && catalog
                ? initialRuntimeSelections(configuration, selected.form, catalog, !!copy)
                : {}
        )
    }
    const save = async () => {
        if (
            !item?.form ||
            commandUnavailable ||
            incompatible ||
            busy ||
            saved ||
            unavailableSlots.length ||
            incompleteSelection ||
            runtimeState.unavailable.length ||
            runtimeState.incomplete
        )
            return
        try {
            configureProjectPipelineFromForm(item.configuration, item.form, {
                assistants: Object.fromEntries(
                    item.form.assistantSlots.map(({ slot }) => {
                        const candidate = eligible(slot).find((row) => row.appointmentId === appointmentIds[slot])
                        if (!candidate) throw new Error('ASSISTANT_APPOINTMENT_UNAVAILABLE')
                        return [slot, { xpertId: candidate.id, appointmentId: candidate.appointmentId }]
                    })
                ),
                runtimes,
                parameters,
                nativeModelBudget
            })
            const reference = agentPipelineTemplateReferenceSchema.safeParse(
                item.configuration.binding.parameters?.pipelineTemplate
            )
            const input = {
                contributionKey: item.contributionKey,
                templateRef: item.configuration.binding.templateRef,
                appointmentIds,
                runtimes,
                parameters,
                ...(reference.success ? { reference: reference.data } : {}),
                ...(item.form.nativeModelBudget ? { nativeModelBudget } : {})
            }
            const key = JSON.stringify(input)
            if (requestKey.current?.input !== key) requestKey.current = { input: key, id: createSecureUuid() }
            setBusy(true)
            setError('')
            z.object({
                success: z.literal(true),
                data: z.object({ bindingId: z.string().uuid(), revision: z.number().int().positive() })
            }).parse(
                await request('executeAction', {
                    actionKey: 'pipeline-configure',
                    input: { ...input, requestId: requestKey.current.id }
                })
            )
            setSaved(true)
            onConfigured?.()
        } catch {
            setError(t.failed)
            // A session may change after discovery. Recheck the same server policy without discarding form input.
            try {
                const result = z.object({ success: z.literal(true), data: projectPipelineCatalogSchema }).parse(
                    await request('executeAction', {
                        actionKey: includeVersions ? 'pipeline-template-versions' : 'pipeline-catalog',
                        input: { protocol: 3 }
                    })
                )
                setCatalog(result.data)
                if (result.data.commandCapability?.allowed === false) setError('')
            } catch {
                // Keep the original failure and the user's input when discovery is unavailable.
            }
        } finally {
            setBusy(false)
        }
    }
    if (
        catalog &&
        (!catalog.canManage ||
            (catalog.items.length > 0 &&
                catalog.items.every((item) => item.configuration.template.executionAuthority === 'provider')))
    )
        return null
    return (
        <Dialog
            open={open}
            onOpenChange={(value) => {
                if (!busy) setOpen(value)
            }}
        >
            <DialogTrigger asChild>
                <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
                    <Settings2 />
                    {t.configure}
                </Button>
            </DialogTrigger>
            <DialogContent showCloseButton={false} className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>{t.configure}</DialogTitle>
                    <DialogDescription>{t.description}</DialogDescription>
                    {onResponsibilities && (
                        <Button
                            variant="outline"
                            onClick={() => {
                                setOpen(false)
                                onResponsibilities()
                            }}
                        >
                            {t.responsibilities}
                        </Button>
                    )}
                </DialogHeader>
                <div className="min-h-0 space-y-5 overflow-y-auto">
                    <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                            checked={includeVersions}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                setIncludeVersions(checked === true)
                                setSelected('')
                                setSaved(false)
                            }}
                        />
                        {t.includeVersions}
                    </label>
                    {includeVersions && <p className="text-sm text-muted-foreground">{t.versionNotice}</p>}
                    {catalog && (
                        <PipelineCommandAccess
                            capability={catalog.commandCapability}
                            projectId={projectId}
                            locale={locale}
                        />
                    )}
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    {!catalog && !error && <p className="text-sm text-muted-foreground">{t.loading}</p>}
                    {catalog && !catalog.items.length && <p className="text-sm text-muted-foreground">{t.empty}</p>}
                    {!!catalog?.items.length && (
                        <Select value={selected} disabled={busy || commandUnavailable} onValueChange={choose}>
                            <SelectTrigger aria-label={t.choose}>
                                <SelectValue placeholder={t.choose} />
                            </SelectTrigger>
                            <SelectContent>
                                {catalog.items
                                    .filter((item) => item.configuration.template.executionAuthority === 'platform')
                                    .map((item) => (
                                        <SelectItem key={itemKey(item)} value={itemKey(item)}>
                                            {label(
                                                item.configuration.template.title,
                                                locale,
                                                item.configuration.template.key
                                            )}{' '}
                                            · {item.configuration.template.version}
                                        </SelectItem>
                                    ))}
                            </SelectContent>
                        </Select>
                    )}
                    {item && (
                        <>
                            {incompatible && (
                                <p role="alert" className="text-sm text-destructive">
                                    {t.incompatibleHost}
                                </p>
                            )}
                            {item.form ? (
                                <>
                                    <p className="text-sm text-muted-foreground">
                                        {label(item.form.description, locale)}
                                    </p>
                                    {catalog?.canManage &&
                                        !incompatible &&
                                        !!item.form.assistantSlots.length &&
                                        item.form.assistantSlots.some(({ slot }) => !eligible(slot).length) && (
                                            <ProjectSetup
                                                key={selected}
                                                item={item}
                                                locale={locale}
                                                locked={busy || commandUnavailable}
                                                refresh={(ids) => {
                                                    requestKey.current = null
                                                    setAppointmentIds(ids)
                                                    setMembershipRevision((n) => n + 1)
                                                }}
                                            />
                                        )}
                                    {!!item.form.assistantSlots.length && (
                                        <section className="space-y-3">
                                            <h3 className="text-sm font-medium">{t.assistants}</h3>
                                            {item.form.assistantSlots.some((field) => !eligible(field.slot).length) && (
                                                <p className="text-sm text-muted-foreground">{t.noAssistants}</p>
                                            )}
                                            {!!unavailableSlots.length && (
                                                <p role="alert" className="text-sm text-destructive">
                                                    {t.unavailableBindings}{' '}
                                                    {unavailableSlots
                                                        .map((field) => label(field.label, locale))
                                                        .join('、')}
                                                </p>
                                            )}
                                            {!!unavailableSlots.length && projectId && (
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        void openProjectWorkspace(
                                                            projectId,
                                                            'pipelines',
                                                            t.unavailable
                                                        ).catch(() => setError(t.unavailable))
                                                    }}
                                                >
                                                    {t.managePipelines}
                                                </Button>
                                            )}
                                            {item.form.assistantSlots.map((field) => (
                                                <div key={field.slot} className="space-y-1.5">
                                                    <Label id={`slot-${field.slot}`}>
                                                        {label(field.label, locale)}
                                                    </Label>
                                                    <Select
                                                        value={
                                                            unavailableSlots.some(
                                                                (unavailable) => unavailable.slot === field.slot
                                                            )
                                                                ? ''
                                                                : appointmentIds[field.slot]
                                                        }
                                                        disabled={
                                                            busy || commandUnavailable || !eligible(field.slot).length
                                                        }
                                                        onValueChange={(value) => {
                                                            setAppointmentIds((previous) => ({
                                                                ...previous,
                                                                [field.slot]: value
                                                            }))
                                                            setSaved(false)
                                                        }}
                                                    >
                                                        <SelectTrigger aria-labelledby={`slot-${field.slot}`}>
                                                            <SelectValue placeholder={t.chooseAssistant} />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {eligible(field.slot).map((assistant) => (
                                                                <SelectItem
                                                                    key={assistant.appointmentId}
                                                                    value={assistant.appointmentId}
                                                                >
                                                                    {assistant.name} · {assistant.publishedVersion}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                    {field.description && (
                                                        <p className="text-xs text-muted-foreground">
                                                            {label(field.description, locale)}
                                                        </p>
                                                    )}
                                                </div>
                                            ))}
                                        </section>
                                    )}
                                    {!!runtimeState.unavailable.length && (
                                        <p role="alert" className="text-sm text-destructive">
                                            {t.unavailableRuntimeBindings}
                                        </p>
                                    )}
                                    <RuntimeConfiguration
                                        form={item.form}
                                        catalog={catalog!}
                                        selections={runtimes}
                                        locale={locale}
                                        disabled={busy || commandUnavailable}
                                        onChange={(slot, selection) => {
                                            setRuntimes((previous) => ({ ...previous, [slot]: selection }))
                                            setSaved(false)
                                        }}
                                    />
                                    {item.form.nativeModelBudget && (
                                        <BudgetConfiguration
                                            value={nativeModelBudget}
                                            maximum={item.form.nativeModelBudget}
                                            locale={locale}
                                            disabled={busy || commandUnavailable}
                                            onChange={(value) => {
                                                setNativeModelBudget(value)
                                                setSaved(false)
                                            }}
                                        />
                                    )}
                                    {!!item.form.runtimeSlots?.length &&
                                        !catalog?.runtimeBindings?.length &&
                                        projectId && (
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => {
                                                    void openProjectWorkspace(
                                                        projectId,
                                                        'pipelines',
                                                        t.unavailable
                                                    ).catch(() => setError(t.unavailable))
                                                }}
                                            >
                                                {t.managePipelines}
                                            </Button>
                                        )}
                                    {!!item.form.parameters.length && (
                                        <section className="space-y-3 border-t pt-4">
                                            <h3 className="text-sm font-medium">{t.parameters}</h3>
                                            {item.form.parameters.map((field) => (
                                                <ParameterField
                                                    key={`${selected}:${formRevision}:${field.key}`}
                                                    field={field}
                                                    value={parameters[field.key]}
                                                    locale={locale}
                                                    disabled={busy || commandUnavailable}
                                                    onChange={(value) => {
                                                        setParameters((previous) => ({
                                                            ...previous,
                                                            [field.key]: value
                                                        }))
                                                        setSaved(false)
                                                    }}
                                                />
                                            ))}
                                        </section>
                                    )}
                                </>
                            ) : (
                                <p className="text-sm text-muted-foreground">{t.provider}</p>
                            )}
                        </>
                    )}
                    {saved && (
                        <p role="status" className="text-sm text-primary">
                            {t.saved}
                        </p>
                    )}
                    {(!!bindings.length || !!unavailable.length || !!next) && (
                        <section className="space-y-2 border-t pt-4">
                            <h3 className="text-sm font-medium">{t.savedList}</h3>
                            {unavailable.map((title, index) => (
                                <p key={index} className="text-sm text-muted-foreground">
                                    {label(title, locale)} · {t.invalidConfiguration}
                                </p>
                            ))}
                            {bindings.map((binding) => {
                                const source = catalog?.items.find(
                                    (item) =>
                                        item.configuration.binding.templateRef ===
                                        binding.configuration.binding.templateRef
                                )
                                return (
                                    <div
                                        key={binding.id}
                                        className="flex items-center justify-between gap-3 border-b py-2 text-sm"
                                    >
                                        <div>
                                            {label(
                                                binding.configuration.template.title,
                                                locale,
                                                binding.configuration.template.key
                                            )}
                                            <p className="text-xs text-muted-foreground">
                                                {binding.configuration.template.version} ·{' '}
                                                {new Date(binding.createdAt).toLocaleString(locale.replace(/_/g, '-'))}
                                            </p>
                                        </div>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            disabled={busy || !source?.form}
                                            onClick={() => {
                                                if (source) choose(itemKey(source), binding.configuration)
                                            }}
                                        >
                                            {t.copy}
                                        </Button>
                                    </div>
                                )
                            })}
                            {next && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => {
                                        setBusy(true)
                                        void request('executeAction', {
                                            actionKey: 'pipeline-configurations',
                                            input: { after: next, protocol: 3 }
                                        })
                                            .then((value) => {
                                                const page = z
                                                    .object({
                                                        success: z.literal(true),
                                                        data: bindingPage
                                                    })
                                                    .parse(value).data
                                                setBindings((previous) => [
                                                    ...previous,
                                                    ...page.items.filter(
                                                        (item) => !previous.some((saved) => saved.id === item.id)
                                                    )
                                                ])
                                                setUnavailable((previous) => [...previous, ...page.unavailable])
                                                setNext(page.next)
                                            })
                                            .catch(() => setError(t.unavailable))
                                            .finally(() => setBusy(false))
                                    }}
                                >
                                    {t.more}
                                </Button>
                            )}
                        </section>
                    )}
                </div>
                <DialogFooter>
                    <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                        {t.close}
                    </Button>
                    {item?.form && (
                        <Button
                            disabled={
                                commandUnavailable ||
                                incompatible ||
                                busy ||
                                saved ||
                                incompleteSelection ||
                                !!unavailableSlots.length ||
                                runtimeState.incomplete ||
                                !!runtimeState.unavailable.length
                            }
                            onClick={() => void save()}
                        >
                            {busy ? t.saving : t.save}
                        </Button>
                    )}
                </DialogFooter>
                <DialogClose asChild>
                    <Button variant="ghost" size="icon-sm" className="absolute top-2 right-2" aria-label={t.close}>
                        <XIcon />
                    </Button>
                </DialogClose>
            </DialogContent>
        </Dialog>
    )
}

export function ParameterField({
    field,
    value,
    locale,
    disabled,
    onChange
}: {
    field: ProjectPipelineParameterField
    value: ProjectPipelineJsonValue
    locale: string
    disabled: boolean
    onChange: (value: ProjectPipelineJsonValue) => void
}) {
    const name = label(field.label, locale),
        id = `parameter-${field.key}`,
        list = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
    return (
        <div className="space-y-1.5">
            <Label id={`${id}-label`} htmlFor={id}>
                {name}
            </Label>
            {field.type === 'boolean' ? (
                <Checkbox
                    id={id}
                    className="ml-3"
                    checked={value === true}
                    disabled={disabled}
                    onCheckedChange={(checked) => onChange(checked === true)}
                />
            ) : field.type === 'choice' ? (
                <Select value={typeof value === 'string' ? value : ''} disabled={disabled} onValueChange={onChange}>
                    <SelectTrigger id={id} aria-labelledby={`${id}-label`}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {field.options.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                                {label(option.label, locale)}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            ) : field.type === 'multi_choice' ? (
                <div role="group" aria-labelledby={`${id}-label`} className="flex flex-wrap gap-3">
                    {field.options.map((option) => (
                        <Label key={option.value}>
                            <Checkbox
                                disabled={disabled}
                                checked={list.includes(option.value)}
                                onCheckedChange={(checked) =>
                                    onChange(
                                        checked === true
                                            ? [...list, option.value]
                                            : list.filter((value) => value !== option.value)
                                    )
                                }
                            />
                            {label(option.label, locale)}
                        </Label>
                    ))}
                </div>
            ) : field.type === 'string_list' ? (
                <>
                    <Textarea
                        id={id}
                        disabled={disabled}
                        className="min-h-24"
                        defaultValue={list.join('\n')}
                        onChange={(event) =>
                            onChange(
                                event.target.value
                                    .split('\n')
                                    .map((value) => value.trim())
                                    .filter(Boolean)
                            )
                        }
                    />
                    <p className="text-xs text-muted-foreground">{pipelineConfigurationTexts(locale).lines}</p>
                </>
            ) : (
                <Input
                    id={id}
                    disabled={disabled}
                    type={field.type === 'number' ? 'number' : 'text'}
                    value={typeof value === 'string' || typeof value === 'number' ? value : ''}
                    {...(field.type === 'number'
                        ? { min: field.min, max: field.max, step: field.integer ? 1 : 'any' }
                        : { maxLength: field.maxLength })}
                    onChange={(event) =>
                        onChange(
                            field.type === 'number' && event.target.value !== ''
                                ? Number(event.target.value)
                                : event.target.value
                        )
                    }
                />
            )}
            {field.description && <p className="text-xs text-muted-foreground">{label(field.description, locale)}</p>}
        </div>
    )
}
