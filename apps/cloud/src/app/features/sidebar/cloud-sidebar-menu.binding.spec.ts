import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { TranslateModule } from '@ngx-translate/core'
import { type WritableSignal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { Router, provideRouter } from '@angular/router'
import { BehaviorSubject } from 'rxjs'
import { Store } from '../../@core/state'
import { XpertSettingsService } from '../../@core/services/xpert-settings.service'
import { CloudSidebarAssistantsComponent } from './cloud-sidebar-assistants.component'
import { CloudSidebarPanelTriggerDirective } from './cloud-sidebar-panel-trigger.directive'
import { CloudSidebarMenuComponent } from './cloud-sidebar-menu.component'
import { SettingsNavigationService } from '../setting/settings-navigation.service'

jest.mock('./cloud-sidebar-assistants.component', () => {
  const { Component, signal, Input } = jest.requireActual('@angular/core')

  @Component({ standalone: true, selector: 'xp-cloud-sidebar-assistants', template: '' })
  class CloudSidebarAssistantsComponent {
    readonly isBosiConfigured = signal(false)
    readonly bosiLibrary = signal(null)
    readonly activateBosiPanel = jest.fn()
    @Input() collapsed = false
    @Input() enabled = true
    @Input() embedded = false
  }

  return { CloudSidebarAssistantsComponent }
})

describe('CloudSidebarMenuComponent binding visibility', () => {
  const permissions = new BehaviorSubject<string[]>([])
  beforeEach(() => {
    permissions.next([AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_EDIT])
    TestBed.configureTestingModule({
      imports: [CloudSidebarMenuComponent, TranslateModule.forRoot()],
      providers: [
        { provide: SettingsNavigationService, useValue: { groups: () => [] } },
        provideRouter([]),
        { provide: XpertSettingsService, useValue: { openBoundAssistant: jest.fn() } },
        {
          provide: Store,
          useValue: {
            userRolePermissions$: permissions,
            hasPermission: (key: string) => permissions.value.includes(key),
            selectedWorkspace$: new BehaviorSubject({ id: 'workspace' }),
            workspaceId$: new BehaviorSubject('workspace')
          }
        }
      ]
    })
  })

  afterEach(() => TestBed.resetTestingModule())

  it('keeps assigned assistants in the existing sidebar without authoring and removes them after chat permission is revoked', () => {
    permissions.next([AIPermissionsEnum.CHAT_VIEW])
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    fixture.componentRef.setInput('menus', [])
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent))).toBeTruthy()
    expect(fixture.nativeElement.textContent).not.toContain('Explore')
    const assistants: { isBosiConfigured: WritableSignal<boolean>; bosiLibrary: WritableSignal<object | null> } =
      fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent)).componentInstance
    assistants.isBosiConfigured.set(true)
    fixture.detectChanges()
    expect(fixture.componentInstance.groups().flatMap((group) => group.items)).toEqual([])
    permissions.next([])
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent))).toBeNull()
  })

  it('places the authorized library in the Bosi panel only and preserves the assistant state', async () => {
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    fixture.componentRef.setInput('menus', [
      { title: 'New task', link: '/chat/bosi/c', data: { action: 'newBosiConversation' } },
      {
        title: 'Explore',
        link: '/explore',
        icon: 'huge-discover-circle',
        data: { sidebarSection: 'explore', panel: 'explore', translationKey: 'Explore' }
      }
    ])
    fixture.detectChanges()
    const assistants: { isBosiConfigured: WritableSignal<boolean>; bosiLibrary: WritableSignal<object | null> } =
      fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent)).componentInstance
    const more = () =>
      fixture.componentInstance
        .groups()
        .flatMap((group) => group.items)
        .find((item) => item.data?.translationKey === 'More')

    expect(more()).toBeUndefined()
    const explore = () => fixture.debugElement.queryAll(By.css('[data-sidebar-panel-title="XP.MENU.Explore"]'))
    expect(explore().map((el) => el.attributes['aria-label'])).toEqual(['XP.MENU.Explore'])
    expect(explore()[0].injector.get(CloudSidebarPanelTriggerDirective).xpSidebarPanelKey()).toBe('explore')

    assistants.isBosiConfigured.set(true)
    fixture.detectChanges()
    expect(more()?.children?.map((item) => item.title)).toEqual(['My knowledgebases', 'Assistant settings'])
    expect(fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent)).componentInstance).toBe(assistants)

    assistants.bosiLibrary.set({ viewKey: 'platform.workspace-files__files' })
    fixture.detectChanges()
    const item = more()!.children![0]
    expect(item.data.action).toBe('openBosiLibrary')
    expect(explore()).toHaveLength(1)
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    fixture.componentInstance.onMenuClick(new Event('click'), item)
    await fixture.whenStable()
    expect(navigate).toHaveBeenCalledWith(
      ['/chat/bosi/c'],
      expect.objectContaining({
        queryParams: { view: 'platform.workspace-files__files', viewLayout: 'maximized' }
      })
    )
    assistants.bosiLibrary.set(null)
    fixture.detectChanges()
    fixture.componentInstance.onMenuClick(new Event('click'), item)
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(more()?.children?.map((item) => item.title)).toEqual(['My knowledgebases', 'Assistant settings'])

    assistants.isBosiConfigured.set(false)
    fixture.detectChanges()
    expect(more()).toBeUndefined()
    expect(explore()).toHaveLength(1)
    expect(fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent)).componentInstance).toBe(assistants)

    assistants.isBosiConfigured.set(true)
    fixture.detectChanges()
    expect(more()).toBeDefined()
  })
})
