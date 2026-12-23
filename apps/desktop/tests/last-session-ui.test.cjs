const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { sessionRenderer } = require('./helpers/session-renderer.cjs')
const { JSDOM } = require('jsdom')

const defaultBots = [
  { id: 'a', name: 'A', workspaceId: 'a' },
  { id: 'b', name: 'B', workspaceId: 'b' }
]

async function mount(
  t,
  {
    restored = { botId: 'b', threadId: 'previous-thread' },
    waitForRestore,
    organizationEntry = () => ({ allowed: false, show: false }),
    bots = defaultBots,
    page,
    bosiSetup = { assistantId: null, progress: null }
  } = {}
) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  let state = {
    config: { apiUrl: 'https://example.com', webUrl: 'https://web.example.com', locale: 'en', theme: 'light' },
    profile: { user: { id: 'user', tenantId: 'tenant' }, organizationId: 'org', organizations: [] }
  }
  dom.window.xpertDesktop = {
    onDockNavigate: (_, callback) => {
      view.dockNavigate = callback
      return () => {
        view.dockNavigate = null
      }
    }
  }
  const scope = () => JSON.stringify([state.config.apiUrl, 'tenant', 'user', state.profile.organizationId])
  const locations = new Map()
  const saved = new Map([[scope(), restored]])
  const view = {
    notifications: null,
    sidebar: null,
    chat: null,
    bosi: null,
    onboardingMounts: 0,
    listRequests: 0,
    bosiSetup
  }
  const i18n = {
    getLocale: () => 'en',
    t: (key) => key,
    useLocale: () => 'en',
    setLocale() {},
    localizeValidation() {},
    clearValidation() {}
  }
  const imports = {
    './window-history': require('../src/window-history.ts'),
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    './i18n': i18n,
    './notifications/NotificationProvider': {
      NotificationProvider: (props) => {
        view.notifications = props
        return props.children
      }
    },
    './host': {
      HostError: class HostError extends Error {},
      invoke: async (method, input) => {
        if (method === 'state') return { ...state, navigation: locations.get(scope()) }
        if (method === 'rememberNavigation') {
          assert.equal(input.scope, scope())
          locations.set(input.scope, structuredClone(input.navigation))
          return
        }
        if (method === 'projectConversations') return view.conversations ?? []
        if (method === 'projectConversation') return view.conversations.find((item) => item.id === input.conversationId)
        if (method === 'projectViewManifest' || method === 'openProjectView') {
          const manifest = { key: input.viewKey, title: { en_US: input.viewKey }, view: { type: 'remote_component' } }
          return method === 'projectViewManifest'
            ? manifest
            : { sessionId: input.viewKey, entryUrl: 'http://localhost/view/' + input.viewKey, manifest }
        }
        if (method === 'closeProjectView') return { closed: true }
        if (method === 'projectExpert') return { id: input.assistantId, name: 'Project expert' }
        if (method === 'projectPage')
          return {
            project: { id: input.projectId, name: 'Project' },
            access: { capabilities: { canUse: true, canEdit: true } },
            experts: [],
            activities: [],
            taskTotal: 0,
            conversationTotal: 0,
            automationTotal: 0
          }
        if (method === 'bosiSetup')
          return typeof view.bosiSetup === 'function' ? view.bosiSetup(state.profile.organizationId) : view.bosiSetup
        if (method === 'resolveWorkbenchEntry')
          return view.openProject
            ? view.openProject(input)
            : {
                assistantId: 'project-assistant',
                organizationId: input.organizationId === undefined ? 'org' : input.organizationId,
                projectId: input.projectId,
                viewKey: 'platform.project-tasks__timeline',
                source: input,
                parameters: { initialTab: 'pipeline', pipelineNodeId: input.pipelineNodeId },
                bot: { id: 'project-assistant', name: 'Project assistant' }
              }
        if (method === 'listBotPage') {
          view.listRequests++
          return page ? page(input) : { bots: [...bots], next: null, awaitingSavedBot: false }
        }
        if (method === 'listBots') {
          view.listRequests++
          return [...bots]
        }
        if (method === 'restoreSession') {
          if (waitForRestore) await waitForRestore
          return saved.get(scope()) ?? null
        }
        if (method === 'rememberSession') {
          saved.set(input.scope, input.session)
          return
        }
        if (method === 'organizationEntry') return organizationEntry(input)
        if (method === 'discoveryWorkspaces') return view.listWorkspaces?.() ?? []
        if (method === 'selectOrganization') {
          state = { ...state, profile: { ...state.profile, organizationId: input } }
          return { ...state, navigation: locations.get(scope()) }
        }
        throw new Error(`Unexpected host call: ${method}`)
      }
    },
    './catalog/catalog-cache': { createCatalogCache: () => ({ invalidate: () => {} }) },
    './theme': { applyDesktopTheme() {} },
    './appearance-types': { defaultAppearance: () => ({}) },
    './app-activation': { subscribeAppActivation: () => () => {} },
    '@xpert-ai/shadcn-ui': { Button: 'button' },
    '@/icons/hugeicons': { Bot: () => null, LoaderCircle: () => null },
    './workbench-entry': require('../src/workbench-entry.ts'),
    './Sidebar': {
      Sidebar: (props) => {
        view.sidebar = props
        return null
      }
    },
    './ChatPanel': {
      ChatPanel: (props) => {
        view.chat = props
        return React.createElement('div', { id: 'chat' }, `${props.groupId ?? props.bot.id}:${props.initialThread}`)
      }
    },
    './bosi/BosiOnboarding': {
      BosiOnboarding: (props) => {
        React.useEffect(() => {
          view.onboardingMounts++
        }, [])
        view.bosi = props
        return React.createElement('div', { id: 'onboarding' })
      }
    },
    './profile/PreviewScope': { AssistantPreviewScope: ({ children }) => children },
    './profile/PersonalEventInbox': { PersonalEventInbox: () => null },
    './voice/VoiceProvider': { VoiceProvider: ({ children }) => children },
    './groups/useGroupList': { useGroupList: () => ({ items: view.groups ?? [], loaded: !view.waitingForGroups }) },
    './groups/CreateGroupDialog': {
      CreateGroupDialog: (props) => {
        view.createGroup = props
        return null
      }
    },
    './ConnectionSettings': { ConnectionSettings: () => null },
    './Login': { Login: () => null },
    './computer-use/ComputerPermissions': { ComputerPermissions: () => null },
    './FirstRunLanguage': { FirstRunLanguage: () => null },
    './catalog/ApplicationView': {
      OrganizationApplications: (props) => {
        view.guide = props
        return React.createElement('div', { id: 'application-guide' })
      }
    },
    './CatalogDialog': { CatalogDialog: () => null }
  }
  const { App } = sessionRenderer(imports, view, dom)
  let root
  const open = async () => {
    root = require('react-dom/client').createRoot(document.getElementById('root'))
    await React.act(() => root.render(React.createElement(React.StrictMode, null, React.createElement(App))))
  }
  const reopen = async () => {
    await React.act(() => root.unmount())
    await open()
  }
  t.after(async () => {
    await React.act(() => root.unmount())
    dom.window.close()
    global.window = previous.window
    global.document = previous.document
    global.IS_REACT_ACT_ENVIRONMENT = previous.act
  })
  await open()
  return { view, saved, locations, scope, reopen }
}

test('the guide opens before personal setup and can be revisited without replacing the selected conversation', async (t) => {
  const { view } = await mount(t, { organizationEntry: (id) => ({ allowed: id === 'org', show: id === 'org' }) })
  assert.ok(document.getElementById('application-guide'))
  assert.equal(view.guide.organizationId, 'org')
  const chat = view.chat.bot.id
  await React.act(() => view.guide.onFinish())
  assert.equal(document.getElementById('application-guide'), null)
  assert.equal(view.chat.bot.id, chat)
  await React.act(() => view.sidebar.onApplications())
  assert.ok(document.getElementById('application-guide'))
  await React.act(() => view.guide.onFinish())
  await React.act(() => view.sidebar.onOrganization('other'))
  assert.equal(view.sidebar.onApplications, undefined)
  assert.equal(document.getElementById('application-guide'), null)
})

test('a stale organization lookup cannot open a guide in the next organization', async (t) => {
  let resolve
  const wait = new Promise((done) => {
    resolve = done
  })
  const { view } = await mount(t, {
    organizationEntry: (id) => (id === 'org' ? wait : { allowed: false, show: false })
  })
  await React.act(() => view.sidebar.onOrganization('other'))
  await React.act(() => resolve({ allowed: true, show: true }))
  assert.equal(view.sidebar.onApplications, undefined)
  assert.equal(document.getElementById('application-guide'), null)
})

test('a failed workspace refresh preserves the current conversation until a successful list removes its space', async (t) => {
  const { view } = await mount(t)
  const space = { id: 'b', name: 'Engineering', canWrite: true }
  view.listWorkspaces = () => [space]
  await React.act(() => view.sidebar.retryWorkspaces())
  await React.act(() => view.sidebar.onWorkspace(space.id))
  const chat = document.getElementById('chat')
  view.listWorkspaces = () => {
    throw new Error('Offline')
  }
  await React.act(() => view.sidebar.retryWorkspaces())
  assert.equal(view.sidebar.workspaceError, 'Offline')
  assert.equal(view.sidebar.workspaceId, space.id)
  assert.deepEqual(
    view.sidebar.bots.map((bot) => bot.id),
    ['b']
  )
  assert.equal(document.getElementById('chat'), chat)
  view.listWorkspaces = () => [space]
  await React.act(() => view.sidebar.retryWorkspaces())
  assert.equal(view.sidebar.workspaceError, '')
  assert.equal(view.sidebar.workspaceId, space.id)
  view.listWorkspaces = () => []
  await React.act(() => view.sidebar.retryWorkspaces())
  assert.equal(view.sidebar.workspaceId, '')
})

test('reopening resumes the last Assistant and changed thread without the Bosi default replacing it', async (t) => {
  const { view, saved, scope, reopen } = await mount(t)
  assert.equal(view.onboardingMounts, 0)
  assert.equal(view.chat.bot.id, 'b')
  assert.equal(view.chat.initialThread, 'previous-thread')
  const oldScopeChange = view.chat.onSessionChange
  const selectionVersion = view.chat.selectionVersion
  await React.act(() => view.chat.onSessionChange({ botId: 'b', threadId: 'new-thread' }))
  assert.equal(saved.get(scope()).threadId, 'new-thread')
  assert.equal(view.chat.selectionVersion, selectionVersion, 'saving navigation must not reset ChatKit')
  await reopen()
  assert.equal(view.chat.initialThread, 'new-thread')
  await React.act(() => view.sidebar.onSelect('a', null))
  await reopen()
  assert.equal(view.chat.bot.id, 'a')
  assert.equal(view.chat.initialThread, null)
  await React.act(() => view.sidebar.onOrganization('another-org'))
  assert.ok(document.getElementById('onboarding'))
  await React.act(() => view.bosi.onReady('b', 'welcome'))
  assert.equal(view.chat.initialThread, 'welcome')
  await React.act(() => oldScopeChange({ botId: 'b', threadId: 'stale' }))
  assert.equal(saved.get(scope()).threadId, 'welcome', 'old account/org callbacks cannot replace the current scope')
  await React.act(() => view.sidebar.onOrganization('org'))
  assert.equal(view.chat.bot.id, 'a')
  assert.equal(view.chat.initialThread, null)
})

test('startup waits for restore and still starts normal onboarding when there is no remembered session', async (t) => {
  let finish
  const waitForRestore = new Promise((resolve) => {
    finish = resolve
  })
  const { view } = await mount(t, { restored: null, waitForRestore })
  assert.equal(view.onboardingMounts, 0)
  assert.equal(view.chat, null)
  await React.act(() => finish())
  assert.ok(document.getElementById('onboarding'))
  const initialRequests = view.listRequests
  await React.act(() => view.bosi.onReady('a', 'welcome-thread'))
  assert.equal(view.listRequests, initialRequests, 'opening an existing Bosi reuses the initial assistant list')
  assert.equal(view.chat.bot.id, 'a')
  assert.equal(view.chat.initialThread, 'welcome-thread')
})

test('a newly created Bosi is fetched once before opening its welcome thread', async (t) => {
  const bots = [{ id: 'a', name: 'A' }]
  const { view } = await mount(t, { restored: null, bots })
  const initialRequests = view.listRequests
  bots.push({ id: 'new', name: 'New' })
  await React.act(() => view.bosi.onReady('new', 'welcome'))
  assert.equal(view.listRequests, initialRequests + 1)
  assert.equal(view.chat.bot.id, 'new')
  assert.equal(view.chat.initialThread, 'welcome')
})

function delayedPages(awaitingSavedBot = false) {
  let finish
  const rest = new Promise((resolve) => {
    finish = () => resolve({ bots: defaultBots, next: null, awaitingSavedBot: false })
  })
  return {
    page: (cursor) => (cursor ? rest : { bots: defaultBots.slice(0, 1), next: 'page-2', awaitingSavedBot }),
    finish
  }
}

test('Bosi opens with the first page and keeps its thread when the rest of the sidebar arrives', async (t) => {
  const { page, finish } = delayedPages()
  const { view } = await mount(t, { page, restored: null })
  await React.act(() => view.bosi.onReady('a', 'welcome'))
  assert.equal(view.chat.bot.id, 'a')
  assert.equal(view.sidebar.bots.length, 1)
  const version = view.chat.selectionVersion
  await React.act(finish)
  assert.equal(view.sidebar.bots.length, 2)
  assert.equal(view.chat.initialThread, 'welcome')
  assert.equal(view.chat.selectionVersion, version)
})

test('a saved assistant beyond the first page is restored without opening a different chat', async (t) => {
  const { page, finish } = delayedPages(true)
  const { view } = await mount(t, { page })
  assert.equal(view.chat, null)
  assert.equal(view.bosi, null)
  assert.equal(view.sidebar.bots.length, 1)
  await React.act(finish)
  assert.equal(view.chat.bot.id, 'b')
  assert.equal(view.chat.initialThread, 'previous-thread')
})

test('a personal Bosi on a later page joins the in-flight list without loading it twice', async (t) => {
  let finishMiddle, finishLast
  const middle = new Promise((resolve) => {
    finishMiddle = () => resolve({ bots: defaultBots, next: 'last', awaitingSavedBot: false })
  })
  const last = new Promise((resolve) => {
    finishLast = () => resolve({ bots: [...defaultBots, { id: 'c', name: 'C' }], next: null, awaitingSavedBot: false })
  })
  const page = (cursor) =>
    cursor === 'last'
      ? last
      : cursor === 'middle'
        ? middle
        : { bots: defaultBots.slice(0, 1), next: 'middle', awaitingSavedBot: false }
  const { view } = await mount(t, { page, restored: null })
  await React.act(async () => {
    const opening = view.bosi.onReady('b', 'welcome')
    finishMiddle()
    await opening
  })
  assert.equal(view.listRequests, 3)
  assert.equal(view.chat.bot.id, 'b')
  assert.equal(view.chat.initialThread, 'welcome')
  assert.equal(view.sidebar.pending, true)
  await React.act(finishLast)
  assert.equal(view.sidebar.bots.length, 3)
  assert.equal(view.chat.initialThread, 'welcome')
})

test('restored delegated conversation passes its authorized Project to ChatKit without resetting the thread', async (t) => {
  const restored = {
    botId: 'b',
    threadId: 'role-thread',
    conversation: {
      assistantId: 'role',
      conversationId: 'role-conversation',
      projectId: 'project'
    }
  }
  const { view, reopen } = await mount(t, { restored })
  assert.deepEqual(view.chat.initialVoice, restored.conversation)
  assert.equal(view.chat.initialThread, 'role-thread')
  await reopen()
  assert.deepEqual(view.chat.initialVoice, restored.conversation)
  assert.equal(view.chat.initialThread, 'role-thread')
})

test('notification opens the resolved Assistant in ChatKit even when absent from the Bot catalog', async (t) => {
  const { view, saved, scope } = await mount(t)
  const previous = saved.get(scope())
  const chat = document.getElementById('chat')
  await React.act(async () =>
    assert.equal(
      await view.notifications.onWorkbench({
        target: 'project.pipelines',
        projectId: 'project',
        pipelineNodeId: 'node'
      }),
      true
    )
  )
  assert.equal(document.getElementById('chat'), chat)
  assert.equal(document.getElementById('project'), null)
  assert.equal(view.chat.bot.id, 'project-assistant')
  assert.equal(view.chat.initialWorkbench.viewKey, 'platform.project-tasks__timeline')
  assert.equal(view.chat.initialWorkbench.parameters.pipelineNodeId, 'node')
  assert.equal(view.chat.initialThread, null)
  assert.deepEqual(saved.get(scope()), previous, 'Project inspection does not replace the saved ordinary conversation')
  assert.equal(view.sidebar.selected, null)
})

test('same Assistant/Project notification refocuses Workbench without resetting its conversation', async (t) => {
  const { view } = await mount(t)
  view.openProject = async (input) => ({
    assistantId: 'b',
    projectId: 'project',
    organizationId: 'org',
    source: input,
    viewKey: 'platform.project-tasks__timeline',
    bot: { id: 'b', name: 'B' }
  })
  const version = view.chat.selectionVersion
  await React.act(() => view.chat.onRuntimeScope({ assistantId: 'b', projectId: 'project', organizationId: 'org' }))
  const target = { target: 'project.pipelines', projectId: 'project' }
  await React.act(() => view.notifications.onWorkbench(target))
  const first = view.chat.initialWorkbench.requestId
  await React.act(() => view.notifications.onWorkbench(target))
  assert.equal(view.chat.selectionVersion, version)
  assert.equal(view.chat.initialThread, 'previous-thread')
  assert.notEqual(view.chat.initialWorkbench.requestId, first)
})

test('Pipeline lifecycle notices restore the originating project chat even when its Assistant is outside the sidebar', async (t) => {
  const { view, saved, scope } = await mount(t)
  const previous = saved.get(scope())
  let target
  view.openProject = async (input) => {
    target = input
    return {
      assistantId: input.assistantId,
      organizationId: 'org',
      projectId: 'project',
      viewKey: input.viewKey,
      source: input,
      bot: { id: input.assistantId, name: 'Origin Assistant' }
    }
  }
  await React.act(() =>
    view.notifications.onOpen({
      kind: 'pipeline.event',
      source: { projectId: 'project' },
      presentation: { workbench: { organizationId: 'org' } },
      action: {
        type: 'open_conversation',
        assistantId: 'outside-sidebar',
        conversationId: 'original-conversation',
        threadId: 'original-thread'
      }
    })
  )
  assert.equal(target.assistantId, 'outside-sidebar')
  assert.equal(target.projectId, 'project')
  assert.equal(view.chat.bot.id, 'outside-sidebar')
  assert.equal(view.chat.initialThread, 'original-thread')
  assert.equal(view.chat.initialVoice.conversationId, 'original-conversation')
  assert.equal(view.chat.initialVoice.projectId, 'project')
  assert.equal(
    view.chat.authority.source,
    target,
    'ChatPanel revalidates the host and conversation when minting its session'
  )
  assert.equal(view.chat.initialWorkbench, null, 'return to the conversation, without forcing a View')
  assert.deepEqual(saved.get(scope()), previous, 'do not overwrite the ordinary saved sidebar conversation')
})

test('a rejected project save preserves the selected chat, navigation history and last session', async (t) => {
  const { view, saved, scope } = await mount(t)
  await React.act(() => view.sidebar.onSelectProject({ id: 'project', name: 'Project' }))
  const previous = saved.get(scope())
  const version = view.chat.selectionVersion
  let checks = 0
  view.project.leaveGuard.current = async () => {
    checks++
    return false
  }
  let resolutions = 0
  view.openProject = async () => {
    resolutions++
    return { assistantId: 'a', bot: defaultBots[0] }
  }
  const blocked = [
    () => view.sidebar.onSelect('a'),
    () => view.sidebar.onSelectGroup('group'),
    () => view.sidebar.bosi.onSelect(),
    () => view.sidebar.onInbox(null),
    () => view.notifications.onWorkbench({ target: 'project.pipelines', projectId: 'other' })
  ]
  for (const navigate of blocked) {
    await React.act(navigate)
    assert.equal(view.project.active, true)
    assert.equal(view.sidebar.selectedGroup, null)
    assert.equal(view.sidebar.selected, 'b')
    assert.equal(view.chat.selectionVersion, version)
    assert.equal(saved.get(scope()), previous)
    assert.equal(document.getElementById('onboarding'), null)
  }
  assert.equal(checks, blocked.length)
  assert.equal(resolutions, 0)
  view.project.leaveGuard.current = null
  await React.act(() => view.sidebar.onNavigate(-1))
  assert.equal(view.sidebar.canGoBack, false)
})

test('the inbox waits for one leave check before replacing the project', async (t) => {
  const { view } = await mount(t)
  await React.act(() => view.sidebar.onSelectProject({ id: 'project', name: 'Project' }))
  const save = Promise.withResolvers()
  let checks = 0
  view.project.leaveGuard.current = () => {
    checks++
    return save.promise
  }
  let pending
  await React.act(async () => {
    pending = view.sidebar.onInbox(null)
  })
  assert.equal(view.project.active, true)
  await React.act(async () => {
    save.resolve(true)
    await pending
  })
  assert.equal(checks, 1)
  assert.equal(view.project.active, false)
})

test('selection waits for a successful save and ignores a late result after reopening the project', async (t) => {
  const { view, saved, scope } = await mount(t)
  const project = { id: 'project', name: 'Project' }
  await React.act(() => view.sidebar.onSelectProject(project))
  const select = async () => {
    const save = Promise.withResolvers()
    view.project.leaveGuard.current = () => save.promise
    let selection
    await React.act(async () => {
      selection = view.sidebar.onSelect('a')
    })
    assert.equal(view.project.active, true)
    assert.equal(view.sidebar.selected, 'b')
    assert.equal(saved.get(scope()).botId, 'b')
    return () =>
      React.act(async () => {
        save.resolve(true)
        await selection
      })
  }
  const finishStale = await select()
  await React.act(() => view.sidebar.onSelectProject(project))
  await finishStale()
  assert.equal(view.project.active, true)
  const finishCurrent = await select()
  await finishCurrent()
  assert.equal(view.project.active, false)
  assert.equal(view.sidebar.selected, 'a')
  assert.equal(saved.get(scope()).botId, 'a')
})

test('a late notification navigation cannot replace a newer user selection', async (t) => {
  const { view } = await mount(t)
  let resolve, pending
  view.openProject = () =>
    new Promise((done) => {
      resolve = done
    })
  await React.act(() => {
    pending = view.notifications.onWorkbench({ target: 'project.pipelines', projectId: 'project' })
  })
  await React.act(() => view.sidebar.onSelect('a'))
  await React.act(async () => {
    resolve({})
    assert.equal(await pending, false)
  })
  assert.equal(view.chat.bot.id, 'a')
  assert.equal(view.chat.initialWorkbench, null)
})

test('a late project entry cannot survive an account scope change', async (t) => {
  const { view } = await mount(t)
  let resolve, pending
  view.openProject = () =>
    new Promise((done) => {
      resolve = done
    })
  await React.act(() => {
    pending = view.notifications.onWorkbench({ target: 'project.pipelines', projectId: 'project' })
  })
  await React.act(() => view.sidebar.onOrganization('other'))
  await React.act(async () => {
    resolve({})
    assert.equal(await pending, false)
  })
  assert.equal(view.chat.initialWorkbench, null)
})

for (const organizationId of [null, 'other'])
  test(`notification retains explicit scope ${organizationId}`, async (t) => {
    const { view } = await mount(t)
    await React.act(() =>
      view.notifications.onWorkbench({ target: 'project.pipelines', projectId: 'project', organizationId })
    )
    assert.equal(view.chat.initialWorkbench.organizationId, organizationId)
    assert.equal(view.chat.initialWorkbench.source.organizationId, organizationId)
  })

for (const projectId of [null, 'project'])
  test(`generic notification View preserves selection and parameters with project ${projectId}`, async (t) => {
    const { view, saved, scope } = await mount(t)
    const previous = saved.get(scope())
    view.openProject = async (input) => ({
      assistantId: 'b',
      projectId,
      organizationId: 'org',
      source: input,
      viewKey: input.viewKey,
      selectionId: input.selectionId,
      parameters: input.parameters,
      bot: { id: 'b', name: 'B' }
    })
    await React.act(() => view.chat.onRuntimeScope({ assistantId: 'b', projectId, organizationId: 'org' }))
    const version = view.chat.selectionVersion
    const thread = view.chat.initialThread
    const input = {
      target: 'workbench.view',
      assistantId: 'b',
      organizationId: 'org',
      projectId,
      viewKey: 'orders__review',
      selectionId: 'item',
      parameters: { tab: 'evidence' }
    }
    await React.act(() => view.notifications.onWorkbench(input))
    assert.equal(view.chat.initialWorkbench.selectionId, 'item')
    assert.deepEqual(view.chat.initialWorkbench.parameters, { tab: 'evidence' })
    await React.act(() =>
      view.notifications.onWorkbench({ ...input, viewKey: 'audit__timeline', selectionId: 'receipt' })
    )
    assert.equal(view.chat.initialWorkbench.viewKey, 'audit__timeline')
    assert.equal(view.chat.initialWorkbench.selectionId, 'receipt')
    assert.equal(view.chat.selectionVersion, version)
    assert.equal(view.chat.initialThread, thread)
    assert.deepEqual(saved.get(scope()), previous)
  })

test('execution navigation restores the source thread and pipeline, forwards to the same delegated thread, and branches', async (t) => {
  const { view } = await mount(t)
  view.listWorkspaces = () => [{ id: 'b', name: 'Orders', canWrite: true }]
  await React.act(() => view.sidebar.retryWorkspaces())
  await React.act(() => view.sidebar.onWorkspace('b'))
  const source = { botId: 'b', threadId: 'previous-thread' }
  const destination = {
    botId: 'b',
    threadId: 'engineering-thread',
    conversation: {
      assistantId: 'a',
      conversationId: 'engineering-conversation',
      projectId: 'project'
    }
  }
  const pipeline = {
    assistantId: 'b',
    organizationId: 'org',
    projectId: 'project',
    viewKey: 'platform.project-tasks__timeline',
    parameters: {
      initialTab: 'pipeline',
      pipelineInstanceId: 'instance',
      pipelineRoundId: 'round-1',
      pipelineNodeId: 'engineering',
      pipelineReturn: 'canvas',
      pipelineScale: 0.75,
      scrollLeft: 150
    },
    restoreLayout: true
  }
  await React.act(() => {
    view.chat.onNavigateSession(source, destination, pipeline)
    view.chat.onSessionChange(destination)
  })
  assert.equal(view.sidebar.workspaceId, '')
  assert.equal(view.sidebar.selected, 'a')
  assert.equal(view.sidebar.canGoBack, true)
  await React.act(() => view.sidebar.onNavigate(-1))
  assert.equal(view.sidebar.workspaceId, 'b')
  assert.equal(view.sidebar.selected, 'b')
  assert.equal(view.chat.initialThread, source.threadId)
  const visitId = view.chat.initialWorkbench.requestId
  assert.deepEqual({ ...view.chat.initialWorkbench.parameters }, { ...pipeline.parameters, historyVisit: visitId })
  await React.act(() => view.chat.onHistoryUpdate(visitId, { pipelineScale: 0.85, scrollLeft: 240 }))
  assert.equal(view.sidebar.canGoForward, true)
  assert.equal(view.chat.initialWorkbench.restoreLayout, true)
  assert.equal(view.sidebar.canGoBack, false)
  await React.act(() => view.sidebar.onNavigate(1))
  assert.equal(view.sidebar.selected, 'a')
  assert.equal(view.chat.initialThread, destination.threadId)
  assert.deepEqual(view.chat.initialVoice, destination.conversation)
  assert.equal(view.chat.initialWorkbench, null)
  await React.act(() => view.sidebar.onNavigate(-1))
  assert.equal(view.chat.initialWorkbench.parameters.pipelineScale, 0.85)
  assert.equal(view.chat.initialWorkbench.parameters.scrollLeft, 240)
  await React.act(() => view.chat.onHistoryUpdate(visitId, { scrollLeft: 0 }))
  await React.act(() => view.sidebar.onSelect('a', 'another-thread'))
  assert.equal(view.sidebar.canGoForward, false)
  await React.act(() => view.sidebar.onOrganization('other-org'))
  assert.equal(view.sidebar.canGoBack, false)
})

test('an unfinished Bosi remains reachable after restoring another assistant and reopening', async (t) => {
  const { view, saved, scope, reopen } = await mount(t)
  assert.equal(view.chat.bot.id, 'b')
  assert.equal(view.sidebar.bosi.bot, null)
  assert.equal(view.sidebar.bosi.initialized, false)
  await React.act(() => view.sidebar.bosi.onSelect())
  assert.ok(document.getElementById('onboarding'))
  assert.equal(document.getElementById('chat'), null)
  assert.equal(view.sidebar.bosi.selected, true)
  assert.equal(view.sidebar.selected, null, 'the setup entry is the only selected row')
  assert.equal(saved.get(scope()).botId, 'b', 'a navigation entry must not be saved as a Bot')
  await React.act(() => view.sidebar.onSelect('a'))
  await reopen()
  assert.equal(view.chat.bot.id, 'a')
  await React.act(() => view.sidebar.bosi.onSelect())
  assert.ok(document.getElementById('onboarding'))
})

test('an assistant ID does not complete Bosi setup; completion replaces the entry with that assistant', async (t) => {
  const setup = { assistantId: 'a', progress: { phase: 'welcome_failed', threadId: 'welcome' } }
  const { view } = await mount(t, { bosiSetup: setup })
  assert.equal(view.sidebar.bosi.bot.id, 'a')
  assert.equal(view.sidebar.bosi.initialized, false)
  await React.act(() => view.sidebar.bosi.onSelect())
  assert.ok(document.getElementById('onboarding'))
  await React.act(() => view.bosi.onSetup({ ...setup, progress: { phase: 'ready', threadId: 'welcome' } }))
  await React.act(() => view.bosi.onReady('a', 'welcome'))
  assert.equal(view.sidebar.bosi.bot.id, 'a')
  assert.equal(view.sidebar.bosi.initialized, true)
  assert.equal(view.chat.bot.id, 'a')
  assert.equal(view.chat.initialThread, 'welcome')
})

test('Bosi lookup failures retain the entry and stale organization responses cannot replace it', async (t) => {
  let resolveOld
  const { view } = await mount(t, {
    bosiSetup: (org) =>
      org === 'org'
        ? new Promise((resolve) => {
            resolveOld = resolve
          })
        : Promise.reject(new Error('Binding unavailable'))
  })
  await React.act(() => view.sidebar.onOrganization('another-org'))
  await React.act(() => resolveOld({ assistantId: 'a', progress: null }))
  assert.equal(view.sidebar.bosi.bot, null)
  assert.equal(view.sidebar.bosi.initialized, false)
  await React.act(() => view.sidebar.onSelect('b'))
  await React.act(() => view.sidebar.bosi.onSelect())
  assert.ok(document.getElementById('onboarding'))
  assert.equal(view.bosi.organizationId, 'another-org')
})

test('opening Bosi leaves workspace filtering and group navigation without saving a fake session', async (t) => {
  const { view, saved, scope } = await mount(t)
  view.listWorkspaces = () => [{ id: 'b', name: 'Engineering', canWrite: true }]
  await React.act(() => view.sidebar.retryWorkspaces())
  await React.act(() => view.sidebar.onWorkspace('b'))
  await React.act(() => view.sidebar.onSelectGroup('group'))
  await React.act(() => view.sidebar.bosi.onSelect())
  assert.equal(view.sidebar.workspaceId, '')
  assert.equal(view.sidebar.selectedGroup, null)
  assert.ok(document.getElementById('onboarding'))
  assert.equal(saved.get(scope()).botId, 'b')
})

test('group navigation keeps the expert workspace and follows history, notifications and Dock targets', async (t) => {
  const { view } = await mount(t)
  view.listWorkspaces = () => [{ id: 'b', name: 'Engineering', canWrite: true }]
  view.groups = [{ purpose: 'group', id: 'meeting' }]
  await React.act(async () => view.sidebar.retryWorkspaces())
  await React.act(async () => view.sidebar.onWorkspace('b'))
  await React.act(async () => view.sidebar.onSelect('b', 'in-b'))
  assert.equal(view.sidebar.navigationTab, 'experts')
  await React.act(async () =>
    view.notifications.onOpen({
      kind: 'agent.completed',
      action: { type: 'open_conversation', conversationId: 'meeting', assistantId: 'a', threadId: 'shared' }
    })
  )
  assert.equal(view.sidebar.navigationTab, 'groups')
  assert.equal(view.chat.groupId, 'meeting')
  assert.equal(view.sidebar.workspaceId, 'b')
  await React.act(async () => view.sidebar.onRefresh())
  assert.equal(view.chat.groupId, 'meeting')
  await React.act(async () => view.sidebar.onNavigate(-1))
  assert.equal(view.sidebar.navigationTab, 'experts')
  assert.equal(view.chat.groupId, null)
  assert.equal(view.chat.initialThread, 'in-b')
  await React.act(async () => view.sidebar.onNavigate(1))
  assert.equal(view.sidebar.navigationTab, 'groups')
  assert.equal(view.chat.groupId, 'meeting')
  await React.act(async () => view.sidebar.onNavigationTab('projects'))
  const revision = view.sidebar.groupRevision
  await React.act(async () => view.dockNavigate({ kind: 'group', id: 'meeting' }))
  assert.equal(view.sidebar.navigationTab, 'groups')
  assert.ok(view.sidebar.groupRevision > revision)
  assert.equal(view.sidebar.workspaceId, 'b')
  await React.act(async () => view.sidebar.onCreateGroup())
  assert.equal(view.sidebar.workspaceId, 'b')
  await React.act(async () => view.createGroup.onCreated('new-group'))
  assert.equal(view.chat.groupId, 'new-group')
  assert.equal(view.sidebar.navigationTab, 'groups')
  assert.equal(view.sidebar.workspaceId, 'b')
  await React.act(async () => view.sidebar.onOrganization('next'))
  assert.equal(view.sidebar.navigationTab, 'experts')
  assert.equal(view.sidebar.selectedGroup, null)
})

test('reopening restores the workspace, expert and thread independently of the sidebar tab', async (t) => {
  const { view, reopen } = await mount(t)
  view.listWorkspaces = () => [{ id: 'a', name: 'Sales' }]
  await React.act(async () => view.sidebar.retryWorkspaces())
  await React.act(async () => view.sidebar.onWorkspace('a'))
  await React.act(async () => view.sidebar.onSelect('a', 'chosen'))
  await React.act(async () => view.sidebar.onNavigationTab('projects'))
  await reopen()
  assert.equal(view.sidebar.navigationTab, 'projects')
  assert.equal(view.sidebar.workspaceId, 'a')
  assert.deepEqual(
    view.sidebar.bots.map((item) => item.id),
    ['a']
  )
  assert.equal(view.chat.bot.id, 'a')
  assert.equal(view.chat.initialThread, 'chosen')
  await React.act(async () => view.sidebar.onOrganization('other'))
  assert.equal(view.sidebar.workspaceId, '')
  assert.equal(view.sidebar.navigationTab, 'experts')
  await React.act(async () => view.sidebar.onOrganization('org'))
  assert.equal(view.sidebar.workspaceId, 'a')
  assert.equal(view.chat.initialThread, 'chosen')
  view.listWorkspaces = () => []
  await reopen()
  assert.equal(view.sidebar.workspaceId, '')
  assert.equal(view.chat.initialThread, 'chosen')
})

test('a restored group waits for membership, keeps the workspace and falls back if access is lost', async (t) => {
  const { view, scope, locations, reopen } = await mount(t)
  view.listWorkspaces = () => [{ id: 'b', name: 'Engineering' }]
  view.groups = [{ id: 'meeting', purpose: 'group' }]
  await React.act(async () => view.sidebar.retryWorkspaces())
  await React.act(async () => view.sidebar.onWorkspace('b'))
  await React.act(async () => view.sidebar.onSelectGroup('meeting'))
  await reopen()
  assert.equal(view.sidebar.selectedGroup, 'meeting')
  assert.equal(view.sidebar.navigationTab, 'groups')
  assert.equal(view.sidebar.workspaceId, 'b')
  assert.equal(view.chat.groupId, 'meeting')
  view.waitingForGroups = true
  await reopen()
  assert.equal(view.sidebar.selectedGroup, null)
  assert.equal(locations.get(scope()).groupId, 'meeting')
  view.waitingForGroups = false
  await React.act(async () => view.sidebar.onSelect('b', 'newer'))
  assert.equal(view.sidebar.selectedGroup, null)
  assert.equal(view.chat.initialThread, 'newer')
  await React.act(async () => view.sidebar.onSelectGroup('meeting'))
  view.groups = []
  await reopen()
  assert.equal(view.sidebar.selectedGroup, null)
  assert.equal(view.chat.initialThread, 'newer')
  assert.equal(locations.get(scope()).groupId, undefined)
})

const projectTab = (label) =>
  React.act(async () => [...document.querySelectorAll('[role=tab]')].find((tab) => tab.textContent === label).click())
async function readyProjectView(key) {
  const frame = [...document.querySelectorAll('iframe')].find((item) => item.src.endsWith(key))
  assert.ok(frame, key)
  const sent = []
  frame.contentWindow.postMessage = (data) => sent.push(data)
  const send = (data) =>
    React.act(async () => {
      window.dispatchEvent(
        new window.MessageEvent('message', {
          source: frame.contentWindow,
          data: { channel: 'xpertai.remote_component', protocolVersion: 1, ...data }
        })
      )
    })
  await send({ type: 'ready' })
  const init = sent.find((item) => item.type === 'init')
  return {
    tab: init.viewState?.initialTab,
    save: (initialTab) =>
      send({ type: 'saveViewState', instanceId: init.instanceId, state: { initialTab, draft: 'not persisted' } })
  }
}

test('reopening a project restores its tab and only the selected nested task and configuration tabs', async (t) => {
  const { view, locations, scope, reopen } = await mount(t)
  const projects = [
    { id: 'p', name: 'First' },
    { id: 'q', name: 'Second' }
  ]
  await React.act(async () => view.sidebar.onNavigationTab('projects'))
  await React.act(async () => view.sidebar.onSelectProject(projects[0]))
  await projectTab('Tasks')
  const tasks = await readyProjectView('platform.project-tasks__timeline')
  await tasks.save('board')
  await projectTab('Configuration')
  const settings = await readyProjectView('platform.project-configuration__configuration')
  await settings.save('members')
  await tasks.save('pipeline')
  assert.deepEqual(locations.get(scope()).projects, [{ id: 'p', tab: 'settings', tasks: 'board', settings: 'members' }])
  await React.act(async () => view.sidebar.onSelectProject(projects[1]))
  await projectTab('Tasks')
  const other = await readyProjectView('platform.project-tasks__timeline')
  assert.equal(other.tab, undefined)
  await other.save('gantt')
  await reopen()
  assert.equal(view.sidebar.selectedProject, undefined)
  await React.act(async () => view.sidebar.onProjectDirectory(projects))
  assert.equal(view.sidebar.selectedProject, 'q')
  assert.equal((await readyProjectView('platform.project-tasks__timeline')).tab, 'gantt')
  await React.act(async () => view.sidebar.onSelectProject(projects[0]))
  assert.equal((await readyProjectView('platform.project-configuration__configuration')).tab, 'members')
  await projectTab('Tasks')
  assert.equal((await readyProjectView('platform.project-tasks__timeline')).tab, 'board')
  await React.act(async () => view.sidebar.onNavigationTab('experts'))
  await reopen()
  await React.act(async () => view.sidebar.onProjectDirectory(projects))
  assert.equal(view.sidebar.navigationTab, 'experts')
  assert.equal(view.sidebar.selectedProject, 'p')
  assert.equal((await readyProjectView('platform.project-tasks__timeline')).tab, 'board')
})

test('late or inaccessible directory entries cannot replace a newer selection', async (t) => {
  const { view, locations, scope, reopen } = await mount(t)
  const project = { id: 'project', name: 'Example' }
  await React.act(async () => view.sidebar.onSelectProject(project))
  await reopen()
  const delayed = view.sidebar.onProjectDirectory
  await React.act(async () => view.sidebar.onSelect('a', 'newer'))
  await React.act(async () => delayed([project]))
  assert.equal(view.sidebar.selectedProject, undefined)
  assert.equal(view.chat.initialThread, 'newer')
  await React.act(async () => view.sidebar.onSelectProject(project))
  await reopen()
  await React.act(async () => view.sidebar.onProjectDirectory([]))
  assert.equal(view.sidebar.selectedProject, undefined)
  assert.equal(locations.get(scope()).project, undefined)
  assert.equal(view.chat.initialThread, 'newer')
})

test('project conversations recover a host-authorized thread independently of the expert sidebar', async (t) => {
  const { view, reopen } = await mount(t)
  const project = { id: 'project', name: 'Example' }
  await React.act(async () => view.sidebar.onSelectProject(project))
  await React.act(async () => view.project.expert('engineer'))
  await React.act(async () => view.project.trackThread('new-thread'))
  view.conversations = [{ id: 'conversation', xpertId: 'engineer', threadId: 'new-thread' }]
  await reopen()
  await React.act(async () => view.sidebar.onProjectDirectory([project]))
  assert.equal(view.project.current.chat, true)
  assert.equal(view.project.current.conversationId, 'conversation')
  assert.equal(view.project.current.threadId, 'new-thread')
  view.conversations[0].threadId = 'authorized'
  await reopen()
  await React.act(async () => view.sidebar.onProjectDirectory([project]))
  assert.equal(view.project.current.threadId, 'authorized')
  await React.act(async () => view.project.page())
  await React.act(async () => view.project.leave())
  await reopen()
  assert.equal(view.sidebar.onProjectDirectory, undefined)
  assert.equal(view.chat.bot.id, 'b')
  assert.equal(view.chat.initialThread, 'previous-thread')
})
