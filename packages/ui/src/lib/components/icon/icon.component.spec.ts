import { Component } from '@angular/core'
import { TestBed } from '@angular/core/testing'

import { provideZardIconAssets } from './icon-assets'
import { ZardIconComponent } from './icon.component'
import { resolveLegacyIcon } from './legacy-icons'
import { HUGE_ICONS } from './hugeicons'

@Component({
  imports: [ZardIconComponent],
  template: `<z-icon zType="search" color="warn" zSize="sm" class="z-icon-rtl-mirror" />`
})
class HostLucideIconComponent {}

@Component({
  imports: [ZardIconComponent],
  template: `<z-icon zType="generating_tokens" />`
})
class HostLegacyMappedIconComponent {}

@Component({
  imports: [ZardIconComponent],
  template: `<z-icon [svgIcon]="'bar'" />`
})
class HostAssetIconComponent {}

describe('ZardIconComponent', () => {
  it('renders every registered Hugeicons Free icon as SVG with the standard stroke', () => {
    const fixture = TestBed.createComponent(ZardIconComponent)

    for (const name of Object.keys(HUGE_ICONS)) {
      fixture.componentRef.setInput('zType', name)
      fixture.detectChanges()

      const svg = fixture.nativeElement.querySelector('hugeicons-icon svg') as SVGElement
      expect(svg).not.toBeNull()
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
      expect(svg.getAttribute('stroke-width')).toBe('1.5')
      expect(svg.children.length).toBe(HUGE_ICONS[name].length)
      expect(fixture.nativeElement.querySelector('i, lucide-angular')).toBeNull()
    }
  })

  it('updates providers and honors stroke overrides without leaving stale SVG nodes', () => {
    const fixture = TestBed.createComponent(ZardIconComponent)
    fixture.componentRef.setInput('zType', 'huge-home')
    fixture.componentRef.setInput('class', 'size-5 text-primary')
    fixture.detectChanges()

    expect(fixture.nativeElement.classList.contains('size-5')).toBe(true)
    expect(fixture.nativeElement.querySelector('hugeicons-icon').getAttribute('aria-hidden')).toBe('true')

    fixture.componentRef.setInput('zStrokeWidth', 2.5)
    fixture.detectChanges()
    const svg = fixture.nativeElement.querySelector('hugeicons-icon svg') as SVGElement
    expect(svg.getAttribute('stroke-width')).toBe('2.5')
    expect(svg.firstElementChild?.getAttribute('stroke-width')).toBe('2.5')

    fixture.componentRef.setInput('zType', 'search')
    fixture.componentRef.setInput('zStrokeWidth', undefined)
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('hugeicons-icon')).toBeNull()
    expect(fixture.nativeElement.querySelector('lucide-angular svg').getAttribute('stroke-width')).toBe('2')

    fixture.componentRef.setInput('zType', 'ri-github-fill')
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('lucide-angular')).toBeNull()
    expect(fixture.nativeElement.querySelector('i').classList.contains('ri-github-fill')).toBe(true)
  })

  it('renders a lucide icon using z-icon sizing and color classes on the host', async () => {
    const fixture = await TestBed.configureTestingModule({
      imports: [HostLucideIconComponent]
    }).createComponent(HostLucideIconComponent)

    fixture.detectChanges()

    const icon = fixture.nativeElement.querySelector('z-icon') as HTMLElement
    expect(icon.classList.contains('z-icon')).toBe(true)
    expect(icon.classList.contains('size-3')).toBe(true)
    expect(icon.classList.contains('z-icon-rtl-mirror')).toBe(true)
    expect(icon.classList.contains('text-red-500')).toBe(true)
    expect(icon.querySelector('lucide-angular')).not.toBeNull()
  })

  it('resolves legacy icon names to lucide icons without font fallbacks', async () => {
    const fixture = await TestBed.configureTestingModule({
      imports: [HostLegacyMappedIconComponent]
    }).createComponent(HostLegacyMappedIconComponent)

    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('z-icon lucide-angular')).not.toBeNull()
  })

  it('renders svg assets provided through the asset provider', async () => {
    const fixture = await TestBed.configureTestingModule({
      imports: [HostAssetIconComponent],
      providers: [provideZardIconAssets({ bar: '/assets/icons/bar.svg' })]
    }).createComponent(HostAssetIconComponent)

    fixture.detectChanges()

    const asset = fixture.nativeElement.querySelector('z-icon img') as HTMLImageElement
    expect(asset).not.toBeNull()
    expect(asset.getAttribute('src')).toBe('/assets/icons/bar.svg')
  })
})

describe('resolveLegacyIcon', () => {
  it('resolves configured asset icons before any font fallback', () => {
    expect(resolveLegacyIcon('bar', { assets: { bar: '/assets/icons/bar.svg' } })).toEqual({
      kind: 'asset',
      src: '/assets/icons/bar.svg'
    })
  })

  it('resolves mapped material icons to lucide data', () => {
    const resolved = resolveLegacyIcon('delete')
    expect(resolved?.kind).toBe('lucide')
  })

  it('resolves migrated material icon names directly to lucide icons', () => {
    expect(resolveLegacyIcon('generating_tokens')?.kind).toBe('lucide')
    expect(resolveLegacyIcon('monitoring')?.kind).toBe('lucide')
  })

  it('returns null for unknown non-class icons', () => {
    expect(resolveLegacyIcon('definitely_unknown_icon')).toBeNull()
  })

  it('supports class-based icon fallbacks', () => {
    expect(resolveLegacyIcon('ri-close-line')).toEqual({
      kind: 'class',
      className: 'ri-close-line'
    })
  })
})
