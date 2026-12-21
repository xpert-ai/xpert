import { useEffect, useRef, useState } from 'react'
import { HostError, invoke } from '../host'
import { t } from '../i18n'
import type { ModelOption } from '../catalog/model-options'
import type { RoleChoice } from '../usage/management'
import { providerIconUrl } from './Provider'

type Catalog = { models: ModelOption[] } | { error: string }

// Share one request between roles of the same type for the lifetime of this editor.
export function useDefaultModelCatalogs(rows: RoleChoice[], generation: number, apiBase: string, onDenied: () => void) {
  const [catalogs, setCatalogs] = useState<Partial<Record<RoleChoice['modelType'], Catalog>>>({})
  const requested = useRef(new Set<RoleChoice['modelType']>())
  useEffect(() => {
    for (const { role, modelType, mode, id } of rows) {
      if ((mode !== 'fixed' && !id) || requested.current.has(modelType)) continue
      requested.current.add(modelType)
      void invoke('organizationModelOptions', { generation, role }).then(
        (options) => {
          const models = options.map((model) =>
            model.provider?.id
              ? {
                  ...model,
                  provider: { ...model.provider, iconUrl: providerIconUrl(apiBase, model.provider.id) }
                }
              : model
          )
          setCatalogs((previous) => ({ ...previous, [modelType]: { models } }))
        },
        (error) => {
          if (error instanceof HostError && error.status === 403) return onDenied()
          const message = error instanceof HostError ? error.message : t('The operation failed. Please retry.')
          setCatalogs((previous) => ({ ...previous, [modelType]: { error: message } }))
        }
      )
    }
  }, [apiBase, generation, rows, onDenied, catalogs])
  function retry(type: RoleChoice['modelType']) {
    requested.current.delete(type)
    setCatalogs((previous) => ({ ...previous, [type]: undefined }))
  }
  return { catalogs, retry }
}
