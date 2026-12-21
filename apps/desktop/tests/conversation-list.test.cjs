const { test } = require('node:test')
const assert = require('node:assert/strict')
const { assistantSections, groupRows } = require('../src/conversation-list-model.ts')
const sidebar = { items: [], sections: [] }
const assistant = (id, date) => ({ bot: { id, name: id, createdAt: date }, activity: { latestConversationAt: date } })
const group = (id, date, extra = {}) => ({
  purpose: 'group',
  id,
  title: id,
  updatedAt: date,
  lastMessage: 'Latest discussion',
  pinned: false,
  archived: false,
  ...extra
})

test('experts keep recent order within pinned, custom, business and unassigned sections', () => {
  const rows = [
    assistant('old', '2026-10-01'),
    { ...assistant('bot'), preference: { pinnedAt: 1 } },
    { ...assistant('custom'), preference: { sectionId: 'team' } },
    { ...assistant('sales'), bot: { id: 'sales', name: 'Sales', businessArea: { id: 'sales', name: 'Sales' } } },
    assistant('new', '2026-10-09')
  ]
  const sections = assistantSections(rows, { ...sidebar, sections: [{ id: 'team', name: 'Team' }] })
  assert.deepEqual(
    sections.map((section) => [section.kind, section.rows.map((row) => row.bot.id)]),
    [
      ['pinned', ['bot']],
      ['section', ['custom']],
      ['domain', ['sales']],
      ['unassigned', ['new', 'old']]
    ]
  )
})

test('only group conversations participate in group pins and recent activity', () => {
  const pinned = group('pinned', '2026-10-01', { pinned: true, unread: true })
  const recent = group('recent', '2026-10-09')
  const old = group('older', '2026-10-03')
  const rows = [old, pinned, group('private', '2026-10-02', { purpose: 'private' }), recent]
  assert.deepEqual(groupRows(rows, false, ''), { pinned: [pinned], recent: [recent, old] })
  assert.equal(rows[0], old)
})

test('archived groups are separate, even when pinned, and both filters search titles and previews', () => {
  const active = group('Design', '2026-10-09')
  const archived = group('Old', '2026-10-08', { pinned: true, archived: true })
  const groups = [active, archived]
  assert.deepEqual(groupRows(groups, false, ' DESIGN ').recent, [active])
  assert.deepEqual(groupRows(groups, false, 'discussion').recent, [active])
  assert.deepEqual(groupRows(groups, false, 'missing').recent, [])
  assert.deepEqual(groupRows(groups, true, 'discussion'), { pinned: [], recent: [archived] })
})
