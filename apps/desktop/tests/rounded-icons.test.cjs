const assert = require('node:assert/strict')
const { test } = require('node:test')
const { resolve } = require('node:path')
const { buildSync } = require('esbuild')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { JSDOM } = require('jsdom')

const root = resolve(__dirname, '../../..')
const code = buildSync({
  entryPoints: [resolve(root, 'packages/shadcn-ui/src/icons/hugeicons.ts')],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'],
  logLevel: 'silent'
}).outputFiles[0].text
const output = { exports: {} }
new Function('module', 'exports', 'require', code)(output, output.exports, require)
const icons = output.exports

function render(Icon, props = {}) {
  const dom = new JSDOM(renderToStaticMarkup(React.createElement(Icon, props)))
  const svg = dom.window.document.querySelector('svg')
  assert.ok(svg, 'icon should render SVG')
  return { dom, svg }
}

test('all rounded UI glyphs render visible geometry with the standard stroke', () => {
  for (const [name, Icon] of Object.entries(icons)) {
    const { dom, svg } = render(Icon, { size: 20, className: 'text-primary' })
    assert.equal(svg.getAttribute('data-icon-provider'), 'hugeicons', name)
    assert.equal(svg.getAttribute('viewBox'), '0 0 24 24', name)
    assert.equal(svg.getAttribute('width'), '20', name)
    assert.equal(svg.getAttribute('height'), '20', name)
    assert.equal(svg.getAttribute('stroke'), 'currentColor', name)
    assert.equal(svg.getAttribute('fill'), 'none', name)
    assert.equal(svg.getAttribute('aria-hidden'), 'true', name)
    assert.ok(svg.children.length, name)
    for (const child of svg.children) assert.equal(child.getAttribute('stroke-width'), '1.5', name)
    dom.window.close()
  }
})

test('rounded icons retain accessible labels and explicit stroke scaling', () => {
  const { dom, svg } = render(icons.Search, {
    size: 16,
    strokeWidth: 2,
    absoluteStrokeWidth: true,
    role: 'img',
    'aria-label': 'Search',
    'data-testid': 'search-icon'
  })
  assert.equal(svg.getAttribute('aria-label'), 'Search')
  assert.equal(svg.getAttribute('aria-hidden'), null)
  assert.equal(svg.getAttribute('data-testid'), 'search-icon')
  assert.equal(svg.getAttribute('stroke-width'), '3')
  for (const child of svg.children) assert.equal(child.getAttribute('stroke-width'), '3')
  dom.window.close()
})

test('rounded icons forward refs and mouse events to their SVG host', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: global.window, document: global.document, actEnvironment: global.IS_REACT_ACT_ENVIRONMENT }
  global.IS_REACT_ACT_ENVIRONMENT = true
  global.window = dom.window
  global.document = dom.window.document
  const { createRoot } = require('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root'))
  const ref = React.createRef()
  let clicks = 0
  try {
    await React.act(async () => root.render(React.createElement(icons.Plus, { ref, onClick: () => clicks++ })))
    assert.equal(ref.current.tagName.toLowerCase(), 'svg')
    await React.act(async () => ref.current.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    assert.equal(clicks, 1)
  } finally {
    // Flush React work before restoring the DOM globals, including on slower CI runners.
    await React.act(async () => root.unmount())
    global.window = previous.window
    global.document = previous.document
    global.IS_REACT_ACT_ENVIRONMENT = previous.actEnvironment
    dom.window.close()
  }
})
