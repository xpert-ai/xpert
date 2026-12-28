import { skillDeliveryStageSchema, skillTriageSchema } from '@xpert-ai/contracts'
import { en, label, zh } from './locales'
import { labels, normalizeLocale, statusLabel } from './views/workbench/remote-components/workbench/src/labels'
import workbenchEn from './views/workbench/remote-components/workbench/src/locales/en.json'
import workbenchZh from './views/workbench/remote-components/workbench/src/locales/zh-Hans.json'

function placeholders(messages: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => {
      expect(value.trim()).not.toBe('')
      return [key, value.match(/\{\{\w+\}\}/g)?.sort() ?? []]
    })
  )
}

it('keeps both translations complete and matches interpolation parameters', () => {
  const { status: enStatus, ...enText } = workbenchEn
  const { status: zhStatus, ...zhText } = workbenchZh
  expect(placeholders(zh)).toEqual(placeholders(en))
  expect(placeholders(zhText)).toEqual(placeholders(enText))
  expect(placeholders(zhStatus)).toEqual(placeholders(enStatus))
})

it('uses platform language keys and covers every delivery stage and triage kind', () => {
  expect(label('maintainerTitle')).toEqual({ en_US: 'Skill maintainer', zh_Hans: '技能维护员' })
  for (const key of skillDeliveryStageSchema.options) {
    expect(label(`stage.${key}`).zh_Hans).toBeTruthy()
  }
  for (const kind of skillTriageSchema.shape.kind.options) {
    expect(statusLabel(kind, labels('zh-Hans'))).not.toBe(workbenchZh.unknownStatus)
  }
})

it('formats plural counts, parameters and status codes in the selected workbench locale', () => {
  const english = labels(normalizeLocale('en_US'))
  const chinese = labels(normalizeLocale('zh_CN'))
  expect(english('recordCount', { title: 'Skills', count: 1 })).toBe('Skills · 1 record')
  expect(english('recordCount', { title: 'Skills', count: 2 })).toBe('Skills · 2 records')
  expect(chinese('recordCount', { title: '技能', count: 2 })).toBe('技能 · 2 条记录')
  expect(chinese('result', { value: 'OK' })).toBe('用户验证：OK')
  expect(english('result', { value: 'OK' })).toBe('User outcome: OK')
  expect(statusLabel('published', chinese)).toBe('已发布')
  expect(statusLabel('title', chinese)).toBe(workbenchZh.unknownStatus)
  expect(statusLabel('toString', english)).toBe(workbenchEn.unknownStatus)
})
