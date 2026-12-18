import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { Component, input, signal } from '@angular/core'
import { TestBed, fakeAsync, tick } from '@angular/core/testing'
import { Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { of, throwError } from 'rxjs'
import { SharedTranscriptFrameComponent } from '../../shared-conversation/shared-transcript-frame.component'
import * as chatkit from '../assistant/assistant-chatkit.runtime'
import { XpertProjectConversationDialogComponent } from './project-conversation-dialog.component'

@Component({ standalone: true, selector: 'xp-shared-transcript-frame', template: '{{ snapshot().title }}' })
class History {
  readonly snapshot = input.required<{ title: string }>()
}

function open(transcript?: () => unknown) {
  jest.spyOn(chatkit, 'injectHostedAssistantChatkitControl').mockReturnValue(signal(null))
  TestBed.configureTestingModule({
    imports: [XpertProjectConversationDialogComponent, TranslateModule.forRoot()],
    providers: [
      { provide: Router, useValue: { navigate: jest.fn().mockResolvedValue(true) } },
      { provide: DialogRef, useValue: { close: jest.fn() } },
      {
        provide: DIALOG_DATA,
        useValue: {
          projectId: 'example',
          conversation: { id: 'chat', xpertId: 'assistant', threadId: 'thread' },
          transcript
        }
      }
    ]
  }).overrideComponent(XpertProjectConversationDialogComponent, {
    remove: { imports: [SharedTranscriptFrameComponent] },
    add: { imports: [History] }
  })
  const fixture = TestBed.createComponent(XpertProjectConversationDialogComponent)
  fixture.detectChanges()
  return fixture
}

afterEach(() => {
  jest.restoreAllMocks()
  TestBed.resetTestingModule()
})

it('renders only the passive transcript, clearing stale content when a subsequent read is denied', fakeAsync(() => {
  const read = jest
    .fn()
    .mockReturnValueOnce(of({ title: 'Visible', messages: [{ role: 'ai', text: 'Answer' }] }))
    .mockReturnValueOnce(throwError(() => new Error('denied')))
  const fixture = open(read)
  tick()
  fixture.detectChanges()
  expect(fixture.nativeElement.querySelector('xp-shared-transcript-frame').textContent).toContain('Visible')
  expect(fixture.nativeElement.querySelector('xpert-chatkit')).toBeNull()
  expect(chatkit.injectHostedAssistantChatkitControl).not.toHaveBeenCalled()
  tick(60000)
  fixture.detectChanges()
  expect(fixture.nativeElement.querySelector('xp-shared-transcript-frame')).toBeNull()
  expect(fixture.nativeElement.querySelector('[role=alert]')).not.toBeNull()
  fixture.destroy()
}))

it('keeps the hosted Assistant control for interactive conversations', () => {
  open()
  expect(chatkit.injectHostedAssistantChatkitControl).toHaveBeenCalledTimes(1)
})

it('opens the same authorized project thread in the full workbench', async () => {
  const fixture = open()
  const button = fixture.nativeElement.querySelector('button[zType="outline"]')
  button.click()
  await fixture.whenStable()
  expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(
    ['/chat/x', 'assistant', 'p', 'example', 'c', 'thread'],
    expect.anything()
  )
  expect(TestBed.inject(DialogRef).close).toHaveBeenCalled()
})

it('never upgrades a shared transcript into an interactive workbench', async () => {
  const fixture = open(() => of('unavailable'))
  expect(fixture.nativeElement.querySelector('button[zType="outline"]')).toBeNull()
  await fixture.componentInstance.openWorkbench()
  expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled()
})
