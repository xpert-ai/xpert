import { useEffect, useState } from 'react'
import { z } from 'zod/v3'
import { Button, Checkbox, Input } from '@xpert-ai/shadcn-ui'
import type { PluginApplicationSetupInput } from '@xpert-ai/contracts'
import type { Labels } from './i18n'
import { action } from './gateway'

import { user, group, grants, type Recipient } from './sharing-model'
export async function loadSharing(input: PluginApplicationSetupInput) {
    return grants.parse(await action('role-sharing', input))
}
export function Recipients({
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
