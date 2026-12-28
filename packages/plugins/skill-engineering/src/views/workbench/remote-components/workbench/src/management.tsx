import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import React, { useState } from 'react'
import {
  Button,
  Input,
  Label,
  Checkbox,
  Textarea,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@xpert-ai/shadcn-ui'
import {
  registerManagedSkillSchema,
  skillEvaluationSuiteSchema,
  type ManagedSkillDetail,
  type SkillRegistrationOptions
} from '@xpert-ai/contracts'
import { gateway } from './gateway'
import type { Labels } from './labels'
import { ViewSelect } from './view-select'

export function Registration({
  options,
  text: t,
  updated,
  inspect
}: {
  options: SkillRegistrationOptions | null
  text: Labels
  updated(): void
  inspect(id: string): void
}) {
  const [name, setName] = useState(''),
    [description, setDescription] = useState(''),
    [repositoryId, setRepository] = useState(''),
    [commit, setCommit] = useState(''),
    [path, setPath] = useState(''),
    [reviewers, setReviewers] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  if (!options) return <p className="mt-6 text-sm text-muted-foreground">{t('setupHint')}</p>
  if (options.existingSkillId)
    return (
      <div className="mt-6 space-y-4">
        <p>{t('setupBound')}</p>
        <Button onClick={() => inspect(options.existingSkillId!)}>{t('inspect')}</Button>
      </div>
    )
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError('')
    const parsed = registerManagedSkillSchema.safeParse({
      engineeringProjectId: options!.project.id,
      name,
      description,
      source: { repositoryId, commit, skillPath: path },
      reviewerIds: reviewers
    })
    if (!parsed.success) {
      setError(t('invalid'))
      return
    }
    setBusy(true)
    try {
      await gateway.act('register', parsed.data)
      updated()
    } catch {
      setError(t('failure'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="mt-6 max-w-2xl space-y-5" onSubmit={submit}>
      <p className="text-sm leading-6 text-muted-foreground">{t('setupHint')}</p>
      <p className="font-medium [overflow-wrap:anywhere]">{options.project.name}</p>
      <div className="space-y-2">
        <Label htmlFor="registration-name">{t('name')}</Label>
        <Input
          disabled={busy}
          id="registration-name"
          required
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="registration-description">{t('description')}</Label>
        <Textarea
          disabled={busy}
          id="registration-description"
          required
          maxLength={2000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="registration-repository">{t('repository')}</Label>
        <ViewSelect
          disabled={busy}
          id="registration-repository"
          required
          value={repositoryId}
          onValueChange={setRepository}
          placeholder={t('emptySelection')}
          emptyLabel={t('emptySelection')}
          options={options.repositories.map((item) => ({ value: item.id, label: item.name }))}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="registration-commit">{t('commit')}</Label>
        <Input
          disabled={busy}
          id="registration-commit"
          required
          pattern="[a-f0-9]{40}"
          maxLength={40}
          value={commit}
          onChange={(e) => setCommit(e.target.value.trim())}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="registration-path">{t('path')}</Label>
        <Input
          disabled={busy}
          id="registration-path"
          required
          maxLength={512}
          value={path}
          onChange={(e) => setPath(e.target.value)}
        />
      </div>
      <fieldset className="space-y-3">
        <legend className="mb-3 text-sm font-medium">{t('reviewers')}</legend>
        {options.reviewers.map((person) => (
          <div className="flex min-h-11 items-center gap-3" key={person.id}>
            <Checkbox
              disabled={busy}
              id={`reviewer-${person.id}`}
              checked={reviewers.includes(person.id)}
              onCheckedChange={(checked) =>
                setReviewers(checked === true ? [...reviewers, person.id] : reviewers.filter((id) => id !== person.id))
              }
            />
            <Label htmlFor={`reviewer-${person.id}`} className="min-w-0 [overflow-wrap:anywhere]">
              {person.name}
            </Label>
          </div>
        ))}
        {!options.reviewers.length && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy || !reviewers.length}>
        {t('register')}
      </Button>
    </form>
  )
}

export function Evaluation({ skill, text: t, updated }: { skill: ManagedSkillDetail; text: Labels; updated(): void }) {
  const [open, setOpen] = useState(false),
    [interpreter, setInterpreter] = useState('python3'),
    [entrypoint, setEntry] = useState(''),
    [cases, setCases] = useState('[]'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [requestId, setRequestId] = useState(() => createSecureUuid())
  async function freeze() {
    setError('')
    let input
    try {
      input = skillEvaluationSuiteSchema.parse({
        requestId,
        expectedRevision: skill.revision,
        interpreter,
        entrypoint,
        cases: JSON.parse(cases)
      })
    } catch {
      setError(t('invalid'))
      return
    }
    setBusy(true)
    try {
      await gateway.act('freeze-evaluation', { skillId: skill.id, ...input })
      setOpen(false)
      setRequestId(createSecureUuid())
      updated()
    } catch {
      setError(t('failure'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t('evaluation')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value)
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col sm:max-w-2xl">
          <DialogHeader className="min-w-0 shrink-0 pr-8 [overflow-wrap:anywhere]">
            <DialogTitle className="leading-snug">{t('evaluation')}</DialogTitle>
            <DialogDescription>{t('evaluationHint')}</DialogDescription>
          </DialogHeader>
          <div className="-m-1 grid min-h-0 min-w-0 grid-cols-1 gap-4 overflow-y-auto p-1">
            <div className="space-y-2">
              <Label htmlFor="evaluation-entrypoint">{t('entrypoint')}</Label>
              <Input
                disabled={busy}
                id="evaluation-entrypoint"
                value={entrypoint}
                maxLength={512}
                onChange={(e) => setEntry(e.target.value)}
              />
            </div>
            <ViewSelect
              disabled={busy}
              aria-label={t('interpreter')}
              value={interpreter}
              onValueChange={setInterpreter}
              options={[
                { value: 'python3', label: t('interpreterPython') },
                { value: 'node', label: t('interpreterNode') }
              ]}
            />
            <div className="space-y-2">
              <Label htmlFor="evaluation-cases">{t('cases')}</Label>
              <Textarea
                disabled={busy}
                id="evaluation-cases"
                className="field-sizing-fixed h-48 min-h-48 max-h-48 resize-none overflow-auto font-mono text-xs"
                maxLength={4 * 1024 * 1024}
                value={cases}
                onChange={(e) => setCases(e.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="min-w-0 shrink-0">
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button disabled={busy} onClick={() => void freeze()}>
              {t('freeze')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
