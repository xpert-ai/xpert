import { useState } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@xpert-ai/shadcn-ui'
import { Plug, type RoundedIcon } from '@/icons/hugeicons'
import { z } from 'zod'
import type { Values } from './model'
import { Choice } from './ui'

type AvatarValue = Values['general']['avatar']
type AgentIdentity = { key: string; title: string; avatar?: AvatarValue }

export const providerIcon = z
    .object({
        type: z.enum(['image', 'svg', 'emoji']),
        value: z.string().trim().min(1),
        color: z.string().nullish()
    })
    .nullish()
    .catch(undefined)
type Icon = z.output<typeof providerIcon>

export function avatarEmoji(avatar?: AvatarValue) {
    const codes = avatar?.emoji?.unified?.split('-').map((c) => parseInt(c, 16))
    return codes?.length && codes.length <= 32 && codes.every((c) => c >= 0 && c <= 1114111)
        ? String.fromCodePoint(...codes)
        : (avatar?.emoji?.id ?? '')
}

export function AgentAvatar({
    avatar,
    title,
    size = 'sm'
}: {
    avatar?: AvatarValue
    title: string
    size?: 'sm' | 'md' | 'lg'
}) {
    const sizes = {
        sm: 'size-5 rounded-md text-xs',
        md: 'size-7 rounded-lg text-sm',
        lg: 'size-10 rounded-xl text-base'
    }
    return (
        <Avatar className={sizes[size] + ' overflow-hidden bg-muted after:hidden'} aria-hidden>
            {avatar?.url && (
                <AvatarImage
                    className="rounded-none object-cover"
                    src={avatar.url}
                    alt=""
                    referrerPolicy="no-referrer"
                />
            )}
            <AvatarFallback
                className="rounded-none bg-muted text-[length:inherit] font-semibold"
                style={{ backgroundColor: avatar?.background ?? undefined }}
            >
                {avatarEmoji(avatar) || Array.from(title.trim())[0]}
            </AvatarFallback>
        </Avatar>
    )
}

export function AgentChoice({
    agents,
    title,
    value,
    set
}: {
    agents: AgentIdentity[]
    title: string
    value: string
    set: (key: string) => void
}) {
    const byKey = new Map(agents.map((agent) => [agent.key, agent]))
    return (
        <Choice
            title={title}
            value={value}
            options={agents.map((agent) => [agent.key, agent.title])}
            icon={(key) => {
                const agent = byKey.get(key)
                return agent && <AgentAvatar avatar={agent.avatar} title={agent.title} />
            }}
            set={set}
        />
    )
}

function iconSource(icon: Icon) {
    if (!icon || icon.type === 'emoji') return
    const { value, color } = icon
    if (icon.type === 'svg' && value.startsWith('<')) {
        // Keep provider markup in an image document, including SVGs with a DOCTYPE.
        const start = value.search(/<svg[\s>]/i)
        if (start < 0) return
        let svg = value.slice(start)
        if (!/^<svg\b[^>]*\sxmlns\s*=/i.test(svg))
            svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"')
        if (color && /^#[\da-f]{3,8}$/i.test(color)) svg = svg.replace(/currentColor/gi, color)
        try {
            return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
        } catch {
            return undefined
        }
    }
    return value
}

export function ProviderAvatar({
    icon,
    avatarUrl,
    fallback: Fallback = Plug,
    compact = false
}: {
    icon?: Icon
    avatarUrl?: string | null
    fallback?: RoundedIcon
    compact?: boolean
}) {
    const [failedAvatar, setFailedAvatar] = useState<string>()
    const avatar = avatarUrl && avatarUrl !== failedAvatar ? avatarUrl : undefined
    const src = avatar || iconSource(icon)
    return (
        <Avatar
            aria-hidden
            className={
                compact
                    ? 'size-5 overflow-hidden rounded-md after:hidden'
                    : 'size-10 overflow-hidden rounded-xl bg-muted p-2 after:hidden'
            }
        >
            {src && (
                <AvatarImage
                    src={src}
                    referrerPolicy="no-referrer"
                    alt=""
                    onLoadingStatusChange={(status) => {
                        if (status === 'error' && avatar) setFailedAvatar(avatar)
                    }}
                    className={avatar ? 'rounded-none object-cover' : 'rounded-sm object-contain dark:bg-foreground'}
                />
            )}
            <AvatarFallback className="rounded-none bg-transparent text-[length:inherit]">
                {icon?.type === 'emoji' ? icon.value : <Fallback className={compact ? 'size-4' : 'size-5'} />}
            </AvatarFallback>
        </Avatar>
    )
}
