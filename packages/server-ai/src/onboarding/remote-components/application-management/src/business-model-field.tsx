import { useState } from 'react'
import type { PluginApplicationDetail, OrganizationApplicationSetupForm } from '@xpert-ai/contracts'
import { Button } from '@xpert-ai/shadcn-ui'
import { OrganizationModelEditor } from './business-model-editor'
import type { Labels } from './i18n'
import { validQuery } from './analytics'

export function BusinessModelField({
    form,
    detail,
    labels,
    update
}: {
    form: OrganizationApplicationSetupForm
    detail: PluginApplicationDetail
    labels: Labels
    update: (value: OrganizationApplicationSetupForm) => void
}) {
    const { t, text } = labels
    const { settings, modelSetup, users } = form
    const { application: app } = detail
    const fields = app.config.organizationSetup?.filter((f) => f.kind === 'analytics') ?? []
    const valid = fields.length > 0 && fields.every((f) => validQuery(form, f))
    const [saved, remember] = useState(valid ? settings.queries : undefined)
    const [editing, edit] = useState(!valid)
    if (!modelSetup || !fields.length) return null
    const bootstrap = modelSetup.bootstrap
    return (
        <section className="space-y-3">
            {saved && (
                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        if (!editing) remember(settings.queries)
                        update({ ...form, settings: { ...settings, queries: editing ? saved : {} } })
                        edit(!editing)
                    }}
                >
                    {t(editing ? 'keepQueries' : 'changeModel')}
                </Button>
            )}
            {editing && (
                <OrganizationModelEditor
                    labels={labels}
                    target={app}
                    disabled={false}
                    fields={fields.map((f) => ({ key: f.key, label: text(f.label) }))}
                    bootstrap={
                        bootstrap && {
                            version: bootstrap.version,
                            modes: bootstrap.modes.map((m) => ({ id: m.id, label: text(m.label) }))
                        }
                    }
                    users={users}
                    revision={settings.revision}
                    onConfirmed={(queries, sources) =>
                        update({
                            ...form,
                            sources: sources ?? form.sources,
                            settings: { ...settings, queries: queries ?? {} }
                        })
                    }
                />
            )}
        </section>
    )
}
