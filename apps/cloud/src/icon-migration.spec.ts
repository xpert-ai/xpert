import { Element, HtmlParser, RecursiveVisitor, visitAll } from '@angular/compiler'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { HUGE_ICONS } from '../../../packages/ui/src/lib/components/icon/hugeicons'

const workspaceRoot = resolve(__dirname, '../../..')
const brandClasses = new Set(['ri-github-fill', 'ri-npmjs-line'])

function findIconViolations(template: string, file: string): string[] {
  const parsed = new HtmlParser().parse(template, file)
  const violations = parsed.errors.map((error) => error.toString())

  visitAll(
    new (class extends RecursiveVisitor {
      override visitElement(element: Element, context: unknown) {
        const attrs = new Map(element.attrs.map((attr) => [attr.name, attr.value]))
        const classes = (attrs.get('class') ?? '').split(/\s+/)
        const isIcon = element.name === 'z-icon' || attrs.has('z-icon')
        const name = isIcon ? attrs.get('zType') : element.name === 'z-empty' ? attrs.get('zIcon') : undefined
        const report = (message: string) => violations.push(`${file}:${element.sourceSpan.start.line + 1}: ${message}`)

        if (
          name &&
          !name.includes('{{') &&
          !attrs.has('svgIcon') &&
          !attrs.has('[svgIcon]') &&
          !Object.prototype.hasOwnProperty.call(HUGE_ICONS, name) &&
          !brandClasses.has(name)
        ) {
          report(`Use a registered Hugeicons name instead of "${name}"`)
        }

        if (isIcon && name?.startsWith('huge-') && classes.includes('remixicon')) {
          report('Remove the legacy remixicon class from the Hugeicons host')
        }

        for (const className of classes) {
          if (
            (className.startsWith('ri-') && !brandClasses.has(className)) ||
            /^material-(icons|symbols)(?:-|$)/.test(className)
          ) {
            report(`Replace the legacy font-icon class "${className}"`)
          }
        }
        if (element.name === 'mat-icon') {
          report('Replace the legacy mat-icon element')
        }
        super.visitElement(element, context)
      }
    })(),
    parsed.rootNodes
  )

  return violations
}

function collectTemplates(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(directory, entry.name)
      return entry.isDirectory() ? collectTemplates(path) : entry.name.endsWith('.html') ? [path] : []
    })
}

describe('Angular external-template icon migration', () => {
  it.each([
    '<i class="ri-html5-fill"></i>',
    '<span class="material-icons-outlined">search</span>',
    '<span class="material-symbols-rounded">search</span>',
    '<mat-icon>search</mat-icon>',
    '<z-icon zType="search" />',
    '<span z-icon zType="search"></span>',
    '<z-empty zIcon="folder" />',
    '<z-icon zType="huge-not-registered" />',
    '<z-icon zType="huge-add" class="remixicon size-4" />'
  ])('rejects a static legacy/unregistered icon: %s', (template) => {
    expect(findIconViolations(template, 'fixture.html')).toHaveLength(1)
  })

  it('visits icons inside nested templates and Angular control-flow branches', () => {
    expect(
      findIconViolations(
        `<ng-template>
          @if (visible) { <z-icon zType="search" /> }
          @else { @for (item of items; track item) { <i class="ri-add-line"></i> } }
        </ng-template>`,
        'fixture.html'
      )
    ).toEqual([
      'fixture.html:2: Use a registered Hugeicons name instead of "search"',
      'fixture.html:3: Replace the legacy font-icon class "ri-add-line"'
    ])
  })

  it('ignores comments and non-icon variants while preserving brand and caller-owned icon interfaces', () => {
    expect(
      findIconViolations(
        `<!-- <i class="ri-add-line"></i><mat-icon>search</mat-icon> -->
        <z-button zType="outline">Button</z-button>
        <z-badge zType="secondary">Badge</z-badge>
        <z-icon zType="huge-add" />
        <i class="ri-github-fill"></i><i class="ri-npmjs-line"></i>
        <z-icon zType="ri-github-fill" />
        <z-icon [zType]="icon()" /><z-icon zType="{{ icon() }}" />
        <z-icon svgIcon="custom-asset" />
        <svg class="remixicon"><path d="M0 0L1 1" /></svg>`,
        'fixture.html'
      )
    ).toEqual([])
  })

  it.each(['apps/cloud/src/app', 'packages/ui/src'])('keeps %s external templates migrated', (directory) => {
    const templates = collectTemplates(join(workspaceRoot, directory))
    expect(templates.length).toBeGreaterThan(0)
    const violations = templates.flatMap((file) =>
      findIconViolations(readFileSync(file, 'utf8'), relative(workspaceRoot, file))
    )
    expect(violations).toEqual([])
  })
})
