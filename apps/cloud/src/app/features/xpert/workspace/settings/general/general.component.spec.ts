import { Dialog } from '@angular/cdk/dialog'
import { Router } from '@angular/router'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { NoopAnimationsModule } from '@angular/platform-browser/animations'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { IXpertWorkspace, TXpertWorkspaceVisibility } from '@xpert-ai/contracts'
import { ToastrService, XpertWorkspaceService } from 'apps/cloud/src/app/@core'
import { of, throwError } from 'rxjs'
import { XpertWorkspaceSettingsGeneralComponent } from './general.component'

describe('XpertWorkspaceSettingsGeneralComponent', () => {
  let fixture: ComponentFixture<XpertWorkspaceSettingsGeneralComponent>
  const workspaceService = {
    canManage: jest.fn((workspace?: IXpertWorkspace) => workspace?.capabilities?.canManage ?? false),
    update: jest.fn(),
    updateVisibility: jest.fn(),
    delete: jest.fn(),
    refresh: jest.fn()
  }
  const applications = { managementOwner: jest.fn() }
  const router = { navigate: jest.fn() }
  const toastr = { success: jest.fn(), error: jest.fn() }

  function workspace(visibility: TXpertWorkspaceVisibility, organizationId = 'org-1'): IXpertWorkspace {
    return {
      id: 'workspace-1',
      name: 'Workspace',
      ownerId: 'owner-1',
      status: 'active',
      organizationId,
      settings: { access: { visibility } },
      capabilities: { canRead: true, canWrite: true, canRun: true, canManage: true }
    }
  }

  async function render(value: IXpertWorkspace) {
    fixture.componentRef.setInput('workspace', value)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
  }

  function sharingSwitch(): HTMLButtonElement {
    return fixture.debugElement.nativeElement.querySelector('button[role="switch"]')
  }

  beforeEach(async () => {
    jest.clearAllMocks()
    await TestBed.configureTestingModule({
      imports: [XpertWorkspaceSettingsGeneralComponent, TranslateModule.forRoot(), NoopAnimationsModule],
      providers: [
        { provide: Router, useValue: router },
        { provide: PluginApplicationService, useValue: applications },
        { provide: ApplicationScopeService, useValue: { key: () => 'org-1' } },
        { provide: XpertWorkspaceService, useValue: workspaceService },
        { provide: ToastrService, useValue: toastr },
        { provide: Dialog, useValue: { open: jest.fn() } }
      ]
    }).compileComponents()
    TestBed.inject(TranslateService).setTranslation('en', {
      XP: { Xpert: { OrganizationShared: 'Organization shared', TenantShared: 'Tenant shared' } }
    })
    TestBed.inject(TranslateService).use('en')
    fixture = TestBed.createComponent(XpertWorkspaceSettingsGeneralComponent)
  })

  it.each(['organization', 'personal'])(
    'routes the verified %s installation to management without deleting',
    async (installationScope) => {
      const value = workspace('private')
      value.settings.system = { kind: 'plugin-app', pluginName: 'example', appName: 'example' }
      applications.managementOwner.mockReturnValue(of({ pluginName: 'example', appName: 'example', installationScope }))
      await render(value)
      expect(applications.managementOwner).toHaveBeenCalledWith(value.id)
      fixture.componentInstance.delete()
      expect(workspaceService.delete).not.toHaveBeenCalled()
      expect(fixture.nativeElement.textContent).toContain('XP.Explore.Lifecycle.GoManage')
      await fixture.componentInstance.manageApplication()
      expect(router.navigate).toHaveBeenCalledWith(['/explore/apps', 'example'], {
        queryParams: { plugin: 'example', installationScope }
      })
    }
  )

  it('never guesses the installation when reverse lookup is denied', async () => {
    const value = workspace('private')
    value.settings.system = { kind: 'plugin-app', pluginName: 'example', appName: 'example' }
    applications.managementOwner.mockReturnValue(throwError(() => new Error('Forbidden')))
    await render(value)
    await fixture.componentInstance.manageApplication()
    expect(router.navigate).not.toHaveBeenCalled()
    expect(fixture.nativeElement.textContent).toContain('XP.Explore.Lifecycle.OwnerDenied')
  })

  it('keeps the ordinary workspace delete confirmation', async () => {
    await render(workspace('private'))
    const dialog = jest.mocked(TestBed.inject(Dialog).open)
    dialog.mockReturnValue({ closed: of(false) } as ReturnType<Dialog['open']>)
    const deleted = jest.fn()
    fixture.componentInstance.deleted.subscribe(deleted)
    fixture.componentInstance.delete()
    expect(applications.managementOwner).not.toHaveBeenCalled()
    expect(dialog.mock.calls[0][1]?.data).toMatchObject({
      information: expect.not.stringContaining('Initialize the app')
    })
    expect(deleted).not.toHaveBeenCalled()
  })

  it('renders existing organization sharing and saves it as private when switched off', async () => {
    await render(workspace('organization-shared'))
    expect(sharingSwitch().getAttribute('aria-checked')).toBe('true')
    expect(sharingSwitch().disabled).toBe(false)
    expect(fixture.debugElement.nativeElement.textContent).toContain('Organization shared')

    workspaceService.updateVisibility.mockReturnValue(of(workspace('private')))
    const updated = jest.fn()
    fixture.componentInstance.updated.subscribe(updated)
    sharingSwitch().click()
    await fixture.whenStable()
    await fixture.componentInstance.update()

    expect(workspaceService.updateVisibility).toHaveBeenCalledWith('workspace-1', 'private')
    expect(fixture.componentInstance.savedVisibility()).toBe('private')
    expect(updated).toHaveBeenCalled()
  })

  it.each([
    ['org-1', 'organization-shared'],
    [undefined, 'tenant-shared']
  ] as const)('saves sharing for the workspace scope %s', async (organizationId, visibility) => {
    const initial = { ...workspace('private'), organizationId }
    await render(initial)
    workspaceService.updateVisibility.mockReturnValue(of({ ...initial, settings: { access: { visibility } } }))
    sharingSwitch().click()
    await fixture.whenStable()
    await fixture.componentInstance.update()

    expect(workspaceService.updateVisibility).toHaveBeenCalledWith('workspace-1', visibility)
    expect(fixture.componentInstance.savedVisibility()).toBe(visibility)
  })

  it('renders tenant sharing and preserves it when updating only the name', async () => {
    await render({ ...workspace('tenant-shared'), organizationId: undefined })
    expect(sharingSwitch().getAttribute('aria-checked')).toBe('true')
    expect(fixture.debugElement.nativeElement.textContent).toContain('Tenant shared')
    workspaceService.update.mockReturnValue(of({}))
    fixture.componentInstance.name.set('Renamed')
    await fixture.componentInstance.update()

    expect(workspaceService.update).toHaveBeenCalledWith('workspace-1', { name: 'Renamed' })
    expect(workspaceService.updateVisibility).not.toHaveBeenCalled()
  })

  it('disables sharing and rejects updates for a member without management rights', async () => {
    const value = workspace('organization-shared')
    value.capabilities.canManage = false
    await render(value)
    expect(sharingSwitch().disabled).toBe(true)
    await fixture.componentInstance.update()
    expect(workspaceService.updateVisibility).not.toHaveBeenCalled()
    expect(workspaceService.update).not.toHaveBeenCalled()
  })

  it('keeps the saved visibility and reports a failed save', async () => {
    await render(workspace('private'))
    workspaceService.updateVisibility.mockReturnValue(throwError(() => new Error('Save failed')))
    fixture.componentInstance.shared.set(true)
    await fixture.componentInstance.update()

    expect(fixture.componentInstance.savedVisibility()).toBe('private')
    expect(fixture.componentInstance.loading()).toBe(false)
    expect(toastr.error).toHaveBeenCalled()
    expect(toastr.success).not.toHaveBeenCalled()
    expect(workspaceService.refresh).not.toHaveBeenCalled()
  })
})
