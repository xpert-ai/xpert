const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolve, dirname } = require('node:path')
const { build } = require('esbuild')
const { JSDOM } = require('jsdom')

test('the shared Radix popover keeps its chat frame mounted across Escape and outside dismissal', async (t) => {
  const root = resolve(__dirname, '../../..')
  const { outputFiles } = await build({
    stdin: {
      contents: `import { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { flushSync } from 'react-dom';
        import { Popover, PopoverTrigger, PopoverContent } from './packages/shadcn-ui/src/components/ui/popover';
        function Fixture() {
          const [open, setOpen] = useState(false);
          const [visited, setVisited] = useState(false);
          return <Popover open={open} onOpenChange={value => { setOpen(value); if (value) setVisited(true); }}>
            <PopoverTrigger>Project assistant</PopoverTrigger>
            {visited && <PopoverContent forceMount hidden={!open}><textarea aria-label="Chat draft" /><iframe title="ChatKit" /></PopoverContent>}
          </Popover>;
        }
        export { flushSync };
        export function mount(node) { const root = createRoot(node); root.render(<Fixture />); return root; }`,
      loader: 'tsx',
      resolveDir: root
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'fixture',
    jsx: 'automatic',
    alias: {
      '@': resolve(root, 'packages/shadcn-ui/src'),
      react: dirname(require.resolve('react/package.json')),
      'react-dom': dirname(require.resolve('react-dom/package.json'))
    },
    define: { 'process.env.NODE_ENV': '"development"' },
    logLevel: 'silent'
  })
  const dom = new JSDOM('<div id="root"></div><button id="outside">Outside</button>', {
    url: 'http://localhost',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  })
  const { window } = dom
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.eval(outputFiles[0].text)
  let renderer
  window.fixture.flushSync(() => {
    renderer = window.fixture.mount(window.document.getElementById('root'))
  })
  t.after(() => {
    window.fixture.flushSync(() => renderer.unmount())
    window.close()
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
  const trigger = window.document.querySelector('#root button')
  window.fixture.flushSync(() => trigger.click())
  await settle()
  const panel = window.document.querySelector('[data-slot="popover-content"]')
  assert.ok(panel)
  assert.equal(window.document.getElementById('root').contains(panel), false)
  const frame = panel.querySelector('iframe')
  const draft = panel.querySelector('textarea')
  draft.value = 'Unsent message'
  window.fixture.flushSync(() =>
    draft.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  )
  await settle()
  assert.equal(panel.hidden, true)
  assert.equal(frame.isConnected, true)
  window.fixture.flushSync(() => trigger.click())
  await settle()
  assert.equal(panel.hidden, false)
  assert.equal(panel.querySelector('textarea').value, 'Unsent message')
  for (const type of ['pointerdown', 'pointerup', 'click']) {
    window.fixture.flushSync(() =>
      window.document
        .getElementById('outside')
        .dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }))
    )
  }
  await settle()
  assert.equal(panel.hidden, true)
  assert.equal(panel.querySelector('iframe'), frame)
})
