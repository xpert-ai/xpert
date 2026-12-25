import { createWorkbenchHostAction } from './workbench-host-action'
import { TemplateInstallationService } from '../../@core/services/template-installation.service'
import { ViewExtensionApiService } from '../../@core/services/view-extension-api.service'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod'
import { DOCUMENT } from '@angular/common'
import { inject } from '@angular/core'
import { Router } from '@angular/router'
import { Store } from '../../@core'
import { XpertPublicationService } from '../../@core/services/xpert-publication.service'

export function injectAssistantSettingsCommands() {
  const publications = inject(XpertPublicationService)
  const store = inject(Store)
  const router = inject(Router)
  const document = inject(DOCUMENT)
  const views = inject(ViewExtensionApiService)
  const installations = inject(TemplateInstallationService)
  return {
    hostAction: createWorkbenchHostAction(views, document),
    /** Handle a target selected in Workbench using the signed-in user's session. */
    async target(payload: unknown) {
      const receipt = z.object({ receipt: z.string().uuid() }).strict().safeParse(payload)
      if (receipt.success) {
        const row = await installations.get(receipt.data.receipt)
        return {
          status: row.status,
          stage: row.stage,
          retryable: row.retryable,
          assistantId: row.status === 'succeeded' && row.assistantAvailability === 'available' ? row.assistantId : null
        }
      }
      const parsed = targetRequest.safeParse(payload)
      if (!parsed.success) return { success: false, code: 'invalid' }
      const { id, resource, parameters, action, input } = parsed.data
      // Use the signed-in browser session. Never forward an assistant client secret or a project scope.
      if (resource)
        return firstValueFrom(views.getViewData('agent', id, settingsKey, { parameters: { ...parameters, resource } }))
      if (action && input) return firstValueFrom(views.executeAction('agent', id, settingsKey, action, { input }))
      return { success: false, code: 'invalid' }
    },
    published(assistantId: string) {
      publications.changes$.next({ assistantId, organizationId: store.organizationId ?? null })
    },
    open(route: string[]) {
      const url = router.serializeUrl(router.createUrlTree(route))
      document.defaultView?.open(url, '_blank', 'noopener,noreferrer')
    }
  }
}

const settingsKey = 'platform.assistant-settings__settings'

/** Allow only the Settings resources and actions exposed to cross-assistant navigation. */
const targetRequest = z
  .object({
    id: z.string().uuid(),
    resource: z
      .enum(['settings', 'orchestration', 'dsl', 'revision', 'models', 'rules', 'publication', 'commands'])
      .optional(),
    parameters: z.record(z.string(), z.unknown()).optional(),
    action: z.enum(['save', 'editDsl', 'publish', 'resume', 'setLatest', 'deleteVersion', 'commands']).optional(),
    input: z.record(z.string(), z.unknown()).optional()
  })
  .strict()
