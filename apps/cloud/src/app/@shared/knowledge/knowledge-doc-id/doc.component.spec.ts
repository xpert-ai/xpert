import { ComponentFixture, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IKnowledgeDocument, KDocumentSourceType } from '../../../@core/types'
import { KnowledgeDocIdComponent } from './doc.component'

describe('KnowledgeDocIdComponent', () => {
  const source = readFileSync(join(__dirname, 'doc.component.ts'), 'utf8')
  const template = readFileSync(join(__dirname, 'doc.component.html'), 'utf8')
  const chunkTemplate = readFileSync(join(__dirname, '../chunk/chunk.component.html'), 'utf8')

  it('renders a Zard FAQ icon from the explicit chunk content kind', () => {
    expect(source).toContain(
      "input<(IKnowledgeFAQChunkMetadata | IKnowledgeWikiChunkMetadata)['contentKind'] | undefined>()"
    )
    expect(template).toContain("@if (contentKind() === 'faq')")
    expect(template).toContain('<z-icon zType="huge-help"')
    expect(chunkTemplate).toContain('[contentKind]="chunk().metadata.contentKind"')
  })
})

describe('KnowledgeDocIdComponent rendering', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [KnowledgeDocIdComponent, TranslateModule.forRoot()]
    }).compileComponents()
  })

  function expectIcon(fixture: ComponentFixture<KnowledgeDocIdComponent>, name: string) {
    const host: HTMLElement = fixture.nativeElement
    const icon = fixture.debugElement.query(By.directive(ZardIconComponent))
    expect(icon.injector.get(ZardIconComponent).zType()).toBe(name)
    expect(host.querySelectorAll('hugeicons-icon svg')).toHaveLength(1)
    const svg = host.querySelector('hugeicons-icon svg')
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg?.getAttribute('stroke-width')).toBe('1.5')
    expect(svg?.children.length).toBeGreaterThan(0)
    expect(host.querySelector('hugeicons-icon')?.getAttribute('aria-hidden')).toBe('true')
    expect(host.querySelector('i, lucide-angular')).toBeNull()
  }

  it.each([
    {
      label: 'HTML file',
      doc: { sourceType: KDocumentSourceType.LocalFile, name: 'page.html' },
      icon: 'huge-file-html'
    },
    {
      label: 'HTM file',
      doc: { sourceType: KDocumentSourceType.LocalFile, name: 'page.htm' },
      icon: 'huge-file-html'
    },
    {
      label: 'HTML MIME type without a filename extension',
      doc: { sourceType: KDocumentSourceType.LocalFile, name: 'page', mimeType: 'text/html' },
      icon: 'huge-file-html'
    },
    {
      label: 'crawled web source even when its name has an HTML extension',
      doc: { sourceType: KDocumentSourceType.WebCrawl, name: 'page.html' },
      icon: 'huge-globe'
    }
  ] satisfies Array<{ label: string; doc: Partial<IKnowledgeDocument>; icon: string }>)(
    'renders the $label with a decorative Hugeicons SVG',
    ({ doc, icon }) => {
      const fixture = TestBed.createComponent(KnowledgeDocIdComponent)
      fixture.componentRef.setInput('doc', doc)
      fixture.detectChanges()

      expectIcon(fixture, icon)
      const host: HTMLElement = fixture.nativeElement
      const iconHost = host.querySelector('z-icon')
      expect(iconHost?.getAttribute('aria-hidden')).toBe('true')
      expect(iconHost?.classList.contains('size-[1em]')).toBe(true)
      expect(iconHost?.classList.contains('text-lg')).toBe(true)
      expect(iconHost?.classList.contains('text-text-secondary')).toBe(true)
      expect(host.textContent).toContain(doc.name)
    }
  )

  it('updates file/source icons and preserves FAQ/wiki precedence without stale providers', () => {
    const fixture = TestBed.createComponent(KnowledgeDocIdComponent)
    fixture.componentRef.setInput('doc', { sourceType: KDocumentSourceType.LocalFile, name: 'page.html' })
    fixture.detectChanges()
    expectIcon(fixture, 'huge-file-html')

    fixture.componentRef.setInput('doc', { sourceType: KDocumentSourceType.WebCrawl, name: 'page.html' })
    fixture.detectChanges()
    expectIcon(fixture, 'huge-globe')

    fixture.componentRef.setInput('contentKind', 'faq')
    fixture.detectChanges()
    expectIcon(fixture, 'huge-help')

    fixture.componentRef.setInput('contentKind', 'wiki')
    fixture.detectChanges()
    expectIcon(fixture, 'huge-book-open')

    fixture.componentRef.setInput('contentKind', undefined)
    fixture.componentRef.setInput('doc', { sourceType: KDocumentSourceType.LocalFile, name: 'document.pdf' })
    fixture.detectChanges()
    expectIcon(fixture, 'huge-file-pdf')
  })
})
