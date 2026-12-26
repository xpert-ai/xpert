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
test('project tabs mount the authorized task/configuration/library iframes and preserve them across chat navigation', async (t) => {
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
    if (method === 'projectContentViews') return [{ ...manifest('spaces'), slot: 'project.content' }]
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
  assert.equal(app.button('Files'), undefined)
  await app.click('Library')
  const libraryFrame = [...app.dom.window.document.querySelectorAll('iframe')].find((frame) =>
    frame.src.endsWith('spaces')
  )
  assert.ok(libraryFrame)
  assert.ok(
    app.calls.some((call) => call.method === 'openProjectView' && call.input.content && call.input.viewKey === 'spaces')
  )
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
  assert.equal(app.button('Library').getAttribute('aria-selected'), 'true')
  assert.ok(libraryFrame.isConnected)
  assert.equal(app.calls.filter((call) => call.method === 'openProjectView').length, 3)
  await app.render({ active: false })
  await app.render({ active: true })
  await app.click('Tasks')
  assert.equal(app.dom.window.document.querySelector('iframe'), taskFrame)
  assert.equal(app.calls.filter((call) => call.method === 'openProjectView').length, 3)
  await announce({ type: 'executeAction', instanceId: 'obsolete', requestId: 'stale' })
  assert.equal(app.calls.filter((call) => call.method === 'projectViewRequest').length, 1)
})
test('project pipeline Workbench navigation requests a maximized host layout', async (t) => {
  const viewKey = 'finance__finance-workbench'
  const assistantId = '45123b96-3d55-4321-91d3-9123acb31380'
  const manifest = {
    key: 'platform.project-tasks__timeline',
    title: { en_US: 'Tasks' },
    view: { type: 'remote_component' },
    clientCommands: [{ key: 'workbench.navigation.open' }]
  }
  const opened = []
  const app = await mount(
    t,
    (method, input) => {
      if (method === 'projectPage') return { ...facts, defaultAssistantId: assistantId }
      if (method === 'projectViewManifest') return manifest
      if (method === 'openProjectView') return { sessionId: 'tasks', entryUrl: 'http://localhost/tasks', manifest }
      if (method === 'projectViewCommand') {
        assert.equal(input.commandKey, 'workbench.navigation.open')
        return {
          target: 'workbench',
          navigation: {
            target: 'workbench.view',
            assistantId,
            organizationId: scope.organizationId,
            projectId: scope.projectId,
            viewKey
          }
        }
      }
      throw Error(method)
    },
    {
      onOpenWorkbench: (...args) => {
        opened.push(args)
        return Promise.resolve(true)
      }
    }
  )
  await app.click('Tasks')
  const frame = app.dom.window.document.querySelector('iframe')
  assert.ok(frame)
  const sent = []
  frame.contentWindow.postMessage = (message) => sent.push(message)
  await React.act(async () => {
    app.dom.window.dispatchEvent(
      new app.dom.window.MessageEvent('message', {
        source: frame.contentWindow,
        data: { channel: 'xpertai.remote_component', protocolVersion: 1, type: 'ready' }
      })
    )
  })
  const init = sent.find((message) => message.type === 'init')
  assert.ok(init)
  await React.act(async () => {
    app.dom.window.dispatchEvent(
      new app.dom.window.MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          channel: 'xpertai.remote_component',
          protocolVersion: 1,
          type: 'invokeClientCommand',
          instanceId: init.instanceId,
          requestId: 'open',
          commandKey: 'workbench.navigation.open',
          payload: { target: 'assistant.project', projectId: scope.projectId, xpertId: assistantId, viewKey }
        }
      })
    )
  })
  assert.equal(opened.length, 1)
  assert.equal(opened[0][0].viewKey, viewKey)
  assert.equal(opened[0][1], undefined)
  assert.equal(opened[0][2]?.layout, 'maximized')
})
test('library has a retryable empty state and never promotes an on-demand editor to the home view', async (t) => {
  const app = await mount(t, (method) => {
    if (method === 'projectPage') return facts
    if (method === 'projectContentViews') return [{ key: 'editor', workbench: { openMode: 'on-demand' } }]
    throw Error(method)
  })
  await app.click('Library')
  assert.match(app.dom.window.document.body.textContent, /No library is available/)
  await app.click('Retry')
  assert.equal(app.calls.filter((call) => call.method === 'projectContentViews').length, 2)
  assert.equal(app.dom.window.document.querySelector('iframe'), null)
})
async function mountLibrary(t) {
  const view = (key, command) => ({
    key,
    slot: 'project.content',
    title: { en_US: key },
    view: { type: 'remote_component' },
    clientCommands: [{ key: command }]
  })
  const views = [
    { ...view('Editor', 'workbench.content.status'), workbench: { openMode: 'on-demand' } },
    view('Spaces', 'workbench.navigation.open')
  ]
  const target = { viewKey: 'Editor', selectionId: 'page', parameters: { blockId: 'heading' } }
  const app = await mount(t, (method, input) => {
    if (method === 'projectPage') return facts
    if (method === 'projectContentViews') return views
    if (method === 'openProjectView')
      return {
        sessionId: input.viewKey,
        entryUrl: 'http://localhost/' + input.viewKey,
        manifest: views.find((view) => view.key === input.viewKey)
      }
    if (method === 'projectContentCommand') return { kind: 'navigate', location: target }
    if (method === 'projectViewRequest') return { items: [] }
    if (method === 'closeProjectView') return { closed: true }
    throw Error(method)
  })
  const win = app.dom.window
  const connect = async (key) => {
    const frame = win.document.querySelector('iframe[src$="/' + key + '"]')
    const sent = []
    frame.contentWindow.postMessage = (message) => sent.push(message)
    const post = async (data) =>
      React.act(async () => {
        win.dispatchEvent(
          new win.MessageEvent('message', {
            source: frame.contentWindow,
            data: {
              channel: 'xpertai.remote_component',
              protocolVersion: 1,
              instanceId: sent[0]?.instanceId,
              ...data
            }
          })
        )
      })
    await post({ type: 'ready' })
    return { frame, sent, post, init: sent[0] }
  }
  await app.click('Library')
  return { app, win, connect, target }
}
test('library defers its first init until visible if ready arrives after switching away', async (t) => {
  const { app, win, connect } = await mountLibrary(t)
  await app.click('Overview')
  const home = await connect('Spaces')
  await home.post({ type: 'ready' })
  await React.act(async () => win.document.documentElement.setAttribute('lang', 'en'))
  assert.equal(home.sent.length, 0)
  await app.click('Library')
  const init = home.sent[0]
  assert.equal(init.type, 'init')
  assert.equal(init.visible, true)
  await home.post({ type: 'requestData', requestId: 'first-read', query: {} })
  assert.equal(home.sent.at(-1).type, 'data')
  await app.click('Overview')
  await home.post({ type: 'requestData', requestId: 'hidden-read', query: {} })
  assert.equal(home.sent.at(-1).type, 'error')
  await app.click('Library')
  assert.equal(home.sent.filter((message) => message.type === 'init').length, 1)
  assert.equal(app.calls.filter(({ method }) => method === 'projectViewRequest').length, 1)
  assert.equal(win.document.querySelector('iframe'), home.frame)
})
test('library preserves the entry view and waits for the active editor to confirm a dirty document was saved', async (t) => {
  const { app, win, connect, target } = await mountLibrary(t)
  const home = await connect('Spaces')
  assert.equal(home.init.runtimeScope.projectId, scope.projectId)
  await home.post({
    type: 'invokeClientCommand',
    requestId: 'open',
    commandKey: 'workbench.navigation.open',
    payload: target
  })
  const doc = await connect('Editor')
  assert.equal(doc.init.initialQuery.selectionId, 'page')
  assert.equal(doc.init.initialQuery.parameters.blockId, 'heading')
  assert.ok(home.sent.some((m) => m.type === 'visibility' && !m.visible))
  const dirty = (resourceId) =>
    doc.post({
      type: 'invokeClientCommand',
      requestId: resourceId,
      commandKey: 'workbench.content.status',
      payload: { resourceId, dirty: true }
    })
  await dirty('stale')
  assert.equal(doc.sent.at(-1).type, 'error')
  await dirty('page')
  assert.equal(win.dispatchEvent(new win.Event('beforeunload', { cancelable: true })), false)
  await app.click('Overview')
  const request = doc.sent.at(-1)
  assert.equal(request.kind, 'prepareClose')
  assert.equal(request.resourceId, 'page')
  await doc.post({ type: 'closePrepared', requestId: 'stale', ready: true })
  assert.equal(app.button('Library').getAttribute('aria-selected'), 'true')
  await doc.post({ type: 'closePrepared', requestId: request.requestId, ready: false })
  assert.match(win.document.body.textContent, /Changes could not be saved/)
  assert.ok(doc.frame.isConnected)
  await app.click('Spaces')
  const retry = doc.sent.at(-1)
  assert.notEqual(retry.requestId, request.requestId)
  await doc.post({ type: 'closePrepared', requestId: retry.requestId, ready: true })
  assert.equal(doc.frame.isConnected, false)
  assert.equal(win.document.querySelector('iframe'), home.frame)
  assert.equal(win.dispatchEvent(new win.Event('beforeunload', { cancelable: true })), true)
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
  navigation.leaveGuard.current = async () => false
  await React.act(async () => navigation.open({ id: 'blocked', name: 'Blocked' }))
  assert.equal(navigation.current.project.id, 'project')
  navigation.leaveGuard.current = null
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
