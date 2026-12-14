import { HttpClient } from '@angular/common/http'
import { inject } from '@angular/core'
import { Route, Router, Routes } from '@angular/router'
import { PublicProjectSessionService } from '@cloud/app/@core/services/public-project-session.service'
import { ViewExtensionApiService } from '@cloud/app/@core/services/view-extension-api.service'
import { PageLeaveService } from '../../@core/services/page-leave.service'
import { XpertProjectContentComponent } from './project-content.component'
import { ProjectAccessContext } from './project-access'
import { XpertProjectApiService } from './project-api.service'
import { XpertProjectFacade } from './project.facade'
import { projectEntryScopeGuard } from './project-entry-scope.guard'
import { XpertProjectApplicationComponent } from './project-application.component'
import { XpertProjectListComponent } from './project-list.component'
import { XpertProjectOverviewComponent } from './project-overview.component'
import { XpertProjectShellComponent } from './project-shell.component'
import { XpertProjectTasksComponent } from './project-tasks.component'
import { XpertProjectInvitationAcceptComponent } from './project-invitation-accept.component'

// One detail page and one child route table for both layouts.
const detail: Route = {
  path: ':id',
  runGuardsAndResolvers: 'paramsOrQueryParamsChange',
  component: XpertProjectShellComponent,
  data: { title: 'Project workspace' },
  children: [
    { path: '', component: XpertProjectOverviewComponent, pathMatch: 'full', data: { title: 'Project overview' } },
    { path: 'plan', redirectTo: 'timeline', pathMatch: 'full' },
    // The shell keeps these iframe tabs attached. Detaching a routed view reloads its document.
    { path: 'timeline', children: [], data: { title: 'Project tasks & timeline' } },
    { path: 'pipelines', children: [], data: { title: 'Project pipelines' } },
    { path: 'application', component: XpertProjectApplicationComponent, data: { title: 'Project application' } },
    { path: 'tasks', component: XpertProjectTasksComponent, data: { title: 'Project conversations' } },
    { path: 'assets', redirectTo: 'files', pathMatch: 'full' },
    {
      path: 'library',
      component: XpertProjectContentComponent,
      data: { title: 'Project library' },
      runGuardsAndResolvers: 'always',
      canActivate: [() => inject(PageLeaveService).prepareLeave()],
      canDeactivate: [(component: XpertProjectContentComponent) => component.prepareLeave()]
    },
    { path: 'files', children: [], data: { title: 'Project files' } },
    { path: 'config', children: [], data: { title: 'Project configuration' } }
  ]
}

export const routes: Routes = [
  { path: '', component: XpertProjectListComponent, data: { title: 'Projects' } },
  {
    path: 'execution-analysis',
    loadComponent: () =>
      import('./project-execution-analysis.component').then((m) => m.XpertProjectExecutionAnalysisComponent),
    data: { title: 'Project execution analysis' }
  },
  {
    path: 'invitations/accept',
    component: XpertProjectInvitationAcceptComponent,
    data: { title: 'Project invitation' }
  },
  { ...detail, canActivate: [projectEntryScopeGuard] }
]

// Keep visitor credentials and the facade outside the signed-in application injector.
export const visitorLayout: Routes = [
  {
    ...detail,
    providers: [
      PublicProjectSessionService,
      ProjectAccessContext,
      { provide: HttpClient, useFactory: () => new HttpClient(inject(PublicProjectSessionService)) },
      XpertProjectApiService,
      XpertProjectFacade,
      ViewExtensionApiService
    ],
    canActivateChild: [
      (child) => {
        const path = child.routeConfig?.path ?? ''
        if (inject(ProjectAccessContext).canEnter(path)) return true
        return inject(Router).createUrlTree(['/project', child.parent!.paramMap.get('id')], {
          queryParams: { access: 'public' }
        })
      }
    ]
  }
]
