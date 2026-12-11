jest.mock('@cloud/app/@shared/xpert/bosi-onboarding/bosi-onboarding.component', () => {
  const { Component } = jest.requireActual('@angular/core')
  @Component({ standalone: true, selector: 'xp-bosi-onboarding', template: '' })
  class BosiOnboardingComponent {}
  return { BosiOnboardingComponent }
})
import { BosiService } from '@cloud/app/@core/services/bosi.service'
import { AssistantBindingService } from '@cloud/app/@core/services/assistant-binding.service'
jest.mock('./bosi-conversation-pane.component', () => {
  const { Component, Input } = jest.requireActual('@angular/core')
  @Component({
    standalone: true,
    selector: 'xp-bosi-conversation-pane',
    template: '<textarea></textarea>'
  })
  class BosiConversationPaneComponent {
    @Input() scope = 'task'
  }
  return { BosiConversationPaneComponent }
})

jest.mock('./bosi.facade', () => ({
  BosiFacade: class BosiFacade {}
}))

jest.mock('./bosi-organization-prompt.component', () => {
  const { Component, EventEmitter, Output } = jest.requireActual('@angular/core')
  @Component({ standalone: true, selector: 'xp-bosi-organization-prompt', template: '' })
  class BosiOrganizationPromptComponent {
    @Output() cancelled = new EventEmitter()
  }
  return { BosiOrganizationPromptComponent }
})

jest.mock('./bosi-setup-wizard.component', () => {
  const { Component } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-bosi-setup-wizard',
    template: ''
  })
  class BosiSetupWizardComponent {}

  return {
    BosiSetupWizardComponent
  }
})

jest.mock('../../../@core', () => ({
  Store: class Store {},
  XpertAPIService: class XpertAPIService {},
  XpertTypeEnum: {
    Agent: 'agent'
  }
}))

import { TranslateModule } from '@ngx-translate/core'
import { Dialog } from '@angular/cdk/dialog'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router'
import { Observable, of, Subject, throwError } from 'rxjs'
import { Store, XpertAPIService } from '../../../@core'
import { BosiComponent } from './bosi.component'
import { BosiFacade } from './bosi.facade'
import { BosiSetupWizardComponent } from './bosi-setup-wizard.component'

function createFacadeMock(viewState: 'organization-required' | 'wizard' | 'ready' | 'error' = 'ready') {
  return {
    loading: signal(false),
    currentUrl: signal('/chat/bosi'),
    userId: signal('user-1'),
    organizationId: signal('org-1'),
    xpertId: signal('xpert-1'),
    viewState: signal(viewState),
    hasLoadedXperts: signal(false),
    isConversationRoute: signal(false),
    navigateToOverview: jest.fn()
  }
}

describe('BosiComponent', () => {
  async function setup(
    viewState: 'organization-required' | 'wizard' | 'ready' | 'error' = 'ready',
    options?: {
      onboarding?: string
      xpertCount?: number
      userId?: string
      organizationId?: string | null
      pendingBootstrap?: boolean
      loading?: boolean
    }
  ) {
    const closed = new Subject<unknown>()
    const dialogRef = {
      closed,
      close: jest.fn(() => closed.next(undefined))
    }
    const dialog = {
      open: jest.fn(() => dialogRef)
    }
    const facade = createFacadeMock(viewState)
    facade.userId.set(options?.userId ?? 'user-1')
    if (options?.organizationId !== undefined) facade.organizationId.set(options.organizationId)
    facade.loading.set(options?.loading ?? false)
    const route = {
      queryParamMap: of(convertToParamMap(options?.onboarding ? { onboarding: options.onboarding } : {}))
    }
    const router = {
      navigate: jest.fn().mockResolvedValue(true)
    }
    const xpertService = {
      getMyAll: jest.fn(
        (): Observable<{ items: never[]; total: number }> =>
          of({
            items: [],
            total: options?.xpertCount ?? 0
          })
      )
    }
    const store = {
      userId: options?.userId ?? 'user-1'
    }

    TestBed.resetTestingModule()
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), BosiComponent],
      providers: [
        {
          provide: BosiService,
          useValue: {
            setup: jest.fn().mockResolvedValue({
              assistantId: 'xpert-1',
              progress: options?.pendingBootstrap ? { phase: 'welcome_pending' } : null
            })
          }
        },
        { provide: AssistantBindingService, useValue: { refreshPersonalBinding: jest.fn() } },
        provideRouter([]),
        {
          provide: BosiFacade,
          useValue: facade
        },
        {
          provide: Dialog,
          useValue: dialog
        },
        {
          provide: ActivatedRoute,
          useValue: route
        },
        {
          provide: Router,
          useValue: router
        },
        {
          provide: XpertAPIService,
          useValue: xpertService
        },
        {
          provide: Store,
          useValue: store
        }
      ]
    }).compileComponents()

    const fixture = TestBed.createComponent(BosiComponent)
    fixture.detectChanges()

    return {
      dialog,
      dialogRef,
      facade,
      fixture,
      router,
      store,
      xpertService
    }
  }

  afterEach(() => {
    TestBed.resetTestingModule()
    jest.clearAllMocks()
  })

  it('renders the router outlet shell for nested Bosi pages', async () => {
    const { fixture } = await setup()

    expect(fixture.debugElement.query(By.css('router-outlet'))).not.toBeNull()
  })

  it('does not open the entry onboarding dialog just because setup is required', async () => {
    const { dialog } = await setup('wizard')

    expect(dialog.open).not.toHaveBeenCalled()
  })

  it('provides organization selection on a fresh login without an onboarding query', async () => {
    const { fixture, dialog } = await setup('organization-required', { organizationId: null })
    expect(fixture.nativeElement.querySelector('xp-bosi-organization-prompt')).not.toBeNull()
    expect(dialog.open).not.toHaveBeenCalled()
  })

  it('resumes the welcome checkpoint after refreshing with an existing binding', async () => {
    const { fixture, dialog } = await setup('ready', { pendingBootstrap: true })
    await fixture.whenStable()
    expect(dialog.open).toHaveBeenCalledWith(BosiSetupWizardComponent, expect.any(Object))
  })

  it('renders the shared Bosi onboarding when a conversation has no valid binding', async () => {
    const { facade, fixture } = await setup('wizard')

    facade.isConversationRoute.set(true)
    facade.hasLoadedXperts.set(true)
    fixture.detectChanges()

    expect(facade.navigateToOverview).not.toHaveBeenCalled()
    expect(fixture.nativeElement.querySelector('xp-bosi-onboarding')).not.toBeNull()
  })

  it('does not leave the conversation route before binding availability finishes loading', async () => {
    const { facade, fixture } = await setup('wizard')

    facade.isConversationRoute.set(true)
    fixture.detectChanges()

    expect(facade.navigateToOverview).not.toHaveBeenCalled()
  })

  it('keeps Bosi onboarding on the current route', async () => {
    const { facade, fixture } = await setup('wizard')

    facade.hasLoadedXperts.set(true)
    fixture.detectChanges()

    expect(facade.navigateToOverview).not.toHaveBeenCalled()
  })

  it('opens the onboarding dialog when the entry guide routes with the Bosi onboarding flag', async () => {
    const { dialog, fixture, router } = await setup('wizard', { onboarding: 'bosi' })
    await Promise.resolve()
    fixture.detectChanges()

    expect(dialog.open).toHaveBeenCalledWith(
      BosiSetupWizardComponent,
      expect.objectContaining({
        disableClose: true,
        injector: expect.anything()
      })
    )
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        queryParams: {
          onboarding: null,
          workspaceDataScope: null
        },
        queryParamsHandling: 'merge',
        replaceUrl: true
      })
    )
  })

  it('checks entry onboarding creation eligibility against the current user self-created xperts', async () => {
    const { fixture, xpertService } = await setup('wizard', { onboarding: 'bosi', userId: 'user-42' })
    await Promise.resolve()
    fixture.detectChanges()

    expect(xpertService.getMyAll).toHaveBeenCalledWith({
      where: {
        createdById: 'user-42',
        organizationId: 'org-1',
        type: 'agent',
        latest: true
      },
      take: 1
    })
  })

  it('opens explicit onboarding without a binding even when applications have already created assistants', async () => {
    const { dialog, fixture, router, xpertService } = await setup('wizard', { onboarding: 'bosi', xpertCount: 3 })
    await Promise.resolve()
    fixture.detectChanges()

    expect(xpertService.getMyAll).toHaveBeenCalled()
    expect(dialog.open).toHaveBeenCalledWith(BosiSetupWizardComponent, expect.any(Object))
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        queryParams: {
          onboarding: null,
          workspaceDataScope: null
        },
        queryParamsHandling: 'merge',
        replaceUrl: true
      })
    )
  })

  it('waits for an organization without querying assistants or consuming the onboarding link', async () => {
    const { dialog, fixture, router, xpertService } = await setup('organization-required', {
      onboarding: 'bosi',
      organizationId: null
    })
    await fixture.whenStable()
    fixture.detectChanges()

    expect(dialog.open).not.toHaveBeenCalled()
    expect(xpertService.getMyAll).not.toHaveBeenCalled()
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('continues after the selected organization finishes loading', async () => {
    const { dialog, facade, fixture, xpertService } = await setup('organization-required', {
      onboarding: 'bosi',
      organizationId: null
    })
    facade.organizationId.set('org-2')
    facade.loading.set(true)
    facade.viewState.set('wizard')
    fixture.detectChanges()
    await fixture.whenStable()
    expect(xpertService.getMyAll).not.toHaveBeenCalled()

    facade.loading.set(false)
    fixture.detectChanges()
    await Promise.resolve()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(xpertService.getMyAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: 'org-2' })
      })
    )
    expect(dialog.open).toHaveBeenCalledTimes(1)
  })

  it('uses the existing valid configuration without opening initialization', async () => {
    const { dialog, fixture, router, xpertService } = await setup('ready', { onboarding: 'bosi' })
    await fixture.whenStable()
    expect(dialog.open).not.toHaveBeenCalled()
    expect(xpertService.getMyAll).not.toHaveBeenCalled()
    expect(router.navigate).toHaveBeenCalled()
  })

  it('ignores an assistant lookup that completes after returning to tenant scope', async () => {
    const { dialog, facade, fixture, router, xpertService } = await setup('wizard', {
      onboarding: 'bosi',
      loading: true
    })
    const result = new Subject<{ items: never[]; total: number }>()
    xpertService.getMyAll.mockReturnValue(result)
    facade.loading.set(false)
    fixture.detectChanges()
    facade.organizationId.set(null)
    facade.viewState.set('organization-required')
    fixture.detectChanges()
    result.next({ items: [], total: 0 })
    await fixture.whenStable()
    expect(dialog.open).not.toHaveBeenCalled()
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('does not reopen after the user dismisses initialization and changes organizations', async () => {
    const { dialog, dialogRef, facade, fixture } = await setup('wizard', { onboarding: 'bosi' })
    await fixture.whenStable()
    fixture.detectChanges()
    dialogRef.close()
    facade.organizationId.set('org-2')
    fixture.detectChanges()
    await fixture.whenStable()
    expect(dialog.open).toHaveBeenCalledTimes(1)
  })

  it('cancels the pending organization prompt without resuming after selection', async () => {
    const { dialog, facade, fixture, router, xpertService } = await setup('organization-required', {
      onboarding: 'bosi',
      organizationId: null
    })
    fixture.debugElement.query(By.css('xp-bosi-organization-prompt')).triggerEventHandler('cancelled')
    fixture.detectChanges()
    expect(router.navigate).toHaveBeenCalledWith(['/chat'])
    facade.organizationId.set('org-2')
    facade.viewState.set('wizard')
    fixture.detectChanges()
    await fixture.whenStable()
    expect(xpertService.getMyAll).not.toHaveBeenCalled()
    expect(dialog.open).not.toHaveBeenCalled()
    expect(router.navigate).toHaveBeenCalled()
  })

  it('keeps the intent on lookup failure and retries only on request', async () => {
    const { dialog, facade, fixture, router, xpertService } = await setup('wizard', {
      onboarding: 'bosi',
      loading: true
    })
    xpertService.getMyAll.mockReturnValueOnce(throwError(() => new Error('offline')))
    facade.loading.set(false)
    fixture.detectChanges()
    await Promise.resolve()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('XP.Chat.Bosi.OnboardingCheckFailed')
    expect(router.navigate).not.toHaveBeenCalled()
    expect(xpertService.getMyAll).toHaveBeenCalledTimes(1)
    fixture.componentInstance.retryEntryOnboarding()
    await Promise.resolve()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(dialog.open).toHaveBeenCalledTimes(1)
  })

  it('does not open a dialog or navigate when an old lookup completes after leaving the page', async () => {
    const { dialog, facade, fixture, router, xpertService } = await setup('wizard', {
      onboarding: 'bosi',
      loading: true
    })
    const result = new Subject<{ items: never[]; total: number }>()
    xpertService.getMyAll.mockReturnValue(result)
    facade.loading.set(false)
    fixture.detectChanges()
    fixture.destroy()
    result.next({ items: [], total: 0 })
    await Promise.resolve()
    expect(dialog.open).not.toHaveBeenCalled()
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('closes an open setup on scope change and rechecks the newly selected organization', async () => {
    const { dialog, dialogRef, facade, fixture, xpertService } = await setup('wizard', { onboarding: 'bosi' })
    await fixture.whenStable()
    fixture.detectChanges()
    xpertService.getMyAll.mockReturnValueOnce(of({ items: [], total: 1 }))
    facade.organizationId.set('org-2')
    fixture.detectChanges()
    await fixture.whenStable()
    expect(dialogRef.close).toHaveBeenCalledTimes(1)
    expect(xpertService.getMyAll).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: 'org-2' })
      })
    )
    expect(dialog.open).toHaveBeenCalledTimes(1)
  })
  it('keeps separate composer instances mounted when switching between tasks and the assistant', async () => {
    const { fixture, facade } = await setup()
    facade.currentUrl.set('/chat/bosi/c')
    fixture.detectChanges()
    const taskPane = fixture.nativeElement.querySelector('xp-bosi-conversation-pane') as HTMLElement
    const taskInput = taskPane.querySelector('textarea')
    taskInput.value = 'Unsent task input'
    facade.currentUrl.set('/chat/bosi/assistant')
    fixture.detectChanges()
    const panes = fixture.nativeElement.querySelectorAll('xp-bosi-conversation-pane') as NodeListOf<HTMLElement>
    expect(panes).toHaveLength(2)
    expect(taskPane.style.display).toBe('none')
    expect(taskPane.hasAttribute('inert')).toBe(true)
    panes[1].querySelector('textarea').value = 'Unsent assistant input'
    facade.currentUrl.set('/chat/bosi/c')
    fixture.detectChanges()
    expect(panes[0].querySelector('textarea').value).toBe('Unsent task input')
    expect(panes[1].querySelector('textarea').value).toBe('Unsent assistant input')
    expect(panes[1].style.display).toBe('none')
    expect(panes[0].hasAttribute('inert')).toBe(false)
  })

  it('discards mounted conversation state when the organization changes', async () => {
    const { fixture, facade } = await setup()
    facade.currentUrl.set('/chat/bosi/assistant')
    fixture.detectChanges()
    const previous = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement
    previous.value = 'Private draft'
    facade.organizationId.set('org-2')
    fixture.detectChanges()
    const current = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement
    expect(current).not.toBe(previous)
    expect(current.value).toBe('')
  })
})
