import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import React, { useState } from 'react'
import {
  Button,
  Input,
  Label,
  Textarea,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@xpert-ai/shadcn-ui'
import { ChevronRight } from '@/icons/hugeicons'
import { gateway } from './gateway'
import type { Labels } from './labels'
import { ViewSelect } from './view-select'
export function Feedback({ text: t, updated }: { text: Labels; updated: () => void }) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [reads, setReads] = useState<Awaited<ReturnType<typeof gateway.reads>>>([]),
    [index, setIndex] = useState(0),
    [summary, setSummary] = useState(''),
    [expected, setExpected] = useState(''),
    [actual, setActual] = useState(''),
    [requestKey, setRequestKey] = useState(() => createSecureUuid())
  const selectedRead = reads[index]
  function readSummary(read: (typeof reads)[number], i: number) {
    const name = read.name.length > 24 ? t('shortName', { name: read.name.slice(0, 24) }) : read.name
    const time = t.formatDate(read.loadedAt)
    return t('readOption', { index: i + 1, name, time })
  }
  async function show() {
    setOpen(true)
    setBusy(true)
    setError('')
    setReads([])
    try {
      setReads(await gateway.reads())
      setIndex(0)
    } catch {
      setError(t('failure'))
    } finally {
      setBusy(false)
    }
  }
  async function submit() {
    const read = reads[index]
    if (!read) return
    setBusy(true)
    setError('')
    try {
      await gateway.act('feedback', {
        requestKey,
        projectId: read.projectId,
        skillId: read.skillId,
        executionId: read.executionId,
        versionId: read.versionId,
        summary,
        expected,
        actual,
        share: 'summary_and_execution_reference'
      })
      setOpen(false)
      setRequestKey(createSecureUuid())
      setSummary('')
      setExpected('')
      setActual('')
      updated()
    } catch {
      setError(t('failure'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button disabled={busy} onClick={() => void show()}>
        {t('sendFeedback')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value)
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col sm:max-w-lg">
          <DialogHeader className="min-w-0 shrink-0 pr-8 [overflow-wrap:anywhere]">
            <DialogTitle className="leading-snug">{t('sendFeedback')}</DialogTitle>
            <DialogDescription>{t('sharing')}</DialogDescription>
          </DialogHeader>
          <div className="-m-1 grid min-h-0 min-w-0 grid-cols-1 gap-4 overflow-y-auto p-1">
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {busy && (
              <p role="status" className="text-sm">
                {t('loading')}
              </p>
            )}
            {!busy && !reads.length && <p className="text-sm leading-6">{t('noReads')}</p>}
            {!!reads.length && (
              <>
                <Label htmlFor="feedback-read">{t('chooseRead')}</Label>
                <ViewSelect
                  disabled={busy}
                  id="feedback-read"
                  value={String(index)}
                  onValueChange={(value) => setIndex(Number(value))}
                  options={reads.map((read, i) => ({ value: String(i), label: readSummary(read, i) }))}
                />
                {selectedRead && (
                  <Collapsible className="min-w-0 text-sm [overflow-wrap:anywhere]">
                    <CollapsibleTrigger asChild>
                      <Button
                        variant="ghost"
                        className="group h-auto w-full min-w-0 justify-start whitespace-normal text-left text-muted-foreground"
                      >
                        <ChevronRight aria-hidden="true" className="shrink-0 group-data-[state=open]:rotate-90" />
                        {t('readDetails')}
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <dl className="mt-3 grid min-w-0 grid-cols-1 gap-1">
                        <dt className="text-muted-foreground">{t('name')}</dt>
                        <dd>{selectedRead.name}</dd>
                        <dt className="mt-2 text-muted-foreground">{t('skillId')}</dt>
                        <dd>{selectedRead.skillId}</dd>
                        <dt className="mt-2 text-muted-foreground">{t('loadedAt')}</dt>
                        <dd>{selectedRead.loadedAt}</dd>
                        <dt className="mt-2 text-muted-foreground">{t('executionId')}</dt>
                        <dd>{selectedRead.executionId}</dd>
                        <dt className="mt-2 text-muted-foreground">{t('versionId')}</dt>
                        <dd>{selectedRead.versionId}</dd>
                      </dl>
                    </CollapsibleContent>
                  </Collapsible>
                )}
                <Label htmlFor="feedback-summary">{t('summary')}</Label>
                <Input
                  disabled={busy}
                  id="feedback-summary"
                  maxLength={1000}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                />
                <Label htmlFor="feedback-expected">{t('expected')}</Label>
                <Textarea
                  disabled={busy}
                  id="feedback-expected"
                  className="min-w-0 max-w-full resize-y"
                  maxLength={2000}
                  value={expected}
                  onChange={(e) => setExpected(e.target.value)}
                />
                <Label htmlFor="feedback-actual">{t('actual')}</Label>
                <Textarea
                  disabled={busy}
                  id="feedback-actual"
                  className="min-w-0 max-w-full resize-y"
                  maxLength={2000}
                  value={actual}
                  onChange={(e) => setActual(e.target.value)}
                />
              </>
            )}
          </div>
          <DialogFooter className="min-w-0 shrink-0">
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={busy || !reads[index] || !summary.trim() || !expected.trim() || !actual.trim()}
              onClick={() => void submit()}
            >
              {t('sendFeedback')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
