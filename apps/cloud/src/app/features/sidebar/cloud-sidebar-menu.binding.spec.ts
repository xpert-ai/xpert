import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { TranslateModule } from '@ngx-translate/core'
import { type WritableSignal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { provideRouter } from '@angular/router'
import { BehaviorSubject } from 'rxjs'
import { Store } from '../../@core/state'
import { CloudSidebarAssistantsComponent } from './cloud-sidebar-assistants.component'
import { CloudSidebarPanelTriggerDirective } from './cloud-sidebar-panel-trigger.directive'
import { CloudSidebarMenuComponent } from './cloud-sidebar-menu.component'
import { SettingsNavigationService } from '../setting/settings-navigation.service'

jest.mock('./cloud-sidebar-assistants.component', () => {
  const { Component, signal, Input } = jest.requireActual('@angular/core')

  @Component({ standalone: true, selector: 'xp-cloud-sidebar-assistants', template: '' })
  class CloudSidebarAssistantsComponent {
    readonly isBosiConfigured = signal(false)
    readonly bosiViews = signal({ items: [] })
    readonly openBosiView = jest.fn().mockResolvedValue(true)
    readonly activateBosiPanel = jest.fn()
    @Input() collapsed = false
    @Input() enabled = true
    @Input() embedded = false
    @Input() recentProjects: unknown[] = []
    readonly libraryProjectLabel = jest.fn()
  }

  return { CloudSidebarAssistantsComponent }
})

describe('CloudSidebarMenuComponent binding visibility', () => {
  const permissions = new BehaviorSubject<string[]>([])
  beforeEach(() => {
    permissions.next([AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.KNOWLEDGEBASE_EDIT])
    TestBed.configureTestingModule({
      imports: [CloudSidebarMenuComponent, TranslateModule.forRoot()],
      providers: [
        { provide: SettingsNavigationService, useValue: { groups: () => [] } },
        provideRouter([]),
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
    const assistants: {
      isBosiConfigured: WritableSignal<boolean>
      bosiViews: WritableSignal<{ items: { viewKey: string }[] }>
      openBosiView: jest.Mock
    } = fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent)).componentInstance
    assistants.isBosiConfigured.set(true)
    fixture.detectChanges()
    expect(fixture.componentInstance.groups().flatMap((group) => group.items)).toEqual([])
    assistants.bosiViews.set({ items: [{ viewKey: 'platform.workspace-files__files' }] })
    fixture.detectChanges()
    expect(
      fixture.componentInstance
        .groups()
        .flatMap((group) => group.items.flatMap((item) => item.children?.map((child) => child.title) ?? []))
    ).toEqual(['Resource library'])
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
    const assistants: {
      isBosiConfigured: WritableSignal<boolean>
      bosiViews: WritableSignal<{ items: { viewKey: string }[] }>
      openBosiView: jest.Mock
    } = fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent)).componentInstance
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
    expect(more()).toBeUndefined()
    assistants.bosiViews.set({
      items: [
        { viewKey: 'knowledgebase_workbench__knowledgebase_workbench' },
        { viewKey: 'platform.assistant-settings__settings' },
        { viewKey: 'spaces.views__spaces.workspace' }
      ]
    })
    fixture.detectChanges()
    expect(more()?.children?.map((item) => item.title)).toEqual([
      'Resource library',
      'Knowledgebase',
      'Assistant settings'
    ])
    expect(explore()).toHaveLength(1)
    fixture.componentInstance.onMenuClick(new Event('click'), more()!.children![0])
    fixture.componentInstance.onMenuClick(new Event('click'), more()!.children![1])
    fixture.componentInstance.onMenuClick(new Event('click'), more()!.children![2])
    await fixture.whenStable()
    expect(assistants.openBosiView.mock.calls).toEqual([
      ['spaces.views__spaces.workspace'],
      ['knowledgebase_workbench__knowledgebase_workbench'],
      ['platform.assistant-settings__settings']
    ])
    assistants.bosiViews.set({ items: [] })
    fixture.detectChanges()
    expect(more()).toBeUndefined()

    assistants.isBosiConfigured.set(false)
    fixture.detectChanges()
    expect(more()).toBeUndefined()
    expect(explore()).toHaveLength(1)
    expect(fixture.debugElement.query(By.directive(CloudSidebarAssistantsComponent)).componentInstance).toBe(assistants)

    assistants.isBosiConfigured.set(true)
    fixture.detectChanges()
    expect(more()).toBeUndefined()
    permissions.next([AIPermissionsEnum.CHAT_VIEW])
    assistants.bosiViews.set({ items: [{ viewKey: 'knowledgebase_workbench' }] })
    fixture.detectChanges()
    expect(more()?.children).toMatchObject([{ title: 'Knowledgebase', data: { viewKey: 'knowledgebase_workbench' } }])
    expect(more()?.children?.[0].link).toBeUndefined()
  })
})
