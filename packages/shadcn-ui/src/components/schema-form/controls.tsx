import { useState, useRef } from 'react'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Checkbox } from '../ui/checkbox'
import { Label } from '../ui/label'
import { RadioGroup, RadioGroupItem } from '../ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Slider } from '../ui/slider'
import { Switch } from '../ui/switch'
import { Textarea } from '../ui/textarea'
import { Eye, EyeOff } from '@/icons/hugeicons'
import { InvalidJson, numericBounds } from './model'
import type { translations } from './messages'
import type { SchemaWidgetProps } from './types'

type ControlProps = SchemaWidgetProps & ReturnType<typeof translations> & { id: string; invalid: boolean }

export function Selection({
  title,
  value,
  choices,
  disabled,
  optional,
  radio,
  select,
  id,
  placeholder,
  invalid
}: {
  title: string
  value: number
  choices: string[]
  disabled: boolean
  optional?: string
  radio?: boolean
  select: (index: number) => void
  id: string
  placeholder: string
  invalid: boolean
}) {
  const selected = value < 0 ? '' : String(value)
  const items = choices.map((label, i) => ({ label, key: String(i) }))
  if (optional) items.unshift({ label: optional, key: '-1' })
  if (radio)
    return (
      <RadioGroup
        aria-label={title}
        aria-invalid={invalid}
        disabled={disabled}
        value={selected}
        onValueChange={(key) => select(Number(key))}
      >
        {items.map(({ label, key }) => (
          <Label className="min-h-8" key={key}>
            <RadioGroupItem value={key} />
            {label}
          </Label>
        ))}
      </RadioGroup>
    )
  return (
    <Select
      value={selected}
      disabled={disabled}
      onValueChange={(key) => {
        if (key) select(Number(key))
      }}
    >
      <SelectTrigger
        id={id}
        aria-label={title}
        aria-invalid={invalid}
        className="w-full min-w-0 data-[size=default]:h-9"
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {items.map(({ label, key }) => (
          <SelectItem textValue={label} key={key} value={key}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function JsonEditor({ id, title, disabled, value, onChange, invalid }: ControlProps) {
  const [draft, setDraft] = useState<string>()
  const text =
    draft ?? (value instanceof InvalidJson ? value.source : value === undefined ? '' : JSON.stringify(value, null, 2))
  return (
    <Textarea
      id={id}
      aria-label={title}
      disabled={disabled}
      aria-invalid={invalid}
      className="min-h-32 resize-y font-mono"
      value={text}
      onBlur={() => {
        if (!invalid) setDraft(undefined)
      }}
      onChange={(e) => {
        const src = e.target.value
        setDraft(src)
        if (!src.trim()) return onChange(undefined)
        let next: unknown
        try {
          next = JSON.parse(src)
        } catch {
          next = new InvalidJson(src)
        }
        onChange(next)
      }}
    />
  )
}

export function Control(props: ControlProps) {
  const { field, title, value, onChange, required, disabled, id, local, t, invalid } = props
  const [revealed, setRevealed] = useState(false)
  const lines = useRef<HTMLSpanElement>(null)
  const ui = field['x-ui']
  const component = ui?.component
  const placeholder = local(ui?.placeholder)
  const attrs = { id, disabled, 'aria-label': title, 'aria-invalid': invalid, 'aria-required': required }
  const string = typeof value === 'string' ? value : ''
  const stored = ui?.storedSecret
  if (stored === 'keep' && value === undefined) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <output
          id={id}
          aria-label={title}
          className="flex h-9 min-w-0 flex-1 items-center gap-3 rounded-lg border bg-muted/40 px-3 text-muted-foreground"
        >
          <span aria-hidden className="truncate tracking-widest">
            ••••••••
          </span>
          <span className="shrink-0 text-xs">{t.stored}</span>
        </output>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => onChange('')}>
          {t.replace}
        </Button>
      </div>
    )
  }
  if (
    stored ||
    component === 'secretInput' ||
    component === 'password' ||
    field.format === 'password' ||
    field.writeOnly
  ) {
    return (
      <div className="flex min-w-0 gap-2">
        <Input
          {...attrs}
          type={revealed ? 'text' : 'password'}
          autoComplete="new-password"
          autoFocus={stored === 'keep'}
          className="h-9"
          placeholder={placeholder}
          value={string}
          onChange={(e) => onChange(stored ? e.target.value : e.target.value || undefined)}
        />
        {stored === 'keep' && (
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              setRevealed(false)
              onChange(undefined)
            }}
          >
            {t.cancelReplace}
          </Button>
        )}
        {ui?.revealable && (
          <Button
            type="button"
            size="icon-lg"
            variant="outline"
            disabled={disabled}
            aria-label={revealed ? t.hide : t.show}
            onClick={() => setRevealed(!revealed)}
          >
            {revealed ? <EyeOff /> : <Eye />}
          </Button>
        )}
      </div>
    )
  }
  if (field.enum) {
    const options = field.enum
    const labels = options.map((option) => local(ui?.enumLabels?.[String(option)], String(option)))
    if (field.type === 'array' || ui?.multiple) {
      const items: unknown[] = Array.isArray(value) ? value : []
      return (
        <div role="group" aria-label={title} className="flex flex-wrap gap-2">
          {options.map((option, i) => (
            <Button
              type="button"
              size="sm"
              variant="outline"
              key={i}
              disabled={disabled}
              aria-pressed={items.includes(option)}
              className="h-auto min-h-8 max-w-full py-1.5 whitespace-normal aria-pressed:border-info/40 aria-pressed:bg-info/10"
              onClick={() => onChange(items.includes(option) ? items.filter((v) => v !== option) : [...items, option])}
            >
              {labels[i]}
            </Button>
          ))}
        </div>
      )
    }
    return (
      <Selection
        title={title}
        id={id}
        invalid={invalid}
        value={options.indexOf(value)}
        choices={labels}
        radio={component === 'radio'}
        optional={required ? undefined : t.clear}
        placeholder={placeholder || t.choose}
        disabled={disabled}
        select={(i) => onChange(options[i])}
      />
    )
  }
  if (field.type === 'boolean' || component === 'checkbox' || component === 'switch') {
    const Toggle = component === 'checkbox' ? Checkbox : Switch
    return <Toggle {...attrs} checked={value === true} onCheckedChange={(next) => onChange(next === true)} />
  }
  if (field.type === 'number' || field.type === 'integer' || component === 'slider') {
    const { min, max, step } = numericBounds(field)
    const number = typeof value === 'number' && Number.isFinite(value) ? value : undefined
    const slider = component === 'slider'
    return (
      <div className="flex items-center gap-4">
        {slider && (
          <Slider
            aria-label={title}
            disabled={disabled}
            min={min ?? 0}
            max={max ?? 100}
            step={step ?? 1}
            value={[number ?? min ?? 0]}
            onValueChange={([v]) => onChange(v)}
          />
        )}
        <Input
          {...attrs}
          type="number"
          className={slider ? 'h-9 w-24 shrink-0 tabular-nums' : 'h-9 tabular-nums'}
          placeholder={placeholder}
          min={min}
          max={max}
          step={step ?? (field.type === 'integer' ? 1 : 'any')}
          value={number ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.valueAsNumber)}
        />
      </div>
    )
  }
  if (
    field.type === 'object' ||
    field.type === 'array' ||
    Array.isArray(field.type) ||
    field.anyOf ||
    field.oneOf ||
    component === 'json'
  )
    return <JsonEditor {...props} />
  const code = component === 'code-editor' || component === 'jsonValue'
  if (code || component === 'textarea' || field.type === 'textarea') {
    const rows = ui?.inputs?.rows
    const height = ui?.styles?.['min-height']
    const minHeight = height && /^\d{1,3}(?:px|rem)$/.test(height) ? height : undefined
    const numbered = code && ui?.inputs?.lineNumbers === true
    return (
      <div className="relative min-w-0">
        {numbered && (
          <span
            ref={lines}
            aria-hidden
            className="pointer-events-none absolute inset-y-px left-px w-10 overflow-hidden rounded-l-lg border-r bg-muted/50 py-2 pr-2 text-right font-mono text-sm leading-6 whitespace-pre text-muted-foreground select-none"
          >
            {string
              .split('\n')
              .map((_, index) => index + 1)
              .join('\n')}
          </span>
        )}
        <Textarea
          {...attrs}
          wrap={numbered ? 'off' : undefined}
          onScroll={(e) => {
            if (lines.current) lines.current.scrollTop = e.currentTarget.scrollTop
          }}
          rows={typeof rows === 'number' ? Math.max(1, Math.min(rows, 30)) : 4}
          placeholder={placeholder}
          className={
            numbered
              ? 'min-h-32 resize-y field-sizing-fixed pl-12 font-mono text-sm leading-6'
              : code
                ? 'min-h-32 resize-y font-mono leading-6'
                : 'min-h-24 resize-y leading-relaxed'
          }
          style={{ minHeight }}
          spellCheck={code ? false : undefined}
          value={string}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    )
  }
  return (
    <Input
      {...attrs}
      className="h-9"
      value={string}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
