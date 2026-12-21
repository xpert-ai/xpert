const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const { parseProjectNavigation } = require('../electron/project-navigation.mjs')

const helpers = {}
const source = readFileSync(join(__dirname, '../src/notifications/navigation-error.ts'), 'utf8')
runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText,
  { exports: helpers }
)
const { notificationNavigationError: failure } = helpers
const round = {
  target: 'project.pipelines',
  organizationId: 'org',
  projectId: 'project',
  pipelineInstanceId: randomUUID(),
  pipelineRoundId: randomUUID()
}
const pipelineNodeId = randomUUID()
const node = Object.freeze({ ...round, pipelineNodeId })

test('a node resolution failure can only offer the original round for explicit navigation', () => {
  const result = failure(404, node)
  assert.deepEqual(parseProjectNavigation(result.fallback), round)
  assert.equal(node.pipelineNodeId, pipelineNodeId)
  assert.equal(failure(404, round).fallback, undefined)
  assert.notEqual(result.message, failure(404, round).message)
  assert.notEqual(result.message, failure(404).message)
  assert.equal(failure(404).fallback, undefined)
  assert.equal(failure(404, { target: 'workbench.view' }).fallback, undefined)
})

test('sign-in, denied, changed workspace, stale and outage errors stay distinct and never redirect', () => {
  const messages = [401, 403, 409, 410, 503].map((status) => {
    const issue = failure(status, node)
    assert.equal(issue.fallback, undefined)
    return issue.message
  })
  assert.equal(new Set(messages).size, messages.length)
  for (const status of [undefined, 400, 408, 500, 502, 504]) assert.equal(failure(status, node).fallback, undefined)
})
