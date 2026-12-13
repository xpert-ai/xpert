import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { TranslateModule } from '@ngx-translate/core'
import { AiModelTypeEnum } from '@xpert-ai/contracts'
import { ZardSelectComponent } from '@xpert-ai/headless-ui'
import { of } from 'rxjs'
import { CopilotProviderService } from '../../../@core'
import { EnabledModelsDialogComponent } from './models.component'

describe('Enabled model management', () => {
  async function setup(withMetadata = true) {
    const provider = {
      id: 'provider-1',
      copilotId: '12345678-connection',
      providerName: 'example',
      ...(withMetadata
        ? {
            copilot: { name: 'My key' },
            provider: { label: { en_US: 'Example' } }
          }
        : {})
    }
    const service = {
      getModels: jest.fn(() =>
        of({
          builtin: [
            { model: 'shared-id', model_type: AiModelTypeEnum.LLM },
            { model: 'shared-id', model_type: AiModelTypeEnum.RERANK },
            { model: 'old', model_type: AiModelTypeEnum.LLM, deprecated: true },
            { model: 'other', model_type: AiModelTypeEnum.LLM }
          ],
          custom: []
        })
      ),
      saveEnabledModels: jest.fn(() => of([]))
    }
    const close = jest.fn()
    await TestBed.configureTestingModule({
      imports: [EnabledModelsDialogComponent, TranslateModule.forRoot()],
      providers: [
        provideNoopAnimations(),
        { provide: DIALOG_DATA, useValue: { provider } },
        { provide: DialogRef, useValue: { close } },
        { provide: CopilotProviderService, useValue: service }
      ]
    }).compileComponents()
    const fixture = TestBed.createComponent(EnabledModelsDialogComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    return {
      fixture,
      component: fixture.componentInstance,
      service,
      close,
      element: fixture.nativeElement as HTMLElement
    }
  }

  it('identifies the provider and name without a raw ID', async () => {
    const { element } = await setup()
    const title = element.querySelector('header').textContent
    expect(title).toContain('Example')
    expect(title).toContain('My key')
    expect(title).not.toContain('12345678')
  })

  it('falls back to the provider name without a dangling separator when metadata is absent', async () => {
    const { element } = await setup(false)
    const title = element.querySelector('header').textContent
    expect(title).toContain('example')
    expect(title).not.toContain('/')
  })

  it('can return to all types after choosing one in the select', async () => {
    const { fixture, component } = await setup()
    const select = fixture.debugElement.query(By.directive(ZardSelectComponent)).injector.get(ZardSelectComponent)
    select.selectItem(AiModelTypeEnum.RERANK, 'Rerank')
    expect(component.filtered()).toHaveLength(1)
    select.selectItem(component.allModelTypes, 'All types')
    expect(component.filtered()).toHaveLength(4)
  })

  it('filters by search and type together and preserves other enabled bindings on save', async () => {
    const { fixture, component, element, service, close } = await setup()
    const input = element.querySelector('input[type=search]') as HTMLInputElement
    input.value = 'SHARED'
    input.dispatchEvent(new Event('input'))
    component.modelType.set(AiModelTypeEnum.LLM)
    fixture.detectChanges()
    expect(element.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(component.canSelectFiltered()).toBe(false)
    component.toggleFiltered(false)
    expect(component.canClearFiltered()).toBe(false)
    expect(component.canSelectFiltered()).toBe(true)
    await component.save()
    expect(service.saveEnabledModels).toHaveBeenCalledWith('provider-1', [
      { model: 'shared-id', modelType: AiModelTypeEnum.RERANK },
      { model: 'other', modelType: AiModelTypeEnum.LLM }
    ])
    expect(close).toHaveBeenCalledWith(true)
  })
})
