import { TestBed } from '@angular/core/testing'
import { of, throwError } from 'rxjs'
import { DefaultModelRole } from '@xpert-ai/contracts'
jest.mock('@cloud/app/@core', () => ({
  CopilotServerService: class CopilotServerService {},
  getErrorMessage: (error: Error) => error.message
}))
jest.mock('@cloud/app/@shared/copilot/copilot-config-form/form.component', () => ({
  CopilotConfigFormComponent: class CopilotConfigFormComponent {}
}))
import { CopilotServerService } from '@cloud/app/@core'
import { AppModelSetupComponent } from './app-model-setup.component'

describe('Inline application model setup', () => {
  const models = { prepareDefaultModelSetup: jest.fn(), getDefaultModelSetup: jest.fn() }
  beforeEach(() => {
    jest.resetAllMocks()
    TestBed.configureTestingModule({ providers: [{ provide: CopilotServerService, useValue: models }] })
  })
  it('prepares a model only on request through the existing service', async () => {
    const component = TestBed.runInInjectionContext(() => new AppModelSetupComponent())
    expect(models.prepareDefaultModelSetup).not.toHaveBeenCalled()
    models.prepareDefaultModelSetup.mockReturnValue(of({ id: 'connection' }))
    await component.prepare()
    expect(models.prepareDefaultModelSetup).toHaveBeenCalledWith(DefaultModelRole.Primary)
    expect(component.copilot()?.id).toBe('connection')
  })
  it('re-reads saved configuration before refreshing application preflight', async () => {
    const component = TestBed.runInInjectionContext(() => new AppModelSetupComponent())
    const changed = jest.fn()
    component.changed.subscribe(changed)
    models.getDefaultModelSetup.mockReturnValue(of({ id: 'saved' }))
    await component.refresh()
    expect(component.copilot()?.id).toBe('saved')
    expect(changed).toHaveBeenCalledTimes(1)
  })
  it('retains the actual configuration failure for an explicit retry', async () => {
    const component = TestBed.runInInjectionContext(() => new AppModelSetupComponent())
    models.prepareDefaultModelSetup.mockReturnValue(throwError(() => new Error('Configuration permission required')))
    await component.prepare()
    expect(component.error()).toBe('Configuration permission required')
    expect(component.busy()).toBe(false)
    expect(component.copilot()).toBeNull()
  })
})
