import { Button, Checkbox, Label, RadioGroup, RadioGroupItem } from '@xpert-ai/shadcn-ui'
import { t } from '../i18n'
import { label, typeKey } from './project-setup'
import { targetKey, type useProjectSetup } from './useProjectSetup'
import { Picker, PipelineFields } from './PipelineFields'

type Setup = ReturnType<typeof useProjectSetup>
function Retry({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
      {t('Could not load project options.')}
      <Button type="button" variant="outline" onClick={retry}>
        {t('Retry')}
      </Button>
    </div>
  )
}
export function ProjectTypeField({ setup }: { setup: Setup }) {
  const { types, type } = setup
  if (types.error) return <Retry retry={types.retry} />
  if (types.loading) return <p role="status">{t('Loading…')}</p>
  return (
    <>
      <Picker
        title={t('Project type')}
        value={type && typeKey(type)}
        change={setup.chooseType}
        options={(types.data ?? []).map((t) => ({
          value: typeKey(t),
          label: [label(t.applicationTitle), label(t.title)].filter(Boolean).join(' / ')
        }))}
      />
      {!type && (
        <p role="alert" className="text-sm text-destructive">
          {t('Choose an available project type.')}
        </p>
      )}
    </>
  )
}

export function ProjectSetupFields({ setup }: { setup: Setup }) {
  const {
    type,
    options,
    installations,
    installation,
    scenario,
    target,
    entry,
    selection,
    select,
    preview,
    edits,
    edit,
    query
  } = setup
  if (!type || type.general || (options.data?.declared === false && !selection.sopKey)) return null
  const pipeline = preview?.initialPipeline
  const needsChoice = preview?.slots.some((slot) => slot.candidates.length !== 1)
  const roles = preview?.slots.map(
    (slot) => slot.candidates.find((item) => preview.appointmentIds[slot.slot] === item.appointmentId)?.xpertId
  )
  const other = preview?.additions.filter(
    (item) => !roles?.includes(item.xpertId) && item.xpertId !== preview.launchAssistant?.xpertId
  )
  return (
    <section className="space-y-3 rounded-xl border bg-muted/20 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{t('Initial SOP')}</h3>
        <Label className="cursor-pointer font-normal text-muted-foreground">
          <Checkbox checked={setup.skip} onCheckedChange={(checked) => select({ skip: checked === true })} />
          {t('Skip pipeline setup')}
        </Label>
      </div>
      {!setup.skip && (
        <>
          {options.loading && <p role="status">{t('Loading…')}</p>}
          {options.error && <Retry retry={options.retry} />}
          {setup.missingPreset && (
            <p role="alert" className="text-destructive">
              {t('The requested SOP is unavailable for this project type.')}
            </p>
          )}
          {options.data?.declared && !installations?.length && (
            <p role="status">{t('No eligible installation or published entry assistant was found.')}</p>
          )}
          {!!installations?.length && (
            <>
              {installations.length > 1 && (
                <div className="space-y-2">
                  <div className="font-medium">{t('Application installation')}</div>
                  <RadioGroup
                    aria-label={t('Application installation')}
                    orientation="horizontal"
                    className="flex flex-wrap gap-x-6 gap-y-3"
                    value={installation?.scope ?? ''}
                    onValueChange={(scope) => {
                      const next = installations.find((item) => item.scope === scope)
                      const sopKey = next?.scenarios.find((s) => s.sopKey === selection.sopKey)?.sopKey
                      select({ scope, sopKey })
                    }}
                  >
                    {installations.map(({ scope }) => (
                      <Label key={scope} className="cursor-pointer font-normal">
                        <RadioGroupItem value={scope} />
                        {scope === 'personal' ? t('Personal installation') : t('Organization installation')}
                      </Label>
                    ))}
                  </RadioGroup>
                </div>
              )}
              {installation &&
                (installation.scenarios.length > 1 ? (
                  <Picker
                    title={t('SOP')}
                    searchLabel={t('Search SOPs')}
                    value={scenario?.sopKey}
                    options={installation.scenarios.map((s) => ({ value: s.sopKey, label: label(s.title) }))}
                    change={(sopKey) => select({ scope: installation.scope, sopKey })}
                  />
                ) : scenario ? (
                  <p className="font-medium">{label(scenario.title)}</p>
                ) : null)}
              {setup.missingPreset && (
                <Button type="button" variant="outline" onClick={() => select({})}>
                  {t('Choose another SOP')}
                </Button>
              )}
              {scenario &&
                (scenario.targets.length > 1 ? (
                  <Picker
                    title={t('Pipeline template')}
                    searchLabel={t('Search pipeline templates')}
                    value={target && targetKey(target)}
                    options={scenario.targets.map((item) => ({
                      value: targetKey(item),
                      label: label(item.title) + ' · ' + item.version
                    }))}
                    change={(target) => select({ scope: installation?.scope, sopKey: scenario.sopKey, target })}
                  />
                ) : (
                  target && (
                    <p className="text-muted-foreground">
                      {label(target.title)} · {target.version}
                    </p>
                  )
                ))}
              {scenario && scenario.entries.length > 1 && (
                <Picker
                  title={t('Entry assistant')}
                  value={entry?.xpertId}
                  options={scenario.entries.map((a) => ({ value: a.xpertId, label: a.title }))}
                  change={(entry) => select({ ...selection, entry })}
                />
              )}
            </>
          )}
          {query.loading && !preview && <p role="status">{t('Loading…')}</p>}
          {query.error && <Retry retry={query.retry} />}
          {preview && (
            <>
              {preview.launchAssistant && (
                <p>{t('Opens {{name}} after creation', { name: preview.launchAssistant.title })}</p>
              )}
              <details open={needsChoice} className="space-y-2">
                <summary className="cursor-pointer font-medium text-primary">
                  {t('{{count}} assistants to add · {{roles}} roles', {
                    count: preview.additions.length,
                    roles: preview.slots.length
                  })}
                </summary>
                {other?.map((item) => (
                  <div key={item.xpertId}>{item.title}</div>
                ))}
                {preview.slots.map(({ slot, label: role, candidates }) =>
                  candidates.length > 1 ? (
                    <Picker
                      key={slot}
                      title={label(role)}
                      value={edits.appointments?.[slot] ?? preview.appointmentIds[slot]}
                      options={candidates.map((item) => ({ value: item.appointmentId, label: item.title }))}
                      change={(id) => edit({ appointments: { ...edits.appointments, [slot]: id } })}
                    />
                  ) : (
                    <div key={slot} className="flex justify-between gap-3">
                      <span className="text-muted-foreground">{label(role)}</span>
                      {candidates[0]?.title ?? <span className="text-destructive">{t('No available assistant')}</span>}
                    </div>
                  )
                )}
              </details>
              {pipeline && (
                <PipelineFields
                  pipeline={pipeline}
                  settings={edits.settings ?? pipeline.settings}
                  change={(settings) => edit({ settings })}
                />
              )}
              {!query.loading && !query.error && !!preview.issues.length && (
                <p role="alert" className="text-destructive">
                  {preview.issues.some((i) => i.code === 'ROLE_UNAVAILABLE')
                    ? t('Check role appointments in the selected installation.')
                    : preview.issues.some((i) => i.code === 'APPOINTMENT_REQUIRED')
                      ? t('Select an assistant for each role.')
                      : t('Check the selected SOP and pipeline settings.')}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {t('Only settings are saved. Send your request to start the pipeline.')}
              </p>
            </>
          )}
        </>
      )}
    </section>
  )
}
