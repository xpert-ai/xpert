import { TestBed } from '@angular/core/testing'
import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TranslateModule } from '@ngx-translate/core'
import { OutputPreferencesComponent } from './output-preferences.component'
jest.mock('../../@core/state/constants', () => ({ API_PREFIX: '/api' }))

it('renders and saves a newly discovered channel without a platform-specific picker', async () => {
  TestBed.configureTestingModule({
    imports: [OutputPreferencesComponent, TranslateModule.forRoot()],
    providers: [provideHttpClient(), provideHttpClientTesting()]
  })
  const fixture = TestBed.createComponent(OutputPreferencesComponent)
  const component = fixture.componentInstance
  const http = TestBed.inject(HttpTestingController)
  try {
    const opening = component.toggle()
    http.expectOne('/api/user-notifications/preferences').flush({
      preferences: [],
      kinds: [{ key: 'fixture.output', label: { en_US: 'Result', zh_Hans: '结果' } }],
      channels: [
        {
          channel: 'acme.push',
          available: true,
          configVersion: 1,
          label: { en_US: 'Push', zh_Hans: '推送' },
          defaults: { route: 'a' },
          fields: [
            {
              key: 'route',
              label: { en_US: 'Destination', zh_Hans: '目的地' },
              options: [
                { value: 'a', label: { en_US: 'A', zh_Hans: 'A' } },
                { value: 'b', label: { en_US: 'B', zh_Hans: 'B' } }
              ]
            }
          ]
        }
      ]
    })
    await opening
    fixture.detectChanges()
    component.select('fixture.output', 'acme.push')
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('Destination')
    component.configure('route', 'b')
    const saving = component.save(true)
    const request = http.expectOne('/api/user-notifications/preferences')
    expect(request.request.body).toEqual({
      kind: 'fixture.output',
      channel: 'acme.push',
      enabled: true,
      quiet: null,
      delivery: { enabled: true, configVersion: 1, config: { route: 'b' } }
    })
    request.flush({ saved: true })
    await saving
    expect(component.failed()).toBe(false)
    http.verify()
  } finally {
    TestBed.resetTestingModule()
  }
})
