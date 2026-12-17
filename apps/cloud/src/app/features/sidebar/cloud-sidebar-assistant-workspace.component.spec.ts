import { provideZard } from '@xpert-ai/headless-ui'
import { OverlayContainer } from '@angular/cdk/overlay'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { RequestScopeLevel, ScopeService, Store, XpertWorkspaceService } from '../../@core'
import { BehaviorSubject, of, Subject, throwError } from 'rxjs'
import {
  CloudSidebarAssistantWorkspaceComponent,
  SidebarAssistantWorkspaces
} from './cloud-sidebar-assistant-workspace.component'

jest.mock('../../@core', () => jest.requireActual('./cloud-sidebar-assistants.test-support').core)

const sales = {
  id: 'sales',
  name: 'Sales',
  organizationId: 'org',
  status: 'active',
  capabilities: { canRead: true, canWrite: true }
}
const finance = {
  ...sales,
  id: 'finance',
  name: 'Finance',
  capabilities: { canRead: false, canRun: true, canWrite: false }
}

describe('assistant workspace switcher', () => {
  const scope = signal<{ level: string; organizationId?: string }>({ level: 'organization', organizationId: 'org' })
  const permissions = new BehaviorSubject(true)
  const user = new BehaviorSubject({ id: 'user', tenantId: 'tenant' })
  const getAllMy = jest.fn()

  beforeEach(() => {
    scope.set({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org' })
    permissions.next(true)
    user.next({ id: 'user', tenantId: 'tenant' })
    getAllMy.mockReset().mockReturnValue(
      of({
        items: [
          sales,
          finance,
          { ...sales, id: 'archived', status: 'archived' },
          { ...sales, id: 'private', capabilities: { canRead: false, canRun: false } },
          { ...sales, id: 'external', organizationId: 'another' }
        ]
      })
    )
    TestBed.configureTestingModule({
      imports: [CloudSidebarAssistantWorkspaceComponent, TranslateModule.forRoot()],
      providers: [
        provideZard(),
        SidebarAssistantWorkspaces,
        { provide: ScopeService, useValue: { activeScope: scope } },
        {
          provide: Store,
          useValue: { user$: user, userRolePermissions$: permissions, hasPermission: () => permissions.value }
        },
        { provide: XpertWorkspaceService, useValue: { getAllMy } }
      ]
    })
  })

  async function render() {
    const fixture = TestBed.createComponent(CloudSidebarAssistantWorkspaceComponent)
    const state = TestBed.inject(SidebarAssistantWorkspaces)
    const overlay = TestBed.inject(OverlayContainer).getContainerElement()
    const settle = async () => {
      fixture.detectChanges()
      await fixture.whenStable()
      fixture.detectChanges()
    }
    await settle()
    const trigger: HTMLButtonElement = fixture.nativeElement.querySelector('[data-assistant-workspace]')
    return { state, overlay, trigger, settle }
  }

  it('loads runtime workspaces on demand, filters by name and always offers All assistants', async () => {
    const { state, overlay, trigger, settle } = await render()
    expect(getAllMy).not.toHaveBeenCalled()
    trigger.click()
    await settle()
    expect(getAllMy).toHaveBeenCalledWith(undefined, { purpose: 'runtime' })
    expect(state.list().items.map((item) => item.id)).toEqual(['sales', 'finance'])
    const input = overlay.querySelector('input')!
    input.value = ' fIn '
    input.dispatchEvent(new Event('input'))
    await settle()
    expect(overlay.querySelectorAll('[data-workspace-option]')).toHaveLength(2)
    expect(overlay.textContent).toContain('XP.Sidebar.ReadOnly')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
    expect(trigger.textContent).toContain('Finance')
    expect(overlay.querySelector('[role="dialog"]')).toBeNull()
    trigger.click()
    await settle()
    expect(overlay.querySelector('input')?.value).toBe('')
    expect(overlay.querySelector('[aria-pressed="true"]')?.textContent).toContain('Finance')
    overlay.querySelector<HTMLButtonElement>('[data-workspace-option]')!.click()
    await settle()
    expect(state.selected()).toBeNull()
  })

  it('supports keyboard navigation and a no-match search without losing the all option', async () => {
    const { overlay, trigger, settle } = await render()
    trigger.click()
    await settle()
    const input = overlay.querySelector('input')!
    input.value = 'unlisted'
    input.dispatchEvent(new Event('input'))
    await settle()
    expect(overlay.textContent).toContain('XP.Sidebar.Search.Empty')
    expect(overlay.querySelectorAll('[data-workspace-option]')).toHaveLength(1)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement).toBe(overlay.querySelector('[data-workspace-option]'))
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    expect(document.activeElement).toBe(input)
  })

  it('can retry errors and clears a selection if refreshed access no longer includes it', async () => {
    const { state, trigger, settle, overlay } = await render()
    getAllMy.mockReturnValueOnce(throwError(() => new Error('failed')))
    trigger.click()
    await settle()
    expect(overlay.textContent).toContain('XP.Sidebar.WorkspaceLoadFailed')
    const updates = new BehaviorSubject({ items: [sales] })
    getAllMy.mockReturnValue(updates)
    state.load()
    await settle()
    state.selected.set(state.list().items[0])
    expect(state.selected()?.id).toBe('sales')
    updates.next({ items: [] })
    await settle()
    expect(state.selected()).toBeNull()
  })

  it.each(['organization', 'tenant', 'account', 'permission'])('resets scoped data on %s change', async (change) => {
    const { state, trigger, settle, overlay } = await render()
    trigger.click()
    await settle()
    state.selected.set(state.list().items[0])
    const late = new Subject<{ items: (typeof sales)[] }>()
    getAllMy.mockReturnValue(late)
    state.load()
    expect(late.observed).toBe(true)
    if (change === 'organization') scope.set({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'other' })
    if (change === 'tenant') scope.set({ level: RequestScopeLevel.TENANT })
    if (change === 'account') user.next({ id: 'new-user', tenantId: 'tenant' })
    if (change === 'permission') permissions.next(false)
    await settle()
    expect(late.observed).toBe(false)
    expect(overlay.querySelector('[role="dialog"]')).toBeNull()
    expect(state.list().items).toEqual([])
    expect(state.selected()).toBeNull()
    if (change === 'tenant' || change === 'permission') {
      state.load()
      expect(getAllMy).toHaveBeenCalledTimes(2)
    }
  })
})
