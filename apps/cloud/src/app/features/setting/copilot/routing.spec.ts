import { TestBed } from '@angular/core/testing'
import { Router } from '@angular/router'
import { Store } from '../../../@core'
import { NgxPermissionsGuard } from 'ngx-permissions'

jest.mock('../../../@core', () => ({
  Store: class Store {},
  AiFeatureEnum: {
    FEATURE_COPILOT_MONITORING: 'FEATURE_COPILOT_MONITORING'
  },
  AIPermissionsEnum: {
    COPILOT_EDIT: 'COPILOT_EDIT',
    COPILOT_VIEW: 'COPILOT_VIEW',
    MODEL_USAGE_MONITOR: 'MODEL_USAGE_MONITOR'
  },
  RequestScopeLevel: {
    TENANT: 'tenant',
    ORGANIZATION: 'organization'
  }
}))

jest.mock('../../feature-gate', () => ({
  hydrateFeatureContext: jest.fn()
}))

jest.mock('./copilot.component', () => ({
  CopilotComponent: class CopilotComponent {}
}))

import routes, { copilotMonitoringGate, providerAccessGate } from './routing'

describe('copilot setting routes', () => {
  it.each([
    ['organization', 'COPILOT_VIEW', true],
    ['organization', 'COPILOT_EDIT', true],
    ['organization', 'none', false],
    ['tenant', 'COPILOT_VIEW', false],
    ['tenant', 'COPILOT_EDIT', true]
  ] as const)('gates %s access for %s', (level, permission, allowed) => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Store,
          useValue: { activeScope: { level }, user: { id: 'user' }, hasPermission: (key: string) => key === permission }
        },
        { provide: Router, useValue: { createUrlTree: ([path]: string[]) => path } }
      ]
    })
    expect(routes[0].canActivate).toContain(providerAccessGate)
    expect(TestBed.runInInjectionContext(providerAccessGate)).toBe(allowed || '/settings')
    if (permission === 'COPILOT_VIEW') {
      expect(TestBed.runInInjectionContext(copilotMonitoringGate)).toBe('/copilot/basic')
    }
  })
  it('does not expose the examples page', () => {
    const copilotRoute = routes.find((route) => route.path === '')
    const childPaths = copilotRoute?.children?.map((route) => route.path)

    expect(childPaths).not.toContain('examples')
  })

  it('guards overview by feature and usage center by feature and model usage permission', () => {
    const copilotRoute = routes.find((route) => route.path === '')
    const children = copilotRoute?.children ?? []
    const overviewRoute = children.find((route) => route.path === 'overview')
    const usageRoute = children.find((route) => route.path === 'usage')

    expect(overviewRoute).toEqual(
      expect.objectContaining({
        canActivate: [copilotMonitoringGate]
      })
    )
    expect(overviewRoute?.data).toBeUndefined()
    expect(usageRoute).toEqual(
      expect.objectContaining({
        canActivate: expect.arrayContaining([NgxPermissionsGuard, copilotMonitoringGate]),
        data: expect.objectContaining({
          permissions: expect.objectContaining({
            only: ['MODEL_USAGE_MONITOR']
          })
        })
      })
    )
    ;['usages', 'users'].forEach((path) => {
      expect(children.find((route) => route.path === path)).toEqual(
        expect.objectContaining({
          redirectTo: 'usage',
          pathMatch: 'full'
        })
      )
      expect(children.find((route) => route.path === path)?.canActivate).toBeUndefined()
    })
    expect(children.find((route) => route.path === 'basic')?.canActivate).toBeUndefined()
  })
})
