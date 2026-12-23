import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { request } from '@xpert-ai/plugin-sdk/remote-component'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    Badge,
    Button,
    Input,
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
    Textarea,
    Skeleton
} from '@xpert-ai/shadcn-ui'
import {
    BookOpen,
    Code,
    Copy,
    Download,
    ExternalLink,
    FileCode2,
    Globe,
    KeyRound,
    Link,
    MessageCircle,
    PanelTop,
    Plus,
    QrCode,
    Save,
    Server,
    Trash2,
    Upload
} from '@/icons/hugeicons'
import QRCode from 'qrcode'
import { z } from 'zod'
import { load } from './model'
import { Locale, useText } from './i18n'
import { Choice, Empty, Field, Group, Hint, Pending, Toggle } from './ui'

const common = z.object({
    revision: z.string(),
    name: z.string(),
    title: z.string(),
    slug: z.string().nullish(),
    published: z.boolean()
})
const web = common.extend({
    enabled: z.boolean(),
    public: z.boolean(),
    dingtalk: z.object({ enabled: z.boolean(), integrationId: z.string().nullable() }),
    bindings: z.array(z.object({ id: z.string(), label: z.string() }))
})
const api = common.extend({ enabled: z.boolean(), canManageKeys: z.boolean() })
const keys = z.object({
    keys: z.array(
        z.object({
            id: z.string(),
            suffix: z.string().max(4),
            createdAt: z.string().nullish(),
            lastUsedAt: z.string().nullish(),
            expired: z.boolean()
        })
    )
})
const status = z.object({ data: z.unknown(), webUrl: z.string().url(), apiUrl: z.string().url() })
const receipt = z.object({
    saved: z.literal(true).optional(),
    id: z.string().optional(),
    canceled: z.boolean().optional(),
    code: z.string().optional()
})
type Section = 'web' | 'api' | 'advanced'
type Act = (payload: object, message?: string, reload?: boolean) => void
type Confirm = { title: string; description: string; label: string; apply: () => void; destructive?: boolean }

function call(input: object) {
    // Only the signed-in host may execute a protected action or receive its local side effect.
    const payload = 'op' in input && input.op === 'copy' && 'text' in input ? { clipboard: input.text } : { input }
    return request('invokeClientCommand', { commandKey: 'workbench.host.action', payload })
}

function ConfirmAction({
    title,
    description,
    label,
    apply,
    destructive,
    children,
    disabled
}: Confirm & { children: ReactNode; disabled?: boolean }) {
    const { t } = useText()
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button variant="outline" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
                {children}
            </Button>
            <AlertDialog open={open} onOpenChange={setOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{title}</AlertDialogTitle>
                        <AlertDialogDescription>{description}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                        <AlertDialogAction variant={destructive ? 'destructive' : 'default'} onClick={apply}>
                            {label}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}

function Address({ url, title, act, qr = false }: { url: string; title: string; act: Act; qr?: boolean }) {
    const { t } = useText()
    const [show, toggle] = useState(false)
    const [src, set] = useState('')
    useEffect(() => {
        let alive = true
        if (show)
            void QRCode.toDataURL(url, { width: 256, margin: 3 })
                .then((value) => alive && set(value))
                .catch(() => alive && set(''))
        return () => {
            alive = false
        }
    }, [show, url])
    return (
        <Field title={title}>
            <div className="flex min-w-0 items-center gap-1 rounded-lg border bg-muted/35 px-2 py-1">
                <Input
                    aria-label={title}
                    readOnly
                    value={url}
                    onFocus={(e) => e.currentTarget.select()}
                    className="h-8 min-w-0 flex-1 truncate border-0 bg-transparent px-1 py-1 font-mono text-xs shadow-none focus-visible:ring-1"
                />
                {qr && (
                    <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('mg.qr')}
                        title={t('mg.qr')}
                        aria-expanded={show}
                        onClick={() => toggle(!show)}
                    >
                        <QrCode />
                    </Button>
                )}
                <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('mg.copyLink')}
                    title={t('mg.copyLink')}
                    onClick={() => act({ op: 'copy', text: url }, t('mg.copied'))}
                >
                    <Copy />
                </Button>
            </div>
            {show && src && <img src={src} alt={t('mg.qr')} className="mx-auto size-44 rounded-lg border" />}
        </Field>
    )
}
function WebPage({
    data,
    webUrl,
    act,
    mark
}: {
    data: z.infer<typeof web>
    webUrl: string
    act: Act
    mark: (value: boolean) => void
}) {
    const { t } = useText()
    const initial = { enabled: data.enabled, public: data.public, dingtalk: data.dingtalk }
    const [form, set] = useState(initial)
    const [embed, show] = useState<'' | 'iframe' | 'script'>('')
    const dirty = JSON.stringify(form) !== JSON.stringify(initial)
    const valid = !form.dingtalk.enabled || data.bindings.some((i) => i.id === form.dingtalk.integrationId)
    function change(value: Partial<typeof form>) {
        const next = { ...form, ...value }
        set(next)
        mark(JSON.stringify(next) !== JSON.stringify(initial))
    }
    const slug = encodeURIComponent(data.slug ?? '').replaceAll("'", '%27')
    const url = webUrl + '/x-chatkit/x/' + slug
    const snippets = {
        iframe:
            '<iframe src="' +
            url +
            '" style="width:100%;height:100%;min-height:700px;border:0" allow="microphone"></iframe>',
        script:
            '<script>window.xpertConfig = ' +
            JSON.stringify({ token: data.slug, baseUrl: webUrl }).replaceAll('<', '\\u003c') +
            '</script>\n<script src="' +
            webUrl +
            '/assets/embed.min.js" id="' +
            slug +
            '" defer></script>'
    }
    return (
        <>
            <Group title={t('mg.access')} icon={Globe}>
                {!data.published && <Hint>{t('mg.unpublished')}</Hint>}
                <Toggle
                    title={t('mg.enableWeb')}
                    value={form.enabled}
                    disabled={!data.published && !data.enabled}
                    set={(enabled) => change({ enabled })}
                />
                <Toggle
                    title={t('mg.public')}
                    hint={t('mg.publicHint')}
                    value={form.public}
                    set={(value) => change({ public: value })}
                />
                <Toggle
                    title={t('mg.ding')}
                    value={form.dingtalk.enabled}
                    set={(enabled) => change({ dingtalk: { ...form.dingtalk, enabled } })}
                    hint={t('mg.dingHint')}
                />
                {form.dingtalk.enabled && (
                    <Choice
                        title={t('mg.binding')}
                        value={form.dingtalk.integrationId}
                        options={data.bindings.map((b) => [b.id, b.label])}
                        set={(id) => change({ dingtalk: { enabled: true, integrationId: id } })}
                        description={!valid ? t('mg.chooseBinding') : undefined}
                    />
                )}
                <div className="flex flex-wrap items-center justify-end gap-2">
                    {dirty && (
                        <Button size="sm" variant="ghost" onClick={() => change(initial)}>
                            {t('cancel')}
                        </Button>
                    )}
                    <Button
                        size="sm"
                        data-save-editor=""
                        disabled={!dirty || !valid}
                        onClick={() => act({ op: 'web', revision: data.revision, ...form }, t('mg.applied'), true)}
                    >
                        <Save />
                        {t('mg.apply')}
                    </Button>
                </div>
            </Group>
            {data.enabled && data.published && data.slug && (
                <Group title={t('mg.links')} icon={Link}>
                    <Address title={data.public ? t('mg.publicLink') : t('mg.signInLink')} url={url} act={act} qr />
                    {data.dingtalk.enabled && (
                        <Address
                            title={t('mg.dingLink')}
                            url={webUrl + '/x-chatkit/h5/dingtalk/' + slug}
                            act={act}
                            qr
                        />
                    )}
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => act({ op: 'preview' })}>
                            <ExternalLink />
                            {t('mg.preview')}
                        </Button>
                        <Button
                            size="sm"
                            variant="outline"
                            aria-expanded={!!embed}
                            onClick={() => show(embed ? '' : 'iframe')}
                        >
                            <Code />
                            {t('mg.embed')}
                        </Button>
                    </div>
                    {embed && (
                        <Tabs
                            value={embed}
                            onValueChange={(value) => {
                                if (value === 'iframe' || value === 'script') show(value)
                            }}
                            className="min-w-0 gap-3"
                        >
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                <span className="text-sm font-medium">{t('mg.embedMode')}</span>
                                <TabsList aria-label={t('mg.embedMode')} className="max-w-full">
                                    <TabsTrigger value="iframe" className="gap-1.5 px-3">
                                        <PanelTop /> iframe
                                    </TabsTrigger>
                                    <TabsTrigger value="script" className="gap-1.5 px-3">
                                        <MessageCircle /> {t('mg.widget')}
                                    </TabsTrigger>
                                </TabsList>
                                <Button
                                    className="ml-auto"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => act({ op: 'copy', text: snippets[embed] }, t('mg.copied'))}
                                >
                                    <Copy />
                                    {t('mg.copyCode')}
                                </Button>
                            </div>
                            {Object.entries(snippets).map(([mode, snippet]) => (
                                <TabsContent key={mode} value={mode} className="min-w-0">
                                    <Textarea
                                        aria-label={t('mg.embed')}
                                        className="min-h-28 font-mono text-xs"
                                        readOnly
                                        value={snippet}
                                    />
                                </TabsContent>
                            ))}
                        </Tabs>
                    )}
                </Group>
            )}
        </>
    )
}

function KeyList({ act }: { act: Act }) {
    const { t } = useText()
    const locale = useContext(Locale)
    const [list, set] = useState<z.infer<typeof keys>['keys']>()
    const [failed, fail] = useState(false)
    const [retry, bump] = useState(0)
    useEffect(() => {
        let alive = true
        fail(false)
        void call({ op: 'keys' })
            .then((raw) => keys.parse(raw))
            .then((data) => alive && set(data.keys))
            .catch(() => alive && fail(true))
        return () => {
            alive = false
        }
    }, [retry])
    return (
        <Group
            title={t('mg.keys')}
            icon={KeyRound}
            action={
                list && (
                    <ConfirmAction
                        title={t('mg.issue')}
                        description={t('mg.issueHint')}
                        label={t('mg.issue')}
                        apply={() => act({ op: 'issue' }, t('mg.issued'), true)}
                    >
                        <Plus />
                        {t('mg.issue')}
                    </ConfirmAction>
                )
            }
        >
            {failed ? (
                <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-muted-foreground"
                >
                    <span className="min-w-0 flex-1">{t('mg.keysUnavailable')}</span>
                    <Button size="sm" variant="outline" onClick={() => bump((n) => n + 1)}>
                        {t('retry')}
                    </Button>
                </div>
            ) : (
                !list && <Skeleton className="h-12 w-full" />
            )}
            {list?.length === 0 && <Empty icon={KeyRound}>{t('mg.noKeys')}</Empty>}
            {list && list.length > 0 && (
                <div className="divide-y">
                    {list.map((item) => (
                        <div key={item.id} className="flex flex-wrap items-center gap-2 py-3 first:pt-0">
                            <div className="mr-auto grid gap-1">
                                <span className="font-mono text-sm">
                                    ••••••••{item.suffix}{' '}
                                    {item.expired && <Badge variant="secondary">{t('mg.expired')}</Badge>}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                    {item.createdAt &&
                                        t('mg.created') + ' ' + new Date(item.createdAt).toLocaleDateString(locale)}
                                    {item.lastUsedAt &&
                                        ' · ' +
                                            t('mg.used') +
                                            ' ' +
                                            new Date(item.lastUsedAt).toLocaleDateString(locale)}
                                </span>
                            </div>
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={item.expired}
                                onClick={() => act({ op: 'copyKey', id: item.id }, t('mg.copied'))}
                            >
                                <Copy />
                                {t('mg.copyKey')}
                            </Button>
                            <ConfirmAction
                                title={t('mg.revoke') + ' · ••••' + item.suffix}
                                description={t('mg.revokeHint')}
                                label={t('mg.revoke')}
                                destructive
                                apply={() => act({ op: 'revoke', id: item.id }, t('mg.revoked'), true)}
                            >
                                <Trash2 />
                                {t('mg.revoke')}
                            </ConfirmAction>
                        </div>
                    ))}
                </div>
            )}
        </Group>
    )
}

function ApiPage({ data, apiUrl, act }: { data: z.infer<typeof api>; apiUrl: string; act: Act }) {
    const { t } = useText()
    const locale = useContext(Locale)
    const label = data.enabled ? t('mg.disable') : t('mg.enable')
    return (
        <>
            <Group
                title={t('mg.endpoint')}
                icon={Server}
                action={
                    <ConfirmAction
                        title={label}
                        description={data.enabled ? t('mg.disableHint') : t('mg.enableHint')}
                        destructive={data.enabled}
                        label={t('confirm')}
                        apply={() =>
                            act({ op: 'api', enabled: !data.enabled, revision: data.revision }, t('mg.applied'), true)
                        }
                    >
                        {label}
                    </ConfirmAction>
                }
            >
                {!data.published && <Hint>{t('mg.unpublished')}</Hint>}
                <Address url={apiUrl} title={t('mg.baseUrl')} act={act} />
                <Button
                    className="justify-self-start"
                    variant="outline"
                    size="sm"
                    onClick={() => act({ op: 'docs', chinese: locale.toLowerCase().startsWith('zh') })}
                >
                    <BookOpen />
                    {t('mg.docs')}
                    <ExternalLink />
                </Button>
            </Group>
            {data.canManageKeys ? <KeyList act={act} /> : <Hint>{t('mg.restricted')}</Hint>}
        </>
    )
}

function Advanced({ data, act }: { data: z.infer<typeof common>; act: Act }) {
    const { t } = useText()
    const [name, setName] = useState('')
    const [title, setTitle] = useState((data.title + ' ' + t('flow.copySuffix')).slice(0, 100))
    const [file, setFile] = useState<File>()
    const [problem, fail] = useState('')
    const fileInput = useRef<HTMLInputElement>(null)
    const valid = !!name.trim() && name.trim() !== data.name && !!title.trim()
    return (
        <>
            <Group title={t('mg.duplicate')} icon={Copy}>
                <p className="text-sm text-muted-foreground">{t('mg.duplicateHint')}</p>
                <div className="grid gap-3 @lg:grid-cols-2">
                    <Field title={t('mg.name')}>
                        <Input
                            aria-label={t('mg.name')}
                            value={name}
                            maxLength={100}
                            placeholder={data.name + '-copy'}
                            onChange={(e) => setName(e.target.value)}
                        />
                    </Field>
                    <Field title={t('mg.title')}>
                        <Input
                            aria-label={t('mg.title')}
                            value={title}
                            maxLength={100}
                            onChange={(e) => setTitle(e.target.value)}
                        />
                    </Field>
                </div>
                <div>
                    <ConfirmAction
                        disabled={!valid}
                        title={t('mg.duplicate')}
                        description={t('mg.duplicateHint') + ' · ' + title}
                        label={t('confirm')}
                        apply={() =>
                            act(
                                { op: 'duplicate', revision: data.revision, name: name.trim(), title: title.trim() },
                                t('mg.duplicated'),
                                true
                            )
                        }
                    >
                        <Copy />
                        {t('mg.duplicate')}
                    </ConfirmAction>
                </div>
            </Group>
            <Group title={t('mg.export')} icon={Download}>
                <div className="flex flex-wrap gap-2">
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => act({ op: 'export', draft: true }, t('mg.exported'))}
                    >
                        <Download />
                        {t('mg.draft')}
                    </Button>
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={!data.published}
                        onClick={() => act({ op: 'export', draft: false }, t('mg.exported'))}
                    >
                        <Download />
                        {t('mg.published')}
                    </Button>
                </div>
            </Group>
            <Group title={t('mg.import')} icon={FileCode2}>
                <p className="text-sm text-muted-foreground">{t('mg.importHint')}</p>
                <input
                    ref={fileInput}
                    hidden
                    type="file"
                    accept=".yml,.yaml"
                    onChange={(event) => {
                        const selected = event.target.files?.[0]
                        event.target.value = ''
                        const ok =
                            selected &&
                            /\.ya?ml$/i.test(selected.name) &&
                            selected.size > 0 &&
                            selected.size <= 2 * 1024 * 1024
                        setFile(ok ? selected : undefined)
                        fail(ok ? '' : t('mg.fileError'))
                    }}
                />
                <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                        <Upload />
                        {t('mg.select')}
                    </Button>
                    {file && (
                        <>
                            <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
                            <ConfirmAction
                                title={t('mg.overwrite')}
                                description={file.name + ' · ' + t('mg.importHint')}
                                label={t('mg.overwrite')}
                                destructive
                                apply={() =>
                                    act({ op: 'import', file, revision: data.revision }, t('mg.imported'), true)
                                }
                            >
                                {t('mg.import')}
                            </ConfirmAction>
                        </>
                    )}
                </div>
                {problem && (
                    <p role="alert" className="text-destructive">
                        {problem}
                    </p>
                )}
            </Group>
        </>
    )
}

export function Management({
    section,
    run,
    refresh,
    announce,
    mark
}: {
    section: Section
    run: (operation: () => Promise<void>) => Promise<void>
    refresh: () => Promise<void>
    announce: (text: string) => void
    mark: (dirty: boolean) => void
}) {
    const { t } = useText()
    const [data, set] = useState<z.infer<typeof status>>()
    const [failed, fail] = useState(false)
    const [retry, bump] = useState(0)
    useEffect(() => {
        let active = true
        fail(false)
        void load('management', status, { section })
            .then((result) => {
                const schema = section === 'web' ? web : section === 'api' ? api : common
                schema.parse(result.data)
                if (active) set(result)
            })
            .catch(() => active && fail(true))
        return () => {
            active = false
        }
    }, [section, retry])
    const act: Act = (payload, message, reload) =>
        void run(async () => {
            if ('file' in payload && payload.file instanceof File) {
                const { file, ...rest } = payload
                payload = { ...rest, content: await file.text() }
            }
            const result = receipt.parse(await call(payload))
            if (result.canceled) return
            if (!result.saved && !result.id) {
                if (
                    result.code === 'invalid' &&
                    'op' in payload &&
                    (payload.op === 'import' || payload.op === 'duplicate')
                )
                    throw Error('invalid-' + payload.op)
                throw Error(result.code ?? 'failed')
            }
            if (reload) await refresh()
            if (message) announce(message)
        })
    if (!data) return <Pending state={{ loading: !failed, error: failed, retry: () => bump((n) => n + 1) }} />
    if (section === 'web')
        return <WebPage data={web.parse(data.data)} webUrl={data.webUrl.replace(/\/+$/, '')} act={act} mark={mark} />
    if (section === 'api') return <ApiPage data={api.parse(data.data)} apiUrl={data.apiUrl} act={act} />
    return <Advanced data={common.parse(data.data)} act={act} />
}
