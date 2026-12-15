import {
    Calendar1,
    CalendarDays,
    CalendarRange,
    Clock,
    LocateFixed,
    Maximize2,
    ZoomIn,
    ZoomOut
} from '@/icons/hugeicons'
import {
    ToggleGroup,
    ToggleGroupItem,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator
} from '@xpert-ai/shadcn-ui'
import type { Scale } from './model'
import type { Texts } from './i18n'
import { Choice, IconButton } from './ui'

export type TimelineControlsProps = {
    scale: Scale
    setScale: (scale: Scale) => void
    date: string
    zoom: number
    canZoomIn: boolean
    canZoomOut: boolean
    zoomIn: () => void
    zoomOut: () => void
    fit: () => void
    locate: () => void
}

const scales = [
    { value: 'hour', icon: Clock },
    { value: 'day', icon: Calendar1 },
    { value: 'week', icon: CalendarRange }
] as const

function selectScale(controls: TimelineControlsProps, value: string) {
    const scale = scales.find((option) => option.value === value)
    if (scale) controls.setScale(scale.value)
}

export function TimelineControls({
    controls,
    t,
    compact
}: {
    controls: TimelineControlsProps
    t: Texts
    compact: boolean
}) {
    const onScaleChange = (value: string) => selectScale(controls, value)
    return (
        <div className="flex shrink-0 items-center gap-1 border-l pl-2" aria-label={t.timelineControls}>
            {!compact && (
                <span className="mr-2 flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground">
                    <CalendarDays className="size-4" />
                    {controls.date}
                </span>
            )}
            {compact ? (
                <Choice
                    label={t.timeScale}
                    value={controls.scale}
                    options={scales.map(({ value, icon }) => ({ value, icon, label: t[value] }))}
                    onChange={onScaleChange}
                />
            ) : (
                <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    value={controls.scale}
                    aria-label={t.timeScale}
                    onValueChange={onScaleChange}
                >
                    {scales.map(({ value, icon: Icon }) => (
                        <ToggleGroupItem key={value} value={value}>
                            <Icon aria-hidden className="size-4" />
                            {t[value]}
                        </ToggleGroupItem>
                    ))}
                </ToggleGroup>
            )}
            <IconButton label={t.zoomOut} disabled={!controls.canZoomOut} onClick={controls.zoomOut}>
                <ZoomOut />
            </IconButton>
            {!compact && (
                <span className="w-10 text-center text-xs tabular-nums text-muted-foreground" aria-label={t.timeZoom}>
                    {controls.zoom}%
                </span>
            )}
            <IconButton label={t.zoomIn} disabled={!controls.canZoomIn} onClick={controls.zoomIn}>
                <ZoomIn />
            </IconButton>
            <IconButton label={t.fit} onClick={controls.fit}>
                <Maximize2 />
            </IconButton>
            {!compact && (
                <IconButton label={t.locate} onClick={controls.locate}>
                    <LocateFixed />
                </IconButton>
            )}
        </div>
    )
}

export function TimelineMenuItems({
    controls,
    t,
    compact
}: {
    controls: TimelineControlsProps
    t: Texts
    compact: boolean
}) {
    return (
        <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>
                {t.timelineControls} · {controls.date}
            </DropdownMenuLabel>
            {compact && (
                <>
                    <DropdownMenuRadioGroup
                        value={controls.scale}
                        onValueChange={(value) => selectScale(controls, value)}
                    >
                        {scales.map(({ value, icon: Icon }) => (
                            <DropdownMenuRadioItem key={value} value={value}>
                                <Icon aria-hidden className="size-4 text-muted-foreground" />
                                {t[value]}
                            </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>
                        {t.timeZoom} · {controls.zoom}%
                    </DropdownMenuLabel>
                    <DropdownMenuItem
                        disabled={!controls.canZoomOut}
                        onSelect={(event) => {
                            event.preventDefault()
                            controls.zoomOut()
                        }}
                    >
                        <ZoomOut />
                        {t.zoomOut}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        disabled={!controls.canZoomIn}
                        onSelect={(event) => {
                            event.preventDefault()
                            controls.zoomIn()
                        }}
                    >
                        <ZoomIn />
                        {t.zoomIn}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={controls.fit}>
                        <Maximize2 />
                        {t.fit}
                    </DropdownMenuItem>
                </>
            )}
            <DropdownMenuItem onSelect={controls.locate}>
                <LocateFixed />
                {t.locate}
            </DropdownMenuItem>
        </>
    )
}
