import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Toaster, toast } from '@xpert-ai/shadcn-ui'
import { useText } from './i18n'

export function CapabilityNotice({ state }: { state: { loading: boolean; error?: boolean; retry: () => void } }) {
    const { t } = useText()
    const id = useId()
    const pending = useRef<string | number>()
    const retry = useRef(state.retry)
    retry.current = state.retry
    const checking = t('checkingCapabilities')
    const refreshed = t('capabilitiesRefreshed')
    const failed = t('capabilityCheckFailed')
    const retryLabel = t('retry')

    useEffect(() => {
        return () => {
            if (pending.current !== undefined) toast.dismiss(pending.current)
        }
    }, [])

    useEffect(() => {
        if (state.loading) {
            const timer = setTimeout(() => {
                pending.current = toast.loading(checking, { toasterId: id, id: pending.current })
            }, 500)
            return () => clearTimeout(timer)
        }
        // Keep fast checks silent and update a visible notification in place.
        const options = { toasterId: id, id: pending.current }
        pending.current = undefined
        if (!state.error && options.id === undefined) return
        const toastId = state.error
            ? toast.error(failed, {
                  ...options,
                  duration: Infinity,
                  closeButton: true,
                  action: { label: retryLabel, onClick: () => retry.current() }
              })
            : toast.success(refreshed, { ...options, duration: 2000 })
        return () => {
            toast.dismiss(toastId)
        }
    }, [id, state.loading, state.error, checking, refreshed, failed, retryLabel])

    return createPortal(
        <Toaster
            id={id}
            position="top-center"
            theme={document.documentElement.classList.contains('dark') ? 'dark' : 'light'}
            containerAriaLabel={t('section.capabilities')}
            toastOptions={{ closeButtonAriaLabel: t('close') }}
        />,
        document.body
    )
}
