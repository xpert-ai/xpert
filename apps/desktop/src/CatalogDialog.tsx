import { ApplicationView } from './catalog/ApplicationView'
import { WorkspaceConnectors } from './WorkspaceConnectors'
import { CatalogCombobox } from './CatalogCombobox'
import { PluginCatalog } from './PluginCatalog'
import { t, useLocale } from './i18n'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Tabs,
  TabsContent,
  TabsHeader,
  TabsList,
  TabsTrigger
} from '@xpert-ai/shadcn-ui'
import { ArrowLeft, Plus, RefreshCw, Search, X } from '@/icons/hugeicons'
import { CatalogSetup } from './CatalogSetup'
import { TemplateOverview } from './catalog/TemplateOverview'
import { invoke } from './host'
import { statusLabel } from './catalog-labels'
import { blankAssistant } from './catalog/blank-assistant'
import type { CatalogListItem, CatalogKind, DiscoveryWorkspace } from './catalog-types'
import { subscribeAppActivation } from './app-activation'
import { createCatalogCache, type CatalogCache } from './catalog/catalog-cache'
import { RemoteProfileView } from './profile/RemoteProfileView'

const tabs: { id: CatalogKind; label: string }[] = [
  { id: 'experts', label: 'Digital experts' },
  { id: 'applications', label: 'Apps' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'connectors', label: 'Connectors' },
  { id: 'skills', label: 'Skills' },
  { id: 'templates', label: 'Agent templates' }
]

const remoteViews = {
  experts: { slot: 'organization.explore-catalog', viewKey: 'platform.expert-catalog__directory' },
  connectors: { slot: 'organization.explore-connectors', viewKey: 'platform.connector-catalog__directory' },
  skills: { slot: 'organization.explore-skills', viewKey: 'platform.skill-catalog__directory' },
  templates: { slot: 'organization.explore-templates', viewKey: 'platform.template-catalog__directory' }
} as const

export function CatalogDialog({
  sessionCache,
  onModels,
  onChanged,
  templateId,
  workspace,
  workspaces,
  workspacesLoading,
  onTemplateCreated,
  workspaceError,
  onWorkspace,
  retryWorkspaces,
  installationScope,
  organizationId,
  organization,
  webUrl,
  onClose,
  onUse
}: {
  sessionCache?: CatalogCache
  onModels: () => void
  onChanged: () => void
  workspace?: DiscoveryWorkspace
  workspaces: DiscoveryWorkspace[]
  workspacesLoading: boolean
  onTemplateCreated: () => void
  workspaceError: string
  onWorkspace: (id: string) => void
  retryWorkspaces: () => void
  templateId?: string
  organizationId: string
  installationScope: string
  organization: string
  webUrl: string
  onClose: () => void
  onUse: (botId: string) => Promise<void>
}) {
  const locale = useLocale()
  const [kind, setKind] = useState<CatalogKind>('experts')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<CatalogListItem | null>(null)
  const [installingTemplate, setInstallingTemplate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [hostBusy, setBusy] = useState(false)
  const [remoteBusy, setRemoteBusy] = useState(false)
  const busy = hostBusy || remoteBusy
  const [applicationCount, setApplicationCount] = useState<number>()
  const [applicationRevision, setApplicationRevision] = useState(0)
  const [catalogRevision, setCatalogRevision] = useState(0)
  const [pluginRevision, setPluginRevision] = useState(0)
  const [pluginsVisited, setPluginsVisited] = useState(false)
  const [permissionRevision, setPermissionRevision] = useState(0)
  const [canInstall, setCanInstall] = useState(false)
  const [permissionError, setPermissionError] = useState('')
  const [connectorProvider, setConnectorProvider] = useState('')
  const connectorTab = kind === 'connectors'
  const applicationsTab = kind === 'applications'
  const writable = workspaces.filter((item) => (connectorTab ? item.canManage : item.canWrite))
  const writesPaused = workspacesLoading || !!workspaceError
  const target = useMemo(() => ({ organizationId, workspaceId: workspace?.id ?? '' }), [organizationId, workspace?.id])
  const catalogCache = useMemo(
    () =>
      sessionCache ??
      createCatalogCache(
        (catalogKind) => invoke('listCatalog', catalogKind),
        (offset) => invoke('templateCatalogPage', { offset })
      ),
    [sessionCache, locale, organizationId, installationScope]
  )

  useEffect(() => {
    let active = true
    void invoke('organizationPluginAccess', organizationId)
      .then((allowed) => {
        if (!active) return
        setPermissionError('')
        setCanInstall(allowed === true)
      })
      .catch((reason: Error) => {
        if (active) {
          setCanInstall(false)
          setPermissionError(reason.message)
        }
      })
    return () => {
      active = false
    }
  }, [organizationId, permissionRevision])

  useEffect(() => {
    if (kind === 'plugins') setPluginsVisited(true)
  }, [kind])

  useEffect(() => {
    if (!templateId) return
    let active = true
    setKind('templates')
    void invoke('templateCatalogItem', { id: templateId })
      .then((item) => {
        if (active) {
          setSelected(item)
          setInstallingTemplate(false)
        }
      })
      .catch((reason: Error) => {
        if (active) setPermissionError(reason.message)
      })
    return () => {
      active = false
    }
  }, [templateId])

  const use = useCallback(
    async (id: string) => {
      setBusy(true)
      try {
        await onUse(id)
      } catch (reason) {
        setPermissionError(reason instanceof Error ? reason.message : t('Could not open the assistant.'))
      } finally {
        setBusy(false)
      }
    },
    [onUse]
  )

  const reload = useCallback(() => {
    setPermissionError('')
    setPermissionRevision((value) => value + 1)
    setCatalogRevision((value) => value + 1)
    if (applicationsTab) setApplicationRevision((value) => value + 1)
    if (kind === 'plugins') setPluginRevision((value) => value + 1)
  }, [applicationsTab, kind])

  useEffect(() => {
    if (kind === 'plugins' || kind === 'connectors' || kind === 'templates') return
    return subscribeAppActivation(reload)
  }, [kind, reload])

  const expertCommand = useCallback(
    async (command: string, payload: unknown) => {
      if (command === 'review') return { success: true }
      if (
        command !== 'open' ||
        !payload ||
        typeof payload !== 'object' ||
        !('slug' in payload) ||
        typeof payload.slug !== 'string'
      )
        throw new Error(t('The operation failed. Please retry.'))
      const bots = await invoke('listBots')
      const bot = bots.find((item) => item.id === payload.slug || item.assistantId === payload.slug)
      if (!bot)
        throw new Error(
          t('The assistant is not available yet. Check its publishing status and access permissions, then retry.')
        )
      await use(bot.id)
      return { success: true }
    },
    [use]
  )
  const templateCommand = useCallback(async (command: string, payload: unknown) => {
    if (
      command !== 'open' ||
      !payload ||
      typeof payload !== 'object' ||
      !('id' in payload) ||
      typeof payload.id !== 'string'
    )
      throw new Error(t('The operation failed. Please retry.'))
    const item = await invoke('templateCatalogItem', { id: payload.id })
    setSelected(item)
    setCreating(false)
    setInstallingTemplate(false)
    return { success: true }
  }, [])
  const connectorCommand = useCallback(
    async (command: string, payload: unknown) => {
      if (
        command === 'configure' &&
        payload &&
        typeof payload === 'object' &&
        'provider' in payload &&
        typeof payload.provider === 'string'
      ) {
        setConnectorProvider(payload.provider)
        return { success: true }
      }
      if (command === 'custom' && workspace) {
        const target = { target: 'workspace.connectors.manage', organizationId, workspaceId: workspace.id }
        if (window.xpertDesktop && (await window.xpertDesktop.openPlatform(target))) return { success: true }
      }
      throw new Error(t('The operation failed. Please retry.'))
    },
    [organizationId, workspace]
  )
  const noopCommand = useCallback(async () => ({ success: true }), [])
  const remoteParameters = useMemo(() => (workspace?.id ? { workspaceId: workspace.id } : {}), [workspace?.id])

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(780px,calc(100dvh-64px))] w-[calc(100%-48px)] max-w-none flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-[1180px]"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault()
        }}
      >
        <DialogHeader className="flex-row items-start gap-3 px-6 pt-6 pb-5 text-left">
          {selected && (
            <Button
              variant="ghost"
              size="icon"
              className="-ml-2 size-9 shrink-0"
              aria-label={t('Back to catalog')}
              disabled={busy}
              onClick={() => {
                setSelected(null)
                setCreating(false)
                setInstallingTemplate(false)
              }}
            >
              <ArrowLeft />
            </Button>
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <DialogTitle className="text-xl">{selected ? selected.name : t('Discover & add')}</DialogTitle>
            <DialogDescription className="truncate">
              {selected
                ? creating
                  ? t('Choose a workspace, model and capabilities')
                  : selected.kind === 'templates' && !installingTemplate
                    ? t('Assistant template')
                    : statusLabel(selected)
                : t('Discover resources for {{organization}}', { organization })}
            </DialogDescription>
          </div>
          {!applicationsTab && (kind !== 'plugins' || selected) && (
            <div className="flex min-w-0 max-w-[45%] shrink-0 flex-col items-end gap-1 text-sm">
              <div className="flex h-9 min-w-0 max-w-full items-center gap-2">
                <span className="shrink-0 text-muted-foreground">{t('Workspace')}</span>
                {workspace ? (
                  <span className="truncate font-medium" title={workspace.name}>
                    {workspace.name}
                  </span>
                ) : (
                  <CatalogCombobox
                    items={writable}
                    value=""
                    label={t(connectorTab ? 'Select a workspace you manage' : 'Select a workspace you can edit')}
                    searchLabel={t('Search workspaces')}
                    onChange={onWorkspace}
                    disabled={busy || workspacesLoading || !writable.length}
                  />
                )}
              </div>
              {!connectorTab && workspace && !workspace.canWrite && (
                <span className="text-muted-foreground">{t('You do not have edit access to this workspace.')}</span>
              )}
              {workspaceError && (
                <span role="alert" className="text-destructive">
                  {workspaceError}{' '}
                  <Button size="sm" variant="ghost" onClick={retryWorkspaces}>
                    {t('Retry')}
                  </Button>
                </span>
              )}
            </div>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2 size-9 shrink-0"
            aria-label={t('Close discovery')}
            disabled={busy}
            onClick={onClose}
          >
            <X />
          </Button>
        </DialogHeader>
        {permissionError && (
          <div role="alert" className="flex items-center gap-2 px-6 text-sm text-destructive">
            {permissionError}
            <Button size="sm" variant="ghost" onClick={() => setPermissionRevision((value) => value + 1)}>
              {t('Retry')}
            </Button>
          </div>
        )}
        {selected?.kind === 'templates' && !creating && !installingTemplate && (
          <TemplateOverview
            key={`${organizationId}:${selected.id}`}
            id={selected.id}
            onInstall={() => setInstallingTemplate(true)}
          />
        )}
        {selected && (selected.kind !== 'templates' || creating || installingTemplate) && (
          <CatalogSetup
            workspaceId={workspace?.canWrite && !writesPaused ? workspace.id : ''}
            installationScope={installationScope}
            organizationId={organizationId}
            key={JSON.stringify([installationScope, organizationId, selected.id])}
            item={selected}
            creation={creating}
            webUrl={webUrl}
            onBusy={setBusy}
            onUse={onUse}
            onItemUpdated={catalogCache.update}
            onRequested={() => {
              setSelected(null)
            }}
            onInstalled={() => {
              catalogCache.invalidate('experts')
              if (selected.kind === 'templates') onTemplateCreated()
              setPluginRevision((value) => value + 1)
            }}
          />
        )}
        <Tabs
          hidden={!!selected}
          className={selected ? 'hidden' : 'min-h-0 flex-1 gap-0'}
          value={kind}
          onValueChange={(value) => {
            if (tabs.some((tab) => tab.id === value) && (value !== 'plugins' || canInstall))
              setKind(value as CatalogKind)
          }}
        >
          <TabsHeader className="justify-between gap-2 px-6">
            <TabsList variant="line" className="min-w-0 justify-start gap-2 overflow-x-auto lg:gap-3">
              {tabs
                .filter((tab) => tab.id !== 'plugins' || canInstall)
                .map((tab) => (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    disabled={busy}
                    className="shrink-0 px-1 text-base data-[state=active]:text-accent-foreground lg:text-lg"
                  >
                    {t(tab.label)}
                    {kind === tab.id && applicationCount !== undefined && tab.id === 'applications' && (
                      <span className="ml-1 text-sm font-normal text-muted-foreground">{applicationCount}</span>
                    )}
                  </TabsTrigger>
                ))}
            </TabsList>
            <div className="flex min-w-0 items-center gap-2">
              {kind === 'experts' && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setCreating(true)
                    setSelected(blankAssistant())
                  }}
                >
                  <Plus className="size-4" />
                  {t('New digital expert')}
                </Button>
              )}
              <div className="relative min-w-0 w-44 max-w-full lg:w-64">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  aria-label={t('Search catalog')}
                  placeholder={t('Search names, use cases or capabilities')}
                  className="pl-9"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
              <Button variant="ghost" size="icon" aria-label={t('Refresh catalog')} disabled={busy} onClick={reload}>
                <RefreshCw />
              </Button>
            </div>
          </TabsHeader>
          <TabsContent
            value="plugins"
            forceMount
            hidden={kind !== 'plugins'}
            className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
          >
            {canInstall && pluginsVisited && (
              <PluginCatalog
                key={locale}
                organizationId={organizationId}
                organization={organization}
                search={search}
                revision={pluginRevision}
                onDenied={() => {
                  setCanInstall(false)
                  setPluginsVisited(false)
                }}
              />
            )}
          </TabsContent>
          <TabsContent
            value="experts"
            forceMount
            hidden={kind !== 'experts'}
            className="min-h-0 flex-1 data-[state=inactive]:hidden"
          >
            <RemoteProfileView
              scope="organization"
              organizationView={{
                ...remoteViews.experts,
                organizationId,
                search,
                revision: catalogRevision,
                onCommand: expertCommand
              }}
              active={kind === 'experts' && !selected}
              onBusy={(_, busy) => setRemoteBusy(busy)}
              onClose={() => undefined}
            />
          </TabsContent>
          <TabsContent
            value="applications"
            forceMount
            hidden={kind !== 'applications'}
            className="min-h-0 flex-1 data-[state=inactive]:hidden"
          >
            <ApplicationView
              mode="discover"
              active={kind === 'applications' && !selected}
              search={search}
              revision={applicationRevision}
              onCount={setApplicationCount}
              onBusy={setRemoteBusy}
              onModels={onModels}
              onChanged={onChanged}
              onUse={use}
              organizationId={organizationId}
              installationScope={installationScope}
              webUrl={webUrl}
              workspaceId={workspace?.canWrite && !writesPaused ? workspace.id : ''}
            />
          </TabsContent>
          <TabsContent
            value="connectors"
            forceMount
            hidden={kind !== 'connectors'}
            className="min-h-0 flex-1 data-[state=inactive]:hidden"
          >
            {!workspace || !workspace.canManage || writesPaused ? (
              <p role="status" className="py-10 text-center text-sm text-muted-foreground">
                {t(
                  workspacesLoading
                    ? 'Loading…'
                    : workspaceError
                      ? 'Could not load workspaces.'
                      : !workspace
                        ? 'Select a workspace to configure connectors.'
                        : 'Workspace management permission is required.'
                )}
              </p>
            ) : (
              <RemoteProfileView
                scope="organization"
                organizationView={{
                  ...remoteViews.connectors,
                  organizationId,
                  search,
                  parameters: remoteParameters,
                  revision: catalogRevision,
                  onCommand: connectorCommand
                }}
                active={kind === 'connectors' && !selected}
                onBusy={(_, busy) => setRemoteBusy(busy)}
                onClose={() => undefined}
              />
            )}
          </TabsContent>
          <TabsContent
            value="skills"
            forceMount
            hidden={kind !== 'skills'}
            className="min-h-0 flex-1 data-[state=inactive]:hidden"
          >
            <RemoteProfileView
              scope="organization"
              organizationView={{
                ...remoteViews.skills,
                organizationId,
                search,
                parameters: remoteParameters,
                revision: catalogRevision,
                onCommand: noopCommand
              }}
              active={kind === 'skills' && !selected}
              onBusy={(_, busy) => setRemoteBusy(busy)}
              onClose={() => undefined}
            />
          </TabsContent>
          <TabsContent
            value="templates"
            forceMount
            hidden={kind !== 'templates'}
            className="min-h-0 flex-1 data-[state=inactive]:hidden"
          >
            <RemoteProfileView
              scope="organization"
              organizationView={{
                ...remoteViews.templates,
                organizationId,
                search,
                revision: catalogRevision,
                onCommand: templateCommand
              }}
              active={kind === 'templates' && !selected}
              onBusy={(_, busy) => setRemoteBusy(busy)}
              onClose={() => undefined}
            />
          </TabsContent>
        </Tabs>
        {connectorProvider && workspace && (
          <Dialog open onOpenChange={(open) => !open && setConnectorProvider('')}>
            <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-lg" aria-describedby={undefined}>
              <DialogTitle>{t('Configure connector')}</DialogTitle>
              <WorkspaceConnectors
                target={target}
                webUrl={webUrl}
                search=""
                revision={catalogRevision}
                initialProvider={connectorProvider}
              />
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  )
}
