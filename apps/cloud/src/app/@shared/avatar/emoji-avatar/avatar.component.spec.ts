import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { EmojiAvatarComponent } from './avatar.component'

jest.mock('../emoji-avatar-editor/avatar-editor.component', () => ({ EmojiAvatarEditorComponent: class {} }))

describe('Catalog avatar loading', () => {
  const original = globalThis.IntersectionObserver
  let intersect: (entries: { isIntersecting: boolean }[]) => void

  beforeEach(() => {
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      configurable: true,
      value: jest.fn((callback) => {
        intersect = callback
        return { observe: jest.fn(), disconnect: jest.fn() }
      })
    })
    TestBed.configureTestingModule({
      imports: [EmojiAvatarComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    })
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'IntersectionObserver', { configurable: true, writable: true, value: original })
    TestBed.inject(HttpTestingController).verify()
    TestBed.resetTestingModule()
  })

  it.each([
    '/api/xpert-marketplace/7a69dcb9-7254-4b4a-a85f-4fdfb919e797/card-avatar',
    '/api/xpert-template/catalog-avatar/sales'
  ])('fetches %s only near the viewport and renders the thumbnail', async (url) => {
    const http = TestBed.inject(HttpTestingController)
    const fixture = TestBed.createComponent(EmojiAvatarComponent)
    fixture.componentRef.setInput('avatar', { url })
    fixture.componentRef.setInput('fallbackLabel', 'Sales')
    fixture.detectChanges()
    intersect([{ isIntersecting: false }])
    http.expectNone(url)
    expect(fixture.componentInstance.resolvedAvatar()?.url).toBeNull()
    intersect([{ isIntersecting: true }])
    http.expectOne(url).flush({ url: 'data:image/webp;base64,AAAA' })
    await fixture.whenStable()
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('img')?.getAttribute('src')).toBe('data:image/webp;base64,AAAA')
  })
})
