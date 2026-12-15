import { effect, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { NgxPermissionsService, NgxRolesService } from 'ngx-permissions'
import { AiFeatureEnum, FeatureEnum, IFeatureOrganization, RequestScopeLevel } from '@xpert-ai/contracts'
import { AppQuery, AppStore, PersistQuery, PersistStore, Store } from './store.service'
import { WorkspaceHistoryService } from '../services/workspace-history.service'

function createFeatureOrganization(
  code: FeatureEnum | AiFeatureEnum,
  isEnabled: boolean,
  organizationId?: string,
  options?: { id?: string; featureId?: string; parentId?: string | null; name?: string }
): IFeatureOrganization {
  return {
    featureId: options?.featureId ?? code,
    organizationId,
    isEnabled,
    feature: {
      id: options?.id,
      code,
      description: '',
      icon: '',
      link: '',
      name: options?.name ?? code,
      status: '',
      parentId: options?.parentId
    }
  }
}

describe('Store', () => {
  let store: Store

  beforeEach(() => {
    localStorage.clear()

    TestBed.configureTestingModule({
      providers: [
        AppStore,
        AppQuery,
        PersistStore,
        PersistQuery,
        Store,
        {
          provide: NgxPermissionsService,
          useValue: {
            flushPermissions: jest.fn(),
            loadPermissions: jest.fn()
          }
        },
        {
          provide: NgxRolesService,
          useValue: {
            flushRoles: jest.fn(),
            addRole: jest.fn()
          }
        }
      ]
    })

    store = TestBed.inject(Store)
  })

  it('restores the previously selected organization scope from persisted state', () => {
    localStorage.setItem('_activeScopeLevel', RequestScopeLevel.ORGANIZATION)
    localStorage.setItem('_organizationId', 'org-2')
    localStorage.setItem('_lastOrganizationId', 'org-2')

    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      providers: [
        AppStore,
        AppQuery,
        PersistStore,
        PersistQuery,
        Store,
        {
          provide: NgxPermissionsService,
          useValue: {
            flushPermissions: jest.fn(),
            loadPermissions: jest.fn()
          }
        },
        {
          provide: NgxRolesService,
          useValue: {
            flushRoles: jest.fn(),
            addRole: jest.fn()
          }
        }
      ]
    })

    const restoredStore = TestBed.inject(Store)

    expect(restoredStore.activeScope).toEqual({
      level: RequestScopeLevel.ORGANIZATION,
      organizationId: 'org-2'
    })
    expect(restoredStore.organizationId).toBe('org-2')
  })

  it('records workspace selections in the current user and organization history', () => {
    store.userId = 'user-1'
    store.organizationId = 'org-1'
    store.setWorkspace({ id: 'workspace-1', name: 'First workspace', ownerId: 'user-1' })
    store.setWorkspace({ id: 'workspace-2', name: 'Second workspace', ownerId: 'user-1' })

    expect(TestBed.inject(WorkspaceHistoryService).recent('user-1', 'org-1')).toEqual(['workspace-2', 'workspace-1'])
    expect(TestBed.inject(AppQuery).getValue().selectedWorkspace?.id).toBe('workspace-2')
  })

  it('restores tenant scope from persisted state', () => {
    localStorage.setItem('_activeScopeLevel', RequestScopeLevel.TENANT)
    localStorage.setItem('_lastOrganizationId', 'org-2')

    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      providers: [
        AppStore,
        AppQuery,
        PersistStore,
        PersistQuery,
        Store,
        {
          provide: NgxPermissionsService,
          useValue: {
            flushPermissions: jest.fn(),
            loadPermissions: jest.fn()
          }
        },
        {
          provide: NgxRolesService,
          useValue: {
            flushRoles: jest.fn(),
            addRole: jest.fn()
          }
        }
      ]
    })

    const restoredStore = TestBed.inject(Store)

    expect(restoredStore.activeScope).toEqual({
      level: RequestScopeLevel.TENANT
    })
    expect(restoredStore.organizationId).toBeNull()
    expect(restoredStore.lastOrganizationId).toBe('org-2')
  })

  it('clears runtime scope on logout but can restore remembered scope for the same user', () => {
    store.userId = 'user-1'
    store.organizationId = 'org-1'
    store.token = 'token-1'
    store.refreshToken = 'refresh-1'

    expect(store.activeScope).toEqual({
      level: RequestScopeLevel.ORGANIZATION,
      organizationId: 'org-1'
    })

    store.clear()

    expect(store.token).toBeNull()
    expect(store.refreshToken).toBeNull()
    expect(store.userId).toBeNull()
    expect(store.organizationId).toBeNull()
    expect(store.lastOrganizationId).toBeNull()
    expect(store.activeScope).toEqual({
      level: RequestScopeLevel.TENANT
    })

    store.userId = 'user-1'
    store.restoreRememberedScope('user-1')

    expect(store.activeScope).toEqual({
      level: RequestScopeLevel.ORGANIZATION,
      organizationId: 'org-1'
    })
    expect(store.lastOrganizationId).toBe('org-1')
  })

  it('checks only tenant features in tenant scope', () => {
    store.organizationId = null
    store.featureTenant = [createFeatureOrganization(FeatureEnum.FEATURE_SMTP, false)]
    store.featureOrganizations = [createFeatureOrganization(FeatureEnum.FEATURE_SMTP, true, 'org-1')]

    expect(store.hasFeatureEnabled(FeatureEnum.FEATURE_SMTP)).toBe(false)
  })

  it('keeps synchronous menu feature reads out of the two scope selectors that supply them', () => {
    const organization = signal<IFeatureOrganization[] | null>(null)
    const refreshMenu = jest.fn(() => store.hasFeatureEnabled(FeatureEnum.FEATURE_SMTP))
    const subscription = store.featureOrganizations$.subscribe(refreshMenu)
    const sync = jest.fn(() => {
      const features = organization()
      if (sync.mock.calls.length > 5) throw new Error('Scope selectors are refreshing each other')
      store.featureOrganizations = features ?? []
    })
    // The sidebar and the Bosi prompt mount a selector at the same time.
    TestBed.runInInjectionContext(() => {
      effect(sync)
      effect(sync)
    })
    try {
      TestBed.tick()
      expect(sync).toHaveBeenCalledTimes(2)

      store.organizationId = 'org-1'
      organization.set([createFeatureOrganization(FeatureEnum.FEATURE_SMTP, true, 'org-1')])
      TestBed.tick()
      expect(sync).toHaveBeenCalledTimes(4)
      expect(refreshMenu).toHaveLastReturnedWith(true)
    } finally {
      subscription.unsubscribe()
    }
  })

  it('uses organization features before tenant fallback in organization scope', () => {
    store.organizationId = 'org-1'
    store.featureTenant = [
      createFeatureOrganization(FeatureEnum.FEATURE_SMTP, true),
      createFeatureOrganization(FeatureEnum.FEATURE_EMAIL_TEMPLATE, true)
    ]
    store.featureOrganizations = [createFeatureOrganization(FeatureEnum.FEATURE_SMTP, false, 'org-1')]

    expect(store.hasFeatureEnabled(FeatureEnum.FEATURE_SMTP)).toBe(false)
    expect(store.hasFeatureEnabled(FeatureEnum.FEATURE_EMAIL_TEMPLATE)).toBe(true)
  })

  it('uses tenant fallback until organization toggle overrides personal model access', () => {
    store.organizationId = 'org-1'
    store.featureTenant = [createFeatureOrganization(AiFeatureEnum.FEATURE_MODEL_ACCESS_REQUEST, true)]
    store.featureOrganizations = []

    expect(store.hasFeatureEnabled(AiFeatureEnum.FEATURE_MODEL_ACCESS_REQUEST)).toBe(true)

    store.featureOrganizations = [createFeatureOrganization(AiFeatureEnum.FEATURE_MODEL_ACCESS_REQUEST, false, 'org-1')]

    expect(store.hasFeatureEnabled(AiFeatureEnum.FEATURE_MODEL_ACCESS_REQUEST)).toBe(false)
  })

  it('prefers child feature records when duplicate feature codes exist', () => {
    store.organizationId = 'org-1'
    store.featureTenant = [
      createFeatureOrganization(AiFeatureEnum.FEATURE_XPERT, true, undefined, {
        id: 'feature-legacy-xpert',
        featureId: 'feature-legacy-xpert',
        name: 'Xpert'
      })
    ]
    store.featureOrganizations = [
      createFeatureOrganization(AiFeatureEnum.FEATURE_XPERT, true, 'org-1', {
        id: 'feature-legacy-xpert',
        featureId: 'feature-legacy-xpert',
        name: 'Xpert'
      }),
      createFeatureOrganization(AiFeatureEnum.FEATURE_XPERT, false, 'org-1', {
        id: 'feature-xpert',
        featureId: 'feature-xpert',
        parentId: 'group-xpert',
        name: 'Digital Expert'
      })
    ]

    expect(store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT)).toBe(false)
  })

  it('emits feature enabled changes when switching scope', () => {
    store.organizationId = 'org-1'
    store.featureTenant = [createFeatureOrganization(FeatureEnum.FEATURE_SMTP, false)]
    store.featureOrganizations = [createFeatureOrganization(FeatureEnum.FEATURE_SMTP, true, 'org-1')]

    const values: boolean[] = []
    const subscription = store.selectHasFeatureEnabled(FeatureEnum.FEATURE_SMTP).subscribe((enabled) => {
      values.push(enabled)
    })

    store.organizationId = null

    expect(values).toEqual([true, false])

    subscription.unsubscribe()
  })
})
