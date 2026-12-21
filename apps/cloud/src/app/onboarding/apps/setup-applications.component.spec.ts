import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router'
import { Store } from '@cloud/app/@core'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { OnboardingProgressService } from '@cloud/app/@core/services/onboarding-progress.service'
import { SetupApplicationsPageComponent } from './setup-applications.component'

describe('System application guide', () => {
  const target = '/explore/apps/mail?plugin=pkg&setup=1'
  const render = (params: Record<string, string> = {}) => {
    const progress = { finish: jest.fn().mockResolvedValue({}), restore: jest.fn() }
    const router = { navigate: jest.fn(), navigateByUrl: jest.fn() }
    const scope = { key: signal('default') }
    TestBed.configureTestingModule({
      imports: [SetupApplicationsPageComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(params) } } },
        { provide: Store, useValue: { organizationId: 'default' } },
        { provide: OnboardingProgressService, useValue: progress },
        { provide: ApplicationScopeService, useValue: scope },
        { provide: Router, useValue: router }
      ]
    }).overrideComponent(SetupApplicationsPageComponent, { set: { imports: [], template: '' } })
    const fixture = TestBed.createComponent(SetupApplicationsPageComponent)
    fixture.detectChanges()
    return { fixture, view: fixture.componentInstance, progress, router, scope }
  }
  afterEach(() => TestBed.resetTestingModule())
  it('finishes the system guide once and forwards only a valid app link', async () => {
    const { view, progress, router } = render({ returnUrl: target })
    await Promise.all([view.finish(), view.finish()])
    expect(progress.finish).toHaveBeenCalledTimes(1)
    expect(router.navigateByUrl).toHaveBeenCalledWith(target)
  })
  it('drops an external redirect', async () => {
    const { view, router } = render({ returnUrl: 'https://external.invalid' })
    await view.finish()
    expect(router.navigateByUrl).toHaveBeenCalledWith('/')
  })
  it('preserves the Bosi return scope without completing the system guide', async () => {
    const { view, progress, router } = render({ returnTo: 'bosi', workspaceDataScope: 'user' })
    await view.finish()
    expect(progress.finish).not.toHaveBeenCalled()
    expect(router.navigate).toHaveBeenCalledWith(['/chat/bosi'], {
      queryParams: { onboarding: 'bosi', workspaceDataScope: 'user' }
    })
  })
  it('blocks completion during editing or after a scope change and allows restoring the default', async () => {
    const { view, progress, router, scope, fixture } = render({ returnUrl: target })
    view.busy.set(true)
    view.changeStep(1)
    await view.finish()
    expect(router.navigate).not.toHaveBeenCalled()
    scope.key.set('other')
    fixture.detectChanges()
    expect(view.busy()).toBe(false)
    await view.finish()
    expect(progress.finish).not.toHaveBeenCalled()
    await view.restore()
    expect(progress.restore).toHaveBeenCalledTimes(1)
  })
})
