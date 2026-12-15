import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { injectHostedAssistantChatkitControl } from '../assistant/assistant-chatkit.runtime'
import { XpertProjectAssistantChatComponent } from './project-assistant-chat.component'

jest.mock('../assistant/assistant-chatkit.runtime', () => ({
  injectHostedAssistantChatkitControl: jest.fn(),
  sanitizeAssistantFrameUrl: jest.fn()
}))

it('locks ChatKit to the authorized project and starts independently of temporary expert threads', () => {
  const hosted = jest.mocked(injectHostedAssistantChatkitControl)
  hosted.mockReturnValue(signal(null))
  const fixture = TestBed.createComponent(XpertProjectAssistantChatComponent)
  fixture.componentRef.setInput('projectId', 'project')
  fixture.componentRef.setInput('projectName', 'Example')
  fixture.componentRef.setInput('assistantId', 'reviewer')
  fixture.componentRef.setInput('name', 'Reviewer')
  fixture.detectChanges()
  const options = hosted.mock.calls[0][0]
  expect(options.projectId?.()).toBe('project')
  expect(options.assistantId()).toBe('reviewer')
  expect(options.initialThread).toBeUndefined()
  expect(options.onThreadChange).toBeUndefined()
  expect(options.composer?.()?.projects).toEqual({ enabled: true, locked: true, label: 'Example' })
  expect(options.requestContext?.()).toEqual({ env: { projectId: 'project' } })
  expect(options.pet).toBe(false)
  expect(options.workbench).toEqual({ enabled: true })
  expect(options.history).toEqual({ enabled: true })
  const previous = options.identity()
  fixture.componentRef.setInput('projectId', 'another')
  fixture.detectChanges()
  expect(options.identity()).not.toBe(previous)
  expect(options.projectId?.()).toBe('another')
})
