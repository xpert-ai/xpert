import type { SchemaFormText } from './types'

const en = {
  choose: 'Select an option',
  clear: 'Clear selection',
  add: 'Add item',
  item: 'Item {n}',
  remove: 'Remove item',
  stored: 'Configured',
  replace: 'Replace key',
  cancelReplace: 'Cancel replacement',
  show: 'Show value',
  hide: 'Hide value',
  help: 'Help',
  variant: 'Variant',
  required: 'This field is required.',
  invalid: 'Check this value.',
  json: 'Enter valid JSON.',
  integer: 'Enter a whole number.',
  minimum: 'Minimum value',
  maximum: 'Maximum value',
  minItems: 'Minimum items',
  maxItems: 'Maximum items',
  minLength: 'Minimum characters',
  maxLength: 'Maximum characters',
  multipleOf: 'Use a multiple of'
}
const zh: typeof en = {
  choose: '请选择',
  clear: '清除选择',
  add: '添加项',
  item: '第 {n} 项',
  remove: '删除项',
  stored: '已配置',
  replace: '更换密钥',
  cancelReplace: '取消更换',
  show: '显示内容',
  hide: '隐藏内容',
  help: '帮助',
  variant: '类型',
  required: '请填写此项。',
  invalid: '请检查输入值。',
  json: '请输入有效的 JSON。',
  integer: '请输入整数。',
  minimum: '最小值',
  maximum: '最大值',
  minItems: '最少项数',
  maxItems: '最多项数',
  minLength: '最少字符数',
  maxLength: '最多字符数',
  multipleOf: '请输入以下数值的倍数'
}

export type Issue = { code: keyof typeof en; limit?: number }

export function translations(locale = 'en') {
  const chinese = locale.toLowerCase().startsWith('zh')
  const t = /^zh[-_](hant|tw|hk)/i.test(locale)
    ? { ...zh, stored: '已設定', replace: '更換密鑰', cancelReplace: '取消更換', required: '請填寫此項。' }
    : /^ja/i.test(locale)
      ? {
          ...en,
          stored: '設定済み',
          replace: 'キーを変更',
          cancelReplace: '変更をキャンセル',
          required: 'この項目は必須です。'
        }
      : chinese
        ? zh
        : en
  const local = (label: SchemaFormText | undefined, fallback = '') =>
    typeof label === 'string'
      ? label
      : label?.[locale] ||
        label?.[locale.replace('-', '_')] ||
        (chinese && label?.zh_Hans) ||
        label?.en_US ||
        label?.zh_Hans ||
        fallback
  const issue = ({ code, limit }: Issue) => (limit == null ? t[code] : t[code] + ' · ' + limit)
  const itemTitle = (index: number) => t.item.replace('{n}', String(index + 1))
  return { t, local, issue, itemTitle }
}
