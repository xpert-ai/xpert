import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@xpert-ai/shadcn-ui'
import { LoaderCircle, MessageSquare, X } from '@/icons/hugeicons'
import { BotAvatar } from '../avatar/BotAvatar'
import { invoke } from '../host'
import { t } from '../i18n'
import type { Bot } from '../types'
import type { ProjectScope } from './project-types'

export function ProjectAssistantPopover({
  scope,
  active,
  disabled,
  assistantId,
  experts,
  canUse,
  canChoose,
  onSelect,
  renderChat
}: {
  scope: ProjectScope
  active: boolean
  disabled: boolean
  assistantId: string | null
  experts: Bot[]
  canUse: boolean
  canChoose: boolean
  onSelect: (id: string) => Promise<void>
  renderChat: (bot: Bot) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [visited, setVisited] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [bot, setBot] = useState<Bot | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const selection = useRef(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const savingRef = useRef(false)
  const available = active && !disabled
  const visible = open && available
  const currentBot = bot?.id === assistantId && canUse ? bot : null

  useEffect(() => {
    if (!available) setOpen(false)
  }, [available])
  useEffect(
    () => () => {
      selection.current++
    },
    []
  )
  useEffect(() => {
    if (!visited || !assistantId || !canUse) {
      setBot(null)
      return
    }
    let current = true
    setLoading(true)
    setError('')
    void invoke('projectExpert', { ...scope, assistantId })
      .then(
        (bot) => {
          if (current) setBot(bot)
        },
        (reason: unknown) => {
          if (current) setError(reason instanceof Error ? reason.message : String(reason))
        }
      )
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [visited, assistantId, canUse, scope.projectId, scope.organizationId, retry])

  const choose = async (id: string) => {
    if (!canChoose || savingRef.current) return
    const version = ++selection.current
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      await onSelect(id)
      if (selection.current === version) setChoosing(false)
    } catch (reason) {
      if (selection.current === version) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (selection.current === version) {
        savingRef.current = false
        setSaving(false)
      }
    }
  }
  return (
    <Popover
      open={visible}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setVisited(true)
      }}
    >
      <PopoverTrigger asChild>
        <Button ref={trigger} variant="outline" disabled={disabled}>
          <MessageSquare className="size-4" />
          {t('Project assistant')}
        </Button>
      </PopoverTrigger>
      {visited && (
        <PopoverContent
          forceMount
          hidden={!visible}
          align="end"
          side="bottom"
          sideOffset={8}
          collisionPadding={16}
          aria-label={t('Project assistant')}
          onEscapeKeyDown={() => {
            if (visible) trigger.current?.focus()
          }}
          className="flex h-[min(42rem,var(--radix-popover-content-available-height))] w-[min(32rem,calc(100vw-2rem))] flex-col gap-0 overflow-hidden p-0 data-[state=closed]:hidden"
        >
          <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-medium">{t('Project assistant')}</h2>
              {(!assistantId || choosing) && (
                <p className="mt-1 text-xs text-muted-foreground">{t('Choose the main assistant for this project.')}</p>
              )}
            </div>
            {assistantId && canChoose && (
              <Button
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setChoosing(!choosing)
                  setError('')
                }}
              >
                {choosing ? t('Back to conversation') : t('Change assistant')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="size-(--desktop-control-size) shrink-0"
              aria-label={t('Close project assistant')}
              onClick={() => {
                setOpen(false)
                trigger.current?.focus()
              }}
            >
              <X className="size-4" />
            </Button>
          </div>
          {error && (
            <div role="alert" className="flex shrink-0 items-center gap-3 border-b px-4 py-3 text-sm text-destructive">
              <span className="min-w-0 flex-1 break-words">{error}</span>
              {assistantId && !choosing && (
                <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>
                  {t('Retry')}
                </Button>
              )}
            </div>
          )}
          {(!assistantId || choosing) && (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
              {!canChoose && (
                <p className="p-4 text-sm text-muted-foreground">
                  {t('Ask a project manager to select the main assistant.')}
                </p>
              )}
              {!experts.length && <p className="p-4 text-sm text-muted-foreground">{t('No project experts yet.')}</p>}
              {experts.map((expert) => (
                <button
                  key={expert.id}
                  disabled={!canChoose || saving}
                  onClick={() => void choose(expert.id)}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                >
                  <BotAvatar bot={expert} size="compact" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{expert.name}</span>
                    <span className="mt-1 block truncate text-xs text-muted-foreground">
                      {expert.description || t('Set as project assistant')}
                    </span>
                  </span>
                  <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
              {saving && (
                <p role="status" className="p-3 text-sm text-muted-foreground">
                  {t('Saving…')}
                </p>
              )}
            </div>
          )}
          {assistantId && !canUse && (
            <p className="p-4 text-sm text-muted-foreground">
              {t('You do not have permission to chat in this project.')}
            </p>
          )}
          {assistantId && canUse && !choosing && loading && !currentBot && (
            <p role="status" className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              {t('Loading project…')}
            </p>
          )}
          {currentBot && (
            <div className={choosing ? 'hidden' : 'flex min-h-0 flex-1 flex-col'} inert={choosing}>
              {renderChat(currentBot)}
            </div>
          )}
        </PopoverContent>
      )}
    </Popover>
  )
}
