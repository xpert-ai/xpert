import { DIALOG_DATA, Dialog } from '@angular/cdk/dialog'
import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { NoopAnimationsModule } from '@angular/platform-browser/animations'
import { TranslateModule } from '@ngx-translate/core'
import { ApiKeyService, ToastrService, type ApiKeyTarget } from 'apps/cloud/src/app/@core'
import { of } from 'rxjs'
import { XpertDevelopApiKeyComponent } from './api-key.component'

describe('Resource API key management', () => {
  const cases: [ApiKeyTarget, string][] = [
    [{ kind: 'assistant', xpertId: 'target' }, 'xpert'],
    [{ kind: 'workspace', workspaceId: 'target' }, 'xpert-workspace'],
    [{ kind: 'knowledgebase', knowledgebaseId: 'target' }, 'knowledgebase']
  ]

  it.each(cases)('uses the domain URL for %j and sends no identity fields', (target, path) => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] })
    const http = TestBed.inject(HttpTestingController)
    const service = TestBed.inject(ApiKeyService)
    const url = '/' + path + '/target/api-keys'
    service.list(target).subscribe()
    http.expectOne((req) => req.method === 'GET' && req.url.endsWith(url)).flush([])
    service.create(target).subscribe()
    const create = http.expectOne((req) => req.method === 'POST' && req.url.endsWith(url))
    expect(create.request.body).toEqual({})
    create.flush({})
    service.revoke(target, 'key').subscribe()
    http.expectOne((req) => req.method === 'DELETE' && req.url.endsWith(url + '/key')).flush(null)
    http.verify()
  })

  it('refreshes the current resource after creation', async () => {
    const target = cases[0][0]
    const keys = { list: jest.fn(() => of([])), create: jest.fn(() => of({})) }
    await TestBed.configureTestingModule({
      imports: [XpertDevelopApiKeyComponent, TranslateModule.forRoot(), NoopAnimationsModule],
      providers: [
        { provide: DIALOG_DATA, useValue: target },
        { provide: Dialog, useValue: { open: jest.fn() } },
        { provide: ApiKeyService, useValue: keys },
        { provide: ToastrService, useValue: { error: jest.fn() } }
      ]
    }).compileComponents()
    const fixture = TestBed.createComponent(XpertDevelopApiKeyComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.componentInstance.createApiKey()
    fixture.detectChanges()
    await fixture.whenStable()
    expect(keys.create).toHaveBeenCalledWith(target)
    expect(keys.list).toHaveBeenCalledTimes(2)
  })
})
