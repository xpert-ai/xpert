import { useEffect, useState } from 'react'
import { z } from 'zod/v3'
import { ArrowLeft, Check, Plus, Search, Users, X } from '@/icons/hugeicons'
import { Button, Checkbox, Input, Switch } from '@xpert-ai/shadcn-ui'
import {
    directoryEntry,
    ruleSchema,
    typeKey,
    type DirectoryEntry,
    type OutboxRule,
    type Destination,
    type OutboxAction
} from '../../../agent-outbox/rules.schema'
import { act, data, OutboxVersionConflict, preview, revision, useCopy, type Channels, type Entry } from './model'

const initial: OutboxRule = {
    name: '',
    description: '',
    notice: '',
    allowProjects: false,
    content: 'notice',
    triggers: [],
    recipients: [],
    perHour: 10,
    maxRecipients: 50
}
type Picker = 'triggers' | 'recipients'
type Props = { item?: Entry; channels: Channels; close: (message?: string) => void; duplicate: boolean }
const identity = (d: Destination) => (d.kind === 'self' ? 'self' : d.kind + '-' + d.id)

export function RuleEditor({ item, close, channels, duplicate }: Props) {
    const { t, date, status, channel } = useCopy()
    const saved = duplicate ? undefined : item
    const [key, setKey] = useState(saved?.key ?? '')
    const [rule, setRule] = useState<OutboxRule>(
        duplicate && item ? { ...item.rule, triggers: [], recipients: [] } : (item?.rule ?? initial)
    )
    const [lookup, setLookup] = useState<DirectoryEntry[]>(item?.choices ?? [])
    const [picker, setPicker] = useState<Picker>()
    const [term, setTerm] = useState('')
    const [results, setResults] = useState<DirectoryEntry[]>()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [confirm, setConfirm] = useState<OutboxAction>()
    const [check, setCheck] = useState<z.infer<typeof preview>>()
    const [history, setHistory] = useState<z.infer<typeof revision>[]>()
    const locked = saved?.state === 'archived'
    const dirty = JSON.stringify(saved?.rule) !== JSON.stringify(rule)
    const patch = (value: Partial<OutboxRule>) => {
        setRule({ ...rule, ...value })
        setCheck(undefined)
        setError('')
    }
    const reset = () => {
        setCheck(undefined)
        setConfirm(undefined)
    }
    const name = (target: Destination) =>
        target.kind === 'self'
            ? t('当前执行人', 'Current user')
            : (lookup.find((r) => identity(r) === identity(target))?.name ?? t('已失效', 'Unavailable')) +
              ' · ' +
              (target.kind === 'group' ? t('用户组', 'Group') : t('用户', 'User'))
    useEffect(() => {
        if (!picker) return
        let active = true
        setResults(undefined)
        const timer = setTimeout(
            () =>
                void data(z.object({ items: z.array(directoryEntry) }), 'directory', { search: term })
                    .then((r) => {
                        if (active) setResults(r.items)
                    })
                    .catch(() => {
                        if (active)
                            setError(
                                t('无法读取通讯录，请重新打开选择器。', 'Directory unavailable. Reopen the picker.')
                            )
                    }),
            180
        )
        return () => {
            active = false
            clearTimeout(timer)
        }
    }, [picker, term])
    function toggle(raw: Destination) {
        const target: Destination = raw.kind === 'self' ? raw : { kind: raw.kind, id: raw.id }
        const id = identity(target)
        if (target.kind !== 'self' && !lookup.some((o) => identity(o) === id)) {
            const choice = results?.find((o) => identity(o) === id)
            if (choice) setLookup((prev) => [...prev, choice])
        }
        if (picker === 'triggers' && target.kind !== 'self') {
            const filtered = rule.triggers.filter((o) => identity(o) !== id)
            patch({ triggers: filtered.length === rule.triggers.length ? [...filtered, target] : filtered })
        } else {
            const filtered = rule.recipients.filter((o) => identity(o.target) !== id)
            patch({
                recipients:
                    filtered.length === rule.recipients.length ? [...filtered, { target, channels: null }] : filtered
            })
        }
    }
    function choose(which: Picker) {
        const options = which === 'triggers' ? rule.triggers : rule.recipients.map((r) => r.target)
        return (
            <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-medium">
                        {which === 'triggers' ? t('谁能触发', 'Allowed senders') : t('收件对象', 'Recipients')}
                    </h3>
                    <Button
                        size="sm"
                        variant="outline"
                        type="button"
                        onClick={() => {
                            setTerm('')
                            setPicker(picker === which ? undefined : which)
                        }}
                    >
                        {picker === which ? <Check /> : <Plus />}
                        {picker === which
                            ? t('完成', 'Done')
                            : which === 'triggers'
                              ? t('添加触发人', 'Add sender')
                              : t('添加收件人', 'Add recipient')}
                    </Button>
                </div>
                {picker === which && (
                    <div className="space-y-2 rounded-md border bg-muted/25 p-2">
                        <div className="flex items-center gap-2">
                            <Search className="size-4 text-muted-foreground" />
                            <Input
                                autoFocus
                                aria-label={t('搜索成员或用户组', 'Find a member or group')}
                                placeholder={t('搜索成员或用户组', 'Find a member or group')}
                                value={term}
                                onChange={(e) => setTerm(e.target.value)}
                            />
                        </div>
                        <div className="max-h-48 overflow-y-auto">
                            {!results && <p role="status">{t('加载中…', 'Loading…')}</p>}
                            {results?.length === 0 && <p>{t('没有匹配结果', 'No matches')}</p>}
                            {results &&
                                [
                                    ...(which === 'recipients' && !term ? [{ kind: 'self' as const }] : []),
                                    ...results
                                ].map((target) => (
                                    <button
                                        type="button"
                                        key={identity(target)}
                                        aria-pressed={options.some((o) => identity(o) === identity(target))}
                                        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-accent aria-pressed:bg-accent"
                                        onClick={() => toggle(target)}
                                    >
                                        <span className="min-w-0 flex-1 break-words">
                                            {target.kind === 'self' ? name(target) : target.name}
                                        </span>
                                        {target.kind === 'group' && <Users className="size-4" />}
                                        {target.kind !== 'self' && (
                                            <small className="text-muted-foreground">{target.id.slice(0, 8)}</small>
                                        )}
                                        {options.some((o) => identity(o) === identity(target)) && (
                                            <Check className="size-4" />
                                        )}
                                    </button>
                                ))}
                        </div>
                    </div>
                )}
                {!options.length && (
                    <p className="text-sm text-muted-foreground">
                        {which === 'triggers'
                            ? t('请选择获准触发通知的成员或用户组。', 'Choose who may trigger this notification.')
                            : t('可添加组织成员、用户组或当前执行人。', 'Add members, groups or the current user.')}
                    </p>
                )}
                {options.map((target, i) => (
                    <div className="border-b py-2" key={identity(target)}>
                        <div className="flex items-center justify-between gap-2">
                            <span className="break-all">{name(target)}</span>
                            <Button
                                size="icon"
                                variant="ghost"
                                type="button"
                                aria-label={t('移除 ', 'Remove ') + name(target)}
                                onClick={() => {
                                    if (which === 'triggers')
                                        patch({ triggers: rule.triggers.filter((_, index) => index !== i) })
                                    else patch({ recipients: rule.recipients.filter((_, index) => index !== i) })
                                }}
                            >
                                <X />
                            </Button>
                        </div>
                        {which === 'recipients' && (
                            <div className="flex flex-wrap gap-2 text-xs">
                                {[
                                    '*',
                                    'in_app',
                                    ...new Set(
                                        [
                                            ...channels.map((c) => c.channel),
                                            ...(rule.recipients[i].channels ?? [])
                                        ].filter((c) => c !== 'in_app')
                                    )
                                ].map((c) => {
                                    const chosen = rule.recipients[i].channels
                                    const selected = c === '*' ? chosen === null : !!chosen?.includes(c)
                                    const off =
                                        c !== '*' &&
                                        c !== 'in_app' &&
                                        !channels.some((x) => x.channel === c && x.available)
                                    return (
                                        <button
                                            type="button"
                                            className="rounded-md border px-2 py-1.5 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary disabled:opacity-50"
                                            key={c}
                                            disabled={off && !selected}
                                            aria-pressed={selected}
                                            onClick={() => {
                                                const next =
                                                    c === '*'
                                                        ? null
                                                        : selected
                                                          ? chosen?.filter((k) => k !== c)
                                                          : [...(chosen ?? []), c]
                                                patch({
                                                    recipients: rule.recipients.map((r, index) =>
                                                        index === i
                                                            ? { target, channels: next?.length ? next : null }
                                                            : r
                                                    )
                                                })
                                            }}
                                        >
                                            {c === '*' ? t('个人偏好', 'Personal preferences') : channel(channels, c)}
                                            {off ? t('（不可用）', ' (unavailable)') : ''}
                                        </button>
                                    )
                                })}
                            </div>
                        )}
                    </div>
                ))}
            </div>
        )
    }
    async function execute(action: OutboxAction) {
        if (busy) return
        setBusy(true)
        setError('')
        try {
            if (!typeKey.safeParse(key).success) {
                setError(
                    t(
                        '标识必须以小写字母开头，仅含小写字母、数字或下划线，最多 48 位。self 为保留标识。',
                        'Use a lowercase initial and at most 48 lowercase letters, digits or underscores. The key self is reserved.'
                    )
                )
                return
            }
            if (['save', 'preview', 'publish'].includes(action) && !ruleSchema.safeParse(rule).success) {
                setError(t('请检查必填文字及人数和频率限制。', 'Check required text, recipient and rate limits.'))
                return
            }
            if (action === 'preview' && (!rule.triggers.length || !rule.recipients.length)) {
                setError(t('发布前请添加触发人和收件人。', 'Add both senders and recipients before publishing.'))
                return
            }
            const input = {
                key,
                version: saved?.version ?? 0,
                ...(['save', 'preview', 'publish'].includes(action) ? { rule } : {})
            }
            const result = await act(action, input)
            if (action === 'preview') {
                setCheck(preview.parse(result))
                setConfirm('publish')
                return
            }
            close(
                action === 'test'
                    ? t('测试已排队，仅发给你本人。', 'Test queued for your account only.')
                    : status(action)
            )
        } catch (error) {
            if (error instanceof OutboxVersionConflict) {
                reset()
                setError(
                    saved
                        ? t(
                              '版本冲突：该类型已被修改，本次操作未生效。请保留你的修改，返回列表刷新后重新编辑。',
                              'Version conflict. This type has changed. Your changes were not applied. Copy your edits, then return to the list and refresh before editing again.'
                          )
                        : t(
                              '类型标识已被占用。请换一个标识，或返回列表刷新后编辑已有类型。',
                              'This type key is already in use. Choose a new key or refresh the list and edit the existing type.'
                          )
                )
                return
            }
            setError(
                t(
                    '未能确认操作结果。请核对对象、权限及版本，刷新后查看记录。',
                    'Could not confirm the result. Check the audience, permissions and version. Refresh before trying again.'
                )
            )
        } finally {
            setBusy(false)
        }
    }
    const describeChannels = (row: OutboxRule['recipients'][number]) =>
        row.channels?.map((c) => channel(channels, c)).join(', ') ?? t('个人偏好', 'Personal preferences')
    const review = confirm === 'publish' && check
    return (
        <main className="mx-auto flex h-full max-w-3xl flex-col text-sm">
            <div className="flex items-center gap-3 border-b px-4 py-3">
                <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('返回', 'Back')}
                    onClick={() => (confirm ? reset() : close())}
                >
                    <ArrowLeft />
                </Button>
                <h2 className="min-w-0 flex-1 truncate text-base font-semibold">
                    {confirm
                        ? t('确认操作', 'Review changes')
                        : (saved?.rule.name ?? t('新建通知类型', 'New notification type'))}
                </h2>
                {saved && (
                    <span className="text-muted-foreground">
                        v{saved.version} · {status(saved.state)}
                    </span>
                )}
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-6">
                {confirm ? (
                    <div className="space-y-5 pt-5">
                        <h3 className="break-all text-lg font-medium">{rule.name}</h3>
                        {(confirm === 'disable' || confirm === 'archive') && (
                            <p>
                                {t('将取消的待发项', 'Pending deliveries to cancel')} · {saved?.pending ?? 0}
                            </p>
                        )}
                        {review ? (
                            <>
                                <p>
                                    {t('预计收件人数', 'Expected recipients')} <strong>{review.recipients}</strong> ·{' '}
                                    {t('将取消的待发项', 'Pending deliveries to cancel')}{' '}
                                    <strong>{review.pending}</strong>
                                </p>
                                {review.overlap > 0 && (
                                    <p>
                                        {review.overlap}
                                        {t(
                                            ' 人命中多条规则，已按人和渠道去重。',
                                            ' people matched multiple rules. Each receives at most one copy per channel.'
                                        )}
                                    </p>
                                )}
                                <p>
                                    {t(
                                        '实际收件人和渠道会在每次发送时重新核验。',
                                        'Recipients and channels are checked again at send time.'
                                    )}
                                </p>
                                <div className="border-l-2 border-primary pl-4">
                                    <p className="text-muted-foreground">{t('安全提示预览', 'Safe notice preview')}</p>
                                    <p className="break-words py-2">{review.notice}</p>
                                </div>
                                <p>
                                    {t('触发人', 'Senders')} · {rule.triggers.map(name).join(', ')}
                                </p>
                                <div className="space-y-2">
                                    <h4 className="font-medium">{t('收件范围与渠道', 'Recipients and channels')}</h4>
                                    {rule.recipients.map((r) => {
                                        const previous = review.previous?.recipients.find(
                                            (p) => identity(p.target) === identity(r.target)
                                        )
                                        return (
                                            <p className="break-words" key={identity(r.target)}>
                                                {!previous && <strong>{t('新增 · ', 'New · ')}</strong>}
                                                {name(r.target)} ·{' '}
                                                {previous && describeChannels(previous) !== describeChannels(r) && (
                                                    <span className="text-muted-foreground">
                                                        {describeChannels(previous)} →{' '}
                                                    </span>
                                                )}
                                                {describeChannels(r)}
                                            </p>
                                        )
                                    })}
                                    {review.previous?.recipients
                                        .filter(
                                            (r) =>
                                                !rule.recipients.some((n) => identity(n.target) === identity(r.target))
                                        )
                                        .map((r) => (
                                            <p className="break-words text-muted-foreground" key={identity(r.target)}>
                                                {t('移除 · ', 'Remove · ')}
                                                {name(r.target)}
                                            </p>
                                        ))}
                                </div>
                                <p>
                                    {rule.content === 'authorized'
                                        ? t(
                                              '可读取来源的收件人能看到生成的正文。',
                                              'Recipients with source access may see generated text.'
                                          )
                                        : t('其他成员只收到安全提示。', 'Other members receive the safe notice only.')}
                                </p>
                                <p className="text-muted-foreground">
                                    {rule.allowProjects
                                        ? t('允许项目会话', 'Project conversations allowed')
                                        : t('仅限非项目会话', 'Outside projects only')}{' '}
                                    · {rule.maxRecipients}
                                    {t(' 人/次', ' recipients per send')} · {rule.perHour}
                                    {t(' 次/小时', ' sends per hour')}
                                </p>
                            </>
                        ) : (
                            <p>
                                {confirm === 'archive'
                                    ? t(
                                          '归档后不能恢复此标识，并将取消尚未开始的投递。',
                                          'Archiving retires this key permanently and cancels unstarted deliveries.'
                                      )
                                    : confirm === 'test'
                                      ? t(
                                            '只向你本人的站内通知发送一条不含业务数据的样例。',
                                            'Send one sample without business data to your own in-app notifications.'
                                        )
                                      : t(
                                            '停用将取消还未开始的投递。',
                                            'Disabling cancels deliveries that have not started.'
                                        )}
                            </p>
                        )}
                    </div>
                ) : (
                    <>
                        <fieldset disabled={busy || locked} className="min-w-0 divide-y">
                            <div className="grid gap-4 py-5 sm:grid-cols-2">
                                <label className="space-y-1.5">
                                    {t('类型名称', 'Name')}
                                    <Input
                                        maxLength={60}
                                        value={rule.name}
                                        onChange={(e) => patch({ name: e.target.value })}
                                        placeholder={t('采购订单逾期', 'Late purchase order')}
                                    />
                                </label>
                                <label className="space-y-1.5">
                                    {t('类型标识', 'Type key')}
                                    <Input
                                        disabled={!!saved}
                                        maxLength={48}
                                        value={key}
                                        onChange={(e) => setKey(e.target.value)}
                                        placeholder="order_overdue"
                                    />
                                </label>
                                <label className="space-y-1.5 sm:col-span-2">
                                    {t('何时发送（Assistant 可见）', 'When to send (visible to the Assistant)')}
                                    <Input
                                        maxLength={240}
                                        value={rule.description}
                                        onChange={(e) => patch({ description: e.target.value })}
                                        placeholder={t(
                                            '确认超过承诺交期且仍未交付时发送',
                                            'When a confirmed delivery date has passed'
                                        )}
                                    />
                                </label>
                                <p className="text-muted-foreground sm:col-span-2">
                                    {t(
                                        '名称和说明中请勿填写人员名单、账号或密钥。',
                                        'Keep names, account details and secrets out of the model description.'
                                    )}
                                </p>
                            </div>
                            <div className="py-5">{choose('triggers')}</div>
                            <div className="space-y-3 py-5">
                                {choose('recipients')}
                                <p className="text-muted-foreground">
                                    {t(
                                        '渠道只限定可选范围。用户关闭的渠道始终不会投递。',
                                        'Channel limits always respect personal opt-outs.'
                                    )}
                                </p>
                            </div>
                            <div className="space-y-4 py-5">
                                <label className="block space-y-1.5">
                                    {t('安全提示', 'Safe notice')}
                                    <Input
                                        maxLength={140}
                                        value={rule.notice}
                                        onChange={(e) => patch({ notice: e.target.value })}
                                        placeholder={t(
                                            '有订单需要核对，请进入采购工作台。',
                                            'Check the procurement dashboard for new items.'
                                        )}
                                    />
                                </label>
                                <p className="text-muted-foreground">
                                    {t(
                                        '这段固定文字也会发给无法查看原会话的收件人。',
                                        'This fixed text also goes to recipients without access to the original conversation.'
                                    )}
                                </p>
                                <label className="flex items-center gap-2">
                                    <Checkbox
                                        checked={rule.content === 'authorized'}
                                        onCheckedChange={(v) =>
                                            patch({ content: v === true ? 'authorized' : 'notice' })
                                        }
                                    />
                                    {t(
                                        '允许能读取来源的成员查看生成的正文',
                                        'Allow members with source access to read generated text'
                                    )}
                                </label>
                                <label className="flex items-center gap-2">
                                    <Switch
                                        checked={rule.allowProjects}
                                        onCheckedChange={(v) => patch({ allowProjects: v })}
                                    />
                                    {t('允许从项目会话触发', 'Allow sending from project conversations')}
                                </label>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <label>
                                        {t('单次人数上限（1–100）', 'Recipients per send (1–100)')}
                                        <Input
                                            type="number"
                                            min={1}
                                            max={100}
                                            value={rule.maxRecipients || ''}
                                            onChange={(e) => patch({ maxRecipients: Number(e.target.value) })}
                                        />
                                    </label>
                                    <label>
                                        {t('每小时发送次数（1–60）', 'Sends per hour (1–60)')}
                                        <Input
                                            type="number"
                                            min={1}
                                            max={60}
                                            value={rule.perHour || ''}
                                            onChange={(e) => patch({ perHour: Number(e.target.value) })}
                                        />
                                    </label>
                                </div>
                            </div>
                        </fieldset>
                        {saved && (
                            <div className="flex flex-wrap gap-2 border-t pt-4">
                                <Button
                                    variant="outline"
                                    onClick={() =>
                                        void data(z.object({ items: z.array(revision) }), 'history', { id: saved.id })
                                            .then((r) => setHistory(r.items))
                                            .catch(() => setError(t('无法读取历史', 'History unavailable')))
                                    }
                                >
                                    {t('修订记录', 'Revisions')}
                                </Button>
                                {saved.active && (
                                    <>
                                        <Button variant="outline" onClick={() => setConfirm('test')}>
                                            {t('测试发送', 'Test on myself')}
                                        </Button>
                                        <Button variant="outline" onClick={() => setConfirm('disable')}>
                                            {t('停用', 'Disable')}
                                        </Button>
                                    </>
                                )}
                                {!locked && (
                                    <Button variant="ghost" onClick={() => setConfirm('archive')}>
                                        {t('归档', 'Archive')}
                                    </Button>
                                )}
                            </div>
                        )}
                        {history?.map((h, i) => (
                            <details className="py-2" key={i}>
                                <summary className="cursor-pointer text-muted-foreground">
                                    v{h.version} · {status(h.operation)} · {date(h.createdAt)} · {h.actorId.slice(0, 8)}
                                </summary>
                                {h.snapshot && (
                                    <div className="space-y-2 break-words p-3">
                                        <p>
                                            {h.snapshot.name} · {h.snapshot.description}
                                        </p>
                                        <p>
                                            {t('安全提示', 'Safe notice')} · {h.snapshot.notice}
                                        </p>
                                        <p>
                                            {t('触发人', 'Senders')} ·{' '}
                                            {h.snapshot.triggers.map((o) => o.id.slice(0, 8)).join(', ')}
                                        </p>
                                        {h.snapshot.recipients.map((r) => (
                                            <p key={identity(r.target)}>
                                                {r.target.kind === 'self'
                                                    ? name(r.target)
                                                    : r.target.kind + ' · ' + r.target.id.slice(0, 8)}{' '}
                                                · {describeChannels(r)}
                                            </p>
                                        ))}
                                    </div>
                                )}
                            </details>
                        ))}
                    </>
                )}
            </div>
            {error && (
                <p role="alert" className="px-5 pb-3 text-destructive">
                    {error}
                </p>
            )}
            <footer className="flex flex-wrap justify-end gap-2 border-t p-3">
                <Button variant="outline" disabled={busy} onClick={() => (confirm ? reset() : close())}>
                    {t('返回', 'Back')}
                </Button>
                {confirm ? (
                    <Button disabled={busy} onClick={() => void execute(confirm)}>
                        {confirm === 'publish' ? t('确认发布', 'Publish') : t('确认', 'Confirm')}
                    </Button>
                ) : (
                    !locked && (
                        <>
                            <Button variant="outline" disabled={!dirty || busy} onClick={() => void execute('save')}>
                                {t('保存草稿', 'Save draft')}
                            </Button>
                            <Button
                                disabled={busy || dirty || !saved || saved.published === saved.version}
                                onClick={() => void execute('preview')}
                            >
                                {t('预览并发布', 'Preview and publish')}
                            </Button>
                        </>
                    )
                )}
            </footer>
        </main>
    )
}
