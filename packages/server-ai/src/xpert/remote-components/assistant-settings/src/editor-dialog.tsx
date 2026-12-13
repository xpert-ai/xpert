import { useRef, useState, type ReactElement, type ReactNode } from 'react'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    Button,
    Dialog,
    DialogBody,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger
} from '@xpert-ai/shadcn-ui'
import { ArrowLeft, LoaderCircle, Save, X, type RoundedIcon } from '@/icons/hugeicons'
import { useText } from './i18n'

type Props = {
    trigger?: ReactElement
    saveLabel?: string
    open: boolean
    onOpenChange: (open: boolean) => void
    icon: RoundedIcon
    title: string
    description: string
    discardHint: string
    modified: boolean
    busy: boolean
    error: string
    onBack?: () => void
    onSave?: () => void
    canSave: boolean
    children: ReactNode
}

export function EditorDialog({
    trigger,
    saveLabel,
    open,
    onOpenChange,
    icon: Icon,
    title,
    description,
    discardHint,
    modified,
    busy,
    error,
    onBack,
    onSave,
    canSave,
    children
}: Props) {
    const { t } = useText()
    const [pending, confirm] = useState<'back' | 'close'>()
    const confirmed = useRef<typeof pending>()

    function leave(target: 'back' | 'close') {
        confirm(undefined)
        if (target === 'back') onBack?.()
        else onOpenChange(false)
    }
    function request(target: 'back' | 'close') {
        if (busy) return
        if (modified) confirm(target)
        else leave(target)
    }
    return (
        <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : request('close'))}>
            {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
            {open && (
                <DialogContent
                    showCloseButton={false}
                    className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 shadow-xl sm:max-w-2xl"
                    aria-busy={busy}
                >
                    <DialogHeader className="shrink-0 flex-row items-center gap-3 border-b pr-8 pb-4">
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-info/10 text-info">
                            <Icon aria-hidden className="size-5" />
                        </span>
                        <div className="grid min-w-0 gap-1">
                            <DialogTitle className="text-lg leading-snug font-semibold">{title}</DialogTitle>
                            <DialogDescription className="line-clamp-2 wrap-anywhere" title={description}>
                                {description}
                            </DialogDescription>
                        </div>
                    </DialogHeader>
                    <DialogBody className="@container my-0 overscroll-contain py-4">
                        <div
                            className="grid min-w-0 grid-cols-1 gap-4 text-sm wrap-anywhere"
                            ref={(body) => {
                                if (body) body.inert = busy
                            }}
                        >
                            {children}
                        </div>
                    </DialogBody>
                    {error && (
                        <p role="alert" className="pb-3 text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <DialogFooter className="shrink-0 flex-row flex-wrap justify-end">
                        {onBack && (
                            <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => request('back')}>
                                <ArrowLeft />
                                {t('back')}
                            </Button>
                        )}
                        <DialogClose asChild>
                            <Button variant="outline" disabled={busy}>
                                {t('cancel')}
                            </Button>
                        </DialogClose>
                        {onSave && (
                            <Button data-save-editor disabled={busy || !!pending || !canSave} onClick={onSave}>
                                {busy ? <LoaderCircle className="animate-spin" /> : <Save />}
                                {saveLabel ?? t('saveToDraft')}
                            </Button>
                        )}
                    </DialogFooter>
                    <DialogClose asChild>
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            className="absolute top-3 right-3"
                            aria-label={t('close')}
                            disabled={busy}
                        >
                            <X />
                        </Button>
                    </DialogClose>
                    <AlertDialog
                        open={!!pending}
                        onOpenChange={(next) => {
                            if (!next) confirm(undefined)
                        }}
                    >
                        <AlertDialogContent
                            onCloseAutoFocus={(event) => {
                                // Let the confirmation release its focus trap before replacing the form.
                                if (!confirmed.current) return
                                event.preventDefault()
                                leave(confirmed.current)
                                confirmed.current = undefined
                            }}
                        >
                            <AlertDialogHeader>
                                <AlertDialogTitle>{t('confirmDiscardTitle')}</AlertDialogTitle>
                                <AlertDialogDescription>{discardHint}</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>{t('keepEditing')}</AlertDialogCancel>
                                <AlertDialogAction
                                    onClick={() => {
                                        confirmed.current = pending
                                    }}
                                >
                                    {t('discard')}
                                </AlertDialogAction>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                </DialogContent>
            )}
        </Dialog>
    )
}
