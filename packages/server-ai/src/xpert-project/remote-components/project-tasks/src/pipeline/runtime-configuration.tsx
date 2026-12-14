import { pipelineConfigurationTexts } from './configuration-i18n'
import { resolveI18nText } from '@xpert-ai/contracts'
import type {
    ProjectPipelineCatalog,
    ProjectPipelineConfigurationForm,
    ProjectPipelineRuntimeSelection
} from '@xpert-ai/contracts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@xpert-ai/shadcn-ui'

export function RuntimeConfiguration({
    form,
    catalog,
    selections,
    locale,
    disabled,
    onChange
}: {
    form: ProjectPipelineConfigurationForm
    catalog: ProjectPipelineCatalog
    selections: Record<string, ProjectPipelineRuntimeSelection>
    locale: string
    disabled: boolean
    onChange: (slot: string, selection: ProjectPipelineRuntimeSelection) => void
}) {
    const t = pipelineConfigurationTexts(locale),
        candidates = catalog.runtimeBindings ?? []
    if (!form.runtimeSlots?.length) return null
    return (
        <section className="space-y-3">
            <h3 className="text-sm font-medium">{t.runtime}</h3>
            <p className="text-xs text-muted-foreground">{t.runtimeAccess}</p>
            {!candidates.length && <p className="text-sm text-muted-foreground">{t.noRuntime}</p>}
            {form.runtimeSlots.map((field) => {
                const selection = selections[field.slot],
                    candidate = candidates.find((item) => item.id === selection?.bindingId)
                const name = resolveI18nText(field.label, locale) ?? field.slot
                const workspace = candidate?.workspaces.find((item) => item.id === selection?.workspaceId)
                return (
                    <div className="space-y-2" key={field.slot}>
                        <label id={`runtime-${field.slot}`} className="text-sm">
                            {name}
                        </label>
                        <Select
                            value={candidate?.id ?? ''}
                            disabled={disabled}
                            onValueChange={(bindingId) => {
                                const next = candidates.find((item) => item.id === bindingId)
                                onChange(field.slot, {
                                    bindingId,
                                    workspaceId: next?.workspaces.length === 1 ? next.workspaces[0].id : ''
                                })
                            }}
                        >
                            <SelectTrigger aria-labelledby={`runtime-${field.slot}`}>
                                <SelectValue placeholder={t.chooseRuntime} />
                            </SelectTrigger>
                            <SelectContent>
                                {candidates.map((item) => (
                                    <SelectItem key={item.id} value={item.id}>
                                        {item.title} · {item.provider}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Select
                            value={workspace?.id ?? ''}
                            disabled={disabled || !candidate}
                            onValueChange={(workspaceId) => {
                                if (candidate) onChange(field.slot, { bindingId: candidate.id, workspaceId })
                            }}
                        >
                            <SelectTrigger aria-label={`${name} ${t.workspace}`}>
                                <SelectValue placeholder={t.chooseWorkspace} />
                            </SelectTrigger>
                            <SelectContent>
                                {candidate?.workspaces.map((item) => (
                                    <SelectItem key={item.id} value={item.id}>
                                        {item.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {field.description && (
                            <p className="text-xs text-muted-foreground">
                                {resolveI18nText(field.description, locale)}
                            </p>
                        )}
                    </div>
                )
            })}
        </section>
    )
}
