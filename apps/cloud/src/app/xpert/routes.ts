import { HttpErrorResponse } from '@angular/common/http'
import { inject } from '@angular/core'
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  RedirectFunction,
  Router,
  RouterStateSnapshot,
  Routes
} from '@angular/router'
import { firstValueFrom } from 'rxjs'
import { XpertAPIService } from '../@core'

export const authGuard: CanActivateFn = async (route: ActivatedRouteSnapshot, state: RouterStateSnapshot) => {
  const xpertService = inject(XpertAPIService)
  const router = inject(Router)
  const nameParam = route.paramMap.get('name')
  const projectId = route.paramMap.get('projectId')

  try {
    const xpert = nameParam ? await firstValueFrom(xpertService.getChatApp(nameParam, projectId ?? undefined)) : null
    // An older API may return unscoped metadata. Never mount an account session for a public project URL.
    if (projectId && (!xpert?.app?.public || xpert.publicProject?.id !== projectId)) {
      route.data = { ...route.data, xpert: null, chatAppErrorStatus: 403 }
      return true
    }
    route.data = { ...(route.data ?? {}), xpert, chatAppErrorStatus: xpert ? null : 404 }
  } catch (error) {
    if (!projectId && error instanceof HttpErrorResponse && error.status === 401) {
      return router.createUrlTree(['/auth/login'], { queryParams: { returnUrl: state.url } })
    }
    route.data = {
      ...(route.data ?? {}),
      xpert: null,
      chatAppErrorStatus: error instanceof HttpErrorResponse ? error.status : 500
    }
  }

  return true
}

export const redirectLegacyPublicChatkitRoute: RedirectFunction = ({ params, queryParams, fragment }) => {
  const router = inject(Router)
  const name = typeof params['name'] === 'string' ? params['name'] : ''
  const id = typeof params['id'] === 'string' ? params['id'] : null
  const commands = id ? ['/x-chatkit', 'x', name, 'c', id] : ['/x-chatkit', 'x', name]

  return router.createUrlTree(commands, {
    queryParams,
    fragment: fragment ?? undefined
  })
}

export const routes: Routes = [
  {
    path: ':name/c/:id',
    redirectTo: redirectLegacyPublicChatkitRoute
  },
  {
    path: ':name',
    redirectTo: redirectLegacyPublicChatkitRoute
  }
]
