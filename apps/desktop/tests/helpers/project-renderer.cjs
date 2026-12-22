const { readFileSync, existsSync } = require('node:fs')
const { join, posix } = require('node:path')
const { createRequire } = require('node:module')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const React = require('react')

// Use Desktop's React for cmdk, just as Vite deduplicates the shared UI package's peers.
function loadCommand(globals) {
  const uiRequire = createRequire(join(__dirname, '../../../../packages/shadcn-ui/package.json'))
  const viteRequire = createRequire(require.resolve('vite/package.json'))
  const code = viteRequire('esbuild').buildSync({
    entryPoints: [uiRequire.resolve('cmdk')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom', 'react/jsx-runtime']
  }).outputFiles[0].text
  const command = { exports: {} }
  runInNewContext(code, {
    require,
    module: command,
    exports: command.exports,
    window: global.window,
    document: global.document,
    CustomEvent: global.window.CustomEvent,
    ...globals
  })
  return command.exports
}

// Load the real Project component graph; substitute only visual primitives, ChatKit and host I/O.
function projectRenderer(
  name,
  {
    host,
    i18n = { t: (key) => key, getLocale: () => 'en', useLocale: () => 'en' },
    globals = {},
    modules: externals = {},
    ChatPanel = () => null
  }
) {
  const modules = new Map()
  const e = React.createElement
  const TabsContext = React.createContext(null)
  const MenuContext = React.createContext(null)
  const RadioContext = React.createContext(null)
  const SelectContext = React.createContext(null)
  const PopoverContext = React.createContext(null)
  const HoverContext = React.createContext(null)
  const element =
    (tag) =>
    ({ children, variant, size, forceMount, ...props }) =>
      e(tag, props, children)
  const schemaForm = '../../../../packages/shadcn-ui/src/components/schema-form/index'
  const ui = {
    get SchemaForm() {
      return load(schemaForm).SchemaForm
    },
    get resolveSchemaForm() {
      return load(schemaForm).resolveSchemaForm
    },
    HoverCard: ({ open, onOpenChange, children }) =>
      e(HoverContext.Provider, { value: { open, onOpenChange } }, children),
    HoverCardTrigger: ({ children, asChild, onClick, ...props }) => {
      const hover = React.useContext(HoverContext)
      return React.cloneElement(children, {
        ...props,
        onPointerEnter: () => hover.onOpenChange(true),
        onPointerLeave: () => hover.onOpenChange(false),
        onFocus: () => hover.onOpenChange(true),
        onBlur: () => hover.onOpenChange(false),
        onClick: (event) => {
          children.props.onClick?.(event)
          onClick?.(event)
        }
      })
    },
    HoverCardContent: ({ children, side, align, sideOffset, collisionPadding, ...props }) =>
      React.useContext(HoverContext).open
        ? require('react-dom').createPortal(e('div', props, children), document.body)
        : null,

    cn: (...parts) => parts.filter(Boolean).join(' '),
    Checkbox: ({ checked, onCheckedChange, ...props }) =>
      e('button', {
        ...props,
        type: 'button',
        role: 'checkbox',
        'aria-checked': checked,
        onClick: () => onCheckedChange(!checked)
      }),
    RadioGroup: ({ value, onValueChange, orientation, children, ...props }) =>
      e(
        RadioContext.Provider,
        { value: { value, onValueChange } },
        e('div', { ...props, role: 'radiogroup', 'aria-orientation': orientation }, children)
      ),
    RadioGroupItem: ({ value, ...props }) => {
      const radio = React.useContext(RadioContext)
      return e('button', {
        ...props,
        type: 'button',
        role: 'radio',
        value,
        'aria-checked': value === radio.value,
        onClick: () => radio.onValueChange(value)
      })
    },
    Button: element('button'),
    Input: element('input'),
    Textarea: element('textarea'),
    Popover: ({ open, onOpenChange, children }) =>
      e(PopoverContext.Provider, { value: { open, onOpenChange } }, children),
    PopoverTrigger: ({ children }) => {
      const popover = React.useContext(PopoverContext)
      return React.cloneElement(children, {
        'aria-expanded': popover.open,
        onClick: () => popover.onOpenChange(!popover.open)
      })
    },
    PopoverContent: ({
      children,
      align,
      side,
      sideOffset,
      collisionPadding,
      forceMount,
      onEscapeKeyDown,
      ...props
    }) => {
      const { open } = React.useContext(PopoverContext)
      return open || forceMount
        ? require('react-dom').createPortal(
            e('div', { role: 'dialog', 'data-state': open ? 'open' : 'closed', ...props }, children),
            document.body
          )
        : null
    },
    Label: element('label'),
    Dialog: ({ open, children }) => (open ? e('div', { role: 'dialog' }, children) : null),
    Switch: ({ checked, onCheckedChange, ...props }) =>
      e('button', {
        ...props,
        role: 'switch',
        type: 'button',
        'aria-checked': checked,
        onClick: () => onCheckedChange(!checked)
      }),
    DialogContent: ({ children, onInteractOutside, onEscapeKeyDown, showCloseButton, ...props }) =>
      e('div', props, children),
    DialogHeader: element('header'),
    DialogTitle: element('h2'),
    DialogDescription: element('p'),
    DropdownMenu: ({ children }) => {
      const [open, setOpen] = React.useState(false)
      return e(MenuContext.Provider, { value: { open, setOpen } }, children)
    },
    DropdownMenuTrigger: ({ children }) => {
      const menu = React.useContext(MenuContext)
      return React.cloneElement(children, { onClick: () => menu.setOpen(!menu.open) })
    },
    DropdownMenuContent: ({ children }) =>
      React.useContext(MenuContext).open ? e('div', { role: 'menu' }, children) : null,
    DropdownMenuItem: ({ children, disabled, onSelect }) => {
      const menu = React.useContext(MenuContext)
      return e(
        'button',
        {
          role: 'menuitem',
          disabled,
          onClick: () => {
            onSelect()
            menu.setOpen(false)
          }
        },
        children
      )
    },
    DropdownMenuLabel: element('div'),
    DropdownMenuSeparator: () => e('hr'),
    DropdownMenuRadioGroup: ({ value, onValueChange, children }) =>
      e(RadioContext.Provider, { value: { value, onValueChange } }, children),
    DropdownMenuRadioItem: ({ value, children }) => {
      const radio = React.useContext(RadioContext)
      const menu = React.useContext(MenuContext)
      return e(
        'button',
        {
          role: 'menuitemradio',
          'aria-checked': value === radio.value,
          onClick: () => {
            radio.onValueChange(value)
            menu.setOpen(false)
          }
        },
        children
      )
    },
    Tabs: ({ value, onValueChange, children, className }) =>
      e(TabsContext.Provider, { value: { value, onValueChange } }, e('div', { className }, children)),
    TabsHeader: element('div'),
    TabsList: ({ children, ...props }) => e('div', { role: 'tablist', ...props }, children),
    TabsTrigger: ({ value, children }) => {
      const tabs = React.useContext(TabsContext)
      return e(
        'button',
        { role: 'tab', 'aria-selected': tabs.value === value, onClick: () => tabs.onValueChange(value) },
        children
      )
    },
    TabsContent: ({ value, children, forceMount }) => {
      const tabs = React.useContext(TabsContext)
      return tabs.value === value || forceMount
        ? e('div', { role: 'tabpanel', hidden: tabs.value !== value }, children)
        : null
    },
    Select: ({ value, onValueChange, children }) =>
      e(
        SelectContext.Provider,
        { value: { value, onValueChange } },
        e(
          'select',
          {
            value,
            'aria-label': React.Children.toArray(children).find((child) => child.type === ui.SelectTrigger)?.props[
              'aria-label'
            ],
            onChange: (event) => onValueChange(event.target.value)
          },
          children
        )
      ),
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }) => children,
    SelectItem: ({ value, children }) => e('option', { value }, children)
  }
  function load(name) {
    if (modules.has(name)) return modules.get(name)
    const exports = {}
    modules.set(name, exports)
    if (name === '../CatalogCombobox') Object.assign(ui, loadCommand(globals))
    const base = join(__dirname, '../../src/projects', name)
    if (name.endsWith('.json')) return JSON.parse(readFileSync(base, 'utf8'))
    const file = existsSync(base + '.tsx') ? base + '.tsx' : base + '.ts'
    runInNewContext(
      ts.transpileModule(readFileSync(file, 'utf8'), {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true
        }
      }).outputText,
      {
        exports,
        window: global.window,
        document: global.document,
        crypto: global.crypto,
        structuredClone,
        MutationObserver: global.window?.MutationObserver,
        getComputedStyle: global.window?.getComputedStyle,
        clearTimeout,
        setTimeout,
        btoa,
        ArrayBuffer,
        Uint8Array,
        ...globals,
        require(id) {
          if (Object.hasOwn(externals, id)) return externals[id]
          if (id === '../host') return host
          if (id === '../i18n' || id === './i18n') return i18n
          if (id === '../ChatPanel') return { ChatPanel }
          if (id === '../ui/select')
            return {
              Select: ui.Select,
              SelectTrigger: ui.SelectTrigger,
              SelectContent: ({ children }) => children,
              SelectItem: ui.SelectItem,
              SelectValue: ui.SelectValue
            }
          if (id === '@xpert-ai/shadcn-ui' || id === '../ui' || id.startsWith('../ui/')) return ui
          if (id === '@/icons/hugeicons') return new Proxy({}, { get: () => () => null })
          if (id === 'react' || id === 'react/jsx-runtime') return require(id)
          if (id === '@emoji-mart/data/sets/15/native.json') return require(id)
          if (id === './motion' && name === '../avatar/AnimatedAssistantAvatar')
            return { followAvatarPointer: () => () => {} }
          if (id === '@xpert-ai/contracts') return { parseOpenConversationAction: (value) => value }
          if (id.endsWith('electron/i18n/index.mjs')) return require('../../electron/i18n/index.mjs')
          // Module identities use import separators on every host; only filesystem paths use native join.
          if (id.startsWith('.')) return load(posix.normalize(posix.join(posix.dirname(name), id)))
          throw new Error(`Unexpected project import: ${id}`)
        }
      }
    )
    return exports
  }
  return load(name)
}
module.exports = { projectRenderer }
