const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { JSDOM } = require('jsdom')
const { projectRenderer } = require('./helpers/project-renderer.cjs')

async function mount(t, options = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const calls = []
  const { ProjectAssistantPopover } = projectRenderer('ProjectAssistantPopover', {
    host: {
      invoke: async (method, input) => {
        calls.push({ method, input })
        if (options.resolve) return options.resolve(method, input)
        return { id: input.assistantId, assistantId: input.assistantId, name: 'Primary expert' }
      }
    }
  })
  const props = {
    scope: { organizationId: 'org', projectId: 'project' },
    active: true,
    disabled: false,
    assistantId: null,
    experts: [{ id: 'expert', name: 'Engineer' }],
    canUse: true,
    canChoose: true,
    onSelect: async (id) => {
      props.assistantId = id
      await render()
    },
    renderChat: (bot) =>
      React.createElement(
        'div',
        { 'data-chat-assistant': bot.id },
        React.createElement('textarea', { 'aria-label': 'Chat draft', defaultValue: '' })
      ),
    ...options.props
  }
  const root = require('react-dom/client').createRoot(document.getElementById('root'))
  const render = async (next = {}) => {
    Object.assign(props, next)
    root.render(React.createElement(ProjectAssistantPopover, props))
  }
  await React.act(async () => render())
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    global.window = previous.window
    global.document = previous.document
    global.IS_REACT_ACT_ENVIRONMENT = previous.act
  })
  const button = (text) =>
    [...document.querySelectorAll('button')].find(
      (button) => (button.getAttribute('aria-label') || button.textContent.trim()) === text
    )
  const click = async (text) => {
    const target = button(text)
    assert.ok(target, `Missing control: ${text}`)
    await React.act(async () => target.click())
  }
  return { dom, calls, click, button, renderRaw: render, render: (next) => React.act(async () => render(next)) }
}

test('configured project assistant opens ChatKit in a portal and preserves the draft when reopened', async (t) => {
  const app = await mount(t, { props: { assistantId: 'expert' } })
  assert.equal(app.calls.length, 0, 'closed popover does not create a chat')
  await app.click('Project assistant')
  const panel = document.querySelector('[role="dialog"]')
  assert.equal(document.getElementById('root').contains(panel), false)
  assert.equal(document.querySelector('[data-chat-assistant]').dataset.chatAssistant, 'expert')
  assert.equal(app.button('EngineerSet as project assistant'), undefined)
  assert.equal(app.calls[0].method, 'projectExpert')
  assert.equal(app.calls[0].input.projectId, 'project')
  const draft = document.querySelector('textarea')
  draft.value = 'Keep my unfinished message'
  await app.click('Close project assistant')
  assert.ok(panel.hidden)
  assert.equal(document.querySelector('textarea'), draft)
  await app.click('Project assistant')
  assert.equal(panel.hidden, false)
  assert.equal(document.querySelector('textarea').value, 'Keep my unfinished message')
  assert.equal(app.calls.length, 1)
  await app.render({ active: false })
  assert.ok(panel.hidden)
})

test('missing assistant requires a successful selection before displaying the embedded conversation', async (t) => {
  let rejectSelection = true
  let app
  app = await mount(t, {
    props: {
      onSelect: async (id) => {
        if (rejectSelection) throw Error('Selection was not saved')
        await app.renderRaw({ assistantId: id })
      }
    }
  })
  await app.click('Project assistant')
  assert.equal(app.calls.length, 0)
  assert.equal(document.querySelector('textarea'), null)
  await app.click('EngineerSet as project assistant')
  assert.match(document.querySelector('[role="alert"]').textContent, /Selection was not saved/)
  assert.equal(document.querySelector('textarea'), null)
  rejectSelection = false
  await app.click('EngineerSet as project assistant')
  assert.ok(document.querySelector('textarea'))
  assert.equal(document.querySelector('[role="dialog"]').hidden, false, 'selection stays in the popover')
})

test('denied assistant access does not mount ChatKit or automatically choose another expert', async (t) => {
  const app = await mount(t, {
    props: { assistantId: 'expert', canChoose: false },
    resolve: () => {
      throw Error('Permission denied')
    }
  })
  await app.click('Project assistant')
  assert.match(document.querySelector('[role="alert"]').textContent, /Permission denied/)
  assert.equal(document.querySelector('textarea'), null)
  assert.equal(app.button('Change assistant'), undefined)
  await app.render({ assistantId: null, canUse: false })
  assert.ok(app.button('EngineerSet as project assistant').disabled)
  assert.match(document.querySelector('[role="dialog"]').textContent, /Ask a project manager/)
})
