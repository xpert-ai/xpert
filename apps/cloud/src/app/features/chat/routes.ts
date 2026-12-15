import { ChatkitLifecycleService } from '../../@core/services/chatkit-lifecycle.service'
import { inject } from '@angular/core'
import { CanActivateFn, Router, Routes, UrlMatchResult, UrlSegment } from '@angular/router'
import { of } from 'rxjs'
import { catchError, map, switchMap } from 'rxjs/operators'
import { AiFeatureEnum, AssistantBindingScope, AssistantBindingService, AssistantCode, Store } from '../../@core'
import { featureGate, hydrateFeatureContext } from '../feature-gate'
import { ChatTasksComponent } from './tasks/tasks.component'
import { ChatXpertComponent } from './xpert/xpert.component'
import { ChatHomeComponent } from './home/home.component'
import { BosiConversationRouteComponent } from './bosi/bosi-conversation-pane.component'
import { BosiComponent } from './bosi/bosi.component'
import { ChatXpertWorkbenchComponent } from './xpert-workbench/xpert-workbench.component'
import { ChatGroupService } from '../../@core/services/chat-group.service'
import { resolveConversationEntry } from './xpert-workbench/conversation-entry.resolver'

// Compatibility only: all chats render at the same Assistant/conversation route.
const redirectLegacyGroup: CanActivateFn = (route) => {
  const router = inject(Router)
  const groups = inject(ChatGroupService)
  const id = route.paramMap.get('groupId')
  const target = id ? of(id) : groups.list().pipe(map((items) => items.find((item) => !item.archived)?.id))
  return target.pipe(
    switchMap((groupId) => (groupId ? groups.conversationRoute(groupId) : of(['/chat/bosi']))),
    map((commands) => router.createUrlTree(commands)),
    catchError(() => of(router.createUrlTree(['/chat/bosi'])))
  )
}

function redirectToDefaultChatEntry() {
  return () => {
    const store = inject(Store)
    const router = inject(Router)
    const assistantBindingService = inject(AssistantBindingService)

    return hydrateFeatureContext({ skipSessionCache: true }).pipe(
      switchMap((hydrated) => {
        if (
          !hydrated ||
          !store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT) ||
          !store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT_BOSI)
        ) {
          return of(router.createUrlTree(['/chat/bosi']))
        }

        if (!store.organizationId) {
          return of(router.createUrlTree(['/chat/bosi']))
        }

        return assistantBindingService.get(AssistantCode.BOSI, AssistantBindingScope.USER).pipe(
          switchMap((binding) => {
            const assistantId = readAssistantBindingAssistantId(binding)
            if (!assistantId) {
              return of(router.createUrlTree(['/chat/bosi']))
            }

            return assistantBindingService.getAvailableXperts(AssistantBindingScope.USER, AssistantCode.BOSI).pipe(
              map((xperts) =>
                hasMatchingXpertId(xperts, assistantId)
                  ? router.createUrlTree(['/chat/bosi/c'])
                  : router.createUrlTree(['/chat/bosi'])
              ),
              catchError(() => of(router.createUrlTree(['/chat/bosi'])))
            )
          }),
          catchError(() => of(router.createUrlTree(['/chat/bosi'])))
        )
      })
    )
  }
}

export const routes: Routes = [
  {
    path: '',
    component: ChatHomeComponent,
    children: [
      {
        matcher: (segments) => (segments[0]?.path === 'clawxpert' ? { consumed: segments } : null),
        canActivate: [
          (_route, state) => of(inject(Router).parseUrl(state.url.replace('/chat/clawxpert', '/chat/bosi')))
        ],
        children: []
      },
      {
        path: 'event-inbox',
        canActivate: [featureGate([AiFeatureEnum.FEATURE_XPERT])],
        loadComponent: () => import('./event-inbox-page.component').then((m) => m.EventInboxPageComponent)
      },
      {
        path: 'groups',
        pathMatch: 'full',
        canActivate: [featureGate([AiFeatureEnum.FEATURE_XPERT]), redirectLegacyGroup],
        children: []
      },
      {
        path: 'groups/:groupId',
        canActivate: [featureGate([AiFeatureEnum.FEATURE_XPERT]), redirectLegacyGroup],
        children: []
      },
      {
        path: '',
        // Keep the redirect behind the parent auth guard before resolving user bindings.
        canActivate: [redirectToDefaultChatEntry()],
        pathMatch: 'full',
        children: []
      },
      {
        path: 'assistant-settings/:id',
        canActivate: [featureGate([AiFeatureEnum.FEATURE_XPERT])],
        loadComponent: () => import('../assistant/target-settings.component').then((m) => m.TargetSettingsComponent)
      },
      {
        path: 'x/welcome',
        redirectTo: '/chat/bosi',
        pathMatch: 'full'
      },
      {
        path: 'x/common/c/:id',
        redirectTo: '/chat/bosi',
        pathMatch: 'full'
      },
      {
        path: 'x/common/c',
        redirectTo: '/chat/bosi',
        pathMatch: 'full'
      },
      {
        path: 'x/common',
        redirectTo: '/chat/bosi',
        pathMatch: 'full'
      },
      {
        matcher: xpertWorkbenchConversationMatcher,
        component: ChatXpertWorkbenchComponent,
        canDeactivate: [() => inject(ChatkitLifecycleService).prepareLeave()],
        runGuardsAndResolvers: 'always',
        resolve: { conversationEntry: resolveConversationEntry },
        canActivate: [featureGate([AiFeatureEnum.FEATURE_XPERT]), () => inject(ChatkitLifecycleService).prepareLeave()],
        data: {
          title: 'Chat Xpert Workbench Conversation'
        }
      },
      {
        path: 'x/:name',
        pathMatch: 'full',
        redirectTo: ({ params, queryParams, fragment }) =>
          inject(Router).createUrlTree(['/chat/x', params['name'], 'c'], { queryParams, fragment })
      },
      {
        path: 'c/:id',
        component: ChatXpertComponent,
        data: {
          title: 'Chat Conversation'
        }
      },
      {
        path: 'bosi',
        component: BosiComponent,
        canActivateChild: [featureGate([AiFeatureEnum.FEATURE_XPERT, AiFeatureEnum.FEATURE_XPERT_BOSI], ['/explore'])],
        data: {
          title: 'Bosi'
        },
        children: [
          {
            path: '',
            pathMatch: 'full',
            redirectTo: 'c'
          },
          {
            path: 'settings',
            pathMatch: 'full',
            redirectTo: 'c'
          },
          {
            path: 'assistant',
            component: BosiConversationRouteComponent,
            pathMatch: 'full',
            data: { title: 'Assistant conversation' }
          },
          {
            path: 'assistant/:threadId',
            component: BosiConversationRouteComponent,
            data: { title: 'Assistant conversation' }
          },
          {
            matcher: bosiConversationMatcher,
            component: BosiConversationRouteComponent,
            data: {
              title: 'Bosi Conversation'
            }
          }
        ]
      },
      {
        path: 'tasks',
        component: ChatTasksComponent,
        data: {
          title: 'Chat Tasks'
        }
      },
      {
        path: 'tasks/:id',
        component: ChatTasksComponent,
        data: {
          title: 'Chat Task'
        }
      },
      {
        path: '**',
        redirectTo: 'bosi',
        pathMatch: 'prefix'
      }
    ]
  }
]

function bosiConversationMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  if (segments[0]?.path !== 'c') {
    return null
  }

  if (segments.length === 1) {
    return {
      consumed: segments
    }
  }

  if (segments.length === 2) {
    return {
      consumed: segments,
      posParams: {
        threadId: segments[1]
      }
    }
  }

  return null
}

function xpertWorkbenchConversationMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  if (segments[0]?.path !== 'x' || !segments[1]?.path) {
    return null
  }

  // Project routes keep the Project id ahead of the conversation marker:
  // /chat/x/:slug/p/:projectId/c/:threadId?.
  if (segments[2]?.path === 'p' && segments[3]?.path && segments[4]?.path === 'c') {
    if (segments.length === 5 || segments.length === 6) {
      return {
        consumed: segments,
        posParams: {
          name: segments[1],
          projectId: segments[3],
          ...(segments[5] ? { threadId: segments[5] } : {})
        }
      }
    }
    return null
  }

  if (segments[2]?.path !== 'c') return null

  if (segments.length === 3) {
    return {
      consumed: segments,
      posParams: {
        name: segments[1]
      }
    }
  }

  if (segments.length === 4) {
    return {
      consumed: segments,
      posParams: {
        name: segments[1],
        threadId: segments[3]
      }
    }
  }

  return null
}

function readAssistantBindingAssistantId(value: unknown): string | null {
  if (!value || typeof value !== 'object' || !('assistantId' in value)) {
    return null
  }

  const assistantId = value.assistantId
  if (typeof assistantId !== 'string') {
    return null
  }

  const normalizedAssistantId = assistantId.trim()
  return normalizedAssistantId || null
}

function hasMatchingXpertId(value: unknown, assistantId: string): boolean {
  if (!Array.isArray(value)) {
    return false
  }

  return value.some((item) => {
    if (!item || typeof item !== 'object' || !('id' in item)) {
      return false
    }

    return item.id === assistantId
  })
}
