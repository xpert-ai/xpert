import { inject } from '@angular/core'
import { CanMatchFn, Router } from '@angular/router'
import { Store } from '@cloud/app/@core/state'
import { z } from 'zod/v3'

// Choose the credential boundary before FeaturesComponent can bootstrap a member or change organizations.
// Only a project detail can bypass the member layout. Lists, invitations and analysis keep their guards.
export const matchProjectVisitor: CanMatchFn = (_, segments) => {
  const id = segments[1]?.path
  if (!id || !z.string().uuid().safeParse(id).success) return false
  const query = inject(Router).currentNavigation()?.extractedUrl.queryParamMap
  return query?.getAll('access').includes('public') || !inject(Store).token
}
