import { NgModule } from '@angular/core'
import { RouterModule, Routes } from '@angular/router'
import { OnboardingComponent } from './onboarding.component'
import { WelcomeComponent } from './welcome/welcome.component'
import { onboardGuard } from '../@core/guards'
import { setupApplicationsGuard } from './apps/setup-applications.guard'
import { PluginApplicationService, PLUGIN_APPLICATION_API } from '../@core/services/plugin-application.service'
import { API_PREFIX } from '../@core/state/constants'
import { onboardingModelGuard } from './models/onboarding-model.guard'
import { authGuard } from '../@core/auth/auth.guard'

const routes: Routes = [
  {
    path: '',
    component: OnboardingComponent,
    children: [
      {
        path: '',
        component: WelcomeComponent,
        canActivate: [onboardGuard]
      },
      {
        path: 'tenant',
        loadComponent: () => import('./tenant-details/tenant-details.component').then((m) => m.TenantDetailsComponent),
        canActivate: [onboardGuard]
      },
      {
        path: 'models',
        canActivate: [authGuard, onboardingModelGuard],
        loadComponent: () => import('./models/onboarding-models.component').then((m) => m.OnboardingModelsComponent)
      },
      {
        path: 'apps',
        canActivate: [authGuard],
        canActivateChild: [setupApplicationsGuard],
        providers: [
          { provide: PLUGIN_APPLICATION_API, useValue: `${API_PREFIX}/system/setup/apps` },
          PluginApplicationService
        ],
        children: [
          {
            path: '',
            loadComponent: () =>
              import('./apps/setup-applications.component').then((m) => m.SetupApplicationsPageComponent)
          },
          { path: ':appName/install', pathMatch: 'full', redirectTo: '' },
          { path: ':appName', pathMatch: 'full', redirectTo: '' }
        ]
      },
      {
        path: 'plugins',
        pathMatch: 'full',
        redirectTo: 'apps'
      },
      {
        path: 'unknown',
        loadComponent: () => import('./unknown/unknown.component').then((m) => m.OnboardingUnknownComponent)
      }
    ]
  }
]

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule]
})
export class OnboardingRoutingModule {}
