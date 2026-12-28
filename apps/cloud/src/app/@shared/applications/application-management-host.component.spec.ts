import { signal } from '@angular/core'
import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { Dialog } from '@angular/cdk/dialog'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { ViewExtensionRouteService } from '@cloud/app/@core/services/view-extension-route.service'
import { API_PREFIX } from '@cloud/app/@core/state'
import { ApplicationManagementHostComponent } from './application-management-host.component'

describe('Application management host', () => {
  afterEach(() => {
    TestBed.resetTestingModule()
  })

  it('mounts discover mode against the organization host and forwards search', () => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ApplicationManagementHostComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ApplicationScopeService, useValue: { key: signal('scope') } },
        { provide: PluginApplicationService, useValue: { refreshResources: jest.fn() } },
        { provide: PluginRuntimeRestartService, useValue: { canRestart: () => false } },
        { provide: ViewExtensionRouteService, useValue: {} },
        { provide: Router, useValue: { navigate: jest.fn() } },
        { provide: Dialog, useValue: {} }
      ]
    }).overrideComponent(ApplicationManagementHostComponent, { set: { template: '' } })

    const fixture = TestBed.createComponent(ApplicationManagementHostComponent)
    fixture.componentRef.setInput('mode', 'discover')
    fixture.componentRef.setInput('hostId', 'org-1')
    fixture.componentRef.setInput('search', '招聘')
    fixture.detectChanges()

    const http = TestBed.inject(HttpTestingController)
    http
      .expectOne(API_PREFIX + '/organization/application-views/org-1/discover/manifest')
      .flush({ key: 'platform.application-management__discover' })

    const view = fixture.componentInstance
    expect(view.hostType()).toBe('organization')
    expect(view.query()).toMatchObject({ search: '招聘' })

    fixture.componentRef.setInput('search', '应用')
    fixture.detectChanges()
    expect(view.query()).toMatchObject({ search: '应用' })
  })
})
