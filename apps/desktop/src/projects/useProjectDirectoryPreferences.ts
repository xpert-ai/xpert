import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '../host'
import { t } from '../i18n'
import { defaultProjectPreferences, type ProjectDirectoryPreferences } from './project-directory-model'

export function useProjectDirectoryPreferences(organizationId: string | null) {
  const [value, setValue] = useState(defaultProjectPreferences)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const generation = useRef(0)
  const saving = useRef(false)
  useEffect(() => {
    const version = ++generation.current
    setValue(defaultProjectPreferences)
    setReady(false)
    saving.current = false
    setBusy(false)
    setError('')
    if (organizationId)
      void invoke('projectDirectoryPreferences', { organizationId })
        .then((value) => {
          if (generation.current === version) {
            setValue(value)
            setReady(true)
          }
        })
        .catch((reason: Error) => {
          if (generation.current === version) setError(reason.message)
        })
    return () => {
      generation.current++
    }
  }, [organizationId, revision])
  const save = useCallback(
    async (next: ProjectDirectoryPreferences) => {
      if (!organizationId || !ready || saving.current) return
      const version = generation.current
      saving.current = true
      setBusy(true)
      setError('')
      try {
        const saved = await invoke('saveProjectDirectoryPreferences', { organizationId, preferences: next })
        if (generation.current === version) setValue(saved)
      } catch (reason) {
        if (generation.current === version)
          setError(reason instanceof Error ? reason.message : t('The operation failed. Please retry.'))
      } finally {
        if (generation.current === version) {
          saving.current = false
          setBusy(false)
        }
      }
    },
    [organizationId, ready]
  )
  return { value, ready, busy, error, save, reload: () => setRevision((value) => value + 1) }
}
