import { inject } from '@angular/core'
import { ActivatedRouteSnapshot, Router, Routes } from '@angular/router'
import { AppQuery, PersistQuery } from '@cloud/app/@core/state'
import { XpertWorkspaceAllComponent } from './all/all.component'
import { XpertWorkspaceApiToolsComponent } from './api-tools/tools.component'
import { XpertWorkspaceBuiltinToolsComponent } from './builtin-tools/tools.component'
import { XpertWorkspaceHomeComponent } from './home/home.component'
import { XpertWorkspaceKnowledgesComponent } from './knowledges/knowledges.component'
import { XpertWorkspaceKnowledgesPageComponent } from './knowledges/knowledges-page.component'
import { XpertWorkspaceMCPToolsComponent } from './mcp-tools/tools.component'
import { XpertWorkspaceXpertsComponent } from './xperts/xperts.component'
import { XpertWorkspaceDatabaseComponent } from './database/database.component'
import { BosiWorkspaceSkillsPageComponent } from './skills/bosi-skills-page.component'
import { XpertWorkspaceSkillsComponent } from './skills/skills.component'
import { XpertWorkspacePromptWorkflowsComponent } from './prompt-workflows/workflows.component'
import { redirectConnectorCatalog } from './connectors/connector-redirect'
import { XpertConnectorsComponent } from './connectors/connectors.component'
import { XpertWorkspaceFilesComponent } from './files/files.component'

function redirectToSelectedWorkspace(route: ActivatedRouteSnapshot) {
  const router = inject(Router)
  if (route.queryParamMap.get('section') === 'connectors') return redirectConnectorCatalog(route)
  const appQuery = inject(AppQuery)
  const persistQuery = inject(PersistQuery)
  const workspaceId = appQuery.getValue().selectedWorkspace?.id ?? persistQuery.getValue().workspaceId

  const section = route.queryParamMap.get('section')
  const routeSegment =
    section === 'skills'
      ? 'bosi-skills'
      : section === 'knowledges'
        ? 'bosi-knowledges'
        : section === 'files' || section === 'settings'
          ? section
          : null
  const target = routeSegment ? ['/xpert/w', workspaceId, routeSegment] : ['/xpert/w', workspaceId]

  return workspaceId ? router.createUrlTree(target) : true
}

export default [
  {
    path: '',
    component: XpertWorkspaceHomeComponent,
    canActivate: [redirectToSelectedWorkspace],
    data: {
      title: 'Expert Workspace',
      scopeContext: 'dual-scope'
    }
  },
  { path: ':id/bosi-connectors', redirectTo: redirectConnectorCatalog, pathMatch: 'full' },
  { path: ':id/clawxpert-connectors', redirectTo: redirectConnectorCatalog, pathMatch: 'full' },
  {
    path: ':id',
    component: XpertWorkspaceHomeComponent,
    data: {
      title: 'Expert Workspaces',
      scopeContext: 'dual-scope'
    },
    children: [
      {
        path: '',
        component: XpertWorkspaceAllComponent
      },
      {
        path: 'xperts',
        component: XpertWorkspaceXpertsComponent
      },
      {
        path: 'knowledges',
        component: XpertWorkspaceKnowledgesComponent
      },
      {
        path: 'clawxpert-knowledges',
        redirectTo: 'bosi-knowledges',
        pathMatch: 'full'
      },
      {
        path: 'bosi-knowledges',
        component: XpertWorkspaceKnowledgesPageComponent
      },
      {
        path: 'files',
        component: XpertWorkspaceFilesComponent
      },
      {
        path: 'custom',
        component: XpertWorkspaceApiToolsComponent
      },
      {
        path: 'connectors',
        component: XpertConnectorsComponent
      },
      {
        path: 'builtin',
        component: XpertWorkspaceBuiltinToolsComponent
      },
      {
        path: 'mcp',
        component: XpertWorkspaceMCPToolsComponent
      },
      {
        path: 'database',
        component: XpertWorkspaceDatabaseComponent
      },
      {
        path: 'skills',
        component: XpertWorkspaceSkillsComponent,
        canDeactivate: [(component: XpertWorkspaceSkillsComponent) => component.confirmLeave()]
      },
      {
        path: 'clawxpert-skills',
        redirectTo: 'bosi-skills',
        pathMatch: 'full'
      },
      {
        path: 'bosi-skills',
        component: BosiWorkspaceSkillsPageComponent
      },
      {
        path: 'settings',
        redirectTo: '/chat/bosi',
        pathMatch: 'full'
      },
      {
        path: 'prompt-workflows',
        component: XpertWorkspacePromptWorkflowsComponent,
        canDeactivate: [(component: XpertWorkspacePromptWorkflowsComponent) => component.confirmLeave()]
      }
    ]
  }
] as Routes
