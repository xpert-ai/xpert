import React from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@xpert-ai/shadcn-ui'

const EMPTY_OPTION = '__view_select_empty__'

/** Keep both the trigger and its popup within a Remote View's available width. */
export function ViewSelect({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  emptyLabel,
  required,
  disabled,
  'aria-label': ariaLabel
}: {
  id?: string
  value: string
  onValueChange(value: string): void
  options: { value: string; label: string }[]
  placeholder?: string
  emptyLabel?: string
  disabled?: boolean
  required?: boolean
  'aria-label'?: string
}) {
  return (
    <Select
      disabled={disabled}
      value={value}
      onValueChange={(next) => onValueChange(next === EMPTY_OPTION ? '' : next)}
      required={required}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        className="w-full min-w-0 max-w-full *:data-[slot=select-value]:min-w-0"
      >
        <SelectValue placeholder={placeholder}>
          <span className="truncate">{options.find((option) => option.value === value)?.label}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="start"
        className="w-(--radix-select-trigger-width) min-w-0 max-w-(--radix-select-content-available-width) [&_[data-radix-select-viewport]]:min-w-0"
      >
        {emptyLabel && <SelectItem value={EMPTY_OPTION}>{emptyLabel}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{option.label}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
