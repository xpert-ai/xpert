import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@xpert-ai/shadcn-ui'
import { WorkspaceConnectors } from '../WorkspaceConnectors'
import { RemoteProfileView } from '../profile/RemoteProfileView'
import { ApplicationToolsetEditor } from './ApplicationToolsetEditor'
import { invoke } from '../host'
import { t } from '../i18n'
import type { ApplicationInput, ApplicationToolsetRequirement, ApplicationToolsetSelection } from '../catalog-types'

export type ApplicationHost = {
  installationScope: string
  organizationId: string
  webUrl: string
  onModels: () => void
  onChanged: () => void
  onUse: (id: string) => Promise<void>
}
type Props = ApplicationHost & {
  mode: 'setup' | 'discover'
  workspaceId?: string
  search?: string
  revision?: number
  onCount?: (value: number) => void
  onFinish?: () => void
  onBusy?: (busy: boolean) => void
  active?: boolean
}
function target(value: unknown, setup: boolean): ApplicationInput {
  if (
    value &&
    typeof value === 'object' &&
    'pluginName' in value &&
    typeof value.pluginName === 'string' &&
    'appName' in value &&
    typeof value.appName === 'string' &&
    'installationScope' in value &&
    (value.installationScope === 'organization' || (!setup && value.installationScope === 'personal'))
  ) {
    return { pluginName: value.pluginName, appName: value.appName, installationScope: value.installationScope }
  }
  throw new Error(t('Unavailable'))
}
const noop = () => {}
export function ApplicationView(props: Props) {
  const [advanced, setAdvanced] = useState<{ input: ApplicationInput; requirement: ApplicationToolsetRequirement }>()
  const [toolChoice, setToolChoice] = useState<{ toolKey: string; toolId: string; toolOwner: string }>()
  const opening = useRef(false)
  const [connector, setConnector] = useState<{
    sessionId: string
    provider: string
    workspaceId: string
    input: ApplicationInput
    key: string
  }>()
  const [detailRevision, setDetailRevision] = useState(0)
  const [failure, setFailure] = useState('')
  function closeEditor(selection?: ApplicationToolsetSelection) {
    const owner = advanced?.input
    setToolChoice(
      owner && selection && selection.key === advanced.requirement.key
        ? {
            toolKey: selection.key,
            toolId: selection.toolsetId,
            toolOwner: JSON.stringify([owner.pluginName, owner.appName, owner.installationScope])
          }
        : undefined
    )
    setConnector(undefined)
    setAdvanced(undefined)
    setFailure('')
    setDetailRevision((n) => n + 1)
  }
  async function bind(bindingId: string) {
    if (!connector || editing) return
    setEditing(true)
    try {
      await invoke('applicationViewRequest', {
        sessionId: connector.sessionId,
        operation: 'action',
        actionKey: 'bind-connector',
        input: { ...connector.input, key: connector.key, bindingId }
      })
      if (mounted.current) {
        closeEditor()
        props.onChanged()
      }
    } catch (e) {
      setFailure(e instanceof Error ? e.message : t('The operation failed. Please retry.'))
    } finally {
      setEditing(false)
    }
  }
  const [editing, setEditing] = useState(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  async function onCommand(key: string, payload: unknown, sessionId: string) {
    const setup = props.mode === 'setup'
    if (key === 'finished' && setup) return props.onFinish?.()
    if (key === 'changed') return props.onChanged()
    if (key === 'models') return props.onModels()
    if (key === 'advanced') {
      if (advanced || connector || opening.current) throw new Error(t('Unavailable'))
      const input = target(payload, setup)
      opening.current = true
      try {
        if (
          payload &&
          typeof payload === 'object' &&
          'connectorKey' in payload &&
          typeof payload.connectorKey === 'string'
        ) {
          const result = await invoke('applicationViewRequest', {
            sessionId,
            operation: 'action',
            actionKey: 'prepare-connector',
            input: { ...input, key: payload.connectorKey }
          })
          const data = result && typeof result === 'object' && 'data' in result ? result.data : null
          if (
            !data ||
            typeof data !== 'object' ||
            !('provider' in data) ||
            typeof data.provider !== 'string' ||
            !('workspaceId' in data) ||
            typeof data.workspaceId !== 'string'
          )
            throw new Error(t('Unavailable'))
          if (mounted.current)
            setConnector({
              sessionId,
              provider: data.provider,
              workspaceId: data.workspaceId,
              key: payload.connectorKey,
              input
            })
          return
        }
        if (
          !payload ||
          typeof payload !== 'object' ||
          !('toolsetKey' in payload) ||
          typeof payload.toolsetKey !== 'string'
        )
          throw new Error(t('Unavailable'))
        const data = await invoke('applicationSetup', input)
        const requirement = data.toolsetRequirements.find((item) => item.key === payload.toolsetKey)
        if (
          !data.canConfigure ||
          !requirement?.providerAvailable ||
          data.application.installationScope !== input.installationScope ||
          data.application.pluginName !== input.pluginName ||
          data.application.appName !== input.appName ||
          ['ready', 'initializing'].includes(data.application.status)
        )
          throw new Error(t('Unavailable'))
        if (mounted.current) setAdvanced({ input, requirement })
        return
      } finally {
        opening.current = false
      }
    }
    if (payload && typeof payload === 'object') {
      if (
        !setup &&
        key === 'count' &&
        'total' in payload &&
        typeof payload.total === 'number' &&
        Number.isSafeInteger(payload.total) &&
        payload.total >= 0
      )
        return props.onCount?.(payload.total)
      if (key === 'open' && 'botId' in payload && typeof payload.botId === 'string' && payload.botId)
        return props.onUse(payload.botId)
    }
    throw new Error(t('Unavailable'))
  }
  return (
    <>
      <RemoteProfileView
        scope="applications"
        application={{
          organizationId: props.organizationId,
          mode: props.mode,
          search: props.search,
          revision: props.revision,
          detailRevision,
          toolChoice,
          onCommand
        }}
        active={(props.active ?? true) && !advanced && !connector}
        onBusy={(_, busy) => {
          if (!busy) setToolChoice(undefined)
          props.onBusy?.(busy)
        }}
        onClose={noop}
      />
      {connector && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !editing) closeEditor()
          }}
        >
          <DialogContent
            className="max-h-[90dvh] overflow-auto sm:max-w-lg"
            aria-describedby={undefined}
            showCloseButton={!editing}
          >
            <DialogTitle>{t('Configure connector')}</DialogTitle>
            {failure && (
              <p role="alert" className="text-destructive">
                {failure}
              </p>
            )}
            <WorkspaceConnectors
              target={{ workspaceId: connector.workspaceId, organizationId: props.organizationId }}
              webUrl={props.webUrl}
              search=""
              revision={0}
              binding={{ provider: connector.provider, busy: editing, onUse: bind }}
            />
          </DialogContent>
        </Dialog>
      )}
      {advanced && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !editing) closeEditor()
          }}
        >
          <DialogContent
            className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
            showCloseButton={!editing}
            aria-describedby={undefined}
          >
            <DialogTitle>{t('Configure tools')}</DialogTitle>
            <ApplicationToolsetEditor
              application={advanced.input}
              requirement={advanced.requirement}
              webUrl={props.webUrl}
              onBusy={setEditing}
              onClose={() => closeEditor()}
              onSaved={(selection) => {
                closeEditor(selection)
                props.onChanged()
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

export function OrganizationApplications({ onFinish, ...props }: ApplicationHost & { onFinish: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onFinish()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[calc(100dvh-48px)] w-[calc(100vw-48px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl [&>button]:top-5"
        showCloseButton={false}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault()
        }}
      >
        <DialogTitle className="sr-only">{t('Set up organization apps')}</DialogTitle>
        <ApplicationView {...props} mode="setup" onBusy={setBusy} onFinish={onFinish} />
      </DialogContent>
    </Dialog>
  )
}
