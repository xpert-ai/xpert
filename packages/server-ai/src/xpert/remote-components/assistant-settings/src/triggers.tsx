import { useEffect, useState } from 'react'
import { resolveSchemaForm, Avatar, AvatarImage, Badge, Button } from '@xpert-ai/shadcn-ui'
import { QrCode, Plus, Plug, LinkOff, Settings2, Trash2, Zap } from '@/icons/hugeicons'
import { z } from 'zod'
import { toDataURL } from 'qrcode'
import { scopedRequest } from '@xpert-ai/plugin-sdk/remote-component'
import { action, label } from './model'
import { SettingsSchemaForm } from './dynamic'
import { schema } from './provider-schema'
import type { GraphProps } from './graph'
import { Empty, Group, Hint, Pending, Text, Toggle, useData } from './ui'
import { useText } from './i18n'
import { ProviderAvatar, providerIcon } from './identity'

const provider = z.object({
    name: z.string(),
    label,
    quick: z.unknown(),
    icon: providerIcon,
    schema,
    title: z.string().nullish(),
    exists: z.boolean(),
    enabled: z.boolean(),
    status: z.object({ state: z.string(), enabled: z.boolean() }).nullish(),
    config: z.record(z.unknown()),
    instructions: z.string()
})
const sources = z.object({ providers: z.array(provider) })
const session = z.object({
    id: z.string(),
    authorizationUrl: z.string(),
    expiresAt: z.number(),
    intervalSeconds: z.number()
})
type Connection = { provider: string; id: string; expiresAt: number; intervalSeconds: number; url: string }

export function Triggers({
    xpertId,
    commit,
    dirty,
    run,
    open,
    canConnect,
    refresh,
    blocked
}: GraphProps & { canConnect: boolean; refresh: () => Promise<void>; blocked: boolean }) {
    const { t, local } = useText()
    const state = useData('assistant', sources)
    const [draft, set] = useState<z.output<typeof provider>>()
    const [qr, show] = useState<Connection>()
    const [disconnect, confirm] = useState('')
    const [failed, fail] = useState(false)
    useEffect(() => {
        if (!qr) return
        let active = true
        let terminal = false
        const send = scopedRequest()
        const input = { provider: qr.provider, session: qr.id }
        let timer: number
        const poll = async () => {
            try {
                if (Date.now() >= qr.expiresAt) throw Error()
                const { status } = z
                    .object({ status: z.string() })
                    .parse(await action('connection', { ...input, operation: 'poll' }))
                if (!active) return
                if (status === 'waiting') timer = window.setTimeout(poll, Math.max(1, qr.intervalSeconds) * 1000)
                else if (status === 'authorized') {
                    terminal = true
                    run(async () => {
                        try {
                            await action('connection', { ...input, operation: 'complete' })
                            await refresh()
                        } finally {
                            show(undefined)
                            dirty(false)
                        }
                    })
                } else fail(true)
            } catch {
                if (active) fail(true)
            }
        }
        timer = window.setTimeout(poll, Math.max(1, qr.intervalSeconds) * 1000)
        return () => {
            active = false
            window.clearTimeout(timer)
            if (!terminal)
                void send('executeAction', { actionKey: 'connection', input: { ...input, operation: 'cancel' } }).catch(
                    () => undefined
                )
        }
    }, [qr])
    if (qr) {
        const source = state.data?.providers.find((p) => p.name === qr.provider)
        return (
            <Group
                title={
                    <>
                        <ProviderAvatar icon={source?.icon} compact />
                        {t('scanToConnect')}
                        {source && ' · ' + local(source.label, source.name)}
                    </>
                }
            >
                {failed ? (
                    <p role="alert">{t('sessionExpired')}</p>
                ) : (
                    <Avatar className="mx-auto size-56 max-w-full rounded-none after:hidden">
                        <AvatarImage
                            alt={t('authorizationCode')}
                            className="rounded-none object-contain"
                            src={qr.url}
                        />
                    </Avatar>
                )}
                <Button
                    variant="outline"
                    onClick={() => {
                        show(undefined)
                        dirty(false)
                    }}
                >
                    {t('cancel')}
                </Button>
            </Group>
        )
    }
    if (draft) {
        const context = { xpertId, entity: draft }
        const form = resolveSchemaForm(draft.schema ?? {}, draft.config, context)
        return (
            <Group
                title={
                    <>
                        <ProviderAvatar icon={draft.icon} fallback={Zap} compact />
                        {local(draft.label, draft.name)}
                    </>
                }
            >
                <Toggle title={t('enabled')} value={draft.enabled} set={(enabled) => set({ ...draft, enabled })} />
                <Text title={t('name')} value={draft.title ?? ''} set={(title) => set({ ...draft, title })} />
                <SettingsSchemaForm
                    context={context}
                    definition={draft.schema}
                    values={draft.config}
                    set={(config) => set({ ...draft, config })}
                />
                <Text
                    area
                    title={t('additionalInstructions')}
                    value={draft.instructions}
                    set={(instructions) => set({ ...draft, instructions })}
                />
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="outline"
                        onClick={() => {
                            set(undefined)
                            dirty(false)
                        }}
                    >
                        {t('cancel')}
                    </Button>
                    <Button
                        data-save-editor
                        disabled={!draft.title?.trim() || draft.schema === null || !form.valid}
                        onClick={() =>
                            commit({
                                kind: 'trigger',
                                provider: draft.name,
                                title: draft.title,
                                enabled: draft.enabled,
                                config: { ...form.values, additionalInstructions: draft.instructions }
                            })
                        }
                    >
                        {t('saveToDraft')}
                    </Button>
                </div>
            </Group>
        )
    }
    const sourcesByMode = [true, false].map((quick) => ({
        quick,
        items: state.data?.providers.filter((p) => Boolean(p.quick) === quick) ?? []
    }))
    return (
        <>
            <Pending state={state} />
            {state.data?.providers.length === 0 && <Empty icon={Plug}>{t('noTriggers')}</Empty>}
            {sourcesByMode.map(
                ({ quick, items }) =>
                    items.length > 0 && (
                        <Group
                            key={String(quick)}
                            icon={quick ? QrCode : Zap}
                            title={t(quick ? 'quickConnect' : 'standardTrigger')}
                            action={
                                <span className="text-xs text-muted-foreground">
                                    {t(quick ? 'connectedNow' : 'onPublish')}
                                </span>
                            }
                        >
                            <div className="grid grid-cols-1 divide-y">
                                {items.map((p) => {
                                    const active = quick ? p.status?.state === 'connected' : p.enabled
                                    const status = quick
                                        ? t(active ? 'connected' : 'disconnected')
                                        : t(active ? 'triggerEnabled' : 'triggerDisabled')
                                    const name = local(p.label, p.name)
                                    return (
                                        <div
                                            key={p.name}
                                            className="flex flex-wrap items-center gap-3 py-4 first:pt-0 last:pb-0"
                                        >
                                            <div className="flex min-w-36 flex-1 items-center gap-3">
                                                <ProviderAvatar icon={p.icon} fallback={quick ? Plug : Zap} />
                                                <div className="grid min-w-0 gap-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className="font-semibold">{name}</span>
                                                        <Badge
                                                            variant="secondary"
                                                            className={active ? 'bg-success/10 text-success' : ''}
                                                        >
                                                            <span className="size-1.5 rounded-full bg-current" />
                                                            {status}
                                                        </Badge>
                                                    </div>
                                                    {p.title && p.title !== name && (
                                                        <span className="text-xs text-muted-foreground">{p.title}</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                                                {p.quick ? (
                                                    <>
                                                        {disconnect !== p.name &&
                                                            (p.status?.enabled ? (
                                                                <Button
                                                                    variant="outline"
                                                                    disabled={blocked}
                                                                    onClick={() => confirm(p.name)}
                                                                >
                                                                    <LinkOff />
                                                                    {t('disconnect')}
                                                                </Button>
                                                            ) : (
                                                                <Button
                                                                    disabled={blocked || !canConnect}
                                                                    onClick={() =>
                                                                        run(async () => {
                                                                            const result = session.parse(
                                                                                await action('connection', {
                                                                                    operation: 'begin',
                                                                                    provider: p.name
                                                                                })
                                                                            )
                                                                            fail(false)
                                                                            const url = await toDataURL(
                                                                                result.authorizationUrl,
                                                                                { width: 320 }
                                                                            )
                                                                            show({ ...result, url, provider: p.name })
                                                                            dirty(true)
                                                                        })
                                                                    }
                                                                >
                                                                    <QrCode />
                                                                    {t('connectViaQr')}
                                                                </Button>
                                                            ))}
                                                        {disconnect === p.name && (
                                                            <>
                                                                <Button
                                                                    variant="destructive"
                                                                    onClick={() =>
                                                                        run(async () => {
                                                                            await action('connection', {
                                                                                operation: 'disconnect',
                                                                                provider: p.name
                                                                            })
                                                                            await refresh()
                                                                        })
                                                                    }
                                                                >
                                                                    {t('disconnectNow')}
                                                                </Button>
                                                                <Button variant="outline" onClick={() => confirm('')}>
                                                                    {t('cancel')}
                                                                </Button>
                                                            </>
                                                        )}
                                                    </>
                                                ) : (
                                                    <>
                                                        <Button
                                                            variant="outline"
                                                            onClick={() => {
                                                                set({
                                                                    ...p,
                                                                    title: p.title || local(p.label, p.name),
                                                                    enabled: !p.exists || p.enabled
                                                                })
                                                                dirty(true)
                                                            }}
                                                        >
                                                            <Settings2 />
                                                            {t('configure')}
                                                        </Button>
                                                        {p.exists && (
                                                            <Button
                                                                variant="ghost"
                                                                className="text-muted-foreground hover:text-destructive"
                                                                onClick={() =>
                                                                    commit({ kind: 'remove-trigger', provider: p.name })
                                                                }
                                                            >
                                                                <Trash2 />
                                                                {t('removeFromDraft')}
                                                            </Button>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>
                        </Group>
                    )
            )}
            <div className="grid justify-items-start gap-4 border-t pt-5">
                <Hint>{t('triggerHint')}</Hint>
                {canConnect && (
                    <Button variant="outline" onClick={() => open('integration')}>
                        <Plus />
                        {t('createIntegration')}
                    </Button>
                )}
            </div>
        </>
    )
}
