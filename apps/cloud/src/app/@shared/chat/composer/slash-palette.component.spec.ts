import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { ChatSlashPaletteComponent } from './slash-palette.component'
import type { ChatComposerSlashOption, ChatRuntimeCapabilityKind } from './composer'

describe('ChatSlashPaletteComponent icons', () => {
  afterEach(() => TestBed.resetTestingModule())

  it('renders rounded capability and command glyphs while preserving selection', async () => {
    const kinds: ChatRuntimeCapabilityKind[] = ['skill', 'plugin', 'subAgent']
    const options: ChatComposerSlashOption[] = [
      ...kinds.map(
        (kind): ChatComposerSlashOption => ({
          type: 'capability',
          name: kind,
          label: kind,
          source: 'runtime',
          executionType: 'submit_prompt',
          capability: { type: kind, id: kind, label: kind }
        })
      ),
      {
        type: 'command',
        name: 'plan',
        label: 'Plan',
        source: 'builtin',
        executionType: 'submit_prompt',
        builtin: { command: 'plan' }
      },
      ...kinds.map(
        (kind): ChatComposerSlashOption => ({
          type: 'command',
          name: `group-${kind}`,
          label: kind,
          source: 'builtin',
          executionType: 'submit_prompt',
          builtin: { command: kind === 'skill' ? 'skills' : kind === 'plugin' ? 'plugins' : 'subagents', group: kind }
        })
      ),
      { type: 'command', name: 'custom', label: 'Custom', source: 'runtime', executionType: 'submit_prompt' }
    ]
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ChatSlashPaletteComponent]
    }).compileComponents()
    const fixture = TestBed.createComponent(ChatSlashPaletteComponent)
    fixture.componentRef.setInput('options', options)
    const selected: ChatComposerSlashOption[] = []
    fixture.componentInstance.optionSelect.subscribe((option) => selected.push(option))
    fixture.detectChanges()
    const root: HTMLElement = fixture.nativeElement
    expect(root.querySelector('lucide-angular')).toBeNull()
    expect(root.querySelectorAll('.slash-palette-icon hugeicons-icon svg')).toHaveLength(options.length)
    root
      .querySelectorAll('.slash-palette-icon svg')
      .forEach((svg) => expect(svg.getAttribute('stroke-width')).toBe('1.5'))
    const row = root.querySelector<HTMLButtonElement>('button.slash-palette-row')
    expect(row).not.toBeNull()
    row?.click()
    expect(selected).toEqual([options[0]])

    fixture.componentRef.setInput('options', [])
    fixture.detectChanges()
    const empty = root.querySelector('z-empty')
    expect(empty?.querySelector('hugeicons-icon svg')?.getAttribute('stroke-width')).toBe('1.5')
    expect(empty?.querySelector('lucide-angular')).toBeNull()
    expect(root.querySelector('button.slash-palette-row')).toBeNull()
  })
})
