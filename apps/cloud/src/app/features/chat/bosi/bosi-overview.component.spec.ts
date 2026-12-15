jest.mock('./bosi.facade', () => ({
  BosiFacade: class BosiFacade {}
}))

jest.mock('../../../@core', () => ({
  AiModelTypeEnum: {
    LLM: 'llm'
  },
  XpertTypeEnum: {
    Agent: 'agent'
  }
}))

jest.mock('@xpert-ai/headless-ui', () => {
  const { Component, Directive, Input } = jest.requireActual('@angular/core')

  @Directive({
    standalone: true,
    selector: '[z-button]'
  })
  class ZardButtonComponent {
    @Input() zType?: string
    @Input() displayDensity?: string
    @Input() zSize?: string
  }

  @Component({
    standalone: true,
    selector: 'z-divider',
    template: ''
  })
  class ZardDividerComponent {
    @Input() zSpacing?: string
  }

  @Component({
    standalone: true,
    selector: 'z-icon',
    template: ''
  })
  class ZardIconComponent {
    @Input() zType?: string
  }

  @Directive({
    standalone: true,
    selector: '[z-menu]'
  })
  class ZMenuDirective {
    @Input() zMenuTriggerFor?: unknown
  }

  @Directive({
    standalone: true,
    selector: '[z-menu-item]'
  })
  class ZMenuItemDirective {}

  @Directive({
    standalone: true,
    selector: '[z-menu-content]'
  })
  class ZMenuContentDirective {}

  return {
    ZardButtonComponent,
    ZardDividerComponent,
    ZardIconComponent,
    ZardMenuImports: [ZMenuDirective, ZMenuItemDirective, ZMenuContentDirective],
    ZardCardImports: []
  }
})

jest.mock('../../../@shared/avatar', () => {
  const { Component, Input } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    // eslint-disable-next-line @angular-eslint/component-selector
    selector: 'emoji-avatar',
    template: ''
  })
  class EmojiAvatarComponent {
    @Input() avatar?: unknown
    @Input() alt?: string
    @Input() fallbackLabel?: string
  }

  return {
    EmojiAvatarComponent
  }
})

jest.mock('../../../@shared/copilot', () => {
  const { Component, Input } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'copilot-model-select',
    template: ''
  })
  class CopilotModelSelectComponent {
    @Input() hiddenLabel?: boolean
    @Input() readonly?: boolean
    @Input() modelType?: unknown
    @Input() ngModel?: unknown
  }

  return {
    CopilotModelSelectComponent
  }
})

function mockOverviewChild(selector: string) {
  const { Component } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector,
    template: ''
  })
  class MockOverviewChildComponent {}

  return MockOverviewChildComponent
}

jest.mock('./bosi-preferences-editor.component', () => ({
  BosiPreferencesEditorComponent: mockOverviewChild('xp-bosi-preferences-editor')
}))

jest.mock('./bosi-trigger-config-editor.component', () => ({
  BosiTriggerConfigEditorComponent: mockOverviewChild('xp-bosi-trigger-config-editor')
}))

import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { buildHeatmapLegend } from './bosi-heatmap.utils'
import { BosiFacade } from './bosi.facade'
import { BosiOverviewComponent } from './bosi-overview.component'

describe('BosiOverviewComponent', () => {
  it('builds unique heatmap legend keys while preserving repeated success colors', () => {
    const legend = buildHeatmapLegend()

    expect(new Set(legend.map((cell) => cell.key)).size).toBe(legend.length)
    expect(legend.filter((cell) => cell.background === 'var(--sys-success)')).toHaveLength(3)
  })

  it('renders an accessible page-level loading state with visual progress feedback', async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), BosiOverviewComponent],
      providers: [
        provideRouter([]),
        {
          provide: BosiFacade,
          useValue: {
            loading: signal(true)
          }
        }
      ]
    }).compileComponents()

    const fixture = TestBed.createComponent(BosiOverviewComponent)
    fixture.detectChanges()

    const loadingState = fixture.nativeElement.querySelector('[data-bosi-loading]')
    expect(loadingState).not.toBeNull()
    expect(loadingState.getAttribute('role')).toBe('status')
    expect(loadingState.getAttribute('aria-live')).toBe('polite')
    expect(loadingState.getAttribute('aria-busy')).toBe('true')
    expect(loadingState.querySelector('[data-bosi-loading-spinner]')).not.toBeNull()
    expect(loadingState.textContent).toContain('XP.Chat.Bosi.Loading')
    expect(loadingState.textContent).toContain('XP.Chat.Bosi.LoadingDesc')
  })

  it('links to Bosi onboarding when the overview is in setup state', async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), BosiOverviewComponent],
      providers: [
        provideRouter([]),
        {
          provide: BosiFacade,
          useValue: {
            loading: signal(false),
            organizationId: signal('org-1'),
            viewState: signal('wizard')
          }
        }
      ]
    }).compileComponents()

    const fixture = TestBed.createComponent(BosiOverviewComponent)
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('a').getAttribute('href')).toBe('/chat/bosi/c')
  })
})
