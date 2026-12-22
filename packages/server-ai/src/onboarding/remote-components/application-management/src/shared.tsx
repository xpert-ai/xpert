import { portrait } from './portraits'
import { useState } from 'react'
import { Layers, LoaderCircle, CircleCheck, CircleAlert } from '@/icons/hugeicons'
import {
    Avatar,
    AvatarImage,
    AvatarFallback,
    Button,
    Select,
    SelectTrigger,
    SelectContent,
    SelectItem,
    SelectValue
} from '@xpert-ai/shadcn-ui'
import type { CardItem } from './gateway'
import type { Labels } from './i18n'

export function Logo({ row, compact = false, large = false }: { row: CardItem; large?: boolean; compact?: boolean }) {
    const icon = row.application.icon
    const [broken, setBroken] = useState(false)
    const url =
        icon?.type === 'svg' && icon.value
            ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(icon.value)
            : icon?.type === 'image' && typeof icon.value === 'string' && /^(https:\/\/|data:image\/)/i.test(icon.value)
              ? icon.value
              : null
    return (
        <div
            className={`flex shrink-0 items-center justify-center overflow-hidden bg-muted/55 ${large ? 'size-16 rounded-2xl text-4xl ring-1 ring-border sm:size-28 sm:rounded-3xl' : compact ? 'size-9 rounded-lg text-xl' : 'size-12 rounded-xl text-2xl'}`}
        >
            {url && !broken ? (
                <img
                    className={
                        large
                            ? 'size-10 object-contain sm:size-16'
                            : compact
                              ? 'size-8 object-contain'
                              : 'size-10 object-contain'
                    }
                    alt=""
                    src={url}
                    referrerPolicy="no-referrer"
                    onError={() => setBroken(true)}
                />
            ) : icon?.type === 'emoji' ? (
                icon.value
            ) : (
                <Layers className="size-6 text-muted-foreground" />
            )}
        </div>
    )
}
export function Members({
    row,
    labels: { t, text },
    large = false
}: {
    row: CardItem
    labels: Labels
    large?: boolean
}) {
    if (!row.assistantCount) return null
    return (
        <span className="inline-flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
            <span className="flex -space-x-2">
                {Array.from({ length: Math.min(row.assistantCount, 3) }, (_, i) => {
                    const name = text(row.assistantTitles?.[i])
                    const src = row.assistantAvatars?.[i]
                    return (
                        <Avatar key={i} title={name} className={`ring-2 ring-card ${large ? 'size-9' : 'size-6'}`}>
                            {src && (
                                <AvatarImage
                                    src={src}
                                    alt={name}
                                    referrerPolicy="no-referrer"
                                    className="bg-muted object-cover"
                                />
                            )}
                            <AvatarFallback className="bg-muted">
                                <img
                                    src={portrait(row.application.id, i)}
                                    className="size-full object-cover"
                                    alt={name}
                                />
                            </AvatarFallback>
                        </Avatar>
                    )
                })}
            </span>
            {t('experts', row.assistantCount)}
        </span>
    )
}
export function Feedback({
    error,
    busy,
    retry,
    labels: { t }
}: {
    error?: string
    busy?: boolean
    retry?: () => void
    labels: Labels
}) {
    if (busy)
        return (
            <div role="status" className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin" />
                {t('loading')}
            </div>
        )
    if (!error) return null
    return (
        <div role="alert" className="flex items-center gap-2 break-words text-sm text-destructive">
            <CircleAlert className="size-4 shrink-0" />
            <span>{error}</span>
            {retry && (
                <Button variant="outline" size="sm" onClick={retry}>
                    {t('reload')}
                </Button>
            )}
        </div>
    )
}
export function Done({ children }: { children: React.ReactNode }) {
    return (
        <span className="inline-flex items-center gap-1.5 text-sm text-success">
            <CircleCheck className="size-4" />
            {children}
        </span>
    )
}
export function Choice({
    id,
    label,
    hideLabel,
    value,
    options,
    update,
    disabled,
    placeholder,
    required,
    hint
}: {
    id: string
    label: string
    hideLabel?: boolean
    value?: string
    options: { id: string; label: string; icon?: string }[]
    update: (id: string) => void
    disabled?: boolean
    placeholder: string
    required?: boolean
    hint?: string
}) {
    return (
        <div className="space-y-2">
            {!hideLabel && (
                <label className="block font-medium" htmlFor={id}>
                    {label}
                    {required && <span className="ml-1 text-destructive">*</span>}
                </label>
            )}
            <Select
                value={options.some((o) => o.id === value) ? value : ''}
                onValueChange={update}
                disabled={disabled || !options.length}
            >
                <SelectTrigger id={id} className="w-full min-w-0" aria-required={required}>
                    <SelectValue placeholder={placeholder} />
                </SelectTrigger>
                <SelectContent position="popper">
                    {options.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                            {o.icon && /^(https:\/\/|data:image\/)/i.test(o.icon) && (
                                <img alt="" src={o.icon} referrerPolicy="no-referrer" className="size-4" />
                            )}
                            {o.label}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
        </div>
    )
}
