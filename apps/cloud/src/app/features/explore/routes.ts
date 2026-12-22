import { Routes } from '@angular/router'
import type { ApplicationDetailComponent } from './app-detail/app-detail.component'
import { ExploreComponent } from './explore.component'

export const routes: Routes = [
  {
    path: 'templates/:templateId',
    loadComponent: () => import('./template-detail/template-detail.component').then((m) => m.TemplateDetailComponent),
    data: { title: 'Assistant Template', scopeContext: 'dual-scope' }
  },
  {
    path: 'apps/:appName',
    canDeactivate: [(component: ApplicationDetailComponent) => component.canLeave()],
    loadComponent: () => import('./app-detail/app-detail.component').then((m) => m.ApplicationDetailComponent),
    data: {
      title: 'App Detail',
      scopeContext: 'dual-scope'
    }
  },
  {
    path: '',
    component: ExploreComponent,
    data: {
      title: 'Explore Marketplace'
    }
  }
]
