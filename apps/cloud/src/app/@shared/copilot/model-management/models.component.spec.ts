import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { TranslateModule } from '@ngx-translate/core'
import { AiModelTypeEnum } from '@xpert-ai/contracts'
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
})
