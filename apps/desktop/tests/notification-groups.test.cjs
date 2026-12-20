const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')

const helpers = {}
const source = readFileSync(join(__dirname, '../src/notifications/notification-groups.ts'), 'utf8')
runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText,
  { exports: helpers }
)
const { activityTime, groupNotifications, isPending, noticeText, notificationCategory } = helpers

function row(id, state, scope = {}, title = 'Example · 执行结果待检查 / Execution outcome requires inspection') {
  return {
    notice: {
      id,
      kind: state ? 'action.required' : 'pipeline.event',
      createdAt: '2026-02-01T10:30:00Z',
      source: { provider: 'project.pipeline.recovery' },
      presentation: {
        title,
        state,
        workbench: {
          target: 'project.pipelines',
          organizationId: 'org',
          projectId: 'project',
          pipelineInstanceId: 'instance',
          pipelineRoundId: 'round',
          pipelineNodeId: id,
          ...scope
        }
      }
    }
  }
}

test('same pending title retains each action and original node even across instances', () => {
  const a = row('a', 'pending')
  const b = row('b', 'pending', { pipelineInstanceId: 'second' })
  b.notice.createdAt = '2026-02-01T11:30:00Z'
  const rows = [a, b]
  const groups = groupNotifications(rows)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].rows[0], b)
  assert.equal(groups[0].rows[1], a)
  assert.equal(groups[0].rows[1].notice.presentation.workbench.pipelineNodeId, 'a')
  assert.equal(rows[0], a)
  assert.equal(isPending(a), true)
})

test('pending summaries cannot cross projects, organizations, states, titles or providers', () => {
  const other = row('other', 'pending')
  other.notice.source.provider = 'different'
  const rows = [
    row('a', 'pending'),
    row('b', 'pending', { projectId: 'p2' }),
    row('c', 'pending', { organizationId: 'org2' }),
    row('d', 'handled'),
    other,
    row('e', 'pending', {}, 'New title')
  ]
  assert.equal(groupNotifications(rows).length, rows.length)
})

test('pipeline history groups by instance, orders by last activity and preserves the actual target', () => {
  const done = row('finished', null)
  const decision = row('decision', 'handled', { pipelineRoundId: 'different' })
  decision.notice.resolvedAt = '2026-02-02T09:30:00Z'
  const earlier = row('old', null, { pipelineInstanceId: 'old' })
  const groups = groupNotifications([
    earlier,
    done,
    decision,
    row('other', null, { projectId: 'p2' }),
    row('another', null, { organizationId: 'o2' })
  ])
  assert.equal(groups.length, 4)
  assert.equal(groups[0].rows[0], decision)
  assert.equal(groups[0].rows[1], done)
  assert.equal(activityTime(decision.notice), decision.notice.resolvedAt)
  assert.equal(activityTime(done.notice), done.notice.createdAt)
  assert.equal(isPending(decision), false)
})

test('keeps separate assistant outputs, scheduled tasks and non-pipeline workbench actions', () => {
  const notice = { id: 'n', kind: 'agent.output', createdAt: '2026-02-01T11:00:00Z' }
  const members = [
    { notice, item: { id: 'one', workbench: { state: 'pending' } } },
    { notice, item: { id: 'two' } }
  ]
  const assistant = row('action', 'pending', { target: 'workbench.view' })
  assert.equal(groupNotifications([...members, assistant]).length, 3)
  assert.equal(isPending(members[0]), true)
  assert.equal(notificationCategory(assistant.notice), 'assistant')
  assert.equal(notificationCategory(notice), 'assistant')
  assert.equal(notificationCategory({ kind: 'agent.completed' }), 'scheduled')
  assert.equal(notificationCategory(row('e', null).notice), 'pipeline')
  assert.equal(notificationCategory(row('a', 'pending').notice), 'pipeline')
})

test('only translates known bilingual labels, preserving original unknown and custom titles', () => {
  const pending = row('a', 'pending').notice
  assert.equal(noticeText(pending).message, 'Execution outcome requires inspection')
  assert.equal(noticeText(pending).title, 'Example')
  assert.match(pending.presentation.title, /待检查/)
  const recovery = row('b', 'pending', {}, 'One · Two · 流程执行失败，可手动恢复 / Pipeline recovery available').notice
  assert.equal(noticeText(recovery).message, 'Pipeline recovery available')
  assert.equal(noticeText(recovery).title, 'One · Two')
  const unknown = row('c', 'pending', {}, 'One · Two / Three').notice
  assert.equal(noticeText(unknown).title, unknown.presentation.title)
  assert.equal(noticeText(row('d', null, {}, 'No separator').notice).title, 'No separator')
})

test('human approvals show their step without repeating the project and pipeline prefix', () => {
  const approval = row('a', 'handled', {}, 'Project · Ledger · Month · Project · Ledger · December · Verify').notice
  approval.source.provider = 'project.pipeline.human'
  assert.equal(noticeText(approval).title, 'Project · Ledger · December')
  assert.equal(noticeText(approval).description, 'Verify')
  const ended = row('e', null, {}, 'Project · Ledger · December · Ended').notice
  assert.equal(noticeText(ended).description, 'Ended')
  assert.equal(noticeText(ended).title, 'Project · Ledger · December')
})

test('pending badge distinguishes the loaded rows from a complete result, including the first snapshot', () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const { translate } = require('../electron/i18n/index.mjs')
  const center = {}
  const component = readFileSync(join(__dirname, '../src/notifications/NotificationCenter.tsx'), 'utf8')
  // Render the real snapshot and grouping logic without mounting the dialog portal or starting host I/O.
  const slots = new Proxy(
    {},
    {
      get:
        () =>
        ({ children }) =>
          children ?? null
    }
  )
  const imports = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@xpert-ai/shadcn-ui': slots,
    '@/icons/hugeicons': slots,
    '../i18n': { useLocale: () => 'en', t: (key, params) => translate('en', key, params) },
    './notification-groups': helpers,
    './NotificationActivity': { NotificationActivity: () => null }
  }
  runInNewContext(
    ts.transpileModule(component, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
    }).outputText,
    { exports: center, require: (name) => imports[name] }
  )
  const notifications = Array.from({ length: 53 }, (_, index) => row(String(index), 'pending').notice)
  const render = (length) =>
    renderToStaticMarkup(
      React.createElement(center.NotificationCenter, {
        initialSnapshot: {
          notifications: notifications.slice(0, length),
          pendingCount: 53,
          hasMoreNotifications: length < 53
        }
      })
    )
  assert.match(render(30), /Needs your attentionLoaded 30<\/h3>/)
  assert.match(render(53), /Needs your attention53<\/h3>/)
})
