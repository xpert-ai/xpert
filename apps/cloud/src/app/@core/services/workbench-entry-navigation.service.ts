import { Injectable, inject } from '@angular/core'
import { HttpClient } from '@angular/common/http'
import { Router } from '@angular/router'
import { firstValueFrom } from 'rxjs'
import {
  parseWorkbenchEntry,
  parseWorkbenchEntryTarget,
  type WorkbenchEntryTarget,
  type OpenConversationAction
} from '@xpert-ai/contracts'
import { openConversation } from '../../@shared/notifications/open-conversation'
import { API_PREFIX } from '../state/constants'
import { Store } from '../state'
import type { WorkbenchViewLayout } from '../types'
import { OrganizationsService } from './organizations.service'
import { ScopeService } from './scope.service'
import { WorkbenchViewNavigation } from './workbench-view-navigation.service'

/** Cross-surface entry; notification read state and source business decisions stay with their owners. */
@Injectable({ providedIn: 'root' })
export class WorkbenchEntryNavigation {
  private readonly router = inject(Router)
  private readonly http = inject(HttpClient)
  private readonly store = inject(Store)
  private readonly organizations = inject(OrganizationsService)
  private readonly scope = inject(ScopeService)
  private readonly views = inject(WorkbenchViewNavigation)
  private revision = 0

  async open(value: WorkbenchEntryTarget, options: { layout?: WorkbenchViewLayout } = {}) {
    const target = parseWorkbenchEntryTarget(value)
    const sameScope = (this.store.organizationId ?? null) === target.organizationId
    const current = await this.activateScope(target.organizationId)
    if (!current?.()) return false
    if (target.target === 'project.pipelines') {
      return this.router.navigate(['/project', target.projectId, 'pipelines'], {
        queryParams: {
          pipelineInstanceId: target.pipelineInstanceId,
          pipelineRoundId: target.pipelineRoundId,
          pipelineNodeId: target.pipelineNodeId
        }
      })
    }
    return this.openView(target, current, sameScope, options.layout)
  }

  async openConversation(action: OpenConversationAction, scope: { organizationId: string | null; projectId: string }) {
    const current = await this.activateScope(scope.organizationId)
    if (!current?.()) return false
    return openConversation(this.router, action, scope.projectId)
  }

  private async activateScope(organizationId: string | null) {
    const revision = ++this.revision
    const userId = this.store.user?.id
    const current = () => revision === this.revision && userId === this.store.user?.id
    if (organizationId && organizationId !== this.store.organizationId) {
      const organization = await firstValueFrom(this.organizations.getById(organizationId))
      if (!current() || organization.isActive === false) return null
      await this.scope.switchToOrganization(organization)
    } else if (!organizationId && this.store.organizationId) {
      await this.scope.switchToTenant()
    }
    return () => current() && (this.store.organizationId ?? null) === organizationId
  }

  private async openView(
    target: Extract<WorkbenchEntryTarget, { target: 'workbench.view' }>,
    current: () => boolean,
    sameScope: boolean,
    layout?: WorkbenchViewLayout
  ) {
    const { projectId, viewKey, selectionId, parameters } = target
    const entry = parseWorkbenchEntry(
      await firstValueFrom(
        this.http.post<unknown>(`${API_PREFIX}/xpert/${target.assistantId}/workbench-navigation`, {
          projectId,
          viewKey,
          selectionId,
          parameters
        })
      )
    )
    if (!current() || (this.store.organizationId ?? null) !== target.organizationId) return false
    if (
      entry.organizationId !== target.organizationId ||
      entry.projectId !== projectId ||
      entry.view.viewKey !== viewKey ||
      entry.view.selectionId !== selectionId ||
      JSON.stringify(entry.view.parameters) !== JSON.stringify(parameters)
    )
      return false
    if (sameScope) {
      const local = this.views.openHere(entry.assistant.id, entry.view, { projectId, layout })
      if (local) return local
    }
    return this.router.navigate(['/chat/x', entry.assistant.id, ...(projectId ? ['p', projectId] : []), 'c'], {
      queryParams: {
        view: viewKey,
        ...(layout ? { viewLayout: layout } : {}),
        viewSelection: selectionId ?? null,
        viewParameters: parameters ? JSON.stringify(parameters) : null
      }
    })
  }
}
