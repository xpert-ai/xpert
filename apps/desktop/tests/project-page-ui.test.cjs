const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { JSDOM } = require('jsdom')
const { projectRenderer } = require('./helpers/project-renderer.cjs')
const scope = { projectId: 'project', organizationId: 'org' }
const facts = {
  defaultAssistantId: null,
  project: { id: 'project', name: 'Native project', status: 'active' },
  access: { role: 'editor', capabilities: { canUse: true, canEdit: true, canManage: false, canRead: true } },
  experts: [{ id: 'expert', name: 'Engineer' }],
  tasks: [],
  taskTotal: 1,
  conversationTotal: 3,
  automationTotal: 0,
  activities: []
}
async function mount(t, handler, overrides = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const calls = []
  const host = {
    invoke: async (method, input) => {
      calls.push({ method, input })
      return handler(method, input)
    }
  }
  const icons = new Proxy(
    {},
    {
      get: (_, icon) => (props) => React.createElement('svg', { ...props, 'data-icon': icon })
    }
  )
  const { NativeProjectPage } = projectRenderer('NativeProjectPage', { host, modules: { '@/icons/hugeicons': icons } })
  const { createRoot } = require('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root'))
  const props = {
    scope,
    project: facts.project,
    active: true,
    error: '',
    busy: false,
    onExpert() {},
    onConversation() {},
    renderAssistantChat: (bot) => React.createElement('textarea', { 'data-chat-assistant': bot.id }),
    ...overrides
  }
  const render = async (next = {}) => {
    Object.assign(props, next)
    await React.act(async () => root.render(React.createElement(NativeProjectPage, props)))
  }
  await render()
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    global.window = previous.window
    global.document = previous.document
    global.IS_REACT_ACT_ENVIRONMENT = previous.act
  })
  const button = (text) =>
    [...dom.window.document.querySelectorAll('button')].find((item) => item.textContent.trim() === text)
  const click = async (text) => {
    const target = button(text)
    assert.ok(target, `Missing control: ${text}`)
    await React.act(async () => target.click())
  }
  return { dom, calls, render, click, button }
}
test('the project header shows the directory type and a non-interactive folder', async (t) => {
  const project = { ...facts.project, applicationKey: 'app', projectTypeKey: 'review' }
  const app = await mount(t, () => facts, {
    project: { ...project, projectTypeSnapshot: { title: 'Code review', applicationTitle: 'Tools' } }
  })
  const header = app.dom.window.document.querySelector('header')
  const title = () => header.querySelector('h1').previousElementSibling.textContent
  assert.equal(title(), 'Code review')
  assert.equal(header.querySelector('h1').textContent, 'Native project')
  const folder = header.querySelector('[data-icon="Folder"]')
  assert.ok(folder.closest('[aria-hidden="true"]'))
  assert.equal(folder.closest('button, a, [role="button"], [tabindex]'), null)
  assert.equal(header.querySelector('[data-icon="ArrowLeft"], [aria-label="Close project"]'), null)
  await app.render({ project })
  assert.equal(title(), 'review')
  await app.render({ project: facts.project })
  assert.equal(title(), 'Unclassified')
})
test('native project loads domain facts without an iframe, routes a bound expert', async (t) => {
  let expert
  const app = await mount(
    t,
    (method) => {
      if (method === 'projectPage') return facts
      throw Error(method)
    },
    {
      onExpert: (id) => {
        expert = id
      }
    }
  )
  assert.equal(app.dom.window.document.querySelectorAll('iframe').length, 0)
  assert.equal(app.button('Assets'), undefined)
  assert.equal(app.dom.window.document.body.textContent.includes('Indexed assets'), false)
  await app.click('EngineerStart a project conversation')
  assert.equal(expert, 'expert')
  assert.ok(app.calls.every(({ method }) => !/Session|Chat/.test(method)))
})
test('conversation metric opens the project conversation list', async (t) => {
  const app = await mount(t, (method) => {
    if (method === 'projectPage') return facts
    if (method === 'projectConversations') return []
    throw Error(method)
  })
  const label = [...app.dom.window.document.querySelectorAll('span')].find(
    (item) => item.textContent === 'Project conversations'
  )
  const card = label.closest('.rounded-xl')
  assert.equal(card.querySelector('p').textContent, '3')
  await React.act(async () => card.querySelector('button').click())
  assert.equal(app.button('Conversations').getAttribute('aria-selected'), 'true')
  assert.ok(app.dom.window.document.body.textContent.includes('No project conversations found.'))
  assert.ok(
    app.calls.some(({ method, input }) => method === 'projectConversations' && input.projectId === scope.projectId)
  )
})
test('overview and expert picker render shared image, emoji and default avatars with image-error fallback', async (t) => {
  const experts = [
    {
      id: 'emoji',
      name: 'Emoji expert',
      avatarEmoji: { id: 'gear', unified: '2699-fe0f' },
      avatar: { background: '#e0f2fe' }
    },
    { id: 'image', name: 'Image expert', avatarUrl: 'https://example.test/expert.webp' },
    { id: 'default', name: 'Default expert' }
  ]
  const app = await mount(t, () => ({ ...facts, experts }))
  const document = app.dom.window.document
  const emoji = app.button('⚙️Emoji expertStart a project conversation').querySelector('[aria-hidden="true"]')
  assert.equal(emoji.textContent, '⚙️')
  assert.equal(emoji.parentElement.style.background, 'rgb(224, 242, 254)')
  const image = document.querySelector('img')
  assert.equal(image.src, experts[1].avatarUrl)
  assert.equal(image.alt, '')
  assert.equal(document.querySelectorAll('[data-assistant-mascot]').length, 1)
  await React.act(async () => image.dispatchEvent(new app.dom.window.Event('error')))
  assert.equal(document.querySelectorAll('img').length, 0)
  assert.equal(document.querySelectorAll('[data-assistant-mascot]').length, 2)
  await app.click('Project assistant')
  const picker = document.querySelector('[role="dialog"]')
  assert.ok(picker.textContent.includes('⚙️Emoji expert'))
  assert.equal(picker.querySelector('img').src, experts[1].avatarUrl)
  assert.equal(picker.querySelectorAll('[data-assistant-mascot]').length, 1)
})
test('project tabs mount the authorized task/configuration/files iframes and preserve them across chat navigation', async (t) => {
  const manifest = (key) => ({
    key,
    title: { en_US: key },
    view: { type: 'remote_component' },
    clientCommands: [{ key: 'workbench.navigation.open' }]
  })
  let defaultAssistantId = null
  const app = await mount(t, (method, input) => {
    if (method === 'projectPage')
      return {
        ...facts,
        defaultAssistantId,
        access: { ...facts.access, capabilities: { ...facts.access.capabilities, canManage: true } }
      }
    if (method === 'setProjectDefaultAssistant') {
      defaultAssistantId = input.assistantId
      return { assistantId: defaultAssistantId }
    }
    if (method === 'projectExpert') return { id: input.assistantId, name: 'Engineer' }
    if (method === 'projectViewManifest') return manifest(input.viewKey)
    if (method === 'openProjectView')
      return {
        sessionId: input.viewKey,
        entryUrl: 'http://localhost/view/' + input.viewKey,
        manifest: manifest(input.viewKey)
      }
    if (method === 'closeProjectView') return { closed: true }
    if (method === 'projectViewRequest') return { items: [] }
    throw Error(method)
  })
  await app.click('Tasks')
  const taskFrame = app.dom.window.document.querySelector('iframe')
  assert.ok(taskFrame.src.endsWith('platform.project-tasks__timeline'))
  assert.equal(taskFrame.getAttribute('sandbox'), 'allow-scripts allow-forms allow-downloads')
  const sent = []
  taskFrame.contentWindow.postMessage = (message) => sent.push(message)
  const announce = async (message, source = taskFrame.contentWindow) =>
    React.act(async () => {
      app.dom.window.dispatchEvent(
        new app.dom.window.MessageEvent('message', {
          source,
          data: { channel: 'xpertai.remote_component', protocolVersion: 1, ...message }
        })
      )
    })
  await announce({ type: 'ready' })
  const init = sent.find((message) => message.type === 'init')
  assert.ok(init.visible)
  assert.equal(init.token, undefined)
  assert.equal(init.credentials, undefined)
  await announce({ type: 'requestData', instanceId: init.instanceId, requestId: 'data', query: { page: 1 } })
  assert.equal(app.calls.filter((call) => call.method === 'projectViewRequest').length, 1)
  await app.click('Configuration')
  assert.equal(app.dom.window.document.querySelectorAll('iframe').length, 2)
  assert.ok(sent.some((message) => message.type === 'visibility' && !message.visible))
  await announce({ type: 'executeAction', instanceId: init.instanceId, requestId: 'hidden', actionKey: 'change' })
  assert.equal(app.calls.filter((call) => call.method === 'projectViewRequest').length, 1)
  assert.ok(sent.some((message) => message.type === 'error' && message.requestId === 'hidden'))
  await app.click('Files')
  const filesFrame = [...app.dom.window.document.querySelectorAll('iframe')].find((frame) =>
    frame.src.endsWith('platform.workspace-files__files')
  )
  assert.ok(filesFrame)
  assert.equal(
    app.calls.some((call) => /^project(?:Files|File|SaveFile)$/.test(call.method)),
    false
  )
  await app.click('Project assistant')
  const picker = app.dom.window.document.querySelector('[role="dialog"][aria-label="Project assistant"]')
  assert.ok(picker)
  assert.equal(app.dom.window.document.getElementById('root').contains(picker), false)
  const expertButton = [...picker.querySelectorAll('button')].find((button) => button.textContent.includes('Engineer'))
  await React.act(async () => expertButton.click())
  assert.equal(picker.hidden, false)
  assert.equal(picker.querySelector('textarea').dataset.chatAssistant, 'expert')
  assert.equal(app.calls.filter((call) => call.method === 'setProjectDefaultAssistant').length, 1)
  assert.equal(app.button('Files').getAttribute('aria-selected'), 'true')
  assert.ok(filesFrame.isConnected)
  assert.equal(app.calls.filter((call) => call.method === 'openProjectView').length, 3)
  await app.render({ active: false })
  await app.render({ active: true })
  await app.click('Tasks')
  assert.equal(app.dom.window.document.querySelector('iframe'), taskFrame)
  assert.equal(app.calls.filter((call) => call.method === 'openProjectView').length, 3)
  await announce({ type: 'executeAction', instanceId: 'obsolete', requestId: 'stale' })
  assert.equal(app.calls.filter((call) => call.method === 'projectViewRequest').length, 1)
})
test('project conversation navigation uses host-resolved expert and thread and discards stale selection', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const calls = []
  let release
  let delayed = false
  const host = {
    invoke: async (method, input) => {
      calls.push({ method, input })
      if (method === 'projectConversation') return { xpertId: 'actual-expert', threadId: 'existing-thread' }
      if (delayed)
        await new Promise((resolve) => {
          release = resolve
        })
      return { id: input.assistantId, name: 'Expert' }
    }
  }
  const { useProjectNavigation } = projectRenderer('useProjectNavigation', { host })
  let navigation
  function Harness() {
    navigation = useProjectNavigation('binding', 'org')
    return null
  }
  const root = require('react-dom/client').createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    global.window = previous.window
    global.document = previous.document
    global.IS_REACT_ACT_ENVIRONMENT = previous.act
  })
  await React.act(async () => root.render(React.createElement(Harness)))
  await React.act(async () => navigation.open({ id: 'project', name: 'Project' }))
  await React.act(async () => navigation.expert('', 'conversation'))
  assert.equal(navigation.current.threadId, 'existing-thread')
  assert.equal(navigation.current.bot.id, 'actual-expert')
  assert.equal(calls[1].input.assistantId, 'actual-expert')
  await React.act(async () =>
    navigation.open({ id: 'project', name: 'Project', projectTypeSnapshot: { title: 'Delivery' } })
  )
  assert.equal(navigation.current.project.projectTypeSnapshot.title, 'Delivery')
  assert.equal(navigation.current.threadId, 'existing-thread')
  delayed = true
  let pending
  await React.act(async () => {
    pending = navigation.expert('old-expert')
  })
  await React.act(async () => navigation.open({ id: 'another', name: 'Another' }))
  await React.act(async () => {
    release()
    await pending
  })
  assert.equal(navigation.current.project.id, 'another')
  assert.equal(navigation.current.bot, undefined)
  assert.equal(navigation.busy, false)
})
