import { inject } from '@angular/core'
import { type ActivatedRouteSnapshot, Router } from '@angular/router'

/** Keep bookmarks scoped to their original workspace. Desktop setup links require the management page's target checks. */
export function redirectConnectorCatalog(route: Pick<ActivatedRouteSnapshot, 'params' | 'queryParams' | 'fragment'>) {
  const router = inject(Router)
  const { search, provider } = route.queryParams
  const workspaceId = route.params['id'] || route.queryParams['workspaceId']
  if (provider && workspaceId) {
    return router.createUrlTree(['/xpert/w', workspaceId, 'connectors'], {
      queryParams: route.queryParams,
      fragment: route.fragment ?? undefined
    })
  }
  return router.createUrlTree(['/explore'], { queryParams: { tab: 'connectors', workspaceId, search } })
}
