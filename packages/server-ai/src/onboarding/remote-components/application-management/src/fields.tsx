import { ModelCascader, distinguishConnections } from '../../../../shared/remote-components/model-cascader'
import {
    approvalChoiceKeys,
    approvalChoices,
    approvalFromChoices,
    type ApplicationNotificationForm,
    type OrganizationApplicationSetupForm,
    type PluginApplicationDetail
} from '@xpert-ai/contracts'
import { Button, Switch, Checkbox } from '@xpert-ai/shadcn-ui'
import { ArrowUpRight } from '@/icons/hugeicons'
import { Choice, Done } from './shared'
import { modelFields, type Models, type Capability } from './model'
import type { Labels } from './i18n'

type Shared = { labels: Labels; detail: PluginApplicationDetail & { providerIcons?: Record<string, string> } }
type Advanced = { advanced: () => void }
export function ModelsPage({
    detail,
    labels: { t, text },
    models,
    update,
    manage
}: {
    models: Models
    update: (key: Capability, value: string, role?: 'primary') => void
    manage: () => void
} & Shared) {
    return (
        <>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground">{t('modelHint')}</p>
                <Button variant="ghost" size="sm" onClick={manage}>
                    {t('manage')}
                    <ArrowUpRight />
                </Button>
            </div>
            {modelFields(detail).map(({ key, options }) => (
                <div key={key} className="grid min-w-0 grid-cols-1 gap-1.5">
                    <ModelCascader
                        follow={
                            key === 'primary' && detail.preflight.defaultPrimaryModelId
                                ? {
                                      role: models.primaryRole,
                                      options: { primary: detail.preflight.defaultPrimaryModelId },
                                      select: () => update(key, detail.preflight.defaultPrimaryModelId!, 'primary')
                                  }
                                : undefined
                        }
                        t={t}
                        title={
                            (key === 'embedding' || key === 'vision'
                                ? text(detail.preflight.modelRequirements[`${key}Label`])
                                : '') || t(key)
                        }
                        required
                        value={models[key] ?? ''}
                        models={distinguishConnections(
                            options.map((option) => ({
                                id: option.id,
                                model: option.model,
                                label: text(option.label) || option.model,
                                copilotId: option.copilotId,
                                display: {
                                    ...option,
                                    provider: option.provider && {
                                        ...option.provider,
                                        iconUrl:
                                            detail.providerIcons?.[option.provider.id] ??
                                            (option.provider.iconUrl?.startsWith('https://')
                                                ? option.provider.iconUrl
                                                : undefined)
                                    }
                                }
                            })),
                            t('modelConnection')
                        )}
                        set={(id) => update(key, id)}
                    />
                    <p className="text-xs text-muted-foreground">{options.length ? t(`${key}Hint`) : t('missing')}</p>
                </div>
            ))}
        </>
    )
}
export function validSettings(detail: PluginApplicationDetail, form?: OrganizationApplicationSetupForm) {
    return (detail.application.config.organizationSetup ?? []).every((f) => {
        if (!form) return false
        if (f.kind === 'analytics') return !!form.settings.queries[f.key]
        if (f.kind === 'members') {
            const ids = form.settings.members[f.key] ?? []
            return (!!f.optional || !!ids.length) && ids.every((id) => form.users.some((user) => user.id === id))
        }
        const keys = approvalChoiceKeys(form.settings.approvals?.[f.key])
        const choices = approvalChoices(form.users, form.groups ?? [], f.projectRoles)
        return !!keys.length && keys.every((key) => choices.some((o) => o.key === key))
    })
}
export function OrganizationPage({
    detail,
    form,
    update,
    labels: { t, text },
    advanced
}: Shared &
    Advanced & { form: OrganizationApplicationSetupForm; update: (form: OrganizationApplicationSetupForm) => void }) {
    const { users, groups, settings } = form
    return (
        <>
            {detail.application.config.organizationSetup?.map((f) => {
                if (f.kind === 'analytics')
                    return (
                        <div key={f.key} className="space-y-2">
                            <p className="font-medium">{text(f.label)}</p>
                            <p>{t('analytics')}</p>
                            <Button variant="outline" onClick={advanced}>
                                {t('advanced')}
                                <ArrowUpRight />
                            </Button>
                        </div>
                    )
                const members = f.kind === 'members'
                const selected = members
                    ? (settings.members[f.key] ?? [])
                    : approvalChoiceKeys(settings.approvals?.[f.key])
                const values = members
                    ? users.map((o) => ({ key: o.id, label: o.label }))
                    : approvalChoices(users, groups ?? [], f.projectRoles).map((o) => ({
                          key: o.key,
                          label:
                              o.kind === 'projectRoles' &&
                              (o.label === 'owner' || o.label === 'manager' || o.label === 'editor')
                                  ? t(o.label)
                                  : o.label
                      }))
                const missing = selected.filter((id) => !values.some((o) => o.key === id))
                const change = (ids: string[]) =>
                    update({
                        ...form,
                        settings: members
                            ? { ...settings, members: { ...settings.members, [f.key]: ids } }
                            : { ...settings, approvals: { ...settings.approvals, [f.key]: approvalFromChoices(ids) } }
                    })
                return (
                    <fieldset key={f.key} className="space-y-2">
                        <legend className="mb-2 font-medium">
                            {text(f.label)}
                            {members && f.optional ? (
                                ' · ' + t('optional')
                            ) : (
                                <span className="text-destructive"> *</span>
                            )}
                        </legend>
                        {!!missing.length && (
                            <div role="alert" className="text-destructive">
                                {t('unavailableRole')}{' '}
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => change(selected.filter((id) => !missing.includes(id)))}
                                >
                                    {t('clear')}
                                </Button>
                            </div>
                        )}
                        <div className="grid max-h-48 gap-2 overflow-auto rounded-lg border p-3 sm:grid-cols-2">
                            {values.map((o) => (
                                <label key={o.key} className="flex min-w-0 items-center gap-2 py-1">
                                    <Checkbox
                                        checked={selected.includes(o.key)}
                                        onCheckedChange={(yes) =>
                                            change(yes ? [...selected, o.key] : selected.filter((id) => id !== o.key))
                                        }
                                    />
                                    <span className="break-all">{o.label}</span>
                                </label>
                            ))}
                        </div>
                    </fieldset>
                )
            })}
        </>
    )
}
export function NotificationsPage({
    form,
    update,
    labels: { t, text }
}: {
    labels: Labels
    form: ApplicationNotificationForm
    update: (v: ApplicationNotificationForm) => void
}) {
    const { settings } = form
    return (
        <>
            <p className="text-muted-foreground">{t('external')}</p>
            {form.channels.map((c) => {
                const saved = settings.channels[c.channel]
                const enabled = saved?.enabled ?? false
                const config = { ...c.defaults, ...saved?.config }
                const apply = (active: boolean, values = config) =>
                    update({
                        ...form,
                        settings: {
                            ...settings,
                            channels: {
                                ...settings.channels,
                                [c.channel]: {
                                    enabled: active,
                                    config: values,
                                    configVersion: saved?.configVersion ?? c.configVersion
                                }
                            }
                        }
                    })
                return (
                    <div className="space-y-4" key={c.channel}>
                        <div className="flex items-center justify-between gap-3">
                            <span>
                                {text(c.label)} {!c.available && t('unavailable')}
                            </span>
                            <Switch
                                aria-label={text(c.label)}
                                disabled={!c.available && !enabled}
                                checked={enabled}
                                onCheckedChange={(v) => apply(v)}
                            />
                        </div>
                        {enabled &&
                            c.available &&
                            c.fields.map((f) => (
                                <Choice
                                    id={c.channel + f.key}
                                    key={f.key}
                                    label={text(f.label)}
                                    options={f.options.map((o) => ({ id: o.value, label: text(o.label) }))}
                                    value={config[f.key]}
                                    update={(value) => apply(true, { ...config, [f.key]: value })}
                                    placeholder={t('select')}
                                />
                            ))}
                    </div>
                )
            })}
        </>
    )
}
export function ToolsPage({
    detail,
    choices,
    update,
    connect,
    advanced,
    labels: { text, t }
}: Shared &
    Advanced & {
        connect: (key: string) => void
        choices: Record<string, string>
        update: (values: Record<string, string>) => void
    }) {
    const { toolsetRequirements: tools, connectorRequirements: connectors } = detail.preflight
    return (
        <>
            <p className="text-muted-foreground">{t('chooseTools')}</p>
            {tools?.map((item) => (
                <Choice
                    key={item.key}
                    id={item.key}
                    label={text(item.label)}
                    required
                    value={item.configuredToolsetId ?? choices[item.key]}
                    options={item.options.map((o) => ({
                        id: o.id,
                        label: [o.workspaceName, o.name].filter(Boolean).join(' / ')
                    }))}
                    update={(id) => update({ ...choices, [item.key]: id })}
                    disabled={!!item.configuredToolsetId || detail.status.status === 'ready'}
                    placeholder={t(item.providerAvailable ? 'select' : 'unavailable')}
                />
            ))}
            {connectors?.map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-2">
                    <span>
                        {text(item.label)} {item.optional && t('optional')}
                    </span>
                    {item.status === 'active' ? (
                        <Done>{t('connected')}</Done>
                    ) : (
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={!item.providerAvailable || detail.status.initializationAccess !== 'allowed'}
                            onClick={() => connect(item.key)}
                        >
                            {t(item.providerAvailable ? 'connect' : 'unavailable')}
                            <ArrowUpRight />
                        </Button>
                    )}
                </div>
            ))}
            {!!tools?.length && (
                <Button variant="outline" onClick={advanced}>
                    {t('advanced')}
                    <ArrowUpRight />
                </Button>
            )}
        </>
    )
}
