import { TestBed } from '@angular/core/testing'
import { DOCUMENT } from '@angular/common'
import { ActivatedRoute, convertToParamMap } from '@angular/router'
import { HttpErrorResponse } from '@angular/common/http'
import { TranslateModule } from '@ngx-translate/core'
import { of, throwError } from 'rxjs'
import type { SetupPluginsResponse } from '@xpert-ai/contracts'
import { SetupPluginsService } from '../../@core/services/setup-plugins.service'
import { SetupPluginsComponent } from './setup-plugins.component'

jest.mock('../../@core', () => ({ getErrorMessage: (error: Error) => error.message }))

describe('SetupPluginsComponent final step', () => {
  const api = { status: jest.fn(), start: jest.fn() }
  const assign = jest.fn()
  const response = (phase: SetupPluginsResponse['progress']['phase']): SetupPluginsResponse => ({
    automaticRestart: true,
    progress: { phase, items: [], updatedAt: '' }
  })
  beforeEach(() => {
    jest.useFakeTimers()
    jest.resetAllMocks()
    TestBed.configureTestingModule({
      providers: [
        { provide: SetupPluginsService, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
        { provide: DOCUMENT, useValue: { defaultView: { location: { assign } } } }
      ]
    })
    api.status.mockReturnValue(of(response('idle')))
  })

  afterEach(() => {
    TestBed.resetTestingModule()
    jest.useRealTimers()
  })

  it('skips directly into the organization when requested', async () => {
    const component = TestBed.runInInjectionContext(() => new SetupPluginsComponent())
    await jest.advanceTimersByTimeAsync(0)
    expect(component.selected().size).toBe(0)
    api.start.mockReturnValue(of(response('completed')))
    void component.start(true)
    await jest.advanceTimersByTimeAsync(1500)
    expect(api.start).toHaveBeenCalledWith([], false)
    expect(assign).toHaveBeenCalledWith('/')
  })

  it('retains the intended App after plugin activation and rejects an external redirect', async () => {
    const route = { snapshot: { queryParamMap: convertToParamMap({}) } }
    TestBed.overrideProvider(ActivatedRoute, { useValue: route })
    const destination = '/explore/apps/sample?plugin=%40sample%2Fapp&setup=1'
    route.snapshot.queryParamMap = convertToParamMap({ returnUrl: destination })
    const component = TestBed.runInInjectionContext(() => new SetupPluginsComponent())
    component.enterOrganization()
    expect(assign).toHaveBeenLastCalledWith(destination)
    route.snapshot.queryParamMap = convertToParamMap({ returnUrl: 'https://external.test' })
    component.enterOrganization()
    expect(assign).toHaveBeenLastCalledWith('/')
  })

  it('tolerates restart disconnections and redirects only after activation completes', async () => {
    const component = TestBed.runInInjectionContext(() => new SetupPluginsComponent())
    await jest.advanceTimersByTimeAsync(0)
    api.start.mockReturnValue(of(response('restarting')))
    api.status
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
      .mockReturnValueOnce(of(response('restarting')))
      .mockReturnValueOnce(of(response('completed')))
    void component.start()
    await jest.advanceTimersByTimeAsync(2000)
    expect(component.disconnected()).toBe(true)
    expect(assign).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(2000)
    expect(assign).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(3500)
    expect(assign).toHaveBeenCalledTimes(1)
  })

  it('resumes a persisted installation after the setup page is reopened', async () => {
    const installing = response('installing')
    installing.progress.items = [
      { packageName: 'saved-plugin', title: 'Saved', status: 'pending', runtimeRequirements: [] }
    ]
    api.status.mockReturnValueOnce(of(installing)).mockReturnValue(of(response('completed')))
    api.start.mockReturnValueOnce(of(installing)).mockReturnValue(of(response('completed')))
    TestBed.runInInjectionContext(() => new SetupPluginsComponent())
    await jest.advanceTimersByTimeAsync(3500)
    expect(api.start).toHaveBeenCalledWith(['saved-plugin'], false)
    expect(assign).toHaveBeenCalledWith('/')
  })

  it('resumes an interrupted installation while the setup page stays open', async () => {
    const component = TestBed.runInInjectionContext(() => new SetupPluginsComponent())
    await jest.advanceTimersByTimeAsync(0)
    const installing = response('installing')
    installing.progress.items = [
      { packageName: 'saved-plugin', title: 'Saved', status: 'installing', runtimeRequirements: [] }
    ]
    installing.progress.defaultAgentPlugins = { status: 'pending' }
    api.start
      .mockReturnValueOnce(of(installing))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
      .mockReturnValueOnce(of(response('completed')))
    void component.start()
    await jest.advanceTimersByTimeAsync(2000)
    expect(component.disconnected()).toBe(true)
    expect(assign).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(3500)
    expect(api.start).toHaveBeenLastCalledWith(['saved-plugin'], true)
    expect(assign).toHaveBeenCalledTimes(1)
  })
  it('includes default Agent imports even when no native plugin is selected', async () => {
    const component = TestBed.runInInjectionContext(() => new SetupPluginsComponent())
    await jest.advanceTimersByTimeAsync(0)
    expect(component.importDefaults()).toBe(true)
    api.start.mockReturnValue(of(response('completed')))
    void component.start()
    await jest.advanceTimersByTimeAsync(1500)
    expect(api.start).toHaveBeenCalledWith([], true)
    expect(assign).toHaveBeenCalledWith('/')
  })
})

describe('SetupPluginsComponent progress display', () => {
  const api = { status: jest.fn(), start: jest.fn(), catalog: jest.fn() }
  const response = (phase: SetupPluginsResponse['progress']['phase']): SetupPluginsResponse => ({
    automaticRestart: true,
    progress: { phase, items: [], updatedAt: '' }
  })

  beforeEach(() => {
    jest.useFakeTimers()
    jest.resetAllMocks()
    TestBed.configureTestingModule({
      imports: [SetupPluginsComponent, TranslateModule.forRoot()],
      providers: [
        { provide: SetupPluginsService, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } }
      ]
    })
    api.status.mockReturnValue(of(response('idle')))
    api.catalog.mockReturnValue(
      of({
        items: [],
        total: 0,
        page: 1,
        pageSize: 12,
        selectableNames: [],
        facets: { types: [], businessCategories: [] },
        errors: []
      })
    )
  })

  afterEach(() => {
    TestBed.resetTestingModule()
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  it.each(['completed', 'installing'] as const)(
    'does not show empty installation progress after Skip returns %s',
    async (phase) => {
      api.start.mockReturnValue(of(response(phase)))
      const fixture = TestBed.createComponent(SetupPluginsComponent)
      const enterOrganization = jest.spyOn(fixture.componentInstance, 'enterOrganization').mockImplementation(() => {})
      fixture.detectChanges()
      await jest.advanceTimersByTimeAsync(0)
      fixture.detectChanges()
      const element: HTMLElement = fixture.nativeElement
      const skip = Array.from(element.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('XP.Onboarding.Skip')
      )
      expect(skip).toBeDefined()
      skip!.click()
      await jest.advanceTimersByTimeAsync(0)
      fixture.detectChanges()
      expect(api.start).toHaveBeenCalledWith([], false)
      expect(element.querySelector('[role="progressbar"]')).toBeNull()
      expect(element.textContent).not.toMatch(/0\s*\/\s*0/)
      expect(element.textContent).toContain('XP.Onboarding.PluginPhase_' + phase)
      if (phase === 'completed') {
        await jest.advanceTimersByTimeAsync(1500)
        expect(enterOrganization).toHaveBeenCalledTimes(1)
      }
    }
  )

  it('shows progress for an actual native-plugin installation', async () => {
    const installing = response('installing')
    installing.progress.items = [
      { packageName: 'example', title: 'Example plugin', status: 'installing', runtimeRequirements: [] }
    ]
    api.status.mockReturnValue(of(installing))
    api.start.mockReturnValue(of(installing))
    const fixture = TestBed.createComponent(SetupPluginsComponent)
    fixture.detectChanges()
    await jest.advanceTimersByTimeAsync(0)
    fixture.detectChanges()
    const element: HTMLElement = fixture.nativeElement
    expect(element.querySelector('[role="progressbar"]')).not.toBeNull()
    expect(element.textContent).toMatch(/0\s*\/\s*1/)
    expect(element.textContent).toContain('Example plugin')
  })

  it('keeps default-resource import status and recovery controls without native-plugin progress', async () => {
    const importing = response('installing')
    importing.progress.defaultAgentPlugins = { status: 'importing' }
    const attention = response('attention')
    attention.progress.defaultAgentPlugins = { status: 'failed', error: 'Import unavailable' }
    api.status.mockReturnValue(of(importing))
    api.start.mockReturnValueOnce(of(importing)).mockReturnValue(of(attention))
    const fixture = TestBed.createComponent(SetupPluginsComponent)
    fixture.detectChanges()
    await jest.advanceTimersByTimeAsync(0)
    fixture.detectChanges()
    const element: HTMLElement = fixture.nativeElement
    expect(element.textContent).toContain('XP.AgentPlugins.DefaultImportPhase_importing')
    expect(element.querySelector('[role="progressbar"]')).toBeNull()
    expect(element.textContent).not.toMatch(/0\s*\/\s*0/)
    await jest.advanceTimersByTimeAsync(2000)
    fixture.detectChanges()
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Import unavailable')
    expect(element.textContent).toContain('XP.Onboarding.PluginRetry')
    expect(element.textContent).toContain('XP.Onboarding.EnterOrganization')
  })
})
