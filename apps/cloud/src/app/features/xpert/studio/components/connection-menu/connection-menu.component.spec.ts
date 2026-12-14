import { CdkListboxModule } from '@angular/cdk/listbox'
import { NO_ERRORS_SCHEMA, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { of, throwError } from 'rxjs'
import { XpertStudioApiService } from '../../domain'
import { XpertStudioConnectionMenuComponent } from './connection-menu.component'

jest.mock('../../domain', () => ({ XpertStudioApiService: class {} }))
jest.mock('@cloud/app/@core/types', () => ({
  getEnabledTools: jest.requireActual('@xpert-ai/contracts').getEnabledTools
}))
jest.mock('@xpert-ai/headless-ui', () => ({}))
jest.mock('@foblex/flow', () => ({}))

describe('Studio MCP tool selection', () => {
  async function setup(
    selected = ['read'],
    version = of({ unavailable: ['offline'], explicit: ['write', 'new_offline'] })
  ) {
    const studio = {
      toolsetService: { mcpToolVersion: jest.fn().mockReturnValue(version) },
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
          id: 'docs',
          workspaceId: 'ws',
          tools: [{ name: 'read' }, { name: 'write' }, { name: 'offline' }, { name: 'disabled', disabled: true }]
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
    const options = list?.querySelectorAll('li')
    if (list) expect(options).toHaveLength(2)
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

  it('keeps inactive selections when changing available tools', async () => {
    const { studio, options } = await setup(['read', 'offline', 'disabled'])
    options[1].click()
    expect(studio.updateXpertAgent).toHaveBeenCalledWith('main', {
      options: { availableTools: { Docs: ['read', 'write', 'offline', 'disabled'] } }
    })
  })

  it('excludes new tools from legacy defaults until explicitly selected', async () => {
    const { studio, options } = await setup([])
    expect(Array.from(options, (option) => option.getAttribute('aria-selected'))).toEqual(['true', 'false'])
    options[1].click()
    expect(studio.updateXpertAgent).toHaveBeenCalledWith('main', {
      options: { availableTools: { Docs: ['read', 'write', 'offline'] } }
    })
  })

  it('does not offer tools if the stored policy cannot be read', async () => {
    const { list, fixture } = await setup(
      [],
      throwError(() => new Error('denied'))
    )
    expect(list).toBeNull()
    expect(fixture.nativeElement.querySelector('[role=alert]')).toBeTruthy()
  })

  it('restores the checked tools when a keyboard shortcut would clear the entire selection', async () => {
    const { fixture, studio, list, options } = await setup(['read', 'write'])
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', keyCode: 65, ctrlKey: true, bubbles: true }))
    fixture.detectChanges()
    expect(studio.updateXpertAgent).not.toHaveBeenCalled()
    expect(Array.from(options, (option) => option.getAttribute('aria-selected'))).toEqual(['true', 'true'])
  })
})
