// Keep real renderer dependencies together; replace only presentation and host I/O.
const assert = require('node:assert/strict')
const { readFileSync, existsSync } = require('node:fs')
const { join, dirname, posix } = require('node:path')
const { createRequire } = require('node:module')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const React = require('react')
const { JSDOM } = require('jsdom')
const { library } = require('../fixtures/discovery-catalog.cjs')
const { createCatalogCache, isCatalogDataKind } = require('../../src/catalog/catalog-cache.ts')
const { subscribeAppActivation } = require('../../src/app-activation.ts')
const { catalogBusinessAreas, matchesBusinessArea } = require('../../src/catalog/business-area-filter.ts')
const sourceRoot = join(__dirname, '../../src')
// Match Vite's React deduplication instead of resolving Radix's nested peer copy in Node.
const uiRequire = createRequire(join(__dirname, '../../../../packages/shadcn-ui/package.json'))
const radixRequire = createRequire(uiRequire.resolve('radix-ui'))
const viteRequire = createRequire(require.resolve('vite/package.json'))
const tabsCode = viteRequire('esbuild').buildSync({
  entryPoints: [radixRequire.resolve('@radix-ui/react-tabs')],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['react', 'react-dom', 'react/jsx-runtime']
}).outputFiles[0].text

// Exercise the actual catalog components and Radix tab lifecycle; replace only presentation and host I/O.
async function mountCatalog(t, handler, onUse = async () => {}, remoteView, editor) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  const activations = new Set()
  dom.window.xpertDesktop = {
    onWindowActivated: (listener) => {
      activations.add(listener)
      return () => activations.delete(listener)
    }
  }
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'Node',
    'MutationObserver',
    'CustomEvent',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT'
  ]
  const previous = Object.fromEntries(keys.map((key) => [key, Object.getOwnPropertyDescriptor(global, key)]))
  for (const key of keys)
    Object.defineProperty(global, key, {
      configurable: true,
      writable: true,
      value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key]
    })
  let root
  t.after(async () => {
    if (root) await React.act(async () => root.unmount())
    dom.window.close()
    for (const key of keys) {
      if (previous[key]) Object.defineProperty(global, key, previous[key])
      else delete global[key]
    }
  })
  const tabsModule = { exports: {} }
  new Function('require', 'module', 'exports', tabsCode)(require, tabsModule, tabsModule.exports)
  const Tabs = tabsModule.exports
  const e = React.createElement
  const element =
    (tag) =>
    ({
      children,
      asChild,
      variant,
      size,
      open,
      onOpenChange,
      showCloseButton,
      onEscapeKeyDown,
      onInteractOutside,
      openDelay,
      closeDelay,
      collisionPadding,
      side,
      align,
      ...props
    }) =>
      asChild ? children : e(tag, props, children)
  const ui = {
    Button: ({ type = 'button', ...props }) => element('button')({ type, ...props }),
    Input: element('input'),
    Label: element('label'),
    DropdownMenu: ({ children }) => e(React.Fragment, {}, children),
    DropdownMenuTrigger: ({ children }) => children,
    DropdownMenuContent: element('div'),
    DropdownMenuItem: ({ children, onSelect }) => e('button', { onClick: onSelect }, children),
    Textarea: element('textarea'),
    Switch: (props) => ui.Checkbox(props),
    Checkbox: ({ checked, onCheckedChange, ...props }) =>
      e('input', { ...props, type: 'checkbox', checked, onChange: (event) => onCheckedChange(event.target.checked) }),
    Select: ({ children, value, onValueChange, disabled }) => {
      const trigger = React.Children.toArray(children).find((child) => child.type === ui.SelectTrigger)
      return e(
        'select',
        {
          id: trigger?.props.id,
          'aria-label': trigger?.props['aria-label'],
          value,
          disabled,
          onChange: (event) => onValueChange(event.target.value)
        },
        e('option', { value: '' }, 'Select'),
        children
      )
    },
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }) => e(React.Fragment, {}, children),
    SelectItem: ({ children, value }) => e('option', { value }, children),
    Dialog: element('section'),
    DialogContent: element('div'),
    DialogHeader: element('header'),
    DialogTitle: element('h1'),
    DialogDescription: element('p'),
    Tabs: Tabs.Root,
    TabsHeader: element('div'),
    TabsList: ({ variant, ...props }) => e(Tabs.List, props),
    TabsTrigger: Tabs.Trigger,
    TabsContent: Tabs.Content,
    HoverCard: element('div'),
    HoverCardTrigger: element('span'),
    HoverCardContent: () => null
  }
  const calls = []
  const host = {
    HostError: class HostError extends Error {},
    openWorkspace() {},
    uploadOrganizationPluginZip: (organizationId, file) =>
      host.invoke('installOrganizationPluginZip', { organizationId, file }),
    invoke: async (method, input) => {
      calls.push({ method, input })
      return handler(method, input)
    }
  }
  const modules = new Map()
  let locale = 'en'
  function renderer(file) {
    if (modules.has(file)) return modules.get(file)
    const exports = {}
    modules.set(file, exports)
    const imports = {
      './host': host,
      './i18n': { t: (key) => key, getLocale: () => locale, useLocale: () => locale },
      '@xpert-ai/template-installation-client': require('./template-installation.cjs'),
      './app-activation': { subscribeAppActivation },
      '@xpert-ai/contracts': require('@xpert-ai/contracts'),
      '@xpert-ai/shadcn-ui': ui,
      '@/icons/hugeicons': Object.fromEntries(
        [
          'ArrowLeft',
          'ArrowUpRight',
          'LoaderCircle',
          'Plus',
          'RefreshCw',
          'Search',
          'X',
          'Check',
          'ExternalLink',
          'ChevronDown',
          'FileArchive',
          'GitBranch',
          'Info'
        ].map((name) => [name, () => null])
      ),
      './avatar': { BotAvatar: () => null, PluginAvatar: () => null },
      './catalog/CatalogAvatar': { CatalogAvatar: () => null },
      './catalog/catalog-cache': { createCatalogCache, isCatalogDataKind },
      './catalog/template-source': require('../../src/catalog/template-source.ts'),
      './catalog/business-area-filter': { catalogBusinessAreas, matchesBusinessArea },
      './catalog/blank-assistant': {
        blankAssistant: () => ({ id: 'blank', kind: 'templates', name: '', categories: [], tags: [] })
      },
      './catalog/ApplicationView': { ApplicationView: remoteView ?? (() => null) },
      '../profile/RemoteProfileView': {
        RemoteProfileView: (props) => {
          editor.frame = props
          return null
        }
      },
      '../WorkspaceConnectors': { WorkspaceConnectors: () => null },
      '../CatalogCombobox': { CatalogCombobox: (props) => imports['./CatalogCombobox'].CatalogCombobox(props) },
      './CatalogCombobox': {
        CatalogCombobox: ({ items, value, label, onChange, disabled }) =>
          e(
            'select',
            { 'aria-label': label, value, disabled, onChange: (event) => onChange(event.target.value) },
            items.map((item) => e('option', { key: item.id, value: item.id }, item.name))
          )
      },
      './catalog/ModelCascader': {
        ModelCascader: ({ id, label, models, value, onChange, disabled }) =>
          e(
            'select',
            { id, 'aria-label': label, value, disabled, onChange: (event) => onChange(event.target.value) },
            e('option', { value: '' }, 'Select a model'),
            models.map((model) => e('option', { key: model.id, value: model.id }, model.label))
          )
      },
      './ModelCascader': { ModelCascader: (props) => imports['./catalog/ModelCascader'].ModelCascader(props) },
      './ModelSelect': { ModelSelect: () => null },
      './PluginInstallDialog': { PluginInstallDialog: () => null }
    }
    const code = ts.transpileModule(readFileSync(join(sourceRoot, file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
    }).outputText
    runInNewContext(code, {
      exports,
      window: dom.window,
      FormData: dom.window.FormData,
      Error,
      crypto: global.crypto,
      require(id) {
        if (Object.hasOwn(imports, id)) return imports[id]
        if (id === '../electron/plugin-archive.mjs') return require('../../electron/plugin-archive.mjs')
        if (id === '../../electron/i18n/index.mjs') return require('../../electron/i18n/index.mjs')
        if (id === '../host') return host
        if (id === '../i18n') return imports['./i18n']
        if (['../../electron/workbench-platform.mjs', '../electron/workbench-platform.mjs'].includes(id))
          return { platformCommandUrl: () => 'http://localhost/connectors' }
        if (['react', 'react/jsx-runtime'].includes(id)) return require(id)
        // Source-local imports follow the component graph without a per-component allowlist.
        // Host APIs and external packages above remain explicit test boundaries.
        if (id.startsWith('.')) {
          const local = posix.normalize(posix.join(dirname(file), id))
          if (!local.startsWith('../')) {
            const target = [local, `${local}.ts`, `${local}.tsx`].find(
              (candidate) => /\.tsx?$/.test(candidate) && existsSync(join(sourceRoot, candidate))
            )
            if (target) return renderer(target)
          }
        }
        throw new Error(`Unexpected import: ${id}`)
      }
    })
    return exports
  }
  const { CatalogDialog } = renderer('CatalogDialog.tsx')
  const View = editor && renderer('catalog/ApplicationView.tsx').ApplicationView
  const noop = () => {}
  root = require('react-dom/client').createRoot(document.getElementById('root'))
  const show = (key, workspace, workspaceError = '') =>
    root.render(
      e(
        React.StrictMode,
        {},
        editor
          ? e(View, {
              key,
              mode: editor.mode ?? 'discover',
              installationScope: key,
              organizationId: key,
              webUrl: 'http://localhost',
              onUse,
              onModels: noop,
              onBusy: noop,
              onChanged: editor.onChanged ?? noop
            })
          : e(CatalogDialog, {
              key,
              installationScope: key,
              organizationId: key,
              organization: key,
              workspace,
              workspaces: library.workspaces,
              onTemplateCreated() {},
              workspaceError,
              retryWorkspaces() {},
              onWorkspace: (id) =>
                show(
                  key,
                  library.workspaces.find((item) => item.id === id)
                ),
              webUrl: 'http://localhost',
              onClose() {},
              onUse
            })
      )
    )
  const render = (key, workspace = library.workspaces[0], error = '') =>
    React.act(async () => show(key, workspace, error))
  const click = async (name) => {
    const button = Array.from(document.querySelectorAll('button')).find(
      (item) =>
        !item.closest('[hidden]') && (item.getAttribute('aria-label') === name || item.textContent.trim() === name)
    )
    assert.ok(button, `Missing button: ${name}`)
    await React.act(async () => {
      button.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }))
      button.click()
    })
  }
  await render('organization-one')
  return {
    calls,
    click,
    render,
    setLocale: async (value) => {
      locale = value
      await render('organization-one')
    },
    dom,
    activate: () => React.act(async () => activations.forEach((listener) => listener())),
    count: (method, input) =>
      calls.filter((call) => call.method === method && (input === undefined || call.input === input)).length
  }
}

async function mountApplicationView(t, handler, options = {}) {
  const host = { ...options }
  const view = await mountCatalog(t, handler, options.onUse, undefined, host)
  return Object.assign(view, { frame: () => host.frame })
}
module.exports = { mountCatalog, mountApplicationView }
