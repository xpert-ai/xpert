import { NgModule } from '@angular/core'
import { ExtraOptions, RouterModule, Routes } from '@angular/router'
import { SelectivePreloadingStrategy } from './@core/routing/selective-preloading-strategy'
import { SignInSuccessComponent } from './@core/auth/signin-success'
import { matchProjectVisitor } from './features/project/project-access.guard'
import { authGuard } from './@core/auth/auth.guard'

const routes: Routes = [
  {
    path: 's/:token',
    loadComponent: () =>
      import('./shared-conversation/shared-conversation.component').then((m) => m.SharedConversationComponent)
  },
  {
    path: 'onboarding',
    loadChildren: () => import('./onboarding/onboarding.module').then((m) => m.OnboardingModule)
  },
  {
    path: 'auth',
    loadChildren: () => import('@cloud/app/auth').then((m) => m.XpAuthModule)
  },
  {
    path: 'artifacts/auth/:artifactLinkSlug',
    canActivate: [authGuard],
    loadComponent: () => import('./artifacts/artifact-share-auth.component').then((m) => m.ArtifactShareAuthComponent)
  },
  {
    path: 'artifacts/view/:artifactLinkSlug',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./artifacts/presentation/artifact-share-page.component').then((m) => m.ArtifactSharePageComponent)
  },
  {
    path: 'artifacts/library/:id',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./artifacts/presentation/artifact-library-page.component').then((m) => m.ArtifactLibraryPageComponent)
  },
  {
    path: 'artifacts/open/:artifactLinkSlug',
    data: { tokenAccess: true },
    loadComponent: () =>
      import('./artifacts/presentation/artifact-share-page.component').then((m) => m.ArtifactSharePageComponent)
  },
  {
    // Compatibility for links issued before the presentation route was renamed.
    path: 'artifacts/token/:artifactLinkSlug',
    data: { tokenAccess: true },
    loadComponent: () =>
      import('./artifacts/presentation/artifact-share-page.component').then((m) => m.ArtifactSharePageComponent)
  },
  {
    path: 'artifacts/snapshot/:artifactLinkSlug',
    data: { snapshot: true },
    loadComponent: () =>
      import('./artifacts/presentation/artifact-share-page.component').then((m) => m.ArtifactSharePageComponent)
  },
  { path: 'sign-in/success', component: SignInSuccessComponent },
  {
    path: 'project',
    canMatch: [matchProjectVisitor],
    loadChildren: () => import('./features/project/routes').then((m) => m.visitorLayout)
  },
  {
    path: 'x-chatkit',
    loadChildren: () => import('./xpert/chatkit/routes').then((m) => m.routes)
  },
  {
    path: 'x',
    loadChildren: () => import('./xpert/routes').then((m) => m.routes)
  },
  {
    path: 'plugins/marketplace',
    loadComponent: () =>
      import('./plugin-marketplace/public-plugin-marketplace-page.component').then(
        (m) => m.PublicPluginMarketplacePageComponent
      )
  },
  {
    path: '',
    loadChildren: () => import('./features/features.module').then((m) => m.FeaturesModule)
  },
  // { path: '', redirectTo: 'pages', pathMatch: 'full' },
  { path: '**', redirectTo: '' }
]

const config: ExtraOptions = {
  useHash: false,
  preloadingStrategy: SelectivePreloadingStrategy
}

@NgModule({
  imports: [RouterModule.forRoot(routes, config)],
  exports: [RouterModule]
})
export class AppRoutingModule {}
