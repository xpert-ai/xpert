import { useState, type ReactNode } from 'react'
import { useReactFlow } from '@xyflow/react'
import type { Point } from './model'
import {
    Card,
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogAction,
    AlertDialogCancel
} from '@xpert-ai/shadcn-ui'
import { useText } from '../i18n'

export function Panel({
    children,
    title,
    anchor,
    nodeWidth
}: {
    children: ReactNode
    title: string
    anchor?: Point
    nodeWidth: number
}) {
    const flow = useReactFlow()
    // Choose a side once when the inspector opens so it stays still during pan and zoom.
    const [left] = useState(
        () =>
            anchor && flow.flowToScreenPosition({ x: anchor.x + nodeWidth / 2, y: anchor.y }).x > window.innerWidth / 2
    )
    return (
        <Card
            size="sm"
            role="region"
            aria-label={title}
            className={
                'absolute bottom-(--canvas-offset) z-20 max-h-[min(55%,calc(100%-2*var(--canvas-offset)-2rem))] gap-0 overflow-y-auto overscroll-contain rounded-2xl py-0 shadow-lg max-sm:inset-x-3 max-sm:mx-auto max-sm:max-w-sm sm:top-(--canvas-offset) sm:bottom-auto sm:max-h-[calc(100%-2*var(--canvas-offset))] sm:w-80 ' +
                (left ? 'sm:left-4' : 'sm:right-4')
            }
        >
            {children}
        </Card>
    )
}

export function SwarmConfirmation({ join, apply, close }: { join: boolean; apply: () => void; close: () => void }) {
    const { t } = useText()
    return (
        <AlertDialog open onOpenChange={(v) => !v && close()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t(join ? 'flow.swarmConfirm' : 'flow.swarmRemove')}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {t(join ? 'flow.swarmHint' : 'flow.swarmRemoveHint')}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction onClick={apply}>{t('confirm')}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
