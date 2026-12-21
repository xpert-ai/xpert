import { TestBed } from '@angular/core/testing'
import { TranslateService } from '@ngx-translate/core'
import { of, Subject, throwError } from 'rxjs'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { MarketplacePluginActivation } from './marketplace-plugin-activation'
describe('Marketplace plugin activation', () => {
  const item = {
    id: 'pkg:mail',
    pluginName: 'pkg',
    appName: 'mail',
    displayName: 'Mail',
    availability: 'installable' as const
  }
  const api = { ensureMarketplacePlugin: jest.fn(), getCards: jest.fn() }
  const runtime = { markRequired: jest.fn(), pending: () => null, convergence: () => null }
  beforeEach(() => {
    jest.clearAllMocks()
    api.ensureMarketplacePlugin.mockReturnValue(of({ success: true }))
    api.getCards.mockReturnValue(of([{ application: item }]))
    TestBed.configureTestingModule({
      providers: [
        MarketplacePluginActivation,
        { provide: PluginApplicationService, useValue: api },
        { provide: PluginRuntimeRestartService, useValue: runtime },
        { provide: TranslateService, useValue: { instant: (key: string) => key } }
      ]
    })
  })
  afterEach(() => {
    jest.useRealTimers()
    TestBed.resetTestingModule()
  })
  it('polls cards without replaying installation or initializing the application', async () => {
    jest.useFakeTimers()
    api.getCards.mockReturnValueOnce(of([]))
    const service = TestBed.inject(MarketplacePluginActivation)
    const operation = service.install(item, () => true)
    expect(await service.install(item, () => true)).toBe(false)
    await jest.advanceTimersByTimeAsync(1600)
    expect(await operation).toBe(true)
    expect(api.ensureMarketplacePlugin).toHaveBeenCalledTimes(1)
    expect(api.getCards).toHaveBeenCalledTimes(2)
    expect(service.progress()).toEqual({})
  })
  it('stops on permission loss before dispatching a follow-up request', async () => {
    const pending = new Subject()
    api.ensureMarketplacePlugin.mockReturnValueOnce(pending)
    let allowed = true
    const operation = TestBed.inject(MarketplacePluginActivation).install(item, () => allowed)
    allowed = false
    pending.next({ success: true, restartRequired: true })
    expect(await operation).toBe(false)
    expect(runtime.markRequired).not.toHaveBeenCalled()
    expect(api.getCards).not.toHaveBeenCalled()
  })
  it('surfaces an uncertain installation outcome without retrying the mutation', async () => {
    api.ensureMarketplacePlugin.mockReturnValueOnce(throwError(() => new Error('offline')))
    const service = TestBed.inject(MarketplacePluginActivation)
    expect(await service.install(item, () => true)).toBe(false)
    expect(api.ensureMarketplacePlugin).toHaveBeenCalledTimes(1)
    expect(service.progress()[item.id].stage).toBe('failed')
  })
})
