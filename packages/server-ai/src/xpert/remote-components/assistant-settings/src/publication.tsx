import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { XpertMarketplaceBusinessCategories, type TXpertMarketplaceBusinessCategory } from '@xpert-ai/contracts'
import { action, load, type Snapshot } from './model'
import { useText } from './i18n'
import { Choice, Field, Group, Hint, Pending } from './ui'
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
    Checkbox,
    Input,
    Label,
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
    Textarea
} from '@xpert-ai/shadcn-ui'
import { Check, CloudUpload, Lightbulb, RefreshCw, Trash2 } from '@/icons/hugeicons'

const version = z.object({
    id: z.string(),
    version: z.string().nullable().optional(),
    latest: z.boolean(),
    publishAt: z.string().nullable().optional(),
    releaseNotes: z.string().nullable().optional()
})
const publication = z.object({
    revision: z.string(),
    version: z.string().nullable(),
    latest: z.boolean(),
    hasDraft: z.boolean(),
    pending: z.boolean(),
    archived: z.boolean(),
    environmentId: z.string().nullable(),
    businessAreaId: z.string().nullable(),
    releaseNotes: z.string(),
    marketplace: z
        .object({
            summary: z.string().nullable().optional(),
            businessCategories: z.array(z.string()).default([]),
            capabilityTags: z.array(z.string()).default([])
        })
        .nullable(),
    marketplaceEnabled: z.boolean(),
    environments: z.array(z.object({ id: z.string(), name: z.string() })),
    businessAreas: z.array(
        z.object({ id: z.string(), name: z.string().nullable().optional(), parentId: z.string().nullable().optional() })
    ),
    businessAreaLoadFailed: z.boolean(),
    technical: z.object({ categories: z.array(z.string()) }),
    versions: z.array(version)
})
type PublicationData = z.infer<typeof publication>
type Version = z.infer<typeof version>

type Props = {
    archived: boolean
    hasChanges: boolean
    base: Snapshot
    run: (operation: () => Promise<void>) => Promise<void>
    save: () => Promise<string | undefined>
    refresh: () => Promise<void>
    announce: (text: string) => void
    published?: () => Promise<boolean>
    close?: () => Promise<boolean>
}

function dateText(value: string | null | undefined) {
    if (!value) return ''
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

export function Publication({ archived, hasChanges, base, run, save, refresh, announce, published, close }: Props) {
    const { t } = useText()
    const [data, setData] = useState<PublicationData>()
    const [failed, setFailed] = useState(false)
    const [retry, setRetry] = useState(0)
    const [newVersion, setNewVersion] = useState(false)
    const [releaseNotes, setReleaseNotes] = useState('')
    const [environmentId, setEnvironmentId] = useState<string | null>(null)
    const [businessAreaId, setBusinessAreaId] = useState<string | null>(null)
    const [marketplaceSummary, setMarketplaceSummary] = useState('')
    const [capabilityTags, setCapabilityTags] = useState('')
    const [businessCategories, setBusinessCategories] = useState<TXpertMarketplaceBusinessCategory[]>([])
    const [businessAreaSearch, setBusinessAreaSearch] = useState('')
    const [latestTarget, setLatestTarget] = useState<Version>()
    const [deleteTarget, setDeleteTarget] = useState<Version>()
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        let active = true
        setFailed(false)
        void load('publication', publication)
            .then((value) => {
                if (!active) return
                setData(value)
                setEnvironmentId(value.environmentId)
                setBusinessAreaId(value.businessAreaId)
                setMarketplaceSummary(value.marketplace?.summary ?? '')
                setCapabilityTags(value.marketplace?.capabilityTags?.join(', ') ?? '')
                setBusinessCategories(
                    (value.marketplace?.businessCategories ?? []).filter(
                        (category): category is TXpertMarketplaceBusinessCategory =>
                            XpertMarketplaceBusinessCategories.includes(category as TXpertMarketplaceBusinessCategory)
                    )
                )
            })
            .catch(() => active && setFailed(true))
        return () => {
            active = false
        }
    }, [base.id, base.revision, base.pending, archived, retry])

    const areaLabels = useMemo(() => {
        const byId = new Map(data?.businessAreas.map((area) => [area.id, area]) ?? [])
        const path = (id: string) => {
            const names: string[] = []
            const visited = new Set<string>()
            let current = byId.get(id)
            while (current && !visited.has(current.id)) {
                visited.add(current.id)
                if (current.name?.trim()) names.unshift(current.name.trim())
                current = current.parentId ? byId.get(current.parentId) : undefined
            }
            return names.join(' / ')
        }
        return new Map((data?.businessAreas ?? []).map((area) => [area.id, path(area.id)]))
    }, [data?.businessAreas])
    const namedBusinessAreas = useMemo(
        () => (data?.businessAreas ?? []).filter((area) => Boolean(area.name?.trim())),
        [data?.businessAreas]
    )
    const visibleBusinessAreas = useMemo(() => {
        const query = businessAreaSearch.trim().toLocaleLowerCase()
        return namedBusinessAreas.filter(
            (area) => !query || (areaLabels.get(area.id) ?? area.name ?? '').toLocaleLowerCase().includes(query)
        )
    }, [areaLabels, businessAreaSearch, namedBusinessAreas])

    if (!data)
        return <Pending state={{ loading: !failed, error: failed, retry: () => setRetry((value) => value + 1) }} />

    const versions = [...data.versions].sort(
        (left, right) => Number(right.version ?? '-1') - Number(left.version ?? '-1')
    )
    const notesError = releaseNotes.trim().length < 10 ? t('releaseNotesTooShort') : ''
    const canSubmit = !archived && !busy && !data.pending && (data.hasDraft || hasChanges) && !notesError
    const publish = async () => {
        await run(async () => {
            setBusy(true)
            try {
                const revision = hasChanges ? await save() : data.revision
                if (!revision) throw Error('conflict')
                const marketplace = data.marketplaceEnabled
                    ? {
                          summary: marketplaceSummary.trim() || null,
                          businessCategories,
                          capabilityTags: capabilityTags
                              .split(/[\n,]/)
                              .map((tag) => tag.trim())
                              .filter(Boolean)
                              .slice(0, 12)
                      }
                    : undefined
                await action('publish', {
                    revision,
                    newVersion,
                    releaseNotes: releaseNotes.trim(),
                    environmentId,
                    businessAreaId,
                    ...(marketplace ? { marketplace } : {})
                })
                announce(t('published'))
                await refresh()
                await published?.()
            } finally {
                setBusy(false)
            }
        })
    }
    const resume = async () => {
        await run(async () => {
            setBusy(true)
            try {
                await action('resume', { revision: data.revision })
                announce(t('published'))
                await refresh()
                await published?.()
            } finally {
                setBusy(false)
            }
        })
    }
    const setLatest = async () => {
        if (!latestTarget) return
        await run(async () => {
            setBusy(true)
            try {
                await action('setLatest', { versionId: latestTarget.id })
                announce(t('versionSetLatest'))
                setLatestTarget(undefined)
                await refresh()
            } finally {
                setBusy(false)
            }
        })
    }
    const deleteVersion = async () => {
        if (!deleteTarget) return
        await run(async () => {
            setBusy(true)
            try {
                const result = z
                    .object({ current: z.boolean().optional() })
                    .parse(await action('deleteVersion', { versionId: deleteTarget.id }))
                announce(t('versionDeleted'))
                setDeleteTarget(undefined)
                if (result.current) {
                    await close?.()
                    return
                }
                await refresh()
            } finally {
                setBusy(false)
            }
        })
    }
    return (
        <>
            <Group title={t('publish')} icon={CloudUpload}>
                {archived && <Hint>{t('mg.archived')}</Hint>}
                {data.pending && <Hint>{t('activationPending')}</Hint>}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-4">
                    <div>
                        <p className="text-sm text-muted-foreground">{t('currentVersion')}</p>
                        <p className="text-lg font-semibold">{data.version ? `v${data.version}` : t('draftVersion')}</p>
                    </div>
                    {data.latest && <Badge variant="secondary">{t('latestVersionBadge')}</Badge>}
                </div>
                {data.pending ? (
                    <div className="flex items-center justify-end rounded-lg border p-4">
                        <Button disabled={archived || busy} onClick={() => void resume()}>
                            <RefreshCw />
                            {t('resumeActivation')}
                        </Button>
                    </div>
                ) : (
                    <div className="grid gap-4 rounded-lg border p-4">
                        <Field
                            title={t('createNewVersion')}
                            hint={newVersion ? t('createNewVersionHint') : t('updateCurrentVersion')}
                        >
                            <Label className="flex items-center gap-2 text-sm">
                                <Checkbox
                                    checked={newVersion}
                                    disabled={archived || busy}
                                    aria-label={t('createNewVersion')}
                                    onCheckedChange={(checked) => setNewVersion(checked === true)}
                                />
                                {t('createNewVersion')}
                            </Label>
                        </Field>
                        <Field title={t('releaseNotes')}>
                            <Textarea
                                rows={3}
                                value={releaseNotes}
                                disabled={archived || busy}
                                placeholder={t('releaseNotesPlaceholder')}
                                onChange={(event) => setReleaseNotes(event.target.value)}
                                className={notesError ? 'border-destructive' : undefined}
                            />
                            {notesError && <p className="text-xs text-destructive">{notesError}</p>}
                        </Field>
                        <Tabs defaultValue="environment" className="rounded-lg border p-3">
                            <TabsList className="grid w-full grid-cols-3">
                                <TabsTrigger value="environment">{t('environment')}</TabsTrigger>
                                <TabsTrigger value="businessArea">{t('businessArea')}</TabsTrigger>
                                <TabsTrigger value="marketplace">{t('marketplaceInfo')}</TabsTrigger>
                            </TabsList>
                            <TabsContent value="environment" className="pt-4">
                                <Choice
                                    title={t('environment')}
                                    value={environmentId}
                                    set={(value) => setEnvironmentId(value || null)}
                                    empty={t('selectEnvironment')}
                                    options={data.environments.map((item) => [item.id, item.name] as [string, string])}
                                    disabled={archived || busy}
                                />
                            </TabsContent>
                            <TabsContent value="businessArea" className="grid gap-3 pt-4">
                                <Input
                                    value={businessAreaSearch}
                                    disabled={archived || busy || data.businessAreaLoadFailed}
                                    placeholder={t('searchBusinessArea')}
                                    aria-label={t('searchBusinessArea')}
                                    onChange={(event) => setBusinessAreaSearch(event.target.value)}
                                />
                                <Choice
                                    title={t('businessArea')}
                                    value={businessAreaId}
                                    set={(value) => setBusinessAreaId(value || null)}
                                    empty={t('selectBusinessArea')}
                                    options={visibleBusinessAreas.map((item) => [
                                        item.id,
                                        areaLabels.get(item.id) || item.name || item.id
                                    ])}
                                    disabled={archived || busy || data.businessAreaLoadFailed}
                                />
                                {data.businessAreaLoadFailed && (
                                    <p className="text-xs text-destructive">{t('businessAreaLoadFailed')}</p>
                                )}
                                {!namedBusinessAreas.length && (
                                    <p className="text-xs text-muted-foreground">{t('noBusinessAreas')}</p>
                                )}
                            </TabsContent>
                            <TabsContent value="marketplace" className="pt-4">
                                {!data.marketplaceEnabled ? (
                                    <Hint>{t('marketplaceDisabled')}</Hint>
                                ) : (
                                    <div className="grid gap-4">
                                        <p className="text-xs text-muted-foreground">{t('marketplaceInfoHint')}</p>
                                        <Field title={t('marketplaceSummary')}>
                                            <Textarea
                                                rows={2}
                                                maxLength={240}
                                                value={marketplaceSummary}
                                                disabled={archived || busy}
                                                placeholder={t('marketplaceSummaryPlaceholder')}
                                                onChange={(event) => setMarketplaceSummary(event.target.value)}
                                            />
                                        </Field>
                                        <Field
                                            title={t('marketplaceCapabilityTags')}
                                            hint={t('marketplaceCapabilityTagsPlaceholder')}
                                        >
                                            <Input
                                                value={capabilityTags}
                                                disabled={archived || busy}
                                                onChange={(event) => setCapabilityTags(event.target.value)}
                                            />
                                        </Field>
                                        <Field title={t('marketplaceCategories')}>
                                            <div className="flex flex-wrap gap-2">
                                                {XpertMarketplaceBusinessCategories.map((category) => {
                                                    const selected = businessCategories.includes(category)
                                                    return (
                                                        <Button
                                                            key={category}
                                                            type="button"
                                                            size="sm"
                                                            variant={selected ? 'secondary' : 'outline'}
                                                            disabled={archived || busy}
                                                            onClick={() =>
                                                                setBusinessCategories((items) =>
                                                                    selected
                                                                        ? items.filter((item) => item !== category)
                                                                        : [...items, category]
                                                                )
                                                            }
                                                        >
                                                            {selected && <Check />}
                                                            {category}
                                                        </Button>
                                                    )
                                                })}
                                            </div>
                                        </Field>
                                        <Field title={t('technicalPreview')}>
                                            <div className="flex flex-wrap gap-2">
                                                {data.technical.categories.length ? (
                                                    data.technical.categories.map((category) => (
                                                        <Badge key={category} variant="outline">
                                                            {category}
                                                        </Badge>
                                                    ))
                                                ) : (
                                                    <span className="text-xs text-muted-foreground">
                                                        {t('noTechnicalPreview')}
                                                    </span>
                                                )}
                                            </div>
                                        </Field>
                                    </div>
                                )}
                            </TabsContent>
                        </Tabs>
                        <div className="flex flex-wrap justify-end gap-2">
                            <Button disabled={!canSubmit} onClick={() => void publish()}>
                                <CloudUpload />
                                {t('publish')}
                            </Button>
                        </div>
                    </div>
                )}
            </Group>
            <Group title={t('versionHistory')} icon={Lightbulb}>
                {!data.versions.length && <Hint>{t('noVersions')}</Hint>}
                <div className="divide-y rounded-lg border">
                    {versions.map((item) => (
                        <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium">
                                        {item.version ? `v${item.version}` : t('draftVersion')}
                                    </span>
                                    {item.id === base.id && (
                                        <Badge variant="secondary">{t('currentVersionBadge')}</Badge>
                                    )}
                                    {item.latest && <Badge variant="outline">{t('latestVersionBadge')}</Badge>}
                                </div>
                                <p className="mt-1 text-xs text-muted-foreground">
                                    {item.publishAt ? `${t('publishedVersion')} · ${dateText(item.publishAt)}` : ''}
                                    {item.releaseNotes ? ` · ${item.releaseNotes}` : ''}
                                </p>
                            </div>
                            {!item.latest && (
                                <div className="flex items-center gap-2">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={archived || busy}
                                        onClick={() => setLatestTarget(item)}
                                    >
                                        <Lightbulb />
                                        {t('setLatest')}
                                    </Button>
                                    <Button
                                        size="icon"
                                        variant="destructive"
                                        disabled={archived || busy}
                                        aria-label={t('deleteVersion')}
                                        onClick={() => setDeleteTarget(item)}
                                    >
                                        <Trash2 />
                                    </Button>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </Group>
            <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(undefined)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('deleteVersionConfirm')}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {deleteTarget?.version ? `v${deleteTarget.version} · ` : ''}
                            {t('deleteVersionHint')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                        <AlertDialogAction variant="destructive" onClick={() => void deleteVersion()}>
                            {t('deleteVersion')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <AlertDialog open={!!latestTarget} onOpenChange={(open) => !open && setLatestTarget(undefined)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('setLatestConfirm')}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {latestTarget?.version ? `v${latestTarget.version} · ` : ''}
                            {t('setLatestHint')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                        <AlertDialogAction disabled={busy} onClick={() => void setLatest()}>
                            {t('setLatest')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
