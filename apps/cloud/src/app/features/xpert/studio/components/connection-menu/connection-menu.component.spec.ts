import { CdkListboxModule } from '@angular/cdk/listbox'
import { NO_ERRORS_SCHEMA, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { of } from 'rxjs'
import { XpertStudioApiService } from '../../domain'
import { XpertStudioConnectionMenuComponent } from './connection-menu.component'

jest.mock('../../domain', () => ({ XpertStudioApiService: class {} }))
jest.mock('@cloud/app/@core/types', () => ({
  getEnabledTools: jest.requireActual('@xpert-ai/contracts').getEnabledTools
}))
jest.mock('@xpert-ai/headless-ui', () => ({}))
jest.mock('@foblex/flow', () => ({}))

describe('Studio MCP tool selection', () => {
  async function setup(selected = ['read']) {
    const studio = {
      viewModel: signal({
        nodes: [
          { key: 'main', type: 'agent', entity: { key: 'main', options: { availableTools: { Docs: selected } } } },
          { key: 'docs', type: 'toolset', entity: { id: 'docs', name: 'Docs' } }
        ]
      }),
      getToolset: () => ({
        toolset$: of({
          category: XpertToolsetCategoryEnum.MCP,
          name: 'renamed',
          tools: [{ name: 'read' }, { name: 'write' }]
        })
      }),
      updateXpertAgent: jest.fn()
    }
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [{ provide: XpertStudioApiService, useValue: studio }]
    })
      .overrideComponent(XpertStudioConnectionMenuComponent, {
        set: {
          imports: [FormsModule, CdkListboxModule, TranslateModule],
          schemas: [NO_ERRORS_SCHEMA]
        }
      })
      .compileComponents()
    const fixture = TestBed.createComponent(XpertStudioConnectionMenuComponent)
    fixture.componentRef.setInput('connection', { type: 'toolset', from: 'main', to: 'docs', key: 'main/docs' })
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    const list: HTMLElement = fixture.nativeElement.querySelector('[role=listbox]')
    const options = list.querySelectorAll('li')
    expect(options).toHaveLength(2)
    return { fixture, studio, list, options }
  }

  it('keeps the last tool checked and allows enabling another tool by its bound service name', async () => {
    const { fixture, studio, options } = await setup()
    options[0].click()
    fixture.detectChanges()
    expect(studio.updateXpertAgent).not.toHaveBeenCalled()
    expect(options[0].getAttribute('aria-selected')).toBe('true')
    options[1].click()
    expect(studio.updateXpertAgent).toHaveBeenCalledWith('main', {
      options: { availableTools: { Docs: ['read', 'write'] } }
    })
  })

  it('restores the checked tools when a keyboard shortcut would clear the entire selection', async () => {
    const { fixture, studio, list, options } = await setup(['read', 'write'])
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', keyCode: 65, ctrlKey: true, bubbles: true }))
    fixture.detectChanges()
    expect(studio.updateXpertAgent).not.toHaveBeenCalled()
    expect(Array.from(options, (option) => option.getAttribute('aria-selected'))).toEqual(['true', 'true'])
  })
})
