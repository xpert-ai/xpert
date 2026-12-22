import { useEffect, useState } from 'react'
import { z } from 'zod/v3'
import { Button, Checkbox, Input } from '@xpert-ai/shadcn-ui'
import type { PluginApplicationDetail, PluginApplicationSetupInput } from '@xpert-ai/contracts'
import type { Labels } from './i18n'
import { action } from './gateway'

import { Users } from '@/icons/hugeicons'
import { Choice } from './shared'
import {
    changeRole,
    user,
    group,
    grants,
    type Recipient,
    type Roles,
    type Sharing,
    type Selections
} from './sharing-model'

export async function loadSharing(input: PluginApplicationSetupInput) {
    return grants.parse(await action('role-sharing', input))
}
export type InstalledExpert = { key: string; name: string; avatar: string; primary: boolean }

export function RolesPage({
    experts,
    input,
    labels,
    detail,
    roles,
    sharing,
    recipients,
    setRoles,
    setRecipients
}: {
    experts?: InstalledExpert[]
    input: PluginApplicationSetupInput
    labels: Labels
    detail: PluginApplicationDetail
    roles: Roles
    sharing?: Sharing
    recipients: Selections
    setRoles: (roles: Roles) => void
    setRecipients: (items: Selections) => void
}) {
    const { t, text } = labels
    const original = detail.roleAssignments ?? {}
    return (
        <>
            {experts && (
                <p className="text-sm text-muted-foreground">
                    {t(Object.keys(roles).length ? 'roleAssignmentHint' : 'noRoleAssignments')}
                </p>
            )}
            {sharing && (
                <p className="text-sm text-muted-foreground">
                    {t(sharing.canManage ? 'sharingHint' : 'sharingDenied')}
                </p>
            )}
            {detail.composition
                .filter((member) => member.kind === 'assistant')
                .map(({ key, title }) => {
                    const expert = experts?.find((item) => item.key === key)
                    const assignment = roles[key]
                    const options = detail.roleChoices?.[key]
                    if (!expert && (!assignment || !options))
                        return (
                            <div key={key} className="flex items-center gap-2">
                                <Users className="size-4" />
                                {text(title)}
                            </div>
                        )
                    const selected = recipients[key] ?? { users: [], groups: [] }
                    return (
                        <div
                            className={expert ? 'grid items-center gap-3 border-t pt-4 sm:grid-cols-2' : 'space-y-3'}
                            key={key}
                        >
                            {expert && (
                                <label
                                    htmlFor={assignment && options ? key : undefined}
                                    className="flex min-w-0 items-center gap-3"
                                >
                                    <img
                                        className="size-11 shrink-0 rounded-full bg-muted object-cover"
                                        alt=""
                                        src={expert.avatar}
                                    />
                                    <span className="truncate font-medium">{expert.name}</span>
                                    {expert.primary && (
                                        <span className="shrink-0 rounded-md bg-primary/15 px-2 py-1 text-xs">
                                            {t('mainExpert')}
                                        </span>
                                    )}
                                </label>
                            )}
                            {assignment && options && (
                                <Choice
                                    id={key}
                                    label={expert ? expert.name : text(title)}
                                    hideLabel={!!expert}
                                    placeholder={t('unavailableRole')}
                                    options={[
                                        { id: 'none', label: t('noRole') },
                                        ...options.map((o) => ({ id: o.key, label: text(o.title) }))
                                    ]}
                                    value={assignment.roleKey ?? 'none'}
                                    update={(id) => {
                                        const roleKey = id === 'none' ? null : id
                                        if (roleKey === assignment.roleKey) return
                                        if (sharing)
                                            setRecipients({
                                                ...recipients,
                                                [key]: changeRole(key, roleKey, original, sharing)
                                            })
                                        setRoles({ ...roles, [key]: { ...assignment, roleKey } })
                                    }}
                                />
                            )}
                            {expert && original[key]?.roleKey && original[key].roleKey !== assignment?.roleKey && (
                                <p className="text-sm text-warning sm:col-span-2">{t('roleAccessWarning')}</p>
                            )}
                            {sharing?.rows[key] && original[key]?.roleKey !== assignment.roleKey && (
                                <p className="text-sm text-warning">{t('sharingChanged')}</p>
                            )}
                            {assignment?.roleKey && sharing?.canManage && (
                                <div
                                    className={sharing.canUseGroups ? 'grid gap-3 sm:grid-cols-2' : ''}
                                    key={assignment.roleKey}
                                >
                                    {(['users', 'groups'] as const).map((target) =>
                                        target === 'groups' && !sharing.canUseGroups ? null : (
                                            <Recipients
                                                key={target}
                                                input={input}
                                                target={target}
                                                labels={labels}
                                                selected={selected[target]}
                                                update={(items) =>
                                                    setRecipients({
                                                        ...recipients,
                                                        [key]: { ...selected, [target]: items }
                                                    })
                                                }
                                            />
                                        )
                                    )}
                                </div>
                            )}
                        </div>
                    )
                })}
        </>
    )
}

function Recipients({
    target,
    input,
    labels: { t },
    selected,
    update
}: {
    target: 'users' | 'groups'
    input: PluginApplicationSetupInput
    labels: Labels
    selected: Recipient[]
    update: (items: Recipient[]) => void
}) {
    const [expanded, setExpanded] = useState(false)
    const [search, setSearch] = useState('')
    const [offset, setOffset] = useState(0)
    const [items, setItems] = useState<Recipient[]>([])
    const [total, setTotal] = useState(0)
    const [state, setState] = useState<'busy' | 'failed' | 'loaded'>('busy')
    const [retry, setRetry] = useState(0)
    const { appName, pluginName, installationScope } = input
    useEffect(() => {
        if (!expanded) return
        let live = true
        setState('busy')
        const timer = setTimeout(() => {
            void action(target === 'users' ? 'share-users' : 'share-groups', {
                appName,
                pluginName,
                installationScope,
                search,
                skip: offset
            })
                .then((result) => {
                    if (!live) return
                    const page = z
                        .object({ items: z.array(target === 'users' ? user : group), total: z.number() })
                        .parse(result)
                    setItems((prev) => (offset ? [...prev, ...page.items] : page.items))
                    setTotal(page.total)
                    setState('loaded')
                })
                .catch(() => {
                    if (live) setState('failed')
                })
        }, 250)
        return () => {
            live = false
            clearTimeout(timer)
        }
    }, [expanded, appName, pluginName, installationScope, search, offset, target, retry])
    const options = new Map([...selected, ...items].map((item) => [item.id, item]))
    return (
        <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm">{t(target)}</legend>
            <Input
                onFocus={() => setExpanded(true)}
                value={search}
                maxLength={100}
                aria-label={t(target)}
                placeholder={t('searchRecipients')}
                onChange={(event) => {
                    setSearch(event.target.value)
                    setOffset(0)
                    setItems([])
                }}
            />
            <div className="max-h-40 space-y-2 overflow-auto">
                {Array.from(options.values()).map((item) => (
                    <label className="flex items-center gap-2 break-all" key={item.id}>
                        <Checkbox
                            checked={selected.some((row) => row.id === item.id)}
                            onCheckedChange={(checked) =>
                                update(checked ? [...selected, item] : selected.filter((v) => v.id !== item.id))
                            }
                        />
                        {item.label}
                    </label>
                ))}
                {expanded && state === 'busy' && (
                    <p role="status" className="text-sm text-muted-foreground">
                        {t('loadingRecipients')}
                    </p>
                )}
                {expanded && state === 'loaded' && !items.length && (
                    <p role="status" className="text-sm text-muted-foreground">
                        {t('noRecipients')}
                    </p>
                )}
                {state === 'failed' && (
                    <Button size="sm" variant="outline" onClick={() => setRetry((n) => n + 1)}>
                        {t('retry')}
                    </Button>
                )}
                {state === 'loaded' && items.length < total && (
                    <Button size="sm" variant="outline" onClick={() => setOffset(items.length)}>
                        {t('more')}
                    </Button>
                )}
            </div>
        </fieldset>
    )
}
