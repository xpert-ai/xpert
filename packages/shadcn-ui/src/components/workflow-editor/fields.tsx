import { useRef, useState } from 'react'
import { Code, ChevronDown } from '../../icons/hugeicons'
import { Button } from '../ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '../ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { Textarea } from '../ui/textarea'
import { Input } from '../ui/input'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../ui/select'

export type WorkflowVariable = { path: string; label?: string; group?: string; type?: string }
type Options = {
  variables: readonly WorkflowVariable[]
  labels: { search: string; empty: string }
  label: string
  value: string
  onChange: (value: string) => void
}
export function WorkflowVariablePicker({
  variables,
  labels,
  label,
  value,
  onChange,
  insert = false
}: Options & { insert?: boolean }) {
  const [open, set] = useState(false)
  const current = variables.find((v) => v.path === value)
  return (
    <Popover open={open} onOpenChange={set}>
      <PopoverTrigger asChild>
        <Button
          variant={insert ? 'ghost' : 'outline'}
          size={insert ? 'sm' : 'default'}
          aria-label={label}
          className="min-w-0 justify-start font-normal"
        >
          <Code />
          <span className="min-w-0 truncate">{insert ? label : current?.label || value || label}</span>
          {!insert && <ChevronDown className="ml-auto opacity-60" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-w-[calc(100vw-2rem)] p-0"
        onCloseAutoFocus={(e) => {
          if (insert) e.preventDefault()
        }}
      >
        <Command>
          <CommandInput aria-label={labels.search} placeholder={labels.search} />
          <CommandList>
            <CommandEmpty>{labels.empty}</CommandEmpty>
            {[...new Set(variables.map((v) => v.group))].map((group) => (
              <CommandGroup key={group ?? ''} heading={group}>
                {variables
                  .filter((v) => v.group === group)
                  .map((v) => (
                    <CommandItem
                      key={v.path}
                      value={v.path}
                      keywords={[v.label ?? '', group ?? '']}
                      onSelect={() => {
                        set(false)
                        onChange(v.path)
                      }}
                    >
                      <span className="grid min-w-0">
                        <span className="truncate">{v.label || v.path}</span>
                        {v.label && v.label !== v.path && (
                          <span className="truncate text-xs text-muted-foreground">{v.path}</span>
                        )}
                      </span>
                      <span className="ml-auto text-xs text-muted-foreground">{v.type}</span>
                    </CommandItem>
                  ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
export function WorkflowExpression({
  insertLabel,
  format = (path) => '{{' + path + '}}',
  ...props
}: Options & { insertLabel: string; format?: (path: string) => string }) {
  const { value, label, onChange } = props
  const field = useRef<HTMLTextAreaElement | null>(null)
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="font-medium">{label}</span>
        <WorkflowVariablePicker
          {...props}
          insert
          label={insertLabel}
          onChange={(path) => {
            const target = field.current
            const offset = target?.selectionStart ?? value.length
            const token = format(path)
            onChange(value.slice(0, offset) + token + value.slice(target?.selectionEnd ?? value.length))
            requestAnimationFrame(() => {
              target?.focus()
              target?.setSelectionRange(offset + token.length, offset + token.length)
            })
          }}
        />
      </div>
      <Textarea
        aria-label={label}
        className="max-h-64 min-h-28 resize-y font-mono text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => (field.current = e.currentTarget)}
      />
    </div>
  )
}
export type WorkflowPredicate<Op extends string> = { variableSelector: string; comparisonOperator: Op; value?: string }
export function WorkflowCondition<Op extends string>({
  operators,
  labels,
  variables,
  value,
  onChange
}: {
  operators: readonly { id: Op; label: string; unary: boolean }[]
  labels: Options['labels'] & { variable: string; operator: string; value: string }
  variables: Options['variables']
  value: WorkflowPredicate<Op>
  onChange: (next: WorkflowPredicate<Op>) => void
}) {
  const current = operators.find((o) => o.id === value.comparisonOperator)
  return (
    <div className="grid min-w-0 gap-2">
      <WorkflowVariablePicker
        variables={variables}
        labels={labels}
        label={labels.variable}
        value={value.variableSelector}
        onChange={(variableSelector) => onChange({ ...value, variableSelector })}
      />
      <div className="flex items-center gap-2">
        <Select
          value={value.comparisonOperator}
          onValueChange={(id) => {
            const op = operators.find((o) => o.id === id)
            if (op) onChange({ ...value, comparisonOperator: op.id, value: op.unary ? undefined : value.value })
          }}
        >
          <SelectTrigger aria-label={labels.operator} className="min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {operators.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!current?.unary && (
          <Input
            aria-label={labels.value}
            placeholder={labels.value}
            value={value.value ?? ''}
            onChange={(e) => onChange({ ...value, value: e.target.value })}
          />
        )}
      </div>
    </div>
  )
}
