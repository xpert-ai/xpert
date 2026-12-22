import { useEffect, useMemo, useState } from 'react'
import type { ProjectSetupInitialSettings, ProjectSetupPreview } from '@xpert-ai/contracts'
import { invoke } from '../host'
import { confirmation, typeKey, type CreationDetails, type ProjectPreset } from './project-setup'

// Keep a form visible while editing, but never confirm a response to a previous request.
function useQuery<T>(load: (() => Promise<T>) | undefined, delay = 0) {
  const [revision, reload] = useState(0)
  const [result, setResult] = useState<{ load: typeof load; revision: number; data?: T; error?: boolean }>()
  useEffect(() => {
    if (!load) return
    let active = true
    const run = () =>
      void load().then(
        (data) => {
          if (active) setResult({ load, revision, data })
        },
        () => {
          if (active) setResult({ load, revision, error: true })
        }
      )
    const timer = delay ? setTimeout(run, delay) : undefined
    if (!delay) run()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [load, revision, delay])
  const current = result && load && result.load === load && result.revision === revision ? result : undefined
  return { data: current?.data, error: current?.error, loading: !!load && !current, retry: () => reload((n) => n + 1) }
}

type Selection = { scope?: string; sopKey?: string; target?: string; entry?: string; skip?: boolean }
type Edits = { appointments?: Record<string, string>; settings?: ProjectSetupInitialSettings }
function only<T>(items?: T[]) {
  return items?.length === 1 ? items[0] : undefined
}
export function useProjectSetup(details: CreationDetails, preset?: ProjectPreset) {
  const { organizationId, name, description, managementMode } = details
  const [typeId, setTypeId] = useState(preset ? typeKey(preset) : '')
  const [selection, setSelection] = useState<Selection>({ sopKey: preset?.sopKey })
  const [edits, setEdits] = useState<Edits>({})
  const [requestId] = useState(() => crypto.randomUUID())
  const types = useQuery(useMemo(() => () => invoke('projectCreationTypes', { organizationId }), [organizationId]))
  const type = types.data?.find((t) => (typeId ? typeKey(t) === typeId : t.general))
  const projectType = useMemo(
    () => type && { applicationKey: type.applicationKey, projectTypeKey: type.projectTypeKey },
    [type]
  )
  const options = useQuery(
    useMemo(
      () =>
        projectType && !type?.general
          ? () => invoke('projectSetupOptions', { organizationId, projectType })
          : undefined,
      [organizationId, projectType, type]
    )
  )
  const installations = options.data?.installations
  const eligible =
    selection.sopKey && !selection.scope
      ? installations?.filter((row) => row.scenarios.some((s) => s.sopKey === selection.sopKey))
      : installations
  const installation = selection.scope ? installations?.find((row) => row.scope === selection.scope) : only(eligible)
  const scenarios = installation?.scenarios
  const scenario = selection.sopKey ? scenarios?.find((row) => row.sopKey === selection.sopKey) : only(scenarios)
  const target = selection.target
    ? scenario?.targets.find((row) => targetKey(row) === selection.target)
    : only(scenario?.targets)
  const entry = selection.entry
    ? scenario?.entries.find((row) => row.xpertId === selection.entry)
    : only(scenario?.entries)
  const skip = !!selection.skip
  const plain = skip || (!selection.sopKey && (type?.general || options.data?.declared === false))
  const input = useMemo(() => {
    if (!entry || !scenario || !target || !projectType || plain) return
    const { contributionKey, templateRef } = target
    return {
      organizationId,
      name,
      description,
      managementMode,
      requestId,
      projectType,
      entryXpertId: entry.xpertId,
      choice: { sopKey: scenario.sopKey, contributionKey, templateRef },
      appointmentIds: edits.appointments,
      initialSettings: edits.settings
    }
  }, [entry, scenario, target, projectType, plain, organizationId, name, description, managementMode, requestId, edits])
  const query = useQuery(
    useMemo(() => (input ? () => invoke('previewProjectSetup', input) : undefined), [input]),
    180
  )
  const [previous, setPrevious] = useState<ProjectSetupPreview>()
  useEffect(() => {
    if (query.data) setPrevious(query.data)
  }, [query.data])
  const preview = query.data
  const confirmed = confirmation(preview, input?.choice)
  const command = input && confirmed && preview ? { input: { ...input, ...confirmed }, preview } : undefined
  function select(next: Selection) {
    setSelection(next)
    setEdits({})
    setPrevious(undefined)
  }
  const missingPreset =
    !!selection.sopKey &&
    !!options.data &&
    !installations?.some((row) => row.scenarios.some((s) => s.sopKey === selection.sopKey))
  return {
    types,
    type,
    projectType,
    chooseType: (id: string) => {
      setTypeId(id)
      select({})
    },
    options,
    installations,
    installation,
    scenario,
    entry,
    target,
    select,
    selection,
    skip,
    plain,
    missingPreset,
    query,
    preview: preview ?? (input ? previous : undefined),
    edit: (changes: Edits) => setEdits((old) => ({ ...old, ...changes })),
    edits,
    ready: !!type && (!!plain || !!command),
    command
  }
}
export const targetKey = (item: { contributionKey: string; templateRef: string }) =>
  JSON.stringify([item.contributionKey, item.templateRef])
