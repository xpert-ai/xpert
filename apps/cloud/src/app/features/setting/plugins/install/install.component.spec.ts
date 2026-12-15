import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { Router } from '@angular/router'
import { PluginAPIService, Store } from '@cloud/app/@core/state'
import { PLUGIN_LEVEL, RequestScopeLevel } from '@xpert-ai/contracts'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { of } from 'rxjs'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { PluginInstallComponent } from './install.component'

describe('PluginInstallComponent anonymous flow', () => {
  const originalFetch = globalThis.fetch
  const activeScope = {
    level: RequestScopeLevel.ORGANIZATION,
    organizationId: 'org-1'
  }
  const store = {
    token: null as string | null,
    activeScope,
    scopeLevel: RequestScopeLevel.ORGANIZATION,
    selectActiveScope: jest.fn(() => of(activeScope)),
    scopeLevel$: of(RequestScopeLevel.ORGANIZATION)
  }
  const pluginAPI = {
    getByNames: jest.fn(() => of([])),
    install: jest.fn(() => of({}))
  }
  const dialogRef = {
    close: jest.fn()
  }
  const router = {
    url: '/plugins/marketplace/xpert-ai/plugin-dingtalk-sso?sourceId=platform#details',
    navigate: jest.fn(() => Promise.resolve(true))
  }
  const runtimeRestart = {
    showManualRestart: jest.fn(() => false),
    markRequired: jest.fn(),
    trackPluginConvergence: jest.fn(),
    canRestart: jest.fn(() => false),
    restartUnavailableMessageKey: jest.fn(() => ''),
    confirmAndRestart: jest.fn()
  }
  const runtimeRestartFactory = jest.fn(() => runtimeRestart)
  const reload = jest.fn()
  const refreshStrategies = jest.fn()

  beforeEach(async () => {
    store.token = null
    runtimeRestart.showManualRestart.mockReturnValue(false)

    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: jest.fn(() =>
        Promise.resolve({
          ok: false
        } as Response)
      )
    })

    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), PluginInstallComponent],
      providers: [
        {
          provide: DIALOG_DATA,
          useValue: {
            plugin: {
              name: '@xpert-ai/plugin-test',
              packageName: '@xpert-ai/plugin-test',
              displayName: 'Test plugin',
              description: 'Test plugin',
              version: '1.0.0',
              level: PLUGIN_LEVEL.SYSTEM,
              category: 'integration',
              icon: {
                type: 'font',
                value: 'ri-puzzle-line'
              },
              author: {
                name: 'XpertAI',
                url: ''
              }
            },
            reload,
            refreshStrategies
          }
        },
        {
          provide: DialogRef,
          useValue: dialogRef
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: PluginAPIService,
          useValue: pluginAPI
        },
        {
          provide: Router,
          useValue: router
        },
        {
          provide: PluginRuntimeRestartService,
          useFactory: runtimeRestartFactory
        }
      ]
    }).compileComponents()
  })

  afterEach(() => {
    TestBed.resetTestingModule()
    if (originalFetch) {
      Object.defineProperty(globalThis, 'fetch', {
        configurable: true,
        writable: true,
        value: originalFetch
      })
    } else {
      Reflect.deleteProperty(globalThis, 'fetch')
    }
    jest.clearAllMocks()
  })

  it('does not initialize protected plugin state before anonymous confirmation', async () => {
    const fixture = TestBed.createComponent(PluginInstallComponent)
    fixture.detectChanges()
    await fixture.whenStable()

    expect(pluginAPI.getByNames).not.toHaveBeenCalled()
    expect(runtimeRestartFactory).not.toHaveBeenCalled()
    expect(fixture.componentInstance.systemPluginUnavailableInCurrentScope()).toBe(false)
  })

  it('redirects the final install action to login with the complete plugin URL', () => {
    const fixture = TestBed.createComponent(PluginInstallComponent)

    fixture.componentInstance.install()

    expect(pluginAPI.install).not.toHaveBeenCalled()
    expect(dialogRef.close).toHaveBeenCalledWith()
    expect(router.navigate).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: {
        returnUrl: '/plugins/marketplace/xpert-ai/plugin-dingtalk-sso?sourceId=platform#details'
      }
    })
  })

  it('keeps the existing install request when a token is available', async () => {
    store.token = 'user-token'
    const fixture = TestBed.createComponent(PluginInstallComponent)
    fixture.componentInstance.plugin.update((plugin) => ({
      ...plugin,
      level: PLUGIN_LEVEL.ORGANIZATION
    }))
    fixture.detectChanges()
    await fixture.whenStable()

    expect(pluginAPI.getByNames).toHaveBeenCalledWith(['@xpert-ai/plugin-test'])

    fixture.componentInstance.install()

    expect(pluginAPI.install).toHaveBeenCalledWith({
      pluginName: '@xpert-ai/plugin-test',
      version: '1.0.0'
    })
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('reports installation success while runtime convergence continues in the background', async () => {
    store.token = 'user-token'
    pluginAPI.install.mockReturnValueOnce(
      of({
        success: true,
        name: '@xpert-ai/plugin-test',
        packageName: '@xpert-ai/plugin-test',
        organizationId: 'org-1',
        runtimeConvergence: { generation: 7 },
        runtimeRequirements: [
          {
            scopeKey: 'org-1',
            pluginName: '@xpert-ai/plugin-test',
            version: '1.0.0',
            state: 'loaded' as const
          }
        ]
      })
    )
    const fixture = TestBed.createComponent(PluginInstallComponent)
    fixture.componentInstance.plugin.update((plugin) => ({ ...plugin, level: PLUGIN_LEVEL.ORGANIZATION }))
    fixture.detectChanges()
    await fixture.whenStable()

    fixture.componentInstance.install()
    await fixture.whenStable()

    expect(runtimeRestart.trackPluginConvergence).toHaveBeenCalledWith({ generation: 7 }, '@xpert-ai/plugin-test', [
      {
        scopeKey: 'org-1',
        pluginName: '@xpert-ai/plugin-test',
        version: '1.0.0',
        state: 'loaded'
      }
    ])
    expect(fixture.componentInstance.status()).toBe('installed')
    expect(reload).toHaveBeenCalled()
    expect(refreshStrategies).toHaveBeenCalled()
  })

  it.each([false, true])(
    'renders the manual restart panel only when role visibility allows it (%s)',
    async (visible) => {
      store.token = 'user-token'
      runtimeRestart.showManualRestart.mockReturnValue(visible)
      const fixture = TestBed.createComponent(PluginInstallComponent)
      fixture.componentInstance.plugin.update((plugin) => ({ ...plugin, level: PLUGIN_LEVEL.ORGANIZATION }))
      fixture.componentInstance.status.set('installed')
      fixture.componentInstance.restartRequired.set(true)
      fixture.detectChanges()
      await fixture.whenStable()
      const text = fixture.nativeElement.textContent as string
      const translate = TestBed.inject(TranslateService)
      expect(text.includes(translate.instant('XP.Plugin.RestartRequired'))).toBe(visible)
      expect(text.includes(translate.instant('XP.Plugin.RestartLater'))).toBe(visible)
      expect(text.includes(translate.instant('XP.Plugin.Close'))).toBe(!visible)
    }
  )
})
