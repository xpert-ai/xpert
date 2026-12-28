import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import React, { useState } from 'react'
import type { SkillRequestStatus } from '@xpert-ai/contracts'
import {
  Button,
  Label,
  Textarea,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction
} from '@xpert-ai/shadcn-ui'
import { gateway } from './gateway'
import type { Labels } from './labels'
import { ViewSelect } from './view-select'

export function RequestActions({
  item,
  text: t,
  updated
}: {
  item: SkillRequestStatus
  text: Labels
  updated: () => void
}) {
  const [adopting, setAdopting] = useState(false),
    [verifying, setVerifying] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState(''),
    [executionId, setExecutionId] = useState(''),
    [executions, setExecutions] = useState<Awaited<ReturnType<typeof gateway.verificationExecutions>>>([])
  const [operationId] = useState(() => createSecureUuid())
  async function choose(choice: 'adopt' | 'defer') {
    setBusy(true)
    setError('')
    try {
      await gateway.act('choice', {
        requestId: item.id,
        expectedRevision: item.revision,
        choice,
        ...(choice === 'adopt'
          ? {
              adoption: {
                requestId: operationId,
                projectId: item.projectId,
                versionId: item.availableVersionId,
                expectedRevision: item.currentBindingRevision
              }
            }
          : {})
      })
      setAdopting(false)
      updated()
    } catch {
      setError(t('failure'))
    } finally {
      setBusy(false)
    }
  }
  async function openVerification() {
    setVerifying(true)
    setBusy(true)
    setError('')
    setExecutions([])
    setExecutionId('')
    try {
      const rows = await gateway.verificationExecutions(item.id)
      setExecutions(rows)
      setExecutionId(rows[0]?.executionId ?? '')
    } catch {
      setError(t('failure'))
    } finally {
      setBusy(false)
    }
  }
  async function verify(verdict: 'confirmed' | 'still_failing') {
    setBusy(true)
    setError('')
    try {
      await gateway.act('verify', {
        requestId: item.id,
        expectedRevision: item.revision,
        executionId,
        versionId: item.adoptedVersionId,
        verdict,
        summary: note
      })
      setVerifying(false)
      updated()
    } catch {
      setError(t('failure'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-4">
      {error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {item.availableVersionId && !item.adoptedVersionId && (
        <div className="flex flex-wrap gap-3">
          <Button disabled={busy || !item.canAdopt} onClick={() => setAdopting(true)}>
            {t('adopt')}
          </Button>
          {item.adoptionChoice !== 'defer' && (
            <Button variant="outline" disabled={busy} onClick={() => void choose('defer')}>
              {t('defer')}
            </Button>
          )}
        </div>
      )}
      {item.adoptedVersionId && !item.verification && (
        <Button disabled={busy} onClick={() => void openVerification()}>
          {t('verify')}
        </Button>
      )}
      <AlertDialog
        open={adopting}
        onOpenChange={(value) => {
          if (!busy) setAdopting(value)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('adoptTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('adoptHint')}</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="break-all font-mono text-xs">{item.availableVersionId}</p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault()
                void choose('adopt')
              }}
            >
              {t('adopt')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog
        open={verifying}
        onOpenChange={(value) => {
          if (!busy) setVerifying(value)
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col sm:max-w-lg">
          <DialogHeader className="min-w-0 shrink-0 pr-8 [overflow-wrap:anywhere]">
            <DialogTitle className="leading-snug">{t('verificationTitle')}</DialogTitle>
            <DialogDescription>{t('userHint')}</DialogDescription>
          </DialogHeader>
          <div className="-m-1 grid min-h-0 min-w-0 grid-cols-1 gap-4 overflow-y-auto p-1">
            {busy && (
              <p role="status" className="text-sm">
                {t('loading')}
              </p>
            )}
            {!busy && !executions.length && <p className="text-sm leading-6">{t('noExecution')}</p>}
            {!!executions.length && (
              <>
                <Label htmlFor={`execution-${item.id}`}>{t('chooseExecution')}</Label>
                <ViewSelect
                  disabled={busy}
                  id={`execution-${item.id}`}
                  value={executionId}
                  onValueChange={setExecutionId}
                  options={executions.map((execution) => ({
                    value: execution.executionId,
                    label: t('executionOption', {
                      time: t.formatDate(execution.createdAt),
                      id: execution.executionId.slice(0, 8)
                    })
                  }))}
                />
                <Label htmlFor={`outcome-${item.id}`}>{t('outcome')}</Label>
                <Textarea
                  disabled={busy}
                  id={`outcome-${item.id}`}
                  className="min-w-0 max-w-full resize-y"
                  value={note}
                  maxLength={2000}
                  onChange={(e) => setNote(e.target.value)}
                />
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="min-w-0 shrink-0">
            <Button
              variant="outline"
              disabled={busy || !executionId || !note.trim()}
              onClick={() => void verify('still_failing')}
            >
              {t('stillFailing')}
            </Button>
            <Button disabled={busy || !executionId || !note.trim()} onClick={() => void verify('confirmed')}>
              {t('confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
