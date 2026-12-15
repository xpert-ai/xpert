import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@xpert-ai/shadcn-ui'
import type { RoundedIcon } from '@/icons/hugeicons'
export function Tool({
    label,
    icon: Icon,
    onClick,
    disabled,
    withText = false,
    hint = label,
    side = 'bottom'
}: {
    label: string
    icon: RoundedIcon
    onClick: () => void
    disabled?: boolean
    withText?: boolean
    hint?: string
    side?: 'top' | 'bottom'
}) {
    const button = (
        <Button
            size={withText ? 'default' : 'icon'}
            variant={withText ? 'default' : 'ghost'}
            className={
                withText
                    ? 'transition-colors max-[22rem]:w-(--xui-button-height) max-[22rem]:px-0 dark:bg-foreground dark:text-background dark:hover:bg-foreground/90'
                    : 'transition-colors'
            }
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
        >
            <Icon />
            {withText && <span className="max-[22rem]:hidden">{label}</span>}
        </Button>
    )
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                {disabled ? <span className="inline-flex shrink-0">{button}</span> : button}
            </TooltipTrigger>
            <TooltipContent side={side} sideOffset={8} collisionPadding={8}>
                {hint}
            </TooltipContent>
        </Tooltip>
    )
}
