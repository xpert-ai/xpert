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
  return {
    published(assistantId: string) {
      publications.changes$.next({ assistantId, organizationId: store.organizationId ?? null })
    },
    open(route: string[]) {
      const url = router.serializeUrl(router.createUrlTree(route))
      document.defaultView?.open(url, '_blank', 'noopener,noreferrer')
    }
  }
}
