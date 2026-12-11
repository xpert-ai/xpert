// Keep the real page/component graph while excluding the unused editor runtime.
jest.mock('@milkdown/crepe', () => ({ Crepe: class {} }))

import { ComponentFixture, TestBed } from '@angular/core/testing'
import { signal } from '@angular/core'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { provideRouter } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { KnowledgebaseService, ToastrService, XpertAgentService, XpertToolsetService } from '@cloud/app/@core'
import { PluginAPIService, Store } from '@cloud/app/@core/state'
import type { IPluginDescriptor, IPluginUpdateResult } from '@xpert-ai/contracts'
import { RequestScopeLevel } from '@xpert-ai/contracts'
import { BehaviorSubject, Observable, of, Subject } from 'rxjs'
import { PluginsComponent } from './plugins.component'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'

describe('installed plugin cards', () => {
  let fixture: ComponentFixture<PluginsComponent>
  let responses: Map<string, Subject<IPluginUpdateResult>>
  let scope: BehaviorSubject<{ level: RequestScopeLevel.ORGANIZATION; organizationId: string }>
  let user: BehaviorSubject<{ id: string; tenantId: string }>
  const toastr = { error: jest.fn() }
  const plugins: IPluginDescriptor[] = ['A', 'B', 'C'].map((name) => ({
    name,
    scopeKey: 'org-1',
    organizationId: 'org-1',
    meta: { name, displayName: name, version: '1.0.0' },
    level: 'organization',
    isGlobal: false,
    effectiveInCurrentScope: true,
    canUpdate: true,
    canUninstall: true,
    canRefresh: true
  }))
  const api = {
    getPlugins: jest.fn<Observable<IPluginDescriptor[]>, []>(),
    getMarketplace: jest.fn(() => of({ items: [] })),
    getLatestVersions: jest.fn(() =>
      of(
        plugins.map((plugin) => ({
          name: plugin.name,
          scopeKey: plugin.scopeKey,
          hasUpdate: true,
          latestVersion: '2.0.0',
          check: { status: 'success', latestVersion: '2.0.0', checkedAt: '2026-12-11T00:00:00Z' }
        }))
      )
    ),
    update: jest.fn((name: string) => responses.get(name)!),
    refresh: jest.fn(),
    uninstall: jest.fn()
  }

  beforeEach(async () => {
    responses = new Map(['A', 'B', 'C'].map((name) => [name, new Subject<IPluginUpdateResult>()]))
    jest.clearAllMocks()
    api.getPlugins.mockReset().mockImplementation(() => of(plugins.map((plugin) => ({ ...plugin }))))
    scope = new BehaviorSubject({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-1' })
    user = new BehaviorSubject({ id: 'user-1', tenantId: 'tenant-1' })
    await TestBed.configureTestingModule({
      imports: [PluginsComponent, TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: Store,
          useValue: {
            user$: user,
            preferredLanguage$: of('en'),
            activeScope: { level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-1' },
            selectActiveScope: () => scope
          }
        },
        { provide: PluginAPIService, useValue: api },
        { provide: ToastrService, useValue: toastr },
        ...[KnowledgebaseService, XpertAgentService, XpertToolsetService].map((provide) => ({
          provide,
          useValue: { refresh: jest.fn() }
        })),
        {
          provide: PluginRuntimeRestartService,
          useValue: {
            completedRevision: signal(0),
            completedGeneration: signal(0),
            completedRequirements: signal([]),
            pending: signal(null),
            convergence: signal(null),
            isApplyingInBackground: signal(false),
            showManualRestart: signal(false)
          }
        }
      ]
    }).compileComponents()
    const translate = TestBed.inject(TranslateService)
    translate.setTranslation('en', {
      XP: {
        Plugin: {
          UpdateToVersion: 'Update to {{version}}',
          RemovePlugin: 'Remove this plugin',
          Operation_update: 'Update',
          OperationPhase_running: 'Processing',
          OperationPhase_succeeded: 'Completed',
          OperationPhase_failed: 'Failed'
        }
      }
    })
    translate.use('en')
    fixture = TestBed.createComponent(PluginsComponent)
    await settle()
  })

  afterEach(() => {
    fixture?.destroy()
    TestBed.resetTestingModule()
  })

  async function settle() {
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
  }
  function card(name: string): HTMLElement {
    const element: HTMLElement = fixture.nativeElement
    return element.querySelector<HTMLElement>(`[data-plugin-key="org-1:${name}"]`)!
  }
  function updateButton(name: string) {
    return Array.from(card(name).querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Update to')
    )!
  }
  function finish(name: string) {
    responses
      .get(name)!
      .next({ success: true, name, packageName: name, organizationId: 'org-1', currentVersion: '2.0.0', updated: true })
    responses.get(name)!.complete()
  }
  function reload() {
    fixture.ngZone!.run(() => fixture.componentInstance.reload())
  }

  it('shows both loading states, disables conflicting actions, and preserves A when B completes first', async () => {
    updateButton('A').click()
    await settle()
    updateButton('B').click()
    await settle()
    updateButton('A').click()
    expect(api.update.mock.calls.map(([name]) => name)).toEqual(['A', 'B'])
    expect(card('A').querySelector('xp-plugin-operation-status [role="status"]')?.textContent).toContain('Processing')
    expect(card('B').querySelector('xp-plugin-operation-status')?.textContent).toContain('Processing')
    expect(updateButton('A').disabled).toBe(true)
    expect(updateButton('B').disabled).toBe(true)
    expect(updateButton('C').disabled).toBe(false)
    expect(card('A').querySelector<HTMLButtonElement>('button[aria-label="Remove this plugin"]')?.disabled).toBe(true)
    finish('B')
    await settle()
    expect(card('B').querySelector('xp-plugin-operation-status')?.textContent).toContain('Completed')
    expect(card('A').querySelector('xp-plugin-operation-status')?.textContent).toContain('Processing')
    expect(updateButton('A').disabled).toBe(true)
    finish('A')
    await settle()
    expect(card('A').querySelector('xp-plugin-operation-status')?.textContent).toContain('Completed')
  })

  it('retains the actual error after another card refreshes the installed list', async () => {
    updateButton('A').click()
    updateButton('B').click()
    responses.get('A')!.error(new Error('npm failed to download A'))
    await settle()
    finish('B')
    await settle()
    expect(card('A').querySelector('xp-plugin-operation-status')?.textContent).toContain('npm failed to download A')
    expect(card('B').querySelector('xp-plugin-operation-status')?.textContent).toContain('Completed')
    expect(card('A').querySelector('xp-plugin-operation-status [role="status"]')?.getAttribute('aria-live')).toBe(
      'polite'
    )
  })

  it('keeps the same card DOM, focus, order and other update actions during slow background reads', async () => {
    const list = new Subject<IPluginDescriptor[]>()
    api.getPlugins.mockReturnValueOnce(list)
    const cards = ['A', 'B', 'C'].map(card)
    const cButton = updateButton('C')
    cButton.focus()
    updateButton('A').click()
    updateButton('B').click()
    finish('B')
    await settle()
    expect(api.getPlugins).toHaveBeenCalledTimes(2)
    expect(fixture.componentInstance.pluginsLoading()).toBe(false)
    for (const [index, name] of ['A', 'B', 'C'].entries()) expect(card(name)).toBe(cards[index])
    expect(updateButton('C')).toBe(cButton)
    expect(cButton.disabled).toBe(false)
    expect(document.activeElement).toBe(cButton)
    expect(card('A').textContent).toContain('Processing')
    expect(card('B').textContent).toContain('Completed')
    cButton.click()
    await settle()
    expect(api.update.mock.calls.map(([name]) => name)).toEqual(['A', 'B', 'C'])
    list.next([plugins[2], plugins[1], plugins[0]])
    await settle()
    for (const [index, name] of ['A', 'B', 'C'].entries()) expect(card(name)).toBe(cards[index])
    expect(
      Array.from(fixture.nativeElement.querySelectorAll('[data-plugin-key]'), (node: Element) =>
        node.getAttribute('data-plugin-key')
      )
    ).toEqual(['org-1:A', 'org-1:B', 'org-1:C'])
    expect(api.getLatestVersions).toHaveBeenCalledTimes(1)
    expect(updateButton('C')).toBe(cButton)
  })

  it('keeps cards and actions after a background list error and recovers on retry', async () => {
    const list = new Subject<IPluginDescriptor[]>()
    api.getPlugins.mockReturnValueOnce(list)
    const existing = card('C')
    reload()
    await settle()
    list.error(new Error('List temporarily unavailable'))
    await settle()
    expect(card('C')).toBe(existing)
    expect(updateButton('C').disabled).toBe(false)
    expect(fixture.componentInstance.pluginsError()).toBeNull()
    expect(toastr.error).toHaveBeenCalledWith('List temporarily unavailable')
    reload()
    await settle()
    expect(card('C')).toBe(existing)
  })

  it.each(['scope', 'account'])('hides old cards while a new %s loads and ignores the old read', async (change) => {
    const stale = new Subject<IPluginDescriptor[]>()
    const current = new Subject<IPluginDescriptor[]>()
    api.getPlugins.mockReturnValueOnce(stale).mockReturnValueOnce(current)
    reload()
    await settle()
    if (change === 'scope') scope.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-2' })
    else user.next({ id: 'user-2', tenantId: 'tenant-1' })
    await settle()
    expect(fixture.componentInstance.pluginsLoading()).toBe(true)
    expect(fixture.nativeElement.querySelectorAll('[data-plugin-key]')).toHaveLength(0)
    expect(stale.observed).toBe(false)
    stale.next(plugins)
    current.next([{ ...plugins[0], scopeKey: 'org-2' }])
    await settle()
    expect(fixture.nativeElement.querySelector('[data-plugin-key="org-1:A"]')).toBeNull()
    expect(fixture.nativeElement.querySelector('[data-plugin-key="org-2:A"]')).not.toBeNull()
  })
})
