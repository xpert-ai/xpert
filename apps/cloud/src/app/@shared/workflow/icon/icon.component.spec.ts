import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { WorkflowNodeTypeEnum } from '@cloud/app/@core/types'
import { XpertWorkflowIconComponent } from './icon.component'

describe('workflow menu icons', () => {
  it('renders rounded icons for built-in nodes while retaining specialized branch and JSON diagrams', () => {
    TestBed.configureTestingModule({ imports: [XpertWorkflowIconComponent, TranslateModule.forRoot()] })
    const fixture = TestBed.createComponent(XpertWorkflowIconComponent)
    const specialized = new Set<string>([
      WorkflowNodeTypeEnum.IF_ELSE,
      WorkflowNodeTypeEnum.JSON_STRINGIFY,
      WorkflowNodeTypeEnum.JSON_PARSE
    ])
    for (const type of [...Object.values(WorkflowNodeTypeEnum), 'chat', 'database']) {
      fixture.componentRef.setInput('type', type)
      fixture.detectChanges()
      const host: HTMLElement = fixture.nativeElement
      const glyph = host.querySelector('.workflow-icon')
      // Node types without a built-in glyph continue to use their existing fallback.
      if (!glyph) continue
      expect(glyph.querySelector('svg')).not.toBeNull()
      expect(glyph.querySelector('i, lucide-angular')).toBeNull()
      if (!specialized.has(type)) {
        expect(glyph.querySelector('hugeicons-icon svg')?.getAttribute('stroke-width')).toBe('1.5')
      }
    }
  })
})
