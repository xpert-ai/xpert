const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const {
  app,
  library,
  defaultResult,
  template,
  installation,
  templateResult
} = require('./fixtures/discovery-catalog.cjs')
const { mountCatalog, mountApplicationEditor } = require('./helpers/catalog-renderer.cjs')

test('discovery embeds one live application view and forwards search and refresh without a second catalog load', async (t) => {
  let props,
    mounts = 0
  function View(input) {
    props = input
    React.useEffect(() => {
      mounts++
      input.onCount(24)
    }, [])
    return React.createElement('div', { 'data-remote-apps': '' })
  }
  const ui = await mountCatalog(t, defaultResult, undefined, View)
  await ui.click('Apps')
  const initial = mounts
  assert.equal(props.mode, 'discover')
  assert.equal(props.organizationId, 'organization-one')
  assert.equal(ui.count('listCatalog', 'applications'), 0)
  assert.match(document.body.textContent, /Apps\s*24/)
  const input = document.querySelector('[aria-label="Search catalog"]')
  await React.act(() => {
    Object.getOwnPropertyDescriptor(ui.dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'finance')
    input.dispatchEvent(new ui.dom.window.Event('input', { bubbles: true }))
  })
  assert.equal(props.search, 'finance')
  await ui.activate()
  assert.equal(props.revision, 1)
  assert.equal(mounts, initial)
  assert.equal(ui.count('listCatalog', 'applications'), 0)
  await React.act(() => props.onBusy(true))
  assert.equal(document.querySelector('[aria-label="Close discovery"]').disabled, true)
})
test('activation refreshes expert access and leaves application refresh to the remote view', async (t) => {
  const view = await mountCatalog(t, defaultResult)
  await view.activate()
  assert.equal(view.count('listCatalog', 'experts'), 2)
  await view.click('Apps')
  await view.activate()
  assert.equal(view.count('listCatalog', 'applications'), 0)
})

test('dialog caches plugins, refreshes explicitly, and resets with organization', async (t) => {
  let props
  const view = await mountCatalog(t, defaultResult, undefined, (input) => {
    props = input
    return null
  })
  assert.equal(view.count('listCatalog', 'experts'), 1, 'StrictMode replay shares the pending load')
  await view.click('Apps')
  await view.click('Plugins')
  assert.equal(view.count('pluginLibrary'), 1, 'plugin StrictMode replay shares the request')
  const section = document.querySelector('[aria-label="Installed plugins"]')
  assert.equal(document.querySelector('select'), null)
  await view.click('Agent templates')
  await view.click('Apps')
  await view.click('Plugins')
  assert.equal(document.querySelector('[aria-label="Installed plugins"]'), section)
  assert.equal(view.count('pluginLibrary'), 1, 'returning to the plugin tab does not reload')
  assert.equal(view.count('listCatalog', 'applications'), 0)
  await view.click('Refresh catalog')
  assert.equal(view.count('pluginLibrary'), 2)
  await view.click('Apps')
  await view.click('Refresh catalog')
  assert.equal(view.count('listCatalog', 'applications'), 0)
  assert.equal(props.revision, 1)
  await view.render('organization-two')
  assert.equal(view.count('listCatalog', 'experts'), 2)
  assert.equal(document.querySelector('[aria-label="Installed plugins"]'), null)
  await view.click('Apps')
  assert.equal(props.organizationId, 'organization-two')
  assert.equal(props.revision, 0)
  assert.equal(view.count('listCatalog', 'applications'), 0)
})

test('refreshing advanced settings reports the new installation status to its host', async (t) => {
  let status
  let ready = false
  const view = await mountApplicationEditor(
    t,
    app,
    (method, input) =>
      method === 'applicationSetup'
        ? {
            application: { ...app, status: ready ? 'ready' : 'initializing', botId: ready ? 'bot' : null },
            canInitialize: false,
            reason: '',
            defaultEmbeddingModelId: '',
            defaultVisionModelId: '',
            requireEmbedding: false,
            requireVision: false,
            embeddingModels: [],
            visionModels: [],
            toolsetRequirements: []
          }
        : defaultResult(method, input),
    {
      onItemUpdated: (item) => {
        status = item.status
      }
    }
  )
  assert.equal(status, 'initializing')
  ready = true
  await view.click('Refresh settings')
  assert.ok(document.querySelector('form').textContent.includes('Installation complete.'))
  assert.equal(status, 'ready')
  assert.equal(view.count('listCatalog', 'applications'), 0)
})

test('the host is notified of installation even if opening the assistant fails', async (t) => {
  let installed = 0
  const view = await mountApplicationEditor(
    t,
    app,
    (method, input) => {
      if (method === 'initializeApplication') return { botId: 'bot' }
      if (method === 'applicationSetup')
        return {
          application: app,
          canInitialize: true,
          reason: '',
          defaultEmbeddingModelId: '',
          defaultVisionModelId: '',
          requireEmbedding: false,
          requireVision: false,
          embeddingModels: [],
          visionModels: [],
          toolsetRequirements: []
        }
      return defaultResult(method, input)
    },
    {
      onInstalled: () => {
        installed++
      },
      onUse: async () => {
        throw new Error('Assistant not published yet')
      }
    }
  )
  await view.click('Install & use')
  assert.ok(document.querySelector('form').textContent.includes('Assistant not published yet'))
  assert.equal(view.count('initializeApplication'), 1)
  assert.equal(installed, 1)
})

test('app tool selection blocks installation, survives refresh and submits only the selected configuration', async (t) => {
  let revoked = false
  const setup = () => ({
    application: app,
    canInitialize: true,
    canConfigure: true,
    reason: '',
    defaultEmbeddingModelId: '',
    defaultVisionModelId: '',
    embeddingModels: [],
    visionModels: [],
    requireEmbedding: false,
    requireVision: false,
    toolsetRequirements: [
      {
        key: 'images',
        label: 'Image tools',
        provider: 'seedream',
        providerAvailable: true,
        options: revoked ? [] : [{ id: 'chosen', name: 'Seedream', workspaceName: 'Organization' }]
      }
    ]
  })
  const view = await mountApplicationEditor(t, app, (method, input) => {
    if (method === 'applicationSetup') return setup()
    if (method === 'initializeApplication') return { botId: 'installed' }
    return defaultResult(method, input)
  })
  const submit = () => document.querySelector('button[type="submit"]')
  assert.equal(submit().disabled, true)
  await React.act(async () => {
    const select = document.getElementById('app-toolset-images')
    select.value = 'chosen'
    select.dispatchEvent(new view.dom.window.Event('change', { bubbles: true }))
  })
  assert.equal(submit().disabled, false)
  await view.click('Refresh settings')
  assert.equal(document.getElementById('app-toolset-images').value, 'chosen')
  revoked = true
  await view.click('Refresh settings')
  assert.equal(submit().disabled, true)
  assert.equal(document.getElementById('app-toolset-images').value, '')
  revoked = false
  await view.click('Refresh settings')
  assert.equal(submit().disabled, true, 'an available configuration is not silently selected')
  await React.act(async () => {
    const select = document.getElementById('app-toolset-images')
    select.value = 'chosen'
    select.dispatchEvent(new view.dom.window.Event('change', { bubbles: true }))
  })
  await view.click('Install & use')
  assert.deepEqual(
    JSON.parse(JSON.stringify(view.calls.find((call) => call.method === 'initializeApplication').input.toolsets)),
    [{ key: 'images', toolsetId: 'chosen' }]
  )
})

test('App primary model requires a choice, prefills the default, and preserves selection after initialization failure', async (t) => {
  let defaultPrimaryModelId = ''
  const view = await mountApplicationEditor(t, app, (method, input) => {
    if (method === 'applicationSetup')
      return {
        application: app,
        canInitialize: true,
        reason: '',
        requirePrimary: true,
        primaryModels: [
          { id: 'provider/first', label: 'First' },
          { id: 'provider/default', label: 'Default' },
          { id: 'provider/selected', label: 'Selected' }
        ],
        defaultPrimaryModelId,
        defaultEmbeddingModelId: '',
        defaultVisionModelId: '',
        embeddingModels: [],
        visionModels: [],
        requireEmbedding: false,
        requireVision: false,
        toolsetRequirements: []
      }
    if (method === 'initializeApplication') throw new Error('The selected primary model is no longer available.')
    return defaultResult(method, input)
  })
  const submit = () => document.querySelector('button[type="submit"]')
  const selector = () => document.getElementById('primary-model')
  assert.equal(selector().value, '')
  assert.equal(submit().disabled, true)
  defaultPrimaryModelId = 'provider/default'
  await view.click('Refresh settings')
  assert.equal(selector().value, 'provider/default')
  assert.equal(submit().disabled, false)
  await React.act(async () => {
    selector().value = 'provider/selected'
    selector().dispatchEvent(new view.dom.window.Event('change', { bubbles: true }))
  })
  await view.click('Install & use')
  assert.equal(
    view.calls.find((call) => call.method === 'initializeApplication').input.primaryModelId,
    'provider/selected'
  )
  assert.ok(document.querySelector('form').textContent.includes('The selected primary model is no longer available.'))
  assert.equal(selector().value, 'provider/selected')
  assert.equal(submit().disabled, false)
})

test('native tool configuration requires an enabled tool and refreshes the saved app binding', async (t) => {
  let saved = false
  const view = await mountApplicationEditor(t, app, (method, input) => {
    if (method === 'applicationSetup')
      return {
        application: { ...app, status: saved ? 'configuring' : 'not_installed' },
        canInitialize: saved,
        canConfigure: true,
        reason: '',
        defaultEmbeddingModelId: '',
        defaultVisionModelId: '',
        embeddingModels: [],
        visionModels: [],
        requireEmbedding: false,
        requireVision: false,
        toolsetRequirements: [
          {
            key: 'images',
            label: 'Image tools',
            provider: 'seedream',
            providerAvailable: true,
            configuredToolsetId: saved ? 'managed' : undefined,
            options: saved ? [{ id: 'managed', name: 'Images' }] : []
          }
        ]
      }
    if (method === 'applicationToolsetSetup')
      return {
        name: 'Images',
        supported: true,
        fields: [],
        tools: [{ name: 'generate_image', label: 'Generate image', enabled: false }]
      }
    if (method === 'saveApplicationToolset') {
      saved = true
      return { key: 'images', toolsetId: 'managed' }
    }
    return defaultResult(method, input)
  })
  await view.click('New configuration')
  assert.equal(document.querySelector('button[type="submit"]').disabled, true)
  const save = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Save configuration')
  assert.equal(save.disabled, true)
  await React.act(async () => document.getElementById('app-tool-generate_image').click())
  assert.equal(save.disabled, false)
  await view.click('Save configuration')
  const call = view.calls.find((call) => call.method === 'saveApplicationToolset')
  assert.deepEqual(Array.from(call.input.tools), ['generate_image'])
  assert.equal(call.input.name, 'Images')
  assert.equal(document.getElementById('app-toolset-images').value, 'managed')
  assert.equal(document.querySelector('button[type="submit"]').disabled, false)
  assert.equal(view.count('initializeApplication'), 0)
})

test('native reactivation preserves template cards, filters and scroll without fetching again', async (t) => {
  const view = await mountCatalog(t, templateResult)
  await view.click('Agent templates')
  await view.click('Other sources 1')
  const card = [...document.querySelectorAll('button')].find((button) => button.textContent === 'View template')
  const panel = card.closest('[role="tabpanel"]')
  panel.scrollTop = 320
  const before = view.calls.length
  for (let index = 0; index < 5; index++) {
    await view.activate()
    view.dom.window.dispatchEvent(new view.dom.window.Event('focus'))
  }
  assert.equal(view.calls.length, before)
  assert.equal(card.isConnected, true)
  assert.equal(panel.scrollTop, 320)
  assert.equal(
    document.querySelector('[aria-label="Template sources"] [aria-pressed="true"]').textContent.trim(),
    'Other sources 1'
  )
  await view.click('Apps')
  await view.click('Agent templates')
  assert.equal(view.count('templateCatalogPage'), 1)
  await view.click('Refresh catalog')
  assert.equal(view.count('templateCatalogPage'), 2, 'explicit refresh still fetches fresh data')
})

test('manual template refresh keeps existing cards mounted while the response is pending', async (t) => {
  let finish
  let reads = 0
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'templateCatalogPage' && ++reads > 1) return new Promise((resolve) => (finish = resolve))
    return templateResult(method, input)
  })
  await view.click('Agent templates')
  const card = [...document.querySelectorAll('button')].find((button) => button.textContent === 'View template')
  await view.click('Refresh catalog')
  assert.equal(card.isConnected, true)
  assert.equal(document.querySelector('[aria-label="Refresh catalog"]').disabled, true)
  await React.act(async () => finish({ items: [template], nextOffset: null }))
  assert.equal(card.isConnected, true)
})

test('required missing template dependencies block install and display the selected version and file scope', async (t) => {
  const view = await mountCatalog(t, (method, input) => {
    const result = templateResult(method, input)
    if (method === 'templateSetup')
      return {
        ...result,
        preflight: {
          ...result.preflight,
          canInstall: false,
          reason: 'Missing dependency',
          readiness: {
            legacy: false,
            canInstall: false,
            manifestVersion: '1.0.0',
            dependencies: [],
            checks: [
              {
                kind: 'plugin',
                key: 'required-plugin',
                required: true,
                status: 'missing',
                message: 'Missing dependency',
                version: '2.0.0'
              }
            ],
            files: { scope: 'user', entries: [{ kind: 'ledger', path: 'office/tasks.json', version: '1.0' }] }
          }
        }
      }
    return result
  })
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  assert.match(document.body.textContent, /required-plugin/)
  assert.match(document.body.textContent, /2\.0\.0/)
  assert.match(document.body.textContent, /office\/tasks.json/)
  assert.equal(
    [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Install & use')).disabled,
    true
  )
  assert.equal(view.count('createTemplateInstallation'), 0)
})
test('template installation preselects an authorized tenant default without a Primary lookup in the renderer', async (t) => {
  const selected = { copilotId: 'tenant-connection', model: 'eligible', modelType: 'llm' }
  let submitted
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'createTemplateInstallation') {
      submitted = input
      return installation
    }
    const result = templateResult(method, input)
    if (method === 'templateSetup')
      return {
        ...result,
        hasPrimaryLanguageModel: false,
        preflight: {
          ...result.preflight,
          requiresModel: true,
          defaultModelId: 'tenant-default',
          models: [{ id: 'tenant-default', label: 'Eligible', copilotModel: selected }]
        }
      }
    return result
  })
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('Install & use'))
  assert.equal(button.disabled, false)
  await view.click('Install & use')
  assert.deepEqual(JSON.parse(JSON.stringify(submitted.basic.copilotModel)), selected)
})
for (const follow of [true, false])
  test('template installation preserves model follow intent: ' + follow, async (t) => {
    const selected = { copilotId: 'tenant-connection', model: 'eligible', modelType: 'llm' }
    let submitted
    const view = await mountCatalog(t, (method, input) => {
      if (method === 'createTemplateInstallation') {
        submitted = input
        return installation
      }
      const result = templateResult(method, input)
      if (method === 'templateSetup')
        return {
          ...result,
          hasPrimaryLanguageModel: false,
          preflight: {
            ...result.preflight,
            requiresModel: true,
            defaultModelId: 'tenant-default',
            defaultModelRole: 'primary',
            models: [{ id: 'tenant-default', label: 'Eligible', copilotModel: selected }]
          }
        }
      return result
    })
    await view.click('Agent templates')
    await view.click('View template')
    await view.click('Import Assistant')
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('Install & use'))
    assert.equal(button.disabled, false)
    if (!follow) {
      const label = [...document.querySelectorAll('label')].find((el) =>
        el.textContent.includes('Follow system default model')
      )
      await React.act(async () => label.querySelector('button,input').click())
    }
    await view.click('Install & use')
    if (follow) assert.equal(submitted.basic.copilotModel, undefined)
    else assert.deepEqual(submitted.basic.copilotModel, selected)
  })
test('template setup resumes the same failed operation and restores it when reopened without reinstalling', async (t) => {
  let current = installation
  let opened
  const view = await mountCatalog(
    t,
    (method, input) => {
      if (method === 'createTemplateInstallation') return current
      if (method === 'retryTemplateInstallation')
        return (current = {
          ...installation,
          status: 'succeeded',
          stage: 'completed',
          retryable: false,
          error: null,
          attempt: 2,
          pendingAuthInstallationIds: ['connection']
        })
      if (method === 'getTemplateInstallation') return current
      return templateResult(method, input)
    },
    async (id) => {
      opened = id
    }
  )
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  await view.click('Install & use')
  assert.match(document.body.textContent, /Publish failed/)
  assert.equal(view.count('createTemplateInstallation'), 1)
  const input = view.calls.find((c) => c.method === 'createTemplateInstallation').input
  assert.equal(input.publish, true)
  assert.equal(input.workspaceId, 'one')
  assert.ok(input.idempotencyKey)
  await view.click('Resume installation')
  assert.match(document.body.textContent, /Configuration required/)
  assert.equal(view.count('retryTemplateInstallation', 'operation'), 1)
  view.dom.window.xpertDesktop = { openPlatform: async () => false }
  await view.click('Configure connections')
  assert.match(document.body.textContent, /The operation failed. Please retry./)
  let target
  view.dom.window.xpertDesktop.openPlatform = async (value) => {
    target = value
    return true
  }
  await view.click('Configure connections')
  assert.equal(target.target, 'workspace.connectors.manage')
  assert.equal(target.workspaceId, 'one')
  assert.equal(target.organizationId, 'organization-one')
  assert.doesNotMatch(document.body.textContent, /The operation failed. Please retry./)
  await view.click('Back to catalog')
  await view.click('View template')
  await view.click('Import Assistant')
  assert.match(document.body.textContent, /Configuration required/)
  assert.equal(view.count('createTemplateInstallation'), 1)
  await view.click('Open assistant')
  assert.equal(opened, 'assistant')
  await view.render('organization-two')
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  assert.doesNotMatch(document.querySelector('form').textContent, /Configuration required/)
})
test('source-changed history shows the error without a resume action', async (t) => {
  const operation = {
    ...installation,
    retryable: false,
    error: { code: 'SOURCE_CHANGED', message: 'Template changed' }
  }
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'listTemplateInstallations') return { items: [operation], total: 1 }
    if (method === 'getTemplateInstallation') return operation
    return templateResult(method, input)
  })
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  const record = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('operation'))
  assert.ok(record)
  await React.act(async () => record.click())
  assert.match(document.body.textContent, /Template changed/)
  assert.equal(
    [...document.querySelectorAll('button')].some((b) => b.textContent === 'Resume installation'),
    false
  )
  assert.equal(view.count('createTemplateInstallation'), 0)
})
test('deleted template targets retain successful history and require an explicit new installation', async (t) => {
  let current = {
    ...installation,
    status: 'succeeded',
    stage: 'completed',
    retryable: false,
    error: null,
    assistantAvailability: 'available'
  }
  let opened = 0
  const view = await mountCatalog(
    t,
    (method, input) => {
      if (method === 'createTemplateInstallation' || method === 'getTemplateInstallation') return current
      return templateResult(method, input)
    },
    async () => {
      opened++
    }
  )
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  await view.click('Install & use')
  await view.click('Back to catalog')
  current = { ...current, assistantAvailability: 'unavailable' }
  await view.click('View template')
  await view.click('Import Assistant')
  assert.match(document.body.textContent, /Installation complete/)
  assert.match(document.body.textContent, /deleted or is no longer accessible/)
  const open = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open assistant')
  assert.equal(open.disabled, true)
  await view.click('Open assistant')
  await view.click('Refresh status')
  assert.equal(opened, 0)
  assert.equal(view.count('createTemplateInstallation'), 1)
  await view.click('Create another assistant')
  assert.doesNotMatch(document.body.textContent, /deleted or is no longer accessible/)
  current = { ...current, id: 'second', assistantId: 'second-assistant', assistantAvailability: 'available' }
  await view.click('Install & use')
  const creates = view.calls.filter((call) => call.method === 'createTemplateInstallation')
  assert.equal(creates.length, 2)
  assert.notEqual(creates[0].input.idempotencyKey, creates[1].input.idempotencyKey)
})
test('opening rechecks the target and clears errors when a new installation is selected', async (t) => {
  let current = {
    ...installation,
    status: 'succeeded',
    retryable: false,
    error: null,
    assistantAvailability: 'available'
  }
  let opened = 0
  const view = await mountCatalog(
    t,
    (method, input) => {
      if (method === 'createTemplateInstallation' || method === 'getTemplateInstallation') return current
      if (method === 'listTemplateInstallations') return { items: [current], total: 1 }
      return templateResult(method, input)
    },
    async () => {
      opened++
      throw new Error('opening failed')
    }
  )
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  await view.click('Install & use')
  current = { ...current, assistantAvailability: 'unavailable' }
  await view.click('Open assistant')
  assert.equal(opened, 0)
  assert.match(document.body.textContent, /deleted or is no longer accessible/)
  current = { ...current, assistantAvailability: 'available' }
  await view.click('Refresh status')
  await view.click('Open assistant')
  assert.match(document.body.textContent, /opening failed/)
  const record = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('operation'))
  await React.act(async () => record.click())
  assert.doesNotMatch(document.body.textContent, /opening failed/)
  await view.click('Open assistant')
  assert.match(document.body.textContent, /opening failed/)
  await view.click('Create another assistant')
  assert.doesNotMatch(document.body.textContent, /opening failed/)
})
test('late opening failures cannot contaminate a new template installation', async (t) => {
  const current = { ...installation, status: 'succeeded', retryable: false, error: null }
  let fail
  const view = await mountCatalog(
    t,
    (method, input) => {
      if (method === 'createTemplateInstallation' || method === 'getTemplateInstallation') return current
      return templateResult(method, input)
    },
    () =>
      new Promise((_resolve, reject) => {
        fail = reject
      })
  )
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  await view.click('Install & use')
  await view.click('Open assistant')
  assert.equal(typeof fail, 'function')
  await view.click('Create another assistant')
  await React.act(async () => fail(new Error('late opening failure')))
  assert.doesNotMatch(document.body.textContent, /late opening failure/)
})

test('template introduction shows four sections without setup or installation until import is requested', async (t) => {
  const calls = []
  const view = await mountCatalog(t, async (method, input) => {
    calls.push(method)
    return templateResult(method, input)
  })
  await view.click('Agent templates')
  await view.click('View template')
  assert.match(document.body.textContent, /Prepare drafts/)
  assert.equal(document.querySelector('[role="tablist"]').getAttribute('aria-orientation'), 'vertical')
  assert.equal(calls.includes('templateSetup'), false)
  assert.equal(calls.includes('installTemplate'), false)
  for (const [label, hint, content] of [
    ['Skills', 'Playbooks it can run', 'No portable skill dependencies declared.'],
    ['Routines', 'Work it can run on a schedule', 'Routines start paused.'],
    ['Integrations', 'Apps and services it can use', 'No external integrations declared.']
  ]) {
    await view.click(label + hint)
    const selected = document.querySelector('[role="tabpanel"][data-state="active"]')
    assert.ok(selected.textContent.includes(content))
  }
  await view.click('Import Assistant')
  assert.equal(calls.includes('templateSetup'), true)
  assert.equal(calls.includes('installTemplate'), false)
})

test('language changes replace cached catalog metadata without reinstalling templates', async (t) => {
  let language = 'en'
  let reads = 0
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'listCatalog') return []
    if (method === 'templateCatalogPage') {
      reads++
      return {
        items: [
          {
            id: 'office',
            kind: 'templates',
            name: language === 'en' ? 'Office' : '办公室',
            description: '',
            publisher: 'Xpert',
            categories: [],
            tags: []
          }
        ],
        nextOffset: null
      }
    }
    throw new Error(`Unexpected mutation or request: ${method}`)
  })
  await view.click('Agent templates')
  assert.match(document.body.textContent, /Office/)
  const before = reads
  language = 'zh-Hans'
  await view.setLocale(language)
  assert.match(document.body.textContent, /办公室/)
  assert.doesNotMatch(document.body.textContent, /Office/)
  assert.ok(reads > before)
})

test('App setup defaults to personal and rechecks the selected installation when its radio changes', async (t) => {
  const scoped = { ...app, installationScopes: ['organization', 'personal'], installationScope: 'personal' }
  const view = await mountApplicationEditor(t, scoped, (method, input) => {
    if (method === 'applicationSetup')
      return {
        application: { ...scoped, installationScope: input.installationScope },
        canInitialize: true,
        canConfigure: true,
        reason: '',
        toolsetRequirements: [],
        embeddingModels: [],
        visionModels: [],
        defaultEmbeddingModelId: '',
        defaultVisionModelId: ''
      }
    return defaultResult(method, input)
  })
  assert.equal(document.querySelector('input[value="personal"]').checked, true)
  await React.act(async () => document.querySelector('input[value="organization"]').click())
  assert.equal(document.querySelector('input[value="organization"]').checked, true)
  assert.equal(
    view.calls.filter((call) => call.method === 'applicationSetup').at(-1).input.installationScope,
    'organization'
  )
})

test('skills respect workspace edit access while plugins remain available across workspace selections', async (t) => {
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'skillCatalog')
      return { total: 1, items: [{ id: 'review', name: 'Review skill', installed: input.workspaceId ? true : null }] }
    return defaultResult(method, input)
  })
  const space = library.workspaces[0]
  await view.render('org', { ...space, canWrite: false })
  await view.click('Skills')
  await React.act(async () => {
    await new Promise((done) => setTimeout(done, 20))
  })
  const skill = document.querySelector('article')
  assert.match(skill.textContent, /Review skill.*Read only/)
  assert.equal(skill.querySelector('button'), null)
  assert.equal(view.calls.find(({ method }) => method === 'skillCatalog').input.workspaceId, '')
  await view.click('Plugins')
  await view.click('Meeting tools')
  assert.match(
    document.querySelector('[aria-label="Installed plugins"]').textContent,
    /Available in the conversation Plugins menu/
  )
  await view.render('org', space, 'Offline')
  await view.render('org', null)
  assert.equal(view.count('pluginLibrary'), 1)
  assert.equal(view.calls.find(({ method }) => method === 'pluginLibrary').input, undefined)
  assert.equal(document.querySelector('[aria-label="Select a workspace you can edit"]'), null)
})

test('workspace discovery gates writes and sends each resource action to the selected workspace', async (t) => {
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'skillCatalog') return { total: 1, items: [{ id: 'review', name: 'PR review', installed: false }] }
    if (method === 'createTemplateInstallation') return { ...installation, workspaceId: input.workspaceId }
    if (method === 'getTemplateInstallation') return { ...installation, workspaceId: 'two' }
    if (method === 'installWorkspaceSkill') return { installed: true }
    return templateResult(method, input)
  })
  await view.render('org', null)
  await view.click('Skills')
  const settle = () =>
    React.act(async () => {
      await new Promise((done) => setTimeout(done, 20))
    })
  await settle()
  const button = (label) => [...document.querySelectorAll('button')].find((item) => item.textContent === label)
  assert.equal(button('Install skill').disabled, true)
  assert.equal(view.count('installWorkspaceSkill'), 0)
  await React.act(async () => {
    const picker = document.querySelector('[aria-label="Select a workspace you can edit"]')
    picker.value = 'two'
    picker.dispatchEvent(new view.dom.window.Event('change', { bubbles: true }))
  })
  await settle()
  await view.click('Install skill')
  assert.equal(button('Installed').disabled, true)
  await view.click('Agent templates')
  await view.click('View template')
  await view.click('Import Assistant')
  await view.click('Install & use')
  for (const method of ['installWorkspaceSkill', 'createTemplateInstallation'])
    assert.equal(view.calls.find((entry) => entry.method === method).input.workspaceId, 'two', method)
})

require('./fixtures/discovery-permissions.cjs')(mountCatalog)

require('./fixtures/catalog-organization-settings.cjs')(mountApplicationEditor)
