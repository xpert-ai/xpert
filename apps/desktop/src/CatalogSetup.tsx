import { ExternalLink, LoaderCircle } from '@/icons/hugeicons'
import { TemplateManifestDetails } from './catalog/TemplateManifestDetails'
import { platformCommandUrl } from '../electron/workbench-platform.mjs'
import { TemplateInstallationProgress, useTemplateInstallation } from './catalog/TemplateInstallation'
import { getLocale, t } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Label, Textarea } from '@xpert-ai/shadcn-ui'
import { TemplateRequirements } from './catalog/TemplateRequirements'
import { invoke, openWorkspace } from './host'
import { canUseExpert } from './catalog-labels'
import type { CatalogListItem, ExpertItem, TemplatePreflight } from './catalog-types'

export function CatalogSetup({
  installationScope,
  organizationId,
  workspaceId,
  item,
  creation = false,
  webUrl,
  onBusy,
  onUse,
  onRequested,
  onInstalled,
  onItemUpdated
}: {
  organizationId: string
  workspaceId: string
  installationScope: string
  item: CatalogListItem
  creation?: boolean
  webUrl: string
  onBusy: (busy: boolean) => void
  onUse: (id: string) => Promise<void>
  onRequested: (item: ExpertItem) => void
  onInstalled: () => void
  onItemUpdated: (item: CatalogListItem) => void
}) {
  const [hasPrimaryLanguageModel, setHasPrimaryLanguageModel] = useState<boolean | null>(null)
  const [preflight, setPreflight] = useState<TemplatePreflight | null>(null)
  const [capabilities, setCapabilities] = useState<string[]>([])
  const [templateModel, setTemplateModel] = useState('')
  const [pinTemplateModel, pinModel] = useState(false)
  const [realtimeVoice, setRealtimeVoice] = useState<import('./catalog-types').VoiceSelection>()
  const [title, setTitle] = useState(creation ? '' : item.name.slice(0, 100))
  const [prompt, setPrompt] = useState('')
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(item.kind !== 'experts')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const installation = useTemplateInstallation(installationScope, item.kind === 'templates' ? workspaceId : '', item.id)
  const templateLocked = !!installation.state.operation || installation.state.uncertain || installation.state.busy
  const uncertain = installation.state.uncertain
  const completedInstallation = useRef<string | null>(null)
  useEffect(() => {
    const operation = installation.state.operation
    if (operation?.status === 'succeeded' && operation.id !== completedInstallation.current) {
      completedInstallation.current = operation.id
      onInstalled()
    }
  }, [installation.state.operation, onInstalled])
  useEffect(() => {
    let active = true
    async function load() {
      setLoading(item.kind !== 'experts')
      setError('')
      setHasPrimaryLanguageModel(null)
      try {
        if (item.kind === 'templates') {
          if (!workspaceId) {
            setPreflight(null)
            return
          }
          const result = await invoke('templateSetup', {
            id: item.id,
            capabilities,
            workspaceId
          })
          if (!active) return
          setPreflight(result.preflight ?? null)
          const defaultModelId = result.preflight?.defaultModelId
          if (!result.preflight?.models.some((model) => model.id === templateModel)) pinModel(false)
          setTemplateModel((current) =>
            pinTemplateModel && result.preflight?.models.some((model) => model.id === current)
              ? current
              : result.preflight?.models.some((model) => model.id === defaultModelId)
                ? (defaultModelId ?? '')
                : ''
          )
          setHasPrimaryLanguageModel(result.hasPrimaryLanguageModel)
        }
      } catch (error) {
        if (active) {
          setPreflight(null)
          setTemplateModel('')
          setError(error instanceof Error ? error.message : t('Could not load installation settings.'))
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [item, revision, capabilities, workspaceId, installationScope])
  const canSubmit =
    !busy &&
    !loading &&
    !uncertain &&
    (item.kind === 'experts'
      ? reason.trim().length > 0
      : installation.client &&
        !templateLocked &&
        workspaceId &&
        title.trim() &&
        preflight?.canInstall !== false &&
        (!capabilities.includes('realtime-voice') || !!(realtimeVoice?.modelId && realtimeVoice.voice)) &&
        (preflight?.requiresModel
          ? preflight.models.some((model) => model.id === templateModel)
          : hasPrimaryLanguageModel === true))
  const submit = async () => {
    if (!canSubmit) return
    setBusy(true)
    onBusy(true)
    setError('')
    try {
      if (item.kind === 'experts') {
        const result = await invoke('requestExpertAccess', { id: item.id, reason: reason.trim() })
        onItemUpdated(result)
        if (canUseExpert(result)) await onUse(result.id)
        else onRequested(result)
        return
      }
      if (item.kind === 'templates') {
        await installation.client?.start({
          templateId: item.id,
          workspaceId,
          publish: true,
          locale: getLocale(),
          capabilities,
          basic: {
            title: title.trim(),
            ...(creation ? { prompt } : {}),
            realtimeVoice: capabilities.includes('realtime-voice') ? realtimeVoice : undefined,
            ...(preflight?.defaultModelRole && !pinTemplateModel
              ? {}
              : { copilotModel: preflight?.models.find((model) => model.id === templateModel)?.copilotModel })
          }
        })
        return
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : t('The operation failed. Please retry.'))
    } finally {
      setBusy(false)
      onBusy(false)
    }
  }
  return (
    <form
      className="flex min-h-0 flex-1 flex-col border-t"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-2xl space-y-6">
          <p className="text-sm leading-7 text-muted-foreground">{item.description}</p>
          {loading && !preflight ? (
            <div role="status" className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <LoaderCircle className="size-5 animate-spin" />
              {t('Checking installation settings…')}
            </div>
          ) : (
            <>
              {item.kind === 'experts' && (
                <div className="space-y-3">
                  <Label htmlFor="access-reason">{t('Request details')}</Label>
                  <p className="text-sm text-muted-foreground">
                    {t('Describe your use case to the expert administrator. You can use the expert after approval.')}
                  </p>
                  <textarea
                    id="access-reason"
                    required
                    maxLength={500}
                    rows={5}
                    disabled={busy}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder={t('For example: weekly business data analysis…')}
                    className="w-full resize-y rounded-lg border bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <p className="text-right text-xs text-muted-foreground">{reason.length} / 500</p>
                </div>
              )}
              {item.kind === 'templates' && (
                <>
                  {hasPrimaryLanguageModel === false && !preflight?.requiresModel && (
                    <p role="status" className="rounded-lg bg-muted p-4 text-sm">
                      {t(
                        'No authorized primary language model is configured for this organization. Ask an administrator to set a default primary model in Xpert and grant access, then refresh settings.'
                      )}
                    </p>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="assistant-title">{t('Assistant name')}</Label>
                    <Input
                      id="assistant-title"
                      value={title}
                      maxLength={100}
                      autoFocus={creation}
                      placeholder={creation ? t('New digital expert') : undefined}
                      required
                      disabled={busy || templateLocked}
                      onChange={(event) => setTitle(event.target.value)}
                    />
                  </div>
                  {creation && (
                    <div className="space-y-2">
                      <Label htmlFor="assistant-prompt">{t('Instructions')}</Label>
                      <Textarea
                        id="assistant-prompt"
                        value={prompt}
                        onChange={(event) => setPrompt(event.target.value)}
                        placeholder={t('Describe the assistant’s role, goals and response style.')}
                        maxLength={32000}
                        rows={5}
                        disabled={busy || templateLocked}
                      />
                      <p className="text-xs text-muted-foreground">
                        {t('Optional. Capability instructions are managed automatically.')}
                      </p>
                    </div>
                  )}
                  <TemplateManifestDetails
                    readiness={preflight?.readiness}
                    showTemplateSummary={!creation}
                    onManage={() => {
                      const target = { target: 'workspace.plugins.manage', organizationId, workspaceId }
                      if (window.xpertDesktop) void window.xpertDesktop.openPlatform(target)
                      else {
                        const url = platformCommandUrl(webUrl, target)
                        if (url) window.open(url, '_blank', 'noopener,noreferrer')
                      }
                    }}
                  />
                  <TemplateRequirements
                    preflight={preflight}
                    capabilities={capabilities}
                    onCapabilities={setCapabilities}
                    model={templateModel}
                    following={!pinTemplateModel}
                    onFollow={(follow) => {
                      pinModel(!follow)
                      if (follow) setTemplateModel(preflight?.defaultModelId ?? '')
                    }}
                    onModel={(id) => {
                      pinModel(true)
                      setTemplateModel(id)
                    }}
                    realtimeVoice={realtimeVoice}
                    onRealtimeVoice={setRealtimeVoice}
                    disabled={busy || loading || templateLocked}
                  />
                  {loading && (
                    <p role="status" className="text-sm text-muted-foreground">
                      {t('Checking installation settings…')}
                    </p>
                  )}
                  <div className="space-y-2 border-t pt-5 text-sm leading-6 text-muted-foreground">
                    <p>
                      {creation
                        ? t(
                            'Create and publish an assistant in this workspace, then start chatting. Change its model and capabilities in the dedicated Workbench view, and its instructions later in Assistant settings.'
                          )
                        : t(
                            'This initializes the template resources in your chosen workspace and creates and publishes a chat assistant.'
                          )}
                    </p>
                    <p>
                      {preflight?.requiresModel
                        ? t('The selected model and capabilities will be configured before publishing.')
                        : t(
                            'Models use platform defaults. Some templates also require tools, knowledge bases or other dependencies to be configured in the workspace.'
                          )}
                    </p>
                  </div>
                </>
              )}
            </>
          )}
          {item.kind === 'templates' && (
            <TemplateInstallationProgress
              organizationId={organizationId}
              state={installation.state}
              client={installation.client}
              webUrl={webUrl}
              onUse={onUse}
            />
          )}
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm leading-6 text-destructive"
            >
              {error}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => openWorkspace(webUrl)}>
          <ExternalLink className="size-4" />
          {t('Open Xpert workspace')}
        </Button>
        <div className="flex gap-2">
          {item.kind !== 'experts' && (
            <Button
              type="button"
              variant="outline"
              disabled={busy || loading || uncertain}
              onClick={() => setRevision((value) => value + 1)}
            >
              {t('Refresh settings')}
            </Button>
          )}
          {!(item.kind === 'templates' && (installation.state.operation || uncertain)) && (
            <Button type="submit" disabled={!canSubmit}>
              {busy && <LoaderCircle className="size-4 animate-spin" />}
              {busy
                ? item.kind === 'experts'
                  ? t('Submitting…')
                  : t('Preparing assistant…')
                : item.kind === 'experts'
                  ? t('Submit request')
                  : creation
                    ? t('Create & chat')
                    : t('Install & use')}
            </Button>
          )}
        </div>
      </div>
    </form>
  )
}
