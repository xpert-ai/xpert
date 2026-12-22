import { useState } from 'react'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogTitle
} from '@xpert-ai/shadcn-ui'
import type { Labels } from './i18n'

export function useDiscardChanges(
    { t }: Labels,
    dirty: boolean,
    busy: boolean,
    message: 'unsavedConfiguration' | 'unsavedGrants' | 'unsavedRequest'
) {
    const [pending, confirm] = useState<() => void>()
    function guard(action: () => void) {
        if (busy) return
        if (dirty) confirm(() => action)
        else action()
    }
    const prompt = (
        <AlertDialog
            open={!!pending}
            onOpenChange={(open) => {
                if (!open) confirm(undefined)
            }}
        >
            <AlertDialogContent>
                <AlertDialogTitle>{t('discardGrants')}</AlertDialogTitle>
                <AlertDialogDescription>{t(message)}</AlertDialogDescription>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction
                        disabled={busy}
                        onClick={() => {
                            confirm(undefined)
                            pending?.()
                        }}
                    >
                        {t('discardGrants')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
    return { guard, prompt }
}
