import { Routes } from '@angular/router'
import { inject } from '@angular/core'
import { PageLeaveService } from '../../@core/services/page-leave.service'
import { XpertProjectContentComponent } from './project-content.component'
import { projectEntryScopeGuard } from './project-entry-scope.guard'
import { XpertProjectTaskManagementComponent } from './project-task-management.component'
import { XpertProjectApplicationComponent } from './project-application.component'
import { XpertProjectFilesComponent } from './project-files.component'
import { XpertProjectConfigComponent } from './project-config.component'
import { XpertProjectListComponent } from './project-list.component'
import { XpertProjectOverviewComponent } from './project-overview.component'
import { XpertProjectShellComponent } from './project-shell.component'
import { XpertProjectTasksComponent } from './project-tasks.component'
import { XpertProjectInvitationAcceptComponent } from './project-invitation-accept.component'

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
  {
    path: ':id',
    canActivate: [projectEntryScopeGuard],
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
    component: XpertProjectShellComponent,
    data: { title: 'Project workspace' },
    children: [
      { path: '', component: XpertProjectOverviewComponent, pathMatch: 'full', data: { title: 'Project overview' } },
      { path: 'plan', redirectTo: 'timeline', pathMatch: 'full' },
      { path: 'timeline', component: XpertProjectTaskManagementComponent, data: { title: 'Project tasks & timeline' } },
      {
        path: 'pipelines',
        component: XpertProjectTaskManagementComponent,
        data: { title: 'Project pipelines', pipelineManagement: true }
      },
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
      { path: 'files', component: XpertProjectFilesComponent, data: { title: 'Project files' } },
      { path: 'config', component: XpertProjectConfigComponent, data: { title: 'Project configuration' } }
    ]
  }
]
