import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Card } from '@xpert-ai/shadcn-ui'
import { action, type CardItem } from './gateway'
import { identity } from './model'

export function PreviewCard({ row, setup, children }: { row: CardItem; setup: boolean; children: ReactNode }) {
    const [hover, setHover] = useState(false)
    const [focus, setFocus] = useState(false)
    const [cover, setCover] = useState<string | null>()
    const fetching = useRef(false)
    // Setup omits all screenshot references from the catalog, including those of installed apps.
    const previewable = setup ? row.availability === 'available' || row.availability === 'activating' : row.hasCover
    const active = hover || focus
    const { pluginName, appName } = identity(row)
    const installationScope = setup ? 'organization' : (row.status?.installationScope ?? row.application.scope)

    useEffect(() => {
        if (!active || !previewable || fetching.current || cover !== undefined) return
        // Skip cards the pointer only crosses. Cache the thumbnail for this card's lifetime.
        const timeout = window.setTimeout(() => {
            fetching.current = true
            void action('cover', { pluginName, appName, installationScope }).then(
                (data) => {
                    const src = data && typeof data === 'object' && 'cover' in data ? data.cover : null
                    setCover(typeof src === 'string' && /^(https:\/\/|data:image\/)/i.test(src) ? src : null)
                },
                () => {
                    fetching.current = false
                }
            )
        }, 140)
        return () => window.clearTimeout(timeout)
    }, [active, previewable, pluginName, appName, installationScope, cover])

    return (
        <Card
            className="relative isolate gap-2 p-4 transition-[box-shadow] hover:ring-foreground/25 focus-within:ring-ring motion-reduce:transition-none"
            onPointerEnter={(event) => {
                if (event.pointerType !== 'touch') setHover(true)
            }}
            onPointerLeave={() => setHover(false)}
            onFocus={(event) => setFocus(event.target.matches(':focus-visible'))}
            onBlur={() => setFocus(false)}
        >
            {cover && (
                <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 -z-10 overflow-hidden transition-opacity duration-200 motion-reduce:transition-none ${active ? 'opacity-100' : 'opacity-0'}`}
                >
                    <img
                        alt=""
                        referrerPolicy="no-referrer"
                        src={cover}
                        onError={() => setCover(null)}
                        className="absolute inset-0 size-full scale-110 object-cover blur-[3px]"
                    />
                    <div className="absolute inset-0 bg-linear-to-r from-card/95 via-card/75 to-card/40 dark:to-card/60" />
                </div>
            )}
            {children}
        </Card>
    )
}
