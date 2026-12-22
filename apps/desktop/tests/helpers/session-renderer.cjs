const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const React = require('react')

function sessionRenderer(imports, view, dom) {
  const i18n = imports['./i18n']
  const { projectRenderer } = require('./project-renderer.cjs')
  const loadProject = (name) =>
    projectRenderer(name, {
      host: imports['./host'],
      i18n,
      globals: { window: dom.window, document: dom.window.document },
      ChatPanel: imports['./ChatPanel'].ChatPanel
    })
  imports['./projects/ProjectCreationScope'] = loadProject('ProjectCreationScope')
  imports['./projects/useProjectNavigation'] = loadProject('useProjectNavigation')
  const { ProjectWorkspace } = loadProject('ProjectWorkspace')
  imports['./projects/ProjectWorkspace'] = {
    ProjectWorkspace: (props) => {
      view.project = props.navigation
      return React.createElement(ProjectWorkspace, props)
    }
  }
  imports['./useLastNavigation'] = projectRenderer('../useLastNavigation', {
    host: imports['./host'],
    modules: { './host': imports['./host'] }
  })

  function render(file, modules) {
    const exports = {}
    runInNewContext(
      ts.transpileModule(readFileSync(join(__dirname, '../../src', file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
      }).outputText,
      {
        exports,
        require(id) {
          if (Object.hasOwn(modules, id)) return modules[id]
          throw new Error('Unexpected import: ' + id)
        },
        window: dom.window,
        document: dom.window.document,
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
      }
    )
    return exports
  }
  const hooks = {
    react: React,
    '../host': imports['./host'],
    '../i18n': i18n,
    './catalog-cache': imports['./catalog/catalog-cache']
  }
  for (const name of ['bosi/useBosiEntry', 'catalog/useDiscoveryWorkspaces', 'catalog/useDesktopCatalog']) {
    imports['./' + name] = render(name + '.ts', hooks)
  }
  return render('App.tsx', imports)
}
module.exports = { sessionRenderer }
