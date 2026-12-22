import type { AnalyticsSourceRef, OrganizationApplicationSetupForm } from '@xpert-ai/contracts'
import { analyticsBindingSchema } from '@xpert-ai/plugin-sdk/analytics'
import { Choice } from './shared'
import type { Labels } from './i18n'

function sourceKey(source?: AnalyticsSourceRef) {
    return source?.kind === 'definition' ? JSON.stringify([source.definitionId, source.versionId]) : ''
}
export type QueryDrafts = Record<string, { source: string; definition: string }>
function sourcesFor(form: OrganizationApplicationSetupForm, providerId: string) {
    return form.sources.filter((s) => s.source.kind === 'definition' && s.providers.some((p) => p.id === providerId))
}
export function validQuery(
    form: OrganizationApplicationSetupForm,
    field: { key: string; providerId: string; requiredNumericFields?: string[] }
) {
    const binding = form.settings.queries[field.key]
    return (
        binding?.providerId === field.providerId &&
        (field.requiredNumericFields ?? []).every((id) =>
            binding.output.fields.some((f) => f.id === id && ['int64', 'float64', 'decimal'].includes(f.logicalType))
        ) &&
        sourcesFor(form, field.providerId).some((s) => sourceKey(s.source) === sourceKey(binding.source))
    )
}
export function AnalyticsField({
    form,
    field,
    label,
    labels: { t },
    update,
    drafts,
    onDrafts
}: {
    drafts: QueryDrafts
    onDrafts: (drafts: QueryDrafts) => void
    form: OrganizationApplicationSetupForm
    field: { key: string; providerId: string }
    label: string
    labels: Labels
    update: (form: OrganizationApplicationSetupForm) => void
}) {
    const { settings } = form
    const binding = settings.queries[field.key]
    const { source, definition } = drafts[field.key] ?? {
        source: sourceKey(binding?.source),
        definition: binding ? JSON.stringify(binding, null, 2) : ''
    }
    const sources = sourcesFor(form, field.providerId)
    const change = (id: string, text: string) => {
        onDrafts({ ...drafts, [field.key]: { source: id, definition: text } })
        const queries = { ...settings.queries }
        delete queries[field.key]
        const item = sources.find((s) => sourceKey(s.source) === id)
        if (item && text.trim()) {
            let parsed: unknown
            try {
                parsed = JSON.parse(text)
            } catch {
                parsed = null
            }
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const result = analyticsBindingSchema.safeParse({
                    ...parsed,
                    source: item.source,
                    providerId: field.providerId
                })
                if (result.success) queries[field.key] = result.data
            }
        }
        update({ ...form, settings: { ...settings, queries } })
    }
    return (
        <fieldset className="space-y-2">
            <Choice
                id={'analytics-' + field.key}
                label={label}
                value={source}
                required
                options={sources.map((s) => ({ id: sourceKey(s.source), label: s.name }))}
                placeholder={sources.length ? t('select') : t('noSource')}
                update={(id) => change(id, definition)}
            />
            <label className="block text-sm">
                {t('queryDefinition')}
                <textarea
                    className="mt-1 min-h-32 w-full rounded-md border bg-background p-2 font-mono text-xs"
                    value={definition}
                    onChange={(event) => change(source, event.target.value)}
                />
            </label>
            {source && definition && !validQuery(form, field) && (
                <p role="alert" className="text-destructive">
                    {t('invalidQuery')}
                </p>
            )}
        </fieldset>
    )
}
